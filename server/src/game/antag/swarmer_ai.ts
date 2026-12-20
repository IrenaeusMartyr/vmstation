// The swarmer beacon and its AI swarmers (megafauna/swarmer.dm): a passive boss that walls itself in, sends out
// resource swarmers and keeps spawning more until half the swarm's cap is out, calling them to its aid when hurt. The
// resource swarmers learn what they can eat and what they can't, replicate, trap and barricade; the ranged and melee
// ones guard them. All of them bridge lava with catwalks and won't walk into chasms
import { CARDINALS, dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { Living } from "../mobs/living";
import { AIStatus } from "../mobs/simple";
import { Megafauna } from "../mining/megafauna";
import { Chasm, Lava } from "../turfs/turfs";
import { Swarmer, swarmerAct } from "./swarmer";
import { getEdgeTargetTurf, prob, shuffle } from "../util";

const AI_SWARMER = "/mob/living/simple_animal/hostile/swarmer/ai";
const RESOURCE = `${AI_SWARMER}/resource`;
const RANGED_COMBAT = `${AI_SWARMER}/ranged_combat`;
const MELEE_COMBAT = `${AI_SWARMER}/melee_combat`;

/** GLOB.AISwarmers */
const aiSwarmers = new Set<SwarmerAI>();
/** GLOB.AISwarmersByType */
const aiSwarmersByType = new Map<string, Set<SwarmerAI>>();
/** GLOB.AISwarmerCapsByType */
export const AI_SWARMER_CAPS_BY_TYPE: Record<string, number> = { [RESOURCE]: 30, [RANGED_COMBAT]: 20, [MELEE_COMBAT]: 10 };

/** GetUncappedAISwarmerType(): a kind of AI swarmer not at its cap, the kinds tried in a random order */
export function getUncappedAISwarmerType(): string | null {
  for (const t of shuffle(Object.keys(AI_SWARMER_CAPS_BY_TYPE))) {
    if ((aiSwarmersByType.get(t)?.size ?? 0) < AI_SWARMER_CAPS_BY_TYPE[t]) return t;
  }
  return null;
}

/** GetTotalAISwarmerCap(): every kind's cap together */
export function getTotalAISwarmerCap(): number {
  return Object.values(AI_SWARMER_CAPS_BY_TYPE).reduce((a, b) => a + b, 0);
}

/** How many AI swarmers are out */
export function aiSwarmerCount() {
  return aiSwarmers.size;
}

/** /mob/living/simple_animal/hostile/megafauna/swarmer_swarm_beacon: the Hungry Signal */
export class SwarmerBeacon extends Megafauna {
  override type = "/mob/living/simple_animal/hostile/megafauna/swarmer_swarm_beacon";
  swarmerSpawnCooldown = 0;
  /** Milliseconds between the swarmers it spawns */
  swarmerSpawnCooldownAmt = 15000;
  callHelpCooldown = 0;
  /** Milliseconds between calls for help when attacked */
  callHelpCooldownAmt = 15000;

  /** Initialize(): a blockade on every side, and a resource swarmer stepping out each way (stepped, in case the turf is solid) */
  override initialize() {
    super.initialize();
    for (const ddir of CARDINALS) {
      world.spawn("/obj/structure/swarmer/blockade", this.getTurf()?.getStep(ddir) ?? null);
      const R = world.spawn<SwarmerAI>(RESOURCE, this.loc);
      R.step(ddir);
    }
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead) return;
    const createtype = getUncappedAISwarmerType();
    if (createtype && world.time > this.swarmerSpawnCooldown && aiSwarmers.size < getTotalAISwarmerCap() * 0.5) {
      this.swarmerSpawnCooldown = world.time + this.swarmerSpawnCooldownAmt;
      world.spawn(createtype, this.loc);
    }
  }

  /** adjustHealth(): long range, and only once every fifteen seconds */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r > 0 && world.time > this.callHelpCooldown) {
      this.callHelpCooldown = world.time + this.callHelpCooldownAmt;
      this.summonBackup(25);
    }
    return r;
  }
}

/** /mob/living/simple_animal/hostile/swarmer/ai: swarmers with the AI back on, lit so you can see them eating */
export class SwarmerAI extends Swarmer {
  override type = AI_SWARMER;

  override initialize() {
    super.initialize();
    this.toggleLight();
    let list = aiSwarmersByType.get(this.type);
    if (!list) aiSwarmersByType.set(this.type, (list = new Set()));
    aiSwarmers.add(this);
    list.add(this);
  }

  override destroy() {
    aiSwarmers.delete(this);
    aiSwarmersByType.get(this.type)?.delete(this);
    super.destroy();
  }

  override swarmerTypeToCreate(): string | null {
    return getUncappedAISwarmerType();
  }

  /** Move(): on its own level, catwalks over unsafe lava, and thrown back from chasms */
  override step(dir: number, ignoreAnchored = false): boolean {
    const newloc = this.getTurf()?.getStep(dir) ?? null;
    if (newloc && newloc.z === this.z) {
      if (newloc instanceof Lava && !newloc.isSafe()) {
        this.startAction(2000);
        world.spawn("/obj/structure/lattice/catwalk/swarmer_catwalk", newloc);
        return false;
      }
      if (newloc instanceof Chasm && !this.throwing) {
        // My planet needs me
        this.throwAt(getEdgeTargetTurf(this, dirTo(this.x, this.y, newloc.x, newloc.y)), 7, 3, this, false);
        return false;
      }
    }
    return super.step(dir, ignoreAnchored);
  }

  /** StartAction(): sitting still, AI off, for a while */
  startAction(deci = 0) {
    this.stopAutomatedMovement = 1;
    this.aiStatus = AIStatus.Off;
    this.addTimer(() => this.endAction(), deci);
  }

  /** EndAction() */
  endAction() {
    this.stopAutomatedMovement = 0;
    this.aiStatus = AIStatus.On;
  }
}

/** /mob/living/simple_animal/hostile/swarmer/ai/resource: dismantles things for their metal, and builds with it */
export class ResourceSwarmer extends SwarmerAI {
  override type = RESOURCE;
  /** Eat rocks and walls, and whatever they've found they can */
  private static readonly sharedWanted: string[] = ["/turf/closed/mineral", "/turf/closed/wall"];
  private static readonly sharedIgnore: string[] = [];

  /** CanAttack(): fulltile windows before their grilles, never what's been found inedible, always what's food */
  override canAttack(theTarget: Atom | null): boolean {
    // Smash fulltile windows before grilles
    if (theTarget?.isType("/obj/structure/grille")) {
      const rogueWindow = theTarget.getTurf()?.contents.find((c) => c.isType("/obj/structure/window") && (c as Atom & { fulltile?: boolean }).fulltile);
      if (rogueWindow) theTarget = rogueWindow;
    }
    if (theTarget && ResourceSwarmer.sharedIgnore.some((p) => theTarget.isType(p))) return false;
    if (theTarget && ResourceSwarmer.sharedWanted.some((p) => theTarget.isType(p))) return true;
    // Else, have a nibble and see if it's food
    return super.canAttack(theTarget);
  }

  /** OpenFire(): don't shoot rocks */
  override openFire(A: Atom) {
    if (A instanceof Living) super.openFire(A);
  }

  /** AttackingTarget(): so swarmers learn what is and isn't food */
  override attackTarget(t: Atom): boolean {
    if (swarmerAct(t, this)) {
      ResourceSwarmer.addTypeToWanted(t.type);
      return true;
    }
    ResourceSwarmer.addTypeToIgnore(t.type);
    return false;
  }

  /** handle_automated_action(): repairing when badly hurt, then replicating, or now and then a barricade or trap */
  override handleAutomatedAction(): unknown {
    const r = super.handleAutomatedAction();
    if (!r || this.stopAutomatedMovement) return r;
    if (this.health < this.maxHealth * 0.25) {
      this.startAction(10000);
      void this.repairSelf();
      return r;
    }
    if (aiSwarmers.size < getTotalAISwarmerCap() && this.resources >= 50) {
      // So they'll actually sit still and use the verbs
      this.startAction(10000);
      void this.createSwarmer();
      return r;
    }
    if (this.resources > 5) {
      // Lower odds, as to prioritise reproduction
      if (prob(5)) {
        this.startAction(1000);
        void this.createBarricade();
        return r;
      }
      if (prob(5)) this.createTrap();
    }
    return r;
  }

  private static addTypeToWanted(typepath: string) {
    if (!ResourceSwarmer.sharedWanted.includes(typepath)) ResourceSwarmer.sharedWanted.push(typepath);
  }

  private static addTypeToIgnore(typepath: string) {
    if (!ResourceSwarmer.sharedIgnore.includes(typepath)) ResourceSwarmer.sharedIgnore.push(typepath);
  }
}

/** /mob/living/simple_animal/hostile/swarmer/ai/ranged_combat: protects the resource swarmers with lasers */
export class RangedSwarmer extends SwarmerAI {
  override type = RANGED_COMBAT;
  override aggro() {
    super.aggro();
    // Exact matching, so the goliaths don't come to the swarmers' aid
    this.summonBackup(15, true);
  }
}

/** /mob/living/simple_animal/hostile/swarmer/ai/melee_combat: teleports people away or shocks them */
export class MeleeSwarmer extends SwarmerAI {
  override type = MELEE_COMBAT;
  override aggro() {
    super.aggro();
    this.summonBackup(15, true);
  }
  override attackTarget(t: Atom): boolean {
    if (!(t instanceof Living)) return super.attackTarget(t);
    if (prob(35)) {
      this.startAction(3000);
      void this.disperseTarget(t);
    } else {
      t.attackAnimal(this);
      // Safety means the gloves aren't checked
      t.electrocuteAct(10, this, 1, true);
    }
    return true;
  }
}

registerType("/mob/living/simple_animal/hostile/megafauna/swarmer_swarm_beacon", SwarmerBeacon);
registerType(AI_SWARMER, SwarmerAI);
registerType(RESOURCE, ResourceSwarmer);
registerType(RANGED_COMBAT, RangedSwarmer);
registerType(MELEE_COMBAT, MeleeSwarmer);

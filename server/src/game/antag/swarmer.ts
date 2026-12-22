// Swarmers. Ported from modules/antagonists/swarmer/{swarmer,swarmer_event}.dm: a dormant shell turns up at the
// station's gateway and a ghost can wake it. Swarmers consume metal and glass for resources, dismantle
// machines, and use what they gather to build traps, barricades and more swarmers. They don't kill: anyone in
// their way gets energy-cuffed and teleported somewhere else on the station. They refuse to touch anything that
// would wreck the station outright (the engine, the AI's comms, the nuke, airlocks to space...)
import { stage } from "../events/stage";
import type { HudPacket } from "@vmstation/shared";
import { Structure } from "../objects/structures";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { Obj, INDESTRUCTIBLE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { AIStatus, HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon, Cyborg } from "../mobs/silicon";
import { BrainMob } from "../mobs/brain";
import { Observer, followLink, notifyGhosts } from "../mobs/observer";
import { MobSpawn } from "../mob_spawn";
import { Machinery } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { Stack } from "../items/items";
import { prompts } from "../input";
import { sayQuote } from "../speech";
import { registerEvent } from "../events/events";
import { printCommandReport } from "../machinery/comms";
import { commandName } from "../station_name";
import { theGateway } from "../machinery/gateway";
import { RoundEvent } from "../events/round_event";
import { doSparks } from "../effects/effects";
import { prob, pick } from "../util";
import { doTeleport, findSafeTurf, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { isMiningLevel, isStationLevel } from "../levels";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const SWARMER = "/mob/living/simple_animal/hostile/swarmer";
/** CLICK_CD_MELEE */
const CLICK_CD_MELEE = 8;
/** MAX_MESSAGE_LEN, stripped_input()'s limit */
const MAX_MESSAGE_LEN = 1024;
/** EXPLODE_LIGHT */
const EXPLODE_LIGHT = 3;

/** IntegrateAmount() overrides by type; anything else with iron or glass gives one */
const INTEGRATE_AMOUNTS: Record<string, number> = {
  "/obj/effect/mob_spawn/swarmer": 50,
  "/obj/item/deactivated_swarmer": 50,
  "/obj/item/clockwork/alloy_shards": 10,
  "/obj/item/clockwork/alloy_shards/large": 3,
  "/obj/item/clockwork/alloy_shards/medium": 2,
  "/obj/item/clockwork/alloy_shards/medium/gear_bit/large": 4,
  "/obj/item/clockwork/alloy_shards/small": 1,
  "/obj/item/stack/tile/brass": 5,
};

/** The most specific of these types the atom is, as DM picks an override */
function mostSpecific<T>(A: Atom, table: Record<string, T>): T | undefined {
  let best: string | null = null;
  for (const p of Object.keys(table)) if (A.isType(p) && (!best || p.length > best.length)) best = p;
  return best ? table[best] : undefined;
}

/** IntegrateAmount() */
function integrateAmount(A: Atom): number {
  const own = mostSpecific(A, INTEGRATE_AMOUNTS);
  if (own !== undefined) return own;
  if (!(A instanceof Item)) return 0;
  const m = A.materials;
  return m && (m["/datum/material/iron"] || m["/datum/material/glass"]) ? 1 : 0;
}

/** The swarmer_act() overrides that only refuse, with what they tell the swarmer */
const REFUSALS: Record<string, string> = {
  "/obj/machinery/chem_dispenser": "The volatile chemicals in this machine would destroy us. Aborting.",
  "/obj/machinery/nuclearbomb": "This device's destruction would result in the extermination of everything in the area. Aborting.",
  "/obj/effect/rune": "Searching... sensor malfunction! Target lost. Aborting.",
  "/obj/structure/reagent_dispensers/fueltank": "Destroying this object would cause a chain reaction. Aborting.",
  "/obj/structure/cable": "Disrupting the power grid would bring no benefit to us. Aborting.",
  "/obj/machinery/portable_atmospherics/canister": "An inhospitable area may be created as a result of destroying this object. Aborting.",
  "/obj/machinery/telecomms": "This communications relay should be preserved, it will be a useful resource to our masters in the future. Aborting.",
  "/obj/machinery/deepfryer": "This kitchen appliance should be preserved, it will make delicious unhealthy snacks for our masters in the future. Aborting.",
  "/obj/machinery/power": "Disrupting the power grid would bring no benefit to us. Aborting.",
  "/obj/machinery/gateway": "This bluespace source will be important to us later. Aborting.",
  // Wiring would be too effective as a resource
  "/obj/item/stack/cable_coil": "This object does not contain enough materials to work with.",
  "/obj/machinery/porta_turret": "Attempting to dismantle this machine would result in an immediate counterattack. Aborting.",
  "/obj/machinery/porta_turret_cover": "Attempting to dismantle this machine would result in an immediate counterattack. Aborting.",
  "/mob/living/simple_animal/slime": "This biological resource is somehow resisting our bluespace transceiver. Aborting.",
  "/obj/machinery/droneDispenser/swarmer": "This object is receiving unactivated swarmer shells to help us. Aborting.",
  "/obj/structure/destructible/clockwork/massive/celestial_gateway": "This object is multiplying existing resources. Aborting.",
  "/obj/machinery/hydroponics/soil": "This object does not contain enough materials to work with.",
  // The second of the generator's two overrides, which is the one that counts
  "/obj/machinery/field/generator": "Destroying this object would cause a catastrophic chain reaction. Aborting.",
  "/obj/machinery/field/containment": "This object does not contain solid matter. Aborting.",
  "/obj/machinery/power/shieldwallgen": "Destroying this object would have an unpredictable effect on structure integrity. Aborting.",
  "/obj/machinery/shieldwall": "This object does not contain solid matter. Aborting.",
};

/** The walls, windows and doors whose loss would open the station to space or the supermatter. Tells the swarmer why */
function breachRisk(A: Atom, S: Swarmer): boolean {
  const T0 = A.getTurf();
  if (!T0) return false;
  const isonshuttle = T0.area.isType("/area/shuttle");
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const T = world.turfAt(T0.x + dx, T0.y + dy, T0.z);
      if (!T) continue;
      const area = T.area;
      if (T.isType("/turf/open/space") || (!isonshuttle && (area.isType("/area/shuttle") || area.isType("/area/space"))) || (isonshuttle && !area.isType("/area/shuttle"))) {
        S.toChat("<span class='warning'>Destroying this object has the potential to cause a hull breach. Aborting.</span>");
        S.target = null;
        return true;
      }
      if (area.isType("/area/engine/supermatter")) {
        S.toChat("<span class='warning'>Disrupting the containment of a supermatter crystal would not be to our benefit. Aborting.</span>");
        S.target = null;
        return true;
      }
    }
  }
  return false;
}

/** /obj/swarmer_act(): nothing indestructible, nothing with an organism inside, otherwise taken apart */
function objSwarmerAct(A: Atom, S: Swarmer): boolean {
  if (A instanceof Obj && A.resistanceFlags & INDESTRUCTIBLE) return false;
  for (const L of A.contents) {
    if (L instanceof Living && !(L instanceof Silicon) && !(L instanceof BrainMob)) {
      S.toChat("<span class='warning'>An organism has been detected inside this object. Aborting.</span>");
      return false;
    }
  }
  S.disIntegrate(A);
  return true;
}

/** swarmer_act(): what each kind of thing does when a swarmer goes for it. The result says whether an AI swarmer should
 * try again, not whether it worked */
const SWARMER_ACTS: Record<string, (A: Atom, S: Swarmer) => boolean> = {
  "/atom": (A, S) => (S.disIntegrate(A), true),
  "/obj": objSwarmerAct,
  // Would logically be true, but AI swarmers shouldn't eat players' spawn chances
  "/obj/effect/mob_spawn/swarmer": (A, S) => (S.integrate(A as Movable), false),
  "/turf/closed/indestructible": () => false,
  "/obj/item": (A, S) => S.integrate(A as Movable),
  // Stops you from eating the entire armory
  "/obj/item/gun": () => false,
  // A turf's ex_act() hits its contents, so the floor is off limits
  "/turf/open": () => false,
  "/obj/structure/lattice/catwalk/swarmer_catwalk": () => false,
  "/obj/structure/swarmer": (A, S) => (S.aiStatus === AIStatus.On ? false : objSwarmerAct(A, S)),
  "/obj/effect": () => false,
  "/obj/effect/decal/cleanable/robot_debris": (A, S) => {
    S.disIntegrate(A);
    A.qdel();
    return true;
  },
  "/obj/structure/flora": () => false,
  "/turf/open/lava": (A) => {
    const safe = A.contents.some((c) => c.isType("/obj/structure/lattice/catwalk") || (c.isType("/obj/structure/stone_tile") && !(c as Atom & { fallen?: boolean }).fallen));
    if (!safe) world.spawn("/obj/structure/lattice/catwalk/swarmer_catwalk", A);
    return false;
  },
  "/obj/machinery/atmospherics": () => false,
  "/obj/structure/disposalpipe": () => false,
  "/obj/machinery": (A, S) => (void S.dismantleMachine(A as Machinery), true),
  "/obj/machinery/light": (A, S) => (S.disIntegrate(A), true),
  "/obj/machinery/door": (A, S) => {
    if (breachRisk(A, S)) return false;
    S.disIntegrate(A);
    return true;
  },
  "/obj/machinery/camera": (A, S) => {
    S.disIntegrate(A);
    (A as Machinery & { toggleCam(user: Mob | null, displaymessage: boolean): void }).toggleCam(S, false);
    return true;
  },
  "/obj/machinery/particle_accelerator/control_box": (A, S) => (S.disIntegrate(A), true),
  "/obj/machinery/gravity_generator": (A, S) => (S.disIntegrate(A), true),
  // It's more visually interesting than dismantling the machine
  "/obj/machinery/vending": (A, S) => (S.disIntegrate(A), true),
  "/obj/machinery/turretid": (A, S) => (S.disIntegrate(A), true),
  "/turf/closed/wall": (A, S) => {
    if (breachRisk(A, S)) return true;
    S.disIntegrate(A);
    return true;
  },
  "/obj/structure/window": (A, S) => (breachRisk(A, S) ? true : objSwarmerAct(A, S)),
  "/mob/living": (A, S) => (void S.disperseTarget(A as Living), true),
  "/obj/structure/lattice/catwalk": (A, S) => {
    // Taken apart first, then the cable check
    const r = objSwarmerAct(A, S);
    const here = A.getTurf();
    if (here?.contents.some((c) => c.isType("/obj/structure/cable"))) {
      S.toChat("<span class='warning'>Disrupting the power grid would bring no benefit to us. Aborting.</span>");
      return false;
    }
    return r;
  },
};
for (const [type, message] of Object.entries(REFUSALS)) {
  SWARMER_ACTS[type] = (_A, S) => {
    S.toChat(`<span class='warning'>${message}</span>`);
    return false;
  };
}

/** swarmer_act() on anything */
export function swarmerAct(A: Atom, S: Swarmer): boolean {
  return mostSpecific(A, SWARMER_ACTS)!(A, S);
}

export class Swarmer extends HostileAnimal {
  override type = SWARMER;
  /** Resource points, from consuming metal and glass */
  resources = 0;
  maxResources = 100;
  /** datum/hud/swarmer: its six buttons where a human's hands, zone selector, pocket, back and inventory toggle are */
  override hudData(): HudPacket {
    const base = super.hudData();
    const screenObjs = SWARMER_BUTTONS.map((b) => ({ id: `swarmer_${b.id}`, icon: "icons/mob/swarmer", state: b.state, loc: b.loc, name: b.name, desc: b.desc, clickable: true }));
    return { ...base, screenObjs: [...(base.screenObjs ?? []), ...screenObjs] };
  }
  override useAction(id: string) {
    const b = SWARMER_BUTTONS.find((x) => `swarmer_${x.id}` === id);
    if (!b) return super.useAction(id);
    if (this.canClick()) b.click(this);
  }


  override statTabs() {
    const tabs = super.statTabs();
    const line: [string, string] = ["Resources:", String(this.resources)];
    const s = tabs.find((t) => t.name === "Status");
    if (s) s.lines.push(line);
    else tabs.unshift({ name: "Status", lines: [line] });
    return tabs;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.health > 1) this.adjustHealth(this.health - 1);
    else this.death();
  }

  /** CanPass(): disabler beams (so swarmers can fight as a group) and other swarmers; the original's fallthrough
   * returns nothing, so everything else is blocked */
  override canPass(mover: Movable) {
    return mover.isType("/obj/item/projectile/beam/disabler") || mover instanceof Swarmer;
  }

  /** electrocute_act(): meant to let only tesla shocks through, but its fifth argument, which it calls tesla_shock, is
   * the caller's override */
  override electrocuteAct(shockDamage: number, source: { name: string } | string, siemensCoeff = 1, safety = false, override = false, teslaShock = false, illusion = false, stun = true): number | false {
    if (!override) return false;
    return super.electrocuteAct(shockDamage, source, siemensCoeff, safety, override, teslaShock, illusion, stun);
  }

  /** AttackingTarget(): anything but the living gets swarmer_act() */
  override unarmedAttack(target: Atom, proximity: boolean) {
    if (this.stat !== Stat.Conscious) return;
    if (!(target instanceof Living)) {
      swarmerAct(target, this);
      return;
    }
    return super.unarmedAttack(target, proximity);
  }

  /** AttackingTarget(): swarmer_act() on anything but the living */
  override attackTarget(t: Atom): boolean {
    if (!(t instanceof Living)) return swarmerAct(t, this);
    return super.attackTarget(t);
  }

  /** CtrlClickOn(): swarmer_act() on anything next to it, the living included */
  override ctrlClickOn(A: Atom) {
    this.faceAtom(A);
    if (!this.loc?.isTurf()) return;
    if (this.nextMove > world.time) return;
    if (!A.adjacent(this)) return;
    swarmerAct(A, this);
  }

  /** Fabricate(): the warning about a bad spot doesn't stop it */
  fabricate(path: string, cost = 0): Atom | null {
    if (!this.loc?.isTurf()) this.toChat("<span class='warning'>This is not a suitable location for fabrication. We need more space.</span>");
    if (this.resources >= cost) this.resources -= cost;
    else {
      this.toChat("<span class='warning'>You do not have the necessary resources to fabricate this object.</span>");
      return null;
    }
    return world.spawn(path, this.loc);
  }

  /** Integrate(): materials into resources */
  integrate(target: Movable): boolean {
    const resourceGain = integrateAmount(target);
    if (this.resources + resourceGain > this.maxResources) {
      this.toChat("<span class='warning'>We cannot hold more materials!</span>");
      return true;
    }
    if (resourceGain) {
      this.resources += resourceGain;
      this.doAttackAnimation(target);
      this.changeNextMove(CLICK_CD_MELEE);
      world.spawn("/obj/effect/temp_visual/swarmer/integrate", target.getTurf());
      if (target instanceof Stack) {
        target.use(1);
        if (target.amount) return true;
      }
      target.qdel();
      return true;
    }
    this.toChat(`<span class='warning'>${e(target.name)} is incompatible with our internal matter recycler.</span>`);
    return false;
  }

  /** DisIntegrate(): a light explosion on just that */
  disIntegrate(target: Atom) {
    world.spawn("/obj/effect/temp_visual/swarmer/disintegration", target.getTurf());
    this.doAttackAnimation(target);
    this.changeNextMove(CLICK_CD_MELEE);
    target.exAct(EXPLODE_LIGHT);
  }

  /** DisperseTarget(): not killing, just removing. Energy cuffs and a bluespace hop somewhere safe */
  async disperseTarget(target: Living) {
    if (target === this) return;
    if (!isStationLevel(this.z) && !isMiningLevel(this.z)) {
      this.toChat("<span class='warning'>Our bluespace transceiver cannot locate a viable bluespace link, our teleportation abilities are useless in this area.</span>");
      return;
    }
    this.toChat("<span class='info'>Attempting to remove this being from our presence.</span>");
    if (!(await this.doMob(target, 30))) return;
    const F = findSafeTurf(this.z, null, true);
    if (!F) return;
    // Energy cuffs keep a human away a little longer
    if (target instanceof Human && !target.handcuffed) {
      target.cuffHands(world.spawn<Item>("/obj/item/restraints/handcuffs/energy/used", target));
      log(LogCategory.Attack, `${this.userkey}/${this.name} has handcuffed ${target.userkey ?? "npc"}/${target.name}`);
    }
    doSparks(4, true, target);
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    doTeleport(target, F, { channel: TELEPORT_CHANNEL_BLUESPACE });
  }

  /** DismantleMachine(): five sheets of metal, the parts, the contents and any computer board */
  async dismantleMachine(target: Machinery) {
    this.doAttackAnimation(target);
    this.toChat("<span class='info'>We begin to dismantle this machine. We will need to be uninterrupted.</span>");
    world.spawn("/obj/effect/temp_visual/swarmer/dismantle", target.getTurf());
    if (!(await this.doMob(target, 100))) return;
    this.toChat("<span class='info'>Dismantling complete.</span>");
    const Tsec = target.getTurf();
    world.spawn<Stack>("/obj/item/stack/sheet/metal", Tsec).amount = 5;
    for (const I of componentParts(target)) I.forceMove(Tsec);
    world.spawn("/obj/effect/temp_visual/swarmer/disintegration", target.getTurf());
    for (const c of [...target.contents]) if (c instanceof Movable) c.forceMove(Tsec);
    if (target.isType("/obj/machinery/computer") && target.circuit && typeExists(target.circuit)) world.spawn(target.circuit, Tsec);
    target.qdel();
  }

  /** CreateTrap() */
  createTrap() {
    if (this.loc?.contents.some((c) => c.isType("/obj/structure/swarmer/trap"))) {
      this.toChat("<span class='warning'>There is already a trap here. Aborting.</span>");
      return;
    }
    this.fabricate("/obj/structure/swarmer/trap", 5);
  }

  /** CreateBarricade() */
  async createBarricade() {
    if (this.loc?.contents.some((c) => c.isType("/obj/structure/swarmer/blockade"))) {
      this.toChat("<span class='warning'>There is already a blockade here. Aborting.</span>");
      return;
    }
    if (this.resources < 5) {
      this.toChat("<span class='warning'>We do not have the resources for this!</span>");
      return;
    }
    if (await this.doMob(this, 10)) this.fabricate("/obj/structure/swarmer/blockade", 5);
  }

  /** CreateSwarmer(): a new shell, which a ghost can wake */
  async createSwarmer() {
    this.toChat("<span class='info'>We are attempting to replicate ourselves. We will need to stand still until the process is complete.</span>");
    if (this.resources < 50) {
      this.toChat("<span class='warning'>We do not have the resources for this!</span>");
      return;
    }
    if (!this.loc?.isTurf()) {
      this.toChat("<span class='warning'>This is not a suitable location for replicating ourselves. We need more room.</span>");
      return;
    }
    if (!(await this.doMob(this, 100))) return;
    const createtype = this.swarmerTypeToCreate();
    if (createtype && this.fabricate(createtype, 50)) this.playSound("sound/items/poster_being_created.ogg", 50, true, -1);
  }

  /** SwarmerTypeToCreate(): what replicating makes, a shell for a ghost */
  swarmerTypeToCreate(): string | null {
    return "/obj/effect/mob_spawn/swarmer";
  }

  /** RepairSelf() */
  async repairSelf() {
    if (!this.loc?.isTurf()) return;
    this.toChat("<span class='info'>Attempting to repair damage to our body, stand by...</span>");
    if (await this.doMob(this, 100)) {
      this.adjustHealth(-100);
      this.toChat("<span class='info'>We successfully repaired ourselves.</span>");
    }
  }

  /** ToggleLight() */
  toggleLight() {
    this.lightRange = this.lightRange ? 0 : 3;
  }

  /** swarmer_chat(): every swarmer hears it, and every ghost with a follow link */
  swarmerChat(msg: string) {
    const rendered = `<B>Swarm communication - ${e(this.name)}</b> ${sayQuote(this, msg, ["robot"], null)}`;
    for (const M of world.mobs) {
      if (M instanceof Swarmer) M.toChat(rendered);
      if (M instanceof Observer) M.toChat(`${followLink(this)} ${rendered}`);
    }
  }

  /** ContactSwarmers() */
  async contactSwarmers() {
    const message = (await prompts.text(this, "Swarmer contact", "Announce to other swarmers", MAX_MESSAGE_LEN))?.trim();
    if (message) this.swarmerChat(message);
  }
}

/** The /obj/screen/swarmer buttons and their screen_locs */
const SWARMER_BUTTONS: { id: string; name: string; desc: string; state: string; loc: string; click: (S: Swarmer) => void }[] = [
  { id: "trap", name: "Create trap (Costs 5 Resources)", desc: "Creates a trap that will nonlethally shock any non-swarmer that attempts to cross it. (Costs 5 resources)", state: "ui_trap", loc: "CENTER-1:16,SOUTH:5", click: (S) => S.createTrap() },
  { id: "barricade", name: "Create barricade (Costs 5 Resources)", desc: "Creates a destructible barricade that will stop any non swarmer from passing it. Also allows disabler beams to pass through. (Costs 5 resources)", state: "ui_barricade", loc: "CENTER:16,SOUTH:5", click: (S) => void S.createBarricade() },
  { id: "replicate", name: "Replicate (Costs 50 Resources)", desc: "Creates another of our kind.", state: "ui_replicate", loc: "EAST-1:28,SOUTH:5", click: (S) => void S.createSwarmer() },
  { id: "repair", name: "Repair self", desc: "Repairs damage to our body.", state: "ui_self_repair", loc: "CENTER+1:18,SOUTH:5", click: (S) => void S.repairSelf() },
  { id: "light", name: "Toggle light", desc: "Toggles our inbuilt light on or off.", state: "ui_light", loc: "CENTER-2:14,SOUTH:5", click: (S) => S.toggleLight() },
  { id: "contact", name: "Contact swarmers", desc: "Sends a message to all other swarmers, should they exist.", state: "ui_contact_swarmers", loc: "WEST:6,SOUTH:5", click: (S) => void S.contactSwarmers() },
];

/** The dormant shell a ghost wakes up */
export class SwarmerShell extends MobSpawn {
  override type = "/obj/effect/mob_spawn/swarmer";
  override initialize() {
    super.initialize();
    const A = this.getTurf()?.area;
    if (A) notifyGhosts(`A swarmer shell has been created in ${e(A.name)}.`, { sound: "sound/effects/bin_close.ogg", source: this, action: "attack", flashwindow: false, ignoreKey: "swarmer" });
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    user.toChat("<span class='notice'>Picking up the swarmer may cause it to activate. You should be careful about this.</span>");
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver") && user.intent !== Intent.Harm) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} deactivates ${e(this.name)}.</span>`, `<span class='notice'>After some fiddling, you find a way to disable ${e(this.name)}'s power source.</span>`, "<span class='italics'>You hear clicking.</span>");
      world.spawn("/obj/item/deactivated_swarmer", this.getTurf());
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** /obj/structure/swarmer: an electromagnetic pulse takes them apart */
abstract class SwarmerStructure extends Structure {
  override empAct(severity: number) {
    super.empAct(severity);
    this.qdel();
  }
}
/** A trap that shocks anything living but a swarmer, without hurting it, then falls apart */
export class SwarmerTrap extends SwarmerStructure {
  override type = "/obj/structure/swarmer/trap";
  override crossed(thing: Movable, oldLoc: Atom | null) {
    if (thing instanceof Living && !(thing instanceof Swarmer)) {
      this.playSound("sound/effects/snap.ogg", 50, true, -1);
      thing.electrocuteAct(0, this, 1, true, true);
      if (thing instanceof Cyborg) thing.paralyze(100);
      this.qdel();
    }
    super.crossed(thing, oldLoc);
  }
}
/** Barricades: walls to everyone but swarmers */
export class SwarmerBlockade extends SwarmerStructure {
  override type = "/obj/structure/swarmer/blockade";
  override canPass(mover: Movable) {
    return mover instanceof Swarmer || mover.isType("/obj/item/projectile/beam/disabler");
  }
}

/** swarmer_event.dm: a shell turns up at the gateway, maybe with a report from Central Command */
class SpawnSwarmer extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spawn_swarmer";
  override start() {
    const floors = stage()?.floors();
    if (this.findSwarmer() || (!theGateway && !floors?.length)) return;
    world.spawn("/obj/effect/mob_spawn/swarmer", floors?.length ? pick(floors) : theGateway!.getTurf());
    if (floors) return;
    // A 25% chance to tell the crew
    if (prob(25)) {
      let swarmerReport = `{size=large}**${commandName()} High-Priority Update**{/size}`;
      swarmerReport += "\n\nOur long-range sensors have detected an odd signal emanating from your station's gateway. We recommend immediate investigation of your gateway, as something may have come through.";
      printCommandReport(swarmerReport, "", true);
    }
  }
  /** find_swarmer(): a swarmer with a player already about */
  private findSwarmer() {
    return [...world.mobs].some((L) => L instanceof Swarmer && L.client);
  }
}
registerEvent({ id: "spawn_swarmer", name: "Spawn Swarmer Shell", path: "/datum/round_event_control/spawn_swarmer", fallbackWeight: 7, maxOccurrences: 1, earliest: 30, minPlayers: 15, event: SpawnSwarmer });

registerType(SWARMER, Swarmer);
registerType("/obj/effect/mob_spawn/swarmer", SwarmerShell);
registerType("/obj/structure/swarmer/trap", SwarmerTrap);
registerType("/obj/structure/swarmer/blockade", SwarmerBlockade);

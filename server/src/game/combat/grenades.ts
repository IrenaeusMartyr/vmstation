// The grenades that aren't chemical grenades, ported from game/objects/items/grenades/: flashbangs, EMP grenades, smoke
// bombs, the syndicate minibomb and its concussion and frag versions, the gluon grenade, the antigravity grenade,
// delivery grenades, clusterbusters with their segments and payload spawners, the improvised firebomb, and the C-4 and
// X-4 plastic explosives. The base grenade (timer, priming, clumsiness) is in combat/weapons.ts; chemical grenades are
// in combat/chem_grenades.ts.
import { globalProc } from "../../engine/datum";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Stat, NOBLUDGEON } from "../../engine/mob";
import { type Item, SuicideDamage } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { dirTo } from "@vmstation/shared";
import { Grenade } from "./weapons";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { explosion, empulse } from "../explosion";
import { SmokeSpread } from "../effects/smoke";
import { doSparks } from "../effects/effects";
import { radiationPulse } from "../radiation";
import { addForcedGravity } from "../power/gravity";
import { Wires, isWireTool } from "../wires";
import { notifyGhosts } from "../mobs/observer";
import { messageAdmins } from "../announce";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick, pickWeight, prob, rand, pTheir, pTheyre } from "../util";
import type { AntagClass } from "../mind";
import { NukeOp } from "../antag/nukeops";
import { Traitor } from "../antag/traitor";
import { Changeling } from "../antag/changeling";
import { Cultist } from "../antag/cult";
import { ClockServant } from "../antag/clockcult";
import { Revolutionary } from "../antag/revolution";
import { BloodBrother } from "../antag/brothers";
import { Ninja } from "../antag/ninja";
import { Fugitive } from "../antag/fugitives";
import { AshWalkerAntag, PirateAntag } from "../ghost_roles";
import { Ert } from "../antag/ert";
import { Wizard } from "../antag/wizard";

const e = escapeHtml;
const getDist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const where = (T: Turf | null) => (T ? `${T.area?.name ?? "nowhere"} (${T.x}, ${T.y}, ${T.z})` : "nowhere");

/** step_away(): one step directly away from something */
function stepAway(M: Movable, from: Atom): boolean {
  const d = dirTo(from.x, from.y, M.x, M.y);
  return d ? M.step(d) : false;
}

// ---- flashbang.dm ----

export class Flashbang extends Grenade {
  override type = "/obj/item/grenade/flashbang";
  /** How many tiles away mobs are stunned */
  flashbangRange = 7;

  override prime() {
    this.updateMob();
    const T = this.getTurf();
    if (!T) return;
    doSparks(rand(5, 9), this);
    world.playSound(T, "sound/weapons/flashbang.ogg", 100, true, 8);
    // The flash of light: a lighting object for a moment
    const glow = world.spawn<Item>("/obj/effect/dummy/lighting_obj", T);
    glow.lightRange = this.flashbangRange + 2;
    glow.lightPower = 4;
    glow.lightColor = "#ffffff";
    glow.addTimer(() => glow.qdel(), 2);
    for (const M of world.mobsInView(T, this.flashbangRange)) if (M instanceof Living) this.bang(M.getTurf(), M);
    this.qdel();
  }
  /** bang(): the flash, then the bang, both worse the closer they are */
  bang(T: Turf | null, M: Living) {
    if (M.stat === Stat.Dead) return;
    M.toChat("<span class='warning'>BANG</span>");
    const here = this.getTurf();
    const distance = here && T ? Math.max(0, getDist(here, T)) : 0;
    // Flash
    if (M.flashAct(1, false, true)) M.paralyze(Math.max(200 / Math.max(1, distance), 60));
    // Bang. Holding it, or standing on it, gets the full blast
    if (!distance || this.loc === M || this.loc === M.loc) {
      M.paralyze(200);
      M.soundbangAct(1, 200, 10, 15);
    } else {
      if (distance <= 1) M.paralyze(30);
      M.soundbangAct(1, Math.max(200 / Math.max(1, distance), 60), rand(0, 5));
    }
  }
}

// ---- emgrenade.dm ----

export class EmpGrenade extends Grenade {
  override type = "/obj/item/grenade/empgrenade";
  override prime() {
    this.updateMob();
    empulse(this, 4, 10);
    this.qdel();
  }
}

// ---- smokebomb.dm ----

/** The words scribbled on smoke grenades */
const BRUH_MOMENT = ["Dank", "Hip", "Lit", "Based", "Robust", "Bruh", "Nyagger"];
export class Smokebomb extends Grenade {
  override type = "/obj/item/grenade/smokebomb";
  override initialize() {
    super.initialize();
    this.desc = `The word '${pick(BRUH_MOMENT)}' is scribbled on it in crayon.`;
  }
  /** Bad smoke, and it burns any blob nearby */
  override prime() {
    this.updateMob();
    this.playSound("sound/effects/smoke.ogg", 50, true, -3);
    new SmokeSpread("/obj/effect/particle_effect/smoke/bad").setUp(4, this).start();
    const T = this.getTurf();
    if (T) {
      for (const n of world.turfsInRange(T, 8)) {
        for (const B of n.contents) {
          if (!B.isType("/obj/structure/blob") || !world.lineOfSight(n, T)) continue;
          (B as Obj).takeDamage(Math.floor(30 / (getDist(B, this) + 1)), "burn", "melee", false);
        }
      }
    }
    this.qdel();
  }
}

// ---- syndieminibomb.dm ----

export class SyndieMinibomb extends Grenade {
  override type = "/obj/item/grenade/syndieminibomb";
  override prime() {
    this.updateMob();
    explosion(this.loc, 1, 2, 4, 0, true, false, 2);
    this.qdel();
  }
}
/** The HE grenade, and the frag grenade with it */
export class ConcussionGrenade extends SyndieMinibomb {
  override type = "/obj/item/grenade/syndieminibomb/concussion";
  override prime() {
    this.updateMob();
    explosion(this.loc, 0, 2, 3, 0, true, false, 3);
    this.qdel();
  }
}

/** The gluon grenade: radiation, and a freezing burst that ices the floors and saps everyone on them */
export class GluonGrenade extends Grenade {
  override type = "/obj/item/grenade/gluon";
  freezeRange = 4;
  radDamage = 350;
  staminaDamage = 30;
  override prime() {
    this.updateMob();
    const here = this.getTurf();
    if (here) world.playSound(here, "sound/effects/empulse.ogg", 50, true);
    radiationPulse(this, this.radDamage);
    if (here) {
      for (const T of world.turfsInRange(here, this.freezeRange)) {
        if (!T.isType("/turf/open/floor") || !world.lineOfSight(T, here)) continue;
        // TURF_WET_PERMAFROST for six minutes
        (T as Turf & { makeWet?(level: number, ds: number): void }).makeWet?.(3, 3600);
        for (const L of [...T.contents]) {
          if (!(L instanceof Carbon)) continue;
          L.adjustStaminaLoss(this.staminaDamage);
          L.bodytemperature -= 230;
        }
      }
    }
    this.qdel();
  }
}

// ---- antigravity.dm ----

export class AntigravityGrenade extends Grenade {
  override type = "/obj/item/grenade/antigravity";
  range = 7;
  forcedValue = 0;
  duration = 300;
  override prime() {
    this.updateMob();
    const here = this.getTurf();
    if (here) {
      for (const T of world.turfsInRange(here, this.range)) {
        if (!world.lineOfSight(T, here)) continue;
        const remove = addForcedGravity(T, this.forcedValue);
        globalProc.addTimer(remove, this.duration);
      }
    }
    this.qdel();
  }
}

// ---- spawnergrenade.dm ----

/** spawn_and_random_walk(): spawns `amount` of a type (or a random pick from a list), each maybe wandering a few steps */
export function spawnAndRandomWalk(spawnType: string | string[], target: Atom, amount: number, walkChance = 100, maxWalk = 3, alwaysMaxWalk = false): Movable[] {
  const T = target.getTurf();
  if (!T) return [];
  const spawned: Movable[] = [];
  for (let j = 1; j <= amount; j++) {
    const X = world.spawn<Movable>(Array.isArray(spawnType) ? pick(spawnType) : spawnType, T);
    spawned.push(X);
    if (alwaysMaxWalk || prob(walkChance)) {
      const stepCount = alwaysMaxWalk ? maxWalk : rand(1, maxWalk);
      for (let i = 1; i <= stepCount; i++) X.step(pick([1, 2, 4, 8]));
    }
  }
  return spawned;
}

/** Delivery grenades: a quick flash, then the payload (carp, viscerators, bees, clowns...) spread out */
export class SpawnerGrenade extends Grenade {
  override type = "/obj/item/grenade/spawnergrenade";
  /** spawner_type: a type, or a list of types to pick from */
  spawnerType: string | string[] | null = null;
  deliveryamt = 1;
  override initialize() {
    super.initialize();
    const st = resolvedVars(this.type).spawnerType as unknown;
    const asPath = (x: unknown) => (typeof x === "string" ? x : ((x as { $type?: string } | null)?.$type ?? null));
    if (Array.isArray(st)) this.spawnerType = st.map(asPath).filter((x): x is string => !!x);
    else this.spawnerType = asPath(st);
    this.deliveryamt = Number(resolvedVars(this.type).deliveryamt ?? 1);
  }
  override prime() {
    this.updateMob();
    if (this.spawnerType && this.deliveryamt) {
      const T = this.getTurf();
      if (T) {
        // A quick flash
        world.playSound(T, "sound/effects/phasein.ogg", 100, true);
        for (const C of world.mobsInView(T)) if (C instanceof Carbon) C.flashAct();
        // The critters, spread out
        this.afterspawn(spawnAndRandomWalk(this.spawnerType, T, this.deliveryamt, 50));
      }
    }
    this.qdel();
  }
  afterspawn(_spawned: Movable[]) {}
}

// ---- clusterbuster.dm ----

/** Clusterbusters: a cluster of payload grenades, and some segments that each release a few more */
export class Clusterbuster extends Grenade {
  override type = "/obj/item/grenade/clusterbuster";
  baseState = "clusterbang";
  payload = "/obj/item/grenade/flashbang/cluster";
  payloadSpawner = "/obj/effect/payload_spawner";
  primeSound = "sound/weapons/armbomb.ogg";
  minSpawned = 4;
  maxSpawned = 8;
  segmentChance = 35;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    const asPath = (x: unknown, fallback: string) => (typeof x === "string" ? x : ((x as { $type?: string } | null)?.$type ?? fallback));
    this.baseState = String(v.baseState ?? this.baseState);
    this.payload = asPath(v.payload, this.payload);
    this.payloadSpawner = asPath(v.payloadSpawner, this.payloadSpawner);
    this.primeSound = String(v.primeSound ?? this.primeSound);
  }
  override prime() {
    this.updateMob();
    let numspawned = rand(this.minSpawned, this.maxSpawned);
    let again = 0;
    for (let more = numspawned; more > 0; more--) {
      if (prob(this.segmentChance)) {
        again++;
        numspawned--;
      }
    }
    const loc = this.dropLocation();
    if (loc) {
      for (let i = 1; i <= again; i++) world.spawn<ClusterbusterSegment>("/obj/item/grenade/clusterbuster/segment", loc).fromBase(this);
      spawnPayload(this.payloadSpawner, loc, this.payload, numspawned);
    }
    this.playSound(this.primeSound, 75, true, -3);
    this.qdel();
  }
  dropLocation(): Atom | null {
    return this.getTurf();
  }
}

/** A segment of a clusterbuster: rolls a few tiles away, then releases its own payload */
export class ClusterbusterSegment extends Clusterbuster {
  override type = "/obj/item/grenade/clusterbuster/segment";
  override baseState = "clusterbang_segment";
  /** Initialize(mapload, base): copies the clusterbuster it came from, arms itself and rolls away */
  fromBase(base: Clusterbuster | null) {
    if (base) {
      this.name = `${base.name} segment`;
      this.baseState = `${base.baseState}_segment`;
      this.iconState = this.baseState;
      this.payloadSpawner = base.payloadSpawner;
      this.payload = base.payload;
      this.primeSound = base.primeSound;
      this.minSpawned = base.minSpawned;
      this.maxSpawned = base.maxSpawned;
    }
    this.iconState = `${this.baseState}_active`;
    this.active = true;
    const from = this.loc;
    for (let i = 1, steps = rand(1, 4); i <= steps; i++) if (from) stepAway(this, from);
    this.addTimer(() => this.prime(), rand(15, 60));
  }
  override prime() {
    const loc = this.dropLocation();
    if (loc) spawnPayload(this.payloadSpawner, loc, this.payload, rand(this.minSpawned, this.maxSpawned));
    this.playSound(this.primeSound, 75, true, -3);
    this.qdel();
  }
}

/**
 * /obj/effect/payload_spawner: armed payload grenades that each go off a few seconds later. The random slime spawners
 * scatter random slime extracts instead, which the volatile kind sets reacting.
 */
function spawnPayload(spawnerType: string, loc: Atom, type: string, numspawned: number) {
  const spawner = world.spawn<Movable>(spawnerType, loc);
  const volatile = spawnerType === "/obj/effect/payload_spawner/random_slime/volatile";
  for (let loop = 1; loop <= numspawned; loop++) {
    if (spawnerType.startsWith("/obj/effect/payload_spawner/random_slime")) {
      const P = world.spawn(pick(subtypesOf("/obj/item/slime_extract")), spawner.loc!);
      if (volatile) P.addTimer(() => activateSlime(P as Item), rand(15, 60));
    } else {
      const P = world.spawn(type, spawner.loc!);
      if (P instanceof Grenade) {
        P.active = true;
        P.addTimer(() => P.prime(), rand(15, 60));
      }
    }
    // The spawner steps away from its own location, which does nothing; kept as in the original
    for (let i = 1, steps = rand(1, 4); i <= steps; i++) stepAway(spawner, spawner.loc ?? spawner);
  }
  spawner.qdel();
}

/** slime_extract/activate_slime(): one of the extract's own activation reagents */
function activateSlime(P: Item) {
  if (P.destroyed) return;
  const reagents = (P as Item & { reagents?: { add(path: string, amount: number): void } }).reagents;
  const chems = (resolvedVars(P.type).activateReagents ?? []) as unknown[];
  if (!reagents || !Array.isArray(chems) || !chems.length) return;
  let chem = String(pick(chems));
  let amount = 5;
  // In the rare case of another rainbow
  if (chem === "lesser plasma") {
    chem = "/datum/reagent/toxin/plasma";
    amount = 4;
  }
  if (chem === "holy water and uranium") {
    chem = "/datum/reagent/uranium";
    reagents.add("/datum/reagent/water/holywater", 1);
  }
  reagents.add(chem, amount);
}

/** The random clusterbuster: becomes a random kind */
export class RandomClusterbuster extends Clusterbuster {
  override type = "/obj/item/grenade/clusterbuster/random";
  override initialize() {
    super.initialize();
    const realType = pick(subtypesOf("/obj/item/grenade/clusterbuster"));
    if (this.loc) world.spawn(realType, this.loc);
    this.qdel();
  }
}

// ---- ghettobomb.dm ----

/** The improvised firebomb: a can of fuel with an unpredictable fuse */
export class IedCasing extends Grenade {
  override type = "/obj/item/grenade/iedcasing";
  override displayTimer = false;
  range = 3;
  /** Premature, dud, short fuse, long fuse, weighted */
  times: Record<string, number> = {};
  override initialize() {
    super.initialize();
    this.addOverlay({ icon: "icons/obj/grenade", state: "improvised_grenade_filled" });
    this.addOverlay({ icon: "icons/obj/grenade", state: "improvised_grenade_wired" });
    this.times = { "5": 10, "-1": 20, [String(rand(30, 80))]: 50, [String(rand(65, 180))]: 20 };
    this.detTime = Number(pickWeight(this.times));
    // A dud
    if (this.detTime < 0) {
      this.range = 1;
      this.detTime = rand(30, 80);
    } else this.range = pick([2, 2, 2, 3, 3, 3, 4]);
  }
  override attackSelf(user: Mob) {
    if (this.active || !this.clownCheck(user)) return;
    user.toChat(`<span class='warning'>You light the ${e(this.name)}!</span>`);
    const filled = this.addedOverlays.find((o) => o.state === "improvised_grenade_filled");
    if (filled) this.cutOverlay(filled);
    this.preprime(user, null, false);
  }
  /** A small explosion with a large fireball */
  override prime() {
    this.updateMob();
    explosion(this.loc, -1, -1, 2, 0, true, false, 4);
    this.qdel();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("You can't tell when it will explode!");
    return l;
  }
}

// ---- plastic.dm ----

/** /datum/wires/explosive/c4: two dud wires; cutting or pulsing any of them sets the charge off */
class C4Wires extends Wires {
  override holderType = "/obj/item/grenade/c4";
  override randomize = true;
  constructor(public C: C4) {
    super(C, []);
    this.addDuds(2);
    this.setup();
  }
  override interactable() {
    // No need to unscrew a panel on plastic explosives
    return true;
  }
  override onPulse() {
    this.C.prime();
  }
  override onCut() {
    this.C.prime();
  }
}

/** The battle cries for a C-4 suicide */
/** shout_syndicate_crap(): the battle cry for each allegiance, first match wins */
const syndicateCrap = (): [AntagClass, string][] => [
  [NukeOp, "FOR THE SYNDICATE!"],
  [Traitor, "FOR THE SYNDICATE!"],
  [Changeling, "FOR THE HIVE!"],
  [Cultist, "FOR NAR'SIE!"],
  [ClockServant, "FOR RATVAR!"],
  [Revolutionary, "VIVA LA REVOLUTION!"],
  [BloodBrother, "FOR MY BROTHER!"],
  [Ninja, "FOR THE SPIDER CLAN!"],
  [Fugitive, "FOR FREEDOM!"],
  [AshWalkerAntag, "I HAVE NO IDEA WHAT THIS THING DOES!"],
  [Ert, "FOR NANOTRASEN!"],
  [PirateAntag, "FOR ME MATEYS!"],
  [Wizard, "FOR THE FEDERATION!"],
];

/** C-4: plant it on something, and after its timer it blows a hole there. The wires set it off when tampered with */
export class C4 extends Grenade {
  override type = "/obj/item/grenade/c4";
  override detTime = 10;
  override displayTimer = false;
  target: Atom | null = null;
  plasticOverlay: { icon: string; state: string; layer: number } | null = null;
  directional = false;
  aimDir = 1;
  boomSizes: [number, number, number] = [0, 0, 3];
  fullDamageOnMobs = false;
  wires: C4Wires | null = null;

  override initialize() {
    super.initialize();
    this.itemFlags |= NOBLUDGEON;
    this.plasticOverlay = { icon: this.icon, state: `${String(resolvedVars(this.type).itemState ?? "plastic-explosive")}2`, layer: 5 };
    this.wires = new C4Wires(this);
    // EMP_PROTECT_WIRES: an EMP doesn't pulse the wires
  }
  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    this.target = null;
    super.destroy();
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isTool("screwdriver")) {
      user.toChat("<span class='notice'>The wire panel can be accessed without a screwdriver.</span>");
      return true;
    }
    if (isWireTool(I)) {
      this.wires?.interact(user);
      return true;
    }
    return super.attackBy(I, user, params);
  }
  override prime() {
    if (this.destroyed) return;
    let location: Turf | null = null;
    const target = this.target;
    if (target) {
      if (!target.destroyed) {
        location = target.getTurf();
        if (this.plasticOverlay) target.cutOverlay(this.plasticOverlay);
        if (!target.isType("/mob") || this.fullDamageOnMobs) target.exAct(2, target);
      }
    } else location = this.getTurf();
    if (location) {
      if (this.directional && target && target.density) {
        const step = (from: Turf) => world.turfAt(from.x + (this.aimDir & 4 ? 1 : this.aimDir & 8 ? -1 : 0), from.y + (this.aimDir & 1 ? 1 : this.aimDir & 2 ? -1 : 0), from.z);
        const T = step(location);
        const beyond = T ? step(T) : null;
        explosion(beyond, this.boomSizes[0], this.boomSizes[1], this.boomSizes[2]);
      } else explosion(location, this.boomSizes[0], this.boomSizes[1], this.boomSizes[2]);
    }
    this.qdel();
  }
  /** receive_signal(): an assembly sets it off */
  receiveSignal() {
    this.prime();
  }
  /** attack_self(): set the timer, in seconds */
  override attackSelf(user: Mob) {
    void (async () => {
      const text = await prompts.text(user, "Timer", "Please set the timer.", 16);
      let newtime = Number(text ?? 10);
      if (!Number.isFinite(newtime)) newtime = 0;
      if (user.getActiveHeld() !== this) return;
      newtime = Math.max(10, Math.min(60000, newtime));
      this.detTime = newtime;
      user.toChat(`Timer set for ${this.detTime} seconds.`);
    })();
  }
  /** afterattack(): aim it, and plant it on whatever is next to you */
  override afterAttack(AM: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    super.afterAttack(AM, user, flag, params);
    const ut = user.getTurf();
    const at = AM.getTurf();
    if (ut && at) this.aimDir = dirTo(ut.x, ut.y, at.x, at.y);
    if (!flag) return;
    user.toChat(`<span class='notice'>You start planting ${e(this.name)}. The timer is set to ${this.detTime}...</span>`);
    void (async () => {
      if (!(await user.doAfter(30, AM))) return;
      if (!user.isHolding(this) || !user.unequip(this)) return;
      this.target = AM;
      messageAdmins(`${e(user.ckey ?? user.name)} planted ${e(this.name)} on ${e(AM.name)} at ${e(where(AM.getTurf()))} with ${this.detTime} second fuse`);
      log(LogCategory.Game, `${user.ckey ?? user.name} planted ${this.name} on ${AM.name} at ${where(user.getTurf())} with a ${this.detTime} second fuse`);
      notifyGhosts(`${e(user.name)} has planted a ${e(this.name)} on ${e(AM.name)} with a ${this.detTime} second fuse!`, { source: AM, action: "orbit", header: "Bomb Planted" });
      this.forceMove(null);
      // A throwing star can't fly so well with a brick of C-4 on it
      if (AM.isType("/obj/item")) {
        const I = AM as Item & { throwSpeed: number; throwRange: number; embedding: Record<string, number> | null };
        I.throwSpeed = Math.max(1, I.throwSpeed - 3);
        I.throwRange = Math.max(1, I.throwRange - 3);
        if (I.embedding) I.embedding = { ...I.embedding, embedChance: 0 };
      }
      if (this.plasticOverlay) AM.addOverlay(this.plasticOverlay);
      user.toChat(`<span class='notice'>You plant the bomb. Timer counting down from ${this.detTime}.</span>`);
      this.addTimer(() => this.prime(), this.detTime * 10);
    })();
  }
  /** shout_syndicate_crap(): the last words of someone holding a C-4 over their head */
  shoutSyndicateCrap(M: Mob | null) {
    if (!M) return;
    let messageSay = "FOR NO RAISIN!";
    const mind = M.mind;
    if (mind) for (const [type, cry] of syndicateCrap()) if (mind.hasAntagDatum(type)) {
      messageSay = cry;
      break;
    }
    M.say(messageSay);
  }
  override suicideAct(user: Mob): SuicideDamage | Promise<SuicideDamage> {
    messageAdmins(`${e(user.ckey ?? user.name)} suicided with ${e(this.name)} at ${e(where(user.getTurf()))}`);
    log(LogCategory.Game, `${user.ckey ?? user.name} suicided with ${this.name} at ${where(user.getTurf())}`);
    user.visibleMessage(`<span class='suicide'>${e(user.name)} activates ${e(this.name)} and holds it above ${pTheir(user)} head! It looks like ${pTheyre(user)} going out with a bang!</span>`);
    this.shoutSyndicateCrap(user);
    // A cheap imitation of the explosion, since priming here would go wrong
    explosion(user, 0, 2, 0);
    if (user instanceof Living) user.gib(true, true);
    this.qdel();
    return SuicideDamage.None;
  }
}

/** X-4: a shaped, directional charge. Fairly safe next to it, much less so on the other side of the wall */
export class X4 extends C4 {
  override type = "/obj/item/grenade/c4/x4";
  override directional = true;
  override boomSizes: [number, number, number] = [0, 2, 5];
}

registerType("/obj/item/grenade/flashbang", Flashbang);
registerType("/obj/item/grenade/empgrenade", EmpGrenade);
registerType("/obj/item/grenade/smokebomb", Smokebomb);
registerType("/obj/item/grenade/syndieminibomb", SyndieMinibomb);
registerType("/obj/item/grenade/syndieminibomb/concussion", ConcussionGrenade);
registerType("/obj/item/grenade/gluon", GluonGrenade);
registerType("/obj/item/grenade/antigravity", AntigravityGrenade);
registerType("/obj/item/grenade/spawnergrenade", SpawnerGrenade);
registerType("/obj/item/grenade/clusterbuster", Clusterbuster);
registerType("/obj/item/grenade/clusterbuster/segment", ClusterbusterSegment);
registerType("/obj/item/grenade/clusterbuster/random", RandomClusterbuster);
registerType("/obj/item/grenade/iedcasing", IedCasing);
registerType("/obj/item/grenade/c4", C4);
registerType("/obj/item/grenade/c4/x4", X4);

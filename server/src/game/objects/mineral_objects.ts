// Things made of plasma, uranium and bananium besides the walls and floors (turfs/mineral_turfs.ts): the plasma
// and uranium airlocks (airlock_types.dm), false walls (false_walls.dm) and statues (statues.dm), plus the art
// component (datums/components/art.dm) that gives a moodlet to whoever admires a statue or a framed photo.
import { BulletAct, colourMatrix, ColourPriority } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Airlock } from "../machinery/airlock";
import { FalseWall } from "./false_walls";
import { Structure } from "./structures";
import { UraniumWall, spawnPlasma, heatOf } from "../turfs/mineral_turfs";
import { radiationPulse } from "../radiation";
import { addMoodEvent } from "../mood";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";

function adminNote(msg: string) {
  log(LogCategory.Game, msg);
  for (const p of world.clients()) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${e(msg)}</span>`);
}

// ---- airlocks ----
export class UraniumAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/uranium";
  lastEvent = 0;
  /** process(): every couple of seconds, a coin flip for a pulse; the machinery's own process() result is dropped */
  override process(seconds: number) {
    if (world.time > this.lastEvent + 20) {
      if (prob(50)) this.radiate();
      this.lastEvent = world.time;
    }
    super.process(seconds);
    return undefined;
  }
  /** radiate() */
  radiate() {
    radiationPulse(this.getTurf()!, 150);
  }
}
registerType("/obj/machinery/door/airlock/uranium", UraniumAirlock);

export class PlasmaAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/plasma";
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override async attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma airlock ignited by ${user.userkey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.plasmaBurn(heat);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** PlasmaBurn(): 500 moles of burning plasma and an empty door frame */
  plasmaBurn(_temperature: number) {
    const t = this.getTurf();
    if (!t || this.destroyed) return;
    spawnPlasma(t, 500, 1000);
    const DA = world.spawn<Atom & { glass: boolean; heatProofFinished: boolean | number; updateIcon(): void; updateName(): void }>("/obj/structure/door_assembly", this.loc);
    if (this.glass) DA.glass = true;
    if (this.heatProof) DA.heatProofFinished = true;
    DA.updateIcon();
    DA.updateName();
    this.qdel();
  }
  /** BlockSuperconductivity(): we don't stop the heat */
  override blockSuperconductivity() {
    return false;
  }
}
registerType("/obj/machinery/door/airlock/plasma", PlasmaAirlock);

// ---- false walls ----
export class UraniumFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/uranium";
  lastEvent = 0;
  active = false;
  override attackBy(item: Item, user: Mob) {
    this.radiate();
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.radiate();
    return super.attackHand(user);
  }
  /** radiate(): the uranium walls about it join in, but not the false ones */
  radiate() {
    if (this.active || world.time <= this.lastEvent + 15) return;
    this.active = true;
    radiationPulse(this, 150);
    const here = this.getTurf();
    if (here) for (const T of world.turfsInRange(here, 1)) if (T !== here && T instanceof UraniumWall) T.radiate();
    this.lastEvent = world.time;
    this.active = false;
  }
}
registerType("/obj/structure/falsewall/uranium", UraniumFalseWall);

export class PlasmaFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/plasma";
  override attackBy(item: Item, user: Mob) {
    if (heatOf(item) > 300) {
      adminNote(`Plasma falsewall ignited by ${user.userkey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.burnBabyBurn();
      return true;
    }
    return super.attackBy(item, user);
  }
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.burnBabyBurn();
  }
  burnBabyBurn() {
    const t = this.getTurf();
    if (!t || this.destroyed) return;
    this.playSound("sound/items/welder.ogg", 100, true);
    spawnPlasma(t, 400, 1000);
    world.spawn("/obj/structure/girder/displaced", t);
    this.qdel();
  }
}
registerType("/obj/structure/falsewall/plasma", PlasmaFalseWall);

// ---- art ----
const BAD_ART = 12.5, GOOD_ART = 25, GREAT_ART = 50;
/** apply_moodlet() */
export function admireArt(m: Mob, art: Atom, impress: number) {
  m.visibleMessage(`${e(m.name)} stops to admire ${e(art.name)}.`, `<span class='notice'>You take in ${e(art.name)}, admiring the fine craftsmanship.</span>`);
  if (impress >= GREAT_ART) addMoodEvent(m, "artgreat", "artgreat");
  else if (impress >= GOOD_ART) addMoodEvent(m, "artgood", "artgood");
  else if (impress >= BAD_ART) addMoodEvent(m, "artok", "artok");
  else addMoodEvent(m, "artbad", "artbad");
}
/** How impressive something is, scaled by how intact it is (on_obj_examine) */
export function artValue(a: Atom): number {
  const own = (a as Atom & { impressiveness?: number }).impressiveness;
  const base = own ?? (a.isType("/obj/structure/statue") ? Number(resolvedVars(a.type).impressiveness ?? 15) : a.isType("/obj/structure/sign/picture_frame") ? 20 : a.isType("/obj/effect/decal/cleanable/crayon") && (a as Atom & { mural?: boolean }).mural ? 30 : 0);
  const o = a as Atom & { objIntegrity?: number; maxIntegrity?: number };
  return o.maxIntegrity ? base * ((o.objIntegrity ?? o.maxIntegrity) / o.maxIntegrity) : base;
}
// examining a work of art is admiring it
world.events.on("examinate", (user: Mob, target: Atom) => {
  if (!user.isType("/mob/living") || target === user) return;
  const v = artValue(target);
  if (v > 0) admireArt(user, target, v);
});

// ---- statues ----
export class Statue extends Structure {
  override type = "/obj/structure/statue";
  override density = true;
  override anchored = false;
  oreAmount = 5;
  materialDropType: string | null = "/obj/item/stack/sheet/metal";
  impressiveness = 15;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    if (typeof v.oreAmount === "number") this.oreAmount = v.oreAmount;
    const drop = v.materialDropType as { $type?: string } | string | null | undefined;
    if (drop !== undefined) this.materialDropType = typeof drop === "string" ? drop : drop?.$type ?? null;
    if (typeof v.impressiveness === "number") this.impressiveness = v.impressiveness;
  }
  /** on_attack_hand(): take a closer look */
  override attackHand(user: Mob) {
    user.toChat(`You start examining ${e(this.name)}.`);
    void user.doAfter(20, this).then((ok) => {
      if (ok) admireArt(user, this, artValue(this));
    });
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      this.playSound("sound/items/ratchet.ogg", 50, true);
      return true;
    }
    if (item.isTool("welder")) {
      user.visibleMessage(`${e(user.name)} is slicing apart the ${e(this.name)}.`, `<span class='notice'>You are slicing apart the ${e(this.name)}...</span>`);
      void item.useTool(this, user, 40, 50).then((ok) => {
        if (!ok || this.destroyed) return;
        user.visibleMessage(`${e(user.name)} slices apart the ${e(this.name)}.`, `<span class='notice'>You slice apart the ${e(this.name)}!</span>`);
        this.deconstruct(true);
      });
      return true;
    }
    return super.attackBy(item, user);
  }
  override deconstruct(disassembled = true) {
    const amt = this.oreAmount - (disassembled ? 0 : 2);
    if (this.materialDropType && amt > 0) world.spawn(this.materialDropType, this.getTurf(), { amount: amt });
    this.qdel();
  }
}
registerType("/obj/structure/statue", Statue);

export class UraniumStatue extends Statue {
  override type = "/obj/structure/statue/uranium";
  lastEvent = 0;
  radiateNow() {
    if (world.time > this.lastEvent + 15) {
      radiationPulse(this, 30);
      this.lastEvent = world.time;
    }
  }
  override attackBy(item: Item, user: Mob) {
    this.radiateNow();
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.radiateNow();
    return super.attackHand(user);
  }
  override bumpedBy(thing: Movable) {
    this.radiateNow();
    super.bumpedBy(thing);
  }
}
registerType("/obj/structure/statue/uranium", UraniumStatue);

export class PlasmaStatue extends Statue {
  override type = "/obj/structure/statue/plasma";
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (!P.nodamage && P.damageType === "fire" && !this.destroyed) {
      if (P.firer) adminNote(`Plasma statue ignited by ${(P.firer instanceof Mob ? P.firer.userkey : null) ?? P.firer.name} at ${this.x},${this.y},${this.z}`);
      else adminNote(`Plasma statue ignited by ${P.name}. No known firer, at ${this.x},${this.y},${this.z}`);
      this.plasmaBurn(2500);
    }
    return super.bulletAct(P, defZone);
  }
  override async attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300 && !this.destroyed) {
      adminNote(`Plasma statue ignited by ${user.userkey ?? user.name} at ${this.x},${this.y},${this.z}`);
      this.plasmaBurn(heat);
      return true;
    }
    return super.attackBy(item, user);
  }
  plasmaBurn(temp: number) {
    if (this.destroyed) return;
    const t = this.getTurf();
    if (t) spawnPlasma(t, this.oreAmount * 10, temp);
    this.deconstruct(false);
  }
}
registerType("/obj/structure/statue/plasma", PlasmaStatue);

export class BananiumStatue extends Statue {
  override type = "/obj/structure/statue/bananium";
  spamFlag = false;
  honk() {
    if (this.spamFlag) return;
    this.spamFlag = true;
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    this.addTimer(() => (this.spamFlag = false), 20);
  }
  override bumpedBy(thing: Movable) {
    this.honk();
    super.bumpedBy(thing);
  }
  override attackBy(item: Item, user: Mob) {
    this.honk();
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.honk();
    return super.attackHand(user);
  }
}
registerType("/obj/structure/statue/bananium", BananiumStatue);

// ---- the petrified statue (petrified_statue.dm): someone turned to stone ----
/** The mob being turned to stone, and for how long, picked up by the statue's New() */
let pendingPetrify: { L: import("../mobs/living").Living; timer: number | null } | null = null;
/** Every colour as its shade of grey: list(rgb(77,77,77), rgb(150,150,150), rgb(28,28,28), rgb(0,0,0)) */
const MARBLE = colourMatrix([77, 77, 77, 0, 150, 150, 150, 0, 28, 28, 28, 0, 0, 0, 0, 255, 0, 0, 0, 0].map((v) => v / 255));
/** petrify(): a statue with the mob inside, until its timer runs out */
export function petrify(L: import("../mobs/living").Living, statueTimer: number | null = null): boolean {
  if (!L.loc?.isTurf()) return false;
  const human = L.isType("/mob/living/carbon/human");
  const corgi = L.isType("/mob/living/simple_animal/pet/dog/corgi");
  if (!human && !corgi && !L.isType("/mob/living/carbon/monkey")) return false;
  pendingPetrify = { L, timer: statueTimer };
  try {
    const S = world.spawn<PetrifiedStatue>("/obj/structure/statue/petrified", L.loc);
    if (human) {
      S.name = `statue of ${L.name}`;
      (L as typeof L & { bleedsuppress?: boolean }).bleedsuppress = true;
      S.copyOverlays(L);
      S.addAtomColour(MARBLE, ColourPriority.Fixed);
    } else if (corgi) {
      S.name = "statue of a corgi";
      S.iconState = "corgi";
      S.desc = "If it takes forever, I will wait for you...";
    } else {
      S.name = "statue of a monkey";
      S.iconState = "monkey";
    }
  } finally {
    pendingPetrify = null;
  }
  return true;
}
export class PetrifiedStatue extends Statue {
  override type = "/obj/structure/statue/petrified";
  override anchored = true;
  /** It frees them eventually */
  timer = 240;
  petrified: import("../mobs/living").Living | null = null;
  override initialize() {
    super.initialize();
    const P = pendingPetrify;
    if (!P) return;
    if (P.timer) this.timer = P.timer;
    const L = P.L;
    this.petrified = L;
    L.buckledTo?.unbuckleMob(L, true);
    L.visibleMessage(`<span class='warning'>${e(L.name)}'s skin rapidly turns to marble!</span>`, "<span class='userdanger'>Your body freezes up! Can't... move... can't...  think...</span>");
    L.forceMove(this);
    L.traits.add(Trait.Mute, "statue_mute");
    (L as typeof L & { faction?: string[] }).faction?.push("mimic");
    L.traits.add(Trait.Godmode, "statue");
    // Stoning a hurt mob makes for an easier statue to shatter
    const o = this as Statue & { objIntegrity?: number; maxIntegrity?: number };
    o.objIntegrity = L.health + 100;
    o.maxIntegrity = o.objIntegrity;
    SSobj.processing.add(this);
  }
  process() {
    if (!this.petrified) return PROCESS_KILL;
    this.timer--;
    // They can't do anything while petrified
    this.petrified.stun(40);
    if (this.timer <= 0) {
      this.qdel();
      return PROCESS_KILL;
    }
  }
  override handleAtomDel(A: Atom) {
    if (A === this.petrified) this.petrified = null;
  }
  /** contents_explosion(): the stone takes it */
  override contentsExplosion() {}
  /** deconstruct(): smashed apart, they die with it */
  override deconstruct(disassembled = true) {
    if (!disassembled && this.petrified && !this.petrified.destroyed) this.petrified.dust();
    this.visibleMessage(`<span class='danger'>${e(this.name)} shatters!.</span>`);
    this.qdel();
  }
  /** Destroy(): whoever's inside walks out, carrying any damage the statue took */
  override destroy() {
    SSobj.processing.delete(this);
    const m = this.petrified;
    const t = this.getTurf();
    // An animated one gives up its body, and whoever was in it wakes up
    const S = this.loc;
    if (S instanceof Mob && S.isType("/mob/living/simple_animal/hostile/statue")) {
      this.forceMove(S.loc);
      if (S.mind && m && !m.destroyed) {
        S.mind.transferTo(m);
        m.paralyze(100);
        m.toChat("<span class='notice'>You slowly come back to your senses. You are in control of yourself again!</span>");
      }
      S.qdel();
    }
    for (const c of [...this.contents]) if (c !== m) c.forceMove(t);
    if (m && !m.destroyed) {
      m.traits.delete(Trait.Godmode, "statue");
      m.forceMove(t);
      m.traits.delete(Trait.Mute, "statue_mute");
      const o = this as Statue & { objIntegrity?: number; maxIntegrity?: number };
      // Any new damage the statue took goes to the mob
      const dmg = m.health - (o.objIntegrity ?? 0) + 100;
      if (dmg > 0) m.takeOverallDamage(dmg);
      const f = (m as typeof m & { faction?: string[] }).faction;
      if (f) f.splice(f.indexOf("mimic"), 1);
    }
    this.petrified = null;
    super.destroy();
  }
}
registerType("/obj/structure/statue/petrified", PetrifiedStatue);

// Things made of plasma, uranium and bananium besides the walls and floors (turfs/mineral_turfs.ts): the plasma
// and uranium airlocks (airlock_types.dm), false walls (false_walls.dm) and statues (statues.dm), plus the art
// component (datums/components/art.dm) that gives a moodlet to whoever admires a statue or a framed photo.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Airlock } from "../machinery/doors";
import { FalseWall, Structure } from "./structures";
import { radiate, spawnPlasma, heatOf } from "../turfs/mineral_turfs";
import { radiationPulse } from "../radiation";
import { addMoodEvent } from "../mood";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

function adminNote(msg: string) {
  log(LogCategory.Game, msg);
  for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${e(msg)}</span>`);
}

// ---- airlocks ----
export class UraniumAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/uranium";
  lastEvent = 0;
  override process(seconds: number) {
    const r = super.process(seconds);
    // every couple of seconds, a coin flip for a pulse
    if (world.time > this.lastEvent + 20) {
      if (prob(50)) radiationPulse(this, 150);
      this.lastEvent = world.time;
    }
    return r;
  }
}
registerType("/obj/machinery/door/airlock/uranium", UraniumAirlock);

export class PlasmaAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/plasma";
  override temperatureExpose(_air: unknown, temp: number) {
    if (temp > 300) this.plasmaBurn(temp);
  }
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300) {
      adminNote(`Plasma airlock ignited by ${user.ckey ?? user.name} at ${this.x},${this.y},${this.z}`);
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
    const da = world.spawn<Atom & { glass?: boolean; updateIcon?(): void }>("/obj/structure/door_assembly", t);
    if ((this as Airlock & { glass?: boolean }).glass) da.glass = true;
    da.updateIcon?.();
    this.qdel();
  }
}
registerType("/obj/machinery/door/airlock/plasma", PlasmaAirlock);

// ---- false walls ----
export class UraniumFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/uranium";
  override attackBy(item: Item, user: Mob) {
    radiate(this, 150, "/turf/closed/wall/mineral/uranium");
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    radiate(this, 150, "/turf/closed/wall/mineral/uranium");
    return super.attackHand(user);
  }
}
registerType("/obj/structure/falsewall/uranium", UraniumFalseWall);

export class PlasmaFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/plasma";
  override attackBy(item: Item, user: Mob) {
    if (heatOf(item) > 300) {
      adminNote(`Plasma falsewall ignited by ${user.ckey ?? user.name} at ${this.x},${this.y},${this.z}`);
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
  override bulletAct(p: Atom) {
    const proj = p as Atom & { nodamage?: boolean; damageType?: string; firer?: Mob | null };
    if (!proj.nodamage && proj.damageType === "burn" && !this.destroyed) {
      adminNote(`Plasma statue ignited by ${proj.firer?.ckey ?? p.name} at ${this.x},${this.y},${this.z}`);
      this.plasmaBurn(2500);
    }
    return super.bulletAct(p);
  }
  override attackBy(item: Item, user: Mob) {
    const heat = heatOf(item);
    if (heat > 300 && !this.destroyed) {
      adminNote(`Plasma statue ignited by ${user.ckey ?? user.name} at ${this.x},${this.y},${this.z}`);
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
export class PetrifiedStatue extends Statue {
  override type = "/obj/structure/statue/petrified";
  override anchored = true;
  petrified: import("../mobs/living").Living | null = null;
  override attackHand(user: Mob) {
    return super.attackHand(user);
  }
  /** deconstruct(): smashed apart, they die with it */
  override deconstruct(disassembled = true) {
    if (!disassembled && this.petrified && !this.petrified.destroyed) {
      const m = this.petrified;
      this.petrified = null;
      m.forceMove(this.getTurf());
      m.traits.delete("godmode" as never);
      m.dust();
    }
    this.visibleMessage(`<span class='danger'>${e(this.name)} shatters!.</span>`);
    this.qdel();
  }
  /** Destroy(): whoever's inside walks out, carrying any damage the statue took */
  override destroy() {
    const m = this.petrified;
    const t = this.getTurf();
    for (const c of [...this.contents]) if (c !== m) c.forceMove(t);
    if (m && !m.destroyed) {
      m.traits.delete("godmode" as never);
      m.forceMove(t);
      const o = this as Statue & { objIntegrity?: number; maxIntegrity?: number };
      const lost = (o.maxIntegrity ?? 0) - (o.objIntegrity ?? o.maxIntegrity ?? 0);
      if (lost > 0) m.adjustBruteLoss(lost);
    }
    this.petrified = null;
    super.destroy();
  }
}
registerType("/obj/structure/statue/petrified", PetrifiedStatue);

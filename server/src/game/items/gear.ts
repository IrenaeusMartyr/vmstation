// Everyday gear that was just sitting there doing nothing: medical stacks, fire extinguishers, paper bins,
// implanters, energy swords, two-handed weapons, lighters + cigarettes, the bike horn, pinpointers, the GPS,
// mesons/thermals, monkey cubes, crayons and stethoscopes. Each one a little port of its original .dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Stack } from "./items";
import { Snack } from "../reagents/containers";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { getOrgan } from "../medical/organs";
import { limbDamage, healLimb } from "../mobs/limbs";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { registerUI } from "../ui";

// ---- bruise packs, ointment, gauze (stacks/medical.dm) ----
const MED_ZONES: Record<string, string> = { eyes: "head", mouth: "head", groin: "chest", l_hand: "l_arm", r_hand: "r_arm", l_foot: "l_leg", r_foot: "r_leg" };
const MED_PART_NAMES: Record<string, string> = { head: "head", chest: "chest", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" };
export class MedicalStack extends Stack {
  override type = "/obj/item/stack/medical";
  healBrute = 0;
  healBurn = 0;
  stopBleeding = 0;
  selfDelay = 50;
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Living) || !target.canInject(user, true)) return;
    if (target === user) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts to apply the ${escapeHtml(this.name)} on themself...</span>`, `<span class='notice'>You begin applying the ${escapeHtml(this.name)} on yourself...</span>`);
      if (!(await user.doAfter(this.selfDelay, target)) || !target.canInject(user, true)) return;
    }
    if (this.heal(target, user)) {
      log(LogCategory.Attack, `${user.ckey}/${user.name} healed ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
      this.use(1);
    }
  }
  heal(m: Living, user: Mob): boolean {
    const e = escapeHtml;
    if (this.isType("/obj/item/stack/medical/gauze")) {
      if (m instanceof Human && !m.bleedsuppress && m.bleedRate) {
        m.suppressBloodloss(this.stopBleeding);
        user.toChat(`<span class='notice'>You stop the bleeding of ${e(m.name)}!</span>`);
        return true;
      }
      user.toChat(`<span class='warning'>You can not use the ${e(this.name)} on ${e(m.name)}!</span>`);
      return false;
    }
    if (m.stat === Stat.Dead) {
      user.toChat(`<span class='warning'> ${e(m.name)} is dead! You can not help them.</span>`);
      return false;
    }
    if (this.healBrute && m.isType("/mob/living/simple_animal")) {
      const critter = m as Living & { healable?: boolean | number; maxHealth: number };
      if (critter.healable === false || critter.healable === 0) {
        user.toChat(`<span class='warning'> You cannot use the ${e(this.name)} on ${e(m.name)}!</span>`);
        return false;
      }
      if (m.health >= critter.maxHealth) {
        user.toChat(`<span class='notice'> ${e(m.name)} is at full health.</span>`);
        return false;
      }
      user.visibleMessage(`<span class='green'>${e(user.name)} applies the ${e(this.name)} on ${e(m.name)}.</span>`, `<span class='green'>You apply the ${e(this.name)} on ${e(m.name)}.</span>`);
      m.adjustBruteLoss(-this.healBrute / 2);
      return true;
    }
    if (m.isType("/mob/living/carbon")) return this.healCarbon(m, user, this.healBrute, this.healBurn);
    user.toChat(`<span class='warning'>You can't heal ${e(m.name)} with the ${e(this.name)}!</span>`);
    return false;
  }
  /** heal_carbon(): the body part you're aiming at, organic only */
  healCarbon(c: Living, user: Mob, brute: number, burn: number): boolean {
    const e = escapeHtml;
    const zone = MED_ZONES[user.zoneSelected] ?? user.zoneSelected;
    if (c instanceof Human && zone !== "chest" && c.missingLimbs.has(zone)) {
      user.toChat(`<span class='warning'>${e(c.name)} doesn't have a ${MED_PART_NAMES[zone] ?? zone}!</span>`);
      return false;
    }
    if (c instanceof Human && c.roboticLimbs.has(zone)) {
      user.toChat(`<span class='warning'>The ${e(this.name)} won't work on a robotic limb!</span>`);
      return false;
    }
    const partName = MED_PART_NAMES[zone] ?? zone;
    const dmg = c instanceof Human ? limbDamage(c, zone) : { brute: c.getBruteLoss(), burn: c.getFireLoss() };
    if ((dmg.brute && brute) || (dmg.burn && burn)) {
      user.visibleMessage(`<span class='green'>${e(user.name)} applies the ${e(this.name)} on ${e(c.name)}'s ${partName}.</span>`, `<span class='green'>You apply the ${e(this.name)} on ${e(c.name)}'s ${partName}.</span>`);
      if (c instanceof Human) healLimb(c, zone, brute, burn);
      else {
        c.adjustBruteLoss(-brute);
        c.adjustFireLoss(-burn);
      }
      return true;
    }
    user.toChat(`<span class='warning'>${e(c.name)}'s ${partName} can not be healed with the ${e(this.name)}!</span>`);
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    // gauze/attackby(): wirecutters or anything sharp cut two into cloth
    if (this.isType("/obj/item/stack/medical/gauze") && (item.isTool("wirecutter") || item.sharpness > 0)) {
      if (this.amount < 2) {
        user.toChat("<span class='warning'>You need at least two gauzes to do this!</span>");
        return true;
      }
      world.spawn("/obj/item/stack/sheet/cloth", user.getTurf());
      user.visibleMessage(`${escapeHtml(user.name)} cuts ${escapeHtml(this.name)} into pieces of cloth with ${escapeHtml(item.name)}.`, `<span class='notice'>You cut ${escapeHtml(this.name)} into pieces of cloth with ${escapeHtml(item.name)}.</span>`, "<span class='italics'>You hear cutting.</span>");
      this.use(2);
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- fire extinguishers ----
export class Extinguisher extends Item {
  override type = "/obj/item/extinguisher";
  maxWater = 50;
  water = 50;
  safety = true;
  override initialize() {
    super.initialize();
    this.water = this.maxWater;
  }
  override attackSelf(user: Mob) {
    this.safety = !this.safety;
    this.iconState = this.iconState.replace(/[01]$/, this.safety ? "0" : "1");
    user.toChat(`<span class='notice'>The safety is ${this.safety ? "on" : "off"}.</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    // Refill at a water tank
    if (proximity && target.isType("/obj/structure/reagent_dispensers/watertank")) {
      this.water = this.maxWater;
      user.toChat(`<span class='notice'>You refill ${escapeHtml(this.name)}.</span>`);
      return;
    }
    if (this.safety || this.water <= 0) {
      if (!this.safety) user.toChat("<span class='warning'>It's empty!</span>");
      return;
    }
    const from = user.getTurf();
    const to = target.getTurf();
    if (!from || !to) return;
    this.water -= 5;
    this.playSound("sound/effects/extinguish.ogg", 75, true);
    // a cone of foam towards the target: everything on the line and next to it gets put out
    const steps = Math.max(1, Math.min(4, Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y))));
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(from.x + ((to.x - from.x) * i) / steps);
      const y = Math.round(from.y + ((to.y - from.y) * i) / steps);
      for (const t of world.turfsInRange(world.turfAt(x, y, from.z) ?? to, 1)) douse(t);
    }
    if (user instanceof Living && user.getTurf()?.isType("/turf/open/space")) user.step?.(oppositeDir(user.dir)); // Newton says hi
  }
}
function oppositeDir(d: number) {
  return ({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[d] ?? 0;
}
function douse(t: Turf) {
  for (const c of [...t.contents]) {
    if (c.isType("/obj/effect/hotspot")) c.qdel();
    if (c instanceof Living) c.extinguish();
  }
}

// ---- paper bins ----
export class PaperBin extends Item {
  override type = "/obj/item/paper_bin";
  totalPaper = 30;
  override anchored = false;
  override attackHand(user: Mob) {
    if (user.held.includes(this)) return false;
    if (this.totalPaper <= 0) return user.toChat("<span class='warning'>The paper bin is empty!</span>"), true;
    this.totalPaper--;
    const p = world.spawn<Item>("/obj/item/paper", this.getTurf());
    user.putInHand(p, user.activeHand);
    if (!this.totalPaper) this.iconState = "paper_bin0";
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.type === "/obj/item/paper" && !(item as Item & { info?: string }).info) {
      user.unequip(item);
      item.qdel();
      this.totalPaper++;
      this.iconState = "paper_bin1";
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- energy swords + friends (transforming weapons) ----
export class TransformingWeapon extends Item {
  override type = "/obj/item/melee/transforming";
  active = false;
  forceOn = 0;
  hitsoundOn = "";
  baseForce = 0;
  baseState = "";
  bladeColor = pick(["red", "blue", "green", "purple"]);
  override initialize() {
    super.initialize();
    this.baseForce = this.force;
    this.baseState = this.iconState;
  }
  override attackSelf(user: Mob) {
    this.active = !this.active;
    this.force = this.active ? this.forceOn || this.baseForce : this.baseForce;
    // Original energy swords: "sword0" off, "sword" + colour on. Other transforming weapons: "<thing>0" / "<thing>1"
    this.iconState = !this.active ? this.baseState : this.baseState === "sword0" ? `sword${this.bladeColor}` : this.baseState.replace(/0$/, "1");
    if (this.active && this.hitsoundOn) this.hitsound = this.hitsoundOn;
    this.lightRange = this.active ? 2 : 0;
    this.playSound(this.active ? "sound/weapons/saberon.ogg" : "sound/weapons/saberoff.ogg", 35, true);
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} is now ${this.active ? "active" : "concealed"}.</span>`);
    user.updateInhands?.();
  }
}

// ---- two handed things (fireaxe, spears...). Wield = both hands, full damage ----
export class TwoHanded extends Item {
  override type = "/obj/item/twohanded";
  forceUnwielded = 0;
  forceWielded = 0;
  wielded = false;
  override attackSelf(user: Mob) {
    if (!this.forceWielded) return super.attackSelf(user);
    if (!this.wielded && user.getInactiveHeld()) return user.toChat("<span class='warning'>You need your other hand free!</span>");
    this.wielded = !this.wielded;
    this.force = this.wielded ? this.forceWielded : this.forceUnwielded || this.force;
    this.iconState = this.iconState.replace(/[01]$/, this.wielded ? "1" : "0");
    user.toChat(`<span class='notice'>You ${this.wielded ? "grab" : "let go of"} ${escapeHtml(this.name)} with both hands.</span>`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.wielded) {
      this.wielded = false;
      this.force = this.forceUnwielded || this.force;
    }
  }
}

// ---- lighters and smokes ----
export class Lighter extends Item {
  override type = "/obj/item/lighter";
  lit = false;
  override attackSelf(user: Mob) {
    this.lit = !this.lit;
    this.lightRange = this.lit ? 1 : 0;
    this.lightColor = "#ffcc66";
    const base = this.iconState.replace(/_on$/, "");
    this.iconState = this.lit ? `${base}_on` : base;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.lit ? "lights" : "snuffs"} ${escapeHtml(this.name)}.</span>`);
  }
}
export function isLitFlame(item: Item | null | undefined) {
  return !!item && ((item instanceof Lighter && item.lit) || (item as Item & { welding?: boolean }).welding === true || (item instanceof Cigarette && item.lit) || ((item as Item & { isHot?(): number }).isHot?.() ?? 0) > 0);
}

export class Cigarette extends Item {
  override type = "/obj/item/clothing/mask/cigarette";
  lit = false;
  smoketime = 180;
  iconOn = "cigon";
  iconOff = "cigoff";
  override attackBy(item: Item, user: Mob) {
    if (!this.lit && isLitFlame(item)) {
      this.light(user);
      return true;
    }
    return super.attackBy(item, user);
  }
  light(user: Mob | null) {
    this.lit = true;
    this.iconState = this.iconOn;
    this.lightRange = 1;
    this.lightColor = "#ffaa55";
    user?.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} lights ${escapeHtml(this.name)}.</span>`);
    SSobj.processing.add(this);
  }
  process(seconds: number) {
    if (!this.lit) return PROCESS_KILL;
    this.smoketime -= seconds;
    // Smoking it: a little nicotine if its in someones mouth
    const smoker = this.loc instanceof Human && this.loc.slots.wear_mask === this ? this.loc : null;
    if (smoker) (smoker as unknown as { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/drug/nicotine", 0.1 * seconds);
    if (this.smoketime <= 0) {
      const t = this.getTurf();
      if (t && typeExists("/obj/item/cigbutt")) world.spawn("/obj/item/cigbutt", t);
      smoker?.toChat(`<span class='notice'>Your ${escapeHtml(this.name)} goes out.</span>`);
      this.qdel();
      return PROCESS_KILL;
    }
    return undefined;
  }
}

// ---- bike horn ----
export class BikeHorn extends Item {
  override type = "/obj/item/bikehorn";
  nextHonk = 0;
  honk() {
    if (Date.now() < this.nextHonk) return;
    this.nextHonk = Date.now() + 2000;
    this.playSound(this.isType("/obj/item/bikehorn/airhorn") ? "sound/items/airhorn2.ogg" : "sound/items/bikehorn.ogg", 50, true);
  }
  override attackSelf() {
    this.honk();
  }
  override attack(target: Mob, user: Mob) {
    this.honk();
    world.events.emit("honked", target, user); // mood: "I've been honked!"
    super.attack(target, user);
  }
}

// ---- pinpointers (game/objects/items/pinpointer.dm) ----
/** switch_mode_to(TRACK_MALF_AI / TRACK_NUKE_DISK) for every nuke pinpointer: the AI they track, or null for the disk */
export const nukePinpointerMode: { malfAI: Atom | null } = { malfAI: null };
/** The base pinpointer, and the captain's (the nuke ops') tracker for the nuclear authentication disk */
export class Pinpointer extends Item {
  override type = "/obj/item/pinpointer";
  active = false;
  /** minimum_range: how close counts as "here" */
  minimumRange = 0;
  /** alert: the red arrows */
  alert = false;
  /** What it's locked onto */
  tracked: Atom | null = null;
  private arrow: string | null = null;
  /** scan_for_target(): the nuke disk, by default; nuke pinpointers switch to the malf AI during its doomsday */
  scanForTarget() {
    if (this.isType("/obj/item/pinpointer/nuke") && nukePinpointerMode.malfAI && !nukePinpointerMode.malfAI.destroyed) {
      this.tracked = nukePinpointerMode.malfAI;
      return;
    }
    this.tracked = [...world.atoms.values()].find((a) => a.isType("/obj/item/disk/nuclear") && !a.destroyed) ?? null;
  }
  target(): Atom | null {
    return this.tracked;
  }
  override attackSelf(user: Mob) {
    this.toggleOn();
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${this.active ? "" : "de"}activates their pinpointer.</span>`, `<span class='notice'>You ${this.active ? "" : "de"}activate your pinpointer.</span>`);
  }
  toggleOn() {
    this.active = !this.active;
    this.playSound("sound/items/screwdriver2.ogg", 50, true);
    if (this.active) SSobj.processing.add(this);
    else this.tracked = null;
    this.updateArrow();
  }
  process() {
    if (!this.active) return PROCESS_KILL;
    this.scanForTarget();
    this.updateArrow();
    return undefined;
  }
  /** update_icon(): the arrow overlay, close, medium or far */
  updateArrow() {
    let st: string | null = null;
    const pre = `pinon${this.alert ? "alert" : ""}`;
    if (this.active) {
      const me = this.getTurf();
      const t = this.target()?.getTurf();
      if (!t || !me || t.z !== me.z) st = `${pre}null`;
      else if (Math.hypot(t.x - me.x, t.y - me.y) <= this.minimumRange) st = `${pre}direct`;
      else {
        this.dir = dirTowards(me, t);
        const d = Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y));
        st = this.alert ? "pinonalert" : d <= 8 ? "pinonclose" : d <= 16 ? "pinonmedium" : "pinonfar";
      }
    }
    if (st !== this.arrow) {
      this.arrow = st;
      this.updateIcon();
    }
  }
  override buildOverlays() {
    return this.arrow ? [{ icon: this.icon, state: this.arrow }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const me = this.getTurf();
    const t = this.target()?.getTurf();
    if (this.active && me && t) l.push(t.z === me.z ? `It's pointing ${["north", "south", "", "east", "", "", "", "west"][Math.log2(dirTowards(me, t) & 15 || 1)] ?? "somewhere"}, ${Math.max(Math.abs(t.x - me.x), Math.abs(t.y - me.y))} tiles away.` : "The arrow is spinning. Its target isn't on this level.");
    return l;
  }
}

/** The crew pinpointer: points at one crewmember whose suit sensors are on full (tracking) */
export class CrewPinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/crew";
  ignoreSuitSensorLevel = false;
  hasOwner = false;
  pinpointerOwner: Mob | null = null;
  /** trackable(): same level, a jumpsuit with sensors on tracking */
  trackable(h: Human) {
    const here = this.getTurf();
    const u = h.slots.w_uniform as (Item & { hasSensor?: number; sensorMode?: number }) | null;
    if (!here || h.z !== here.z || !u?.isType("/obj/item/clothing/under")) return false;
    return !!u.hasSensor && ((u.sensorMode ?? 0) >= 3 || this.ignoreSuitSensorLevel);
  }
  override scanForTarget() {
    if (this.tracked instanceof Human && !this.trackable(this.tracked)) this.tracked = null;
    if (!this.tracked) this.active = false;
  }
  override attackSelf(user: Mob) {
    if (this.active) {
      this.toggleOn();
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} deactivates their pinpointer.</span>`, "<span class='notice'>You deactivate your pinpointer.</span>");
      return;
    }
    if (this.hasOwner && !this.pinpointerOwner) this.pinpointerOwner = user;
    if (this.pinpointerOwner && this.pinpointerOwner !== user) return user.toChat("<span class='notice'>The pinpointer doesn't respond. It seems to only recognise its owner.</span>");
    const counts = new Map<string, number>();
    const options: { id: string; name: string }[] = [];
    for (const h of world.instancesOf(Human)) {
      if (!this.trackable(h)) continue;
      const id = (h.slots.wear_id as (Item & { registeredName?: string; getId?(): { registeredName?: string } | null }) | null);
      let name = id?.getId?.()?.registeredName || id?.registeredName || "Unknown";
      const n = counts.get(name) ?? 0;
      counts.set(name, n + 1);
      if (n) name = `${name} (${n + 1})`;
      options.push({ id: String(h.id), name });
    }
    if (!options.length) return user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)}'s pinpointer fails to detect a signal.</span>`, "<span class='notice'>Your pinpointer fails to detect a signal.</span>");
    user.client?.openWindow({ id: `picker:crewpin${this.id}`, kind: "picker", title: "Person to track", width: 300, height: 360, data: { ui: "crewpinpointer", action: "pick", arg: "who", extra: { pin: this.id }, options } });
  }
}
registerUI("crewpinpointer", (p, _a, params) => {
  const pin = world.get(Number(params.pin));
  const who = world.get(Number(params.who));
  const m = p.mob;
  if (!(pin instanceof CrewPinpointer) || !(who instanceof Human) || !m || !m.holds(pin) || m.incapacitated() || pin.active) return;
  pin.tracked = who;
  pin.toggleOn();
  m.visibleMessage(`<span class='notice'>${escapeHtml(m.name)} activates their pinpointer.</span>`, "<span class='notice'>You activate your pinpointer.</span>");
});

function dirTowards(a: Turf, b: Turf) {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  let d = 0;
  if (dy > 0) d |= 1;
  if (dy < 0) d |= 2;
  if (dx > 0) d |= 4;
  if (dx < 0) d |= 8;
  return d || 2;
}

// ---- GPS ----
/** /datum/component/gps on things other than GPS units (the AI upload's "Encrypted Upload Signal") */
const gpsComponents = new Map<Atom, string>();
export function addGpsComponent(parent: Atom, gpstag: string) {
  gpsComponents.set(parent, gpstag);
}
export function removeGpsComponent(parent: Atom) {
  gpsComponents.delete(parent);
}
export class GPS extends Item {
  override type = "/obj/item/gps";
  gpstag = "COM0";
  override attackSelf(user: Mob) {
    const me = this.getTurf();
    const signals: [string, Atom][] = [...world.instancesOf(GPS)].filter((a) => a !== this).map((g): [string, Atom] => [g.gpstag, g]);
    for (const [a, tag] of gpsComponents) if (!a.destroyed) signals.push([tag, a]);
    const lines = signals.map(([tag, g]) => {
      const t = g.getTurf();
      return t ? `${escapeHtml(tag)}: ${t.area.name} (${t.x}, ${t.y}, ${t.z})` : "";
    }).filter(Boolean);
    user.toChat(`<span class='notice'><b>${escapeHtml(this.gpstag)}</b> at ${me ? `${me.area.name} (${me.x}, ${me.y}, ${me.z})` : "nowhere"}<br>${lines.join("<br>") || "No other signals."}</span>`);
  }
}

// ---- stethoscope ----
export class Stethoscope extends Item {
  override type = "/obj/item/clothing/neck/stethoscope";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Human)) return super.attack(target, user);
    const heart = getOrgan(target, "heart");
    const lungs = getOrgan(target, "lungs");
    const beat = target.stat === Stat.Dead || !heart ? "no heartbeat" : target.health < 0 ? "a weak heartbeat" : "a healthy heartbeat";
    const breath = target.stat === Stat.Dead || !lungs ? "no respiration" : target.oxyLoss > 30 ? "laboured breathing" : "healthy respiration";
    user.toChat(`<span class='notice'>You hear ${beat} and ${breath}.</span>`);
  }
}


// ---- monkey cubes: just add water ----
export class MonkeyCube extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/monkeycube";
  expand() {
    const t = this.getTurf();
    if (!t) return;
    t.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} expands!</span>`);
    world.spawn(typeExists("/mob/living/carbon/monkey") ? "/mob/living/carbon/monkey" : "/mob/living/simple_animal/pet/dog/corgi", t);
    this.qdel();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && (target.isType("/obj/structure/sink") || target.isType("/obj/structure/reagent_dispensers/watertank"))) {
      user.unequip(this, true);
      this.forceMove(target.getTurf());
      this.expand();
    }
  }
}

// ---- vision: mesons see walls, thermals see people through them ----
world.events.on("equipChanged", (h: Human) => {
  const g = h.slots.glasses;
  const flags = g ? Number((g as Item & { visionFlags?: number }).visionFlags ?? initial<number>(g.type, "visionFlags") ?? 0) : 0;
  h.sight = flags;
});

registerType("/obj/item/stack/medical", MedicalStack);
registerType("/obj/item/extinguisher", Extinguisher);
registerType("/obj/item/paper_bin", PaperBin);
registerType("/obj/item/melee/transforming", TransformingWeapon);
registerType("/obj/item/twohanded", TwoHanded);
registerType("/obj/item/lighter", Lighter);
registerType("/obj/item/clothing/mask/cigarette", Cigarette);
registerType("/obj/item/bikehorn", BikeHorn);
registerType("/obj/item/pinpointer", Pinpointer);
registerType("/obj/item/pinpointer/crew", CrewPinpointer);
registerType("/obj/item/gps", GPS);
registerType("/obj/item/clothing/neck/stethoscope", Stethoscope);
registerType("/obj/item/reagent_containers/food/snacks/monkeycube", MonkeyCube);

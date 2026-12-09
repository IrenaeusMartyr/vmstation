// Small tools from the original that had no behaviour yet:
//  - the laser pointer (devices/laserpointer.dm): dazzles eyes and cyborg sensors, knocks out cameras, cats chase it
//  - door remotes (control_wand.dm): open, bolt or set emergency access on any airlock in their department
//  - binoculars (twohanded.dm): hold them up to look a long way ahead, until you move
//  - headphones (clothing/ears/_ears.dm): music on, music off
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, initial } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { Clothing } from "./items";
import { ACCESS, allStationAccess } from "../access";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;

// ---- the laser pointer ----
export class LaserPointer extends Item {
  override type = "/obj/item/laser_pointer";
  pointerIconState = "";
  energy = 5;
  maxEnergy = 5;
  effectchance = 33;
  recharging = false;
  rechargeLocked = false;
  diode: Item | null = null;
  override initialize() {
    super.initialize();
    const up = this.isType("/obj/item/laser_pointer/upgraded");
    this.diode = world.spawn<Item>(up ? "/obj/item/stock_parts/micro_laser/ultra" : "/obj/item/stock_parts/micro_laser", this);
    this.pointerIconState = String(resolvedVars(this.type).pointerIconState ?? "") || pick(["red_laser", "green_laser", "blue_laser", "purple_laser"]);
  }
  rating() {
    return Number((this.diode as Item & { rating?: number } | null)?.rating ?? initial(this.diode?.type ?? "", "rating") ?? 1);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stock_parts/micro_laser")) {
      if (this.diode) return user.toChat(`<span class='notice'>${e(this.name)} already has a diode installed.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.diode = item;
      user.toChat(`<span class='notice'>You install a ${e(item.name)} in ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override async screwdriverAct(user: Mob) {
    if (!this.diode) return false;
    user.toChat(`<span class='notice'>You remove the ${e(this.diode.name)} from ${e(this.name)}.</span>`);
    this.diode.forceMove(user.getTurf());
    this.diode = null;
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.diode ? `<span class='notice'>A class <b>${this.rating()}</b> laser diode is installed. It is <i>screwed</i> in place.</span>` : "<span class='notice'>The diode is missing.</span>");
    return l;
  }
  override afterAttack(target: Atom, user: Mob, _proximity: boolean, params?: Record<string, unknown>) {
    this.laserAct(target, user, params);
  }
  /** laser_act() */
  laserAct(target: Atom, user: Mob, params?: Record<string, unknown>) {
    if (!world.mobsInView(target, 7).includes(user)) return;
    if (!this.diode) return user.toChat(`<span class='notice'>You point ${e(this.name)} at ${e(target.name)}, but nothing happens!</span>`);
    if (!user.isType("/mob/living/carbon/human") && !user.isType("/mob/living/silicon")) return user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
    if (this.rechargeLocked) return user.toChat(`<span class='notice'>You point ${e(this.name)} at ${e(target.name)}, but it's still charging.</span>`);
    let out = "";
    const t = target.getTurf();
    if (!t) return;
    const chance = this.effectchance * this.rating();
    if (target instanceof Carbon) {
      if (user.zoneSelected === "eyes") {
        log(LogCategory.Attack, `${user.ckey} shone a laser pointer in ${target.ckey ?? target.name}'s eyes`);
        let severity = 1;
        if (prob(33)) severity = 2;
        else if (prob(50)) severity = 0;
        // The chance to actually hit the eyes depends on the diode
        const flashed = prob(chance) && target.flashAct(severity);
        out = flashed ? `<span class='notice'>You blind ${e(target.name)} by shining ${e(this.name)} in their eyes.</span>` : `<span class='warning'>You fail to blind ${e(target.name)} by shining ${e(this.name)} at their eyes!</span>`;
      }
    } else if (target.isType("/mob/living/silicon/robot")) {
      const s = target as Living;
      log(LogCategory.Attack, `${user.ckey} shone a laser pointer in ${s.ckey ?? s.name}'s sensors`);
      if (prob(chance)) {
        s.flashAct(1, false, true);
        s.paralyze(rand(100, 200));
        s.toChat("<span class='danger'>Your sensors were overloaded by a laser!</span>");
        out = `<span class='notice'>You overload ${e(s.name)} by shining ${e(this.name)} at its sensors.</span>`;
      } else out = `<span class='warning'>You fail to overload ${e(s.name)} by shining ${e(this.name)} at its sensors!</span>`;
    } else if (target.isType("/obj/machinery/camera")) {
      if (prob(chance)) {
        target.empAct(1);
        out = `<span class='notice'>You hit the lens of ${e(target.name)} with ${e(this.name)}, temporarily disabling the camera!</span>`;
        log(LogCategory.Attack, `${user.ckey} EMPed camera ${target.name} with a laser pointer`);
      } else out = `<span class='warning'>You miss the lens of ${e(target.name)} with ${e(this.name)}!</span>`;
    }
    // Felinids (and cats) can't resist the light
    for (const n of world.turfsInRange(t, 1)) {
      for (const m of n.contents) {
        if (m instanceof Human && m.speciesId === "felinid" && !m.incapacitated() && !m.isBlind()) {
          if (prob(this.effectchance)) {
            m.visibleMessage(`<span class='warning'>${e(m.name)} makes a grab for the light!</span>`, "<span class='userdanger'>LIGHT!</span>");
            m.step?.(dirTowards(m, t));
          } else m.visibleMessage(`<span class='notice'>${e(m.name)} looks briefly distracted by the light.</span>`, "<span class='warning'> You're briefly tempted by the shiny light... </span>");
        } else if (m instanceof Living && m.isType("/mob/living/simple_animal/pet/cat")) {
          if (prob(50)) {
            m.visibleMessage(`<span class='notice'>${e(m.name)} pounces on the light!</span>`, "<span class='warning'>LIGHT!</span>");
            m.step?.(dirTowards(m, t));
            m.setResting(true, false);
          } else m.visibleMessage(`<span class='notice'>${e(m.name)} looks uninterested in your games.</span>`);
        }
      }
    }
    // The dot, where they pointed
    const px = Number(params?.px ?? 16) - 16;
    const py = Number(params?.py ?? 16) - 16;
    world.fx({ kind: "flick", icon: "icons/obj/projectiles", state: this.pointerIconState, x: t.x, y: t.y, duration: 1000, ...{ px, py } } as never, t);
    user.toChat(out || `<span class='info'>You point ${e(this.name)} at ${e(target.name)}.</span>`);
    this.energy--;
    if (this.energy <= this.maxEnergy && !this.recharging) {
      this.recharging = true;
      SSobj.processing.add(this);
    }
    if (this.energy <= 0) {
      user.toChat(`<span class='warning'>${e(this.name)}'s battery is overused, it needs time to recharge!</span>`);
      this.rechargeLocked = true;
    }
  }
  process() {
    if (prob(20 - (this.rechargeLocked ? 5 : 0))) {
      this.energy++;
      if (this.energy >= this.maxEnergy) {
        this.energy = this.maxEnergy;
        this.recharging = false;
        this.rechargeLocked = false;
        return PROCESS_KILL;
      }
    }
    return undefined;
  }
}
function dirTowards(a: Atom, t: Atom) {
  let d = 0;
  if (t.y > a.y) d |= 1;
  if (t.y < a.y) d |= 2;
  if (t.x > a.x) d |= 4;
  if (t.x < a.x) d |= 8;
  return d || 2;
}

// ---- door remotes ----
/** get_region_accesses() */
function regionAccesses(region: number): number[] {
  const a = (names: string[]) => names.map((n) => ACCESS[n]).filter((n) => typeof n === "number" && n > 0);
  switch (region) {
    case 0: return allStationAccess();
    case 1: return a(["kitchen", "bar", "hydroponics", "janitor", "chapel_office", "crematorium", "library", "theatre", "lawyer"]);
    case 2: return a(["sec_doors", "weapons", "security", "brig", "armory", "forensics_lockers", "court", "mech_security", "hos"]);
    case 3: return a(["medical", "genetics", "cloning", "morgue", "chemistry", "virology", "surgery", "mech_medical", "cmo"]);
    case 4: return a(["research", "tox", "tox_storage", "genetics", "robotics", "xenobiology", "mech_science", "minisat", "rd", "network"]);
    case 5: return a(["construction", "maint_tunnels", "engine", "engine_equip", "external_airlocks", "tech_storage", "atmospherics", "mech_engine", "tcomsat", "minisat", "ce"]);
    case 6: return a(["mailsorting", "mining", "mining_station", "mech_mining", "mineral_storeroom", "cargo", "qm", "vault"]);
    case 7: return a(["heads", "rc_announce", "keycard_auth", "change_ids", "ai_upload", "teleporter", "eva", "gateway", "all_personal_lockers", "hop", "captain", "vault"]);
  }
  return [];
}
const WAND_MODES = ["Open Door", "Toggle Bolts", "Toggle Emergency Access"] as const;

export class DoorRemote extends Item {
  override type = "/obj/item/door_remote";
  mode: (typeof WAND_MODES)[number] = "Open Door";
  regionAccess = 1;
  accessList: number[] = [];
  override initialize() {
    super.initialize();
    this.accessList = regionAccesses(this.regionAccess);
  }
  override attackSelf(user: Mob) {
    this.mode = WAND_MODES[(WAND_MODES.indexOf(this.mode) + 1) % WAND_MODES.length];
    user.toChat(`Now in mode: ${this.mode}.`);
  }
  /** afterattack(): an NTNet control packet to the airlock it's pointed at */
  override afterAttack(target: Atom) {
    if (!target.isType("/obj/machinery/door/airlock")) return;
    const door = target as Atom & { hasPower(): boolean; aiControlDisabled: number; checkAccessList(a: number[]): boolean; density: boolean; locked: boolean; emergency: boolean; open(): unknown; close(): unknown; bolt(): void; unbolt(): void; updateIcon(): void };
    // ntnet_receive(): powered, AI control intact, and the remote's access is enough
    if (!door.hasPower() || door.aiControlDisabled === 1) return;
    if (!door.checkAccessList(this.accessList)) return;
    if (this.mode === "Open Door") void (door.density ? door.open() : door.close());
    else if (this.mode === "Toggle Bolts") door.locked ? door.unbolt() : door.bolt();
    else {
      door.emergency = !door.emergency;
      door.updateIcon();
    }
  }
}

// ---- binoculars ----
export class Binoculars extends Item {
  override type = "/obj/item/twohanded/binoculars";
  zoomOutAmt = 6;
  zoomAmt = 10;
  watcher: Mob | null = null;
  override attackSelf(user: Mob) {
    if (this.watcher) return this.lower();
    const p = user.client;
    if (!p) return;
    user.visibleMessage(`${e(user.name)} holds ${e(this.name)} up to their eyes.`, `You hold ${e(this.name)} up to your eyes.`);
    this.watcher = user;
    this.itemState = "binoculars_wielded";
    user.updateInhands();
    // change_view(world.view + zoom_out_amt), the view pushed ten tiles the way you're facing
    p.setViewRange(7 + this.zoomOutAmt);
    const [dx, dy] = ({ 1: [0, 1], 2: [0, -1], 4: [1, 0], 8: [-1, 0] } as Record<number, [number, number]>)[user.dir] ?? [0, 0];
    const t = user.getTurf();
    const ahead = t && world.turfAt(t.x + dx * this.zoomAmt, t.y + dy * this.zoomAmt, t.z);
    if (ahead) user.eye = ahead;
  }
  /** unwield(): moving, dropping or lowering them */
  lower() {
    const u = this.watcher;
    if (!u) return;
    this.watcher = null;
    this.itemState = "binoculars";
    u.client?.setViewRange(7);
    if (u.eye?.isTurf()) u.eye = null;
    u.updateInhands();
  }
}
world.events.on("mobMoved", (m: Mob) => {
  for (const b of world.instancesOf(Binoculars)) if (b.watcher === m) b.lower();
});

// ---- headphones ----
export class Headphones extends Clothing {
  override type = "/obj/item/clothing/ears/headphones";
  headphonesOn = false;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `headphones_${this.headphonesOn ? "on" : "off"}`;
    this.itemState = this.iconState;
  }
  override attackSelf(user: Mob) {
    this.headphonesOn = !this.headphonesOn;
    this.updateIcon();
    user.updateIcon();
    user.toChat(`<span class='notice'>You turn the music ${this.headphonesOn ? "on. Untz Untz Untz!" : "off."}</span>`);
  }
}

registerType("/obj/item/laser_pointer", LaserPointer);
registerType("/obj/item/door_remote", DoorRemote);
registerType("/obj/item/twohanded/binoculars", Binoculars);
registerType("/obj/item/clothing/ears/headphones", Headphones);

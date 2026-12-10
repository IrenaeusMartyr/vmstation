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
import { pick, prob, pTheir, rand } from "../util";
import { distance } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { addFingerprint } from "../forensics";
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
    this.diode = world.spawn<Item>("/obj/item/stock_parts/micro_laser", this);
    // The upgraded pointer makes its ultra diode in nullspace, leaving the first one inside
    if (this.isType("/obj/item/laser_pointer/upgraded")) this.diode = world.spawn<Item>("/obj/item/stock_parts/micro_laser/ultra", null);
    this.pointerIconState = String(resolvedVars(this.type).pointerIconState ?? "") || pick(["red_laser", "green_laser", "blue_laser", "purple_laser"]);
  }
  rating() {
    return Number((this.diode as Item & { rating?: number } | null)?.rating ?? initial(this.diode?.type ?? "", "rating") ?? 1);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/stock_parts/micro_laser")) {
      if (!this.diode) {
        if (!user.transferItemTo(item, this)) return true;
        this.diode = item;
        user.toChat(`<span class='notice'>You install a ${e(item.name)} in ${e(this.name)}.</span>`);
      } else user.toChat(`<span class='notice'>${e(this.name)} already has a diode installed.</span>`);
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (this.diode) {
        user.toChat(`<span class='notice'>You remove the ${e(this.diode.name)} from the ${e(this.name)}.</span>`);
        this.diode.forceMove(this.getTurf());
        this.diode = null;
      }
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (distance(user, this) <= 1 || user.isType("/mob/dead/observer")) {
      l.push(this.diode ? `<span class='notice'>A class <b>${this.rating()}</b> laser diode is installed. It is <i>screwed</i> in place.</span>` : "<span class='notice'>The diode is missing.</span>");
    }
    return l;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    this.laserAct(target, user, params);
  }
  /** laser_act() */
  laserAct(target: Atom, user: Mob, params?: Record<string, unknown>) {
    if (!world.mobsInView(target, 7).includes(user)) return;
    if (!this.diode) return user.toChat(`<span class='notice'>You point ${e(this.name)} at ${e(target.name)}, but nothing happens!</span>`);
    if (!user.isAdvancedToolUser()) return user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>");
    if (user instanceof Living && user.hasTrait(Trait.ChunkyFingers)) return user.toChat("<span class='warning'>Your fingers can't press the button!</span>");
    addFingerprint(this, user);
    // nothing happens if the battery is drained
    if (this.rechargeLocked) return user.toChat(`<span class='notice'>You point ${e(this.name)} at ${e(target.name)}, but it's still charging.</span>`);
    let outmsg = "";
    const targloc = target.getTurf();
    const chance = this.effectchance * this.rating();
    // human/alien mobs
    if (target instanceof Carbon) {
      if (user.zoneSelected === "eyes") {
        log(LogCategory.Attack, `${user.ckey} shone a laser pointer in ${target.ckey ?? target.name}'s eyes`);
        let severity = 1;
        if (prob(33)) severity = 2;
        else if (prob(50)) severity = 0;
        // chance to actually hit the eyes depends on internal component
        if (prob(chance) && target.flashAct(severity)) outmsg = `<span class='notice'>You blind ${e(target.name)} by shining ${e(this.name)} in ${pTheir(target)} eyes.</span>`;
        else outmsg = `<span class='warning'>You fail to blind ${e(target.name)} by shining ${e(this.name)} at ${pTheir(target)} eyes!</span>`;
      }
    } else if (target.isType("/mob/living/silicon/robot")) {
      // robots
      const S = target as Living;
      log(LogCategory.Attack, `${user.ckey} shone a laser pointer in ${S.ckey ?? S.name}'s sensors`);
      if (prob(chance)) {
        S.flashAct(1, false, true);
        S.paralyze(rand(100, 200));
        S.toChat("<span class='danger'>Your sensors were overloaded by a laser!</span>");
        outmsg = `<span class='notice'>You overload ${e(S.name)} by shining ${e(this.name)} at ${pTheir(S)} sensors.</span>`;
      } else outmsg = `<span class='warning'>You fail to overload ${e(S.name)} by shining ${e(this.name)} at ${pTheir(S)} sensors!</span>`;
    } else if (target.isType("/obj/machinery/camera")) {
      // cameras
      if (prob(chance)) {
        target.empAct(1);
        outmsg = `<span class='notice'>You hit the lens of ${e(target.name)} with ${e(this.name)}, temporarily disabling the camera!</span>`;
        log(LogCategory.Attack, `${user.ckey} EMPed camera ${target.name} with a laser pointer`);
      } else outmsg = `<span class='warning'>You miss the lens of ${e(target.name)} with ${e(this.name)}!</span>`;
    }
    if (targloc) {
      const near = world.mobsInView(targloc, 1);
      // catpeople
      for (const H of near) {
        if (!(H instanceof Human) || H.speciesId !== "felinid" || H.incapacitated() || H.eyeBlind) continue;
        if (!(user instanceof Living) || !user.lying) {
          // kitty always looks at the light
          H.dir = getDir(H, targloc) || H.dir;
          if (prob(this.effectchance)) {
            H.visibleMessage(`<span class='warning'>${e(H.name)} makes a grab for the light!</span>`, "<span class='userdanger'>LIGHT!</span>");
            moveOnto(H, targloc);
            log(LogCategory.Attack, `${user.ckey} moved ${H.ckey ?? H.name} with a laser pointer`);
          } else H.visibleMessage(`<span class='notice'>${e(H.name)} looks briefly distracted by the light.</span>`, "<span class='warning'> You're briefly tempted by the shiny light... </span>");
        } else H.visibleMessage(`<span class='notice'>${e(H.name)} stares at the light</span>`, "<span class='warning'> You stare at the light... </span>");
      }
      // cats!
      for (const C of near) {
        if (!(C instanceof Living) || !C.isType("/mob/living/simple_animal/pet/cat")) continue;
        if (prob(50)) {
          C.visibleMessage(`<span class='notice'>${e(C.name)} pounces on the light!</span>`, "<span class='warning'>LIGHT!</span>");
          moveOnto(C, targloc);
          C.setResting(true, false);
        } else C.visibleMessage(`<span class='notice'>${e(C.name)} looks uninterested in your games.</span>`, `<span class='warning'>You spot ${e(user.name)} shining ${e(this.name)} at you. How insulting!</span>`);
      }
    }
    // laser pointer image, where they clicked or about the target
    let px: number, py: number;
    if (params && (params.px !== undefined || params.py !== undefined)) {
      px = Number(params.px ?? 16) - 16;
      py = Number(params.py ?? 16) - 16;
    } else {
      px = target.pixelX + rand(-5, 5);
      py = target.pixelY + rand(-5, 5);
    }
    user.toChat(outmsg || `<span class='info'>You point ${e(this.name)} at ${e(target.name)}.</span>`);
    this.energy--;
    if (this.energy <= this.maxEnergy) {
      if (!this.recharging) {
        this.recharging = true;
        SSobj.processing.add(this);
      }
      if (this.energy <= 0) {
        user.toChat(`<span class='warning'>${e(this.name)}'s battery is overused, it needs time to recharge!</span>`);
        this.rechargeLocked = true;
      }
    }
    // flick_overlay_view(I, targloc, 10)
    if (targloc) world.fx({ kind: "flick", icon: "icons/obj/projectiles", state: this.pointerIconState, x: targloc.x, y: targloc.y, duration: 1000, ...{ px, py } } as never, targloc);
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
/** get_dir() */
function getDir(a: Atom, t: Atom) {
  let d = 0;
  if (t.y > a.y) d |= 1;
  if (t.y < a.y) d |= 2;
  if (t.x > a.x) d |= 4;
  if (t.x < a.x) d |= 8;
  return d;
}
/** Move(targloc): a step onto the spot, from next to it */
function moveOnto(M: Living, T: Atom) {
  const d = getDir(M, T);
  if (d) M.step(d);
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
    // only airlocks carry the ntnet interface; the packet goes to ntnet_receive()
    if (!target.isType("/obj/machinery/door/airlock")) return;
    const data = this.mode === "Open Door" ? "open" : this.mode === "Toggle Bolts" ? "bolt" : "emergency";
    (target as Atom & { ntnetReceive(d: { data: string; dataSecondary: string; passkey: number[] }): void }).ntnetReceive({ data, dataSecondary: "toggle", passkey: this.accessList });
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

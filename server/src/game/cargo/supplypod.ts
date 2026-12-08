// Supply drop pods, from modules/cargo/supplypod.dm, supplypod_beacon.dm and expressconsole.dm. A landing marker
// appears, the pod screams in from the sky, lands with a small explosion, opens, and (for bluespace pods) vanishes
// in a shower of sparks. The express supply console buys a crate straight into the cargo bay (or onto a beacon) for
// the cargo budget; emagged, it sends eight pods to random places on the station.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Closet } from "../objects/structures";
import { Living } from "../mobs/living";
import { Computer } from "../machinery/computer";
import { explosion } from "../explosion";
import { doSparks } from "../effects/effects";
import { supplyPacks, packAvailable, supplyBlocked, generatePackInto, type SupplyPack } from "./cargo";
import { departmentBudgets } from "../economy";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";

/** POD_STYLES: [icon state, name, desc] */
export const POD_STYLES: [string, string, string][] = [
  ["supplypod", "supply pod", "A Nanotrasen supply drop pod."],
  ["bluespacepod", "bluespace supply pod", "A Nanotrasen Bluespace supply pod. Teleports back to CentCom after delivery."],
  ["centcompod", "Centcom supply pod", "A Nanotrasen supply pod, this one has been marked with Central Command's designations. Teleports back to Centcom after delivery."],
  ["syndiepod", "blood-red supply pod", "A dark, intimidating supply pod, covered in the blood-red markings of the Syndicate. It's probably best to stand back from this."],
  ["squadpod", "MK. II supply pod", "A Nanotrasen supply pod. This one has been marked the markings of some sort of elite strike team."],
  ["cultpod", "bloody supply pod", "A Nanotrasen supply pod covered in scratch-marks, blood, and strange runes."],
  ["missilepod", "cruise missile", "A big ass missile that didn't seem to fully detonate. It was likely launched from some far-off deep space missile silo. There appears to be an auxillery payload hatch on the side, though manually opening it is likely impossible."],
  ["smissilepod", "Syndicate cruise missile", "A big ass, blood-red missile that didn't seem to fully detonate. It was likely launched from some deep space Syndicate missile silo. There appears to be an auxillery payload hatch on the side, though manually opening it is likely impossible."],
  ["boxpod", "Aussec supply crate", "An incredibly sturdy supply crate, designed to withstand orbital re-entry. Has 'Aussec Armory - 2532' engraved on the side."],
  ["honkpod", "HONK pod", "A brightly-colored supply pod. It likely originated from the Clown Federation."],
  ["fruitpod", "Orange", "An angry orange."],
  ["", "S.T.E.A.L.T.H. pod MKVII", "A supply pod that, under normal circumstances, is completely invisible to conventional methods of detection. How are you even seeing this?"],
  ["gondolapod", "gondola", "The silent walker. This one seems to be part of a delivery agency."],
  ["", "", ""],
];
export const STYLE_STANDARD = 1, STYLE_BLUESPACE = 2, STYLE_CENTCOM = 3, STYLE_SYNDICATE = 4, STYLE_INVISIBLE = 12;

export class SupplyPod extends Closet {
  override type = "/obj/structure/closet/supplypod";
  override anchored = true;
  override canWeldShut = false;
  style = STYLE_STANDARD;
  bluespace = false;
  landingDelay = 30;
  openingDelay = 30;
  departureDelay = 30;
  damage = 0;
  effectStun = false;
  effectGib = false;
  effectQuiet = false;
  effectMissile = false;
  effectCircle = false;
  fallDuration = 4;
  explosionSize: [number, number, number, number] = [0, 0, 2, 3];
  adminNamed = false;
  /** stay_after_drop: whoever called the pod decides when it leaves */
  stayAfterDrop = false;
  /** reversing: after opening, it picks up what's on its turf and flies back */
  reversing = false;
  leavingSound: string | null = null;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/closet/supplypod/bluespacepod")) {
      this.style = STYLE_BLUESPACE;
      this.bluespace = true;
      this.explosionSize = [0, 0, 1, 2];
      this.landingDelay = 15;
    } else if (this.isType("/obj/structure/closet/supplypod/centcompod")) {
      this.style = STYLE_CENTCOM;
      this.bluespace = true;
      this.explosionSize = [0, 0, 0, 0];
      this.landingDelay = 20;
    } else if (this.isType("/obj/structure/closet/supplypod/extractionpod")) {
      this.style = STYLE_SYNDICATE;
      this.bluespace = true;
      this.explosionSize = [0, 0, 1, 2];
      this.landingDelay = 25;
    }
    this.setStyle(this.style);
  }
  /** setStyle(): icon, name and description from POD_STYLES */
  setStyle(style: number) {
    this.style = style;
    const [state, name, desc] = POD_STYLES[style - 1] ?? POD_STYLES[0];
    this.iconState = state;
    if (!this.adminNamed) {
      this.name = name;
      this.desc = desc;
    }
    this.updateIcon();
  }
  // supply pods don't get opened by hand
  override toggle() {
    return false;
  }
  override attackHand() {
    return true;
  }
  override exAct() {}
  /** preOpen(): what happens to whoever it lands on */
  preOpen() {
    const t = this.getTurf();
    if (!t) return;
    for (const m of [...t.contents]) {
      if (!(m instanceof Living)) continue;
      if (this.effectGib) {
        m.adjustBruteLoss(5000);
        m.gib();
        continue;
      }
      if (this.damage) m.adjustBruteLoss(this.damage);
    }
    const [d, h, l, f] = this.explosionSize;
    if (d + h + l + f) explosion(t, d, h, l, f);
    else if (!this.effectQuiet) t.playSound("explosion", 80, true);
    if (this.effectMissile) {
      this.opened = true;
      this.qdel();
      return;
    }
    this.addTimer(() => this.podOpen(), this.openingDelay);
  }
  /** open(): out comes the delivery */
  podOpen() {
    if (this.opened) return;
    this.opened = true;
    const t = this.getTurf();
    for (const c of [...this.contents]) c.forceMove(t);
    if (!this.effectQuiet) this.playSound("sound/machines/click.ogg", 15, true, -3);
    this.updateIcon();
    // Departing is handled manually
    if (!this.stayAfterDrop) this.addTimer(() => this.depart(), this.departureDelay);
  }
  /** depart(): bluespace pods go home in a shower of sparks */
  depart() {
    if (!this.bluespace) return;
    if (!this.effectQuiet && this.style !== STYLE_INVISIBLE) doSparks(5, this);
    this.qdel();
  }
  override destroy() {
    // dump the contents if it's destroyed before opening
    const t = this.getTurf();
    if (!this.opened) for (const c of [...this.contents]) c.forceMove(t);
    super.destroy();
  }
}
registerType("/obj/structure/closet/supplypod", SupplyPod);

/** /obj/structure/closet/supplypod/extractionpod: picks up whoever is put inside and takes them to the holding facility */
export class ExtractionPod extends SupplyPod {
  override type = "/obj/structure/closet/supplypod/extractionpod";
  /** COMSIG_ATOM_ENTERED: whoever called the pod hears what goes inside */
  private readonly enteredListeners: ((pod: ExtractionPod, thing: Movable) => void)[] = [];

  onEntered(listener: (pod: ExtractionPod, thing: Movable) => void): void {
    this.enteredListeners.push(listener);
  }

  override entered(thing: Movable, oldLoc: Atom | null): void {
    super.entered(thing, oldLoc);
    for (const listener of [...this.enteredListeners]) listener(this, thing);
  }

  /** send_up(): close over whatever is on the turf and launch away from the station */
  sendUp(): void {
    if (this.leavingSound) this.playSound(this.leavingSound, 80, false);
    // handleReturningClose(holder, FALSE)
    this.opened = false;
    this.updateIcon();
    const T = this.getTurf();
    if (T) {
      for (const O of [...T.contents]) {
        // No ghosts, and nothing bolted down
        if (O === this || !(O instanceof Movable) || O.anchored || (O.isType("/mob") && !(O instanceof Living)) || O.isType("/obj/effect")) continue;
        O.forceMove(this);
      }
    }
    this.reversing = false;
    // So the pod doesn't stay at the holding facility forever
    this.bluespace = true;
    this.audibleMessage("<span class='notice'>The pod hisses, closing quickly and launching itself away from the station.</span>");
    this.stayAfterDrop = false;
    this.specialisedPod();
  }

  /** specialisedPod(): land in the holding facility, and let everyone out */
  private specialisedPod(): void {
    const facility = holdingFacility();
    if (facility.length) this.forceMove(pick(facility));
    this.podOpen();
  }
}
registerType("/obj/structure/closet/supplypod/extractionpod", ExtractionPod);

/** GLOB.holdingfacility: where captured people are kept, marked by landmarks at Central Command */
export function holdingFacility(): Turf[] {
  const out: Turf[] = [];
  for (const L of world.atoms.values()) {
    if (!L.isType("/obj/effect/landmark/holding_facility")) continue;
    const T = L.getTurf();
    if (T) out.push(T);
  }
  return out;
}

/** DPtarget: the landing marker. Starts the fall, then puts the pod down */
export function launchPod(at: Turf, podPathOrPod: string | SupplyPod, payload?: { pack: SupplyPack; id: string } | import("../../engine/movable").Movable | null) {
  const pod = typeof podPathOrPod === "string" ? world.spawn<SupplyPod>(podPathOrPod, null) : podPathOrPod;
  if (payload && "pack" in payload) generatePackInto(payload.pack, pod, payload.id);
  else if (payload) payload.forceMove(pod);
  const marker = world.spawn<Atom>("/obj/effect/DPtarget", at);
  marker.lightRange = 2;
  if (pod.effectStun) for (const m of at.contents) if (m instanceof Living) m.stun(pod.landingDelay + 10);
  if (!pod.effectQuiet) marker.addTimer(() => at.playSound(pod.landingDelay + pod.fallDuration < 11 ? "sound/weapons/mortar_whistle.ogg" : "sound/weapons/mortar_long_whistle.ogg", 80, true, 6), Math.max(1, pod.landingDelay - 11 + pod.fallDuration));
  marker.addTimer(() => {
    // beginLaunch(): the falling pod, coming in at a steep angle
    const angle = pod.effectCircle ? rand(0, 360) : rand(70, 110);
    if (pod.style !== STYLE_INVISIBLE) world.fx({ kind: "flick", icon: pod.icon, state: `${pod.iconState}_falling`, x: at.x, y: at.y, duration: pod.fallDuration * 100, fall: angle } as never, at);
    marker.addTimer(() => {
      // endLaunch(): the real pod lands
      pod.forceMove(at);
      pod.updateIcon();
      marker.qdel();
      pod.preOpen();
    }, pod.fallDuration);
  }, pod.landingDelay);
  return pod;
}

// ---- the supply pod beacon ----
export class SupplyPodBeacon extends Item {
  override type = "/obj/item/supplypod_beacon";
  console: ExpressConsole | null = null;
  updateStatus(status: "linked" | "ready" | "launch" | "unlink" | "unready") {
    this.iconState = status === "ready" || status === "launch" ? "supplypod_beacon_ready" : status === "unlink" ? "supplypod_beacon" : "supplypod_beacon";
    this.updateIcon();
    if (status === "launch") {
      this.playSound("sound/machines/triple_beep.ogg", 50, false);
      this.addTimer(() => this.updateStatus(this.console?.usingBeacon ? "ready" : "linked"), 50);
    }
  }
  linkConsole(c: ExpressConsole, user: Mob) {
    if (this.console) this.console.beacon = null;
    this.console = c;
    c.beacon = this;
    this.updateStatus(c.usingBeacon ? "ready" : "linked");
    user.toChat(`<span class='notice'>${e(this.name)} linked to ${e(c.name)}.</span>`);
  }
  unlinkConsole() {
    if (this.console) this.console.beacon = null;
    this.console = null;
    this.updateStatus("unlink");
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    if (this.console) {
      this.unlinkConsole();
      user.toChat("<span class='notice'>You unlink the beacon.</span>");
    } else user.toChat("<span class='notice'>There is no linked console!</span>");
    return true;
  }
  override destroy() {
    if (this.console) this.console.beacon = null;
    super.destroy();
  }
}
registerType("/obj/item/supplypod_beacon", SupplyPodBeacon);

// ---- the express supply console ----
const MAX_EMAG_ROCKETS = 8;
const BEACON_COST = 500;
export class ExpressConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/cargo/express";
  consoleLocked = true;
  usingBeacon = false;
  beacon: SupplyPodBeacon | null = null;
  podType = "/obj/structure/closet/supplypod";
  printedBeacons = 0;
  beaconCooldown = 0;
  expressEmagged = false;
  uiKind = "browse";
  uiSize: [number, number] = [700, 640];
  uiTitle() {
    return this.name;
  }
  override attackBy(item: Item, user: Mob) {
    if ((item.isType("/obj/item/card/id") || item.isType("/obj/item/pda")) && this.allowed(user)) {
      this.consoleLocked = !this.consoleLocked;
      user.toChat(`<span class='notice'>You ${this.consoleLocked ? "lock" : "unlock"} the interface.</span>`);
      return true;
    }
    if (item.isType("/obj/item/disk/cargo/bluespace_pod")) {
      this.podType = "/obj/structure/closet/supplypod/bluespacepod";
      user.toChat(`<span class='notice'>You insert the disk into ${e(this.name)}, allowing for advanced supply delivery vehicles.</span>`);
      item.qdel();
      return true;
    }
    if (item instanceof SupplyPodBeacon) {
      if (item.console !== this) item.linkConsole(this, user);
      else user.toChat(`<span class='notice'>${e(this.name)} is already linked to ${e(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.expressEmagged) return false;
    user?.visibleMessage(`<span class='warning'>${e(user.name)} swipes a suspicious card through ${e(this.name)}!</span>`, "<span class='notice'>You change the routing protocols, allowing the Supply Pod to land anywhere on the station.</span>");
    this.expressEmagged = true;
    return true;
  }
  /** packin_up(): what can be bought here */
  packs() {
    return supplyPacks().filter((p) => packAvailable(p) && (this.expressEmagged || !p.contraband));
  }
  beaconUsable() {
    const b = this.beacon;
    return !!b && !b.destroyed && (b.loc?.isTurf() || b.loc instanceof Living);
  }
  uiData(user: Mob) {
    const funds = departmentBudgets.CAR ?? 0;
    let message = "Sales are near-instantaneous - please choose carefully.";
    if (supplyBlocked()) message = "Bluespace instability detected. Delivery impossible.";
    if (this.usingBeacon && !this.beacon) message = "BEACON ERROR: BEACON MISSING";
    else if (this.usingBeacon && !this.beaconUsable()) message = "BEACON ERROR: MUST BE EXPOSED";
    if (this.expressEmagged) message = "(&!#@ERROR: ROUTING_#PROTOCOL MALF(*CT#ON. $UG%ESTE@ ACT#0N: !^/PULS3-%E)ET CIR*)ITB%ARD.";
    const locked = this.consoleLocked && !user.isType("/mob/living/silicon");
    const link = (label: string, act: string, p: Record<string, unknown> = {}, on = true) => (on && !locked ? `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${e(label)}</a>` : `<span class='linkOff'>${e(label)}</span>`);
    let html = `<div class='statusDisplay'><b>Cargo budget:</b> ${funds} credits<br>${e(message)}</div>`;
    if (locked) html += "<p>Swipe an ID to unlock the interface.</p>";
    html += `<div class='statusDisplay'><b>Landing zone:</b> ${link("Cargo Bay", "LZCargo", {}, this.usingBeacon)} ${link(`${this.beacon ? e(this.beacon.name) : "No Beacon Found"}${this.usingBeacon && !this.beaconUsable() ? " (BEACON ERROR)" : ""}`, "LZBeacon", {}, !!this.beacon && !this.usingBeacon)} ${link(this.beaconCooldown > world.time ? `Print Beacon for ${BEACON_COST} credits (cooling down)` : `Print Beacon for ${BEACON_COST} credits`, "printBeacon", {}, this.beaconCooldown <= world.time && funds >= BEACON_COST)}</div>`;
    const groups = new Map<string, SupplyPack[]>();
    for (const p of this.packs()) {
      if (!groups.has(p.group)) groups.set(p.group, []);
      groups.get(p.group)!.push(p);
    }
    for (const [g, list] of groups) {
      html += `<h3>${e(g)}</h3>`;
      for (const p of list) html += `${link(`${this.expressEmagged ? Math.round(p.cost * 0.72 * MAX_EMAG_ROCKETS) : p.cost}cr`, "add", { id: p.id }, !supplyBlocked())} ${e(p.name)}<br>`;
    }
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.consoleLocked && !user.isType("/mob/living/silicon")) return false;
    if (action === "LZCargo") {
      this.usingBeacon = false;
      this.beacon?.updateStatus("unready");
      return true;
    }
    if (action === "LZBeacon") {
      this.usingBeacon = true;
      this.beacon?.updateStatus("ready");
      return true;
    }
    if (action === "printBeacon") {
      if (this.beaconCooldown > world.time || (departmentBudgets.CAR ?? 0) < BEACON_COST) return false;
      departmentBudgets.CAR -= BEACON_COST;
      this.beaconCooldown = world.time + 100;
      const b = world.spawn<SupplyPodBeacon>("/obj/item/supplypod_beacon", this.getTurf());
      b.linkConsole(this, user);
      this.printedBeacons++;
      b.name = `Supply Pod Beacon #${this.printedBeacons}`;
      return true;
    }
    if (action !== "add" || supplyBlocked()) return false;
    const pack = this.packs().find((p) => p.id === params.id);
    if (!pack) return false;
    const funds = departmentBudgets.CAR ?? 0;
    const id = `E${rand(1000, 9999)}`;
    if (!this.expressEmagged) {
      if (pack.cost > funds) return false;
      let lz: Turf | null = null;
      if (this.usingBeacon && this.beacon && this.beaconUsable()) {
        lz = this.beacon.getTurf();
        this.beacon.updateStatus("launch");
      } else if (!this.usingBeacon) {
        const bay = [...world.areas.values()].find((a) => a.type === "/area/quartermaster/storage") ?? this.getTurf()?.area;
        const spots = (bay?.turfs ?? []).filter((t) => t.isType("/turf/open/floor") && !t.isBlocked());
        lz = spots.length ? pick(spots) : null;
      }
      if (!lz) return false;
      departmentBudgets.CAR -= pack.cost;
      launchPod(lz, this.podType, { pack, id });
      log(LogCategory.Game, `${user.ckey} express-ordered ${pack.name}`);
      return true;
    }
    // emagged: eight pods, somewhere random on the station, at a bulk discount
    const cost = Math.round(pack.cost * 0.72 * MAX_EMAG_ROCKETS);
    if (cost > funds) return false;
    const areas = [...world.areas.values()].filter((a) => a.turfs.length && a.turfs[0].z === world.stationZ && !a.type.startsWith("/area/space"));
    const area = pick(areas);
    const spots = (area?.turfs ?? []).filter((t) => t.isType("/turf/open/floor") && !t.isBlocked());
    if (!spots.length) return false;
    departmentBudgets.CAR -= cost;
    for (let i = 0; i < MAX_EMAG_ROCKETS && spots.length; i++) {
      const lz = spots.splice(Math.floor(Math.random() * spots.length), 1)[0];
      launchPod(lz, this.podType, { pack, id });
    }
    log(LogCategory.Game, `${user.ckey} sent eight express pods of ${pack.name} to ${area?.name}`);
    return true;
  }
}
registerType("/obj/machinery/computer/cargo/express", ExpressConsole);

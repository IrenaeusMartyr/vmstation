// Fire alarms (machinery/firealarm.dm) and the area side of them (area/areas.dm: firealert, firereset,
// ModifyFiredoors, the fire alarm light effect). An alarm going off shuts the firelocks of its area and the
// firelocks bordering it, re-closes them every 10 seconds while it stays up, turns the area's lights to their
// emergency colour, and shows up on the station alert consoles and the AI's alarm list.
import { STAGE_FIVE } from "../../engine/singularity_stage";
import type { Rcd } from "../items/rcd";
import { RCD_UPGRADE_SIMPLE_CIRCUITS, type RcdVals } from "../rcd_defines";
import { globalProc } from "../../engine/datum";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Area } from "../../engine/area";
import { Intent } from "../../engine/mob";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { EMAGGED } from "../../engine/obj";
import { SSobj } from "../../controllers/subsystems";
import { Door, Firedoor, FIREDOOR_OPEN, FIREDOOR_CLOSED } from "../machinery/doors";
import { security, SEC_LEVELS } from "../announce";
import { T0C } from "./gas";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

/** The length of FireAlarm.ogg, near enough */
const FIREALARM_COOLDOWN = 6700;
/** BODYTEMP_COLD_DAMAGE_LIMIT */
const COLD_LIMIT = 260.15;

export type FireArea = Area & {
  firealarms?: Set<FireAlarm>;
  firedoors?: Set<Firedoor>;
  firedoorsLastClosedOn?: number;
  party?: boolean;
  alwaysUnpowered?: boolean;
};

/** An area's place in SSobj while its fire alarm is up */
const areaProcessors = new Map<Area, { process(): void; readonly destroyed: boolean }>();

/** ModifyFiredoors(): open or shut every firelock touching the area. Never opens one next to another burning area */
export function modifyFiredoors(area: FireArea, opening: boolean) {
  if (!area.firedoors) return;
  area.firedoorsLastClosedOn = world.time;
  for (const d of [...area.firedoors]) {
    if (d.destroyed) continue;
    let cont = !d.welded;
    if (cont && opening) for (const a of d.affectingAreas) if (a.fireAlarm) cont = false;
    if (!cont || !d.isOperational()) continue;
    if (d.operating) d.nextstate = opening ? FIREDOOR_OPEN : FIREDOOR_CLOSED;
    else if (d.density !== opening) continue;
    else if (opening) d.open();
    else d.close();
  }
}

/** set_fire_alarm_effect / unset_fire_alarm_effects: the alarms' red light, and the lights go emergency red */
function setFireEffect(area: FireArea, on: boolean) {
  area.fireAlarm = on;
  for (const f of area.firealarms ?? []) f.updateFireLight(on);
  world.events.emit("areaFireChanged", area);
}

/** firealert(): the area's fire alarm goes off */
export function firealert(area: FireArea, source: unknown) {
  if (area.alwaysUnpowered) return; // no fire alarms in space or on the asteroid
  if (!area.fireAlarm) {
    setFireEffect(area, true);
    modifyFiredoors(area, false);
    for (const f of area.firealarms ?? []) f.updateIcon();
  }
  world.events.emit("alarmTriggered", "Fire", area, source, area.cameras);
  // START_PROCESSING(SSobj, src)
  let processor = areaProcessors.get(area);
  if (!processor) {
    processor = {
      // area/process(): every 10 seconds, shut anything somebody pried open
      process: () => {
        if ((area.firedoorsLastClosedOn ?? 0) + 10000 < world.time) modifyFiredoors(area, false);
      },
      get destroyed() {
        return area.destroyed;
      },
    };
    areaProcessors.set(area, processor);
  }
  SSobj.processing.add(processor);
}

/** burglaralert(): a display case was broken into. The alarm lights go up, every door in the area shuts and
 * bolts, and silicons get a Burglar alarm for a minute */
export function burglarAlert(area: FireArea, trigger: unknown) {
  if (area.alwaysUnpowered) return;
  setFireEffect(area, true);
  for (const t of area.turfs) for (const d of t.contents) {
    if (!(d instanceof Door)) continue;
    // close_and_lock_door()
    void Promise.resolve(d.close()).then(() => {
      if (d.density) (d as Door & { bolt?(): void }).bolt?.();
    });
  }
  // Silicons only; each cancels its own a minute later
  for (const S of [...world.mobs]) {
    if (!S.isType("/mob/living/silicon")) continue;
    const silicon = S as typeof S & { triggerAlarm(c: string, A: Area, O: unknown, src: unknown): boolean; cancelAlarm(c: string, A: Area, src: unknown): boolean };
    if (silicon.triggerAlarm("Burglar", area, area.cameras, trigger)) globalProc.addTimer(() => silicon.cancelAlarm("Burglar", area, trigger), 60000);
  }
}

/** firereset(): the alarm is cleared; the firelocks open again unless a neighbour is still burning */
export function firereset(area: FireArea, source: unknown) {
  if (area.fireAlarm) {
    setFireEffect(area, false);
    modifyFiredoors(area, true);
    for (const f of area.firealarms ?? []) f.updateIcon();
  }
  world.events.emit("alarmCancelled", "Fire", area, source);
  // STOP_PROCESSING(SSobj, src)
  const processor = areaProcessors.get(area);
  if (processor) SSobj.processing.delete(processor);
}

export class FireAlarm extends Machinery {
  override type = "/obj/machinery/firealarm";
  /** singularity_pull(): if the singulo is strong enough to pull anchored objects, the fire alarm experiences integrity failure */
  override singularityPull(S: Atom, currentSize: number) {
    if (currentSize >= STAGE_FIVE) this.deconstruct();
    super.singularityPull(S, currentSize);
  }
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (this.buildstage === 0 && rcd.upgrade & RCD_UPGRADE_SIMPLE_CIRCUITS) return { mode: RCD_UPGRADE_SIMPLE_CIRCUITS, delay: 2000, cost: 1 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RCD_UPGRADE_SIMPLE_CIRCUITS) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a circuit and places it into ${escapeHtml(this.name)}.</span>`, "<span class='notice'>You adapt a fire alarm circuit and slot it into the assembly.</span>");
    this.buildstage = 1;
    this.updateIcon();
    return true;
  }
  /** Initialize(mapload, dir, building): built from a wall frame */
  building = false;
  detecting = true;
  /** 2 complete, 1 no wires, 0 no circuit */
  buildstage = 2;
  lastAlarm = -Infinity;
  myarea: FireArea | null = null;

  override initialize() {
    super.initialize();
    this.lightColor = "#ff3232";
    // last_alarm = 0 in the typetree; the original's world.time is long past the cooldown by roundstart
    this.lastAlarm = -Infinity;
    // Initialize(mapload, dir, building): an empty casing with its panel open, set into the wall
    if (this.building) {
      this.buildstage = 0;
      this.panelOpen = true;
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -24 : 24;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -24 : 24) : 0;
    }
    this.myarea = (this.getTurf()?.area as FireArea) ?? null;
    if (this.myarea) (this.myarea.firealarms ??= new Set()).add(this);
    this.updateFireLight(!!this.myarea?.fireAlarm);
    this.updateIcon();
  }
  override destroy() {
    this.myarea?.firealarms?.delete(this);
    super.destroy();
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override updateIconState() {
    if (this.panelOpen) this.iconState = `fire_b${this.buildstage}`;
    else if (this.stat & BROKEN) this.iconState = "firex";
    else this.iconState = "fire0";
  }
  override buildOverlays(): Overlay[] {
    if (this.panelOpen || this.stat & (BROKEN | NOPOWER)) return [];
    const glow = (state: string): Overlay => ({ icon: this.icon, state, layer: 0.1, plane: 16 });
    const level = this.z === world.stationZ ? SEC_LEVELS.indexOf(security.level) : 0;
    const o: Overlay[] = [{ icon: this.icon, state: "fire_overlay", layer: 0.05 }, glow(`fire_${level}`)];
    const area = this.getTurf()?.area as FireArea | undefined;
    if (!this.detecting || !area?.fireAlarm) o.push(glow("fire_off"));
    else if (this.objFlags & EMAGGED) o.push(glow("fire_emagged"));
    else o.push(glow("fire_on"));
    return o;
  }

  /** update_fire_light(): the red glow while the area burns */
  updateFireLight(fire: boolean) {
    // light_power 0 is off; the client takes no range as off
    this.lightPower = 0.8;
    this.lightRange = fire ? 7 : 0;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (prob(50 / severity)) this.alarm();
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    this.updateIcon();
    if (user) user.visibleMessage("<span class='warning'>Sparks fly out of the fire alarm!</span>", "<span class='notice'>You emag the fire alarm, disabling its thermal sensors.</span>");
    this.playSound("sparks", 50, true);
    return true;
  }

  /** temperature_expose(): a fire on our tile, or air cold enough to freeze someone */
  override temperatureExpose(_air: unknown, temperature: number) {
    if ((temperature > T0C + 200 || temperature < COLD_LIMIT) && this.lastAlarm + FIREALARM_COOLDOWN < world.time && !(this.objFlags & EMAGGED) && this.detecting && !this.stat) this.alarm();
  }

  alarm(user: Mob | null = null) {
    if (!this.isOperational() || this.lastAlarm + FIREALARM_COOLDOWN > world.time) return;
    this.lastAlarm = world.time;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (!area) return;
    firealert(area, this);
    this.playSound("goon/sound/machinery/FireAlarm.ogg", 75, false);
    if (user) log(LogCategory.Game, `${user.userkey} triggered a fire alarm at ${this.x},${this.y},${this.z}`);
  }

  reset(user: Mob | null = null) {
    if (!this.isOperational()) return;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (!area) return;
    firereset(area, this);
    if (user) log(LogCategory.Game, `${user.userkey} reset a fire alarm at ${this.x},${this.y},${this.z}`);
  }

  override attackHand(user: Mob) {
    if (this.buildstage !== 2) return false;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (area?.fireAlarm) this.reset(user);
    else this.alarm(user);
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }

  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true) {
    const dealt = super.takeDamage(amount, damageType, flag, sound);
    if (dealt > 0 && this.objIntegrity > 0 && !(this.stat & BROKEN) && this.buildstage !== 0 && prob(33)) this.alarm();
    return dealt;
  }
  override objBreak() {
    if (this.stat & BROKEN || this.buildstage === 0) return;
    this.myarea?.firealarms?.delete(this);
    this.stat |= BROKEN;
    this.updateIcon();
  }
  override deconstruct(disassembled = true) {
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/item/stack/sheet/metal", t, { amount: 1 });
      if (!(this.stat & BROKEN)) {
        const i = world.spawn<Item>("/obj/item/electronics/firealarm", t);
        if (!disassembled) i.objIntegrity = i.maxIntegrity * 0.5;
      }
      world.spawn("/obj/item/stack/cable_coil", t, { amount: 3 });
    }
    this.qdel();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.buildstage === 0) l.push("<span class='notice'>It is missing fire alarm electronics.</span>");
    else if (this.buildstage === 1) l.push("<span class='notice'>It is missing wiring.</span>");
    return l;
  }

  override screwdriverAct(user: Mob, tool: Item) {
    if (this.buildstage !== 2) return false;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    this.panelOpen = !this.panelOpen;
    user.toChat(`<span class='notice'>The wires have been ${this.panelOpen ? "exposed" : "unexposed"}.</span>`);
    this.updateIcon();
    return true;
  }

  override async attackBy(w: Item, user: Mob) {
    const me = escapeHtml(this.name);
    if (this.panelOpen) {
      if (w.isTool("welder") && user.intent === Intent.Help) {
        if (this.objIntegrity < this.maxIntegrity) {
          if (!(w as Item & { isOn?: () => boolean }).isOn?.()) return false;
          user.toChat(`<span class='notice'>You begin repairing ${me}...</span>`);
          if (await w.useTool(this, user, 4000, 50)) {
            this.objIntegrity = this.maxIntegrity;
            user.toChat(`<span class='notice'>You repair ${me}.</span>`);
          }
        } else user.toChat(`<span class='warning'>${me} is already in good condition!</span>`);
        return true;
      }
      switch (this.buildstage) {
        case 2:
          if (w.isTool("multitool")) {
            this.detecting = !this.detecting;
            if (this.detecting) user.visibleMessage(`${escapeHtml(user.name)} has reconnected ${me}'s detecting unit!`, `<span class='notice'>You reconnect ${me}'s detecting unit.</span>`);
            else user.visibleMessage(`${escapeHtml(user.name)} has disconnected ${me}'s detecting unit!`, `<span class='notice'>You disconnect ${me}'s detecting unit.</span>`);
            return true;
          }
          if (w.isTool("wirecutter")) {
            this.buildstage = 1;
            w.playSound("sound/items/wirecutter.ogg", 50, true);
            world.spawn("/obj/item/stack/cable_coil", user.getTurf()!, { amount: 5 });
            user.toChat(`<span class='notice'>You cut the wires from ${me}.</span>`);
            this.updateIcon();
            return true;
          }
          if (w.force) {
            // hit it and it goes off
            super.attackBy(w, user);
            const area = this.getTurf()?.area as FireArea | undefined;
            if (area && !area.fireAlarm) this.alarm();
            return true;
          }
          break;
        case 1:
          if (w.isType("/obj/item/stack/cable_coil")) {
            const coil = w as Item & { amount: number; use(n: number): boolean };
            if (coil.amount < 5) user.toChat("<span class='warning'>You need more cable for this!</span>");
            else {
              coil.use(5);
              this.buildstage = 2;
              user.toChat(`<span class='notice'>You wire ${me}.</span>`);
              this.updateIcon();
            }
            return true;
          }
          if (w.isTool("crowbar")) {
            user.visibleMessage(`${escapeHtml(user.name)} removes the electronics from ${me}.`, "<span class='notice'>You start prying out the circuit...</span>");
            if ((await w.useTool(this, user, 2000, 50)) && this.buildstage === 1) {
              if (this.stat & BROKEN) {
                user.toChat("<span class='notice'>You remove the destroyed circuit.</span>");
                this.stat &= ~BROKEN;
              } else {
                user.toChat("<span class='notice'>You pry out the circuit.</span>");
                world.spawn("/obj/item/electronics/firealarm", user.getTurf()!);
              }
              this.buildstage = 0;
              this.updateIcon();
            }
            return true;
          }
          break;
        case 0:
          if (w.isType("/obj/item/electronics/firealarm")) {
            if (!user.unequip(w, true)) return true;
            user.toChat("<span class='notice'>You insert the circuit.</span>");
            w.qdel();
            this.buildstage = 1;
            this.updateIcon();
            return true;
          }
          if (w.isTool("wrench")) {
            user.visibleMessage(`${escapeHtml(user.name)} removes the fire alarm assembly from the wall.`, "<span class='notice'>You remove the fire alarm assembly from the wall.</span>");
            world.spawn("/obj/item/wallframe/firealarm", user.getTurf()!);
            w.playSound("sound/items/ratchet.ogg", 50, true);
            this.qdel();
            return true;
          }
          break;
      }
    }
    return super.attackBy(w, user);
  }
}

/** party_overlay, at AREA_LAYER */
const PARTY_OVERLAY: Overlay = { icon: "icons/turf/areas", state: "party", over: 10 };

/** The PARTY BUTTON: same box, the area just gets a party instead */
export class PartyAlarm extends FireAlarm {
  override type = "/obj/machinery/firealarm/partyalarm";
  override reset() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (!area?.party) return;
    area.party = false;
    area.cutOverlay(PARTY_OVERLAY);
  }
  override alarm() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (!area || area.party || area.name === "Space") return;
    area.party = true;
    area.addOverlay(PARTY_OVERLAY);
  }
  override attackHand(user: Mob) {
    if (this.buildstage !== 2) return false;
    const area = this.getTurf()?.area as FireArea | undefined;
    if (area?.party) this.reset();
    else this.alarm();
    return true;
  }
}

// The security level shows on every station alarm's display
world.events.on("securityLevel", () => {
  for (const f of world.instancesOf(FireAlarm)) if (f.z === world.stationZ) f.updateIcon();
});

registerType("/obj/machinery/firealarm", FireAlarm);
registerType("/obj/machinery/firealarm/partyalarm", PartyAlarm);

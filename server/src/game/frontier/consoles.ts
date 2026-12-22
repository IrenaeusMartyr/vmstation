// The bridge (a departure, docs/2026-12-21-frontier.md): the stations a crew runs its ship from. Sensors, tactical,
// engineering, requisitions and contracts are each a machine in a room, and each shows its own window over the same
// chart of the Reach. The helm is the space branch's (overmap/helm.ts), given this chart and a few more dials. The
// windows are drawn in client/src/game/kinds_frontier.ts.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { Computer } from "../machinery/computer";
import { BROKEN } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Stack } from "../items/items";
import { openUI, type UIHost } from "../ui";
import { rand } from "../util";
import { boundFor, currentSector, dirName, inSpace, maxSpeed, sectorOfLevel, sectors, speedOf, OVERMAP_SIZE } from "../overmap/overmap";
import { fuelOf } from "../overmap/engines";
import { chartedBy, isCharted, isSurveyed } from "./charts";
import { boardTarget, dropToSurface, fireGun, gunsOf, GUNS, podsOf, POD_RANGE, TRUCE, underTruce } from "./combat";
import { allContacts, contactById, contactsFor, distance, drifters, sees, type Contact } from "./contacts";
import { contractData, contractsOf, giveUp, handIn, nearestShip, take } from "./contracts";
import { findingsLine, logbook, surveySector } from "./discoveries";
import { FACTIONS, FACTION_IDS, factionOfMob, standings, type FactionId } from "./factions";
import { cells, storms } from "./hazards";
import { addCredits, addInfluence, deedHooks, ranking, tellFaction } from "./influence";
import { allMarkers, hold, markersOn, YIELDS } from "./markers";
import { CONTRACTS, ENGINEERING, REQUISITIONS, SENSORS, SHIP_CONSOLE, SHIP_PARTS, TACTICAL, WAR_TABLE } from "./parts";
import { roundInfo } from "./round";
import {
  MAX_POWER, Reactor, SensorArray, ShieldGenerator, SYSTEMS, effect, machinesOf, maxShields, mend, note, output, partScreen, raiseShields, redAlert, repairLines, runSilent, sensorRange, setPower, shipMachineDamage, stateAboard, states, supplied, tellShip,
  type ShipState, type SystemId,
} from "./systems";
import { answerSignal, lookAtSignal } from "./signals";
import { accordData, allied, breakAccord, offer } from "./accords";
import { signsData } from "./signs";
import { ordersData } from "./orders";
import { hailed } from "./rivals";
import { dismissById, hire, hiresData } from "./hires";
import { refit, refitData, unfit } from "./refits";
import { CoolantTank, boost, plantData, scram, setThrottle } from "./plant";
import { faultLines } from "./faults";
import { browse, catalogueData, orderPack } from "./catalogue";
import { collect, order, padsOf, sell, tradeData } from "./trade";

// ---- the chart ----
const HAZARD_KEY = { belt: "b", nebula: "n", heat: "h", storm: "s" } as const;
/** The Reach as one ship sees it; or, without a ship, as one faction's chart has it */
export function chartData(st: ShipState | null, f: FactionId | null) {
  const seen = st ? contactsFor(st) : allContacts().filter((C) => !!f && C.faction === f);
  const show = (C: Contact) => ({ id: C.id, name: C.name, kind: C.kind, x: +C.x.toFixed(2), y: +C.y.toFixed(2), vx: +C.vx.toFixed(4), vy: +C.vy.toFixed(4), color: C.color, ours: !!f && C.faction === f });
  const lamp = sectors.get("candlewick");
  return {
    size: OVERMAP_SIZE,
    me: st ? { x: +st.S.x.toFixed(2), y: +st.S.y.toFixed(2), vx: +st.S.vx.toFixed(4), vy: +st.S.vy.toFixed(4), range: +sensorRange(st).toFixed(1), color: FACTIONS[st.faction].color, name: st.spec.name, flying: inSpace(st.S) } : null,
    sectors: (f ? chartedBy(f) : [...sectors.values()].filter((s) => s.known)).filter((s) => s.kind !== "ship").map((s) => {
      const H = s.kind === "planet" || s.kind === "derelict" ? hold(s) : null;
      return { id: s.id, name: s.name, x: s.x, y: s.y, kind: s.kind, color: s.color, total: H?.total ?? 0, held: H?.by.map(([id, n]) => [FACTIONS[id].color, n]) ?? [], holder: H?.majority ? FACTIONS[H.majority].color : null };
    }),
    contacts: seen.map(show),
    cells: [...cells].map(([k, h]) => {
      const [x, y] = k.split(",").map(Number);
      return [x, y, HAZARD_KEY[h]];
    }),
    storms: storms.map((S) => ({ x: +S.x.toFixed(1), y: +S.y.toFixed(1), r: +S.radius.toFixed(1) })),
    course: st?.S.autopilot ? (({ x, y }) => ({ x, y }))(boundFor(st.S, st.S.autopilot.sector) ?? st.S) : null,
    truce: lamp ? { x: lamp.x, y: lamp.y, r: TRUCE } : null,
    target: st?.target ?? null,
  };
}
export const standingsData = () => ({
  ...roundInfo(),
  factions: ranking().map((id) => ({ id, name: FACTIONS[id].name, color: FACTIONS[id].color, influence: Math.floor(standings[id].influence), markers: allMarkers().filter((M) => M.holder === id).length })),
});
/** What every station shows along the top */
export const shipLine = (st: ShipState) => ({
  name: st.spec.name, hull: st.spec.hull, color: FACTIONS[st.faction].color, frame: Math.round((st.hull / st.spec.integrity) * 100), shields: Math.round(st.shields), maxShields: maxShields(st), shieldsUp: st.shieldsUp, alert: st.alert, silent: st.silent, crippled: st.crippled,
  fuel: (({ fuel, capacity }) => (capacity ? Math.round((fuel / capacity) * 100) : 0))(fuelOf(st.S.shuttle)),
  where: (() => {
    const s = currentSector(st.S);
    return inSpace(st.S) ? (s && Math.hypot(s.x - st.S.x, s.y - st.S.y) < 0.6 ? `Over ${s.name}` : "Open space") : `Down at ${s?.name ?? "an unknown place"}`;
  })(),
  log: [...st.log].reverse().slice(0, 9).map((l) => ({ text: l.text, bad: l.bad, ago: Math.round((world.time - l.at) / 10) })),
});

// ---- the consoles ----
export abstract class ShipConsole extends Computer implements UIHost {
  override type = SHIP_CONSOLE;
  uiKind = "ship_console";
  uiSize: [number, number] = [860, 620];
  protected screen = "sensors";
  override initialize() {
    super.initialize();
    this.integrityFailure = this.maxIntegrity * 0.25;
  }
  ship(): ShipState | null {
    return stateAboard(this);
  }
  protected override screenOverlays(): Overlay[] {
    return this.stat & BROKEN ? super.screenOverlays() : partScreen(SHIP_PARTS, this.screen);
  }
  override objBreak() {
    shipMachineDamage(this);
    this.lightRange = 0;
  }
  override objDestruction() {
    this.objIntegrity = 1;
    this.objBreak();
  }
  override deconstruct() {}
  override examine(user: Mob): string[] {
    return [...super.examine(user), ...repairLines(this)];
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    return mend(this, item, user) ?? super.attackBy(item, user, params);
  }
  override attackHand(user: Mob): boolean {
    if (!this.isOperational()) return true;
    if (!this.canInteract(user)) return false;
    return openUI(user, this);
  }
  override attackRobot(user: Mob): boolean {
    return this.attackHand(user);
  }
  uiTitle() {
    const st = this.ship();
    return `${st ? `${st.spec.name}: ` : ""}${this.name}`;
  }
  uiData(user: Mob): unknown {
    const st = this.ship();
    if (!st) return { dead: true };
    return { ship: shipLine(st), ...this.data(st, user) };
  }
  protected abstract data(st: ShipState, user: Mob): object;
  protected abstract act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>): string | null | undefined;

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const st = this.ship();
    if (!st || !this.isOperational()) return false;
    if (!this.allowed(user)) {
      user.toChat("<span class='danger'>Access denied.</span>");
      this.playSound("sound/machines/buzz-sigh.ogg", 30);
      return false;
    }
    const said = this.act(st, user, action, params);
    if (said === undefined) return false;
    if (said) {
      this.playSound("sound/machines/buzz-sigh.ogg", 30);
      user.toChat(`<span class='warning'>${e(said)}</span>`);
      note(st, said, true);
    } else this.playSound(`sound/machines/terminal_button0${rand(1, 8)}.ogg`, 35, true);
    return true;
  }
}

// ---- sensors ----
const PING_WAIT = 600;
const SURVEY_TIME = 200;
/** What a contact turns out to be, for those near enough to look */
function lookAt(st: ShipState, C: Contact) {
  const d = distance(st.S, C);
  const close = d <= sensorRange(st) * 0.7 || C.faction === st.faction;
  const speed = Math.hypot(C.vx, C.vy);
  if (C.kind === "signal" && !close) return { id: C.id, name: C.name, color: C.color, kind: C.kind, lines: [`${d.toFixed(1)} sectors off.`, "Too far off to make out more."], near: false, ours: false };
  const lines: string[] = [`${C.hullName[0].toUpperCase()}${C.hullName.slice(1)}${C.faction ? `, ${FACTIONS[C.faction].name}` : ""}.`, `${d.toFixed(1)} sectors off, ${speed > 0.01 ? `making ${(speed * 60).toFixed(1)} sectors a minute` : "lying still"}.`];
  if (C.ship && close) {
    const T = C.ship;
    lines.push(`Shields ${T.shieldsUp ? `up, ${Math.round((T.shields / T.spec.shields) * 100)}%` : "down"}. Frame ${Math.round((T.hull / T.spec.integrity) * 100)}%${T.crippled ? ", broken" : ""}.`);
    lines.push(`Guns: ${gunsOf(T).map((G) => G.spec.label.toLowerCase()).join(", ") || "none"}.`, `Life signs: ${T.S.shuttle.mobsOnBoard().filter((M) => M.stat !== Stat.Dead).length}.`, T.spec.desc);
  } else if (C.drifter && close) {
    const D = C.drifter;
    if (D.kind === "signal") {
      const A = lookAtSignal(st, D);
      return { id: C.id, name: C.name, color: C.color, kind: C.kind, lines: [`${d.toFixed(1)} sectors off.`, ...A.lines], answers: A.answers, near: d < 0.45, ours: false };
    }
    if (D.kind === "wreck") lines.push(D.desc, `Hold: ${D.hold.map(([t, n]) => `${n} ${String(initial(t, "name") ?? "things")}`).join(", ") || "empty"}.`);
    else lines.push(`Shields ${Math.round((D.shields / (D.maxShields || 1)) * 100)}%, hull ${Math.round((D.hull / D.maxHull) * 100)}%.`, D.desc);
  } else lines.push("Too far off to make out more.");
  return { id: C.id, name: C.name, color: C.color, kind: C.kind, lines, near: d < 0.45, ours: C.faction === st.faction };
}

export class SensorsConsole extends ShipConsole {
  override type = SENSORS;
  override uiKind = "ship_sensors";
  protected override screen = "sensors";
  private looking: string | null = null;
  private nextPing = 0;
  private surveying: { sector: string; until: number } | null = null;
  private report: string | null = null;

  protected data(st: ShipState) {
    const C = contactById(this.looking);
    const here = currentSector(st.S);
    const R = this.report ? sectors.get(this.report) : null;
    const f = st.faction;
    return {
      map: chartData(st, f),
      range: +sensorRange(st).toFixed(1),
      power: supplied(st, "sensors"),
      array: machinesOf(st, SensorArray).some((m) => !m.wrecked),
      contacts: contactsFor(st).sort((a, b) => distance(st.S, a) - distance(st.S, b)).map((X) => ({ id: X.id, name: X.name, kind: X.kind, color: X.color, d: +distance(st.S, X).toFixed(1), ours: X.faction === f })),
      look: C && sees(st, C) ? lookAt(st, C) : null,
      ping: Math.max(0, Math.ceil((this.nextPing - world.time) / 10)),
      here: here && Math.hypot(here.x - st.S.x, here.y - st.S.y) < 0.7 ? { id: here.id, name: here.name, surveyed: isSurveyed(f, here), can: !!here.survey } : null,
      surveying: this.surveying ? Math.max(0, Math.ceil((this.surveying.until - world.time) / 10)) : null,
      report: R?.survey ? {
        name: R.name, desc: R.desc,
        lines: [...R.survey(), findingsLine(f, R)].filter(Boolean),
        markers: markersOn(R).map((M) => ({ name: M.place, pays: YIELDS[M.pays], holder: M.holder ? FACTIONS[M.holder].name : null, color: M.holder ? FACTIONS[M.holder].color : null, at: `${M.x}, ${M.y}` })),
      } : null,
      surveyed: chartedBy(f).filter((s) => isSurveyed(f, s)).map((s) => ({ id: s.id, name: s.name })),
      logbook: logbook[f].slice(-30).reverse().map((L) => ({ title: L.title, sector: L.sector, note: L.note, by: L.by, first: L.first })),
    };
  }
  protected act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>) {
    switch (action) {
      case "look":
        this.looking = String(p.id);
        return null;
      case "report":
        this.report = this.report === p.id ? null : String(p.id);
        return null;
      case "ping": {
        if (world.time < this.nextPing) return "The dish is still turning back.";
        if (st.silent) return "A long scan would tell everyone where we are.";
        this.nextPing = world.time + PING_WAIT;
        st.loudUntil = world.time + 150;
        this.playSound("sound/vm/space/sensor_ping.ogg", 60, false, 6);
        const reach = sensorRange(st) * 2.2;
        const found = [...sectors.values()].filter((s) => s.kind !== "ship" && !isCharted(st.faction, s) && Math.hypot(s.x - st.S.x, s.y - st.S.y) <= reach).sort((a, b) => Math.hypot(a.x - st.S.x, a.y - st.S.y) - Math.hypot(b.x - st.S.x, b.y - st.S.y))[0];
        if (found) {
          chartSector(st, found.id);
          note(st, `Long scan: ${found.name} charted.`);
        } else note(st, "Long scan: nothing new in reach.");
        // Everybody within earshot knows somebody shouted
        for (const o of states.values()) if (o !== st && Math.hypot(o.S.x - st.S.x, o.S.y - st.S.y) <= reach) note(o, `Somebody is scanning, ${dirName(dirTo(o, st))} of us.`);
        return null;
      }
      case "survey": {
        const s = currentSector(st.S);
        if (!s?.survey || Math.hypot(s.x - st.S.x, s.y - st.S.y) > 0.7) return "There is nothing under us to survey.";
        if (this.surveying) return "One survey at a time.";
        if (!machinesOf(st, SensorArray).some((m) => !m.wrecked) && st.spec.flagship) return "The sensor array is wrecked.";
        this.surveying = { sector: s.id, until: world.time + SURVEY_TIME };
        this.playSound("sound/vm/space/scan_sweep.ogg", 50);
        note(st, `Surveying ${s.name}. Hold her here.`);
        this.addTimer(() => {
          this.surveying = null;
          const now = currentSector(st.S);
          if (this.destroyed || !this.isOperational() || now !== s) return note(st, `Lost the survey of ${s.name}.`, true);
          note(st, surveySector(st.faction, s));
          this.report = s.id;
          this.playSound("sound/vm/space/scan_found.ogg", 60);
        }, SURVEY_TIME);
        return null;
      }
      case "hail": {
        const C = contactById(String(p.id));
        const text = String(p.text ?? "").trim().slice(0, 300);
        if (!C || !sees(st, C)) return "Nobody there.";
        if (!text) return undefined;
        this.playSound("sound/vm/space/hail_out.ogg", 50);
        note(st, `To ${C.name}: ${text}`);
        log(LogCategory.Say, `${user.userkey ?? "npc"}/${user.name} hailed ${C.name} from ${st.spec.name}: ${text}`);
        if (C.ship) {
          note(C.ship, `${st.spec.name}: ${text}`);
          tellShip(C.ship, `<b>Hail from ${e(st.spec.name)}:</b> "${e(text)}"`, "sound/vm/space/hail_in.ogg");
          tellShip(st, `<b>To ${e(C.name)}:</b> "${e(text)}"`);
          hailed(C.ship, st);
        } else if (C.kind === "raider") note(st, `${C.name}: a rude noise, and then carrier wave.`);
        else if (C.kind === "trader") note(st, `${C.name}: "Lamp's lit, friend. Mind the ${rand(0, 1) ? "Gravel" : "Snuffers"}."`);
        return null;
      }
      case "answer": {
        const D = drifters.get(String(p.id));
        return D?.kind === "signal" ? answerSignal(st, D, String(p.answer), user) : "It has gone.";
      }
      case "haul": {
        const D = drifters.get(String(p.id));
        if (!D || D.kind !== "wreck") return "There is nothing to haul in.";
        if (distance(st.S, D) > 0.45 || speedOf(st.S) > 0.03) return "Come right up to the wreck and stop.";
        if (!padsOf(st).length) return "No working cargo pad to set it down on.";
        drifters.delete(D.id);
        deliverHooks.salvage(st, D.hold, D.name);
        note(st, `Hauling in the hold of the ${D.name}.`);
        return null;
      }
    }
    return undefined;
  }
}
registerType(SENSORS, SensorsConsole);
const dirTo = (a: ShipState, b: ShipState) => {
  const dx = b.S.x - a.S.x;
  const dy = b.S.y - a.S.y;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 4 : 8) : dy > 0 ? 1 : 2;
};
/** Set by index.ts, which has trade.ts's deliver() */
export const deliverHooks = { salvage: (_st: ShipState, _hold: [string, number][], _name: string) => {}, chart: (_f: FactionId, _sector: string) => {} };
function chartSector(st: ShipState, id: string) {
  deliverHooks.chart(st.faction, id);
}

// ---- tactical ----
export class TacticalConsole extends ShipConsole {
  override type = TACTICAL;
  override uiKind = "ship_tactical";
  protected override screen = "tactical";
  private wasAlert = false;
  override process() {
    const on = !!this.ship()?.alert;
    if (on !== this.wasAlert) {
      this.wasAlert = on;
      this.screen = on ? "tactical_alert" : "tactical";
      this.updateIcon();
    }
    return undefined;
  }
  protected data(st: ShipState) {
    const C = contactById(st.target);
    const T = C && sees(st, C) ? C : null;
    if (!T && st.target) st.target = null;
    const here = currentSector(st.S);
    const over = inSpace(st.S) && here?.kind === "planet" && Math.hypot(here.x - st.S.x, here.y - st.S.y) < 0.6 ? here : null;
    return {
      map: chartData(st, st.faction),
      gunPower: +effect(st, "guns").toFixed(2),
      generator: machinesOf(st, ShieldGenerator).some((m) => !m.wrecked),
      truce: underTruce(st.S),
      contacts: contactsFor(st).filter((X) => X.faction !== st.faction && X.kind !== "wreck" && X.kind !== "signal").sort((a, b) => distance(st.S, a) - distance(st.S, b)).map((X) => ({ id: X.id, name: X.name, color: X.color, d: +distance(st.S, X).toFixed(1), kind: X.kind })),
      target: T ? { ...lookAt(st, T), d: +distance(st.S, T).toFixed(1) } : null,
      guns: gunsOf(st).map((G) => ({ id: G.id, label: G.label(), kind: G.kind, range: G.spec.range, loaded: G.loaded, holds: G.spec.holds, no: G.refusal(st), wait: Math.max(0, Math.ceil((G.nextShot - world.time) / 10)), reload: G.spec.reload })),
      pods: podsOf(st).map((P) => ({ id: P.id, riders: P.riders().map((r) => r.name), ready: P.ready, wait: Math.max(0, Math.ceil((P.readyAt - world.time) / 10)) })),
      podRange: POD_RANGE,
      surface: over && isSurveyed(st.faction, over) ? { name: over.name, markers: markersOn(over).map((M) => ({ id: M.id, name: M.place, holder: M.holder ? FACTIONS[M.holder].name : null })) } : over ? { name: over.name, markers: [] } : null,
    };
  }
  protected act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>) {
    switch (action) {
      case "target":
        st.target = String(p.id) === st.target ? null : String(p.id);
        return null;
      case "fire": {
        const G = gunsOf(st).find((g) => g.id === Number(p.gun));
        return G ? fireGun(st, G, user) : "That gun isn't answering.";
      }
      case "salvo": {
        const ready = gunsOf(st).filter((G) => !G.refusal(st));
        if (!ready.length) return "Nothing is ready to fire.";
        let said: string | null = null;
        let any = false;
        for (const G of ready) {
          const no = fireGun(st, G, user);
          if (no) said ??= no;
          else any = true;
        }
        return any ? null : said;
      }
      case "shields":
        return raiseShields(st, !st.shieldsUp);
      case "silent":
        runSilent(st, !st.silent);
        return null;
      case "alert":
        redAlert(st, !st.alert);
        return null;
      case "board": {
        const P = podsOf(st).find((x) => x.id === Number(p.pod));
        return P ? boardTarget(st, P, user) : "That tube isn't answering.";
      }
      case "drop": {
        const P = podsOf(st).find((x) => x.id === Number(p.pod));
        const M = p.marker ? allMarkers().find((x) => x.id === Number(p.marker)) : null;
        const here = currentSector(st.S);
        if (M && !here?.levels.includes(M.z)) return "That marker isn't on this world.";
        return P ? dropToSurface(st, P, M?.getTurf() ?? null, user) : "That tube isn't answering.";
      }
    }
    return undefined;
  }
}
registerType(TACTICAL, TacticalConsole);

// ---- engineering ----
/** Points of frame a sheet of each makes good */
const BRACES: [string, number][] = [["/obj/item/stack/sheet/plasteel", 3], ["/obj/item/stack/sheet/metal", 1]];
export class EngineeringConsole extends ShipConsole {
  override type = ENGINEERING;
  override uiKind = "ship_engineering";
  protected override screen = "engineering";
  private bracing = false;

  protected data(st: ShipState) {
    const { fuel, capacity } = fuelOf(st.S.shuttle);
    const part = (m: Obj) => Math.round((m.objIntegrity / m.maxIntegrity) * 100);
    const all = [...machinesOf(st, Reactor), ...machinesOf(st, CoolantTank), ...machinesOf(st, ShieldGenerator), ...machinesOf(st, SensorArray), ...gunsOf(st), ...podsOf(st), ...machinesOf(st, ShipConsole as unknown as new () => ShipConsole)];
    return {
      plant: plantData(st), faults: faultLines(st),
      output: output(st), full: st.spec.power, max: MAX_POWER,
      power: SYSTEMS.map((id) => ({ id, given: st.power[id], gets: +supplied(st, id).toFixed(1), effect: Math.round(effect(st, id) * 100), does: DOES[id](st) })),
      frame: Math.round(st.hull), frameMax: st.spec.integrity, crippled: st.crippled,
      fuel: Math.round(fuel), fuelMax: Math.round(capacity),
      speed: +(maxSpeed(st.S) * 60).toFixed(1),
      machines: all.map((m) => ({ name: "label" in m ? (m as unknown as { label(): string }).label() : m.name, where: m.getTurf()?.area.name ?? "", state: part(m), broken: !!(m.stat & BROKEN) })),
    };
  }
  protected act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>) {
    switch (action) {
      case "throttle":
        return setThrottle(st, String(p.to));
      case "boost":
        return boost(st);
      case "scram":
        scram(st, `Reactor put out from the station by ${user.name}.`);
        return null;
      case "power": {
        const id = String(p.system) as SystemId;
        if (!SYSTEMS.includes(id)) return undefined;
        if (!setPower(st, id, Number(p.units))) return "The reactor hasn't got it to give. Take it from somewhere else.";
        this.playSound("sound/vm/space/power_shift.ogg", 35);
        return null;
      }
      case "preset": {
        const want = Object.hasOwn(PRESETS, String(p.id)) ? PRESETS[String(p.id)] : null;
        if (!want) return undefined;
        const has = output(st);
        // Shared out in the order the preset cares about, a unit at a time
        for (const s of SYSTEMS) st.power[s] = 0;
        for (let left = has, i = 0; left > 0 && i < 40; i++) {
          const id = want[i % want.length];
          if (st.power[id] < MAX_POWER) {
            st.power[id]++;
            left--;
          }
        }
        this.playSound("sound/vm/space/power_shift.ogg", 40);
        note(st, `Power set for ${String(p.id)}.`);
        return null;
      }
    }
    return undefined;
  }
  /** Metal fed into its press comes out as braces for the frame */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const gives = item instanceof Stack ? BRACES.find(([t]) => item.isType(t))?.[1] : undefined;
    if (!gives || this.stat & BROKEN) return super.attackBy(item, user, params);
    return this.brace(item as Stack, gives, user);
  }
  private async brace(sheets: Stack, gives: number, user: Mob): Promise<boolean> {
    const st = this.ship();
    if (!st || this.bracing) return true;
    if (st.hull >= st.spec.integrity) return user.toChat("<span class='notice'>The frame is sound.</span>"), true;
    this.bracing = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} feeds ${e(sheets.name)} into the bracing press.</span>`, "<span class='notice'>You feed sheets into the bracing press. Somewhere below, jacks start to groan...</span>");
    while (!sheets.destroyed && st.hull < st.spec.integrity && (await user.doAfter(12, this))) {
      if (!sheets.use(1)) break;
      st.hull = Math.min(st.spec.integrity, st.hull + gives);
      this.playSound("sound/items/welder2.ogg", 35, true);
    }
    this.bracing = false;
    user.toChat(`<span class='notice'>The frame stands at ${Math.round((st.hull / st.spec.integrity) * 100)}%.</span>`);
    return true;
  }
}
registerType(ENGINEERING, EngineeringConsole);
const DOES: Record<SystemId, (st: ShipState) => string> = {
  engines: (st) => `${(maxSpeed(st.S) * 60).toFixed(1)} sectors a minute`,
  shields: (st) => `up to ${maxShields(st)} of shield`,
  guns: (st) => `reloads ${effect(st, "guns") >= 1 ? "faster" : "slower"}: ${Math.round(effect(st, "guns") * 100)}%`,
  sensors: (st) => `sees ${sensorRange(st).toFixed(1)} sectors`,
};
/** What gets power first, over and over, for each thing a ship might be about */
const PRESETS: Record<string, SystemId[]> = {
  cruising: ["engines", "sensors", "engines", "shields"],
  battle: ["shields", "guns", "shields", "guns", "engines"],
  surveying: ["sensors", "sensors", "shields", "engines"],
  running: ["engines", "engines", "shields", "engines"],
};

// ---- requisitions ----
export class RequisitionsConsole extends ShipConsole {
  override type = REQUISITIONS;
  override uiKind = "ship_requisitions";
  override uiSize: [number, number] = [780, 620];
  protected override screen = "requisitions";
  private cracking = false;
  /** Somebody else's crew at the strongbox: their hands on it are the only way in */
  override attackHand(user: Mob): boolean {
    const st = this.ship();
    const f = factionOfMob(user);
    if (st && f && f !== st.faction && user instanceof Living && !this.allowed(user) && this.isOperational()) {
      void this.crack(st, f, user);
      return true;
    }
    return super.attackHand(user);
  }
  private async crack(st: ShipState, f: FactionId, user: Living) {
    if (allied(f, st.faction)) return user.toChat("<span class='warning'>We have an accord with her people, and this is not what it says.</span>");
    if (this.cracking) return;
    if (world.time < st.robbedUntil) return user.toChat("<span class='warning'>The strongbox is hanging open. Somebody has been here already.</span>");
    if (sectorOfLevel(this.z)?.id === "candlewick") return user.toChat("<span class='warning'>Not in Candlewick. The harbourmaster counts the strongboxes in and counts them out.</span>");
    this.cracking = true;
    user.visibleMessage(`<span class='danger'>${e(user.name)} gets to work on ${e(this.name)}'s strongbox!</span>`, "<span class='notice'>You put your ear to the strongbox and start on the dial. Twenty seconds, if nobody comes...</span>");
    this.playSound("sound/machines/twobeep.ogg", 60);
    tellFaction(st.faction, `<b style='color:#ff6060'>Somebody is at the strongbox aboard ${e(st.spec.name)}!</b>`, "sound/vm/space/marker_lost.ogg");
    const ok = await user.doAfter(200, this);
    this.cracking = false;
    if (!ok || world.time < st.robbedUntil || this.destroyed || allied(f, st.faction) || sectorOfLevel(this.z)?.id === "candlewick") return;
    st.robbedUntil = world.time + 9000;
    const got = Math.min(1500, Math.round(standings[st.faction].credits * 0.25));
    addCredits(st.faction, -got);
    addCredits(f, got);
    deedHooks.did(f, "robbed");
    this.playSound("sound/effects/bang.ogg", 50, true);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} robbed ${st.spec.name} of ${got} for ${f}`);
    addInfluence(f, 10, "battles", `Emptied ${st.spec.name}'s strongbox: ${got} credits.`);
    tellFaction(st.faction, `Our strongbox aboard <b>${e(st.spec.name)}</b> has been emptied: ${got} credits gone.`);
    note(st, `Strongbox emptied: ${got} credits.`, true);
  }
  protected data(st: ShipState, user: Mob) {
    return { ...tradeData(st), refits: refitData(st), hands: hiresData(st), catalogue: catalogueData(st, user) };
  }
  protected act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>) {
    switch (action) {
      case "refit":
        return refit(st, String(p.id), user);
      case "unfit":
        return unfit(st, String(p.id), user);
      case "hire":
        return hire(st, String(p.id), user);
      case "dismiss":
        return dismissById(st, String(p.id));
      case "browse":
        return browse(user, String(p.group ?? ""), String(p.find ?? ""));
      case "pack":
        return orderPack(st, String(p.id), user, typeof p.to === "string" ? p.to : "");
      case "order":
        return order(st, String(p.id), user, typeof p.to === "string" ? p.to : "");
      case "collect":
        return collect(st, String(p.id));
      case "sell":
        return sell(st, user) ? null : "Nothing on the pad that anybody would pay for.";
    }
    return undefined;
  }
}
registerType(REQUISITIONS, RequisitionsConsole);

// ---- contracts: aboard, and on the wall at Candlewick ----
export class ContractsConsole extends ShipConsole {
  override type = CONTRACTS;
  override uiKind = "ship_contracts";
  override uiSize: [number, number] = [760, 600];
  protected override screen = "contracts";
  override uiData(user: Mob): unknown {
    const st = this.ship();
    const f = st?.faction ?? factionOfMob(user);
    return { ship: st ? shipLine(st) : null, ...contractData(f, st) };
  }
  protected data() {
    return {};
  }
  /** The port's own board answers to anybody, for their own faction */
  override async uiAct(user: Mob, action: string, p: Record<string, unknown>) {
    const f = this.ship()?.faction ?? factionOfMob(user);
    const st = this.ship() ?? (f ? nearestShip(f) : null);
    if (!this.isOperational() || !this.allowed(user)) return user.toChat("<span class='danger'>Access denied.</span>"), false;
    if (!st || !f) return user.toChat("<span class='warning'>Work goes to ships. You haven't one.</span>"), false;
    const said = this.act(st, user, action, p);
    if (said === undefined) return false;
    if (said) user.toChat(`<span class='warning'>${e(said)}</span>`);
    this.playSound(said ? "sound/machines/buzz-sigh.ogg" : `sound/machines/terminal_button0${rand(1, 8)}.ogg`, 35, true);
    return true;
  }
  protected act(st: ShipState, user: Mob, action: string, p: Record<string, unknown>) {
    switch (action) {
      case "take":
        return take(st, String(p.id), user);
      case "drop":
        return giveUp(st, String(p.id));
      case "hand":
        return handIn(st, String(p.id));
    }
    return undefined;
  }
}
registerType(CONTRACTS, ContractsConsole);

// ---- the war table ----
export class ReachTable extends Structure implements UIHost {
  override type = WAR_TABLE;
  uiKind = "reach_table";
  uiSize: [number, number] = [900, 640];
  uiTitle() {
    return "The Lantern Reach";
  }
  override attackHand(user: Mob): boolean {
    return openUI(user, this);
  }
  uiData(user: Mob): unknown {
    const st = stateAboard(this);
    const f = st?.faction ?? factionOfMob(user);
    return {
      map: chartData(st, f),
      standings: standingsData(),
      worlds: (f ? chartedBy(f) : [...sectors.values()].filter((s) => s.known)).filter((s) => s.kind === "planet" || s.kind === "derelict").map((s) => ({
        name: s.name, color: s.color, desc: s.desc,
        markers: f && isSurveyed(f, s) ? markersOn(s).map((M) => ({ name: M.place, pays: YIELDS[M.pays], holder: M.holder ? FACTIONS[M.holder].name : null, color: M.holder ? FACTIONS[M.holder].color : null })) : null,
      })),
      accords: accordData(user),
      orders: ordersData(f),
      signs: signsData(f),
      work: f ? contractsOf(f).map((c) => ({ title: c.title, done: Math.floor(c.done), need: c.need })) : [],
    };
  }
  uiAct(user: Mob, action: string, p: Record<string, unknown>) {
    const said = action === "offer" ? offer(user, String(p.to) as FactionId) : action === "break" ? breakAccord(user) : undefined;
    if (said === undefined) return false;
    if (said) user.toChat(`<span class='warning'>${e(said)}</span>`);
    return true;
  }
}
registerType(WAR_TABLE, ReachTable);
export { FACTION_IDS, GUNS, tellFaction };

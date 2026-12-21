// Space pirates, from code/modules/events/pirates.dm. A ship hails the station demanding most of the cargo budget.
// Pay up and they leave; refuse (or don't answer in two minutes) and the pirate ship turns up nearby with a crew of
// ghosts. Aboard: a data siphon that drains the cargo budget and blockades the supply shuttle once switched on, a
// booty locator, a cargo hold pad that sells loot and hostages, and a navigation computer to pick where to dock.
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Human } from "../mobs/human";
import { openUI, registerUI } from "../ui";
import { priorityAnnounce } from "../announce";
import { newCommMessage, sendCommMessage } from "../machinery/comms";
import { departmentBudgets } from "../economy";
import { registerTradeBlockade, clearTradeBlockade } from "../cargo/cargo";
import { exportItemAndContents, ExportReport, EXPORT_PIRATE, EXPORT_CARGO, EXPORT_CONTRABAND, EXPORT_EMAG } from "../cargo/exports";
import { COMMAND_POSITIONS } from "../jobs";
import { SSshuttle } from "../shuttle/emergency";
import { DockingPort } from "../shuttle/shuttle";
import { addGpsComponent, type GpsComponent } from "../components/gps";
import { registerEvent } from "../events/events";
import { RoundEvent } from "../events/round_event";
import { pollGhostCandidates } from "../ghost_poll";
import { SpecialRole } from "./roles";
import { emptySpace } from "../levels";
import { makeShip } from "../overmap/overmap";
import { MobSpawn } from "../mob_spawn";
import { jsonStrings } from "../strings";
import { log, LogCategory } from "../../log";
import { pick, rand, shuffle } from "../util";



// ---- the event ----
const TRANSITIONEDGE = 7;

class PiratesEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/pirates";
  payoff = 0;
  payoffMin = 20000;
  paidOff = false;
  shipName = "Space Privateers Association";
  shuttleSpawned = false;

  override setup() {
    this.shipName = pick(jsonStrings<{ ship_names: string[] }>("pirates.json").ship_names);
  }

  override announce(fake: boolean) {
    priorityAnnounce("Incoming subspace communication. Secure channel opened at all communication consoles.", "Incoming Message", "sound/ai/commandreport");
    if (fake) return;
    this.payoff = Math.max(this.payoffMin, Math.floor((departmentBudgets.CAR * 0.8) / 1000) * 1000);
    const threat = newCommMessage("Business proposition", `This is ${this.shipName}. Pay up ${this.payoff} credits or you'll walk the plank.`, ["We'll pay.", "No way."], (answer) => this.answered(answer));
    sendCommMessage(threat, true, true);
  }

  /** answered(): paying the whole ransom sends them away; anything else brings the ship */
  private answered(answer: number) {
    if (answer === 1) {
      if (departmentBudgets.CAR >= this.payoff) {
        departmentBudgets.CAR -= this.payoff;
        priorityAnnounce("Thanks for the credits, landlubbers.", "", "sound/ai/attention", null, this.shipName);
        this.paidOff = true;
        return;
      }
      priorityAnnounce("Trying to cheat us? You'll regret this!", "", "sound/ai/attention", null, this.shipName);
    }
    if (!this.shuttleSpawned) void this.spawnShuttle();
  }

  override start() {
    if (!this.paidOff && !this.shuttleSpawned) void this.spawnShuttle();
  }

  /** spawn_shuttle(): load the ship somewhere in empty space and fill its crew spawners with volunteers */
  async spawnShuttle() {
    this.shuttleSpawned = true;
    const candidates = shuffle(await pollGhostCandidates("Do you wish to be considered for pirate crew?", SpecialRole.Traitor));
    const lvl = emptySpace();
    // The pirate ship template is 17 by 16
    const x = rand(TRANSITIONEDGE, lvl.width - TRANSITIONEDGE - 17);
    const y = rand(TRANSITIONEDGE, lvl.height - TRANSITIONEDGE - 16);
    const t = world.turfAt(x, y, lvl.z);
    if (!t) return log(LogCategory.Game, "Pirate event found no turf to load in");
    const home = world.spawn<DockingPort>("/obj/docking_port/stationary", t, { mapId: "pirateship_home", name: "Deep Space" });
    const sh = SSshuttle.load("pirateship", "pirate_default", home);
    if (!sh) return log(LogCategory.Game, "Loading pirate ship failed!");
    // Not in the original: the pirates fly their ship over the overmap, from the void, hidden from sensors
    makeShip(sh, { stealth: true });
    for (const tt of sh.turfs()) {
      for (const spawner of [...tt.contents]) {
        if (!(spawner instanceof MobSpawn) || !spawner.isType("/obj/effect/mob_spawn/human/pirate")) continue;
        const M = candidates.shift();
        if (M) {
          spawner.create(M);
          this.announceToGhosts(M.mob);
        } else this.announceToGhosts(spawner);
      }
    }
    priorityAnnounce("Unidentified armed ship detected near the station.");
  }
}

registerEvent({ id: "pirates", name: "Space Pirates", path: "/datum/round_event_control/pirates", fallbackWeight: 8, maxOccurrences: 1, minPlayers: 10, earliest: 30, event: PiratesEvent, preRun: () => !!emptySpace() });

// ---- the data siphon ----
export class ShuttleScrambler extends Machinery {
  override type = "/obj/machinery/shuttle_scrambler";
  override density = true;
  active = false;
  creditsStored = 0;
  siphonPerTick = 5;
  gps: GpsComponent | null = null;
  override updateIconState() {
    this.iconState = this.active ? "dominator-blue" : "dominator";
  }
  override attackHand(user: Mob) {
    if (!this.active) {
      user.client?.openWindow({ id: `alert:scrambler${this.id}`, kind: "alert", title: "Scrambler", width: 380, height: 160, data: { ui: "scrambler", action: "on", arg: "c", extra: { s: this.id }, message: "Turning the scrambler on will make the shuttle trackable by GPS. Are you sure you want to do it?", buttons: ["Yes", "Cancel"] } });
      return true;
    }
    this.dumpLoot(user);
    return true;
  }
  toggleOn(user: Mob) {
    registerTradeBlockade(this);
    this.gps = addGpsComponent(this, "Nautical Signal");
    this.active = true;
    user.toChat(`<span class='notice'>You toggle ${e(this.name)} on.</span>`);
    user.toChat("<span class='warning'>The scrambling signal can be now tracked by GPS.</span>");
    this.updateIcon();
    priorityAnnounce("Data theft signal detected, source registered on local gps units.");
    this.addTimer(() => this.siphon(), 20);
  }
  toggleOff() {
    clearTradeBlockade(this);
    this.active = false;
    this.updateIcon();
  }
  /** process(): drain the cargo budget and fry the research servers, while we're parked at the station */
  siphon() {
    if (!this.active || this.destroyed) return;
    this.addTimer(() => this.siphon(), 20);
    if (!world.levelsWithTrait("station").some((l) => l.z === this.z)) return;
    const s = Math.min(departmentBudgets.CAR, this.siphonPerTick);
    departmentBudgets.CAR -= s;
    this.creditsStored += s;
    for (const srv of world.atoms.values()) {
      if (!srv.isType("/obj/machinery/rnd/server")) continue;
      const m = srv as Machinery;
      if (m.stat & (NOPOWER | BROKEN)) continue;
      m.empAct(1);
      world.spawn("/obj/effect/temp_visual/emp", m.getTurf());
    }
  }
  dumpLoot(user: Mob) {
    if (this.creditsStored > 0) world.spawn("/obj/item/holochip", this.getTurf(), { credits: this.creditsStored });
    user.toChat("<span class='notice'>You retrieve the siphoned credits!</span>");
    this.creditsStored = 0;
  }
  override destroy() {
    this.toggleOff();
    super.destroy();
  }
}

registerUI("scrambler", (p, _a, params) => {
  const s = world.get(Number(params.s));
  if (s instanceof ShuttleScrambler && !s.active && params.c === "Yes" && p.mob && p.mob.adjacent(s)) s.toggleOn(p.mob);
});

// ---- the booty locator ----
export class LootLocator extends Machinery {
  override type = "/obj/machinery/loot_locator";
  override density = true;
  cooldown = 300;
  nextUse = 0;
  override attackHand(user: Mob) {
    if (world.time <= this.nextUse) return user.toChat(`<span class='warning'>${e(this.name)} is recharging.</span>`), true;
    this.nextUse = world.time + this.cooldown;
    const a = findRandomLoot();
    if (!a) this.say("No valuables located. Try again later.");
    else this.say(`Located: ${a.name} at ${a.getTurf()?.area.name ?? "somewhere"}`);
    return true;
  }
}
/** find_random_loot(): a living head of staff, or a parrot on the station */
function findRandomLoot(): Atom | null {
  const finders: (() => Atom | null)[] = shuffle([
    () => {
      const heads = [...world.mobs].filter((m) => m instanceof Human && m.stat !== Stat.Dead && !!m.mind?.assignedRole && COMMAND_POSITIONS.includes(m.mind.assignedRole));
      return heads.length ? pick(heads) : null;
    },
    () => [...world.mobs].find((m) => m.isType("/mob/living/simple_animal/parrot") && m.stat !== Stat.Dead && world.levelsWithTrait("station").some((l) => l.z === m.z)) ?? null,
  ]);
  for (const f of finders) {
    const a = f();
    if (a) return a;
  }
  return null;
}

// ---- the cargo hold pad and its terminal ----
export class PiratePad extends Machinery {
  override type = "/obj/machinery/piratepad";
  idleState = "lpad-idle-o";
  warmupState = "lpad-idle";
  sendingState = "lpad-beam";
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "multitool") {
      user.toChat(`<span class='notice'>You register ${e(this.name)} in ${e(item.name)}s buffer.</span>`);
      (item as Item & { buffer?: Atom }).buffer = this;
      return true;
    }
    return super.attackBy(item, user);
  }
}
export class PiratePadControl extends Computer {
  override type = "/obj/machinery/computer/piratepad_control";
  uiKind = "browse";
  uiSize: [number, number] = [300, 500];
  statusReport = "Idle";
  pad: PiratePad | null = null;
  warmupTime = 100;
  sending = false;
  points = 0;
  /** total_report: everything sold so far, for the round end loot listing */
  totalReport: ExportReport | null = null;
  override initialize() {
    super.initialize();
    // LateInitialize(): the pad in range
    this.addTimer(() => {
      if (!this.pad) this.pad = [...world.inRange(this, 4)].find((a): a is PiratePad => a instanceof PiratePad) ?? null;
    }, 1);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    const buf = (item as Item & { buffer?: Atom }).buffer;
    if (item.toolBehaviour === "multitool" && buf instanceof PiratePad) {
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(buf.name)} in ${e(item.name)} buffer.</span>`);
      this.pad = buf;
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData() {
    const a = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='{}'>${label}</a> `;
    let html = `<div class='statusDisplay'>Cargo Hold Control<br>Current cargo value : ${this.points}</div>`;
    if (!this.pad) html += "<div class='statusDisplay'>No pad located.</div><br>";
    else {
      html += `<br>${this.statusReport}<br>`;
      html += !this.sending ? a("recalc", "Recalculate Value") + a("send", "Send") : a("stop", "Stop sending");
    }
    return { html };
  }
  uiAct(_user: Mob, action: string) {
    if (!this.pad) return true;
    if (action === "recalc") this.recalc();
    else if (action === "send") this.startSending();
    else if (action === "stop") this.stopSending();
    return true;
  }
  private categories = EXPORT_PIRATE | EXPORT_CARGO | EXPORT_CONTRABAND | EXPORT_EMAG;
  private onPad() {
    const t = this.pad?.getTurf();
    return t ? t.contents.filter((c) => c !== this.pad) : [];
  }
  recalc() {
    if (this.sending) return;
    const ex = new ExportReport();
    for (const a of this.onPad()) exportItemAndContents(a, this.categories, { applyElastic: false, dryRun: true, report: ex });
    this.statusReport = `Predicted value:<br>${[...ex.totalAmount.keys()].map((x) => x.printout(ex)).filter(Boolean).join("<br>")}`;
  }
  /** sending_timer */
  private sendingTimer: TimerId | null = null;
  startSending() {
    if (this.sending || !this.pad) return;
    this.sending = true;
    this.statusReport = "Sending...";
    this.pad.visibleMessage(`<span class='notice'>${e(this.pad.name)} starts charging up.</span>`);
    this.pad.iconState = this.pad.warmupState;
    this.pad.changed();
    this.sendingTimer = this.addTimer(() => this.send(), this.warmupTime, TimerFlag.Stoppable);
  }
  stopSending() {
    if (!this.sending || !this.pad) return;
    this.sending = false;
    this.statusReport = "Idle";
    this.pad.iconState = this.pad.idleState;
    this.pad.changed();
    deltimer(this.sendingTimer);
  }
  send() {
    if (!this.sending || !this.pad) return;
    const ex = new ExportReport();
    for (const a of this.onPad()) exportItemAndContents(a, this.categories, { applyElastic: false, deleteUnsold: false, report: ex });
    let value = 0;
    const lines: string[] = [];
    for (const x of ex.totalAmount.keys()) {
      const t = x.printout(ex);
      if (!t) continue;
      lines.push(t);
      value += ex.totalValue.get(x) ?? 0;
    }
    this.statusReport = `Sold:<br>${lines.join("<br>")}`;
    if (!this.totalReport) this.totalReport = ex;
    else {
      this.totalReport.exportedAtoms.push(...ex.exportedAtoms);
      for (const [E, n] of ex.totalAmount) {
        this.totalReport.totalAmount.set(E, (this.totalReport.totalAmount.get(E) ?? 0) + n);
        this.totalReport.totalValue.set(E, (this.totalReport.totalValue.get(E) ?? 0) + (ex.totalValue.get(E) ?? 0));
      }
    }
    this.points += value;
    this.pad.visibleMessage(`<span class='notice'>${e(this.pad.name)} activates!</span>`);
    world.fx({ kind: "flick", target: this.pad.id, icon: this.pad.icon, state: this.pad.sendingState, duration: 1000, x: this.pad.x, y: this.pad.y } as never, this.pad);
    this.pad.iconState = this.pad.idleState;
    this.pad.changed();
    this.sending = false;
  }
}

registerType("/obj/machinery/shuttle_scrambler", ShuttleScrambler);
registerType("/obj/machinery/loot_locator", LootLocator);
registerType("/obj/machinery/piratepad", PiratePad);
registerType("/obj/machinery/computer/piratepad_control", PiratePadControl);

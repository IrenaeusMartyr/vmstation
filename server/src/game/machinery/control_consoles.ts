// Station control consoles. Ported from game/machinery/computer/robot.dm (robotics control), apc_control.dm
// (power flow control), aifixer.dm (AI system integrity restorer), game/mecha/mecha_control_console.dm (exosuit
// control and the tracking beacons) and game/machinery/bank_machine.dm (the vault's bank machine).
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { openUI, updateUIs } from "../ui";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer, ghostOf } from "../mobs/observer";
import { AI, Cyborg, Silicon } from "../mobs/silicon";
import { Apc } from "../power/apc";
import { Mecha } from "../mecha/mecha";
import type { Intellicard } from "../silicon/aicore";
import { ionnum } from "../silicon/laws";
import { Holochip } from "./slots";
import { departmentBudgets } from "../economy";
import { doSparks } from "../effects/effects";
import { Drone, dronesList } from "../mobs/drone";
import { messageAdmins } from "../announce";
import { keyName, areaCoord } from "../investigate";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { Subsystem, Master } from "../../controllers/master";
import type { Radio } from "../radio";
import { RADIO_CHANNEL_COMMON } from "../communications";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;
const isAdminGhost = (m: Mob) => m instanceof Observer && !!(m as Observer & { adminGhost?: boolean }).adminGhost;

// ---- the robotics control console ----
export class RoboticsConsole extends Computer {
  override type = "/obj/machinery/computer/robotics";
  uiKind = "browse";
  uiSize: [number, number] = [375, 500];
  canControl(user: Mob, r: Cyborg) {
    if (user instanceof AI && (r as Cyborg & { connectedAi?: AI | null }).connectedAi !== user) return false;
    if (user instanceof Cyborg && r !== user) return false;
    return !r.scrambledcodes;
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  uiData(user: Mob) {
    const groups = new Map<string, Cyborg[]>();
    for (const m of world.mobs) {
      if (!(m instanceof Cyborg) || !this.canControl(user, m) || m.z !== this.z) continue;
      const ai = (m as Cyborg & { connectedAi?: AI | null }).connectedAi;
      const key = ai ? `Slaved to ${ai.name}` : "Independent";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }
    let html = "<center><h2>Cyborgs</h2><hr></center>";
    if (!groups.size) html += "<center>No cyborg units detected within access parameters.</center><br><br>";
    for (const key of [...groups.keys()].sort()) {
      html += `<center><h3>${e(key)}</h3></center><div class='statusDisplay'>`;
      html += groups.get(key)!.map((r) => {
        const canMove = !r.lockcharge;
        let s = `<b>Name:</b> ${e(r.name)}<br><b>Status:</b> ${r.stat ? "Not Responding" : canMove ? "Normal" : "Locked Down"}<br>`;
        if (canMove) s += `<b>Cell:</b> ${r.cell ? `${Math.round((r.cell.charge / r.cell.maxcharge) * 100)}%` : "No Cell Detected"}<br>`;
        s += `<b>Module:</b> ${r.module ? `${e(r.module.name)} Module` : "No Module Detected"}<br><b>Unit Controls:</b> `;
        if ((user instanceof Silicon && user !== r && (user as Silicon & { hackSoftware?: boolean }).hackSoftware && !r.emagged) || (isAdminGhost(user) && !r.emagged)) s += `${link("magbot", "(<font color=blue><i>Hack</i></font>)", { id: r.id })} `;
        s += `${link("stopbot", `(<font color=green><i>${canMove ? "Lockdown" : "Release"}</i></font>)`, { id: r.id }, ` data-confirm='Are you certain you wish to ${canMove ? "lock down" : "release"} ${e(r.name)}?'`)} `;
        s += link("killbot", "(<font color=red><i>Destroy</i></font>)", { id: r.id }, ` data-confirm='Are you certain you wish to detonate ${e(r.name)}?'`);
        return s;
      }).join("<br><br>");
      html += "</div>";
    }
    html += "<center><h2>Drones</h2></center>";
    // Hacked drones and drones on other z-levels don't show
    const drones = [...dronesList].filter((D) => !D.hacked && D.getTurf()?.z === this.z);
    if (drones.length) {
      html += "<div class='statusDisplay'>";
      html += drones.map((D) => `<b>Name:</b> ${e(D.name)}<br><b>Status:</b> ${D.stat ? "Not Responding" : "Normal"}<br><b>Unit Controls:</b> ${link("killdrone", "(<font color=red><i>Destroy</i></font>)", { id: D.id })}`).join("<br><br>");
      html += "</div>";
    } else html += "<hr><center>No drone units detected within access parameters.</center>";
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const r = world.atoms.get(Number(params.id));
    if (action === "killdrone") return r instanceof Drone && this.killDrone(user, r);
    if (!(r instanceof Cyborg)) return false;
    if (action === "magbot") {
      const hacker = (user instanceof Silicon && (user as Silicon & { hackSoftware?: boolean }).hackSoftware) || isAdminGhost(user);
      if (!hacker || r.emagged || !this.canControl(user, r)) return false;
      log(LogCategory.Game, `${user.ckey} emagged ${r.ckey} using robotic console!`);
      r.emagged = true;
      return true;
    }
    if (!this.allowed(user)) return user.toChat("<span class='danger'>Access Denied.</span>"), false;
    if (!this.canControl(user, r)) return false;
    const ai = (r as Cyborg & { connectedAi?: AI | null }).connectedAi;
    if (action === "killbot") {
      log(LogCategory.Admin, `${user.ckey} detonated ${r.ckey}/${r.name} at ${r.x},${r.y},${r.z}!`);
      ai?.toChat(`<br><br><span class='alert'>ALERT - Cyborg detonation detected: ${e(r.name)}</span><br>`);
      r.selfDestruct();
      return true;
    }
    if (action === "stopbot") {
      const lock = !r.lockcharge;
      log(LogCategory.Admin, `${user.ckey} ${lock ? "locked down" : "released"} ${r.ckey}/${r.name}!`);
      r.setLockdown(lock);
      r.toChat(lock ? "<span class='alert'>You have been locked down!</span>" : "<span class='notice'>Your lockdown has been lifted!</span>");
      ai?.toChat(lock ? `<span class='alert'>ALERT - Cyborg lockdown detected: ${e(r.name)}</span><br>` : `<span class='notice'>NOTICE - Cyborg lockdown lifted: ${e(r.name)}</span><br>`);
      return true;
    }
    return false;
  }
  /** killdrone: a drone that still answers to the station self-destructs */
  killDrone(user: Mob, D: Drone): boolean {
    if (!this.allowed(user)) return false;
    if (D.hacked) {
      user.toChat(`<span class='danger'>ERROR: ${e(D.name)} is not responding to external commands.</span>`);
      return true;
    }
    const T = D.getTurf();
    messageAdmins(`${keyName(user)} detonated ${keyName(D)} at ${T ? areaCoord(T) : "nowhere"}!`);
    log(LogCategory.Game, `${keyName(user)} detonated ${keyName(D)}!`);
    doSparks(3, true, D);
    D.visibleMessage(`<span class='danger'>the ${e(D.name)} self destructs!</span>`);
    D.gib();
    return true;
  }
}

// ---- the power flow control console ----
export class ApcControlConsole extends Computer {
  override type = "/obj/machinery/computer/apc_control";
  uiKind = "browse";
  uiSize: [number, number] = [600, 400];
  authenticated = false;
  authId = "[NULL]";
  operator: Mob | null = null;
  activeApc: Apc | null = null;
  checkingLogs = false;
  logs: string[] = [];
  filters: { name: string | null; above: number | null; below: number | null; responsive: boolean | null } = { name: null, above: null, below: null, responsive: null };
  checkApc(a: Apc) {
    const area = a.getTurf()?.area;
    return a.z === this.z && !a.malfhack && !a.emagged && !(a.stat & (NOPOWER | BROKEN)) && !area?.isType("/area/ai_monitored");
  }
  logActivity(text: string) {
    if (!this.emagged) this.logs.push(`([new Date().toISOString().slice(11, 19)]) ${e(this.authId)} ${e(text)}`);
    else this.logs.push(`([new Date().toISOString().slice(11, 19)]) <font color='#FF0000'>ERR: Logging functionality partially disabled</font> ${e(text)}`);
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    if (user instanceof AI && !isAdminGhost(user)) return user.toChat(`<span class='warning'>${e(this.name)} does not support AI control.</span>`), true;
    this.operator = user;
    openUI(user, this);
    return true;
  }
  /** process(): the operator walks off, the APC locks again */
  tick() {
    if (!this.operator || (this.operator.adjacent(this) && this.isOperational())) return;
    this.operator = null;
    this.disconnect();
  }
  disconnect() {
    const a = this.activeApc;
    if (!a) return;
    if (!a.locked) {
      a.say("Remote access canceled. Interface locked.");
      a.playSound("sound/machines/boltsdown.ogg", 25, false);
      a.playSound("sound/machines/terminal_alert.ogg", 50, false);
    }
    a.locked = true;
    a.updateIcon();
    a.remoteControl = null;
    this.activeApc = null;
  }
  uiData() {
    if (!this.authenticated) return { html: link("authenticate", "Please swipe a valid ID to log in...") };
    let html = "";
    if (!this.checkingLogs) {
      const f = this.filters;
      html += `Logged in as ${e(this.authId)}.<br><br><i>Filters</i><br>`;
      html += `<b>Name:</b> ${link("name_filter", f.name ? e(f.name) : "None set", {}, " data-prompt='What name are you looking for?'")}<br>`;
      html += `<b>Charge:</b> ${link("above_filter", `&gt;${f.above ?? "NaN"}%`, {}, " data-prompt='Enter a percentage from 1-100 to sort by (greater than).'")} and ${link("below_filter", `&lt;${f.below ?? "NaN"}%`, {}, " data-prompt='Enter a percentage from 1-100 to sort by (lesser than).'")}<br>`;
      html += `<b>Accessible:</b> ${link("access_filter", f.responsive ? "Non-Responsive Only" : "All")}<br><br>`;
      for (const a of [...world.instancesOf(Apc)]) {
        if (!this.checkApc(a)) continue;
        const area = a.getTurf()?.area;
        const pct = a.cell ? a.cell.charge / a.cell.maxcharge : 0;
        if (f.name && !a.name.toLowerCase().includes(f.name.toLowerCase()) && !area?.name.toLowerCase().includes(f.name.toLowerCase())) continue;
        if (f.above !== null && (!a.cell || pct < f.above / 100)) continue;
        if (f.below !== null && a.cell && pct > f.below / 100) continue;
        const unresponsive = !!a.aidisabled || !!a.opened;
        if (f.responsive && !unresponsive) continue;
        html += `${link("access_apc", e(a.name), { id: a.id })}<br><b>Charge:</b> ${a.cell ? `${Math.round(a.cell.charge)} / ${Math.round(a.cell.maxcharge)} (${Math.round(pct * 100)}%)` : "No Powercell Installed"}<br><b>Area:</b> ${e(area?.name ?? "?")}<br>${unresponsive ? "<font color='#FF0000'>APC does not respond to interface query.</font>" : "<font color='#00FF00'>APC responds to interface query.</font>"}<br><br>`;
      }
      html += `${link("check_logs", "Check Logs")}<br>${link("log_out", "Log Out")}<br>`;
      if (this.emagged) html += `<font color='#FF0000'>WARNING: Logging functionality partially disabled from outside source.</font><br>${link("restore_logging", "Restore logging functionality?")}<br>`;
    } else {
      html += this.logs.length ? this.logs.join("<br>") : "<i>No activity has been recorded at this time.</i>";
      html += "<br>";
      if (this.emagged) html += `${link("clear_logs", "<font color='#FF0000'>@#%! CLEAR LOGS</font>")}<br>`;
      html += link("check_apcs", "Return");
    }
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.isOperational()) return false;
    const prompt = (n: unknown) => (n === null || n === undefined || n === "" ? null : Math.max(0, Math.min(100, Number(n) || 0)));
    switch (action) {
      case "authenticate": {
        const id = (user as Human).getIdCard?.() as (Item & { registeredName?: string; assignment?: string }) | null;
        if (id && this.checkAccessList((id as Item & { access?: number[] }).access ?? [])) {
          this.authenticated = true;
          this.authId = `${id.registeredName} (${id.assignment})`;
          this.logActivity("logged in");
          this.playSound("sound/machines/terminal_on.ogg", 50, false);
        }
        return true;
      }
      case "log_out":
        this.logActivity("logged out");
        this.playSound("sound/machines/terminal_off.ogg", 50, false);
        this.authenticated = false;
        this.authId = "[NULL]";
        return true;
      case "restore_logging":
        user.toChat("<span class='robot notice'>Logging functionality restored from backup data.</span>");
        this.emagged = false;
        this.logs.push("<b>-=- Logging restored to full functionality at this point -=-</b>");
        return true;
      case "access_apc": {
        if (!this.authenticated) return false;
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        const a = world.atoms.get(Number(params.id));
        if (!(a instanceof Apc) || a.aidisabled || a.opened || a.destroyed) return user.toChat("<span class='robot danger'>APC does not return interface request. Remote access may be disabled.</span>"), true;
        if (this.activeApc) {
          user.toChat(`<span class='robot danger'>Disconnected from ${e(this.activeApc.name)}.</span>`);
          this.disconnect();
        }
        const area = a.getTurf()?.area.name ?? "somewhere";
        user.toChat(`<span class='robot notice'>Connected to APC in ${e(area)}. Interface request sent.</span>`);
        this.logActivity(`remotely accessed APC in ${area}`);
        a.remoteControl = this;
        log(LogCategory.Admin, `${user.ckey} remotely accessed ${a.name} from ${this.name} at ${this.x},${this.y},${this.z}.`);
        if (a.locked) {
          a.say("Remote access detected. Interface unlocked.");
          a.playSound("sound/machines/boltsup.ogg", 25, false);
          a.playSound("sound/machines/terminal_alert.ogg", 50, false);
        }
        a.locked = false;
        a.updateIcon();
        this.activeApc = a;
        openUI(user, a);
        return true;
      }
      case "name_filter":
        this.filters.name = String(params.value ?? "").trim() || null;
        this.logActivity(`changed name filter to "${this.filters.name ?? ""}"`);
        return true;
      case "above_filter":
        this.filters.above = prompt(params.value);
        this.logActivity(`changed greater than charge filter to "${this.filters.above ?? ""}"`);
        return true;
      case "below_filter":
        this.filters.below = prompt(params.value);
        this.logActivity(`changed lesser than charge filter to "${this.filters.below ?? ""}"`);
        return true;
      case "access_filter":
        this.filters.responsive = this.filters.responsive === null ? true : !this.filters.responsive;
        this.logActivity(this.filters.responsive ? "sorted by non-responsive APCs only" : "sorted by all APCs");
        return true;
      case "check_logs":
        this.checkingLogs = true;
        this.logActivity("checked logs");
        return true;
      case "check_apcs":
        this.checkingLogs = false;
        this.logActivity("checked APCs");
        return true;
      case "clear_logs":
        if (this.emagged) this.logs = [];
        return true;
    }
    return false;
  }
  override emagAct(user: Mob) {
    if (!this.authenticated) {
      user.toChat(`<span class='warning'>You bypass ${e(this.name)}'s access requirements using your emag.</span>`);
      this.authenticated = true;
      this.logActivity("logged in");
    } else if (!this.emagged) {
      user.visibleMessage(`<span class='warning'>You emag ${e(this.name)}, disabling precise logging and allowing you to clear logs.</span>`);
      log(LogCategory.Game, `${user.ckey} emagged ${this.name} at ${this.x},${this.y},${this.z}, disabling operator tracking.`);
      this.emagged = true;
    }
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    return true;
  }
}

// ---- the AI system integrity restorer (game/machinery/computer/aifixer.dm) ----
/** /obj/machinery/computer/aifixer: restores a carded AI that has stopped working */
export class AiFixer extends Computer {
  override type = "/obj/machinery/computer/aifixer";
  override iconKeyboard = "tech_key";
  override iconScreen = "ai-fixer";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  occupier: AI | null = null;
  active = false;
  uiTitle() {
    return "AI System Integrity Restorer";
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  override async screwdriverAct(user: Mob, tool: Item): Promise<boolean> {
    if (!this.occupier) return super.screwdriverAct(user, tool);
    user.toChat(this.stat & (NOPOWER | BROKEN) ? `<span class='warning'>The screws on ${e(this.name)}'s screen won't budge.</span>` : `<span class='warning'>The screws on ${e(this.name)}'s screen won't budge and it emits a warning beep.</span>`);
    return true;
  }
  /** ui_interact() */
  uiData() {
    const ai = this.occupier;
    if (!ai) return { html: "" };
    const L = ai.laws;
    let laws = "";
    if (L.zeroth) laws += `<b>0:</b> ${e(L.zeroth)}<BR>`;
    for (const law of L.hacked) if (law.length > 0) laws += `<b>${ionnum()}:</b> ${e(law)}<BR>`;
    for (const law of L.ion) if (law.length > 0) laws += `<b>${ionnum()}:</b> ${e(law)}<BR>`;
    let number = 1;
    for (const law of L.inherent) if (law.length > 0) laws += `<b>${number++}:</b> ${e(law)}<BR>`;
    for (const law of L.supplied) if (law.length > 0) laws += `<b>${number++}:</b> ${e(law)}<BR>`;
    let html = `<h3>Stored AI: ${e(ai.name)}</h3><b>System integrity:</b> ${(ai.health + 100) / 2}%<br><b>Laws:</b><br>${laws}<br>`;
    html += ai.stat === Stat.Dead ? "<span class='bad'>AI non-functional</span>" : "<span class='good'>AI functional</span>";
    html += this.active ? "<br><br>Reconstruction in process, please wait.<br>" : `<br><br>${link("fix", "Begin Reconstruction")}`;
    return { html };
  }
  /** Topic() */
  uiAct(user: Mob, action: string) {
    if (action !== "fix") return false;
    user.toChat("<span class='notice'>Reconstruction in progress. This will take several minutes.</span>");
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 25, false);
    this.active = true;
    if (this.occupier) ghostOf(this.occupier)?.notifyCloning("Your core files are being restored!", "sound/effects/genetics", this);
    this.updateIcon();
    return true;
  }
  /** Fix(): one point of each damage a tick; returns whether there is more to do */
  fix() {
    const ai = this.occupier!;
    this.usePowerOnce(1000);
    ai.adjustOxyLoss(-1, false);
    ai.adjustFireLoss(-1, false);
    ai.adjustToxLoss(-1, false);
    ai.adjustBruteLoss(-1, false);
    ai.updateHealth();
    if (ai.health >= 0 && ai.stat === Stat.Dead) ai.revive();
    return ai.health < 100;
  }
  /** process() */
  tick() {
    if (!this.isOperational()) return;
    if (this.active && this.occupier) {
      const oldstat = this.occupier.stat;
      this.active = this.fix();
      if (oldstat !== this.occupier.stat) this.updateIcon();
    }
    updateUIs(this);
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.stat & (NOPOWER | BROKEN)) return o;
    if (this.active) o.push({ icon: this.icon, state: "ai-fixer-on" });
    if (this.occupier) {
      if (this.occupier.stat === Stat.Conscious) o.push({ icon: this.icon, state: "ai-fixer-full" });
      else if (this.occupier.stat === Stat.Dead) o.push({ icon: this.icon, state: "ai-fixer-404" });
    } else o.push({ icon: this.icon, state: "ai-fixer-empty" });
    return o;
  }
  /** transfer_ai() */
  transferAi(interaction: number, user: Mob, AI: AI | null, card: Intellicard) {
    if (interaction === 2) {
      // Downloading the AI from the card to the terminal
      if (!AI) return;
      if (this.stat & (NOPOWER | BROKEN)) return user.toChat(`${e(this.name)} is offline and cannot take an AI at this time!`);
      AI.forceMove(this);
      this.occupier = AI;
      AI.controlDisabled = true;
      AI.radioEnabled = false;
      AI.toChat("You have been uploaded to a stationary terminal. Sadly, there is no remote access from here.");
      user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(AI.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) installed and executed successfully. Local copy has been removed.`);
      card.AI = null;
      this.updateIcon();
    } else if (this.occupier && !this.active) {
      // Uploading the AI from the terminal to the card
      const ai = this.occupier;
      ai.toChat("You have been downloaded to a mobile storage device. Still no remote access.");
      user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(ai.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) removed from host terminal and stored within local memory.`);
      ai.forceMove(card);
      card.AI = ai;
      this.occupier = null;
      this.updateIcon();
    } else if (this.active) user.toChat("<span class='boldannounce'>ERROR</span>: Reconstruction in progress.");
    else if (!this.occupier) user.toChat("<span class='boldannounce'>ERROR</span>: Unable to locate artificial intelligence.");
  }
  /** on_deconstruction(): the AI inside is lost */
  onDeconstruction() {
    this.occupier?.qdel();
    this.occupier = null;
  }
}

// ---- exosuit tracking beacons and the exosuit control console ----
const trackers = new WeakMap<Mecha, Set<MechaTracker>>();
/** The tracking beacons installed in a mech */
export function mechTrackers(m: Mecha): MechaTracker[] {
  return [...(trackers.get(m) ?? [])];
}
export class MechaTracker extends Item {
  override type = "/obj/item/mecha_parts/mecha_tracking";
  recharging = false;
  get mecha(): Mecha | null {
    return this.loc instanceof Mecha ? this.loc : null;
  }
  info(): string | null {
    const m = this.mecha;
    if (!m) return null;
    const cell = m.cell as (Item & { charge: number; maxcharge: number }) | null;
    let s = `<b>Name:</b> ${e(m.name)}<br><b>Integrity:</b> ${Math.round((m.objIntegrity / m.maxIntegrity) * 10000) / 100}%<br><b>Cell Charge:</b> ${cell ? `${Math.round((cell.charge / cell.maxcharge) * 100)}%` : "Not Found"}<br><b>Pilot:</b> ${e(m.pilot?.name ?? "None")}<br><b>Location:</b> ${e(m.getTurf()?.area.name ?? "Unknown")}<br><b>Active Equipment:</b> ${e(m.selected?.name ?? "None")}`;
    if (m.isType("/obj/mecha/working/ripley")) s += `<br><b>Used Cargo Space:</b> ${Math.round((m.cargo.length / 15) * 10000) / 100}%`;
    return s;
  }
  shock() {
    const m = this.mecha;
    if (this.recharging || !m) return;
    m.empAct(1);
    this.recharging = true;
    this.addTimer(() => (this.recharging = false), 50);
  }
  override empAct() {
    const m = this.mecha;
    if (m) trackers.get(m)?.delete(this);
    this.qdel();
  }
}
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof MechaTracker) || !(target instanceof Mecha)) return;
  out.handled = true;
  user.unequip(item, true);
  item.forceMove(target);
  if (!trackers.has(target)) trackers.set(target, new Set());
  trackers.get(target)!.add(item);
  user.toChat(`<span class='notice'>You install ${e(item.name)} in ${e(target.name)}.</span>`);
});
export class MechaConsole extends Computer {
  override type = "/obj/machinery/computer/mecha";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    let html = "<h3>Tracking beacons data</h3>";
    for (const a of [...world.instancesOf(MechaTracker)]) {
      const info = a.info();
      if (!info) continue;
      html += `<hr>${info}<br/><br>${link("send_message", "Send Message", { id: a.id }, " data-prompt='Input message'")} | ${a.recharging ? "Recharging EMP Pulse...<br>" : link("shock", "<span style='color:#f00'>EMP Pulse</span>", { id: a.id })}`;
    }
    html += `<hr>${link("refresh", "(Refresh)")}<BR>`;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.allowed(user)) return user.toChat("<span class='danger'>Access Denied.</span>"), false;
    const t = world.atoms.get(Number(params.id));
    if (action === "send_message" && t instanceof MechaTracker) {
      const msg = String(params.value ?? "").trim().slice(0, 300);
      const m = t.mecha;
      if (msg && m?.pilot) m.pilot.toChat(`[${new Date().toISOString().slice(11, 19)}] ${e(msg)}`);
      return true;
    }
    if (action === "shock" && t instanceof MechaTracker) {
      log(LogCategory.Admin, `${user.ckey} EMP pulsed ${t.mecha?.name ?? "an exosuit"} from the exosuit control console`);
      t.shock();
      return true;
    }
    return action === "refresh";
  }
}

// ---- the vault's bank machine ----
export class BankMachine extends Computer {
  override type = "/obj/machinery/computer/bank_machine";
  uiKind = "browse";
  uiSize: [number, number] = [300, 200];
  siphoning = false;
  siphoned = 0;
  radio: Radio | null = null;
  radioChannel = RADIO_CHANNEL_COMMON;
  minimumTimeBetweenWarnings = 400;
  nextWarning = 0;
  private nextTick = 0;
  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.subspaceTransmission = true;
    this.radio.canhearRange = 0;
    this.radio.recalculateChannels();
  }
  override destroy() {
    this.radio?.qdel();
    this.radio = null;
    super.destroy();
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    let value = 0;
    if (item.isType("/obj/item/stack/spacecash")) value = (Number(initial(item.type, "value")) || 0) * Number((item as Item & { amount?: number }).amount ?? 1);
    else if (item instanceof Holochip) value = item.credits;
    if (!value) return super.attackBy(item, user);
    departmentBudgets.CAR += value;
    user.toChat(`<span class='notice'>You deposit ${e(item.name)}. The Cargo Budget is now $${departmentBudgets.CAR}.</span>`);
    user.unequip(item, true);
    item.qdel();
    return true;
  }
  uiData() {
    let html = `${escapeHtml(stationName())} secure vault. Authorized personnel only.<br>Current Balance: $${departmentBudgets.CAR}<br>`;
    html += this.siphoning ? link("halt", "Halt Credit Siphon") : link("siphon", "Siphon Credits");
    return { html: `<center>${html}</center>` };
  }
  uiAct(user: Mob, action: string) {
    if (action === "siphon") {
      this.say("Siphon of station credits has begun!");
      this.siphoning = true;
      log(LogCategory.Game, `${user.ckey} started siphoning the cargo budget at the bank machine`);
      return true;
    }
    if (action === "halt") {
      this.say("Station credit withdrawal halted.");
      this.endSiphon();
      return true;
    }
    return false;
  }
  endSiphon() {
    this.siphoning = false;
    if (this.siphoned > 0) {
      world.spawn("/obj/item/holochip", this.getTurf(), { credits: this.siphoned });
      this.siphoned = 0;
    }
  }
  tick() {
    if (!this.siphoning || Date.now() < this.nextTick) return;
    this.nextTick = Date.now() + 2000;
    if (!this.isOperational()) {
      this.say("Insufficient power. Halting siphon.");
      return this.endSiphon();
    }
    if (departmentBudgets.CAR < 200) {
      this.say("Cargo budget depleted. Halting siphon.");
      return this.endSiphon();
    }
    this.playSound("sound/items/poster_being_created.ogg", 100, true);
    this.siphoned += 200;
    departmentBudgets.CAR -= 200;
    if (this.nextWarning < world.time && prob(15)) {
      this.radio?.talkInto(this, `Unauthorized credit withdrawal underway in ${this.getTurf()?.area.name ?? ""}!!`, this.radioChannel);
      this.nextWarning = world.time + this.minimumTimeBetweenWarnings;
    }
  }
}

// ---- processing ----
class ConsoleSubsystem extends Subsystem {
  override name = "control consoles";
  override wait = 20;
  override priority = 20;
  override fire() {
    for (const cls of [ApcControlConsole, AiFixer, BankMachine]) for (const a of [...world.instancesOf<ApcControlConsole | AiFixer | BankMachine>(cls)]) a.tick();
  }
}
Master.add(new ConsoleSubsystem());

void doSparks;
void Living;
registerType("/obj/machinery/computer/robotics", RoboticsConsole);
registerType("/obj/machinery/computer/apc_control", ApcControlConsole);
registerType("/obj/machinery/computer/aifixer", AiFixer);
registerType("/obj/item/mecha_parts/mecha_tracking", MechaTracker);
registerType("/obj/machinery/computer/mecha", MechaConsole);
registerType("/obj/machinery/computer/bank_machine", BankMachine);

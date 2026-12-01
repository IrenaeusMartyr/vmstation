// The emergency shuttle console, from shuttle/emergency.dm: once the shuttle has docked, three heads of staff
// can swipe in to launch it early (ten seconds), or repeal their authorisation; an emag launches it in ten seconds
// with a screen of gibberish names and seatbelts that won't save anyone.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Computer } from "../machinery/computer";
import { SSshuttle } from "./emergency";
import { minorAnnounce, messageAdmins } from "../announce";
import { ACCESS } from "../access";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

/** ENGINES_START_TIME: ten seconds to launch */
const ENGINES_START_TIME = 100;
const gibberish = (s: string) => s.replace(/[A-Za-z]/g, () => pick("#$%&*!@?~".split("")));

interface Auth {
  name: string;
  job: string;
}

export class EmergencyShuttleConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/emergency_shuttle";
  authNeed = 3;
  authorized: Auth[] = [];
  consoleEmagged = false;
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  get docked() {
    return SSshuttle.mode === "docked";
  }
  /** ENGINES_STARTED: inside the last ten seconds, past the point of no return */
  get enginesStarted() {
    return SSshuttle.mode !== "docked" || SSshuttle.timerEnd - world.time <= ENGINES_START_TIME;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/card/id")) {
      this.say("Please equip your ID card into your ID slot to authenticate.");
      return true;
    }
    return super.attackBy(item, user);
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const link = (label: string, act: string, on: boolean) => (on ? `<a href='#' data-act='${act}'>${label}</a>` : `<span class='linkOff'>${label}</span>`);
    const left = Math.max(0, Math.round((SSshuttle.timerEnd - world.time) / 10));
    let html = `<div class='statusDisplay'><b>Time left:</b> ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}<br>`;
    if (this.enginesStarted && this.docked) html += "<b class='bad'>ENGINES STARTED</b><br>";
    html += `<b>Authorizations remaining:</b> ${Math.max(this.authNeed - this.authorized.length, 0)}</div>`;
    html += "<div class='statusDisplay'><b>Authorizations:</b><br>";
    for (const a of this.authorized) html += `${e(this.consoleEmagged ? gibberish(a.name) : a.name)} (${e(this.consoleEmagged ? gibberish(a.job) : a.job)})<br>`;
    if (!this.authorized.length) html += "None<br>";
    const enabled = this.docked && !this.enginesStarted;
    html += `</div>${link("AUTHORIZE", "authorize", enabled)} ${link("REPEAL", "repeal", enabled)} ${link("ABORT", "abort", enabled)}`;
    if (this.consoleEmagged) html += "<p class='bad'>SYSTEM ERROR</p>";
    return { html };
  }
  uiAct(user: Mob, action: string) {
    if (this.enginesStarted || !this.docked) return false;
    const id = (user as Mob & { getIdCard?(): (Item & { access: number[]; registeredName: string | null; assignment: string | null }) | null }).getIdCard?.();
    if (!id) return user.toChat("<span class='warning'>You don't have an ID.</span>"), false;
    if (!id.access.includes(ACCESS.heads)) return user.toChat("<span class='warning'>The access level of your card is not high enough.</span>"), false;
    const before = this.authorized.length;
    const name = id.registeredName ?? "Unknown";
    if (action === "authorize") {
      // no using IDs with the same name
      if (this.authorized.some((a) => a.name === name)) return false;
      this.authorized.push({ name, job: id.assignment ?? "Unknown" });
      messageAdmins(`${user.ckey} has authorized early shuttle launch`);
      log(LogCategory.Game, `${user.ckey} has authorized early shuttle launch at ${this.x},${this.y},${this.z}`);
    } else if (action === "repeal") this.authorized = this.authorized.filter((a) => a.name !== name);
    else if (action === "abort") {
      // for when the heads are fighting over whether to launch early
      if (this.authorized.length) this.authorized = [];
    } else return false;
    if (before !== this.authorized.length && !this.enginesStarted) {
      const remaining = Math.max(0, this.authNeed - this.authorized.length);
      if (this.authorized.length > before && remaining) minorAnnounce(`${remaining} authorizations needed until shuttle is launched early`);
      if (this.authorized.length < before) minorAnnounce(`Early launch authorization revoked, ${remaining} authorizations needed`);
    }
    this.checkLaunch();
    return true;
  }
  /** process(): enough authorisations (or an emag) and the engines start */
  checkLaunch() {
    if (this.enginesStarted || !this.docked) return false;
    if (this.authorized.length >= this.authNeed || this.consoleEmagged) {
      SSshuttle.timerEnd = world.time + ENGINES_START_TIME;
      minorAnnounce(`The emergency shuttle will launch in ${ENGINES_START_TIME / 10} seconds`, this.consoleEmagged ? "SYSTEM ERROR:" : "Attention:");
      return true;
    }
    return false;
  }
  override process(seconds: number) {
    const r = super.process(seconds);
    if (SSshuttle.mode === "idle" || SSshuttle.mode === "recalled") {
      this.authorized = [];
      this.consoleEmagged = false;
    }
    return r;
  }
  override emagAct(user: Mob | null) {
    if (!this.docked) return false;
    if (this.consoleEmagged || this.enginesStarted) {
      user?.toChat("<span class='warning'>The shuttle is already about to launch!</span>");
      return false;
    }
    const time = Math.round((SSshuttle.timerEnd - world.time) / 10);
    messageAdmins(`${user?.ckey ?? "?"} has emagged the emergency shuttle ${time} seconds before launch.`);
    log(LogCategory.Game, `${user?.ckey ?? "?"} has emagged the emergency shuttle at ${this.x},${this.y},${this.z} ${time} seconds before launch.`);
    this.consoleEmagged = true;
    // the shuttle system doesn't know who these people are, but they must be important, surely
    for (let i = 0; i < 10; i++) this.authorized.push({ name: gibberish("Unknown Person"), job: gibberish("Head of Staff") });
    (SSshuttle as typeof SSshuttle & { violentLaunch?: boolean }).violentLaunch = true;
    this.checkLaunch();
    return true;
  }
}
registerType("/obj/machinery/computer/emergency_shuttle", EmergencyShuttleConsole);

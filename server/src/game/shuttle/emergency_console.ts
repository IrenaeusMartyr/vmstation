// The emergency shuttle console (shuttle/emergency.dm): once the shuttle has docked, three heads of staff can swipe
// in to launch it early (ten seconds), or repeal their authorisation, or abort them all; an emag fills it with ten
// made-up heads of staff, shows their names as gibberish, and makes for a launch no seatbelt will save anyone from.
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Computer } from "../machinery/computer";
import { EMAGGED } from "../../engine/obj";
import { SSshuttle, ShuttleMode, ENGINES_START_TIME } from "./emergency";
import { minorAnnounce, messageAdmins } from "../announce";
import { ACCESS } from "../access";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { gibberish } from "../machinery/telecomms";
import { randomName } from "../mobs/human";
import { JOBS } from "../jobs";

/** An ID card that authorised the launch */
interface AuthId {
  registeredName: string | null;
  assignment: string | null;
}

export class EmergencyShuttleConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/emergency_shuttle";
  authNeed = 3;
  authorized: AuthId[] = [];
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];

  /** ENGINES_STARTED: past the point of no return */
  get enginesStarted() {
    return SSshuttle.mode === ShuttleMode.Igniting;
  }

  /** IS_DOCKED */
  get docked() {
    return SSshuttle.mode === ShuttleMode.Docked || this.enginesStarted;
  }

  get consoleEmagged() {
    return !!(this.objFlags & EMAGGED);
  }

  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/card/id")) this.say("Please equip your ID card into your ID slot to authenticate.");
    return super.attackBy(item, user);
  }

  uiTitle() {
    return this.name;
  }

  uiData() {
    const link = (label: string, act: string, on: boolean) => (on ? `<a href='#' data-act='${act}'>${label}</a>` : `<span class='linkOff'>${label}</span>`);
    let html = `<div class='statusDisplay'><b>Time left:</b> ${SSshuttle.getTimerStr()}<br>`;
    if (this.enginesStarted) html += "<b class='bad'>ENGINES STARTED</b><br>";
    html += `<b>Authorizations remaining:</b> ${Math.max(this.authNeed - this.authorized.length, 0)}</div>`;
    html += "<div class='statusDisplay'><b>Authorizations:</b><br>";
    for (const ID of this.authorized) {
      let name = ID.registeredName ?? "";
      let job = ID.assignment ?? "";
      if (this.consoleEmagged) {
        name = gibberish(name, 0);
        job = gibberish(job, 0);
      }
      html += `${e(name)} (${e(job)})<br>`;
    }
    if (!this.authorized.length) html += "None<br>";
    const enabled = this.docked && !this.enginesStarted;
    html += `</div>${link("AUTHORIZE", "authorize", enabled)} ${link("REPEAL", "repeal", enabled)} ${link("ABORT", "abort", enabled)}`;
    if (this.consoleEmagged) html += "<p class='bad'>SYSTEM ERROR</p>";
    return { html };
  }

  uiAct(user: Mob, action: string) {
    if (this.enginesStarted || !this.docked) return false;
    const ID = (user as Mob & { getIdCard?(): (AuthId & { access: number[] }) | null }).getIdCard?.();
    if (!ID) return user.toChat("<span class='warning'>You don't have an ID.</span>"), false;
    if (!ID.access.includes(ACCESS.heads)) return user.toChat("<span class='warning'>The access level of your card is not high enough.</span>"), false;
    const oldLen = this.authorized.length;
    let acted = false;
    switch (action) {
      case "authorize":
        acted = this.authorize(user, ID);
        break;
      case "repeal":
        this.authorized = this.authorized.filter((a) => a !== ID);
        break;
      case "abort":
        // For when the heads are fighting over whether to launch early
        if (this.authorized.length) {
          this.authorized = [];
          acted = true;
        }
        break;
    }
    if (oldLen !== this.authorized.length && !this.enginesStarted) {
      const alert = this.authorized.length > oldLen;
      const repeal = this.authorized.length < oldLen;
      const remaining = Math.max(0, this.authNeed - this.authorized.length);
      if (this.authorized.length && remaining) minorAnnounce(`${remaining} authorizations needed until shuttle is launched early`, undefined, alert);
      if (repeal) minorAnnounce(`Early launch authorization revoked, ${remaining} authorizations needed`);
    }
    return acted || oldLen !== this.authorized.length;
  }

  /** authorize(): one card per name */
  private authorize(user: Mob, ID: AuthId): boolean {
    if (this.authorized.includes(ID)) return false;
    if (this.authorized.some((other) => other.registeredName === ID.registeredName)) return false;
    this.authorized.push(ID);
    messageAdmins(`${user.ckey}/${user.realName} has authorized early shuttle launch`);
    log(LogCategory.Game, `${user.ckey}/${user.realName} has authorized early shuttle launch in (${this.x},${this.y},${this.z})`);
    this.process();
    return true;
  }

  /** process(): the launch check, enough authorisations (or an emag) and the engines start */
  override process(): undefined {
    if (!SSshuttle.emergency) return;
    if (SSshuttle.mode === ShuttleMode.Stranded) {
      this.authorized = [];
      this.objFlags &= ~EMAGGED;
    }
    if (this.enginesStarted || !this.docked) return;
    if (this.authorized.length >= this.authNeed || this.consoleEmagged) {
      SSshuttle.setTimer(ENGINES_START_TIME);
      minorAnnounce(`The emergency shuttle will launch in ${SSshuttle.timeLeft()} seconds`, this.consoleEmagged ? "SYSTEM ERROR:" : undefined, true);
    }
  }

  override emagAct(user: Mob | null) {
    // How did you even get on the shuttle before it got to the station?
    if (!this.docked) return false;
    if (this.consoleEmagged || this.enginesStarted) {
      user?.toChat("<span class='warning'>The shuttle is already about to launch!</span>");
      return false;
    }
    const time = SSshuttle.timeLeft();
    messageAdmins(`${user?.ckey}/${user?.realName} has emagged the emergency shuttle ${time} seconds before launch.`);
    log(LogCategory.Game, `${user?.ckey}/${user?.realName} has emagged the emergency shuttle in (${this.x},${this.y},${this.z}) ${time} seconds before launch.`);
    this.objFlags |= EMAGGED;
    // YOUR PUNY SEATBELTS can SAVE YOU NOW, MORTAL
    SSshuttle.emergency!.movementForce = { KNOCKDOWN: 60, THROW: 20 };
    // The shuttle system doesn't know who these people are, but they must be important, surely
    const jobs = [...JOBS.values()];
    for (let i = 0; i < 10; i++) this.authorized.push({ registeredName: randomName(pick(["male", "female"])), assignment: pick(jobs).title });
    this.process();
    return true;
  }
}
registerType("/obj/machinery/computer/emergency_shuttle", EmergencyShuttleConsole);

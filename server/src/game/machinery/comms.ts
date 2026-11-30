// the communications console. call the shuttle, make announcements, set the alert level, yell at centcom
import { Computer } from "./computer";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { EMAGGED } from "../../engine/obj";
import type { UIHost } from "../ui";
import { SSshuttle } from "../shuttle/emergency";
import { priorityAnnounce, security, setSecurityLevel, SEC_LEVELS, type SecLevel } from "../announce";
import { log, LogCategory } from "../../log";
import { ACCESS } from "../access";
import { ChatType } from "@vmstation/shared";

const COOLDOWN_ANNOUNCE = 60_000;
const COOLDOWN_CENTCOM = 600_000;

export class CommsConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/communications";
  uiKind = "comms";
  uiSize: [number, number] = [440, 460];
  /** the original made you swipe your id to log in */
  authenticated: "none" | "head" | "captain" = "none";
  lastAnnounce = 0;
  lastCentcom = 0;

  private authOf(user: Mob): "none" | "head" | "captain" {
    if (user.hasUnlimitedAccess()) return "captain";
    const access = user.getAccess();
    if (access.includes(ACCESS.captain)) return "captain";
    if (access.includes(ACCESS.heads)) return "head";
    return "none";
  }

  uiData(user: Mob) {
    return {
      auth: this.authenticated,
      emagged: this.emagged,
      shuttle: { mode: SSshuttle.mode, timeLeft: SSshuttle.timeLeft(), canRecall: SSshuttle.canRecall },
      security: security.level,
      levels: SEC_LEVELS.filter((l) => l !== "delta"),
      announceReady: Date.now() - this.lastAnnounce > COOLDOWN_ANNOUNCE,
      centcomReady: Date.now() - this.lastCentcom > COOLDOWN_CENTCOM,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "login") {
      this.authenticated = this.authOf(user);
      if (this.authenticated === "none") user.toChat("<span class='warning'>Unauthorized access. Swipe a head of staff ID.</span>");
      return true;
    }
    if (action === "logout") {
      this.authenticated = "none";
      return true;
    }
    if (this.authenticated === "none") return false;
    switch (action) {
      case "call": {
        const reason = String(params.reason ?? "").trim().slice(0, 500);
        if (reason.length < 10) {
          user.toChat("<span class='warning'>You must provide a reason (at least 10 characters).</span>");
          return false;
        }
        SSshuttle.call(reason, `${user.ckey}/${user.name}`);
        this.notifyAdmins(user, `called the shuttle: ${reason}`);
        return true;
      }
      case "recall":
        if (SSshuttle.recall(`${user.ckey}/${user.name}`)) this.notifyAdmins(user, "recalled the shuttle");
        return true;
      case "announce": {
        if (this.authenticated !== "captain") return false;
        if (Date.now() - this.lastAnnounce < COOLDOWN_ANNOUNCE) return false;
        const text = String(params.text ?? "").trim().slice(0, 2000);
        if (!text) return false;
        this.lastAnnounce = Date.now();
        priorityAnnounce(text, "Captain Announces", "sound/misc/announce", (user as any).realName ?? user.name);
        log(LogCategory.Game, `${user.ckey} made a captain announcement: ${text}`);
        return true;
      }
      case "security": {
        const level = String(params.level) as SecLevel;
        if (!SEC_LEVELS.includes(level) || level === "delta") return false;
        // red needs the captain (the original wanted two keycard swipes, close enough)
        if (level === "red" && this.authenticated !== "captain") {
          user.toChat("<span class='warning'>Red alert requires captain-level authorization.</span>");
          return false;
        }
        setSecurityLevel(level);
        log(LogCategory.Game, `${user.ckey} set the security level to ${level}`);
        return true;
      }
      case "centcom": {
        if (Date.now() - this.lastCentcom < COOLDOWN_CENTCOM) return false;
        const text = String(params.text ?? "").trim().slice(0, 1000);
        if (!text) return false;
        this.lastCentcom = Date.now();
        const to = this.emagged ? "SYNDICATE" : "CENTCOM";
        user.toChat("<span class='notice'>Message transmitted.</span>");
        log(LogCategory.Admin, `${to} message from ${user.ckey}/${user.name}: ${text}`);
        for (const a of world.players) if (a.isAdmin()) {
          a.toChat(`<span class='adminnotice'><b>${to} MESSAGE: <a href='#' data-action='admin:reply' data-ckey='${escapeHtml(user.ckey ?? "")}'>${escapeHtml(user.name)}</a>:</b> ${escapeHtml(text)}</span>`, ChatType.Admin);
          a.notify(`${to} message`, text.slice(0, 80));
        }
        return true;
      }
    }
    return false;
  }

  private notifyAdmins(user: Mob, what: string) {
    for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")}/${escapeHtml(user.name)} ${escapeHtml(what)}</span>`, ChatType.Admin);
  }

  override attackBy(item: Item, user: Mob) {
    if ((item as any).getId?.()) {
      this.authenticated = this.authOf(user);
      user.toChat(this.authenticated === "none" ? "<span class='warning'>Unauthorized access.</span>" : "<span class='notice'>You log in.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.objFlags |= EMAGGED;
    this.authenticated = "captain";
    user?.toChat("<span class='danger'>You scramble the communication routing circuits!</span>");
    this.playSound("sound/machines/terminal_alert.ogg", 50, false);
    return true;
  }
}

registerType("/obj/machinery/computer/communications", CommsConsole);

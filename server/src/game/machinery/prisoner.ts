// machinery/computer/prisoner/_prisoner.dm and management.dm: the prisoner management console. Logged in with brig
// access it lists the chemical implants on this level (dose them 1, 5 or 10 units at a time) and the tracking implants
// (where their holder is, if on the station, and a message into their head), and manages a prisoner ID's points and
// goal. Its own attackby hands id_insert() no card, so no ID ever goes in
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import { ChemImplant, TrackingImplant, trackedChemImplants, trackedImplants } from "../items/implants";
import { isStationLevel } from "../levels";
import { MAX_MESSAGE_LEN } from "../speech";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { sanitize } from "../util";

/** /obj/item/card/id/prisoner, as the console sees it */
type PrisonerId = Item & { points: number; goal: number; registeredName?: string | null };

/** /obj/machinery/computer/prisoner */
export class PrisonerComputer extends Computer {
  override type = "/obj/machinery/computer/prisoner";
  containedId: PrisonerId | null = null;

  override destroy() {
    if (this.containedId) this.containedId.forceMove(this.getTurf());
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.containedId) out.push("<span class='notice'><b>Alt-click</b> to eject the ID card.</span>");
    return out;
  }
  override altClick(user: Mob) {
    this.idEject(user);
    return super.altClick(user);
  }
  /** id_insert() */
  idInsert(user: Mob, P?: Item | null) {
    if (!P?.isType("/obj/item/card/id/prisoner")) return;
    if (this.containedId) {
      user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
      return;
    }
    if (!user.transferItemTo(P, this)) return;
    this.containedId = P as PrisonerId;
    user.visibleMessage(`<span class='notice'>${e(user.name)} inserts an ID card into the console.</span>`, "<span class='notice'>You insert the ID card into the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    updateUIs(this as never);
  }
  /** id_eject() */
  idEject(user: Mob) {
    if (!this.containedId) {
      user.toChat("<span class='warning'>There's no ID card in the console!</span>");
      return;
    }
    this.containedId.forceMove(this.getTurf());
    if (!user.isType("/mob/living/silicon") && user.adjacent(this)) user.putInHands(this.containedId);
    this.containedId = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)} gets an ID card from the console.</span>`, "<span class='notice'>You get the ID card from the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    updateUIs(this as never);
  }
  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/card/id/prisoner")) {
      this.idInsert(user, I);
      return true;
    }
    return super.attackBy(I, user);
  }
}

/** The management screen: 0 is locked, 1 logged in */
const enum ManagementScreen {
  Locked = 0,
  Unlocked = 1,
}

/** /obj/machinery/computer/prisoner/management */
export class PrisonerManagement extends PrisonerComputer implements UIHost {
  override type = "/obj/machinery/computer/prisoner/management";
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];
  screen = ManagementScreen.Locked;

  uiTitle() {
    return "Prisoner Management Console";
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  uiInteracted(user: Mob) {
    if (user instanceof Living) this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
  }
  /** ui_interact() */
  uiData(user: Mob) {
    const L = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    let dat = "";
    if (this.screen === ManagementScreen.Locked) dat += `<HR>${L("lock", "{Log In}")}`;
    else if (this.screen === ManagementScreen.Unlocked) {
      dat += "<H3>Prisoner ID Management</H3>";
      if (this.containedId) {
        dat += `${L("id", e(this.containedId.name), { id: "eject" })}<br>`;
        dat += `Collected Points: ${this.containedId.points}. ${L("id", "Reset.", { id: "reset" })}<br>`;
        dat += `Card goal: ${this.containedId.goal}.  ${L("id", "Set ", { id: "setgoal" })}<br>`;
        dat += "Space Law recommends quotas of 100 points per minute they would normally serve in the brig.<BR>";
      } else dat += `${L("id", "Insert Prisoner ID.", { id: "insert" })}<br>`;
      dat += "<H3>Prisoner Implant Management</H3>";
      dat += "<HR>Chemical Implants<BR>";
      for (const C of trackedChemImplants) {
        const Tr = C.getTurf();
        // Out of range
        if (Tr && Tr.z !== this.z) continue;
        if (!C.impIn) continue;
        dat += `ID: ${e(C.impIn.name)} | Remaining Units: ${C.reagents.total} <BR>`;
        dat += "| Inject: ";
        dat += L("inject", "(<font class='bad'>(1)</font>)", { implant: C.id, amount: 1 });
        dat += L("inject", "(<font class='bad'>(5)</font>)", { implant: C.id, amount: 5 });
        dat += `${L("inject", "(<font class='bad'>(10)</font>)", { implant: C.id, amount: 10 })}<BR>`;
        dat += "********************************<BR>";
      }
      dat += "<HR>Tracking Implants<BR>";
      for (const T of trackedImplants) {
        if (!(T.impIn instanceof Living)) continue;
        const Tr = T.getTurf();
        // Out of range
        if (Tr && Tr.z !== this.z) continue;
        let locDisplay = "Unknown";
        const M = T.impIn;
        if (Tr && isStationLevel(Tr.z) && !M.loc?.isType("/turf/open/space")) locDisplay = M.getTurf()?.area?.name ?? locDisplay;
        dat += `ID: ${e(T.impIn.name)} | Location: ${e(locDisplay)}<BR>`;
        dat += `${L("warn", "(<font class='bad'><i>Message Holder</i></font>)", { implant: T.id })} |<BR>`;
        dat += "********************************<BR>";
      }
      dat += `<HR>${L("lock", "{Log Out}")}`;
    }
    return { html: dat };
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/card/id")) {
      // the card is never handed on, so nothing goes in
      if (this.screen) this.idInsert(user);
      else user.toChat("<span class='danger'>Unauthorized access.</span>");
      return true;
    }
    return super.attackBy(I, user);
  }

  /** Topic() */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!(user.contents.includes(this) || (user.adjacent(this) && this.loc?.isTurf()) || user.isType("/mob/living/silicon"))) return true;
    user.setMachine(this);
    switch (action) {
      case "id":
        if (params.id === "insert" && !this.containedId) this.idInsert(user);
        else if (this.containedId) {
          switch (params.id) {
            case "eject":
              this.idEject(user);
              break;
            case "reset":
              this.containedId.points = 0;
              break;
            case "setgoal": {
              const num = Math.round((await prompts.num(user, "Input an Integer", "Choose prisoner's goal:")) ?? 0);
              if (num >= 0 && this.containedId) {
                // Cap the quota to the equivilent of 10 minutes.
                this.containedId.goal = Math.min(num, 1000);
              }
              break;
            }
          }
        }
        break;
      case "inject": {
        const I = world.get(Number(params.implant));
        const amount = Number(params.amount);
        if (I instanceof ChemImplant && trackedChemImplants.has(I) && (amount === 1 || amount === 5 || amount === 10)) I.activate(amount);
        break;
      }
      case "lock":
        if (this.allowed(user)) {
          this.screen = this.screen ? ManagementScreen.Locked : ManagementScreen.Unlocked;
          this.playSound("sound/machines/terminal_on.ogg", 50, false);
        } else user.toChat("<span class='danger'>Unauthorized access.</span>");
        break;
      case "warn": {
        const warning = sanitize((await prompts.text(user, "Enter your message here!", "Message:", MAX_MESSAGE_LEN)) ?? "").slice(0, MAX_MESSAGE_LEN - 1);
        if (!warning) return true;
        const I = world.get(Number(params.implant));
        if (I instanceof TrackingImplant && trackedImplants.has(I) && I.impIn) {
          const R = I.impIn;
          R.toChat(`<span class='italics'>You hear a voice in your head saying: '${warning}'</span>`);
          // log_directed_talk()
          log(LogCategory.Say, `${keyName(user)} implant message to ${keyName(R)}: "${warning}"`);
        }
        break;
      }
    }
    world.events.emit("touched", this, user, null);
    return true;
  }

  /** process(): computer/process() is false only without power or broken, and only then is the page redrawn */
  override process(_seconds: number) {
    if (this.stat & (NOPOWER | BROKEN)) updateUIs(this);
    return undefined;
  }
}

registerType("/obj/machinery/computer/prisoner", PrisonerComputer);
registerType("/obj/machinery/computer/prisoner/management", PrisonerManagement);

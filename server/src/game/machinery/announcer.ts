// The Automated Announcement System (machinery/announcement_system.dm): tells the station who has arrived, the
// departments who their new head is, and everyone when the arrivals shuttle is damaged
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { link } from "../computers/programs";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import type { Living } from "../mobs/living";
import { MAX_MESSAGE_LEN } from "../speech";
import { openUI, type UIHost } from "../ui";
import { BROKEN, Machinery, NOPOWER } from "./machinery";
import type { Radio } from "../radio";
import type { Human } from "../mobs/human";
import { pick } from "../util";

type Announcement = "ARRIVAL" | "NEWHEAD" | "ARRIVALS_BROKEN";

/** GLOB.announcement_systems */
const systems = () => [...world.instancesOf(AnnouncementSystem)].filter((a) => !a.destroyed);

const isSilicon = (user: Mob) => user.isType("/mob/living/silicon");
const canUse = (user: Mob, A: AnnouncementSystem) => !!(user as Partial<Living>).canUseTopic?.(A, !isSilicon(user));

export class AnnouncementSystem extends Machinery implements UIHost {
  override type = "/obj/machinery/announcement_system";
  uiKind = "browse";
  uiSize: [number, number] = [370, 220];
  arrival = "%PERSON has signed up as %RANK";
  arrivalToggle = true;
  newhead = "%PERSON, %RANK, is the department head.";
  newheadToggle = true;
  radio: Radio | null = null;

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio/headset/silicon/ai", this);
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = `AAS_${this.isOperational() ? "On" : "Off"}${this.panelOpen ? "_Open" : ""}`;
  }

  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.arrivalToggle) out.push({ icon: this.icon, state: "Light_Green" });
    if (this.newheadToggle) out.push({ icon: this.icon, state: "Light_Pink" });
    if (this.stat & BROKEN) out.push({ icon: this.icon, state: "Error_Red" });
    return out;
  }

  override destroy() {
    this.radio?.qdel();
    this.radio = null;
    super.destroy();
  }

  /** A multitool through the open hatch puts broken firmware right */
  override attackBy(P: Item, user: Mob) {
    if (P.toolBehaviour === "multitool" && this.panelOpen && this.stat & BROKEN) {
      user.toChat(`<span class='notice'>You reset ${escapeHtml(this.name)}'s firmware.</span>`);
      this.stat &= ~BROKEN;
      this.updateIcon();
      return true;
    }
    return super.attackBy(P, user);
  }

  private compileText(str: string, user: string, rank: string) {
    return str.replaceAll("%PERSON", user).replaceAll("%RANK", rank);
  }

  announce(messageType: Announcement, user = "", rank = "", channels: string[] = []) {
    if (!this.isOperational() || !this.radio) return;
    let message = "";
    if (messageType === "ARRIVAL" && this.arrivalToggle) message = this.compileText(this.arrival, user, rank);
    else if (messageType === "NEWHEAD" && this.newheadToggle) message = this.compileText(this.newhead, user, rank);
    else if (messageType === "ARRIVALS_BROKEN") message = "The arrivals shuttle has been damaged. Docking for repairs...";
    if (!channels.length) this.radio.talkInto(this, message, null);
    else for (const channel of channels) this.radio.talkInto(this, message, channel);
  }

  // ---- configuration ----
  uiTitle() {
    return "Automated Announcement Configuration";
  }
  uiCanUse(user: Mob) {
    return canUse(user, this);
  }
  uiData() {
    const onOff = (on: boolean) => `(${on ? "On" : "Off"})`;
    return {
      html: `Arrival Announcement:  ${link("arrivalToggle", onOff(this.arrivalToggle))}<br>\n${link("arrival", escapeHtml(this.arrival))}<br><br>\n` +
        `Departmental Head Announcement:  ${link("newheadToggle", onOff(this.newheadToggle))}<br>\n${link("newhead", escapeHtml(this.newhead))}<br><br>\n`,
    };
  }

  private buzz() {
    this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)} buzzes.</span>`, undefined, "<span class='italics'>You hear a faint buzz.</span>");
    this.playSound("sound/machines/buzz-two.ogg", 50, true);
  }

  async uiAct(user: Mob, action: string) {
    if (!canUse(user, this)) return false;
    if (this.stat & BROKEN) {
      this.buzz();
      return false;
    }
    if (action === "arrival") {
      const text = await prompts.text(user, "Arrivals Announcement Config", "Enter in the arrivals announcement configuration.", MAX_MESSAGE_LEN, this.arrival);
      if (!canUse(user, this)) return false;
      if (text?.trim()) this.arrival = text.trim();
    } else if (action === "newhead") {
      const text = await prompts.text(user, "Head Departmental Announcement Config", "Enter in the departmental head announcement configuration.", MAX_MESSAGE_LEN, this.newhead);
      if (!canUse(user, this)) return false;
      if (text?.trim()) this.newhead = text.trim();
    } else if (action === "newheadToggle") this.newheadToggle = !this.newheadToggle;
    else if (action === "arrivalToggle") this.arrivalToggle = !this.arrivalToggle;
    else return false;
    this.updateIcon();
    addFingerprint(this, user);
    return true;
  }

  override attackAI(user: Mob) {
    if (!canUse(user, this)) return false;
    if (this.stat & BROKEN) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s firmware appears to be malfunctioning!</span>`);
      return false;
    }
    return openUI(user, this);
  }

  /** act_up(): does funny breakage stuff */
  private actUp() {
    this.stat |= BROKEN;
    this.updateIcon();
    this.arrival = pick(["#!@%ERR-34%2 CANNOT LOCAT@# JO# F*LE!", "CRITICAL ERROR 99.", "ERR)#: DA#AB@#E NOT F(*ND!"]);
    this.newhead = pick(["OV#RL()D: [UNKNOWN??] DET*#CT)D!", "ER)#R - B*@ TEXT F*O(ND!", "AAS.exe is not responding. NanoOS is searching for a solution to the problem."]);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (!(this.stat & (NOPOWER | BROKEN))) this.actUp();
  }

  override emagAct(_user: Mob | null): boolean {
    if (this.objFlags & EMAGGED) return false;
    this.objFlags |= EMAGGED;
    this.actUp();
    return true;
  }
}

/** AnnounceArrival(): a random announcement system tells the station who just arrived */
world.events.on("announceArrival", (h: Human, rank: string) => {
  const mind = h.mind;
  if (h.destroyed || !mind || mind.assignedRole === "Cyborg" || mind.assignedRole === mind.specialRole) return;
  const all = systems();
  if (all.length) pick(all).announce("ARRIVAL", h.realName, rank);
});
/** announce_head(): the new department head, told on their department channels */
world.events.on("announceNewHead", (h: Human, channels: string[]) => {
  const all = systems();
  if (all.length) pick(all).announce("NEWHEAD", h.realName, h.job ?? "", channels);
});

world.events.on("arrivalsBroken", () => {
  const all = systems();
  if (all.length) pick(all).announce("ARRIVALS_BROKEN");
});

registerType("/obj/machinery/announcement_system", AnnouncementSystem);

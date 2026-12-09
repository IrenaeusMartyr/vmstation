// The Automated Announcement System. Tells the whole station "X has signed up as Y" when you latejoin, and pings
// your department when a new head shows up. Ported from machinery/announcement_system.dm. Smash it to silence it
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import type { Radio } from "../radio";
import type { Human } from "../mobs/human";
import { pick } from "../util";

export class AnnouncementSystem extends Machinery {
  override type = "/obj/machinery/announcement_system";
  arrival = "%PERSON has signed up as %RANK";
  arrivalToggle = true;
  newhead = "%PERSON, %RANK, is the department head.";
  newheadToggle = true;
  radio: Radio | null = null;
  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio/headset/silicon/ai", this);
  }
  compile(text: string, person: string, rank: string) {
    return text.replace(/%PERSON/g, person).replace(/%RANK/g, rank);
  }
  announce(kind: "ARRIVAL" | "NEWHEAD", person: string, rank: string, channels: string[] = []) {
    if (!this.isOperational() || !this.radio) return;
    let message = "";
    if (kind === "ARRIVAL" && this.arrivalToggle) message = this.compile(this.arrival, person, rank);
    else if (kind === "NEWHEAD" && this.newheadToggle) message = this.compile(this.newhead, person, rank);
    if (channels.length === 0) this.radio.talkInto(this, message, null);
    else for (const channel of channels) this.radio.talkInto(this, message, channel);
  }
}

/** AnnounceArrival(): a random announcement system tells the station who just arrived */
world.events.on("announceArrival", (h: Human, rank: string) => {
  const mind = h.mind;
  if (h.destroyed || !mind || mind.assignedRole === "Cyborg" || mind.assignedRole === mind.specialRole) return;
  const systems = [...world.instancesOf(AnnouncementSystem)].filter((a) => !a.destroyed);
  if (systems.length) pick(systems).announce("ARRIVAL", h.realName, rank);
});
/** announce_head(): the new department head, told on their department channels */
world.events.on("announceNewHead", (h: Human, channels: string[]) => {
  const systems = [...world.instancesOf(AnnouncementSystem)].filter((a) => !a.destroyed);
  if (systems.length) pick(systems).announce("NEWHEAD", h.realName, h.job ?? "", channels);
});

registerType("/obj/machinery/announcement_system", AnnouncementSystem);

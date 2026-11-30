// the Automated Announcement System. tells the whole station "X has signed up as Y" when you latejoin, and pings
// your department when a new head shows up. ported from machinery/announcement_system.dm. smash it to silence it
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { Radio, FREQS, broadcast } from "../radio";
import type { Human } from "../mobs/human";
import { departmentOf } from "../jobs";

export class AnnouncementSystem extends Machinery {
  override type = "/obj/machinery/announcement_system";
  arrival = "%PERSON has signed up as %RANK";
  arrivalToggle = true;
  newhead = "%PERSON, %RANK, is the department head.";
  newheadToggle = true;
  radio: Radio | null = null;
  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false; // its a mouth, not an ear
  }
  compile(text: string, person: string, rank: string) {
    return text.replace(/%PERSON/g, person).replace(/%RANK/g, rank);
  }
  announce(kind: "ARRIVAL" | "NEWHEAD", person: string, rank: string, channels: string[] = []) {
    if (!this.isOperational() || !this.radio) return;
    const msg = kind === "ARRIVAL" ? (this.arrivalToggle ? this.compile(this.arrival, person, rank) : "") : this.newheadToggle ? this.compile(this.newhead, person, rank) : "";
    if (!msg) return;
    const freqs = channels.length ? channels.map((c) => FREQS[c]).filter((f): f is number => !!f) : [FREQS.Common];
    for (const f of freqs) broadcast(this.radio, this, msg, "galactic_common", f);
  }
}

world.events.on("announceArrival", (h: Human, rank: string, isHead: boolean) => {
  const aas = [...world.atoms.values()].find((a): a is AnnouncementSystem => a instanceof AnnouncementSystem && !a.destroyed && a.z === world.stationZ);
  if (!aas) return;
  aas.announce("ARRIVAL", h.realName, rank);
  if (isHead) aas.announce("NEWHEAD", h.realName, rank, [rank === "Captain" ? "Command" : departmentOf(rank)]);
});

registerType("/obj/machinery/announcement_system", AnnouncementSystem);

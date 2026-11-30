// jukeboxes. the original streamed .ogg files from config/jukebox_music to everyone in range. we do the same with
// song urls (direct .ogg/.mp3 links or youtube links), listed below.
// plus the LOST RADIO (feature list): a pink jukebox at the russian DJ station that only plays lost media
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import type { Player } from "../../net/player";
import { S2C } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { registerUI } from "../ui";
import type { JukeboxSong } from "../../config";
import { log, LogCategory } from "../../log";

const RANGE = 10;

/** the station jukebox playlist. songs with an empty url are hidden */
export const SONGS: JukeboxSong[] = [];

/** the Lost Radio: lost media only */
export const LOST_RADIO: JukeboxSong[] = [
  { title: "Ulterior Motives", url: "https://www.youtube.com/watch?v=muupHD0dUSM" },
  { title: "Subways of Your Mind", url: "https://www.youtube.com/watch?v=tnpU0j-vo4Y" },
];

export class Jukebox extends Machinery {
  override type = "/obj/machinery/jukebox";
  active = false;
  selection = 0;
  startedAt = 0;
  listeners = new Set<Player>();

  playlist(): JukeboxSong[] {
    return SONGS.filter((s) => s.url);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    if (!this.allowed(user)) {
      user.toChat("<span class='warning'>Error: Access Denied.</span>");
      return true;
    }
    const songs = this.playlist();
    if (!songs.length) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} has no songs loaded.</span>`);
      return true;
    }
    const options = [...(this.active ? [{ id: "stop", name: "■ Stop" }] : []), ...songs.map((s, i) => ({ id: String(i), name: `${this.active && i === this.selection ? "▶ " : ""}${s.title}` }))];
    user.client?.openWindow({ id: `picker:jukebox${this.id}`, kind: "picker", title: this.name, width: 320, height: 300, data: { ui: "jukebox", action: "pick", arg: "song", extra: { box: this.id }, options } });
    return true;
  }

  play(i: number, user: Mob | null) {
    const song = this.playlist()[i];
    if (!song) return;
    this.stopAll();
    this.selection = i;
    this.active = true;
    this.startedAt = Date.now();
    this.say(`Now playing: ${song.title}`);
    log(LogCategory.Game, `${user?.ckey ?? "?"} played ${song.title} on ${this.name} at ${this.x},${this.y},${this.z}`);
    this.updateIcon();
  }

  stopAll() {
    for (const p of this.listeners) p.send(S2C.sound, { file: "", volume: 0, channel: "jukebox", stop: true });
    this.listeners.clear();
    this.active = false;
    this.updateIcon();
  }

  override updateIconState() {
    const base = this.iconState.replace(/-active$/, "");
    this.iconState = this.active ? `${base}-active` : base;
  }

  override process(seconds: number) {
    super.process(seconds);
    if (!this.active) return undefined;
    const song = this.playlist()[this.selection];
    if (!song || this.stat & (NOPOWER | BROKEN) || (song.lengthSeconds && Date.now() - this.startedAt > song.lengthSeconds * 1000)) {
      this.stopAll();
      return undefined;
    }
    // whoever walks into range starts hearing it, whoever leaves stops
    const t = this.getTurf();
    for (const p of world.players) {
      const m = p.mob;
      const near = !!m && !!t && m.z === t.z && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= RANGE;
      if (near && !this.listeners.has(p)) {
        this.listeners.add(p);
        p.send(S2C.sound, { file: "", url: song.url, volume: 60, channel: "jukebox", x: t!.x, y: t!.y, loop: !song.lengthSeconds });
      } else if (!near && this.listeners.has(p)) {
        this.listeners.delete(p);
        p.send(S2C.sound, { file: "", volume: 0, channel: "jukebox", stop: true });
      }
    }
    return undefined;
  }

  override destroy() {
    this.stopAll();
    super.destroy();
  }
}

/** the lost radio. pink, free to use, lost media only */
export class LostRadio extends Jukebox {
  override type = "/obj/machinery/jukebox/lost_radio";
  override playlist() {
    return LOST_RADIO.filter((s) => s.url);
  }
}
defineType("/obj/machinery/jukebox/lost_radio", "/obj/machinery/jukebox", {
  name: "Lost Radio",
  desc: "Everyone knows that.",
  color: "#ff88cc",
  reqAccess: null,
});

registerUI("jukebox", (p, action, params) => {
  const box = world.get(Number(params.box));
  const u = p.mob;
  if (!(box instanceof Jukebox) || !u || !u.adjacent(box) || !box.allowed(u)) return;
  if (params.song === "stop") box.stopAll();
  else box.play(Number(params.song), u);
});

/** stick the lost radio in the DJ station once deep space exists */
export function placeLostRadio() {
  const area = world.areas.get("/area/ruin/space/djstation");
  const spot = area?.turfs.find((t) => !t.density && t.isType("/turf/open/floor") && !t.contents.some((c) => c.density));
  if (spot) world.spawn("/obj/machinery/jukebox/lost_radio", spot);
}

registerType("/obj/machinery/jukebox", Jukebox);
registerType("/obj/machinery/jukebox/lost_radio", LostRadio);

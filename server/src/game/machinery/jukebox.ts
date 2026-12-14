// jukeboxes. The original streamed .ogg files from config/jukebox_music to everyone in range. We do the same with
// song urls (direct .ogg/.mp3 links or youtube links), listed below.
// Plus the LOST RADIO (feature list): a pink jukebox at the russian DJ station that only plays lost media
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Living } from "../mobs/living";
import { prob, rand } from "../util";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import type { Player } from "../../net/player";
import { S2C } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { registerUI } from "../ui";
import type { JukeboxSong } from "../../config";
import { log, LogCategory } from "../../log";

const RANGE = 10;

/** The station jukebox playlist. songs with an empty url are hidden */
export const SONGS: JukeboxSong[] = [];

/** The Lost Radio: lost media only */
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
    log(LogCategory.Game, `${user?.userkey ?? "?"} played ${song.title} on ${this.name} at ${this.x},${this.y},${this.z}`);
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
    // Whoever walks into range starts hearing it, whoever leaves stops
    const t = this.getTurf();
    for (const p of world.players) {
      const m = p.mob;
      // SOUND_INSTRUMENTS: the jukebox counts as an instrument
      const near = !!m && !!t && p.prefs.hearInstruments && m.z === t.z && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= RANGE;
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

// ---- the radiant dance machine (jukebox/disco) ----
const LC = { red: "#FA8282", purple: "#952CF4", yellow: "#E1E17D", green: "#64C864", orange: "#FA9632", cyan: "#7DE1E1", bluegreen: "#7DE1AF", blue: "#6496FA" };
/** lights_spin(): each colour steps to the next, with the power and range changes the original tuned by hand */
const SPIN: Record<string, { next: string; power: number; lit: boolean }> = {
  [LC.red]: { next: LC.blue, power: 1.48, lit: false },
  [LC.blue]: { next: LC.green, power: 2, lit: true },
  [LC.green]: { next: LC.orange, power: 0.5, lit: false },
  [LC.orange]: { next: LC.purple, power: 2.27, lit: true },
  [LC.purple]: { next: LC.bluegreen, power: 0.44, lit: false },
  [LC.bluegreen]: { next: LC.yellow, power: 1, lit: true },
  [LC.yellow]: { next: LC.cyan, power: 1, lit: false },
  [LC.cyan]: { next: LC.red, power: 0.68, lit: true },
};
const CARDINALS = [1, 2, 4, 8];

export class DiscoJukebox extends Jukebox {
  override type = "/obj/machinery/jukebox/disco";
  spotlights: Movable[] = [];
  sparkles: Movable[] = [];
  /** each spotlight's base range, which the spin scales */
  private spotRange = new Map<Movable, number>();
  override play(i: number, user: Mob | null) {
    super.play(i, user);
    if (!this.active) return;
    this.danceSetup();
    void this.lightsSpin();
  }
  /** dance_setup(): spotlights down the four axes and the four diagonals, each its own colour */
  danceSetup() {
    const cen = this.getTurf();
    if (!cen) return;
    for (let dx = -3; dx <= 3; dx++) {
      for (let dy = -3; dy <= 3; dy++) {
        if (!dx && !dy) continue;
        const t = world.turfAt(cen.x + dx, cen.y + dy, cen.z);
        if (!t || !world.inView(this, t, 3)) continue;
        let color: string | null = null;
        let extra = 1;
        if (dx === 0) color = dy > 0 ? LC.red : LC.purple;
        else if (dy === 0) color = dx > 0 ? LC.yellow : LC.green;
        else if (dx === dy && dx >= -2 && dx <= 2) color = dx < 0 ? LC.orange : LC.cyan;
        else if (dx === -dy && Math.abs(dx) <= 2) color = dx > 0 ? LC.bluegreen : LC.blue;
        if (!color) continue;
        if (dx && dy) extra = 1.4;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        const l = world.spawn<Movable>("/obj/item/flashlight/spotlight", t);
        l.lightColor = color;
        l.lightPower = 30 - dist * 8;
        this.spotRange.set(l, extra + dist);
        l.lightRange = extra + dist;
        this.spotlights.push(l);
      }
    }
  }
  /** lights_spin(): sparkles appear around the machine, then the spotlights cycle colour on every beat */
  async lightsSpin() {
    const sleep = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
    for (let i = 1; i <= 25; i++) {
      if (this.destroyed || !this.active) return;
      const sp = world.spawn<Movable>("/obj/effect/overlay/sparkles", this.getTurf());
      sp.alpha = 0;
      if (i === 25) sp.pixelY = 7;
      this.sparkles.push(sp);
      await sleep(7);
    }
    for (const sp of this.sparkles) sp.alpha = 255;
    while (this.active && !this.destroyed) {
      for (const glow of this.spotlights) {
        if (this.destroyed || !this.active || glow.destroyed) return;
        const step = SPIN[glow.lightColor];
        if (!step) continue;
        glow.lightColor = step.next;
        glow.lightPower = glow.lightPower * step.power;
        glow.lightRange = step.lit ? (this.spotRange.get(glow) ?? 1) * (rand(85, 115) * 0.01) : 0;
      }
      // unique effects for the dance floor that show up randomly to mix things up
      if (prob(2)) void this.hierofunk();
      await sleep(10);
    }
  }
  async hierofunk() {
    for (let i = 0; i < 10; i++) {
      const t = this.getTurf();
      if (!t || this.destroyed) return;
      world.spawn("/obj/effect/temp_visual/hierophant/telegraph/edge", t);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  /** dance(): show your moves */
  dance(m: Mob) {
    const roll = rand(0, 9);
    if (roll <= 1) void this.danceSpin(m, true);
    else if (roll <= 3 || roll >= 7) void this.danceSpin(m, false);
    else void this.danceRest(m);
  }
  /** dance2/3/5: spinning on the spot (the original also slid the sprite about, which the client has no transform for) */
  async danceSpin(m: Mob, flips: boolean) {
    const order = [1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2];
    for (let i = 1; i < 10; i++) {
      for (const d of order) {
        if (m.destroyed) return;
        m.dir = d;
        m.changed();
        if (flips && i === 8) m.emote("flip");
        await new Promise((r) => setTimeout(r, 100));
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  /** dance4(): turning about while everyone listening drops to the floor and back up */
  async danceRest(m: Mob) {
    const speed = rand(1, 3);
    for (let time = 30; time > 0; time--) {
      await new Promise((r) => setTimeout(r, speed * 100));
      for (let i = 0; i < speed; i++) {
        m.dir = CARDINALS[rand(0, 3)];
        m.changed();
        for (const p of this.listeners) {
          const c = p.mob;
          if (c instanceof Living && c.isType("/mob/living/carbon")) c.setResting(!c.resting, true);
        }
      }
    }
  }
  override stopAll() {
    super.stopAll();
    // dance_over(): the lights and sparkles go
    for (const l of [...this.spotlights, ...this.sparkles]) l.qdel();
    this.spotlights = [];
    this.sparkles = [];
    this.spotRange.clear();
  }
  override process(seconds: number) {
    const r = super.process(seconds);
    if (this.active) {
      for (const p of this.listeners) {
        const m = p.mob;
        if (!m || !prob(5 + (this.allowed(m) ? 4 : 0))) continue;
        if (m instanceof Living && (m.incapacitated() || m.resting)) continue;
        this.dance(m);
      }
    }
    return r;
  }
}

/** The lost radio. Pink, free to use, lost media only */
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

/** Stick the lost radio in the DJ station's lounge, by the DJ's tables, once deep space exists */
export function placeLostRadio() {
  const area = world.areas.get("/area/ruin/space/djstation");
  if (!area) return;
  const isDoor = (t: Turf | null) => !!t?.contents.some((c) => c.isType("/obj/machinery/door"));
  // Free floor that doesn't block a doorway
  const free = (t: Turf) => !t.density && t.isType("/turf/open/floor") && !t.contents.some((c) => c.density) && ![[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => isDoor(world.turfAt(t.x + dx, t.y + dy, t.z)));
  // The lounge is the room with the tables; the spot is the free floor just north of them, against the wall
  const tables = area.turfs.filter((t) => t.contents.some((c) => c.isType("/obj/structure/table")) && area.turfs.filter((n) => Math.abs(n.x - t.x) <= 1 && Math.abs(n.y - t.y) <= 1 && n.contents.some((c) => c.isType("/obj/structure/table"))).length >= 3);
  const near = tables.length ? tables : area.turfs;
  const cx = near.reduce((a, t) => a + t.x, 0) / near.length;
  const top = Math.max(...near.map((t) => t.y));
  const spot = area.turfs
    .filter((t) => free(t) && t.y > top && t.y <= top + 2)
    .sort((a, b) => a.y - b.y || Math.abs(a.x - cx) - Math.abs(b.x - cx))[0] ?? area.turfs.find(free);
  if (spot) world.spawn("/obj/machinery/jukebox/lost_radio", spot);
}

registerType("/obj/machinery/jukebox", Jukebox);
registerType("/obj/machinery/jukebox/lost_radio", LostRadio);
registerType("/obj/machinery/jukebox/disco", DiscoJukebox);

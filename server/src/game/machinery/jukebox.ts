// The jukebox and the radiant dance machine (game/machinery/dance_machine.dm), which play the songs in
// server/data/original-config/jukebox_music/sounds to everyone in range. Also the Lost Radio, a pink jukebox at the
// russian DJ station that only plays lost media
import fs from "node:fs";
import path from "node:path";
import { EAST, NORTH, S2C, SOUTH, WEST, turnDir, type FxPacket } from "@vmstation/shared";
import { DATA } from "../../config";
import { escapeHtml } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { distance, type Movable } from "../../engine/movable";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import { orbitSteps } from "../orbit";
import { link, openUI, type UIHost } from "../ui";
import { displayTimeText, pick, prob, rand } from "../util";
import { Machinery } from "./machinery";
import { playSoundLocal } from "../../engine/sound";
import { sleep } from "../../engine/datum";

const e = escapeHtml;
const RANGE = 10;
/** How long the machine resets for after a song, in milliseconds */
const RESET_TIME = 10000;

/** /datum/track. The times are in milliseconds; a song without a length plays until it's turned off */
export interface Track {
  name: string;
  url: string;
  length: number | null;
  beat: number;
}

/** Where the songs are, and where the client gets them from (index.ts) */
export const JUKEBOX_SOUNDS = path.join(DATA, "original-config/jukebox_music/sounds");
export const JUKEBOX_URL = "/jukebox";

/** The songs in the folder, each named "[song name]+[length in deciseconds]+[beat in deciseconds].ogg", as the
 *  original names them; read in milliseconds */
export function loadTracks(dir = JUKEBOX_SOUNDS): Track[] {
  if (!fs.existsSync(dir)) return [];
  const tracks: Track[] = [];
  for (const file of fs.readdirSync(dir).sort()) {
    const [name, length, beat, ...rest] = file.split("+");
    const lengthMs = parseFloat(length) * 100;
    const beatMs = parseFloat(beat) * 100;
    if (rest.length || !(lengthMs > 0) || !(beatMs > 0)) continue;
    tracks.push({ name, url: `${JUKEBOX_URL}/${encodeURIComponent(file)}`, length: lengthMs, beat: beatMs });
  }
  return tracks;
}

/** The Lost Radio: lost media only */
const LOST_MEDIA: Track[] = [
  { name: "Ulterior Motives", url: "https://www.youtube.com/watch?v=muupHD0dUSM", length: null, beat: 500 },
  { name: "Subways of Your Mind", url: "https://www.youtube.com/watch?v=tnpU0j-vo4Y", length: null, beat: 500 },
];

export class Jukebox extends Machinery implements UIHost {
  override type = "/obj/machinery/jukebox";
  uiKind = "browse";
  uiSize: [number, number] = [400, 350];
  active = false;
  /** Who is being played to */
  rangers = new Set<Player>();
  /** When the song ends, or when the machine is ready again */
  stop = 0;
  songs: Track[] = [];
  selection: Track | null = null;

  protected loadSongs() {
    return loadTracks();
  }
  override initialize() {
    super.initialize();
    this.songs = this.loadSongs();
    if (this.songs.length) this.selection = pick(this.songs);
  }
  override destroy() {
    this.danceOver();
    super.destroy();
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (!this.active && !(this.flags1 & NODECONSTRUCT_1) && O.toolBehaviour === "wrench") {
      if (this.anchored) {
        user.toChat(`<span class='notice'>You unsecure and disconnect ${e(this.name)}.</span>`);
        this.setAnchored(false);
      } else if (!this.getTurf()?.isType("/turf/open/space")) {
        user.toChat(`<span class='notice'>You secure ${e(this.name)} to the floor.</span>`);
        this.setAnchored(true);
      }
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      return true;
    }
    return super.attackBy(O, user, params);
  }

  override updateIconState() {
    const base = this.iconState.replace(/-active$/, "");
    this.iconState = this.active ? `${base}-active` : base;
  }

  // ---- the controls ----
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    const refuse = (why: string) => (user.toChat(`<span class='warning'>${why}</span>`), true);
    if (!this.anchored) return refuse("This device must be anchored by a wrench!");
    if (!this.allowed(user)) {
      playSoundLocal(user, null, "sound/misc/compiler-failure.ogg", 25, true);
      return refuse("Error: Access Denied.");
    }
    if (!this.songs.length) {
      this.playSound("sound/misc/compiler-failure.ogg", 25, true);
      return refuse("Error: No music tracks have been authorized for your station. Petition Central Command to resolve this issue.");
    }
    return openUI(user, this);
  }
  uiData() {
    const track = this.selection;
    return {
      html: `<div class='statusDisplay' style='text-align:center'><b>${link("toggle", this.active ? "SHUT IT DOWN" : "BREAK IT DOWN")}</b><br></div><br>` +
        `${link("select", "Select Track")}<br>Track Selected: ${e(track?.name ?? "")}<br>Track Length: ${track?.length ? displayTimeText(track.length) : "Unknown"}<br><br>`,
    };
  }
  async uiAct(user: Mob, action: string) {
    addFingerprint(this, user);
    if (action === "toggle") {
      if (this.active) this.stop = 0;
      else if (this.stop > world.time) {
        user.toChat(`<span class='warning'>Error: The device is still resetting from the last activation, it will be ready again in ${displayTimeText(this.stop - world.time)}.</span>`);
        this.playSound("sound/misc/compiler-failure.ogg", 50, true);
        return false;
      } else {
        if (!this.selection) return false;
        this.activateMusic();
        log(LogCategory.Game, `${user.userkey ?? "?"} played ${this.selection.name} on ${this.name} at ${this.x},${this.y},${this.z}`);
      }
      return true;
    }
    if (action !== "select") return false;
    if (this.active) {
      user.toChat("<span class='warning'>Error: You cannot change the song until the current one is over.</span>");
      return false;
    }
    const name = await prompts.choose(user, "Choose your song", this.songs.map((s) => s.name));
    const track = this.songs.find((s) => s.name === name);
    if (this.destroyed || this.active || !track) return false;
    this.selection = track;
    return true;
  }

  // ---- the music ----
  /** activate_music() */
  activateMusic() {
    this.active = true;
    this.updateIcon();
    this.stop = world.time + (this.selection?.length ?? Infinity);
  }
  /** dance_over() */
  danceOver() {
    for (const p of this.rangers) this.silence(p);
    this.rangers.clear();
  }
  private silence(p: Player) {
    p.send(S2C.sound, { file: "", volume: 0, channel: "jukebox", stop: true });
  }

  override process(seconds: number): unknown {
    super.process(seconds);
    if (!this.active) return undefined;
    const song = this.selection;
    if (!song || world.time >= this.stop) {
      this.active = false;
      this.danceOver();
      this.playSound("sound/machines/terminal_off.ogg", 50, true);
      this.updateIcon();
      this.stop = world.time + RESET_TIME;
      this.updateUsrDialog();
      return undefined;
    }
    for (const p of world.players) {
      const M = p.mob;
      const near = !!M && distance(this, M) <= RANGE;
      // SOUND_INSTRUMENTS: the jukebox counts as an instrument
      if (near && !this.rangers.has(p) && p.prefs.hearInstruments) {
        this.rangers.add(p);
        p.send(S2C.sound, { file: "", url: song.url, volume: 100, channel: "jukebox", loop: !song.length });
      } else if (!near && this.rangers.delete(p)) this.silence(p);
    }
    return undefined;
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
const CARDINALS = [NORTH, SOUTH, EAST, WEST];

export class DiscoJukebox extends Jukebox {
  override type = "/obj/machinery/jukebox/disco";
  spotlights: Movable[] = [];
  sparkles: Movable[] = [];
  /** each spotlight's base range, which the spin scales */
  private spotRange = new Map<Movable, number>();

  override activateMusic() {
    super.activateMusic();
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
    const over = () => this.destroyed || !this.active;
    const sparkles = this.sparkles;
    for (let i = 1; i <= 25; i++) {
      if (over() || sparkles !== this.sparkles) return;
      const S = world.spawn<Movable>("/obj/effect/overlay/sparkles", this.getTurf());
      S.alpha = 0;
      S.changed();
      sparkles.push(S);
      if (i < 25) S.setLoopAnimation(orbitSteps(i <= 8 ? 30 : i <= 16 ? 62 : 95, true, 6000));
      else S.pixelY = 7;
      await sleep(700);
    }
    if (this.selection?.name === "Engineering's Ultimate High-Energy Hustle") await sleep(28000);
    if (over() || sparkles !== this.sparkles) return;
    for (const S of sparkles) {
      S.alpha = 255;
      S.changed();
    }
    while (!over() && sparkles === this.sparkles) {
      for (const glow of this.spotlights) {
        if (glow.destroyed) return;
        const step = SPIN[glow.lightColor];
        if (!step) continue;
        glow.lightColor = step.next;
        glow.lightPower *= step.power;
        glow.lightRange = step.lit ? (this.spotRange.get(glow) ?? 1) * (rand(85, 115) * 0.01) : 0;
        glow.changed();
      }
      // unique effects for the dance floor that show up randomly to mix things up
      if (prob(2)) void this.hierofunk();
      await sleep(this.selection?.beat ?? 500);
    }
  }
  async hierofunk() {
    for (let i = 0; i < 10; i++) {
      const T = this.getTurf();
      if (!T || this.destroyed) return;
      world.spawn("/obj/effect/temp_visual/hierophant/telegraph/edge", T);
      await sleep(500);
    }
  }

  // ---- show your moves ----
  /** dance() */
  dance(M: Mob) {
    const roll = rand(0, 9);
    if (roll <= 1) void this.dance2(M);
    else if (roll <= 3) void this.dance3(M);
    else if (roll <= 6) void this.dance4(M);
    else void this.dance5(M);
  }
  private face(M: Mob, dir: number) {
    M.dir = dir;
    M.changed();
  }
  /** Turning on the spot again and again, with one round of flips */
  async dance2(M: Mob) {
    for (let i = 1; i < 10; i++) {
      for (const d of [NORTH, SOUTH, EAST, WEST, EAST, SOUTH, NORTH, SOUTH, EAST, WEST, EAST, SOUTH]) {
        if (M.destroyed) return;
        this.face(M, d);
        if (i === WEST) M.emote("flip");
        await sleep(100);
      }
      await sleep(2000);
    }
  }
  /** Spinning around while sliding up, down, back and along */
  dance3(M: Mob) {
    return this.slide(M, 75, 0, (i) => (i <= 15 ? [0, 1] : i <= 30 ? [1, -1] : i <= 45 ? [-1, -1] : i <= 60 ? [-1, 1] : [1, 0]));
  }
  /** Turning about while everyone listening drops to the floor and back up */
  async dance4(M: Mob) {
    const speed = rand(1, 3) * 100;
    for (let time = 30; time > 0; time--) {
      await sleep(speed);
      if (M.destroyed) return;
      for (let i = 0; i < speed; i++) {
        this.face(M, pick(CARDINALS));
        for (const p of this.rangers) if (p.mob instanceof Living && p.mob.isType("/mob/living/carbon")) p.mob.setResting(!p.mob.resting, true);
      }
    }
  }
  /** Spinning upside down, up and back down */
  dance5(M: Mob) {
    return this.slide(M, 60, 180, (i) => [0, i < 31 ? 1 : -1]);
  }
  /** The moves that slide the dancer about: every 100 ms a quarter turn, a pixel along the way and three the way
   *  they face. The client plays the whole path by itself, then lying_fix() puts them back upright */
  private async slide(M: Mob, steps: number, turn: number, way: (i: number) => [number, number]) {
    const offsets: NonNullable<FxPacket["offsets"]> = turn ? [{ px: 0, py: 0, turn, ms: 100 }] : [];
    let px = 0;
    let py = 0;
    let dir = M.dir;
    const dirs: number[] = [];
    for (let i = 1; i <= steps; i++) {
      const [dx, dy] = way(i);
      dir = turnDir(dir, -90);
      dirs.push(dir);
      px += dx + (dir === EAST ? 3 : dir === WEST ? -3 : 0);
      py += dy + (dir === NORTH ? 3 : dir === SOUTH ? -3 : 0);
      offsets.push({ px, py, turn, ms: 100 });
    }
    world.fx({ kind: "animate", id: M.id, offsets: [...offsets, { px: 0, py: 0, turn: 0, ms: 100 }] }, M);
    for (const d of dirs) {
      if (M.destroyed) return;
      this.face(M, d);
      await sleep(100);
    }
    if (!(M instanceof Living)) return;
    M.turn = 0;
    M.lyingPrev = 0;
    M.changed();
  }

  /** dance_over(): the lights and sparkles go */
  override danceOver() {
    super.danceOver();
    for (const l of [...this.spotlights, ...this.sparkles]) l.qdel();
    this.spotlights = [];
    this.sparkles = [];
    this.spotRange.clear();
  }
  override process(seconds: number) {
    super.process(seconds);
    if (!this.active) return undefined;
    for (const p of this.rangers) {
      const M = p.mob;
      if (!M || !prob(5 + (this.allowed(M) ? 4 : 0))) continue;
      if (M instanceof Living && !M.canMove()) continue;
      this.dance(M);
    }
    return undefined;
  }
}

/** The lost radio. Pink, free to use, lost media only */
export class LostRadio extends Jukebox {
  override type = "/obj/machinery/jukebox/lost_radio";
  protected override loadSongs() {
    return [...LOST_MEDIA];
  }
}
defineType("/obj/machinery/jukebox/lost_radio", "/obj/machinery/jukebox", {
  name: "Lost Radio",
  desc: "Everyone knows that.",
  color: "#ff88cc",
  reqAccess: null,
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

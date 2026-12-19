// admin/sound_emitter.dm: an emitter only ghosts see, which plays a sound of the admins' choosing to whoever is in range
import { escapeHtml as e, type Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { registerType } from "../engine/registry";
import { distance } from "../engine/movable";
import { world } from "../engine/world";
import { adminLookupFlw } from "../game/admin_links";
import { Effect } from "../game/effects/effects";
import { prompts } from "../game/input";
import { areaCoord } from "../game/investigate";
import { INVISIBILITY_OBSERVER, Observer } from "../game/mobs/observer";
import { registerUI } from "../game/ui";
import { log, LogCategory } from "../log";
import type { Player } from "../net/player";
import { R_SOUND } from "./rights";
import { soundArg } from "./server_verbs";

enum EmitterMode {
  /** Plays the sound like a normal heard sound */
  Local = "local",
  /** Plays the sound directly to hearers regardless of pressure, proximity and so on */
  Direct = "direct",
}

enum EmitterRange {
  /** Everyone within playRadius tiles */
  Radius = "radius",
  /** Everyone on the z-level */
  ZLevel = "zlevel",
  Global = "global",
}

const MODES: Record<string, EmitterMode> = {
  "Local (normal sound)": EmitterMode.Local,
  "Direct (not affected by environment/location)": EmitterMode.Direct,
};
const RANGES: Record<string, EmitterRange> = {
  "Radius (all mobs within a radius)": EmitterRange.Radius,
  "Z-Level (all mobs on the same z)": EmitterRange.ZLevel,
  "Global (all players)": EmitterRange.Global,
};
const MAX_LABEL = 1024;
const TITLE = "Sound Emitter";

export class SoundEmitter extends Effect {
  override type = "/obj/effect/sound_emitter";
  soundFile: string | null = null;
  soundVolume = 50;
  playRadius = 3;
  mode = EmitterMode.Local;
  range = EmitterRange.ZLevel;

  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
  }
  override singularityAct(): number {
    return 0;
  }
  override singularityPull() {}

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!(user instanceof Observer)) return out;
    out.push(`<span class='boldnotice'>Sound File:</span> ${e(this.soundFile ?? "None chosen")}`);
    out.push(`<span class='boldnotice'>Mode:</span> ${this.mode}`);
    out.push(`<span class='boldnotice'>Range:</span> ${this.range}`);
    out.push(`<b>Sound is playing at ${this.soundVolume}% volume.</b>`);
    if (user.client?.isAdmin()) out.push("<b>Alt-click it to quickly activate it!</b>");
    return out;
  }

  override attackGhost(user: Mob): boolean {
    const p = user.client;
    if (p?.checkRights(R_SOUND)) this.editEmitter(p);
    else user.examinate(this);
    return true;
  }
  override altClick(user: Mob) {
    if (user.client?.checkRights(R_SOUND)) this.quickActivate(user.client);
  }
  /** A ghost's Alt-click only lists the tile, so the emitter takes it here */
  override altClickNoInteract(user: Mob) {
    if (user.client?.checkRights(R_SOUND)) this.quickActivate(user.client);
    else super.altClickNoInteract(user);
  }
  private quickActivate(p: Player) {
    this.activate(p);
    p.toChat("<span class='notice'>Sound emitter activated.</span>");
  }

  editEmitter(p: Player) {
    const link = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='${JSON.stringify({ id: this.id })}'>${e(label)}</a>`;
    let dat = `<b>Label:</b> ${link("edit_label", this.maptext ?? "No label set!")}<br><br>`;
    dat += `<b>Sound File:</b> ${link("edit_sound_file", this.soundFile ?? "No file chosen!")}<br>`;
    dat += `<b>Volume:</b> ${link("edit_volume", `${this.soundVolume}%`)}<br><br>`;
    dat += `<b>Mode:</b> ${link("edit_mode", this.mode)}<br>`;
    if (this.mode !== EmitterMode.Local) dat += `<b>Range:</b> ${link("edit_range", this.range)}${this.range === EmitterRange.Radius ? link("edit_radius", `${this.playRadius}-tile radius`) : ""}<br>`;
    dat += `<br>${link("play", "Play Sound")} (interrupts other sound emitter sounds)`;
    p.openWindow({ id: "sound_emitter:emitter", kind: "byond", title: "", width: 500, height: 600, data: { html: dat } });
  }

  /** Topic(): a choice in the window, then the window again with what changed */
  async topic(p: Player, action: string): Promise<void> {
    switch (action) {
      case "edit_label": {
        const label = (await prompts.text(p, TITLE, "Choose a new label.", MAX_LABEL))?.trim();
        if (!label) return;
        this.maptext = label;
        p.toChat(`<span class='notice'>Label set to ${e(label)}.</span>`);
        break;
      }
      case "edit_sound_file": {
        const file = await soundArg(p, TITLE);
        if (!file) return;
        this.soundFile = file;
        p.toChat(`<span class='notice'>New sound file set to ${e(file)}.</span>`);
        break;
      }
      case "edit_volume": {
        const volume = await prompts.num(p, TITLE, "Choose a volume.", this.soundVolume);
        if (volume === null) return;
        this.soundVolume = Math.min(100, Math.max(0, volume));
        p.toChat(`<span class='notice'>Volume set to ${this.soundVolume}%.</span>`);
        break;
      }
      case "edit_mode": {
        const mode = await prompts.choose(p, "Choose a new mode.", Object.keys(MODES));
        if (!mode) return;
        this.mode = MODES[mode];
        p.toChat(`<span class='notice'>Mode set to ${this.mode}.</span>`);
        break;
      }
      case "edit_range": {
        const range = await prompts.choose(p, "Choose a new range.", Object.keys(RANGES));
        if (!range) return;
        this.range = RANGES[range];
        p.toChat(`<span class='notice'>Range set to ${this.range}.</span>`);
        break;
      }
      case "edit_radius": {
        const radius = await prompts.num(p, TITLE, "Choose a radius.", this.playRadius);
        if (radius === null) return;
        this.playRadius = Math.min(127, Math.max(0, radius));
        p.toChat(`<span class='notice'>Audible radius set to ${this.playRadius}.</span>`);
        break;
      }
      case "play":
        this.activate(p);
        break;
      default:
        return;
    }
    if (!this.destroyed) this.editEmitter(p);
  }

  activate(p: Player) {
    const file = this.soundFile;
    if (!file) return;
    if (this.mode === EmitterMode.Local) return void this.playSound(file, this.soundVolume, false);
    for (const listener of world.players) {
      const M = listener.mob;
      if (!M || !listener.prefs.hearMidis || !this.reaches(M)) continue;
      listener.playSoundLocal({ file, volume: this.soundVolume, channel: "admin" });
    }
    log(LogCategory.Admin, `[${p.mob ? adminLookupFlw(p.mob) : p.userkey}] activated a sound emitter with file "${file}" at ${areaCoord(this)}`);
    this.flick("shield1");
  }
  private reaches(M: Atom): boolean {
    if (this.range === EmitterRange.Global) return true;
    const here = this.getTurf();
    const there = M.getTurf();
    if (!here || !there || here.z !== there.z) return false;
    return this.range === EmitterRange.ZLevel || distance(here, there) <= this.playRadius;
  }
}
registerType("/obj/effect/sound_emitter", SoundEmitter);

registerUI("sound_emitter", (p, action, params) => {
  if (!p.checkRights(R_SOUND)) return;
  const emitter = world.get(Number(params.id));
  if (emitter instanceof SoundEmitter) void emitter.topic(p, action);
});

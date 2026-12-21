// The hud. Inventory slots, hands, intent, zone selector, health doll, alerts.
// Positions use the original screen_loc grid ("CENTER-2:14,1:5") so it looks like home
import Phaser from "phaser";
import type { HudPacket, HudSlot, Overlay, PictureWindow } from "@vmstation/shared";
import { SOUTH } from "@vmstation/shared";
import { loadIcon, frameIndex, colorToInt } from "./icons";
import { net } from "./net";
import type { MapScene } from "./map";
import { makeMaptext } from "./maptext";
import { setClientCanvas, setClientColour } from "./client_color";

/** The player's UI style (ui_style2icon()); Midnight until their preferences say otherwise */
let UI = "icons/mob/screen_midnight";
const TILE = 32;
const PICTURE_ICON = "icons/misc/pic_in_pic";
/** hide_toggle's desc */
/** /obj/screen/movable x_off and y_off: a dropped button lands centred on the mouse */
const MOVABLE_OFFSET = -16;

/** Where an open bag's boxes lie: over every other part of the hud */
const STORAGE_DEPTH = 4;

/** HUD_STYLE_STANDARD, HUD_STYLE_REDUCED and HUD_STYLE_NOHUD */
enum HudStyle {
  Standard = 1,
  Reduced = 2,
  NoHud = 3,
}

/** What the reduced HUD keeps: the hand slots, the intent switcher, and the infodisplay (health, internals, mood) */
const REDUCED_HUD = new Set(["l_hand", "r_hand", "intent", "health", "healthdoll", "internals", "mood"]);

interface El {
  key: string;
  /** Tile x/y (1 based, from bottom left) + pixel offsets like screen_loc */
  tx: number;
  ty: number;
  ox: number;
  oy: number;
  bg: string | null;
  bgIcon?: string;
  slot?: string;
  action?: string;
  objs: Phaser.GameObjects.GameObject[];
  itemId?: number;
  /** The held or worn item's pictures, for telling a click on it from one on the slot around it */
  itemImgs?: Phaser.GameObjects.Image[];
  /** Its name, for the hint at the bottom left of the map */
  label?: string;
  w: number;
  h: number;
}

export interface HudHit {
  el: El;
  slot?: string;
  action?: string;
  itemId?: number;
  /** On the item's own pixels, not the empty slot around them */
  onItem: boolean;
  lx: number;
  ly: number;
}

// (slot, x, ox, y, oy, background state). CENTER = 8 on a 15 wide view
const HUMAN_LAYOUT: [string, number, number, number, number, string, string?][] = [
  ["toggle", 1, 6, 1, 5, "toggle", "toggle"],
  ["shoes", 2, 8, 1, 5, "shoes"],
  ["w_uniform", 1, 6, 2, 7, "uniform"],
  ["wear_suit", 2, 8, 2, 7, "suit"],
  ["gloves", 3, 10, 2, 7, "gloves"],
  ["glasses", 1, 6, 3, 9, "glasses"],
  ["wear_mask", 2, 8, 3, 9, "mask"],
  ["ears", 3, 10, 3, 9, "ears"],
  ["neck", 1, 6, 4, 11, "neck"],
  ["head", 2, 8, 4, 11, "head"],
  ["s_store", 3, 10, 1, 5, "suit_storage"],
  ["wear_id", 4, 12, 1, 5, "id"],
  ["belt", 5, 14, 1, 5, "belt"],
  ["back", 6, 14, 1, 5, "back"],
  ["r_hand", 8, -16, 1, 5, "hand_r"],
  ["l_hand", 8, 16, 1, 5, "hand_l"],
  ["l_store", 9, 18, 1, 5, "pocket"],
  ["r_store", 10, 20, 1, 5, "pocket"],
];

/** The names of the original's screen objects (screen_objects.dm, ghost.dm, human.dm), by the key of the element */
const SCREEN_NAMES: Record<string, string> = {
  w_uniform: "i_clothing", wear_suit: "o_clothing", wear_id: "id", wear_mask: "mask", neck: "neck", back: "back",
  l_store: "storage1", r_store: "storage2", s_store: "suit storage", gloves: "gloves", glasses: "eyes", ears: "ears",
  head: "head", shoes: "shoes", belt: "belt", l_hand: "left hand", r_hand: "right hand", toggle: "toggle",
  swap1: "swap hand", swap2: "swap hand", equip: "equip", intent: "intent", move: "run/walk toggle", zone: "damage zone",
  resist: "resist", pull: "stop pulling", drop: "drop", throw: "throw/catch", rest: "rest", craft: "crafting menu",
  internals: "toggle internals", mood: "mood", health: "health", healthdoll: "health doll", language: "language menu",
  storageclose: "close", "ghost-jumptomob": "Jump to mob", "ghost-orbit": "Orbit", "ghost-reenter_corpse": "Reenter corpse",
  "ghost-teleport": "Teleport", "ghost-pai": "pAI Candidate",
};

export class Hud {
  scene: MapScene;
  data: HudPacket = { kind: "none" };
  els: El[] = [];
  showInventory = true;
  private screens: Phaser.GameObjects.GameObject[] = [];
  /** Bumped by every clear(): a fullscreen whose icon finishes loading after the HUD has moved on is dropped */
  private generation = 0;
  /** steps the animated full screen overlays (the blind vignette) */
  private screenTimers: Phaser.Time.TimerEvent[] = [];

  constructor(scene: MapScene) {
    this.scene = scene;
  }

  private viewH() {
    return this.scene.viewH;
  }
  private viewW() {
    return this.scene.viewW;
  }

  /** Pixel position (top left, hud cam world space) for a screen_loc */
  private pos(tx: number, ox: number, ty: number, oy: number) {
    return { x: (tx - 1) * TILE + ox, y: this.viewH() * TILE - (ty - 1) * TILE - oy - TILE };
  }

  /** When each action button's recharge ends and how long it is, in performance.now() milliseconds, as the last hud
   *  packet put it (kept through a rebuild for a new view size) */
  private cooldowns = new Map<string, { end: number; total: number }>();
  /** The tinted copies over cooling buttons, cut down from the bottom as the recharge goes */
  private cooling: { id: string; img: Phaser.GameObjects.Image }[] = [];

  set(d: HudPacket) {
    const now = performance.now();
    this.cooldowns.clear();
    for (const a of d.actions ?? []) if (a.unavailable && a.cooldown && a.cooldown.total > 0) this.cooldowns.set(a.id, { end: now + a.cooldown.left * 100, total: a.cooldown.total * 100 });
    // Every hud packet is complete, and replaces the last: what the old mob had and the new one doesn't send (a dead
    // body's eye_blurry under a ghost's hud, its screen objects) goes with it
    this.data = { ...d };
    this.rebuild();
  }

  layout() {
    this.rebuild();
  }

  /** The UI style changed: every button redrawn in the new icon */
  setStyle(icon: string) {
    if (icon === UI) return;
    UI = icon;
    this.rebuild();
  }

  private clear() {
    this.generation++;
    for (const e of this.els) for (const o of e.objs) o.destroy();
    this.els = [];
    for (const s of this.screens) s.destroy();
    this.screens = [];
    for (const t of this.screenTimers) t.remove();
    this.screenTimers = [];
  }

  private addEl(e: Omit<El, "objs" | "w" | "h"> & { w?: number; h?: number }): El {
    const el: El = { ...e, objs: [], w: e.w ?? TILE, h: e.h ?? TILE };
    // The screen object's name, which BYOND's status bar shows under the mouse; what's in it, an alert or an action
    // button names itself over this
    el.label ??= SCREEN_NAMES[e.key];
    this.els.push(el);
    return el;
  }

  /** A button whose sprite is only the bottom right quarter of its square: only that quarter is clicked, as its neighbours overlap the rest */
  private cornerButton(action: string, icon: string, state: string, at: { tx: number; ox: number; ty: number; oy: number }) {
    const half = TILE / 2;
    const el = this.addEl({ key: action, tx: at.tx, ox: at.ox + half, ty: at.ty, oy: at.oy - half, w: half, h: half, bg: state, action });
    this.draw(el, icon, state, { px: -half, py: half });
  }

  /** Draws an icon state at an element, async because icons load lazily */
  /** /obj/screen/inventory/hand/update_icon(): over a hand slot the cuffs, the mark of a missing hand, and the active one's frame */
  private handMarks(el: El, slot: string, icon: string) {
    const hand = slot === "l_hand" ? "l" : slot === "r_hand" ? "r" : null;
    if (!hand) return;
    const d = this.data;
    if (d.handcuffed) this.draw(el, "icons/mob/screen_gen", hand === "r" ? "markus" : "gabrielle", { depth: 1.3 });
    if (d.blockedHands?.includes(hand)) this.draw(el, "icons/mob/screen_gen", "blocked", { depth: 1.4 });
    if (d.activeHand === hand) this.draw(el, icon, "hand_active", { depth: 1.5 });
  }

  private draw(el: El, icon: string, state: string, opts: { color?: string; alpha?: number; depth?: number; dir?: number; px?: number; py?: number; scale?: number; angle?: number; crop?: [number, number, number, number]; made?: (img: Phaser.GameObjects.Image) => void } = {}) {
    void loadIcon(icon).then((meta) => {
      if (!meta || !this.els.includes(el)) return;
      const def = meta.states[state];
      if (!def) return;
      const p = this.pos(el.tx, el.ox, el.ty, el.oy);
      const img = this.scene.add.image(p.x + (opts.px ?? 0), p.y + TILE - (opts.py ?? 0), icon, frameIndex(def, opts.dir ?? SOUTH, 0));
      // add to the layer FIRST then set depth, otherwise the layer never re-sorts and items hide behind slots
      this.scene.hudLayer.add(img);
      img.setOrigin(0, 1).setDepth(opts.depth ?? 1);
      if (opts.scale) img.setScale(opts.scale);
      if (opts.crop) img.setCrop(...opts.crop);
      // A transform's turn(): clockwise about the icon's centre
      if (opts.angle) img.setOrigin(0.5, 0.5).setPosition(img.x + TILE / 2, img.y - TILE / 2).setAngle(opts.angle);
      const tint = colorToInt(opts.color);
      if (tint !== null) img.setTint(tint);
      if (opts.alpha !== undefined) img.setAlpha(opts.alpha);
      el.objs.push(img);
      this.scene.hudLayer.sortChildrenFlag = true;
      opts.made?.(img);
    });
  }

  /** An action button's picture: an item action's is the item with its colour and overlays (item_action/ApplyIcon()) */
  private drawButtonIcon(el: El, a: NonNullable<HudPacket["actions"]>[number], depth: number) {
    this.draw(el, a.icon, a.state, { depth, color: a.color });
    for (const o of (a.overlays ?? []) as Overlay[]) this.draw(el, o.icon, o.state, { depth: depth + 0.001 + (o.layer ?? 0) * 0.0001, color: o.color, alpha: o.alpha === undefined ? undefined : o.alpha / 255, px: o.px, py: o.py, dir: o.dir });
  }

  private drawItem(el: El, item: NonNullable<HudSlot["item"]>, depth = 2) {
    el.itemId = item.id;
    el.label = item.name;
    const imgs: Phaser.GameObjects.Image[] = (el.itemImgs = []);
    const made = (img: Phaser.GameObjects.Image) => void imgs.push(img);
    this.draw(el, item.icon, item.state, { depth, color: item.color, made });
    // Overlays keep their pixel offsets (an energy gun's charge bars, one per section)
    for (const o of (item.overlays ?? []) as Overlay[]) this.draw(el, o.icon, o.state, { depth: depth + (o.layer ?? 0) * 0.01, color: o.color, alpha: o.alpha === undefined ? undefined : o.alpha / 255, px: o.px, py: o.py, dir: o.dir, made });
    if (item.maptext) {
      const p = this.pos(el.tx, el.ox, el.ty, el.oy);
      const text = makeMaptext(this.scene, item.maptext, p.x, p.y + TILE, item.maptextAt);
      this.scene.hudLayer.add(text);
      text.setDepth(depth + 0.5);
      el.objs.push(text);
    }
  }

  rebuild() {
    this.clear();
    const d = this.data;
    const W = this.viewW();
    for (const P of this.scene.pictures.list()) this.drawPictureButtons(P);
    if (d.kind === "human") {
      for (const [slot, x, ox, y, oy, bg] of HUMAN_LAYOUT) {
        const hidden = !this.showInventory && ["shoes", "w_uniform", "wear_suit", "gloves", "glasses", "wear_mask", "ears", "neck", "head"].includes(slot);
        if (hidden) continue;
        const el = this.addEl({ key: slot, tx: x, ty: y, ox, oy, bg, slot: slot === "toggle" ? undefined : slot, action: slot === "toggle" ? "toggle" : undefined });
        this.draw(el, UI, bg);
        const s = d.slots?.find((q) => q.slot === slot);
        if (s?.item) this.drawItem(el, s.item);
        this.handMarks(el, slot, UI);
      }
      // Swap hands buttons above the hands
      const sw1 = this.addEl({ key: "swap1", tx: 8, ox: -16, ty: 2, oy: 5, bg: "swap_1", action: "swap" });
      this.draw(sw1, UI, "swap_1");
      const sw2 = this.addEl({ key: "swap2", tx: 8, ox: 16, ty: 2, oy: 5, bg: "swap_2", action: "swap" });
      this.draw(sw2, UI, "swap_2");
      const equip = this.addEl({ key: "equip", tx: 7, ox: 16, ty: 2, oy: 5, bg: "act_equip", action: "equip" });
      void equip;
    }
    if (d.kind === "human" || d.kind === "simple") {
      const R = W;
      // The original's screen_locs (_onclick/hud/_defines.dm). CENTER is the middle tile of the view (8 of 15)
      const C = Math.ceil(this.viewH() / 2);
      // Original act_intent never sets an icon, so it's the screen_gen four-square selector in every ui style
      const intent = this.addEl({ key: "intent", tx: R - 3, ox: 24, ty: 1, oy: 5, bg: d.intent ?? "help", action: "intent" });
      this.draw(intent, "icons/mob/screen_gen", d.intent ?? "help");
      const move = this.addEl({ key: "move", tx: R - 2, ox: 26, ty: 1, oy: 5, bg: "running", action: "walk" });
      this.draw(move, UI, d.moveIntent === "walk" ? "walking" : "running");
      const zone = this.addEl({ key: "zone", tx: R - 1, ox: 28, ty: 1, oy: 5, bg: "zone_sel", action: "zone" });
      this.draw(zone, UI, "zone_sel");
      if (d.zone) this.draw(zone, "icons/mob/screen_gen", d.zone, { depth: 2 });
      // ui_above_intent: resist and pull are half-tile buttons sharing one square
      // The sprites fill their own half of the square; only the click areas are split (top half pull, bottom resist)
      const resist = this.addEl({ key: "resist", tx: R - 3, ox: 24, ty: 2, oy: 7 - TILE / 2, h: TILE / 2, bg: "act_resist", action: "resist" });
      this.draw(resist, UI, "act_resist", { py: TILE / 2 });
      const pull = this.addEl({ key: "pull", tx: R - 3, ox: 24, ty: 2, oy: 7, h: TILE / 2, bg: "pull", action: "pull" });
      if (d.pulling) this.draw(pull, UI, "pull");
      if (d.kind === "human") {
        // ui_drop_throw: drop is the bottom half of the square, throw the top half
        const drop = this.addEl({ key: "drop", tx: R - 1, ox: 28, ty: 2, oy: 7 - TILE / 2, h: TILE / 2, bg: "act_drop", action: "drop" });
        this.draw(drop, UI, "act_drop", { py: TILE / 2 });
        const thr = this.addEl({ key: "throw", tx: R - 1, ox: 28, ty: 2, oy: 7, h: TILE / 2, bg: "act_throw_off", action: "throw" });
        this.draw(thr, UI, d.throwMode ? "act_throw_on" : "act_throw_off");
        // ui_above_movement
        const rest = this.addEl({ key: "rest", tx: R - 2, ox: 26, ty: 2, oy: 7, bg: "act_rest", action: "rest" });
        this.draw(rest, UI, d.resting ? "act_rest" : "act_rest0");
        // ui_crafting: EAST-4:22,SOUTH:5
        const craft = this.addEl({ key: "craft", tx: R - 4, ox: 22, ty: 1, oy: 5, bg: "craft", action: "craft" });
        this.draw(craft, UI, "craft");
        // ui_building: EAST-4:22,SOUTH:21 and ui_language_menu: EAST-4:6,SOUTH:21
        this.cornerButton("area", UI, "area_edit", { tx: R - 4, ox: 22, ty: 1, oy: 21 });
        this.cornerButton("language", UI, "talk_wheel", { tx: R - 4, ox: 6, ty: 1, oy: 21 });
        // ui_internal: EAST-1:28,CENTER:17
        const internals = this.addEl({ key: "internals", tx: R - 1, ox: 28, ty: C, oy: 17, bg: null, action: "internals" });
        this.draw(internals, "icons/mob/screen_gen", d.internals ? "internal1" : "internal0");
      }
      // ui_mood: EAST-1:28,CENTER-3:10, two rows under the health doll. Click to see your mood
      if (d.mood) {
        const mood = this.addEl({ key: "mood", tx: R - 1, ox: 28, ty: C - 3, oy: 10, bg: null, action: "mood" });
        this.draw(mood, "icons/mob/screen_gen", d.mood.state, { color: d.mood.color });
        this.draw(mood, "icons/mob/screen_gen", d.mood.sanity, { depth: 1.5 });
      }
      if (d.health) {
        // ui_health: EAST-1:28,CENTER-1:15
        const hp = this.addEl({ key: "health", tx: R - 1, ox: 28, ty: C - 1, oy: 15, bg: null });
        this.draw(hp, "icons/mob/screen_gen", d.health.state);
      }
      if (d.healthDoll) {
        // ui_healthdoll: EAST-1:28,CENTER-2:13. Click to check yourself for injuries
        const doll = this.addEl({ key: "healthdoll", tx: R - 1, ox: 28, ty: C - 2, oy: 13, bg: null, action: "healthdoll" });
        this.draw(doll, "icons/mob/screen_gen", d.healthDoll.state);
        d.healthDoll.overlays.forEach((state, i) => this.draw(doll, "icons/mob/screen_gen", state, { depth: 1.1 + i * 0.01 }));
      }
    }
    if (d.kind === "alien" || d.kind === "larva") {
      // datum/hud/alien and datum/hud/larva, at their original screen_locs, in the screen_alien style
      const AUI = "icons/mob/screen_alien";
      const at = (key: string, loc: string, opts: { bg?: string | null; slot?: string; action?: string; h?: number }) => {
        const l = parseScreenLoc(loc, W, this.viewH());
        if (!l) return null;
        return this.addEl({ key, tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: opts.bg ?? null, slot: opts.slot, action: opts.action, h: opts.h });
      };
      if (d.kind === "alien") {
        // ui_hand_position(): the left hand right of centre, the right hand left of it
        for (const [slot, loc, state] of [["l_hand", "CENTER:16,SOUTH:5", "hand_l"], ["r_hand", "CENTER-1:16,SOUTH:5", "hand_r"]] as const) {
          const el = at(slot, loc, { bg: state, slot });
          if (!el) continue;
          this.draw(el, AUI, state);
          const s = d.slots?.find((q) => q.slot === slot);
          if (s?.item) this.drawItem(el, s.item);
          this.handMarks(el, slot, AUI);
        }
        const sw1 = at("swap1", "CENTER-1:16,SOUTH+1:5", { bg: "swap_1", action: "swap" });
        if (sw1) this.draw(sw1, AUI, "swap_1");
        const sw2 = at("swap2", "CENTER:16,SOUTH+1:5", { bg: "swap_2", action: "swap" });
        if (sw2) this.draw(sw2, AUI, "swap_2");
        // ui_drop_throw: drop is the bottom half, throw the top
        const drop = at("drop", "EAST-1:28,SOUTH+1:7", { bg: "act_drop", action: "drop", h: TILE / 2 });
        if (drop) {
          drop.oy -= TILE / 2;
          this.draw(drop, AUI, "act_drop", { py: TILE / 2 });
        }
        const thr = at("throw", "EAST-1:28,SOUTH+1:7", { bg: "act_throw_off", action: "throw", h: TILE / 2 });
        if (thr) this.draw(thr, AUI, d.throwMode ? "act_throw_on" : "act_throw_off");
        // ui_above_movement: resist below, pull above
        const resist = at("resist", "EAST-2:26,SOUTH+1:7", { bg: "act_resist", action: "resist", h: TILE / 2 });
        if (resist) {
          resist.oy -= TILE / 2;
          this.draw(resist, AUI, "act_resist", { py: TILE / 2 });
        }
      }
      const pull = at("pull", "EAST-2:26,SOUTH+1:7", { bg: "pull", action: "pull", h: TILE / 2 });
      if (pull) this.draw(pull, AUI, d.pulling ? "pull" : "pull0");
      // act_intent/alien at ui_movi
      const intent = at("intent", "EAST-2:26,SOUTH:5", { bg: d.intent ?? "help", action: "intent" });
      if (intent) this.draw(intent, AUI, d.intent ?? "help");
      const lang = at("language", "EAST-3:26,SOUTH:5", { action: "language" });
      if (lang) this.draw(lang, UI, "talk_wheel");
      const zone = at("zone", "EAST-1:28,SOUTH:5", { bg: "zone_sel", action: "zone" });
      if (zone) {
        this.draw(zone, AUI, "zone_sel");
        if (d.zone) this.draw(zone, AUI, d.zone, { depth: 2 });
      }
      // ui_alien_health
      if (d.health) {
        const hp = at("health", "EAST,CENTER-1:15", {});
        if (hp) this.draw(hp, AUI, d.health.state);
      }
    }
    if (d.kind === "construct") {
      // datum/hud/constructs: the pull button at ui_construct_pull and the health at ui_construct_health
      const pl = parseScreenLoc("EAST,CENTER-2:15", W, this.viewH());
      if (pl) this.draw(this.addEl({ key: "pull", tx: pl.tx, ox: pl.ox, ty: pl.ty, oy: pl.oy, bg: null, action: "pull" }), "icons/mob/screen_construct", d.pulling ? "pull" : "pull0");
      const hl = parseScreenLoc("EAST,CENTER:15", W, this.viewH());
      if (hl && d.health) this.draw(this.addEl({ key: "health", tx: hl.tx, ox: hl.ox, ty: hl.ty, oy: hl.oy, bg: null }), "icons/mob/screen_construct", d.health.state);
    }
    if (d.kind === "slime" && d.health) {
      // datum/hud/slime: only the slime's health, at ui_slime_health
      const l = parseScreenLoc("EAST,CENTER:15", W, this.viewH());
      if (l) this.draw(this.addEl({ key: "health", tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: null }), "icons/mob/screen_slime", d.health.state);
    }
    if (d.kind === "devil") {
      // datum/hud/devil: the hands, swap, drop, pull and zone select in the player's ui style; no intent selector
      const at = (key: string, loc: string, opts: { bg?: string | null; slot?: string; action?: string }) => {
        const l = parseScreenLoc(loc, W, this.viewH());
        if (!l) return null;
        return this.addEl({ key, tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: opts.bg ?? null, slot: opts.slot, action: opts.action });
      };
      // ui_hand_position(): the left hand right of centre, the right hand left of it
      for (const [slot, loc, state] of [["l_hand", "CENTER:16,SOUTH:5", "hand_l"], ["r_hand", "CENTER-1:16,SOUTH:5", "hand_r"]] as const) {
        const el = at(slot, loc, { bg: state, slot });
        if (!el) continue;
        this.draw(el, UI, state);
        const s = d.slots?.find((q) => q.slot === slot);
        if (s?.item) this.drawItem(el, s.item);
        this.handMarks(el, slot, UI);
      }
      // ui_swaphand_position()
      const sw1 = at("swap1", "CENTER-1:16,SOUTH+1:5", { bg: "swap_1_m", action: "swap" });
      if (sw1) this.draw(sw1, UI, "swap_1_m");
      const sw2 = at("swap2", "CENTER:16,SOUTH+1:5", { bg: "swap_2", action: "swap" });
      if (sw2) this.draw(sw2, UI, "swap_2");
      // ui_drone_drop and ui_drone_pull
      const drop = at("drop", "CENTER+1:18,SOUTH:5", { bg: "act_drop", action: "drop" });
      if (drop) this.draw(drop, UI, "act_drop");
      const pull = at("pull", "CENTER+2:2,SOUTH:5", { bg: "pull", action: "pull" });
      if (pull) this.draw(pull, UI, d.pulling ? "pull" : "pull0");
      // ui_zonesel
      const zone = at("zone", "EAST-1:28,SOUTH:5", { bg: "zone_sel", action: "zone" });
      if (zone) {
        this.draw(zone, UI, "zone_sel");
        if (d.zone) this.draw(zone, "icons/mob/screen_gen", d.zone, { depth: 2 });
      }
    }
    if (d.kind === "monkey") {
      // datum/hud/monkey: the hands, its four slots, and what anyone with hands has, in the player's ui style
      const at = (key: string, loc: string, opts: { bg?: string | null; slot?: string; action?: string; h?: number } = {}) => {
        const l = parseScreenLoc(loc, W, this.viewH())!;
        return this.addEl({ key, tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: opts.bg ?? null, slot: opts.slot, action: opts.action, h: opts.h });
      };
      const button = (key: string, loc: string, state: string, action: string) => {
        const el = at(key, loc, { bg: state, action });
        this.draw(el, UI, state);
        return el;
      };
      /** A button on the top or bottom half of its square */
      const half = (key: string, loc: string, state: string, action: string, bottom: boolean) => {
        const el = at(key, loc, { bg: state, action, h: TILE / 2 });
        if (bottom) el.oy -= TILE / 2;
        this.draw(el, UI, state, { py: bottom ? TILE / 2 : 0 });
      };
      for (const [slot, loc, state] of [
        ["l_hand", "CENTER:16,SOUTH:5", "hand_l"], ["r_hand", "CENTER-1:16,SOUTH:5", "hand_r"], ["wear_mask", "CENTER-4:14,SOUTH:5", "mask"],
        ["neck", "CENTER-3:15,SOUTH:5", "neck"], ["head", "CENTER-5:13,SOUTH:5", "head"], ["back", "CENTER-2:16,SOUTH:5", "back"],
      ] as const) {
        const el = at(slot, loc, { bg: state, slot });
        this.draw(el, UI, state);
        const s = d.slots?.find((q) => q.slot === slot);
        if (s?.item) this.drawItem(el, s.item);
        this.handMarks(el, slot, UI);
      }
      button("swap1", "CENTER-1:16,SOUTH+1:5", "swap_1_m", "swap");
      button("swap2", "CENTER:16,SOUTH+1:5", "swap_2", "swap");
      button("language", "EAST-4:6,SOUTH:21", "talk_wheel", "language");
      button("move", "EAST-2:26,SOUTH:5", d.moveIntent === "walk" ? "walking" : "running", "walk");
      this.draw(at("intent", "EAST-3:24,SOUTH:5", { bg: d.intent ?? "help", action: "intent" }), "icons/mob/screen_gen", d.intent ?? "help");
      const zone = button("zone", "EAST-1:28,SOUTH:5", "zone_sel", "zone");
      if (d.zone) this.draw(zone, "icons/mob/screen_gen", d.zone, { depth: 2 });
      half("drop", "EAST-1:28,SOUTH+1:7", "act_drop", "drop", true);
      half("throw", "EAST-1:28,SOUTH+1:7", d.throwMode ? "act_throw_on" : "act_throw_off", "throw", false);
      half("resist", "EAST-3:24,SOUTH+1:7", "act_resist", "resist", true);
      half("pull", "EAST-2:26,SOUTH+1:7", d.pulling ? "pull" : "pull0", "pull", false);
      this.draw(at("internals", "EAST-1:28,CENTER:17", { action: "internals" }), "icons/mob/screen_gen", d.internals ? "internal1" : "internal0");
      if (d.health) this.draw(at("health", "EAST-1:28,CENTER-1:15"), "icons/mob/screen_gen", d.health.state);
    }
    if (d.kind === "dextrous") {
      // datum/hud/dextrous (and dextrous/drone's internal storage and hat slots) in the player's ui style
      const at = (key: string, loc: string, opts: { bg?: string | null; slot?: string; action?: string }) => {
        const l = parseScreenLoc(loc, W, this.viewH());
        if (!l) return null;
        return this.addEl({ key, tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: opts.bg ?? null, slot: opts.slot, action: opts.action });
      };
      // ui_drone_drop and ui_drone_pull
      const drop = at("drop", "CENTER+1:18,SOUTH:5", { bg: "act_drop", action: "drop" });
      if (drop) this.draw(drop, UI, "act_drop");
      const pull = at("pull", "CENTER+2:2,SOUTH:5", { bg: "pull", action: "pull" });
      if (pull) this.draw(pull, UI, d.pulling ? "pull" : "pull0");
      // build_hand_slots() at ui_hand_position(): the left hand right of centre, the right hand left of it
      for (const [slot, loc, state] of [["l_hand", "CENTER:16,SOUTH:5", "hand_l"], ["r_hand", "CENTER-1:16,SOUTH:5", "hand_r"]] as const) {
        const el = at(slot, loc, { bg: state, slot });
        if (!el) continue;
        this.draw(el, UI, state);
        const s = d.slots?.find((q) => q.slot === slot);
        if (s?.item) this.drawItem(el, s.item);
        this.handMarks(el, slot, UI);
      }
      // ui_swaphand_position()
      const sw1 = at("swap1", "CENTER-1:16,SOUTH+1:5", { bg: "swap_1_m", action: "swap" });
      if (sw1) this.draw(sw1, UI, "swap_1_m");
      const sw2 = at("swap2", "CENTER:16,SOUTH+1:5", { bg: "swap_2", action: "swap" });
      if (sw2) this.draw(sw2, UI, "swap_2");
      // act_intent at ui_acti: a single button showing the current intent; clicking steps to the next one
      const intent = at("intent", "EAST-3:24,SOUTH:5", { bg: d.intent ?? "help", action: "intentstep" });
      if (intent) this.draw(intent, UI, d.intent ?? "help");
      // ui_zonesel
      const zone = at("zone", "EAST-1:28,SOUTH:5", { bg: "zone_sel", action: "zone" });
      if (zone) {
        this.draw(zone, UI, "zone_sel");
        if (d.zone) this.draw(zone, "icons/mob/screen_gen", d.zone, { depth: 2 });
      }
      const building = parseScreenLoc("EAST-4:22,SOUTH:21", W, this.viewH());
      if (building) this.cornerButton("area", UI, "area_edit", building);
      // ui_drone_storage and ui_drone_head
      for (const [slot, loc, state] of [["internal_storage", "CENTER-2:14,SOUTH:5", "suit_storage"], ["head", "CENTER-3:14,SOUTH:5", "mask"]] as const) {
        const s = d.slots?.find((q) => q.slot === slot);
        if (!s) continue;
        const el = at(slot, s.loc ?? loc, { bg: state, slot });
        if (!el) continue;
        this.draw(el, UI, state);
        if (s.item) this.drawItem(el, s.item);
      }
    }
    if (d.kind === "robot" && d.robot) {
      // datum/hud/robot at its original screen_locs, in screen_cyborg (the camera, album and sensors in screen_ai)
      const RUI = "icons/mob/screen_cyborg";
      const AI_UI = "icons/mob/screen_ai";
      const r = d.robot;
      const at = (key: string, loc: string, opts: { action?: string; h?: number } = {}) => {
        const l = parseScreenLoc(loc, W, this.viewH());
        if (!l) return null;
        return this.addEl({ key, tx: l.tx, ox: l.ox, ty: l.ty, oy: l.oy, bg: null, action: opts.action, h: opts.h });
      };
      const button = (key: string, loc: string, icon: string, state: string, action?: string) => {
        const el = at(key, loc, { action });
        if (el) this.draw(el, icon, state);
        return el;
      };
      button("language", "CENTER+4:21,SOUTH+1:5", "icons/mob/screen_midnight", "talk_wheel", "language");
      button("radio", "EAST-1:28,SOUTH+1:7", RUI, "radio", "robot:radio");
      // module1..3: "invN +a" for the selected slot, the held tool drawn over it
      ["CENTER-2:16,SOUTH:5", "CENTER-1  :16,SOUTH:5", "CENTER  :16,SOUTH:5"].forEach((loc, i) => {
        button(`inv${i + 1}`, loc, RUI, r.selected === i + 1 ? `inv${i + 1} +a` : `inv${i + 1}`, `robot:inv${i + 1}`);
        const item = r.inv[i];
        if (item) {
          const el = at(`invitem${i + 1}`, loc, { action: "robot:item" });
          if (el) this.drawItem(el, item);
        }
      });
      button("camera", "CENTER+3:21,SOUTH:5", AI_UI, "take_picture", "robot:camera");
      button("album", "CENTER+4:21,SOUTH:5", AI_UI, "view_images", "robot:album");
      button("sensors", "CENTER-3:16, SOUTH:5", AI_UI, "ai_sensor", "robot:sensors");
      button("lamp", "CENTER-4:16, SOUTH:5", RUI, `lamp${r.lamp}`, "robot:lamp");
      button("thrusters", "CENTER-5:16, SOUTH:5", RUI, `ionpulse${r.thrusters ? 1 : 0}`, "robot:thrusters");
      button("intent", "EAST-2:26,SOUTH:5", RUI, d.intent ?? "help", "intentstep");
      button("health", "EAST-1:28,CENTER-1:15", RUI, r.health);
      button("module", "CENTER+1:16,SOUTH:5", RUI, r.moduleIcon, "robot:module");
      if (r.store) button("store", "CENTER+2:16,SOUTH:5", RUI, "store", "robot:store");
      const pull = at("pull", "EAST-2:26,SOUTH+1:7", { action: "pull" });
      if (pull) this.draw(pull, RUI, d.pulling ? "pull" : "pull0");
      const zone = at("zone", "EAST-1:28,SOUTH:5", { action: "zone" });
      if (zone) {
        this.draw(zone, RUI, "zone_sel");
        if (d.zone) this.draw(zone, "icons/mob/screen_gen", d.zone, { depth: 2 });
      }
      // The module menu: the block background from CENTER-4,SOUTH+1, then the inactive tools eight to a row
      if (r.menu) {
        for (let y = 1; y <= r.menu.rows; y++) for (let x = -4; x < 4; x++) {
          const el = at(`menubg${x},${y}`, `CENTER${x < 0 ? x : `+${x}`}:16,SOUTH+${y}:7`);
          if (el) this.draw(el, "icons/mob/screen_gen", "block", { depth: 0.9 });
        }
        r.menu.items.forEach((item, i) => {
          const x = (i % 8) - 4;
          const y = Math.floor(i / 8) + 1;
          const el = at(`menuitem${i}`, `CENTER${x < 0 ? x : `+${x}`}:16,SOUTH+${y}:7`, { action: "robot:item" });
          if (el) this.drawItem(el, item);
        });
      }
    }
    if (d.kind === "ghost") {
      // datum/hud/ghost: jump to mob, orbit, re-enter corpse, teleport and pAI along the bottom, the language menu
      if (d.ghostButtons !== false) {
        const C = Math.ceil(W / 2);
        ["jumptomob", "orbit", "reenter_corpse", "teleport", "pai"].forEach((b, i) => {
          const el = this.addEl({ key: `ghost-${b}`, tx: C - 2 + i, ox: 24, ty: 1, oy: 6, bg: null, action: `ghost:${b}` });
          this.draw(el, "icons/mob/screen_ghost", b);
        });
      }
      const lang = this.addEl({ key: "language", tx: W - 4, ox: 6, ty: 1, oy: 21, bg: null, action: "language" });
      this.draw(lang, UI, "talk_wheel");
    }
    // Screen objects at their original screen_locs (datum/hud/blob_overmind, datum/hud/blobbernaut)
    for (const o of d.screenObjs ?? []) {
      const loc = parseScreenLoc(o.loc, W, this.viewH());
      if (!loc) continue;
      const el = this.addEl({ key: `screen-${o.id}`, tx: loc.tx, ox: loc.ox, ty: loc.ty, oy: loc.oy, bg: null, action: o.clickable ? `act:${o.id}` : undefined });
      this.draw(el, o.icon, o.state, { angle: o.angle, dir: o.dir });
      if (o.text) this.drawText(el, o.text, o.textColor ?? "#ffffff");
      el.label = o.name;
    }
    // alerts down the right edge from the top (ui_alert1 and down), for everyone: ghosts get their notifications here
    // ui_alert1..5: EAST-1:28,CENTER+5:27 and down, two pixels closer each
    (d.alerts ?? []).forEach((a, i) => {
      const el = this.addEl({ key: `alert-${a.id}`, tx: W - 1, ox: 28, ty: Math.ceil(this.viewH() / 2) + 5 - i, oy: 27 - 2 * i, bg: null, action: `alert:${a.id}` });
      this.draw(el, a.icon, a.state, { dir: a.dir, angle: a.angle });
      el.label = a.name;
      if (a.overlay) this.draw(el, a.overlay.icon, a.overlay.state, { depth: 2 });
      // An image overlay of its own, such as a flattened human
      (a.image ?? []).forEach((o, j) => this.draw(el, o.icon, o.state, { depth: 2 + j * 0.01, color: o.color, px: o.px, py: o.py, crop: o.crop }));
    });
    // action buttons in rows along the top (changeling powers, spells...), or wherever they were dragged
    (d.actions ?? []).forEach((a, i) => {
      const loc = (a.loc && parseScreenLoc(a.loc, W, this.viewH())) || { tx: 1 + i, ox: 0, ty: this.viewH(), oy: 0 };
      const el = this.addEl({ key: `action-${a.id}`, ...loc, bg: null, action: `act:${a.id}` });
      el.label = a.name;
      // UpdateButtonIcon(): an unavailable action's button is tinted rgba(128, 0, 0, 128)
      const cd = this.cooldowns.get(a.id);
      if (cd) {
        // A departure: recharging, it is drawn as it will be, under the tint, and the tint drains from the bottom up
        // as the recharge goes (update())
        const tint = { color: "#800000", alpha: 0.5, made: (img: Phaser.GameObjects.Image) => this.cooling.push({ id: a.id, img }) };
        this.draw(el, "icons/mob/actions/backgrounds", a.bg ?? "bg_default");
        this.drawButtonIcon(el, a, 2);
        this.draw(el, "icons/mob/actions/backgrounds", a.bg ?? "bg_default", { depth: 2.1, ...tint });
        this.draw(el, a.icon, a.state, { depth: 2.2, ...tint });
      } else {
        const tint = a.unavailable ? { color: "#800000", alpha: 0.5 } : {};
        this.draw(el, "icons/mob/actions/backgrounds", a.bg ?? "bg_default", tint);
        if (a.unavailable) this.draw(el, a.icon, a.state, { depth: 2, ...tint });
        else this.drawButtonIcon(el, a, 2);
      }
      if (a.maptext) this.drawButtonMaptext(el, a.maptext);
    });
    // hide_actions_toggle: the UI style's template with the hide or show arrow on it
    const toggleLoc = d.actionToggle && parseScreenLoc(d.actionToggle.loc, W, this.viewH());
    if (d.actionToggle && toggleLoc) {
      const el = this.addEl({ key: "action-toggle", ...toggleLoc, bg: null, action: "acttoggle" });
      el.label = d.actionToggle.hidden ? "Show Buttons" : "Hide Buttons";
      this.draw(el, UI, "template");
      this.draw(el, "icons/mob/actions", d.actionToggle.hidden ? "show" : "hide", { depth: 2 });
    }
    if (d.storage) this.drawStorage(d.storage);
    if (d.hotkeyUiHidden && (d.kind === "human" || d.kind === "monkey")) this.removeEls((el) => el.key === "resist" || el.key === "throw");
    this.applyHudStyle(d.hudStyle ?? HudStyle.Standard, W);
    // The fullscreen overlays (mob.screens) in layer order, stretched over the view as update_for_view() did, or
    // tiled over it for WEST,SOUTH to EAST,NORTH. A cleared one fades out over its animated time
    const full = this.viewW() * TILE;
    const fh = this.viewH() * TILE;
    const g = this.scene.add.graphics();
    const fullscreens = [...(d.fullscreens ?? [])].sort((a, b) => a.layer - b.layer);
    fullscreens.forEach((s, i) => this.drawFull(s, full, fh, -2 + i * 0.01));
    // eye_blurry: a gaussian blur over the game world (the plane masters' filter), not the HUD
    const blur = d.eyeBlur ?? 0;
    this.setBlur(blur ? Math.min(3, Math.max(0.6, blur * 0.1)) : 0);
    // client.color: the mob's highest priority client colour over the whole view
    setClientCanvas(this.scene.game.canvas, this.scene.cameras.main);
    setClientColour(d.clientColour);
    this.scene.hudLayer.add(g);
    g.setDepth(-1);
    this.screens.push(g);
  }

  /** The tab along the top of a picture-in-picture window: a handle to drag it by, expand, shrink and close */
  private drawPictureButtons(P: PictureWindow) {
    const loc = parseScreenLoc(P.loc, this.viewW(), this.viewH());
    if (!loc) return;
    const top = loc.oy + (P.height + 0.25) * TILE;
    const add = (key: string, state: string, x: number) => {
      const el = this.addEl({ key: `picture-${P.id}-${key}`, tx: loc.tx, ox: loc.ox + x * TILE, ty: loc.ty, oy: top, bg: null, action: `picture:${P.id}:${key}`, h: TILE / 2 });
      // The sprites fill the lower half of their square
      el.oy -= TILE / 2;
      this.draw(el, PICTURE_ICON, state, { py: TILE / 2 });
    };
    add("select", "move", 0);
    add("expand", "expand", 1);
    add("shrink", "shrink", 2);
    add("close", "x", Math.max(4, P.width) - 0.75);
  }

  /** A window let go of: its tab's middle lands on the mouse (y_off = -height * world.icon_size - 16) */
  dropPicture(id: number, p: Phaser.Input.Pointer) {
    const P = this.scene.pictures.list().find((w) => w.id === id);
    if (P) net.hud("picturedrag", { id, loc: this.dropLoc(p, MOVABLE_OFFSET, -P.height * TILE + MOVABLE_OFFSET) });
  }

  /** Takes elements off the screen, along with any icon still loading for them */
  private removeEls(remove: (el: El) => boolean) {
    for (const el of this.els) if (remove(el)) for (const o of el.objs) o.destroy();
    this.els = this.els.filter((el) => !remove(el));
  }

  /** show_hud(): the reduced HUD keeps the hands, the intent switcher (moved to where the zone selector was) and the
   *  info displays; no HUD keeps nothing. Both take the alerts and the action buttons away. An open container's
   *  boxes are not the HUD's and stay */
  private applyHudStyle(style: number, W: number) {
    if (style === HudStyle.Standard) return;
    this.removeEls((el) => !el.key.startsWith("storage") && !(style === HudStyle.Reduced && REDUCED_HUD.has(el.key)));
    const intent = this.els.find((el) => el.key === "intent");
    if (intent) {
      // ui_acti_alt: EAST-1:28,SOUTH:5
      intent.tx = W - 1;
      intent.ox = 28;
      intent.ty = 1;
      intent.oy = 5;
    }
  }

  /** One fullscreen overlay, animated with the icon's own frame delays */
  private drawFull(f: NonNullable<HudPacket["fullscreens"]>[number], full: number, fh: number, depth: number) {
    const generation = this.generation;
    void loadIcon(f.icon).then((meta) => {
      // Stale: the HUD was rebuilt while the icon loaded (a crit or blind overlay from before you ghosted would stay
      // over the view until the next rebuild, which for an observer may never come)
      if (generation !== this.generation) return;
      const def = meta?.states[f.state];
      if (!def) return;
      const img = f.tiled
        ? this.scene.add.tileSprite(0, 0, full, fh, f.icon, frameIndex(def, SOUTH, 0))
        : this.scene.add.image(0, 0, f.icon, frameIndex(def, SOUTH, 0)).setDisplaySize(full, fh);
      this.scene.hudLayer.add(img);
      img.setOrigin(0, 0).setDepth(depth);
      if (f.color) img.setTint(parseInt(f.color.slice(1), 16));
      if (f.alpha !== undefined) img.setAlpha(f.alpha / 255);
      // clear_fullscreen(animated): alpha to 0 over that time
      if (f.fade) this.scene.tweens.add({ targets: img, alpha: 0, duration: f.fade * 100 });
      this.screens.push(img);
      const delays = def.delay ?? [];
      let frame = 0;
      const step = () => {
        frame = (frame + 1) % def.frames;
        if (!img.active) return;
        img.setFrame(frameIndex(def, SOUTH, frame));
        this.screenTimers.push(this.scene.time.delayedCall(Math.max(50, (delays[frame] ?? 1) * 100), step));
      };
      if (def.frames > 1) this.screenTimers.push(this.scene.time.delayedCall(Math.max(50, (delays[0] ?? 1) * 100), step));
    });
  }

  private blurFx: Phaser.FX.Blur | null = null;
  private blurStrength = 0;
  private setBlur(strength: number) {
    if (strength === this.blurStrength) return;
    this.blurStrength = strength;
    const cam = this.scene.cameras.main;
    if (this.blurFx) {
      cam.postFX.remove(this.blurFx);
      this.blurFx = null;
    }
    if (strength > 0 && cam.postFX) this.blurFx = cam.postFX.addBlur(1, 2, 2, strength);
  }

  update(_now: number) {
    if (!this.cooling.length) return;
    const now = performance.now();
    this.cooling = this.cooling.filter(({ id, img }) => {
      const cd = this.cooldowns.get(id);
      if (!img.active || !cd) return false;
      // What is left of the recharge is the share of the button, from the top, still tinted
      const left = Math.max(0, Math.min(1, (cd.end - now) / cd.total));
      const fh = img.frame.height;
      const h = Math.round(fh * left);
      img.setCrop(0, 0, img.frame.width, h);
      img.setVisible(h > 0);
      return true;
    });
  }

  /** What's under the pointer on the hud */
  /** The screen-loc of a drop, as /obj/screen/movable/MouseDrop() normalises it: tile and pixel, the pixel off by x_off/y_off */
  dropLoc(p: Phaser.Input.Pointer, xOff = MOVABLE_OFFSET, yOff = MOVABLE_OFFSET): string {
    const wp = this.scene.hudCam.getWorldPoint(p.x, p.y);
    const bx = Math.floor(wp.x);
    const by = Math.floor(this.viewH() * TILE - wp.y);
    const tx = Math.floor(bx / TILE) + 1;
    const ty = Math.floor(by / TILE) + 1;
    return `${tx}:${bx - (tx - 1) * TILE + xOff},${ty}:${by - (ty - 1) * TILE + yOff}`;
  }

  /** A movable screen object under the pointer (an action button or the hide toggle) */
  movableAt(hit: HudHit | null): string | null {
    const a = hit?.action;
    if (a?.startsWith("picture:")) return a.endsWith(":select") ? a.slice(0, -7) : null;
    return a && (a.startsWith("act:") || a === "acttoggle") ? a : null;
  }

  pick(p: Phaser.Input.Pointer): HudHit | null {
    const wp = this.scene.hudCam.getWorldPoint(p.x, p.y);
    for (let i = this.els.length - 1; i >= 0; i--) {
      const el = this.els[i];
      const pos = this.pos(el.tx, el.ox, el.ty, el.oy);
      if (wp.x >= pos.x && wp.x < pos.x + el.w && wp.y >= pos.y && wp.y < pos.y + el.h) {
        return { el, slot: el.slot, action: el.action, itemId: el.itemId, onItem: this.onItem(el, wp.x, wp.y), lx: Math.floor(wp.x - pos.x), ly: TILE - 1 - Math.floor(wp.y - pos.y) };
      }
    }
    return null;
  }

  /** Whether a point is on a pixel of the element's item, as BYOND clicks the item there and the slot elsewhere */
  private onItem(el: El, wx: number, wy: number): boolean {
    for (const img of el.itemImgs ?? []) {
      if (!img.visible || !img.frame) continue;
      const b = img.getBounds();
      if (!b.contains(wx, wy)) continue;
      const lx = Math.floor((wx - b.x) / (img.scaleX || 1));
      const ly = Math.floor((wy - b.y) / (img.scaleY || 1));
      const alpha = this.scene.textures.getPixelAlpha(lx, ly, img.texture.key, img.frame.name);
      if (alpha && alpha > 0) return true;
    }
    return false;
  }

  /** maptext centred on an element (the blob's power and health readouts) */
  private drawText(el: El, text: string, color: string) {
    const p = this.pos(el.tx, el.ox, el.ty, el.oy);
    const t = this.scene.add.text(p.x + TILE / 2 + 6, p.y + TILE / 2, text, { fontFamily: "Verdana, sans-serif", fontSize: "8px", color, resolution: 3 }).setOrigin(0.5, 0.5);
    this.scene.hudLayer.add(t);
    t.setDepth(3);
    el.objs.push(t);
  }

  /** An action button's maptext: maptext_x 8, maptext_y 0, in a box 24 by 12 along the bottom; <b> makes it bold */
  private drawButtonMaptext(el: El, html: string) {
    const p = this.pos(el.tx, el.ox, el.ty, el.oy);
    const bold = /<b>/i.test(html);
    const text = html.replace(/<[^>]*>/g, "");
    const t = this.scene.add.text(p.x + 8, p.y + TILE - 12, text, { fontFamily: "Verdana, sans-serif", fontSize: "8px", fontStyle: bold ? "bold" : "normal", color: "#ffffff", resolution: 3 }).setOrigin(0, 0);
    this.scene.hudLayer.add(t);
    t.setDepth(3);
    el.objs.push(t);
  }

  /** The storage box's maptext count, white in the bottom left corner */
  private drawCount(el: El, n: number, depth: number) {
    const p = this.pos(el.tx, el.ox, el.ty, el.oy);
    const t = this.scene.add.text(p.x + 1, p.y + TILE - 1, String(n), { fontFamily: "Verdana, sans-serif", fontSize: "8px", color: "#ffffff", resolution: 3 }).setOrigin(0, 1);
    this.scene.hudLayer.add(t);
    t.setDepth(depth);
    el.objs.push(t);
  }

  /**
   * Original storage boxes: block tiles from 4:16,2:16, items on them, the close button at the end of the row. The
   * row crosses the swap hands and equip buttons, and lies over them (ABOVE_HUD_LAYER): it is drawn above the rest
   * of the hud and, added last, it's the first thing pick() finds
   */
  private drawStorage(st: NonNullable<HudPacket["storage"]>) {
    const GEN = "icons/mob/screen_gen";
    for (let r = 0; r < st.rows; r++) for (let c = 0; c < st.cols; c++) {
      const i = r * st.cols + c;
      const item = st.items[i];
      const el = this.addEl({ key: `storage${i}`, tx: 4 + c, ox: 16, ty: 2 + r, oy: 16, bg: "block", action: item ? "storage:item" : "storage:empty" });
      this.draw(el, GEN, "block", { depth: STORAGE_DEPTH });
      if (item) this.drawItem(el, item, STORAGE_DEPTH + 1);
      if (item?.count) this.drawCount(el, item.count, STORAGE_DEPTH + 2);
    }
    const close = this.addEl({ key: "storageclose", tx: 4 + st.cols, ox: 16, ty: 2, oy: 16, bg: "backpack_close", action: "storage:close" });
    this.draw(close, GEN, "backpack_close", { depth: STORAGE_DEPTH + 1 });
  }

  click(hit: HudHit, button: string, mods: { shift: boolean; ctrl: boolean; alt: boolean }) {
    // What's in the open bag is clicked as any other atom: taken out, used on, examined, pulled apart
    if (hit.action === "storage:item" && hit.itemId) return void net.send("click", { id: hit.itemId, button, ...mods });
    if (hit.action === "storage:close") return void net.hud("storage", { act: "close" });
    if (hit.action === "storage:empty") return void net.hud("storage", { act: "insert" });
    if (hit.slot) {
      // /obj/screen/inventory/hand/Click(): the empty part of the other hand swaps to it, the item itself is clicked
      net.send("click", { id: 0, button, slot: hit.slot, ...mods, ...(hit.itemId && !hit.onItem ? { slotOnly: true } : {}) });
      return;
    }
    // The cyborg's tools on the screen are atoms: clicked as any other
    if (hit.action === "robot:item" && hit.itemId) return void net.send("click", { id: hit.itemId, button, ...mods });
    if (hit.action?.startsWith("robot:")) return void net.hud("robot", { button: hit.action.slice(6) });
    switch (hit.action) {
      case "toggle":
        this.showInventory = !this.showInventory;
        this.rebuild();
        return;
      case "intent": {
        // Same quadrants as the original act_intent: top left help, top right disarm, bottom left harm, bottom right grab
        const top = hit.ly > 15;
        const left = hit.lx <= 15;
        net.hud("intent", { intent: top ? (left ? "help" : "disarm") : left ? "harm" : "grab" });
        return;
      }
      case "zone":
        net.hud("zone", { zone: zoneAt(hit.lx, hit.ly, this.data.zone ?? "chest") });
        return;
      case "intentstep":
        net.hud("intent", { intent: "right" });
        return;
      case undefined:
        return;
      default:
        if (hit.action.startsWith("picture:")) {
          const [, id, which] = hit.action.split(":");
          net.hud("picture", { id: Number(id), button: which });
        } else if (hit.action.startsWith("alert:")) net.hud("alert", { id: hit.action.slice(6), ...mods });
        else if (hit.action.startsWith("ghost:")) net.hud("ghost", { button: hit.action.slice(6) });
        else if (hit.action.startsWith("act:")) net.hud("action", { id: hit.action.slice(4), button, ...mods });
        else if (hit.action === "acttoggle") net.hud("actiontoggle", mods);
        else net.hud(hit.action);
    }
  }
}

/** The original zone selector pixel map, roughly. Clicking the head twice cycles eyes/mouth */
function zoneAt(x: number, y: number, current: string): string {
  if (y >= 23 && x >= 12 && x <= 19) {
    if (y >= 25 && y <= 26 && x >= 13 && x <= 18) return "eyes";
    if (y === 23 && x >= 15 && x <= 17) return "mouth";
    return "head";
  }
  if (y >= 13 && y <= 22) {
    if (x >= 12 && x <= 19) return "chest";
    if (x >= 8 && x <= 11) return "r_arm";
    if (x >= 20 && x <= 23) return "l_arm";
  }
  if (y >= 10 && y <= 12 && x >= 12 && x <= 19) return "groin";
  if (y >= 1 && y <= 9) {
    if (x >= 11 && x <= 15) return "r_leg";
    if (x >= 16 && x <= 20) return "l_leg";
  }
  return current;
}

/**
 * A BYOND screen_loc ("WEST:6,SOUTH:5", "CENTER-3:14,SOUTH:5", "EAST-1:28,NORTH:-3") as hud tile coordinates: each
 * axis is an anchor (WEST/EAST/CENTER/SOUTH/NORTH or a number) with an optional tile offset and a pixel offset. The
 * row may come first when an anchor says which is which ("NORTH,WEST+1")
 */
export function parseScreenLoc(loc: string, viewW: number, viewH: number): { tx: number; ox: number; ty: number; oy: number } | null {
  const parts = loc.split(",");
  if (parts.length !== 2) return null;
  if (/^\s*(NORTH|SOUTH)/.test(parts[0]) || /^\s*(WEST|EAST)/.test(parts[1])) parts.reverse();
  const axis = (part: string, horizontal: boolean) => {
    const m = /^([A-Z]+|\d+)([+-]\d+)?(?::(-?\d+))?$/.exec(part.replace(/\s+/g, ""));
    if (!m) return null;
    const size = horizontal ? viewW : viewH;
    const anchors: Record<string, number> = horizontal ? { WEST: 1, EAST: size, CENTER: Math.ceil(size / 2) } : { SOUTH: 1, NORTH: size, CENTER: Math.ceil(size / 2) };
    const base = /^\d+$/.test(m[1]) ? Number(m[1]) : anchors[m[1]];
    if (base === undefined) return null;
    return { tile: base + Number(m[2] ?? 0), px: Number(m[3] ?? 0) };
  };
  const x = axis(parts[0], true);
  const y = axis(parts[1], false);
  if (!x || !y) return null;
  return { tx: x.tile, ox: x.px, ty: y.tile, oy: y.px };
}

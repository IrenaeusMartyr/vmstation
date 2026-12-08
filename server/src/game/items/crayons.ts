// Crayons and spraycans. Ported from game/objects/items/crayons.dm and effects/decals/crayon.dm.
//
// Use a crayon in hand to pick what to draw: graffiti, symbols, drawings, arrows that face the way you do, runes,
// big three-tile murals, a random pick, or a line of text written a letter at a time. Drawing takes a few seconds and
// uses a charge (half for taggers, five for a mural). Crayons are made of nutriment and crayon powder, and you can eat
// them. Spraycans paint walls too, instantly, can recolour things, and spray people in the face; take the cap off
// first. The hellcan, lubecan and mime's silent can are spraycans with different paint in them
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Cleanable } from "../effects/effects";
import { openUI, registerUI, updateUIs, type UIHost } from "../ui";
import { pick, rand, pTheir } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;

const RANDOM = { graffiti: "Random Graffiti", letter: "Random Letter", punctuation: "Random Punctuation", number: "Random Number", symbol: "Random Symbol", drawing: "Random Drawing", oriented: "Random Oriented", rune: "Random Rune", any: "Random Anything" };
const GRAFFITI = ["amyjon", "face", "matt", "revolution", "engie", "guy", "end", "dwarf", "uboa", "body", "cyka", "star", "poseur tag", "prolizard", "antilizard"];
const SYMBOLS = ["danger", "firedanger", "electricdanger", "biohazard", "radiation", "safe", "evac", "space", "med", "trade", "shop", "food", "peace", "like", "skull", "nay", "heart", "credit"];
const DRAWINGS = ["smallbrush", "brush", "largebrush", "splatter", "snake", "stickman", "carp", "ghost", "clown", "taser", "disk", "fireaxe", "toolbox", "corgi", "cat", "toilet", "blueprint", "beepsky", "scroll", "bottle", "shotgun"];
/** These turn to face the same way as the drawer */
const ORIENTED = ["arrow", "line", "thinline", "shortline", "body", "chevron", "footprint", "clawprint", "pawprint"];
const RUNES = ["rune1", "rune2", "rune3", "rune4", "rune5", "rune6"];
const LARGE_H = ["yiffhell", "secborg", "paint"];
const RANDOMS = [RANDOM.any, RANDOM.rune, RANDOM.oriented, RANDOM.number, RANDOM.graffiti, RANDOM.letter, RANDOM.symbol, RANDOM.punctuation, RANDOM.drawing];
const ALL_DRAWABLES = [...GRAFFITI, ...SYMBOLS, ...DRAWINGS, ...ORIENTED, ...RUNES, ...LARGE_H];
const PUNCTUATION = ["!", "?", ".", ",", "/", "+", "-", "=", "%", "#", "&"];
const CATEGORIES: [string, string[]][] = [["Graffiti", GRAFFITI], ["Graffiti Large Horizontal", LARGE_H], ["Symbols", SYMBOLS], ["Drawings", DRAWINGS], ["Oriented", ORIENTED], ["Runes", RUNES], ["Random", RANDOMS]];
const PAINT_NORMAL = 1;
const PAINT_LARGE_HORIZONTAL = 2;
const LARGE_ICON = "icons/effects/96x32.dmi";

/** The drawing itself */
export class CrayonDecal extends Cleanable {
  override type = "/obj/effect/decal/cleanable/crayon";
  paintColour = "#FFFFFF";
  setup(colour: string, state: string, kind: string, rotation: number, altIcon: string | null) {
    this.name = kind;
    this.desc = `A ${kind} vandalizing the station.`;
    if (altIcon) this.icon = altIcon;
    this.iconState = state;
    if (rotation) this.turn = rotation;
    this.paintColour = colour;
    this.color = colour;
  }
}

export class Crayon extends Item implements UIHost {
  override type = "/obj/item/toy/crayon";
  uiKind = "browse";
  uiSize: [number, number] = [600, 600];
  paintColor = "#FF0000";
  drawtype = "";
  textBuffer = "";
  paintMode = PAINT_NORMAL;
  /** -1 or less for unlimited */
  charges = 30;
  chargesLeft = 0;
  volumeMultiplier = 1;
  actuallyPaints = true;
  instant = false;
  /** Gone when it's used up */
  selfContained = true;
  edible = true;
  canChangeColour = false;
  hasCap = false;
  isCapped = false;
  preNoise = false;
  postNoise = false;
  reagents = new Reagents(30, this);
  override initialize() {
    super.initialize();
    // Makes crayons identifiable in things like grinders
    if (this.name === "crayon") this.name = `${this.itemColor()} crayon`;
    const v = resolvedVars(this.type) as { drawtype?: string };
    this.drawtype = typeof v.drawtype === "string" && v.drawtype ? v.drawtype : pick(ALL_DRAWABLES);
    this.refill();
  }
  itemColor() {
    return String((resolvedVars(this.type) as { itemColor?: string }).itemColor ?? "red");
  }
  /** reagent_contents: what it's made of, by weight */
  reagentContents(): Record<string, number> {
    const raw = (resolvedVars(this.type) as { reagentContents?: unknown }).reagentContents;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) out[k.replace(/^'|'$/g, "")] = Number(v) || 1;
      if (Object.keys(out).length) return out;
    }
    return { "/datum/reagent/consumable/nutriment": 1 };
  }
  refill() {
    this.chargesLeft = this.charges <= -1 ? 100 : this.charges;
    this.reagents.maxVolume = Math.max(1, this.chargesLeft * this.volumeMultiplier);
    this.reagents.clear();
    const contents = this.reagentContents();
    const total = Object.values(contents).reduce((a, b) => a + b, 0);
    for (const [path, w] of Object.entries(contents)) this.reagents.add(path, (w * this.reagents.maxVolume) / total);
  }
  /** use_charges(): how many it actually managed */
  useCharges(user: Mob, amount = 1, requiresFull = true): number {
    if (this.charges <= -1) {
      this.refill();
      return amount;
    }
    if (this.checkEmpty(user, amount, requiresFull)) return 0;
    const used = Math.min(this.chargesLeft, amount);
    this.chargesLeft -= used;
    return used;
  }
  checkEmpty(user: Mob, amount = 1, requiresFull = true) {
    if (this.destroyed) return true;
    if (this.charges <= -1) return false;
    if (this.chargesLeft <= 0) {
      user.toChat(`<span class='warning'>There is no more of ${e(this.name)} left!</span>`);
      if (this.selfContained) this.qdel();
      return true;
    }
    if (this.chargesLeft < amount && requiresFull) {
      user.toChat(`<span class='warning'>There is not enough of ${e(this.name)} left!</span>`);
      return true;
    }
    return false;
  }
  isValidSurface(t: Atom): t is Turf {
    return t.isType("/turf/open/floor");
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.holds(this);
  }
  uiData() {
    let dat = "";
    if (this.hasCap) dat += `${link(this.isCapped ? "[Take cap off]" : "[Put cap on]", "toggle_cap")}<br>`;
    if (this.canChangeColour) dat += `Colour: <span style='color:${e(this.paintColor)}'>&#9632;</span> ${e(this.paintColor)} ${link("[Change]", "select_colour")}<br>`;
    dat += `Writing: ${this.textBuffer ? `<b>${e(this.textBuffer)}</b>` : "nothing"} ${link("[Enter text]", "enter_text")}<br><br>`;
    for (const [name, items] of CATEGORIES) {
      dat += `<b>${e(name)}</b><br>`;
      dat += items.map((i) => (i === this.drawtype && !this.textBuffer ? `<b>[${e(i)}]</b>` : link(e(i), "select_stencil", { item: i }))).join(" ") + "<br><br>";
    }
    return { html: dat };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "toggle_cap":
        if (!this.hasCap) return false;
        this.isCapped = !this.isCapped;
        break;
      case "select_stencil": {
        const s = String(params.item);
        if (![...ALL_DRAWABLES, ...RANDOMS].includes(s)) return false;
        this.drawtype = s;
        this.textBuffer = "";
        this.paintMode = LARGE_H.includes(s) ? PAINT_LARGE_HORIZONTAL : PAINT_NORMAL;
        break;
      }
      case "select_colour":
        if (!this.canChangeColour) return false;
        user.client?.openWindow({ id: `crayoncolour${this.id}`, kind: "textinput", title: "Choose Color", width: 280, height: 160, data: { ui: "crayon", action: "colour", arg: "text", extra: { c: this.id }, prompt: "Paint colour (#rrggbb)", maxLength: 7 } });
        return true;
      case "enter_text":
        user.client?.openWindow({ id: `crayontext${this.id}`, kind: "textinput", title: "Scribbles", width: 320, height: 160, data: { ui: "crayon", action: "text", arg: "text", extra: { c: this.id }, prompt: "Choose what to write.", maxLength: 64 } });
        return true;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
  /** crayon_text_strip(): lower case, and only what a crayon can write */
  static stripText(t: string) {
    return t.toLowerCase().replace(/[^\w!?,.=%#&+/-]/g, "");
  }
  override attack(target: Mob, user: Mob) {
    if (!this.edible || target !== user) return super.attack(target, user);
    user.toChat(`You take a bite of the ${e(this.name)}. Delicious!`);
    const eaten = this.useCharges(user, 5, false);
    if (this.checkEmpty(user) || !eaten) return;
    const fraction = Math.min(eaten / Math.max(1, this.reagents.total), 1);
    this.reagents.reaction(target, ReagentMethod.Ingest, fraction * this.volumeMultiplier);
    const into = (target as Mob & { reagents?: Reagents }).reagents;
    if (into) this.reagents.transferTo(into, eaten, this.volumeMultiplier);
  }
  /** Which drawing, once the randoms are rolled */
  rollDrawing() {
    switch (this.drawtype) {
      case RANDOM.letter: return String.fromCharCode(rand(97, 122));
      case RANDOM.punctuation: return pick(PUNCTUATION);
      case RANDOM.symbol: return pick(SYMBOLS);
      case RANDOM.drawing: return pick(DRAWINGS);
      case RANDOM.graffiti: return pick(GRAFFITI);
      case RANDOM.rune: return pick(RUNES);
      case RANDOM.oriented: return pick(ORIENTED);
      case RANDOM.number: return String.fromCharCode(rand(48, 57));
      case RANDOM.any: return pick(ALL_DRAWABLES);
      default: return this.drawtype;
    }
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    if (!proximity) return;
    void this.draw(target, user, params ?? {});
  }
  async draw(target: Atom, user: Mob, params: Record<string, unknown>): Promise<number> {
    const tagger = user instanceof Human && user.traits.has("tagger" as never);
    let cost = this.paintMode === PAINT_LARGE_HORIZONTAL ? 5 : 1;
    if (target.isType("/obj/item/canvas")) cost = 0;
    if (tagger) cost *= 0.5;
    const used = this.useCharges(user, cost);
    if (!used && cost) return 0;
    if (target.isType("/obj/effect/decal/cleanable") && target.loc) target = target.loc;
    if (!this.isValidSurface(target)) return used;
    let drawing = this.rollDrawing();
    const kind = /^[a-z]$/.test(drawing) ? "letter" : /^[0-9]$/.test(drawing) ? "number" : PUNCTUATION.includes(drawing) ? "punctuation mark" : SYMBOLS.includes(drawing) ? "symbol" : DRAWINGS.includes(drawing) ? "drawing" : GRAFFITI.includes(drawing) || ORIENTED.includes(drawing) ? "graffiti" : "rune";
    const rotation = ORIENTED.includes(drawing) ? ({ 4: 90, 2: 180, 8: 270 } as Record<number, number>)[user.dir] ?? 0 : 0;
    // Draw where you clicked on the tile
    const px = typeof params.px === "number" ? Math.max(-16, Math.min(16, params.px - 16)) : 0;
    const py = typeof params.py === "number" ? Math.max(-16, Math.min(16, params.py - 16)) : 0;
    if (!this.instant) user.toChat(`<span class='notice'>You start drawing a ${kind} on the ${e(target.name)}...</span>`);
    if (this.preNoise) {
      this.audibleMessage("<span class='notice'>You hear spraying.</span>");
      user.playSound("sound/effects/spray.ogg", 5, true, 5);
    }
    if (!this.instant && !(await user.doAfter(50, target))) return used;
    if (this.textBuffer) drawing = this.textBuffer[0];
    const affected: Turf[] = [];
    if (this.actuallyPaints) {
      if (this.paintMode === PAINT_NORMAL) {
        const c = world.spawn<CrayonDecal>("/obj/effect/decal/cleanable/crayon", target);
        c.setup(this.paintColor, drawing, kind, rotation, null);
        c.pixelX = px;
        c.pixelY = py;
        affected.push(target);
      } else {
        const left = world.turfAt(target.x - 1, target.y, target.z);
        const right = world.turfAt(target.x + 1, target.y, target.z);
        if (!left || !right || !this.isValidSurface(left) || !this.isValidSurface(right)) {
          user.toChat("<span class='warning'>There isn't enough space to paint!</span>");
          return used;
        }
        const c = world.spawn<CrayonDecal>("/obj/effect/decal/cleanable/crayon", left);
        c.setup(this.paintColor, drawing, kind, rotation, LARGE_ICON);
        affected.push(left, right, target);
      }
      log(LogCategory.Game, `${user.ckey} drew a ${kind} (${drawing}) at ${target.x},${target.y},${target.z}`);
    }
    user.toChat(this.instant ? `<span class='notice'>You spray a ${kind} on the ${e(target.name)}</span>` : `<span class='notice'>You finish drawing the ${kind}.</span>`);
    if (this.textBuffer.length > 1) {
      this.textBuffer = this.textBuffer.slice(1);
      updateUIs(this);
    } else if (this.textBuffer) this.textBuffer = "";
    if (this.postNoise) {
      this.audibleMessage("<span class='notice'>You hear spraying.</span>");
      user.playSound("sound/effects/spray.ogg", 5, true, 5);
    }
    let fraction = Math.min(1, used / Math.max(1, this.reagents.maxVolume));
    if (affected.length) fraction /= affected.length;
    for (const t of affected) this.reagents.reaction(t, ReagentMethod.Touch, fraction * this.volumeMultiplier);
    this.checkEmpty(user);
    return used;
  }
}

/** The rainbow crayon picks a new colour every stroke */
export class RainbowCrayon extends Crayon {
  override type = "/obj/item/toy/crayon/rainbow";
  override async draw(target: Atom, user: Mob, params: Record<string, unknown>) {
    this.paintColor = `#${[0, 0, 0].map(() => rand(0, 255).toString(16).padStart(2, "0")).join("")}`;
    return super.draw(target, user, params);
  }
}

export class Spraycan extends Crayon {
  override type = "/obj/item/toy/crayon/spraycan";
  iconCapped = "spraycan_cap";
  iconUncapped = "spraycan";
  useOverlays = true;
  override initialize() {
    super.initialize();
    // The default red is boring: pick a more fun colour
    if (!(resolvedVars(this.type) as { paintColor?: string | null }).paintColor) this.paintColor = pick(["#DA0000", "#FF9300", "#FFF200", "#A8E61D", "#00B7EF", "#DA00FF"]);
    this.refill();
    this.updateIcon();
  }
  override isValidSurface(t: Atom): t is Turf {
    return t.isType("/turf/open/floor") || t.isType("/turf/closed/wall");
  }
  override updateIconState() {
    this.iconState = this.isCapped ? this.iconCapped : this.iconUncapped;
  }
  override buildOverlays() {
    return this.useOverlays ? [{ icon: this.icon, state: this.isCapped ? "spraycan_cap_colors" : "spraycan_colors", color: this.paintColor }] : [];
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated() || !this.hasCap) return false;
    this.isCapped = !this.isCapped;
    user.toChat(`<span class='notice'>The cap on ${e(this.name)} is now ${this.isCapped ? "on" : "off"}.</span>`);
    this.updateIcon();
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.chargesLeft ? `It has ${this.chargesLeft} use${this.chargesLeft === 1 ? "" : "s"} left.` : "It is empty.");
    out.push(`<span class='notice'>Alt-click ${e(this.name)} to ${this.isCapped ? "take the cap off" : "put the cap on"}.</span>`);
    return out;
  }
  override attack(target: Mob, user: Mob) {
    // Spraying people is done from afterattack in the original; the melee chain here stops at the hit
    if (target instanceof Living && target.isType("/mob/living/carbon")) {
      this.sprayPerson(target, user);
      return;
    }
    super.attack(target, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    if (!proximity) return;
    if (this.isCapped) return user.toChat("<span class='warning'>Take the cap off first!</span>");
    if (this.checkEmpty(user)) return;
    if (target instanceof Living && target.isType("/mob/living/carbon")) return void this.sprayPerson(target, user);
    if (target instanceof Obj) {
      if (this.actuallyPaints) target.color = this.paintColor;
      const used = this.useCharges(user, 2);
      this.reagents.reaction(target, ReagentMethod.Touch, Math.min(1, used / Math.max(1, this.reagents.maxVolume)) * this.volumeMultiplier);
      if (this.preNoise || this.postNoise) user.playSound("sound/effects/spray.ogg", 5, true, 5);
      user.visibleMessage(`${e(user.name)} coats ${e(target.name)} with spray paint!`, `<span class='notice'>You coat ${e(target.name)} with spray paint.</span>`);
      return;
    }
    void this.draw(target, user, params ?? {});
  }
  /** suicide_act(): capped or paintless it's mediocre; otherwise silver paint across the teeth and the fumes after */
  override suicideAct(user: Mob): SuicideDamage {
    if (this.isCapped || !this.actuallyPaints) {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} shakes up ${e(this.name)} with a rattle and lifts it to ${pTheir(user)} mouth, but nothing happens!</span>`);
      user.say("MEDIOCRE!!");
      return SuicideDamage.Shame;
    }
    user.visibleMessage(`<span class='suicide'>${e(user.name)} shakes up ${e(this.name)} with a rattle and lifts it to ${pTheir(user)} mouth, spraying paint across ${pTheir(user)} teeth!</span>`);
    user.say("WITNESS ME!!");
    if (this.preNoise || this.postNoise) this.playSound("sound/effects/spray.ogg", 5, true, 5);
    if (this.canChangeColour) this.paintColor = "#C0C0C0";
    this.updateIcon();
    if (user instanceof Human) {
      user.lipStyle = "spray_face";
      user.lipColor = this.paintColor;
      user.updateIcon();
    }
    const used = this.useCharges(user, 10, false);
    const fraction = Math.min(1, used / this.reagents.maxVolume);
    this.reagents.reaction(user, ReagentMethod.Vapor, fraction * this.volumeMultiplier);
    if (user instanceof Carbon) this.reagents.transferTo(user.reagents, used, this.volumeMultiplier);
    return SuicideDamage.Oxy;
  }
  /** In the face: blurry, burning eyes and a painted mouth. No stun, it's a roundstart item */
  sprayPerson(c: Living, user: Mob) {
    if (this.isCapped) return user.toChat("<span class='warning'>Take the cap off first!</span>");
    if (this.checkEmpty(user)) return;
    if (this.preNoise || this.postNoise) user.playSound("sound/effects/spray.ogg", 25, true, 5);
    user.visibleMessage(`<span class='danger'>${e(user.name)} sprays ${e(this.name)} into the face of ${e(c.name)}!</span>`);
    c.toChat(`<span class='userdanger'>${e(user.name)} sprays ${e(this.name)} into your face!</span>`);
    if (c.client) {
      c.eyeBlurry = Math.max(c.eyeBlurry, 3);
      c.eyeBlind = Math.max(c.eyeBlind, 1);
    }
    if (c.flashProtection() <= 0) {
      c.eyeBlurry += 5;
      c.jitteriness += 10;
    }
    if (c instanceof Human && this.actuallyPaints) {
      c.lipStyle = "spray_face";
      c.lipColor = this.paintColor;
      c.updateIcon();
    }
    const used = this.useCharges(user, 10, false);
    this.reagents.reaction(c, ReagentMethod.Vapor, Math.min(1, used / Math.max(1, this.reagents.maxVolume)) * this.volumeMultiplier);
    log(LogCategory.Attack, `${user.ckey} sprayed ${c.ckey ?? "npc"}/${c.name} with ${this.name}`);
  }
}
/** Lubecans only paint floors */
export class Lubecan extends Spraycan {
  override type = "/obj/item/toy/crayon/spraycan/lubecan";
  override isValidSurface(t: Atom): t is Turf {
    return t.isType("/turf/open/floor");
  }
}
/** The cyborg's spraycan runs off the cell: 25 a charge */
export class BorgSpraycan extends Spraycan {
  override type = "/obj/item/toy/crayon/spraycan/borg";
  override useCharges(user: Mob, amount = 1, requiresFull = true) {
    const used = super.useCharges(user, amount, requiresFull);
    const cell = (user as Mob & { cell?: { use(n: number): boolean } | null }).cell;
    if (used && cell) cell.use(used * 25);
    return used;
  }
}

/** The box: seven crayons, and no mime, rainbow or spraycans allowed */
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!target.isType("/obj/item/storage/crayons") || !(item instanceof Crayon)) return;
  const colour = item.itemColor();
  const no = item instanceof Spraycan ? "Spraycans are not crayons." : colour === "mime" ? "This crayon is too sad to be contained in this box." : colour === "rainbow" ? "This crayon is too powerful to be contained in this box." : null;
  if (!no) return;
  user.toChat(no);
  out.handled = true;
});

registerUI("crayon", (p, action, params) => {
  const c = world.get(Number(params.c));
  const m = p.mob;
  if (!(c instanceof Crayon) || !m || !m.holds(c)) return;
  const text = String(params.text ?? "");
  if (action === "colour") {
    if (!c.canChangeColour || !/^#[0-9a-fA-F]{6}$/.test(text.trim())) return;
    c.paintColor = text.trim();
  } else if (action === "text") {
    c.textBuffer = Crayon.stripText(text);
    c.paintMode = PAINT_NORMAL;
    c.drawtype = "a";
  }
  c.updateIcon();
  updateUIs(c);
});

registerType("/obj/effect/decal/cleanable/crayon", CrayonDecal);
registerType("/obj/item/toy/crayon", Crayon);
registerType("/obj/item/toy/crayon/rainbow", RainbowCrayon);
registerType("/obj/item/toy/crayon/spraycan", Spraycan);
registerType("/obj/item/toy/crayon/spraycan/lubecan", Lubecan);
registerType("/obj/item/toy/crayon/spraycan/borg", BorgSpraycan);

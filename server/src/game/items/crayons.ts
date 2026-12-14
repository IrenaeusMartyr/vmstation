// Crayons and spraycans. Ported from game/objects/items/crayons.dm and effects/decals/crayon.dm.
//
// Use a crayon in hand to pick what to draw: graffiti, symbols, drawings, arrows that face the way you do, runes,
// big three-tile murals, a random pick, or a line of text written a letter at a time. Drawing takes a few seconds and
// uses a charge (half for taggers, five for a mural). Crayons are made of nutriment and crayon powder, and you can eat
// them. Spraycans paint walls too, instantly, can recolour things, and spray people in the face; take the cap off
// first. The hellcan, lubecan and mime's silent can are spraycans with different paint in them
import { world } from "../../engine/world";
import { escapeHtml, ColourPriority, type Atom } from "../../engine/atom";
import { StatusFlag, type Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { EAST, SOUTH, WEST, type Overlay } from "@vmstation/shared";
import { Trait } from "../../engine/traits";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Cyborg } from "../mobs/silicon";
import { Storage, generateHoldDesc } from "./storage";
import { addHiddenprint } from "../forensics";
import { prompts } from "../input";
import { Cleanable, isGroundlessTurf } from "../effects/effects";
import { openUI, updateUIs, type UIHost } from "../ui";
import { colorHex2num, flashColor, pick, pTheir, pTheyre, rand, strippedInput } from "../util";

const e = escapeHtml;
const link = (label: string, act: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;

enum RandomStencil {
  Graffiti = "Random Graffiti",
  Letter = "Random Letter",
  Punctuation = "Random Punctuation",
  Number = "Random Number",
  Symbol = "Random Symbol",
  Drawing = "Random Drawing",
  Oriented = "Random Oriented",
  Rune = "Random Rune",
  Any = "Random Anything",
}
const GRAFFITI = ["amyjon", "face", "matt", "revolution", "engie", "guy", "end", "dwarf", "uboa", "body", "cyka", "star", "poseur tag", "prolizard", "antilizard"];
const SYMBOLS = ["danger", "firedanger", "electricdanger", "biohazard", "radiation", "safe", "evac", "space", "med", "trade", "shop", "food", "peace", "like", "skull", "nay", "heart", "credit"];
const DRAWINGS = ["smallbrush", "brush", "largebrush", "splatter", "snake", "stickman", "carp", "ghost", "clown", "taser", "disk", "fireaxe", "toolbox", "corgi", "cat", "toilet", "blueprint", "beepsky", "scroll", "bottle", "shotgun"];
/** These turn to face the same way as the drawer */
const ORIENTED = ["arrow", "line", "thinline", "shortline", "body", "chevron", "footprint", "clawprint", "pawprint"];
const RUNES = ["rune1", "rune2", "rune3", "rune4", "rune5", "rune6"];
const LARGE_H = ["yiffhell", "secborg", "paint"];
const RANDOMS: string[] = [RandomStencil.Any, RandomStencil.Rune, RandomStencil.Oriented, RandomStencil.Number, RandomStencil.Graffiti, RandomStencil.Letter, RandomStencil.Symbol, RandomStencil.Punctuation, RandomStencil.Drawing];
const ALL_DRAWABLES = [...GRAFFITI, ...SYMBOLS, ...DRAWINGS, ...ORIENTED, ...RUNES, ...LARGE_H];
const PUNCTUATION = ["!", "?", ".", ",", "/", "+", "-", "=", "%", "#", "&"];
const CATEGORIES: [string, string[]][] = [["Graffiti", GRAFFITI], ["Graffiti Large Horizontal", LARGE_H], ["Symbols", SYMBOLS], ["Drawings", DRAWINGS], ["Oriented", ORIENTED], ["Runes", RUNES], ["Random", RANDOMS]];
const PAINT_NORMAL = 1;
const PAINT_LARGE_HORIZONTAL = 2;
const PAINT_LARGE_HORIZONTAL_ICON = "icons/effects/96x32.dmi";
/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** /obj/effect/decal/cleanable/crayon: the drawing itself */
export class CrayonDecal extends Cleanable {
  override type = "/obj/effect/decal/cleanable/crayon";
  /** NeverShouldHaveComeHere(): only where there's no ground; walls take graffiti */
  override neverShouldHaveComeHere(T: Turf): boolean {
    return isGroundlessTurf(T);
  }
  doIconRotate = true;
  /** A tagger's work: the art component, impressiveness 30 */
  mural = false;
  rotation = 0;
  paintColour = "#FFFFFF";
  /** Initialize(mapload, main, type, e_name, graf_rot, alt_icon) */
  setup(main: string | null, state: string | null, eName: string | null, grafRot: number, altIcon: string | null = null) {
    if (eName) this.name = eName;
    this.desc = `A ${this.name} vandalizing the station.`;
    if (altIcon) this.icon = altIcon;
    if (state) this.iconState = state;
    if (grafRot) this.rotation = grafRot;
    if (this.rotation && this.doIconRotate) this.turn = this.rotation;
    if (main) this.paintColour = main;
    this.addAtomColour(this.paintColour, ColourPriority.Fixed);
  }
}

/** /obj/item/toy/crayon */
export class Crayon extends Item implements UIHost {
  override type = "/obj/item/toy/crayon";
  uiKind = "browse";
  uiSize: [number, number] = [600, 600];
  iconCapped: string | null = null;
  iconUncapped: string | null = null;
  useOverlays = false;
  itemColor = "red";
  paintColor: string | null = "#FF0000";
  drawtype = "";
  textBuffer = "";
  paintMode = PAINT_NORMAL;
  /** -1 or less for unlimited uses */
  charges = 30;
  chargesLeft = 0;
  /** Increases reagent effect */
  volumeMultiplier = 1;
  actuallyPaints = true;
  instant = false;
  /** If it deletes itself when it is empty */
  selfContained = true;
  /** That doesn't mean eating it is a good idea */
  edible = true;
  /** If the user can toggle the colour, a la vanilla spraycan */
  canChangeColour = false;
  hasCap = false;
  isCapped = false;
  preNoise = false;
  postNoise = false;
  /** What it's made of, by weight */
  reagentContents: Record<string, number> = { "/datum/reagent/consumable/nutriment": 1 };
  reagents: Reagents = new Reagents(30, this);

  override initialize() {
    super.initialize();
    // Makes crayons identifiable in things like grinders
    if (this.name === "crayon") this.name = `${this.itemColor} crayon`;
    // Even the rainbow crayon's RANDOM_ANY starter is picked over
    this.drawtype = pick(ALL_DRAWABLES);
    this.refill();
  }


  refill() {
    this.chargesLeft = this.charges === -1 ? 100 : this.charges;
    this.reagents.maxVolume = this.chargesLeft * this.volumeMultiplier;
    this.reagents.clear();
    const contents = this.reagentContents;
    const totalWeight = Object.values(contents).reduce((a, b) => a + b, 0);
    const unitsPerWeight = this.reagents.maxVolume / totalWeight;
    for (const [reagent, weight] of Object.entries(contents)) this.reagents.add(reagent, weight * unitsPerWeight);
  }

  /** use_charges(): returns number of charges actually used */
  useCharges(user: Mob, amount = 1, requiresFull = true): number {
    if (this.charges === -1) {
      this.refill();
      return amount;
    }
    if (this.checkEmpty(user, amount, requiresFull)) return 0;
    const used = Math.min(this.chargesLeft, amount);
    this.chargesLeft -= used;
    return used;
  }

  checkEmpty(user: Mob, amount = 1, requiresFull = true) {
    // When eating a crayon, check_empty() can be called twice producing two messages unless we check for being deleted first
    if (this.destroyed) return true;
    // -1 is unlimited charges
    if (this.charges === -1) return false;
    if (!this.chargesLeft) {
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

  isValidSurface(surface: Atom | null): surface is Turf {
    return !!surface?.isType("/turf/open/floor");
  }

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is jamming ${e(this.name)} up ${pTheir(user)} nose and into ${pTheir(user)} brain. It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Brute | SuicideDamage.Oxy;
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return this.name;
  }
  /** hands_state */
  uiCanUse(user: Mob) {
    return user.isHolding(this) && !user.incapacitated();
  }
  uiData() {
    let dat = "";
    if (this.hasCap) dat += `${link(this.isCapped ? "[Take cap off]" : "[Put cap on]", "toggle_cap")}<br>`;
    if (this.canChangeColour) dat += `Colour: <span style='color:${e(this.paintColor ?? "")}'>&#9632;</span> ${e(this.paintColor ?? "")} ${link("[Change]", "select_colour")}<br>`;
    dat += `Writing: ${this.textBuffer ? `<b>${e(this.textBuffer)}</b>` : "nothing"} ${link("[Enter text]", "enter_text")}<br><br>`;
    for (const [name, items] of CATEGORIES) {
      dat += `<b>${e(name)}</b><br>`;
      dat += items.map((i) => (i === this.drawtype ? `<b>[${e(i)}]</b>` : link(e(i), "select_stencil", { item: i }))).join(" ") + "<br><br>";
    }
    return { html: dat };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    let changed = false;
    switch (action) {
      case "toggle_cap":
        if (this.hasCap) {
          this.isCapped = !this.isCapped;
          changed = true;
        }
        break;
      case "select_stencil": {
        const stencil = String(params.item);
        if ([...ALL_DRAWABLES, ...RANDOMS].includes(stencil)) {
          this.drawtype = stencil;
          changed = true;
          this.textBuffer = "";
        }
        if (LARGE_H.includes(stencil)) {
          this.paintMode = PAINT_LARGE_HORIZONTAL;
          this.textBuffer = "";
        } else this.paintMode = PAINT_NORMAL;
        break;
      }
      case "select_colour":
        if (this.canChangeColour) {
          // as color|null: cancelling leaves it with no colour at all
          this.paintColor = await prompts.colour(user, "Choose Color", "", this.paintColor ?? "");
          changed = true;
        }
        break;
      case "enter_text": {
        const txt = strippedInput(await prompts.text(user, "Scribbles", "Choose what to write.", MAX_MESSAGE_LEN, this.textBuffer), MAX_MESSAGE_LEN);
        this.textBuffer = Crayon.crayonTextStrip(txt ?? "");
        changed = true;
        this.paintMode = PAINT_NORMAL;
        this.drawtype = "a";
        break;
      }
    }
    this.updateIcon();
    return changed;
  }

  /** crayon_text_strip(): lower case, and only what a crayon can write */
  static crayonTextStrip(text: string) {
    return text.toLowerCase().replace(/[^\w!?,.=%#&+/-]/g, "");
  }

  override attack(M: Mob, user: Mob) {
    if (!this.edible || M !== user) return super.attack(M, user);
    user.toChat(`You take a bite of the ${e(this.name)}. Delicious!`);
    const eaten = this.useCharges(user, 5, false);
    // Prevents divsion by zero
    if (this.checkEmpty(user)) return;
    const fraction = Math.min(eaten / this.reagents.total, 1);
    this.reagents.reaction(M, ReagentMethod.Ingest, fraction * this.volumeMultiplier);
    const into = (M as Mob & { reagents?: Reagents | null }).reagents;
    if (into) this.reagents.transferTo(into, eaten, this.volumeMultiplier);
    // check_empty() is called during afterattack
  }

  /** Which drawing, once the randoms are rolled */
  private rollDrawing() {
    switch (this.drawtype) {
      case RandomStencil.Letter: return String.fromCharCode(rand(97, 122));
      case RandomStencil.Punctuation: return pick(PUNCTUATION);
      case RandomStencil.Symbol: return pick(SYMBOLS);
      case RandomStencil.Drawing: return pick(DRAWINGS);
      case RandomStencil.Graffiti: return pick(GRAFFITI);
      case RandomStencil.Rune: return pick(RUNES);
      case RandomStencil.Oriented: return pick(ORIENTED);
      case RandomStencil.Number: return String.fromCharCode(rand(48, 57));
      case RandomStencil.Any: return pick(ALL_DRAWABLES);
      default: return this.drawtype;
    }
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    void this.crayonAfterAttack(target, user, proximity, params ?? {});
  }

  /** The crayon's afterattack(): the charges used, which the cyborg's can bills to its cell */
  protected async crayonAfterAttack(target: Atom, user: Mob, proximity: boolean, params: Record<string, unknown>): Promise<number> {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !this.checkAllowedItems(target)) return 0;
    const istagger = user instanceof Living && user.hasTrait(Trait.Tagger);
    let cost = 1;
    if (this.paintMode === PAINT_LARGE_HORIZONTAL) cost = 5;
    if (target.isType("/obj/item/canvas")) cost = 0;
    if (user instanceof Human && istagger) cost *= 0.5;
    const chargesUsed = this.useCharges(user, cost);
    if (!chargesUsed) return 0;
    if (target.isType("/obj/effect/decal/cleanable") && target.loc) target = target.loc;
    if (!this.isValidSurface(target)) return chargesUsed;

    let drawing = this.rollDrawing();
    let temp = "rune";
    if (/^[a-zA-Z]$/.test(drawing)) temp = "letter";
    else if (/^[0-9]$/.test(drawing)) temp = "number";
    else if (PUNCTUATION.includes(drawing)) temp = "punctuation mark";
    else if (SYMBOLS.includes(drawing)) temp = "symbol";
    else if (DRAWINGS.includes(drawing)) temp = "drawing";
    else if (GRAFFITI.includes(drawing) || ORIENTED.includes(drawing)) temp = "graffiti";

    let grafRot = 0;
    if (ORIENTED.includes(drawing)) grafRot = ({ [EAST]: 90, [SOUTH]: 180, [WEST]: 270 } as Record<number, number>)[user.dir] ?? 0;

    let clickx = 0;
    let clicky = 0;
    if (params["icon-x"] !== undefined && params["icon-y"] !== undefined) {
      clickx = Math.max(-16, Math.min(16, Number(params["icon-x"]) - 16));
      clicky = Math.max(-16, Math.min(16, Number(params["icon-y"]) - 16));
    }

    if (!this.instant) user.toChat(`<span class='notice'>You start drawing a ${temp} on the\t${e(target.name)}...</span>`);
    if (this.preNoise) {
      this.audibleMessage("<span class='notice'>You hear spraying.</span>");
      user.loc?.playSound("sound/effects/spray.ogg", 5, true, 5);
    }
    // wait_time is worked out (and tripled for murals) but never used: every drawing takes five seconds
    if (!this.instant && !(await user.doAfter(50, target))) return chargesUsed;
    if (this.textBuffer.length) drawing = this.textBuffer[0];

    const affectedTurfs: Turf[] = [];
    if (this.actuallyPaints) {
      let C: CrayonDecal;
      if (this.paintMode === PAINT_NORMAL) {
        C = world.spawn<CrayonDecal>("/obj/effect/decal/cleanable/crayon", target);
        C.setup(this.paintColor, drawing, temp, grafRot);
        C.pixelX = clickx;
        C.pixelY = clicky;
        affectedTurfs.push(target);
      } else {
        const left = world.turfAt(target.x - 1, target.y, target.z);
        const right = world.turfAt(target.x + 1, target.y, target.z);
        if (!this.isValidSurface(left) || !this.isValidSurface(right)) {
          user.toChat("<span class='warning'>There isn't enough space to paint!</span>");
          return chargesUsed;
        }
        C = world.spawn<CrayonDecal>("/obj/effect/decal/cleanable/crayon", left);
        C.setup(this.paintColor, drawing, temp, grafRot, PAINT_LARGE_HORIZONTAL_ICON);
        affectedTurfs.push(left, right, target);
      }
      addHiddenprint(C, user);
      // AddComponent(/datum/component/art, 30)
      if (istagger) C.mural = true;
    }

    if (!this.instant) user.toChat(`<span class='notice'>You finish drawing the ${temp}.</span>`);
    else user.toChat(`<span class='notice'>You spray a ${temp} on the ${e(target.name)}</span>`);
    // A last letter stays in the buffer
    if (this.textBuffer.length > 1) {
      this.textBuffer = this.textBuffer.slice(1);
      updateUIs(this);
    }
    if (this.postNoise) {
      this.audibleMessage("<span class='notice'>You hear spraying.</span>");
      user.loc?.playSound("sound/effects/spray.ogg", 5, true, 5);
    }
    let fraction = Math.min(1, chargesUsed / this.reagents.maxVolume);
    if (affectedTurfs.length) fraction /= affectedTurfs.length;
    for (const t of affectedTurfs) this.reagents.reaction(t, ReagentMethod.Touch, fraction * this.volumeMultiplier);
    this.checkEmpty(user);
    return chargesUsed;
  }
}

/** The rainbow crayon picks a new colour every stroke */
export class RainbowCrayon extends Crayon {
  override type = "/obj/item/toy/crayon/rainbow";
  protected override crayonAfterAttack(target: Atom, user: Mob, proximity: boolean, params: Record<string, unknown>) {
    this.paintColor = `#${[0, 0, 0].map(() => rand(0, 255).toString(16).padStart(2, "0").toUpperCase()).join("")}`;
    return super.crayonAfterAttack(target, user, proximity, params);
  }
}

/** /obj/item/storage/crayons: seven crayons, shown on the box, and no mime, rainbow or spraycans allowed */
export class CrayonBox extends Storage {
  override type = "/obj/item/storage/crayons";
  override initialize() {
    super.initialize();
    this.storageSlots = 7;
    this.canHold = ["/obj/item/toy/crayon"];
    this.canHoldDescription = generateHoldDesc(this.canHold);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    for (const crayon of this.contents) if (crayon instanceof Crayon) o.push({ icon: "icons/obj/crayons.dmi", state: crayon.itemColor });
    return o;
  }
  override attackBy(W: Item, user: Mob) {
    if (W instanceof Crayon) {
      if (W.itemColor === "mime") {
        user.toChat("This crayon is too sad to be contained in this box.");
        return true;
      }
      if (W.itemColor === "rainbow") {
        user.toChat("This crayon is too powerful to be contained in this box.");
        return true;
      }
      if (W instanceof Spraycan) {
        user.toChat("Spraycans are not crayons.");
        return true;
      }
    }
    return super.attackBy(W, user);
  }
}

/** /obj/item/toy/crayon/spraycan */
export class Spraycan extends Crayon {
  override type = "/obj/item/toy/crayon/spraycan";

  override initialize() {
    super.initialize();
    // If default crayon red colour, pick a more fun spraycan colour
    if (!this.paintColor) this.paintColor = pick(["#DA0000", "#FF9300", "#FFF200", "#A8E61D", "#00B7EF", "#DA00FF"]);
    this.refill();
    this.updateIcon();
  }

  override isValidSurface(surface: Atom | null): surface is Turf {
    return !!surface && (surface.isType("/turf/open/floor") || surface.isType("/turf/closed/wall"));
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return true;
    if (this.hasCap) {
      this.isCapped = !this.isCapped;
      user.toChat(`<span class='notice'>The cap on ${e(this.name)} is now ${this.isCapped ? "on" : "off"}.</span>`);
      this.updateIcon();
    }
    return true;
  }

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
    if (this.actuallyPaints && user instanceof Human) {
      user.lipStyle = "spray_face";
      user.lipColor = this.paintColor ?? "";
      user.updateIcon();
    }
    const used = this.useCharges(user, 10, false);
    const fraction = Math.min(1, used / this.reagents.maxVolume);
    this.reagents.reaction(user, ReagentMethod.Vapor, fraction * this.volumeMultiplier);
    const into = (user as Mob & { reagents?: Reagents | null }).reagents;
    if (into) this.reagents.transferTo(into, used, this.volumeMultiplier);
    return SuicideDamage.Oxy;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.chargesLeft ? `It has ${this.chargesLeft} use${this.chargesLeft === 1 ? "" : "s"} left.` : "It is empty.");
    out.push(`<span class='notice'>Alt-click ${e(this.name)} to ${this.isCapped ? "take the cap off" : "put the cap on"}.</span>`);
    return out;
  }

  protected override async crayonAfterAttack(target: Atom, user: Mob, proximity: boolean, params: Record<string, unknown>): Promise<number> {
    if (!proximity) return 0;
    if (this.isCapped) {
      user.toChat("<span class='warning'>Take the cap off first!</span>");
      return 0;
    }
    if (this.checkEmpty(user)) return 0;
    if (target instanceof Carbon) {
      if (this.preNoise || this.postNoise) user.loc?.playSound("sound/effects/spray.ogg", 25, true, 5);
      const C = target;
      user.visibleMessage(`<span class='danger'>${e(user.name)} sprays ${e(this.name)} into the face of ${e(target.name)}!</span>`);
      target.toChat(`<span class='userdanger'>${e(user.name)} sprays ${e(this.name)} into your face!</span>`);
      if (C.client) {
        C.blurEyes(3);
        C.blindEyes(1);
      }
      // no eye protection? ARGH IT BURNS. Warning: don't add a stun here. It's a roundstart item with some quirks.
      if (C.flashProtection() <= 0) {
        // apply_effects(eyeblur = 5, jitter = 10)
        C.blurEyes(5);
        if (C.statusFlags & StatusFlag.CanStun && !C.hasTrait(Trait.StunImmune)) C.jitteriness = Math.max(C.jitteriness, 10);
        flashColor(C, this.paintColor ?? "", 40);
      }
      if (C instanceof Human && this.actuallyPaints) {
        C.lipStyle = "spray_face";
        C.lipColor = this.paintColor ?? "";
        C.updateIcon();
      }
      const used = this.useCharges(user, 10, false);
      const fraction = Math.min(1, used / this.reagents.maxVolume);
      this.reagents.reaction(C, ReagentMethod.Vapor, fraction * this.volumeMultiplier);
      return used;
    }
    if (target instanceof Obj) {
      if (this.actuallyPaints) {
        target.addAtomColour(this.paintColor ?? "", ColourPriority.Washable);
        if (target.isType("/obj/structure/window")) {
          if (colorHex2num(this.paintColor) < 255) target.opacity = true;
          else target.opacity = !!initial(target.type, "opacity");
        }
      }
      const used = this.useCharges(user, 2);
      const fraction = Math.min(1, used / this.reagents.maxVolume);
      this.reagents.reaction(target, ReagentMethod.Touch, fraction * this.volumeMultiplier);
      const into = (target as Obj & { reagents?: Reagents | null }).reagents;
      if (into) this.reagents.transferTo(into, used, this.volumeMultiplier);
      if (this.preNoise || this.postNoise) user.loc?.playSound("sound/effects/spray.ogg", 5, true, 5);
      user.visibleMessage(`${e(user.name)} coats ${e(target.name)} with spray paint!`, `<span class='notice'>You coat ${e(target.name)} with spray paint.</span>`);
      return used;
    }
    return super.crayonAfterAttack(target, user, proximity, params);
  }

  override updateIconState() {
    this.iconState = (this.isCapped ? this.iconCapped : this.iconUncapped) ?? this.iconState;
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.useOverlays) o.push({ icon: "icons/obj/crayons.dmi", state: this.isCapped ? "spraycan_cap_colors" : "spraycan_colors", color: this.paintColor ?? undefined });
    return o;
  }
}

/** The cyborg's spraycan: it only works for cyborgs, and every charge comes out of the cell */
export class BorgSpraycan extends Spraycan {
  override type = "/obj/item/toy/crayon/spraycan/borg";
  protected override async crayonAfterAttack(target: Atom, user: Mob, proximity: boolean, params: Record<string, unknown>): Promise<number> {
    const diff = await super.crayonAfterAttack(target, user, proximity, params);
    if (!(user instanceof Cyborg)) {
      user.toChat("<span class='notice'>How did you get this?</span>");
      this.qdel();
      return 0;
    }
    if (!diff) return diff;
    // 25 is our cost per unit of paint, making it cost 25 energy per normal tag, 50 per window, and 250 per attack
    const cost = diff * 25;
    // Cyborgs shouldn't be able to use modules without a cell. But if they do it's free.
    user.cell?.use(cost);
    return diff;
  }
}

/** /obj/item/toy/crayon/spraycan/lubecan: floors only */
export class Lubecan extends Spraycan {
  override type = "/obj/item/toy/crayon/spraycan/lubecan";
  override isValidSurface(surface: Atom | null): surface is Turf {
    return !!surface?.isType("/turf/open/floor");
  }
}

registerType("/obj/effect/decal/cleanable/crayon", CrayonDecal);
registerType("/obj/item/toy/crayon", Crayon);
registerType("/obj/item/toy/crayon/rainbow", RainbowCrayon);
registerType("/obj/item/toy/crayon/spraycan", Spraycan);
registerType("/obj/item/toy/crayon/spraycan/lubecan", Lubecan);
registerType("/obj/item/toy/crayon/spraycan/borg", BorgSpraycan);
registerType("/obj/item/storage/crayons", CrayonBox);

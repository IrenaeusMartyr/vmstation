// Boxes and fancy packs (storage/boxes.dm, storage/fancy.dm). Cardboard boxes show their illustration and fold flat
// when empty. Fancy packs (donuts, eggs, candles, cigarettes, cigars, rolling papers) come full of their spawn_type,
// open with a click in hand and show how many are left; alt-click a cigarette pack to pull one out, or click yourself
// with it to put one straight in your mouth
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { distance, type Movable, type ThrownThing } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Storage } from "./storage";
import { Human } from "../mobs/human";
import { Pinpointer } from "./gear";
import { pick, theName } from "../util";
import { prompts } from "../input";
import { CLICK_CD_MELEE } from "../../engine/mob";

const e = escapeHtml;
const pathVar = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | undefined)?.$type) ?? null;

export class Box extends Storage {
  override type = "/obj/item/storage/box";
  foldable: string | null = "/obj/item/stack/sheet/cardboard";
  illustration: string | null = "writing";
  override initialize() {
    const v = resolvedVars(this.type);
    this.foldable = "foldable" in v ? pathVar(v.foldable) : this.foldable;
    this.illustration = "illustration" in v ? ((v.illustration as string | null) ?? null) : this.illustration;
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.illustration) o.push({ icon: this.icon, state: this.illustration, layer: 0.1 });
    return o;
  }
  /** attack_self(): look inside, or fold an empty box flat */
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (!this.foldable || !typeExists(this.foldable)) return;
    if (this.contents.length) return user.toChat("<span class='warning'>You can't fold this box with items still inside!</span>");
    user.toChat(`<span class='notice'>You fold ${e(this.name)} flat.</span>`);
    this.closeStorage(user);
    const flat = world.spawn<Item>(this.foldable, user.getTurf());
    this.qdel();
    user.putInHands(flat);
  }
}

/** /obj/item/storage/box/papersack: the lunch bag. A pen draws one of four designs on an empty one, and something
 *  sharp cuts eyeholes in the plain and smiley ones for a hat */
export class PaperSack extends Box {
  override type = "/obj/item/storage/box/papersack";
  static readonly designs: Record<string, string> = {
    None: "A sack neatly crafted out of paper.",
    NanotrasenStandard: "A standard Nanotrasen paper lunch sack for loyal employees on the go.",
    SyndiSnacks: "The design on this paper sack is a remnant of the notorious 'SyndieSnacks' program.",
    Heart: "A paper sack with a heart etched onto the side.",
    SmileyFace: "A paper sack with a crude smile etched onto the side.",
  };
  design = "None";
  override updateIconState() {
    this.iconState = this.contents.length ? `${this.itemState}_closed` : this.itemState!;
  }
  /** No illustration on this one */
  override buildOverlays(): Overlay[] {
    return super.buildOverlays().filter((o) => o.state !== this.illustration);
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (!this.destroyed) this.updateIcon();
  }
  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/pen")) {
      if (this.contents.length) user.toChat(`<span class='warning'>You can't modify ${theName(e(this.name))} with items still inside!</span>`);
      else void this.drawOn(user);
      return false;
    }
    if (W.sharpness && !this.contents.length) {
      const plain = this.itemState === "paperbag_None";
      if (plain || this.itemState === "paperbag_SmileyFace") {
        user.toChat(`<span class='notice'>You cut eyeholes into ${theName(e(this.name))}${plain ? "" : " and modify the design"}.</span>`);
        world.spawn(plain ? "/obj/item/clothing/head/papersack" : "/obj/item/clothing/head/papersack/smiley", user.loc);
        this.qdel();
        return false;
      }
    }
    return super.attackBy(W, user);
  }
  private async drawOn(user: Mob) {
    const design = await prompts.choose(user, "Select a Design:", [...Object.keys(PaperSack.designs), "Cancel"]);
    if (!design || this.destroyed) return;
    if (distance(user, this) > 1) return user.toChat("<span class='warning'>You have moved too far away!</span>");
    if (design === this.design || design === "Cancel") return;
    user.toChat(`<span class='notice'>You make some modifications to ${theName(e(this.name))} using your pen.</span>`);
    this.design = design;
    this.iconState = this.itemState = `paperbag_${design}`;
    this.desc = PaperSack.designs[design];
    this.changed();
  }
}

export class FancyStorage extends Storage {
  override type = "/obj/item/storage/fancy";
  iconType = "donut";
  spawnType: string | null = null;
  fancyOpen = false;
  private filling = false;
  override initialize() {
    const v = resolvedVars(this.type);
    this.iconType = String(v.iconType ?? "donut");
    this.spawnType = pathVar(v.spawnType);
    this.fancyOpen = !!v.fancyOpen;
    super.initialize();
    this.updateIcon();
  }
  /** PopulateContents(): a full pack */
  populateContents() {
    if (!this.spawnType || !typeExists(this.spawnType)) return;
    this.filling = true;
    while (this.contents.length < this.storageSlots) world.spawn(this.spawnType, this);
    this.filling = false;
  }
  baseState() {
    return String(resolvedVars(this.type).iconState ?? this.iconState);
  }
  override updateIconState() {
    this.iconState = this.fancyOpen ? `${this.iconType}box${this.contents.length}` : `${this.iconType}box`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.fancyOpen) l.push(this.contents.length === 1 ? `There is one ${this.iconType} left.` : `There are ${this.contents.length <= 0 ? "no" : this.contents.length} ${this.iconType}s left.`);
    return l;
  }
  override attackSelf(user: Mob) {
    this.fancyOpen = !this.fancyOpen;
    this.updateIcon();
    super.attackSelf(user);
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    super.entered(thing, oldLoc);
    if (this.filling) return;
    this.fancyOpen = true;
    this.updateIcon();
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    this.fancyOpen = true;
    this.updateIcon();
  }
}

export class CandleBox extends FancyStorage {
  override type = "/obj/item/storage/fancy/candle_box";
  override attackSelf(user: Mob) {
    Storage.prototype.attackSelf.call(this, user);
  }
}

export class CigarettePack extends FancyStorage {
  override type = "/obj/item/storage/fancy/cigarettes";
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click to extract contents.</span>");
    return l;
  }
  override updateIconState() {
    const base = this.baseState();
    this.iconState = !this.contents.length ? `${base}_empty` : base;
  }
  override buildOverlays(): Overlay[] {
    if (!this.fancyOpen || !this.contents.length) return [];
    const base = this.baseState();
    const o: Overlay[] = [{ icon: this.icon, state: `${base}_open`, layer: 0.1 }];
    this.contents.forEach((c, i) => {
      const kind = c.isType("/obj/item/lighter/greyscale") ? "lighter_in" : c.isType("/obj/item/lighter") ? "zippo_in" : "cigarette";
      o.push({ icon: this.icon, state: `${kind}_${i + 1}`, layer: 0.2 + i / 100 });
    });
    return o;
  }
  firstCig() {
    return this.contents.find((c) => c.isType("/obj/item/clothing/mask/cigarette")) as Item | undefined;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Human) || user.incapacitated() || (!user.adjacent(this) && !user.holds(this))) return false;
    const cig = this.firstCig();
    if (!cig) {
      user.toChat(`<span class='notice'>There are no ${this.iconType}s left in the pack.</span>`);
      return true;
    }
    cig.forceMove(user.getTurf());
    user.putInHands(cig);
    user.toChat(`<span class='notice'>You take a ${e(cig.name)} out of the pack.</span>`);
    return true;
  }
  /** attack(): on yourself, straight into your mouth */
  override attack(target: Mob, user: Mob) {
    const cig = this.firstCig();
    if (!cig) return void user.toChat(`<span class='notice'>There are no ${this.iconType}s left in the pack.</span>`);
    if (target === user && target instanceof Human && !target.slots.wear_mask) {
      cig.forceMove(target.getTurf());
      if (target.equipToSlot(cig as never, "wear_mask")) user.toChat(`<span class='notice'>You take a ${e(cig.name)} out of the pack.</span>`);
      else cig.forceMove(this);
      return;
    }
    return super.attack(target, user);
  }
}

export class CigarCase extends CigarettePack {
  override type = "/obj/item/storage/fancy/cigarettes/cigars";
  override updateIconState() {
    const base = this.baseState();
    this.iconState = this.fancyOpen ? `${base}_open` : base;
  }
  override buildOverlays(): Overlay[] {
    if (!this.fancyOpen) return [];
    return this.contents.filter((c) => c.isType("/obj/item/clothing/mask/cigarette/cigar")).map((c, i) => ({ icon: this.icon, state: `${String((c as Item & { iconOff?: string }).iconOff ?? "cigaroff")}_${i + 1}`, layer: 0.2 + i / 100 }));
  }
}

export class RollingPapers extends FancyStorage {
  override type = "/obj/item/storage/fancy/rollingpapers";
  override updateIconState() {
    this.iconState = this.baseState();
  }
  override buildOverlays(): Overlay[] {
    return this.contents.length ? [] : [{ icon: this.icon, state: `${this.baseState()}_empty`, layer: 0.1 }];
  }
}

// ---- boxes whose PopulateContents spawn from a var ----
export class MonkeyCubeBox extends Box {
  override type = "/obj/item/storage/box/monkeycubes";
  populateContents() {
    const cube = pathVar(resolvedVars(this.type).cubeType) ?? "/obj/item/reagent_containers/food/snacks/monkeycube";
    for (let i = 0; i < 5; i++) world.spawn(cube, this);
  }
}
export class CyberImplantBox extends Box {
  override type = "/obj/item/storage/box/cyber_implants";
  populateContents() {
    const v = resolvedVars(this.type);
    const boxed = (Array.isArray(v.boxed) ? v.boxed : []).map(pathVar).filter((x): x is string => !!x && typeExists(x));
    const amount = Number(v.amount ?? 5);
    while (boxed.length && this.contents.length <= amount) world.spawn(pick(boxed), this);
  }
}
/** A pair of pinpointers that point at each other */
export class PairPinpointer extends Pinpointer {
  override type = "/obj/item/pinpointer/pair";
  otherPair: Pinpointer | null = null;
  override scanForTarget() {
    this.tracked = this.otherPair && !this.otherPair.destroyed ? this.otherPair : null;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.active && this.tracked) {
      let a = this.tracked.loc;
      while (a && !(a as Mob).isMob?.()) a = a.loc;
      if (a) l.push(`Its pair is being held by ${e(a.name)}.`);
    }
    return l;
  }
}
/** /obj/item/storage/box/hug: hugged rather than folded flat */
export class HugBox extends Box {
  override type = "/obj/item/storage/box/hug";
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    user.changeNextMove(CLICK_CD_MELEE);
    this.playSound("rustle", 50, true, -5);
    user.visibleMessage(`<span class='notice'>${e(user.name)} hugs ${e(this.name)}.</span>`, `<span class='notice'>You hug ${e(this.name)}.</span>`);
  }
}
registerType("/obj/item/storage/box/hug", HugBox);

export class PinpointerPairBox extends Box {
  override type = "/obj/item/storage/box/pinpointer_pairs";
  populateContents() {
    const [a, b] = this.contents.filter((I): I is PairPinpointer => I instanceof PairPinpointer);
    a.otherPair = b;
    b.otherPair = a;
  }
}

/** Toolboxes: one latch, sometimes two, very rarely three */
export class Toolbox extends Storage {
  override type = "/obj/item/storage/toolbox";
  latches = "single_latch";
  hasLatches = true;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.hasLatches = v.hasLatches !== false && v.hasLatches !== 0;
    if (this.hasLatches && Math.random() < 0.1) this.latches = Math.random() < 0.01 ? "triple_latch" : "double_latch";
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.hasLatches) o.push({ icon: this.icon, state: this.latches, layer: 0.1 });
    return o;
  }
}

/** /obj/item/storage/toolbox/mechanical/old/clean: the more telecrystals inside, the harder it hits */
export class CleanToolbox extends Toolbox {
  override type = "/obj/item/storage/toolbox/mechanical/old/clean";

  /** calc_damage() */
  calcDamage() {
    let power = 0;
    for (const TC of this.getAllContents()) if (TC.isType("/obj/item/stack/telecrystal")) power += (TC as Item & { amount: number }).amount;
    this.force = 19 + power;
    this.throwforce = 22 + power;
  }

  override attack(target: Mob, user: Mob): unknown {
    this.calcDamage();
    return super.attack(target, user);
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    this.calcDamage();
    return super.throwImpact(hitAtom, TT);
  }
}

registerType("/obj/item/storage/toolbox", Toolbox);
registerType("/obj/item/storage/toolbox/mechanical/old/clean", CleanToolbox);
/** /obj/item/storage/box/ingredients: what a chef is sent, named after its theme */
class IngredientsBox extends Box {
  override type = "/obj/item/storage/box/ingredients";
  themeName: string | null = null;
  override initialize() {
    super.initialize();
    if (!this.themeName) return;
    this.name = `${this.name} (${this.themeName})`;
    this.desc = `A box containing supplementary ingredients for the aspiring chef. The box's theme is '${this.themeName}'.`;
    this.itemState = "syringe_kit";
  }
}

registerType("/obj/item/storage/box", Box);
registerType("/obj/item/storage/box/ingredients", IngredientsBox);
registerType("/obj/item/storage/box/papersack", PaperSack);
registerType("/obj/item/storage/box/monkeycubes", MonkeyCubeBox);
registerType("/obj/item/storage/box/cyber_implants", CyberImplantBox);
registerType("/obj/item/pinpointer/pair", PairPinpointer);
registerType("/obj/item/storage/box/pinpointer_pairs", PinpointerPairBox);
registerType("/obj/item/storage/fancy", FancyStorage);
registerType("/obj/item/storage/fancy/candle_box", CandleBox);
registerType("/obj/item/storage/fancy/cigarettes", CigarettePack);
registerType("/obj/item/storage/fancy/cigarettes/cigars", CigarCase);
registerType("/obj/item/storage/fancy/rollingpapers", RollingPapers);

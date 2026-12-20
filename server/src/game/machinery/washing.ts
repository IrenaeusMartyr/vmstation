// The washing machine (machinery/washing_machine.dm): up to five things in, shut the door, alt-click for a twenty
// second wash. Everything inside is cleaned and given machine_wash(): crayons, stamps, rainbow flowers and bluespace
// crystals dye what they're washed with, hides come out wet leather, and corgis come out in pieces.
import { world } from "../../engine/world";
import { ColourPriority, escapeHtml, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { CANT_UNFASTEN } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { TimerFlag } from "../../engine/datum";
import { subtypesOf, initial } from "../../engine/typetree";
import { PROCESS_KILL } from "../../controllers/master";
import { SSfastprocess } from "../../controllers/subsystems";
import { CARDINALS } from "@vmstation/shared";
import { Machinery } from "./machinery";
import { Living } from "../mobs/living";
import { OrangeShoes } from "../items/shoes";
import { Under } from "../items/uniforms";
import { Crayon } from "../items/crayons";
import { newStack } from "../items/items";
import { addFingerprint } from "../forensics";
import { CLEAN_STRENGTH_BLOOD } from "../cleaning_defines";
import { pick, prob, rand } from "../util";

/** CLEAN_STRENGTH_BLOOD */
/** What dyes the wash */
const COLOR_SOURCES = ["/obj/item/toy/crayon", "/obj/item/stamp", "/obj/item/reagent_containers/food/snacks/grown/rainbow_flower", "/obj/item/stack/ore/bluespace_crystal"];
const RAINBOW_FLOWER = "/obj/item/reagent_containers/food/snacks/grown/rainbow_flower";
const FIVE_MINUTES = 300000;

type Coloured = Item & { itemColor?: string | null };

/** typesof(): the type and its subtypes */
const typesOf = (base: string) => [base, ...subtypesOf(base)];

/** The washing machine's dye's item_color */
function washColorOf(WM: WashingMachine): string | null {
  const C = WM.colorSource;
  if (!C) return null;
  if (C instanceof Crayon) return C.itemColor;
  return (C as Coloured).itemColor ?? (initial<string>(C.type, "itemColor") ?? null);
}

/** The crayon's paint or the rainbow flower's colour, for the dyed scarves, beanies and paper */
function dyeTint(WM: WashingMachine): string | null {
  const C = WM.colorSource;
  if (C instanceof Crayon) return C.paintColor;
  if (C?.isType(RAINBOW_FLOWER)) return C.color;
  return null;
}

/** Finds the first type of a family whose initial item_color is the wash colour and takes on its look */
function dyeAs(I: Coloured, family: string, washColor: string, itemState: boolean) {
  for (const T of typesOf(family)) {
    if (washColor !== initial<string>(T, "itemColor")) continue;
    if (itemState) I.itemState = (initial<string>(T, "itemState") as string | null) ?? null;
    I.iconState = String(initial(T, "iconState") ?? I.iconState);
    I.itemColor = washColor;
    I.name = String(initial(T, "name") ?? I.name);
    I.desc = "The colors are a bit dodgy.";
    I.updateIcon();
    return;
  }
}

/** jumpsuit_wash(): a coloured jumpsuit, or failing that a departmental one, of the wash colour */
function jumpsuitWash(U: Under & Coloured, WM: WashingMachine) {
  const washColor = washColorOf(WM);
  if (!WM.colorSource) return;
  const T = typesOf("/obj/item/clothing/under/color").find((t) => washColor === initial<string>(t, "itemColor")) ?? typesOf("/obj/item/clothing/under/rank").find((t) => washColor === initial<string>(t, "itemColor"));
  if (!T) return;
  U.itemState = (initial<string>(T, "itemState") as string | null) ?? null;
  U.iconState = String(initial(T, "iconState") ?? U.iconState);
  U.itemColor = washColor;
  U.name = String(initial(T, "name") ?? U.name);
  U.dodgyColours = true;
  const canAdjust = initial(T, "canAdjust");
  U.canAdjust = canAdjust !== false && canAdjust !== 0;
  // we deadjust the uniform if it's now unadjustable
  if (!U.canAdjust && U.adjusted) U.toggleJumpsuitAdjust();
  U.updateIcon();
}

/** The dyed scarf and beanie: the crayon's paint or the flower's colour */
function dyeWashable(I: Item, WM: WashingMachine, what: string) {
  if (!WM.colorSource) return;
  const tint = dyeTint(WM);
  if (tint) I.addAtomColour(tint, ColourPriority.Washable);
  I.name = `dyed ${what}`;
  I.desc = "The colors are a bit dodgy.";
}

/** machine_wash(): what happens to each thing washed in the machine, most specific type first */
const MACHINE_WASH: [string, (AM: Atom, WM: WashingMachine) => void][] = [
  ["/obj/item/stack/sheet/hairlesshide", (AM) => {
    newStack("/obj/item/stack/sheet/wetleather", AM.loc, (AM as Item & { amount: number }).amount);
    AM.qdel();
  }],
  ["/obj/item/clothing/suit/hooded/ian_costume", (AM) => {
    world.spawn("/obj/item/reagent_containers/food/snacks/meat/slab/corgi", AM.loc);
    AM.qdel();
  }],
  ["/obj/item/paper", (AM, WM) => {
    const tint = dyeTint(WM);
    if (tint) (AM as Item).addAtomColour(tint, ColourPriority.Washable);
  }],
  ["/mob/living/simple_animal/pet/dog/corgi", (AM, WM) => {
    WM.bloodyMess = true;
    (AM as Living).gib();
  }],
  ["/obj/item/clothing/under/color", (AM, WM) => {
    launder(AM as Under);
    jumpsuitWash(AM as Under, WM);
  }],
  ["/obj/item/clothing/under/rank", (AM, WM) => {
    launder(AM as Under);
    jumpsuitWash(AM as Under, WM);
  }],
  ["/obj/item/clothing/under", (AM) => launder(AM as Under)],
  ["/obj/item/storage/belt/fannypack", (AM, WM) => {
    const c = washColorOf(WM);
    if (WM.colorSource && c) dyeAs(AM as Coloured, "/obj/item/storage/belt/fannypack", c, true);
  }],
  ["/obj/item/clothing/gloves/color", (AM, WM) => {
    const c = washColorOf(WM);
    if (WM.colorSource && c) dyeAs(AM as Coloured, "/obj/item/clothing/gloves/color", c, true);
  }],
  ["/obj/item/clothing/shoes/sneakers", (AM, WM) => {
    if (AM instanceof OrangeShoes && AM.chained) {
      AM.chained = 0;
      AM.slowdown = 0;
      world.spawn("/obj/item/restraints/handcuffs", AM.loc);
    }
    const c = washColorOf(WM);
    if (WM.colorSource && c) dyeAs(AM as Coloured, "/obj/item/clothing/shoes/sneakers", c, false);
  }],
  ["/obj/item/bedsheet", (AM, WM) => {
    const c = washColorOf(WM);
    if (WM.colorSource && c) dyeAs(AM as Coloured, "/obj/item/bedsheet", c, false);
  }],
  ["/obj/item/clothing/neck/scarf", (AM, WM) => dyeWashable(AM as Item, WM, "scarf")],
  ["/obj/item/clothing/head/beanie", (AM, WM) => dyeWashable(AM as Item, WM, "beanie")],
];

/** /obj/item/clothing/under/machine_wash(): fresh for five minutes */
function launder(U: Under) {
  U.freshlyLaundered = true;
  U.addTimer(() => void (U.freshlyLaundered = false), FIVE_MINUTES, TimerFlag.Unique | TimerFlag.Override, "freshly_laundered");
}

export class WashingMachine extends Machinery {
  override type = "/obj/machinery/washing_machine";
  override stateOpen = true;
  busy = false;
  bloodyMess = false;
  colorSource: Item | null = null;
  maxWashCapacity = 5;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click it to start a wash cycle.</span>");
    return l;
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, !user.isType("/mob/living/silicon"))) return false;
    if (this.busy) return true;
    if (this.stateOpen) return user.toChat("<span class='notice'>Close the door first</span>"), true;
    if (this.bloodyMess) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be cleaned up first.</span>`), true;
    this.busy = true;
    this.updateIcon();
    this.addTimer(() => this.washCycle(), 20000);
    SSfastprocess.processing.add(this);
    return true;
  }

  /** process(): it shakes about while washing, and walks off now and then unanchored */
  override process(_seconds: number) {
    if (!this.busy) {
      world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, ms: 200 }] }, this);
      return PROCESS_KILL;
    }
    if (this.anchored) {
      if (prob(5)) world.fx({ kind: "animate", id: this.id, offsets: [{ px: rand(-1, 1), py: rand(0, 1), ms: 100 }, { px: 0, py: 0, ms: 100 }] }, this);
    } else {
      if (prob(1)) this.step(pick(CARDINALS));
      world.fx({ kind: "animate", id: this.id, offsets: [{ px: rand(-3, 3), py: rand(-1, 3), ms: 200 }] }, this);
    }
    return undefined;
  }

  /** clean_blood(): a cleaning gets the blood out, unless it's running */
  cleanBlood() {
    if (this.busy) return;
    this.bloodyMess = false;
    this.updateIcon();
  }

  /** wash_cycle() */
  washCycle() {
    for (const AM of [...this.contents]) {
      world.events.emit("cleanAct", AM, CLEAN_STRENGTH_BLOOD);
      MACHINE_WASH.find(([t]) => AM.isType(t))?.[1](AM, this);
    }
    this.busy = false;
    if (this.colorSource) {
      this.colorSource.qdel();
      this.colorSource = null;
    }
    this.updateIcon();
  }

  relaymove(user: Mob) {
    this.containerResist(user as Living);
  }

  containerResist(user: Living) {
    if (this.busy) return;
    addFingerprint(this, user);
    this.openMachine();
  }

  override updateIconState() {
    if (this.busy) this.iconState = `wm_running_${this.bloodyMess ? 1 : 0}`;
    else if (this.bloodyMess) this.iconState = `wm_${this.stateOpen ? 1 : 0}_blood`;
    else this.iconState = `wm_${this.stateOpen ? 1 : 0}_${this.contents.length ? 1 : 0}`;
  }

  override buildOverlays(): Overlay[] {
    return this.panelOpen ? [{ icon: this.icon, state: "wm_panel" }] : [];
  }

  /** The tools go through attackby() */
  override screwdriverAct(): boolean {
    return false;
  }
  override wrenchAct(): boolean {
    return false;
  }

  /** attackby(): bolting it down with the panel open, the panel, and on any intent but harm, loading it */
  override async attackBy(W: Item, user: Mob) {
    if (this.panelOpen && !this.busy && (await this.defaultUnfastenWrench(user, W)) !== CANT_UNFASTEN) return true;
    if (this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, W)) {
      this.updateIcon();
      return true;
    }
    if (user.intent === Intent.Harm) return super.attackBy(W, user);
    if (!this.stateOpen) return user.toChat("<span class='warning'>Open the door first!</span>"), true;
    if (this.bloodyMess) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be cleaned up first.</span>`), true;
    if (this.contents.length >= this.maxWashCapacity) return user.toChat("<span class='warning'>The washing machine is full!</span>"), true;
    if (!user.transferItemTo(W, this)) return user.toChat(`<span class='warning'>The ${escapeHtml(W.name)} is stuck to your hand, you cannot put it in the washing machine!</span>`), true;
    if (COLOR_SOURCES.some((p) => W.isType(p))) this.colorSource = W;
    this.updateIcon();
    return true;
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.busy) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is busy.</span>`), true;
    const L = user.pulling;
    if (L instanceof Living && user.intent === Intent.Grab) {
      if (L.buckledTo || L.buckledMobs.length) return true;
      if (this.stateOpen && L.isType("/mob/living/simple_animal/pet/dog/corgi")) {
        L.forceMove(this);
        this.updateIcon();
      }
      return true;
    }
    if (!this.stateOpen) this.openMachine();
    else {
      // close the door
      this.stateOpen = false;
      this.updateIcon();
    }
    return true;
  }

  override deconstruct(_disassembled = true) {
    newStack("/obj/item/stack/sheet/metal", this.getTurf(), 2);
    this.qdel();
  }

  /** open_machine(): it stays dense with the door open */
  override openMachine(drop = true) {
    super.openMachine(drop);
    this.density = true;
    this.colorSource = null;
  }
}

registerType("/obj/machinery/washing_machine", WashingMachine);
world.events.on("cleanAct", (A: Atom) => {
  if (A instanceof WashingMachine) A.cleanBlood();
});

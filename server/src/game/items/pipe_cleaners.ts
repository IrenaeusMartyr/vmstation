// Pipe cleaners and the rapid pipe cleaner layer (modules/power/pipecleaners.dm, objects/items/RCL.dm): the old cabling
// without its power, kept for wire art. A coil lays a stub from the middle of a tile to one edge; joining a second to it
// makes a length from edge to edge. The RCL holds three coils and lays a trail behind whoever holds it in both hands,
// or pieces picked from its wiring menu
import { dirTo, turnAround } from "@vmstation/shared";
import { ColourPriority, escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { Living } from "../mobs/living";
import { getDist } from "../mobs/guardian/guardian";
import { Structure } from "../objects/structures";
import { PersistentRadialMenu, type RadialChoice } from "../radial";
import { pick, prob, rand } from "../util";
import { TwoHanded } from "./gear";
import { newStack, Stack } from "./items";

/** GLOB.pipe_cleaner_colors */
export const PIPE_CLEANER_COLORS: Readonly<Record<string, string>> = {
  yellow: "#ffff00",
  green: "#00aa00",
  blue: "#1919c8",
  pink: "#ff3cc8",
  orange: "#ff8000",
  cyan: "#00ffff",
  white: "#ffffff",
  red: "#ff0000",
};
const colourOf = (colour: string | null) => {
  const c = colour || pick(Object.keys(PIPE_CLEANER_COLORS));
  return PIPE_CLEANER_COLORS[c] ?? c;
};
/** The order the cyborg's coil and the RCL offer them in */
const COLOUR_ORDER = ["red", "yellow", "green", "blue", "pink", "orange", "cyan", "white"];

const COIL = "/obj/item/stack/pipe_cleaner_coil";
const FULL_COIL = 30;
/** STAGE_FIVE */
const STAGE_FIVE = 9;

/** /obj/structure/pipe_cleaner: d1 is 0 for a stub from the middle of the tile, or the lower of the two directions */
export class PipeCleaner extends Structure {
  override type = "/obj/structure/pipe_cleaner";
  d1 = 0;
  d2 = 1;
  pipeCleanerColor: string | null = "red";
  /** What comes off when it's pulled up */
  stored: PipeCleanerCoil | null = null;

  override initialize() {
    super.initialize();
    // d1 and d2 follow the icon state it was mapped with
    const [d1, d2] = this.iconState.split("-").map(Number);
    this.d1 = d1;
    this.d2 = d2;
    this.pipeCleanerColor = colourOf(this.pipeCleanerColor);
    this.stored = world.spawn<PipeCleanerCoil>(COIL, null, { amount: this.d1 ? 2 : 1, itemColor: this.pipeCleanerColor });
    this.updateIcon();
  }
  override destroy() {
    this.stored?.qdel();
    this.stored = null;
    super.destroy();
  }
  override deconstruct() {
    const T = this.getTurf();
    if (T && this.stored) {
      this.stored.forceMove(T);
      this.stored = null;
    }
    this.qdel();
  }
  override updateIconState() {
    this.iconState = `${this.d1}-${this.d2}`;
    if (this.pipeCleanerColor) this.addAtomColour(this.pipeCleanerColor, ColourPriority.Fixed);
  }
  /** update_stored() */
  updateStored(length: number, colour: string) {
    if (!this.stored) return;
    this.stored.amount = length;
    this.stored.itemColor = colour;
    this.stored.updateIcon();
  }
  /** handlecable() */
  override attackBy(W: Item, user: Mob): boolean {
    if (W.isTool("wirecutter")) {
      this.cut(user);
      return true;
    }
    if (W instanceof PipeCleanerCoil) {
      if (W.getAmount() < 1) {
        user.toChat("<span class='warning'>Not enough pipe cleaner!</span>");
        return true;
      }
      W.join(this, user);
    }
    addFingerprint(this, user);
    return true;
  }
  /** cut_pipe_cleaner() */
  cut(user: Mob) {
    user.visibleMessage(`${e(user.name)} pulls up the pipe cleaner.`, "<span class='notice'>You pull up the pipe cleaner.</span>");
    if (this.stored) addFingerprint(this.stored, user);
    const T = this.getTurf();
    investigateLog(this, `was pulled up by ${keyName(user)} in ${e(T?.area.name ?? "")} (${this.x},${this.y},${this.z})`, InvestigateSubject.Wires);
    this.deconstruct();
  }
  override altClick(user: Mob) {
    if (user instanceof Living && user.canUseTopic(this, true)) this.cut(user);
  }
  override singularityPull(S: Atom, currentSize: number) {
    super.singularityPull(S, currentSize);
    if (currentSize >= STAGE_FIVE) this.deconstruct();
  }
}

/** /obj/item/stack/pipe_cleaner_coil */
export class PipeCleanerCoil extends Stack {
  override type = COIL;
  /** item_color: the name of one of the colours, or the colour itself */
  itemColor: string | null = "red";

  override initialize() {
    // /cut has no amount of its own
    if (!this.amount) this.amount = rand(1, 2);
    super.initialize();
    this.itemColor = colourOf(this.itemColor);
    this.pixelX = rand(-2, 2);
    this.pixelY = rand(-2, 2);
    this.updateIcon();
  }
  override updateIconState() {
    const few = this.amount < 3;
    this.iconState = `${String(initial(this.type, "itemState"))}${few ? this.amount : ""}`;
    this.name = `pipe cleaner ${few ? "piece" : "coil"}`;
    if (this.itemColor) this.addAtomColour(colourOf(this.itemColor), ColourPriority.Fixed);
  }
  /** One taken off keeps the coil's colour */
  override changeStack(user: Mob | null, amount: number): Stack | null {
    const F = super.changeStack(user, amount);
    if (F instanceof PipeCleanerCoil) {
      F.itemColor = this.itemColor;
      F.updateIcon();
    }
    return F;
  }
  /** cyborg/attack_self(): the colour it's laid in */
  override attackSelf(user: Mob) {
    if (!this.isType(`${COIL}/cyborg`)) return super.attackSelf(user);
    void prompts.choose(user, "Pick a pipe cleaner color.", COLOUR_ORDER).then((colour) => {
      if (!colour || this.destroyed) return;
      this.itemColor = colour;
      this.updateIcon();
    });
  }

  /** The coil used on a turf: onto the first stub there, or a stub of its own */
  layPipeCleaner(T: Turf, user: Mob): void {
    const stub = T.contents.find((c): c is PipeCleaner => c instanceof PipeCleaner && (!c.d1 || !c.d2));
    if (stub) stub.attackBy(this, user);
    else this.placeTurf(T, user);
  }

  /** get_new_pipe_cleaner() */
  private makeStub(T: Turf, user: Mob, d2: number): PipeCleaner {
    const C = world.spawn<PipeCleaner>("/obj/structure/pipe_cleaner", T, { pipeCleanerColor: this.itemColor, iconState: `0-${d2}` });
    addFingerprint(C, user);
    this.use(1);
    return C;
  }

  /** place_turf(): a stub on the turf, towards the user (or the way they face, on their own tile) if not told which way */
  placeTurf(T: Turf | null, user: Mob, direction?: number): PipeCleaner | null {
    if (!user.loc?.isTurf()) return null;
    const refuse = (why: string) => {
      user.toChat(`<span class='warning'>${why}</span>`);
      return null;
    };
    if (!T?.canHaveCabling()) return refuse("You can only lay pipe cleaners on a solid floor!");
    if (this.getAmount() < 1) return refuse("There is no pipe cleaner left!");
    if (getDist(T, user) > 1) return refuse("You can't lay pipe cleaner at a place that far away!");
    const dir = direction || (user.loc === T ? user.dir : dirTo(T.x, T.y, user.x, user.y));
    if (T.contents.some((c) => c instanceof PipeCleaner && c.d2 === dir && c.d1 === 0)) return refuse("There's already a pipe leaner at that position!");
    return this.makeStub(T, user, dir);
  }

  /** pipe_cleaner_join(): used on a pipe cleaner already down (or a turf with a stub): carry one that points at the user
   *  on onto their tile, or make a stub into a full length */
  join(C: PipeCleaner, user: Mob, showError = true, direction?: number): void {
    const U = user.loc;
    const T = C.loc;
    if (!(U instanceof Turf) || !(T instanceof Turf)) return;
    const refuse = (why: string) => {
      if (showError) user.toChat(`<span class='warning'>${why}</span>`);
    };
    if (getDist(C, user) > 1) return void user.toChat("<span class='warning'>You can't lay pipe cleaner at a place that far away!</span>");
    // On their own tile it goes the way they face
    if (U === T && !direction) return void this.placeTurf(T, user);
    const dir = direction || dirTo(C.x, C.y, user.x, user.y);
    if (!direction && (C.d1 === dir || C.d2 === dir)) {
      if (!U.canHaveCabling()) return refuse("You can only lay pipe cleaners on catwalks and plating!");
      const back = turnAround(dir);
      if (U.contents.some((c) => c instanceof PipeCleaner && (c.d1 === back || c.d2 === back))) return refuse("There's already a pipe cleaner at that position!");
      this.makeStub(U, user, back);
      return;
    }
    if (C.d1 !== 0) return;
    const [low, high] = C.d2 > dir ? [dir, C.d2] : [C.d2, dir];
    if (T.contents.some((c) => c instanceof PipeCleaner && c !== C && ((c.d1 === low && c.d2 === high) || (c.d1 === high && c.d2 === low)))) return refuse("There's already a pipe cleaner at that position!");
    C.d1 = low;
    C.d2 = high;
    if (this.itemColor) C.updateStored(2, this.itemColor);
    addFingerprint(C, user);
    C.updateIcon();
    this.use(1);
  }
}

/** The RCL's directions in the order its menu shows them */
const WIRE_DIRS = [1, 5, 4, 6, 2, 10, 8, 9];
const MENU_RADIUS = 42;

/** /obj/item/twohanded/rcl */
export class RapidPipeCleanerLayer extends TwoHanded {
  override type = "/obj/item/twohanded/rcl";
  /** The stub the trail goes on from */
  last: PipeCleaner | null = null;
  loaded: PipeCleanerCoil | null = null;
  maxAmount = 90;
  /** Laying as its holder walks */
  active = false;
  currentColorIndex = 0;
  ghetto = false;
  private menu: PersistentRadialMenu | null = null;
  private followed: Mob | null = null;

  override initialize() {
    super.initialize();
    this.currentColorIndex = 0;
    if (this.isType("/obj/item/twohanded/rcl/pre_loaded")) {
      this.loaded = newStack<PipeCleanerCoil>(COIL, this, undefined, false);
      this.loaded.maxAmount = this.maxAmount;
      this.loaded.amount = this.maxAmount;
    }
    this.updateIcon();
  }
  override destroy() {
    this.loaded?.qdel();
    this.loaded = null;
    this.last = null;
    this.hook(null);
    this.closeMenu();
    super.destroy();
  }

  private get colour() {
    return COLOUR_ORDER[this.currentColorIndex];
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.loaded) l.push(`<span class='info'>It contains ${this.loaded.amount}/${this.maxAmount} pipe cleaners.</span>`);
    return l;
  }
  override updateIconState() {
    const n = this.loaded?.amount ?? 0;
    if (this.ghetto) {
      this.iconState = this.loaded ? "rclg-1" : "rclg-0";
      this.itemState = !this.loaded ? "rclg-0" : n ? "rcl" : "rclg-1";
      return;
    }
    this.iconState = n > 60 ? "rcl-30" : n > 30 ? "rcl-20" : n ? "rcl-10" : "rcl-0";
    this.itemState = n ? "rcl" : "rcl-0";
  }

  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (W instanceof PipeCleanerCoil) {
      if (!this.loaded) {
        if (!user.transferItemTo(W, this)) {
          user.toChat(`<span class='warning'>${e(this.name)} is stuck to your hand!</span>`);
          return true;
        }
        this.loaded = W;
        // We store a lot
        W.maxAmount = this.maxAmount;
        return true;
      }
      if (this.loaded.amount >= this.maxAmount) return true;
      const n = Math.min(this.maxAmount - this.loaded.amount, W.amount);
      W.use(n);
      this.loaded.amount += n;
      this.updateIcon();
      user.toChat(`<span class='notice'>You add the pipe cleaners to ${e(this.name)}. It now contains ${this.loaded.amount}.</span>`);
      return true;
    }
    if (W.isTool("screwdriver")) {
      if (this.loaded) this.unload(user, this.loaded);
      return true;
    }
    return super.attackBy(W, user);
  }

  /** The screws out: full coils (and any odd length) at the user's feet, the last in their hands. A makeshift one may
   *  fall apart instead */
  private unload(user: Mob, coil: PipeCleanerCoil) {
    const fallsApart = this.ghetto && prob(10);
    user.toChat(fallsApart ? "<span class='warning'>You attempt to loosen the securing screws on the side, but it falls apart!</span>" : "<span class='notice'>You loosen the securing screws on the side, allowing you to lower the guiding edge and retrieve the wires.</span>");
    while (coil.amount > FULL_COIL) {
      const n = coil.amount % FULL_COIL || FULL_COIL;
      coil.use(n);
      newStack(COIL, user.getTurf(), n);
    }
    if (fallsApart) return this.qdel();
    coil.maxAmount = Number(initial(coil.type, "maxAmount"));
    this.loaded = null;
    if (!user.putInHands(coil)) coil.forceMove(user.getTurf());
    this.updateIcon();
  }

  /** is_empty(): an empty one lets go of its other hand */
  private isEmpty(user: Mob, loud = true): boolean {
    this.updateIcon();
    if (this.loaded && !this.loaded.destroyed && this.loaded.amount) return false;
    if (loud) user.toChat(`<span class='notice'>The last of the pipe cleaners unreel from ${e(this.name)}.</span>`);
    this.loaded?.qdel();
    this.loaded = null;
    this.closeMenu();
    this.unwield(user);
    this.active = this.wielded;
    this.updateIcon();
    return true;
  }

  // ---- laying as the holder moves ----

  override pickup(user: Mob) {
    super.pickup(user);
    this.hook(user);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.active = this.wielded;
    this.hook(null);
    this.last = null;
    this.closeMenu();
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    this.active = this.wielded;
    if (!this.active) this.last = null;
    else this.last ??= user.getTurf()?.contents.find((c): c is PipeCleaner => c instanceof PipeCleaner && (!c.d1 || !c.d2)) ?? null;
  }
  /** getMobhook(): the steps of whoever picked it up */
  private hook(user: Mob | null) {
    if (this.followed === user) return;
    if (this.followed) world.events.off("movableMoved", this.onMoved);
    this.followed = user;
    if (user) world.events.on("movableMoved", this.onMoved);
  }
  /** trigger() */
  private readonly onMoved = (who: Movable) => {
    const user = this.followed;
    if (!user || who !== user) return;
    if (this.active) this.lay(user);
    if (this.menu) this.updateMenu(user);
  };

  /** layCable() */
  private lay(user: Mob): void {
    if (!user.loc?.isTurf()) return;
    if (this.isEmpty(user, false)) return void user.toChat(`<span class='warning'>The ${e(this.name)} is empty!</span>`);
    // It has to be started again by hand
    if (this.ghetto && prob(2)) {
      user.toChat(`<span class='warning'>${e(this.name)}'s wires jam!</span>`);
      this.active = false;
      return;
    }
    const coil = this.loaded!;
    const last = this.last?.destroyed ? null : this.last;
    this.last = null;
    if (last && getDist(last, user) === 1) {
      const T = user.getTurf()!;
      if (T.intact || !T.canHaveCabling()) return;
      // Walked back the way the stub points: the one way it can't be finished
      if (dirTo(last.x, last.y, user.x, user.y) === last.d2) return;
      coil.join(last, user, false);
      if (this.isEmpty(user)) return;
    }
    coil.itemColor = this.colour;
    this.last = coil.placeTurf(this.getTurf(), user, turnAround(user.dir));
    this.isEmpty(user);
  }

  /** turf/handleRCL(): used on a floor, it lays there as a coil would */
  layPipeCleaner(T: Turf, user: Mob): void {
    if (!this.loaded) return;
    const stub = T.contents.find((c): c is PipeCleaner => c instanceof PipeCleaner && (!c.d1 || !c.d2));
    if (stub) return void stub.attackBy(this, user);
    this.loaded.placeTurf(T, user);
    if (this.menu) this.updateMenu(user);
    this.isEmpty(user);
  }

  // ---- the wiring menu ----

  /** findLinkingCable(): a stub of the same colour underfoot */
  private linkingStub(user: Mob): PipeCleaner | null {
    const T = user.loc;
    if (!(T instanceof Turf) || T.intact || !T.canHaveCabling()) return null;
    return T.contents.find((c): c is PipeCleaner => c instanceof PipeCleaner && c.pipeCleanerColor === PIPE_CLEANER_COLORS[this.colour] && c.d1 === 0) ?? null;
  }
  /** wiringGuiGenerateChoices() */
  private menuChoices(user: Mob): RadialChoice[] {
    const from = this.linkingStub(user)?.d2 ?? 0;
    return WIRE_DIRS.map((dir) => ({
      key: String(dir),
      // They can't loop back on themselves
      image: [{ icon: "icons/mob/radial", state: `cable_${from === dir ? "invalid" : `${Math.min(from, dir)}-${Math.max(from, dir)}`}`, color: PIPE_CLEANER_COLORS[this.colour] }],
    }));
  }
  private updateMenu(user: Mob) {
    this.menu?.changeChoices(this.menuChoices(user));
  }
  private closeMenu() {
    this.menu?.close();
    this.menu = null;
  }
  /** wiringGuiReact() */
  private pickDirection(user: Mob, choice: string | null): void {
    if (choice === null) return this.closeMenu();
    const dir = Number(choice);
    if (!user.loc?.isTurf()) return;
    if (this.isEmpty(user, false)) return void user.toChat(`<span class='warning'>The ${e(this.name)} is empty!</span>`);
    const T = user.getTurf()!;
    if (T.intact || !T.canHaveCabling()) return;
    const coil = this.loaded!;
    coil.itemColor = this.colour;
    const stub = this.linkingStub(user);
    if (!stub) this.last = coil.placeTurf(this.getTurf(), user, dir);
    else if (dir !== stub.d2) {
      coil.join(stub, user, false, dir);
      this.last = null;
    }
    this.isEmpty(user);
    this.updateMenu(user);
  }

  uiActionClick(user: Mob, action: { actionType?: string }) {
    if (action.actionType === "/datum/action/item_action/rcl_col") {
      this.currentColorIndex = (this.currentColorIndex + 1) % COLOUR_ORDER.length;
      user.toChat(`Color changed to ${this.colour}!`);
      if (this.loaded) this.loaded.itemColor = this.colour;
      if (this.menu) this.updateMenu(user);
    } else if (this.menu) this.closeMenu();
    else this.menu = new PersistentRadialMenu(user, this, this.menuChoices(user), (choice) => this.pickDirection(user, choice), MENU_RADIUS);
  }
}

registerType("/obj/structure/pipe_cleaner", PipeCleaner);
registerType(COIL, PipeCleanerCoil);
registerType("/obj/item/twohanded/rcl", RapidPipeCleanerLayer);

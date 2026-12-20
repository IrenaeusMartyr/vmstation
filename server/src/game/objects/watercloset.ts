// watercloset.dm and shower.dm: toilets, urinals, sinks and puddles, showers and their mist
import { world } from "../../engine/world";
import { escapeHtml as e, ColourPriority, type Atom } from "../../engine/atom";
import { CLICK_CD_MELEE, Intent, type Mob } from "../../engine/mob";
import { ABSTRACT, Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Movable } from "../../engine/movable";
import { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { pathOf } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { PROCESS_KILL } from "../../controllers/master";
import { SSmachines } from "../../controllers/subsystems";
import { Structure } from "./structures";
import { Mop } from "./janitorial";
import { Machinery, NO_POWER_USE } from "../machinery/machinery";
import { GRAB_AGGRESSIVE, Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { StunBaton } from "../combat/weapons";
import { parseZone } from "../mobs/bodyparts";
import { ReagentContainer, Snack } from "../reagents/containers";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { addHiddenprint, CLEAN_STRENGTH_BLOOD, CLEAN_WEAK } from "../forensics";
import { isCleanable } from "../effects/cleaning";
import { OpenTurf } from "../turfs/turfs";
import { TurfWet } from "../turfs/wet_floor";
import { LoopingSound } from "../looping_sound";
import { addMoodEvent } from "../mood";
import { RAD_BACKGROUND_RADIATION, type Radioactive } from "../radiation";
import { log, LogCategory } from "../../log";
import { pick, prob, pTheir, pThem, rand, theName } from "../util";

const FACE_ZONES = ["head", "mouth", "eyes"];
/** WEIGHT_CLASS_* */
const WEIGHT_CLASS_TINY = 1, WEIGHT_CLASS_NORMAL = 3, WEIGHT_CLASS_HUGE = 5;
const WATER = "/datum/reagent/water";
const the = (A: Atom) => theName(e(A.name));

/** /obj/structure/toilet */
export class Toilet extends Structure {
  override type = "/obj/structure/toilet";
  /** Whether the lid is up */
  open = false;
  /** Whether the cistern's lid is off */
  cistern = false;
  /** The combined weight class of everything in the cistern */
  wItems = 0;
  /** Whoever is being given a swirlie */
  swirlie: Living | null = null;
  /** secret_type: what a secret toilet hides */
  secretType: string | null = null;

  override initialize() {
    super.initialize();
    this.open = prob(50);
    const secret = pathOf(this.secretType);
    if (secret) {
      const I = world.spawn<Item>(secret, this);
      I.desc = `${I.desc ?? ""} It's a secret!`;
      this.wItems += I.wClass;
    }
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = `toilet${this.open ? 1 : 0}${this.cistern ? 1 : 0}`;
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    const GM = user.pulling;
    if (this.swirlie) {
      const M = this.swirlie;
      user.changeNextMove(CLICK_CD_MELEE);
      this.playSound("swing_hit", 25, true);
      M.visibleMessage(`<span class='danger'>${e(user.name)} slams the toilet seat onto ${e(M.name)}'s head!</span>`, `<span class='userdanger'>${e(user.name)} slams the toilet seat onto your head!</span>`, "<span class='italics'>You hear reverberating porcelain.</span>");
      M.adjustBruteLoss(5);
    } else if (GM instanceof Living && user.intent === Intent.Grab && user instanceof Living) {
      user.changeNextMove(CLICK_CD_MELEE);
      if (user.grabState < GRAB_AGGRESSIVE) user.toChat("<span class='warning'>You need a tighter grip!</span>");
      else if (GM.loc !== this.getTurf()) user.toChat(`<span class='warning'>${e(GM.name)} needs to be on ${the(this)}!</span>`);
      else if (this.open) void this.giveSwirlie(GM, user);
      else {
        this.playSound("sound/effects/bang.ogg", 25, true);
        GM.visibleMessage(`<span class='danger'>${e(user.name)} slams ${e(GM.name)} into ${the(this)}!</span>`, `<span class='userdanger'>${e(user.name)} slams you into ${the(this)}!</span>`);
        GM.adjustBruteLoss(5);
      }
    } else if (this.cistern && !this.open && user.canReach(this)) {
      const I = this.contents.length ? (pick(this.contents) as Item) : null;
      if (!I) user.toChat("<span class='notice'>The cistern is empty.</span>");
      else {
        if (user instanceof Human) user.putInHands(I);
        else I.forceMove(this.getTurf());
        user.toChat(`<span class='notice'>You find ${the(I)} in the cistern.</span>`);
        this.wItems -= I.wClass;
      }
    } else {
      this.open = !this.open;
      this.updateIcon();
    }
    return true;
  }

  private async giveSwirlie(GM: Living, user: Living) {
    GM.visibleMessage(`<span class='danger'>${e(user.name)} starts to give ${e(GM.name)} a swirlie!</span>`, `<span class='userdanger'>${e(user.name)} starts to give you a swirlie...</span>`);
    this.swirlie = GM;
    const done = await user.doAfter(3000, this);
    this.swirlie = null;
    if (!done || GM.destroyed) return;
    GM.visibleMessage(`<span class='danger'>${e(user.name)} gives ${e(GM.name)} a swirlie!</span>`, `<span class='userdanger'>${e(user.name)} gives you a swirlie!</span>`, "<span class='italics'>You hear a toilet flushing.</span>");
    log(LogCategory.Attack, `${user.userkey ?? user.name} gave ${GM.userkey ?? GM.name} a swirlie`);
    if (!(GM instanceof Carbon) || !GM.internal) GM.adjustOxyLoss(5);
  }

  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (I.isTool("crowbar")) {
      user.toChat(`<span class='notice'>You start to ${this.cistern ? "replace the lid on the cistern" : "lift the lid off the cistern"}...</span>`);
      this.playSound("sound/effects/stonedoor_openclose.ogg", 50, true);
      if (await I.useTool(this, user, 3000, 0)) {
        user.visibleMessage(`${e(user.name)} ${this.cistern ? "replaces the lid on the cistern" : "lifts the lid off the cistern"}!`, `<span class='notice'>You ${this.cistern ? "replace the lid on the cistern" : "lift the lid off the cistern"}!</span>`, "<span class='italics'>You hear grinding porcelain.</span>");
        this.cistern = !this.cistern;
        this.updateIcon();
      }
      return false;
    }
    if (this.cistern) {
      if (user.intent === Intent.Harm) return false;
      if (I.wClass > WEIGHT_CLASS_NORMAL) user.toChat(`<span class='warning'>${the(I)} does not fit!</span>`);
      else if (this.wItems + I.wClass > WEIGHT_CLASS_HUGE) user.toChat("<span class='warning'>The cistern is full!</span>");
      else if (!user.transferItemTo(I, this)) user.toChat(`<span class='warning'>The ${e(I.name)} is stuck to your hand, you cannot put it in the cistern!</span>`);
      else {
        this.wItems += I.wClass;
        user.toChat(`<span class='notice'>You carefully place ${the(I)} into the cistern.</span>`);
      }
      return false;
    }
    if (I instanceof ReagentContainer) {
      if (!this.open) return false;
      I.reagents.add(WATER, Math.min(I.reagents.free, I.amountPerTransferFromThis));
      user.toChat(`<span class='notice'>You fill ${the(I)} from ${the(this)}. Gross.</span>`);
      return false;
    }
    return super.attackBy(I, user, params);
  }
}

/** /obj/item/reagent_containers/food/snacks/urinalcake */
export class UrinalCake extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/urinalcake";
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} squishes ${the(this)}!</span>`, `<span class='notice'>You squish ${the(this)}.</span>`, "<i>You hear a squish.</i>");
    this.iconState = "urinalcake_squish";
    this.addTimer(() => (this.iconState = "urinalcake"), 800);
  }
}
registerType("/obj/item/reagent_containers/food/snacks/urinalcake", UrinalCake);

/** /obj/structure/urinal */
export class Urinal extends Structure {
  override type = "/obj/structure/urinal";
  /** Whether something can be put inside */
  exposed = false;
  hiddenItem: Item | null = null;

  override initialize() {
    super.initialize();
    this.hiddenItem = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/urinalcake", this);
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    const GM = user.pulling;
    if (GM instanceof Living && user.intent === Intent.Grab && user instanceof Living) {
      if (user.grabState < GRAB_AGGRESSIVE) user.toChat("<span class='warning'>You need a tighter grip!</span>");
      else if (GM.loc !== this.getTurf()) user.toChat(`<span class='notice'>${e(GM.name)} needs to be on ${the(this)}.</span>`);
      else {
        user.changeNextMove(CLICK_CD_MELEE);
        user.visibleMessage(`<span class='danger'>${e(user.name)} slams ${e(GM.name)} into ${the(this)}!</span>`, `<span class='danger'>You slam ${e(GM.name)} into ${the(this)}!</span>`);
        GM.adjustBruteLoss(8);
      }
      return true;
    }
    if (!this.exposed) return false;
    const I = this.hiddenItem;
    if (!I) user.toChat("<span class='notice'>There is nothing in the drain holder.</span>");
    else {
      if (user instanceof Human) user.putInHands(I);
      else I.forceMove(this.getTurf());
      user.toChat(`<span class='notice'>You fish ${the(I)} out of the drain enclosure.</span>`);
      this.hiddenItem = null;
    }
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!this.exposed) return super.attackBy(I, user, params);
    if (this.hiddenItem) user.toChat("<span class='warning'>There is already something in the drain enclosure.</span>");
    else if (I.wClass > WEIGHT_CLASS_TINY) user.toChat(`<span class='warning'>${the(I)} is too large for the drain enclosure.</span>`);
    else if (!user.transferItemTo(I, this)) user.toChat(`<span class='warning'>The ${e(I.name)} is stuck to your hand, you cannot put it in the drain enclosure!</span>`);
    else {
      this.hiddenItem = I;
      user.toChat(`<span class='notice'>You place ${the(I)} into the drain enclosure.</span>`);
    }
    return false;
  }

  override async screwdriverAct(user: Mob, I: Item) {
    user.toChat(`<span class='notice'>You start to ${this.exposed ? "screw the cap back into place" : "unscrew the cap to the drain protector"}...</span>`);
    this.playSound("sound/effects/stonedoor_openclose.ogg", 50, true);
    if (await I.useTool(this, user, 2000, 0)) {
      user.visibleMessage(`${e(user.name)} ${this.exposed ? "screws the cap back into place" : "unscrew the cap to the drain protector"}!`, `<span class='notice'>You ${this.exposed ? "screw the cap back into place" : "unscrew the cap on the drain"}!</span>`, "<span class='italics'>You hear metal and squishing noises.</span>");
      this.exposed = !this.exposed;
    }
    return true;
  }
}

/** /obj/structure/sink */
export class Sink extends Structure {
  override type = "/obj/structure/sink";
  /** Something's being washed at the moment */
  busy = false;
  /** What comes out of the tap */
  dispensedreagent: unknown = WATER;

  private get liquid(): string {
    return pathOf(this.dispensedreagent) ?? WATER;
  }

  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Carbon) || !user.adjacent(this)) return false;
    if (this.busy) user.toChat("<span class='notice'>Someone's already washing here.</span>");
    else void this.washUp(user);
    return true;
  }

  /** Washing your face or your hands */
  private async washUp(user: Carbon) {
    const face = FACE_ZONES.includes(parseZone(user.zoneSelected)) || FACE_ZONES.includes(user.zoneSelected);
    const part = face ? "face" : "hands";
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts washing ${pTheir(user)} ${part}...</span>`, `<span class='notice'>You start washing your ${part}...</span>`);
    this.busy = true;
    const done = await user.doAfter(4000, this);
    this.busy = false;
    if (!done) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} washes ${pTheir(user)} ${part} using ${the(this)}.</span>`, `<span class='notice'>You wash your ${part} using ${the(this)}.</span>`);
    if (!face) return world.events.emit("cleanAct", user, CLEAN_STRENGTH_BLOOD);
    if (user instanceof Human) {
      // Washes off lipstick
      user.lipStyle = null;
      user.lipColor = "white";
      user.washCream();
      user.updateIcon();
    }
    // Washing your face wakes you up if you're falling asleep
    user.drowsyness = Math.max(user.drowsyness - rand(2, 3), 0);
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.busy) {
      user.toChat("<span class='warning'>Someone's already washing here!</span>");
      return false;
    }
    if (O instanceof ReagentContainer && O.isRefillable()) {
      if (O.reagents.holderFull()) {
        user.toChat(`<span class='notice'>The ${e(O.name)} is full.</span>`);
        return false;
      }
      O.reagents.add(this.liquid, Math.min(O.reagents.free, O.amountPerTransferFromThis));
      user.toChat(`<span class='notice'>You fill ${the(O)} from ${the(this)}.</span>`);
      return true;
    }
    if (O instanceof StunBaton && O.cell && O.cell.charge > 0 && O.status && user instanceof Living) {
      this.flick("baton_active");
      user.paralyze(O.stunforce);
      user.stuttering = O.stunforce / 20;
      O.deductCharge(O.hitcost);
      user.visibleMessage(`<span class='warning'>${e(user.name)} shocks ${pThem(user)}self while attempting to wash the active ${e(O.name)}!</span>`, `<span class='userdanger'>You unwisely attempt to wash ${the(O)} while it's still on.</span>`);
      this.playSound("sparks", 50, true);
      return false;
    }
    if (O instanceof Mop) {
      O.reagents.add(this.liquid, 5);
      user.toChat(`<span class='notice'>You wet ${the(O)} in ${the(this)}.</span>`);
      this.playSound("sound/effects/slosh.ogg", 25, true);
      return false;
    }
    if (O.isType("/obj/item/stack/medical/gauze")) {
      world.spawn("/obj/item/reagent_containers/glass/rag", this.loc);
      user.toChat("<span class='notice'>You tear off a strip of gauze and make a rag.</span>");
      (O as Item & { use(amount: number): boolean }).use(1);
      return false;
    }
    // Abstract items like grabs won't wash. No-drop items will though, because it's still technically an item in your hand
    if (O.itemFlags & ABSTRACT) return false;
    if (user.intent === Intent.Harm) return super.attackBy(O, user, params);
    return this.washItem(O, user);
  }

  private async washItem(O: Item, user: Mob): Promise<boolean> {
    user.toChat(`<span class='notice'>You start washing ${the(O)}...</span>`);
    this.busy = true;
    const done = await user.doAfter(4000, this);
    this.busy = false;
    if (!done || O.destroyed) return true;
    world.events.emit("cleanAct", O, CLEAN_STRENGTH_BLOOD);
    O.acidLevel = 0;
    const water = new Reagents(5, this);
    water.add(this.liquid, 5);
    water.reaction(O, ReagentMethod.Touch);
    user.visibleMessage(`<span class='notice'>${e(user.name)} washes ${the(O)} using ${the(this)}.</span>`, `<span class='notice'>You wash ${the(O)} using ${the(this)}.</span>`);
    return true;
  }

  override deconstruct(_disassembled = true) {
    world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 3 });
    this.qdel();
  }
}

/** /obj/structure/sink/puddle: splishy splashy. It shows the splash for as long as it's used */
export class Puddle extends Sink {
  override type = "/obj/structure/sink/puddle";

  override attackHand(user: Mob): boolean {
    this.iconState = "puddle-splash";
    const used = super.attackHand(user);
    void this.settle();
    return used;
  }
  override async attackBy(O: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    this.iconState = "puddle-splash";
    const used = await super.attackBy(O, user, params);
    this.iconState = "puddle";
    return used;
  }
  /** The splash lasts until whoever is washing has finished */
  private async settle() {
    while (this.busy && !this.destroyed) await new Promise<void>((done) => this.addTimer(done, 500));
    this.iconState = "puddle";
  }
  override deconstruct(_disassembled = true) {
    this.qdel();
  }
}

// ---- shower.dm ----
enum ShowerTemperature {
  Freezing = "freezing",
  Normal = "normal",
  Boiling = "boiling",
}
const NEXT_TEMPERATURE: Record<ShowerTemperature, ShowerTemperature> = {
  [ShowerTemperature.Normal]: ShowerTemperature.Freezing,
  [ShowerTemperature.Freezing]: ShowerTemperature.Boiling,
  [ShowerTemperature.Boiling]: ShowerTemperature.Normal,
};
const ABOVE_MOB_LAYER = 4.1;

/** /obj/effect/mist: the steam a warm shower leaves */
export class Mist extends Obj {
  override type = "/obj/effect/mist";
}

/** /obj/machinery/shower */
export class Shower extends Machinery {
  override type = "/obj/machinery/shower";
  override usePower: number = NO_POWER_USE;
  on = false;
  currentTemperature = ShowerTemperature.Normal;
  reagentId: unknown = WATER;
  reactionVolume = 200;
  reagents: Reagents | null = null;
  private soundloop: LoopingSound | null = null;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.reactionVolume, this);
    this.reagents.add(pathOf(this.reagentId) ?? WATER, this.reactionVolume);
    this.soundloop = new LoopingSound("/datum/looping_sound/showering", [this], false);
  }
  override destroy() {
    this.soundloop?.qdel();
    this.soundloop = null;
    this.reagents = null;
    super.destroy();
  }

  /** interact() */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user) || !this.canInteract(user)) return true;
    this.on = !this.on;
    this.updateIcon();
    this.handleMist();
    if (this.on) {
      SSmachines.processing.add(this);
      this.process();
      this.soundloop?.start();
    } else {
      this.soundloop?.stop();
      const T = this.loc;
      if (T instanceof OpenTurf) T.makeSlippery(TurfWet.Water, 5000, 1000);
    }
    return true;
  }

  override analyzerAct(user: Mob, _I: Item) {
    user.toChat(`<span class='notice'>The water temperature seems to be ${this.currentTemperature}.</span>`);
    return true;
  }

  override async wrenchAct(user: Mob, I: Item) {
    user.toChat(`<span class='notice'>You begin to adjust the temperature valve with ${the(I)}...</span>`);
    if (await I.useTool(this, user, 5000, 0)) {
      this.currentTemperature = NEXT_TEMPERATURE[this.currentTemperature];
      user.visibleMessage(`<span class='notice'>${e(user.name)} adjusts the shower with ${the(I)}.</span>`, `<span class='notice'>You adjust the shower with ${the(I)} to ${this.currentTemperature} temperature.</span>`);
      log(LogCategory.Attack, `${user.userkey ?? user.name} has wrenched a shower at ${this.x},${this.y},${this.z} to ${this.currentTemperature}.`);
      addHiddenprint(this, user);
    }
    this.handleMist();
    return true;
  }

  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.on) out.push({ icon: this.icon, state: "water", layer: ABOVE_MOB_LAYER - this.layer });
    return out;
  }

  private findMist(): Mist | null {
    return this.loc?.contents.find((a): a is Mist => a instanceof Mist) ?? null;
  }
  /** handle_mist(): a shower that isn't freezing makes mist after 5 seconds; turned off or cold, it clears in 25 */
  private handleMist() {
    const steaming = () => this.on && this.currentTemperature !== ShowerTemperature.Freezing;
    const mist = this.findMist();
    if (!mist && steaming()) {
      this.addTimer(() => {
        if (!this.findMist() && steaming() && this.loc) world.spawn("/obj/effect/mist", this.loc);
      }, 5000);
    } else if (mist && !steaming()) {
      this.addTimer(() => {
        if (!steaming()) this.findMist()?.qdel();
      }, 25000);
    }
  }

  override crossed(AM: Movable, old: Atom | null) {
    super.crossed(AM, old);
    if (this.on) this.washAtom(AM);
  }

  override process() {
    if (!this.on) return PROCESS_KILL;
    const T = this.loc;
    if (!T) return undefined;
    this.washAtom(T);
    for (const A of [...T.contents]) if (!A.destroyed) this.washAtom(A);
    return undefined;
  }

  /** wash_atom() */
  washAtom(A: Atom) {
    world.events.emit("cleanAct", A, CLEAN_WEAK);
    this.reagents?.reaction(A, ReagentMethod.Touch, this.reactionVolume);
    if (A.destroyed) return;
    if (A instanceof Obj) this.washObj(A);
    else if (A instanceof Turf) this.washTurf(A);
    else if (A instanceof Living) {
      this.washMob(A);
      this.checkHeat(A);
    }
    this.contaminationCleanse(A);
  }
  private washObj(O: Obj) {
    world.events.emit("cleanAct", O, CLEAN_WEAK);
    O.removeAtomColour(ColourPriority.Washable);
  }
  private washTurf(T: Turf) {
    world.events.emit("cleanAct", T, CLEAN_WEAK);
    T.removeAtomColour(ColourPriority.Washable);
    for (const A of [...T.contents]) if (A.isType("/obj/effect") && isCleanable(A)) A.qdel();
  }
  /** wash_mob(): everything they hold or wear that isn't covered, then their hands or the rest of them */
  private washMob(L: Living) {
    world.events.emit("cleanAct", L, CLEAN_WEAK);
    L.removeAtomColour(ColourPriority.Washable);
    addMoodEvent(L, "shower", "/datum/mood_event/nice_shower");
    if (!(L instanceof Carbon)) return world.events.emit("cleanAct", L, CLEAN_STRENGTH_BLOOD);
    if (L instanceof Human) L.washCream();
    for (const I of L.held) if (I) this.washObj(I);
    const S = L.slots ?? {};
    const obscured = L instanceof Human ? L.checkObscuredSlots() : [];
    const wash = (slot: keyof typeof S) => {
      const I = S[slot];
      if (I && !obscured.includes(slot)) this.washObj(I);
      return !!I;
    };
    for (const slot of ["back", "head", "glasses", "wear_mask", "ears", "neck", "shoes"] as const) wash(slot);
    if (!(L instanceof Human)) world.events.emit("cleanAct", L, CLEAN_STRENGTH_BLOOD);
    else {
      if (!wash("wear_suit")) wash("w_uniform");
      if (S.gloves && !obscured.includes("gloves")) world.events.emit("cleanAct", L, CLEAN_STRENGTH_BLOOD);
      if (!L.isMouthCovered()) L.lipStyle = null;
      wash("belt");
    }
    L.updateIcon();
  }
  /** contamination_cleanse(): a fifth of the contamination above twice the background washes off each time */
  private contaminationCleanse(A: Atom) {
    const glow = (A as Atom & { radioactive?: Radioactive | null }).radioactive;
    if (!glow || glow.destroyed) return;
    if (glow.strength <= RAD_BACKGROUND_RADIATION) return glow.remove();
    glow.strength -= Math.max(0, (glow.strength - RAD_BACKGROUND_RADIATION * 2) * 0.2);
  }
  /** check_heat() */
  private checkHeat(L: Living) {
    if (this.currentTemperature === ShowerTemperature.Freezing) {
      if (L instanceof Carbon) L.adjustBodytemperature(-80, 80);
      L.toChat(`<span class='warning'>${the(this)} is freezing!</span>`);
    } else if (this.currentTemperature === ShowerTemperature.Boiling) {
      if (L instanceof Carbon) L.adjustBodytemperature(35, 0, 500);
      L.adjustFireLoss(5);
      L.toChat(`<span class='danger'>${the(this)} is searing!</span>`);
    }
  }

  override deconstruct(_disassembled = true) {
    world.spawn("/obj/item/stack/sheet/metal", this.getTurf(), { amount: 3 });
    this.qdel();
  }
}

registerType("/obj/structure/toilet", Toilet);
registerType("/obj/structure/urinal", Urinal);
registerType("/obj/structure/sink", Sink);
registerType("/obj/structure/sink/puddle", Puddle);
registerType("/obj/machinery/shower", Shower);
registerType("/obj/effect/mist", Mist);

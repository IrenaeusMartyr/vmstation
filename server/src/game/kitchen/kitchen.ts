// Cooking, from modules/food_and_drinks/kitchen_machinery (personal crafting is crafting/personal_crafting.ts).
// The microwave cooks things into their cooked_type, the processor follows /datum/food_processor_process
import { radialImage } from "../radial";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists, isSubtype } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, IDLE_POWER_USE } from "../machinery/machinery";
import { Wires, isWireTool, WIRE_ACTIVATE } from "../wires";
import { Reagents } from "../reagents/holder";
import { Storage } from "../items/storage";
import { Snack } from "../reagents/containers";
import { Obj } from "../../engine/obj";
import type { Movable } from "../../engine/movable";
import { WEIGHT_CLASS_NORMAL } from "../../engine/item";
import { inRange } from "../../engine/mob";
import type { Living } from "../mobs/living";
import { prompts } from "../input";
import { doSparks } from "../effects/effects";
import { explosion } from "../explosion";
import { initial } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { ReagentContainer } from "../reagents/containers";
import { registerUI, openUI, type UIHost } from "../ui";
import { pick, prob, capitalize, aAn } from "../util";
import { LoopingSound } from "../looping_sound";
import { Intent } from "../../engine/mob";
import { SSblackbox, FeedbackType } from "../blackbox";

// ---- microwave ----
/** What the microwave's loop is running towards */
enum MicrowaveLoop {
  Normal = 0,
  Muck = 1,
  Pre = 2,
}

/** /datum/wires/microwave: pulsing starts it, cutting the wire stops it working */
class MicrowaveWires extends Wires {
  override holderType = "/obj/machinery/microwave";
  override properName = "Microwave";
  constructor(private readonly M: Microwave) {
    super(M, [WIRE_ACTIVATE]);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.M.panelOpen;
  }
  override onPulse(wire: string) {
    if (wire === WIRE_ACTIVATE) this.M.cook();
  }
  override onCut(wire: string, mend: boolean) {
    if (wire === WIRE_ACTIVATE) this.M.wireDisabled = !mend;
  }
}

/** microwave.dm: microwaving doesn't use recipes, instead it calls the microwave_act of the objects. For food, this
 * creates something based on the food's cooked_type */
export class Microwave extends Machinery {
  override type = "/obj/machinery/microwave";
  override density = true;
  override usePower = IDLE_POWER_USE;
  override idlePowerUsage = 5;
  override activePowerUsage = 100;
  /** is its internal wire cut? */
  wireDisabled = false;
  operating = false;
  /** 0 to 100: does it need cleaning? */
  dirty = 0;
  dirtyAnimPlaying = false;
  /** 0, 1 or 2: how broken is it? */
  broken = 0;
  maxNOfItems = 10;
  efficiency = 0;
  /** may only contain movables */
  ingredients: Movable[] = [];
  wires: MicrowaveWires | null = null;
  reagents!: Reagents;
  private soundloop: LoopingSound | null = null;

  override initialize() {
    super.initialize();
    this.wires = new MicrowaveWires(this);
    this.reagents = new Reagents(100, this);
    this.soundloop = new LoopingSound("/datum/looping_sound/microwave", [this], false);
  }
  override destroy() {
    this.eject();
    this.wires?.destroy();
    this.wires = null;
    this.soundloop?.qdel();
    this.soundloop = null;
    super.destroy();
  }

  /** RefreshParts(): micro-lasers speed it up, the (first) matter bin sets its capacity */
  refreshParts() {
    this.efficiency = 0;
    const parts = Machinery.componentPartsOf(this);
    for (const P of parts) if (P.isType("/obj/item/stock_parts/micro_laser")) this.efficiency += Number(initial(P.type, "rating")) || 1;
    const bin = parts.find((P) => P.isType("/obj/item/stock_parts/matter_bin"));
    if (bin) this.maxNOfItems = 10 * (Number(initial(bin.type, "rating")) || 1);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const e = escapeHtml;
    if (!this.operating) l.push(`<span class='notice'>Alt-click ${e(this.name)} to turn it on.</span>`);
    const silicon = user.isType("/mob/living/silicon");
    if (!inRange(user, this, 1) && !silicon && !user.isType("/mob/dead/observer")) {
      l.push(`<span class='warning'>You're too far away to examine ${e(this.name)}'s contents and display!</span>`);
      return l;
    }
    if (this.operating) {
      l.push(`<span class='notice'>${e(capitalize(this.theName()))} is operating.</span>`);
      return l;
    }
    if (this.ingredients.length) {
      l.push(silicon ? `<span class='notice'>${e(capitalize(this.theName()))} camera shows:</span>` : `<span class='notice'>${e(capitalize(this.theName()))} contains:</span>`);
      const itemsCounts = new Map<string, number>();
      for (const i of this.ingredients) itemsCounts.set(i.name, (itemsCounts.get(i.name) ?? 0) + (i instanceof Stack ? i.amount : 1));
      for (const [O, n] of itemsCounts) l.push(`<span class='notice'>- ${n}x ${e(O)}.</span>`);
    } else l.push(`<span class='notice'>${e(capitalize(this.theName()))} is empty.</span>`);
    if (!(this.stat & (NOPOWER | BROKEN))) l.push(`<span class='notice'>The status display reads:</span>\n<span class='notice'>- Capacity: <b>${this.maxNOfItems}</b> items.<span>\n<span class='notice'>- Cook time reduced by <b>${(this.efficiency - 1) * 25}%</b>.</span>`);
    return l;
  }

  /** "\the [src]": names that aren't proper nouns take "the" */
  private theName() {
    return /^[A-Z]/.test(this.name) ? this.name : `the ${this.name}`;
  }

  override updateIconState() {
    if (this.broken) this.iconState = "mwb";
    else if (this.dirtyAnimPlaying) this.iconState = "mwbloody1";
    else if (this.dirty === 100) this.iconState = "mwbloody";
    else if (this.operating) this.iconState = "mw1";
    else if (this.panelOpen) this.iconState = "mw-o";
    else this.iconState = "mw";
  }

  // The screwdriver, crowbar and wrench all go through attackby
  override screwdriverAct() {
    return false;
  }
  override crowbarAct() {
    return false;
  }
  override async wrenchAct() {
    return false;
  }

  override async attackBy(O: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    const e = escapeHtml;
    if (this.operating) return true;
    if (this.defaultDeconstructionCrowbar(user, O)) return true;
    if (this.dirty < 100) {
      if (this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, O) || (await this.defaultUnfastenWrench(user, O))) {
        this.updateIcon();
        return true;
      }
    }
    if (this.panelOpen && isWireTool(O)) {
      this.wires?.interact(user);
      return true;
    }
    if (this.broken > 0) {
      // If it's broken and they're using a screwdriver
      if (this.broken === 2 && O.toolBehaviour === "wirecutter") {
        user.visibleMessage(`${e(user.name)} starts to fix part of ${e(this.theName())}.`, `<span class='notice'>You start to fix part of ${e(this.theName())}...</span>`);
        if (await O.useTool(this, user, 20)) {
          user.visibleMessage(`${e(user.name)} fixes part of ${e(this.theName())}.`, `<span class='notice'>You fix part of ${e(this.theName())}.</span>`);
          // Fix it a bit
          this.broken = 1;
        }
      } else if (this.broken === 1 && O.toolBehaviour === "welder") {
        // If it's broken and they're doing the wrench
        user.visibleMessage(`${e(user.name)} starts to fix part of ${e(this.theName())}.`, `<span class='notice'>You start to fix part of ${e(this.theName())}...</span>`);
        if (await O.useTool(this, user, 20)) {
          user.visibleMessage(`${e(user.name)} fixes ${e(this.theName())}.`, `<span class='notice'>You fix ${e(this.theName())}.</span>`);
          this.broken = 0;
          this.updateIcon();
          // to use some fuel
          return false;
        }
      } else {
        user.toChat("<span class='warning'>It's broken!</span>");
        return true;
      }
      return true;
    }
    if (O.isType("/obj/item/reagent_containers/spray") && O instanceof ReagentContainer) {
      if (O.reagents.has("/datum/reagent/space_cleaner", O.amountPerTransferFromThis)) {
        O.reagents.remove("/datum/reagent/space_cleaner", O.amountPerTransferFromThis, true);
        this.playSound("sound/effects/spray3.ogg", 50, true, -6);
        user.visibleMessage(`${e(user.name)} has cleaned ${e(this.theName())}.`, `<span class='notice'>You clean ${e(this.theName())}.</span>`);
        this.dirty = 0;
        this.updateIcon();
      } else user.toChat("<span class='warning'>You need more space cleaner!</span>");
      return true;
    }
    if (O.isType("/obj/item/soap")) {
      user.visibleMessage(`${e(user.name)} starts to clean ${e(this.theName())}.`, `<span class='notice'>You start to clean ${e(this.theName())}...</span>`);
      if (await user.doAfter(Number((O as Item & { cleanspeed?: number }).cleanspeed ?? 50), this)) {
        user.visibleMessage(`${e(user.name)} has cleaned ${e(this.theName())}.`, `<span class='notice'>You clean ${e(this.theName())}.</span>`);
        this.dirty = 0;
        this.updateIcon();
      }
      return true;
    }
    // The microwave is all dirty so can't be used!
    if (this.dirty === 100) {
      user.toChat(`<span class='warning'>${e(capitalize(this.theName()))} is dirty!</span>`);
      return true;
    }
    if (O.isType("/obj/item/storage/bag/tray") && O instanceof Storage) {
      let loaded = 0;
      for (const S of [...O.contents]) {
        if (!(S instanceof Snack)) continue;
        if (this.ingredients.length >= this.maxNOfItems) {
          user.toChat(`<span class='warning'>${e(capitalize(this.theName()))} is full, you can't put anything in!</span>`);
          return true;
        }
        S.forceMove(this);
        O.removeFromStorage(S, user);
        loaded++;
        this.ingredients.push(S);
      }
      if (loaded) user.toChat(`<span class='notice'>You insert ${loaded} items into ${e(this.theName())}.</span>`);
      return true;
    }
    if (O.wClass <= WEIGHT_CLASS_NORMAL && !O.isType("/obj/item/storage") && user.intent === Intent.Help) {
      if (this.ingredients.length >= this.maxNOfItems) {
        user.toChat(`<span class='warning'>${e(capitalize(this.theName()))} is full, you can't put anything in!</span>`);
        return true;
      }
      if (!user.transferItemTo(O, this)) {
        user.toChat(`<span class='warning'>${e(capitalize(O.name))} is stuck to your hand!</span>`);
        return false;
      }
      this.ingredients.push(O);
      user.visibleMessage(`${e(user.name)} has added ${aAn(O.name)} to ${e(this.theName())}.`, `<span class='notice'>You add ${e(O.name)} to ${e(this.theName())}.</span>`);
      return true;
    }
    return super.attackBy(O, user, params);
  }

  override altClick(user: Mob) {
    if ((user as Living).canUseTopic?.(this, !user.isType("/mob/living/silicon"))) this.cook();
    return true;
  }

  override attackHand(user: Mob) {
    void this.uiInteract(user);
    return true;
  }
  override attackAI(user: Mob) {
    void this.uiInteract(user);
    return true;
  }

  /** ui_interact(): the radial menu of eject and use (and examine, for the AI) */
  async uiInteract(user: Mob) {
    const usable = () => !this.operating && !this.panelOpen && this.anchored && !!(user as Living).canUseTopic?.(this, !user.isType("/mob/living/silicon")) && !(user.isType("/mob/living/silicon/ai") && this.stat & NOPOWER);
    if (!usable()) return;
    if (!this.ingredients.length) {
      if (user.isType("/mob/living/silicon/ai")) for (const l of this.examine(user)) user.toChat(l);
      else user.toChat(`<span class='warning'>${escapeHtml(capitalize(this.theName()))} is empty.</span>`);
      return;
    }
    const option = (key: string) => ({ key, image: radialImage("icons/mob/radial", `radial_${key}`) });
    const options = user.isType("/mob/living/silicon/ai") ? [option("eject"), option("use"), option("examine")] : [option("eject"), option("use")];
    const choice = await prompts.radial(user, this, options, { requireNear: !user.isType("/mob/living/silicon") });
    // post choice verification
    if (!usable()) return;
    switch (choice) {
      case "eject":
        this.eject();
        break;
      case "use":
        this.cook();
        break;
      case "examine":
        for (const l of this.examine(user)) user.toChat(l);
        break;
    }
  }

  /** eject(): everything put in comes out (what was deleted inside is gone) */
  eject() {
    const T = this.getTurf();
    for (const AM of this.ingredients) if (!AM.destroyed) AM.forceMove(T);
    this.ingredients = [];
  }

  /** cook(): a dirty or unupgraded-and-unlucky microwave mucks up; anything that isn't food may break it */
  cook() {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (this.operating || this.broken > 0 || this.panelOpen || !this.anchored || this.dirty === 100) return;
    if (this.wireDisabled) {
      this.audibleMessage(`${escapeHtml(this.name)} buzzes.`);
      this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
      return;
    }
    // a clean unupgraded microwave has no risk of failure
    if (prob(Math.max(5 / this.efficiency - 5, this.dirty * 5))) {
      this.muck();
      return;
    }
    for (const O of this.ingredients) {
      if (!(O instanceof Obj)) continue;
      if (O.isType("/obj/item/reagent_containers/food") || O.isType("/obj/item/grown")) continue;
      if (prob(Math.min(this.dirty * 5, 100))) {
        this.startCanFail();
        return;
      }
      break;
    }
    this.start();
  }

  /** turn_on() */
  turnOn() {
    this.visibleMessage(`${escapeHtml(capitalize(this.theName()))} turns on.`, undefined, "<span class='italics'>You hear a microwave humming.</span>");
    this.operating = true;
    this.lightRange = 1.5;
    this.soundloop?.start();
    this.updateIcon();
  }

  /** spark() */
  spark() {
    this.visibleMessage(`<span class='warning'>Sparks fly around ${escapeHtml(this.theName())}!</span>`);
    doSparks(2, true, this);
  }

  start() {
    this.turnOn();
    this.loop(MicrowaveLoop.Normal, 10);
  }
  startCanFail() {
    this.turnOn();
    this.loop(MicrowaveLoop.Pre, 4);
  }
  muck() {
    this.turnOn();
    this.playSound("sound/effects/splat.ogg", 50, true);
    this.dirtyAnimPlaying = true;
    this.updateIcon();
    this.loop(MicrowaveLoop.Muck, 4);
  }

  /** loop(): five hundred watts a tick; losing power fails it as if it were the risky start, whatever it was (the
   * original tests the constant MICROWAVE_PRE, which is always true) */
  loop(type: MicrowaveLoop, time: number, wait = Math.max(12 - 2 * this.efficiency, 2)) {
    if (this.stat & (NOPOWER | BROKEN)) {
      this.preFail();
      return;
    }
    if (!time) {
      switch (type) {
        case MicrowaveLoop.Normal:
          this.loopFinish();
          break;
        case MicrowaveLoop.Muck:
          this.muckFinish();
          break;
        case MicrowaveLoop.Pre:
          this.preSuccess();
          break;
      }
      return;
    }
    time--;
    this.usePowerOnce(500);
    this.addTimer(() => this.loop(type, time, wait), wait);
  }

  /** loop_finish(): everything is microwaved; metal is looked up by path in a list keyed by datum, so there's never
   * any, and it never sparks or blows up */
  loopFinish() {
    this.operating = false;
    const metal = 0;
    for (const O of [...this.ingredients]) if (O instanceof Item && !O.destroyed) O.microwaveAct(this);
    if (metal) {
      this.spark();
      this.broken = 2;
      if (prob(Math.max(metal / 2, 33))) explosion(this.getTurf(), 0, 1, 2);
    } else {
      this.dropContents(this.ingredients);
      this.ingredients = [];
    }
    this.afterFinishLoop();
  }

  preFail() {
    this.broken = 2;
    this.operating = false;
    this.spark();
    this.afterFinishLoop();
  }
  preSuccess() {
    this.loop(MicrowaveLoop.Normal, 10);
  }

  /** muck_finish(): half the food inside burns, and the burnt messes aren't counted as ingredients */
  muckFinish() {
    this.visibleMessage(`<span class='warning'>${escapeHtml(capitalize(this.theName()))} gets covered in muck!</span>`);
    this.dirty = 100;
    this.dirtyAnimPlaying = false;
    this.operating = false;
    for (const S of [...this.contents]) {
      if (!(S instanceof Snack) || !prob(50)) continue;
      world.spawn("/obj/item/reagent_containers/food/snacks/badrecipe", this);
      S.qdel();
    }
    this.afterFinishLoop();
  }

  afterFinishLoop() {
    this.lightRange = 0;
    this.soundloop?.stop();
    this.updateIcon();
  }
}

/** The food processor: meat -> meatballs, potatoes -> fries, etc */
registerType("/obj/machinery/microwave", Microwave);
void pick;
void Human;

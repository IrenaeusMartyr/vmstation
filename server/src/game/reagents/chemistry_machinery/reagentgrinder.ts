// The All-In-One Grinder, from modules/reagents/chemistry/machinery/reagentgrinder.dm: up to ten things ground or
// juiced into the loaded container (a large beaker unless it was built), filled from a bag of produce, mixed
// (milk into butter, egg yolk into mayonnaise), worked from a radial menu while it shakes.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { ABSTRACT, Item } from "../../../engine/item";
import { Intent, type Mob } from "../../../engine/mob";
import { PASSTABLE } from "../../../engine/movable";
import { initial } from "../../../engine/typetree";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { Machinery, NOPOWER, BROKEN } from "../../machinery/machinery";
import { componentParts } from "../../machinery/construction";
import { Storage } from "../../items/storage";
import { Living } from "../../mobs/living";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { prompts } from "../../input";
import { prob } from "../../util";

const MILK_TO_BUTTER_COEFF = 15;
const ratingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;
const radial = (state: string) => [{ icon: "icons/mob/radial", state }];
const issilicon = (M: Mob) => M.isType("/mob/living/silicon");

export class ReagentGrinder extends Machinery {
  override type = "/obj/machinery/reagentgrinder";
  override passFlags = PASSTABLE;
  operating = false;
  beaker: ReagentContainer | null = null;
  limit = 10;
  speed = 1;
  holdingitems: Item[] = [];

  override initialize() {
    super.initialize();
    this.holdingitems = [];
    this.beaker = world.spawn<ReagentContainer>("/obj/item/reagent_containers/glass/beaker/large", this);
    this.beaker.desc += " May contain blended dust. Don't breathe this in!";
  }

  override destroy() {
    if (this.beaker) this.beaker.forceMove(this.dropLocation());
    this.dropAllItems();
    super.destroy();
  }

  override contentsExplosion(severity: number, target?: Atom) {
    this.beaker?.exAct(severity, target);
  }

  refreshParts() {
    this.speed = 1;
    for (const M of componentParts(this)) if (M.isType("/obj/item/stock_parts/manipulator")) this.speed = ratingOf(M);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (!user.adjacent(this) && !issilicon(user) && !user.isType("/mob/dead/observer")) {
      l.push(`<span class='warning'>You're too far away to examine ${e(this.name)}'s contents and display!</span>`);
      return l;
    }
    if (this.operating) {
      l.push(`<span class='warning'>The ${e(this.name)} is operating.</span>`);
      return l;
    }
    if (this.beaker || this.holdingitems.length) {
      l.push(`<span class='notice'>The ${e(this.name)} contains:</span>`);
      if (this.beaker) l.push(`<span class='notice'>- A ${e(this.beaker.name)}.</span>`);
      for (const O of this.holdingitems) l.push(`<span class='notice'>- A ${e(O.name)}.</span>`);
    }
    if (!(this.stat & (NOPOWER | BROKEN))) {
      l.push(`<span class='notice'>The status display reads:</span>\n<span class='notice'>- Grinding reagents at <b>${this.speed * 100}%</b>.</span>`);
      if (this.beaker) for (const R of this.beaker.reagents.list) l.push(`<span class='notice'>- ${R.volume} units of ${e(R.name)}.</span>`);
    }
    return l;
  }

  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.beaker) {
      this.beaker = null;
      this.updateIcon();
    }
    const i = this.holdingitems.indexOf(A as Item);
    if (i >= 0) this.holdingitems.splice(i, 1);
  }

  dropAllItems() {
    for (const AM of this.holdingitems) AM.forceMove(this.dropLocation());
    this.holdingitems = [];
  }

  override updateIconState() {
    this.iconState = this.beaker ? "juicer1" : "juicer0";
  }

  /** replace_beaker() */
  replaceBeaker(user: Mob | null = null, newBeaker: ReagentContainer | null = null): boolean {
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      const siliconOrAdminGhost = !!user && (issilicon(user) || (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess()));
      if (user && user.adjacent(this) && !siliconOrAdminGhost) user.putInHands(this.beaker);
    }
    this.beaker = newBeaker;
    this.updateIcon();
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // You can only screw open empty grinder
    if (!this.beaker && !this.holdingitems.length && this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return true;
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    if (I.isTool("wrench")) return this.defaultUnfastenWrench(user, I).then(() => true);
    // Can't insert objects when its screwed open
    if (this.panelOpen) return true;
    if (I instanceof ReagentContainer && !(I.itemFlags & ABSTRACT) && I.isOpenContainer()) {
      if (!user.transferItemTo(I, this)) return true;
      this.replaceBeaker(user, I);
      user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (this.holdingitems.length >= this.limit) {
      user.toChat(`<span class='warning'>${e(this.name)} is filled to capacity!</span>`);
      return true;
    }
    // Fill machine with a bag!
    if (I.isType("/obj/item/storage/bag") && I instanceof Storage) {
      const inserted: Item[] = [];
      if (I.takeType("/obj/item/reagent_containers/food/snacks/grown", this, this.limit - this.holdingitems.length, false, false, user, inserted)) {
        for (const i of inserted) if (!this.holdingitems.includes(i)) this.holdingitems.push(i);
        if (!I.contents.length) user.toChat(`<span class='notice'>You empty ${e(I.name)} into ${e(this.name)}.</span>`);
        else user.toChat(`<span class='notice'>You fill ${e(this.name)} to the brim.</span>`);
      }
      return true;
    }
    if (!I.grindResults && !I.juiceResults) {
      if (user.intent === Intent.Harm) return super.attackBy(I, user, params);
      user.toChat(`<span class='warning'>You cannot grind ${e(I.name)} into reagents!</span>`);
      return true;
    }
    // Error messages should be in the objects' definitions
    if (!I.grindRequirements(user)) return false;
    if (user.transferItemTo(I, this)) {
      user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}.</span>`);
      this.holdingitems.push(I);
      return false;
    }
    return false;
  }

  /** ui_interact(): a radial of what can be done now ("I am reasonably certain that this is not a microwave") */
  override attackHand(user: Mob): boolean {
    void this.uiInteract(user);
    return true;
  }
  override attackAI(user: Mob) {
    void this.uiInteract(user);
    return true;
  }

  async uiInteract(user: Mob) {
    if (this.operating || !(user instanceof Living) || !user.canUseTopic(this, !issilicon(user))) return;
    const options: { key: string; image: ReturnType<typeof radial> }[] = [];
    if (this.beaker || this.holdingitems.length) options.push({ key: "eject", image: radial("radial_eject") });
    const isAI = user.isType("/mob/living/silicon/ai");
    if (isAI) {
      if (this.stat & NOPOWER) return;
      options.push({ key: "examine", image: radial("radial_examine") });
    }
    // if there is no power or it's broken, the procs will fail but the buttons will still show
    if (this.holdingitems.length) options.push({ key: "grind", image: radial("radial_grind") }, { key: "juice", image: radial("radial_juice") });
    else if (this.beaker?.reagents.total) options.push({ key: "mix", image: radial("radial_mix") });
    if (!options.length) return;
    const choice = options.length === 1 ? options[0].key : await prompts.radial(user, this, options, { requireNear: !issilicon(user) });
    // post choice verification
    if (this.operating || (isAI && this.stat & NOPOWER) || !user.canUseTopic(this, !issilicon(user))) return;
    switch (choice) {
      case "eject":
        this.eject(user);
        break;
      case "grind":
        this.grind(user);
        break;
      case "juice":
        this.juice(user);
        break;
      case "mix":
        this.mix();
        break;
      case "examine":
        for (const line of this.examine(user)) user.toChat(line);
        break;
    }
  }

  eject(user: Mob) {
    for (const O of [...this.holdingitems]) O.forceMove(this.dropLocation());
    this.holdingitems = [];
    if (this.beaker) this.replaceBeaker(user);
  }

  removeObject(O: Item) {
    this.holdingitems.splice(this.holdingitems.indexOf(O), 1);
    O.qdel();
  }

  /** shake_for(): it rattles from side to side while it works */
  shakeFor(duration: number) {
    const offset = prob(50) ? -2 : 2;
    const oldPixelX = this.pixelX;
    world.fx({ kind: "animate", id: this.id, loop: true, offsets: [{ px: oldPixelX + offset, py: this.pixelY, ms: 20 }, { px: oldPixelX, py: this.pixelY, ms: 0 }] }, this);
    this.addTimer(() => this.stopShaking(oldPixelX), duration);
  }

  stopShaking(oldPx: number) {
    world.fx({ kind: "animate", id: this.id, offsets: [] }, this);
    this.pixelX = oldPx;
  }

  operateFor(time: number, silent = false, juicing = false) {
    this.shakeFor(time / this.speed);
    this.operating = true;
    if (!silent) this.playSound(juicing ? "sound/machines/juicer.ogg" : "sound/machines/blender.ogg", juicing ? 20 : 50, true);
    this.addTimer(() => this.stopOperating(), time / this.speed);
  }

  stopOperating() {
    this.operating = false;
  }

  private full(): boolean {
    return !this.beaker || this.beaker.reagents.total >= this.beaker.reagents.maxVolume;
  }

  juice(user: Mob | null = null) {
    this.powerChange();
    if (!this.beaker || this.stat & (NOPOWER | BROKEN) || this.full()) return;
    this.operateFor(50, false, true);
    for (const I of [...this.holdingitems]) {
      if (this.full()) break;
      this.checkTrash(I);
      if (I.juiceResults) this.juiceItem(I, user);
    }
  }

  /** juice_item(): juicing results can be found in respective object definitions */
  juiceItem(I: Item, user: Mob | null) {
    if (I.onJuice() === -1) {
      user?.toChat(`<span class='danger'>${e(this.name)} shorts out as it tries to juice up ${e(I.name)}, and transfers it back to storage.</span>`);
      return;
    }
    this.beaker!.reagents.addMany(I.juiceResults);
    this.removeObject(I);
  }

  grind(user: Mob | null = null) {
    this.powerChange();
    if (!this.beaker || this.stat & (NOPOWER | BROKEN) || this.full()) return;
    this.operateFor(60);
    for (const I of [...this.holdingitems]) {
      if (this.full()) break;
      this.checkTrash(I);
      if (I.grindResults) this.grindItem(I, user);
    }
  }

  /** grind_item(): grind results can be found in respective object definitions */
  grindItem(I: Item, user: Mob | null) {
    // Call on_grind() to change amount as needed, and stop grinding the item if it returns -1
    if (I.onGrind() === -1) {
      user?.toChat(`<span class='danger'>${e(this.name)} shorts out as it tries to grind up ${e(I.name)}, and transfers it back to storage.</span>`);
      return;
    }
    this.beaker!.reagents.addMany(I.grindResults);
    const R = (I as Item & { reagents?: ReagentContainer["reagents"] | null }).reagents;
    if (R) R.transferTo(this.beaker!.reagents, R.total, 1, true, false, null, true, false, user);
    this.removeObject(I);
  }

  checkTrash(I: Item) {
    if (!I.isType("/obj/item/reagent_containers/food/snacks")) return;
    const trash = (I as Item & { trash?: string | null }).trash;
    if (trash) world.spawn(trash, this.getTurf());
  }

  /** mix(): for butter and other things that would change upon shaking or mixing */
  mix() {
    this.powerChange();
    if (!this.beaker || this.stat & (NOPOWER | BROKEN)) return;
    this.operateFor(50, false, true);
    this.addTimer(() => this.mixComplete(), 5000);
  }

  mixComplete() {
    if (!this.beaker?.reagents.total) return;
    const R = this.beaker.reagents;
    // Recipe to make Butter
    const butterAmt = Math.floor(R.amount("/datum/reagent/consumable/milk") / MILK_TO_BUTTER_COEFF);
    R.remove("/datum/reagent/consumable/milk", MILK_TO_BUTTER_COEFF * butterAmt);
    for (let i = 0; i < butterAmt; i++) world.spawn("/obj/item/reagent_containers/food/snacks/butter", this.dropLocation());
    // Recipe to make Mayonnaise
    if (R.has("/datum/reagent/consumable/eggyolk")) {
      const amount = R.amount("/datum/reagent/consumable/eggyolk");
      R.remove("/datum/reagent/consumable/eggyolk", amount);
      R.add("/datum/reagent/consumable/mayonnaise", amount);
    }
  }
}

/** A built grinder comes without its beaker */
export class ConstructedReagentGrinder extends ReagentGrinder {
  override type = "/obj/machinery/reagentgrinder/constructed";
  override initialize() {
    super.initialize();
    this.holdingitems = [];
    this.beaker?.qdel();
    this.beaker = null;
    this.updateIcon();
  }
}

registerType("/obj/machinery/reagentgrinder", ReagentGrinder);
registerType("/obj/machinery/reagentgrinder/constructed", ConstructedReagentGrinder);

// Glass containers, from modules/reagents/reagent_containers/glass.dm: splashing on harm intent or feeding a gulp
// otherwise, pouring into refillable things and filling from drainable ones, heating with something hot, breaking
// eggs in; beakers with their fill overlays, the bucket (worn on the head, spilling over its wearer) and the
// mortar and pestle.
import { Item } from "../../../engine/item";
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { Intent, type Mob } from "../../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { Living } from "../../mobs/living";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer, reagentNames } from "./reagent_container";
import { logCombat } from "../../../log";
import { messageAdmins } from "../../announce";
import { keyName, areaCoord } from "../../investigate";
import { rand } from "../../util";

export class GlassContainer extends ReagentContainer {
  override type = "/obj/item/reagent_containers/glass";
  override amountPerTransferFromThis = 10;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50];
  override volume = 50;
  override reagentFlags: number = ReagentFlag.OpenContainer;
  override spillable = true;

  override async attack(M: Mob, user: Mob, target: Atom | null = null): Promise<unknown> {
    if (!this.canConsume(M, user)) return;
    if (!this.spillable) return;
    if (!this.reagents || !this.reagents.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    if (user.intent === Intent.Harm) {
      M.visibleMessage(`<span class='danger'>${e(user.name)} splashes the contents of ${e(this.name)} onto ${e(M.name)}!</span>`, `<span class='userdanger'>${e(user.name)} splashes the contents of ${e(this.name)} onto you!</span>`);
      const R = this.reagents.list.map((A) => `${A.name} (${A.volume}),`).join("");
      const thrower = this.thrownBy as Mob | null;
      if (target?.isTurf() && this.reagents.list.length && thrower) {
        logCombat(thrower, target, `splashed (thrown) ${reagentNames(this.reagents)}`);
        messageAdmins(`${keyName(thrower)} splashed (thrown) ${reagentNames(this.reagents)} on ${target.name} at ${areaCoord(target)}.`);
      }
      this.reagents.reaction(M, ReagentMethod.Touch);
      logCombat(user, M, "splashed", R);
      this.reagents.clear();
      return;
    }
    if (M !== user) {
      M.visibleMessage(`<span class='danger'>${e(user.name)} attempts to feed ${e(M.name)} something.</span>`, `<span class='userdanger'>${e(user.name)} attempts to feed you something.</span>`);
      if (!(await user.doMob(M))) return;
      // The drink might be empty after the delay, such as by spam-feeding
      if (!this.reagents || !this.reagents.total) return;
      M.visibleMessage(`<span class='danger'>${e(user.name)} feeds ${e(M.name)} something.</span>`, `<span class='userdanger'>${e(user.name)} feeds you something.</span>`);
      logCombat(user, M, "fed", this.reagents.logList());
    } else user.toChat(`<span class='notice'>You swallow a gulp of ${e(this.name)}.</span>`);
    const holder = this.reagents;
    this.addTimer(() => {
      const into = (M as Mob & { reagents?: typeof holder }).reagents;
      if (into) holder.transferTo(into, 5, 1, true, false, ReagentMethod.Ingest, false, false, user);
    }, 500);
    M.loc?.playSound("sound/items/drink.ogg", rand(10, 50), true);
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !this.checkAllowedItems(target, false, true)) return;
    if (!this.spillable) return;
    const other = (target as Atom & { reagents?: ReagentContainer["reagents"] }).reagents;
    // Something like a glass. Player probably wants to transfer TO it.
    if (target.isRefillable() && other) {
      if (!this.reagents.total) {
        user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
        return;
      }
      if (other.holderFull()) {
        user.toChat(`<span class='warning'>${e(target.name)} is full.</span>`);
        return;
      }
      const trans = this.reagents.transferTo(other, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
      user.toChat(`<span class='notice'>You transfer ${trans} unit${trans === 1 ? "" : "s"} of the solution to ${e(target.name)}.</span>`);
    } else if (target.isDrainable() && other) {
      // A dispenser. Transfer FROM it TO us.
      if (!other.total) {
        user.toChat(`<span class='warning'>${e(target.name)} is empty and can't be refilled!</span>`);
        return;
      }
      if (this.reagents.holderFull()) {
        user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`);
        return;
      }
      const trans = other.transferTo(this.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
      user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${trans} unit${trans === 1 ? "" : "s"} of the contents of ${e(target.name)}.</span>`);
    } else if (this.reagents.total && user.intent === Intent.Harm) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} splashes the contents of ${e(this.name)} onto ${e(target.name)}!</span>`, `<span class='notice'>You splash the contents of ${e(this.name)} onto ${e(target.name)}.</span>`);
      this.reagents.reaction(target, ReagentMethod.Touch);
      this.reagents.clear();
    }
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const hotness = I.isHot();
    if (hotness && this.reagents) {
      this.reagents.exposeTemperature(hotness);
      user.toChat(`<span class='notice'>You heat ${e(this.name)} with ${e(I.name)}!</span>`);
    }
    // breaking eggs
    if (I.isType("/obj/item/reagent_containers/food/snacks/egg")) {
      const E = I as ReagentContainer;
      if (this.reagents) {
        if (this.reagents.total >= this.reagents.maxVolume) user.toChat(`<span class='notice'>${e(this.name)} is full.</span>`);
        else {
          user.toChat(`<span class='notice'>You break ${e(E.name)} in ${e(this.name)}.</span>`);
          E.reagents.transferTo(this.reagents, E.reagents.total, 1, true, false, null, true, false, user);
          E.qdel();
        }
        return true;
      }
    }
    return super.attackBy(I, user, params);
  }
}

/** The fill levels of beaker-like icons, as glass/beaker/update_icon() has them */
export function beakerFillState(base: string, percent: number): string {
  if (percent <= 9) return `${base}-10`;
  if (percent <= 24) return `${base}10`;
  if (percent <= 49) return `${base}25`;
  if (percent <= 74) return `${base}50`;
  if (percent <= 79) return `${base}75`;
  if (percent <= 90) return `${base}80`;
  return `${base}100`;
}

export class Beaker extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/beaker";
  /** get_part_rating() */
  override getPartRating() {
    return this.reagents.maxVolume;
  }
  /** The icon_state the fill overlays are named for (the x-large beaker borrows the large one's) */
  protected fillBase(): string {
    return this.iconState;
  }
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  onReagentChange() {
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.reagents?.total) return o;
    const percent = Math.floor((this.reagents.total / this.volume) * 100);
    o.push({ icon: "icons/obj/reagentfillings", state: beakerFillState(this.fillBase(), percent), color: this.reagents.mixColor() });
    return o;
  }
}

/** The x-large beaker: "hack to lets us reuse the large beaker reagent fill states" */
export class PlasticBeaker extends Beaker {
  override type = "/obj/item/reagent_containers/glass/beaker/plastic";
  protected override fillBase(): string {
    return "beakerlarge";
  }
}

/** The slots a bucket goes to by itself, as its slot_equipment_priority has them */
const BUCKET_PRIORITY = ["back", "wear_id", "w_uniform", "wear_suit", "wear_mask", "head", "neck", "shoes", "gloves", "ears", "glasses", "belt", "s_store", "l_store", "r_store"];

export class Bucket extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bucket";
  override amountPerTransferFromThis = 20;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50, 70];
  override volume = 70;

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (O.isType("/obj/item/mop")) {
      if (this.reagents.total < 1) user.toChat(`<span class='warning'>${e(this.name)} is out of water!</span>`);
      else {
        const mop = (O as Item & { reagents?: ReagentContainer["reagents"] }).reagents;
        if (mop) this.reagents.transferTo(mop, 5, 1, true, false, null, true, false, user);
        user.toChat(`<span class='notice'>You wet ${e(O.name)} in ${e(this.name)}.</span>`);
        this.loc?.playSound("sound/effects/slosh.ogg", 25, true);
      }
      return true;
    }
    // a proximity sensor makes a cleanbot assembly (mobs/bots/construction.ts)
    return super.attackBy(O, user, params);
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "head") return;
    if (this.reagents.total) {
      user.toChat(`<span class='userdanger'>${e(this.name)}'s contents spill all over you!</span>`);
      this.reagents.reaction(user, ReagentMethod.Touch);
      this.reagents.clear();
    }
    this.reagents.flags = ReagentFlag.None;
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.reagents.flags = this.reagentFlags;
  }

  /** equip_to_best_slot(): with water in it, never quick-equipped to the head */
  override slotEquipmentPriority(): string[] | null {
    return this.reagents.total ? BUCKET_PRIORITY.filter((s) => s !== "head") : BUCKET_PRIORITY;
  }
}

/** The pestle: used on a mortar with something in it */
export class Pestle extends Item {
  override type = "/obj/item/pestle";
}

export class Mortar extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/mortar";
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50, 100];
  override volume = 100;
  grinded: Item | null = null;

  override altClick(user: Mob) {
    if (!this.grinded) return;
    this.grinded.forceMove(this.dropLocation());
    this.grinded = null;
    user.toChat("You eject the item inside.");
  }

  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    await super.attackBy(I, user, params);
    if (I.isType("/obj/item/pestle")) {
      if (!this.grinded) {
        user.toChat("<span class='warning'>There is nothing to grind!</span>");
        return true;
      }
      if (user instanceof Living && user.getStaminaLoss() > 50) {
        user.toChat("<span class='warning'>You are too tired to work!</span>");
        return true;
      }
      user.toChat("<span class='notice'>You start grinding...</span>");
      if (!(await user.doAfter(2500, this)) || !this.grinded) return true;
      if (user instanceof Living) user.adjustStaminaLoss(40);
      const G = this.grinded as Item & { reagents?: ReagentContainer["reagents"] };
      // food and pills
      if (G.reagents) G.reagents.transferTo(this.reagents, G.reagents.total, 1, true, false, null, true, false, user);
      // prioritize juicing
      if (G.juiceResults) {
        G.onJuice();
        this.reagents.addMany(G.juiceResults);
        user.toChat(`<span class='notice'>You juice ${e(G.name)} into a fine liquid.</span>`);
      } else {
        G.onGrind();
        this.reagents.addMany(G.grindResults);
        user.toChat(`<span class='notice'>You break ${e(G.name)} into powder.</span>`);
      }
      G.qdel();
      this.grinded = null;
      return true;
    }
    if (this.grinded) {
      user.toChat("<span class='warning'>There is something inside already!</span>");
      return true;
    }
    if (I.juiceResults || I.grindResults) {
      I.forceMove(this);
      this.grinded = I;
      return true;
    }
    user.toChat("<span class='warning'>You can't grind this!</span>");
    return true;
  }
}

registerType("/obj/item/reagent_containers/glass", GlassContainer);
registerType("/obj/item/reagent_containers/glass/beaker", Beaker);
registerType("/obj/item/reagent_containers/glass/beaker/plastic", PlasticBeaker);
registerType("/obj/item/reagent_containers/glass/bucket", Bucket);
registerType("/obj/item/pestle", Pestle);
registerType("/obj/item/reagent_containers/glass/mortar", Mortar);

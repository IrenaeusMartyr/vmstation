// Kitchen machines: the gibber (kitchen_machinery/gibber.dm) and the deep fryer (kitchen_machinery/deep_fryer.dm,
// with the deep-fried food holder from food/snacks_bread.dm).
// The gibber takes a carbon dragged in with a grab (stripped of anything not stuck to them unless its manipulators
// are upgraded) and turns them into their species' meat and skin, with what was in their blood, after its
// processing time. The deep fryer fries anything that isn't a tool or a container in its cooking oil: the longer it
// stays in, the more fried it comes out, and a grabbed person's face can be dunked in the hot oil.
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml } from "../../engine/atom";
import { NODROP, Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { INDESTRUCTIBLE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { partRating, componentParts } from "../machinery/construction";
import { Living, GRAB_AGGRESSIVE } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Snack } from "../reagents/containers";
import { Reagents } from "../reagents/holder";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { LoopingSound } from "../looping_sound";

const e = escapeHtml;
/** A typetree type value ({$type} or a string) as a path, if the type exists */
function pathOf(v: unknown): string | null {
  const p = typeof v === "string" ? v : (v as { $type?: string } | null)?.$type;
  return p && typeExists(p) ? p : null;
}

// ---- gibber.dm ----

/** /obj/machinery/gibber */
export class Gibber extends Machinery {
  override type = "/obj/machinery/gibber";
  override occupant: Living | null = null;
  operating = false;
  /** Needs cleaning (the bloody overlay) */
  dirty = false;
  /** gibtime: how long from starting until the meat comes out */
  gibtime = 4000;
  meatProduced = 0;
  /** ignore_clothing: upgraded manipulators can process people still wearing things */
  ignoreClothing = false;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  /** RefreshParts() */
  refreshParts() {
    this.gibtime = 4000;
    this.meatProduced = 0;
    for (const P of componentParts(this)) {
      const rating = Number(resolvedVars(P.type).rating) || 1;
      if (P.isType("/obj/item/stock_parts/matter_bin")) this.meatProduced += rating;
      if (P.isType("/obj/item/stock_parts/manipulator")) {
        this.gibtime -= 5 * rating;
        if (rating >= 2) this.ignoreClothing = true;
      }
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) {
      l.push(`<span class='notice'>The status display reads: Outputting <b>${this.meatProduced}</b> meat slab(s) after <b>${this.gibtime / 1000}</b> seconds of processing.</span>`);
      if (componentParts(this).some((M) => M.isType("/obj/item/stock_parts/manipulator") && (Number(resolvedVars(M.type).rating) || 1) >= 2)) l.push("<span class='notice'>Gibber has been upgraded to process inorganic materials.</span>");
    }
    return l;
  }
  override updateIconState() {
    this.iconState = this.panelOpen ? "grinder_open" : "grinder";
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.dirty) o.push({ icon: this.icon, state: "grbloody" });
    if (this.stat & (NOPOWER | BROKEN)) return o;
    if (!this.occupant) o.push({ icon: this.icon, state: "grjam" });
    else if (this.operating) o.push({ icon: this.icon, state: "gruse" });
    else o.push({ icon: this.icon, state: "gridle" });
    return o;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  containerResist() {
    this.goOut();
  }
  relaymove() {
    this.goOut();
    return 500;
  }
  /** attack_hand(): a grab puts the pulled carbon in; otherwise it starts gibbing */
  override attackHand(user: Mob): boolean {
    if (this.stat & (NOPOWER | BROKEN)) return true;
    if (this.operating) {
      user.toChat("<span class='danger'>It's locked and running.</span>");
      return true;
    }
    if (!this.anchored) {
      user.toChat(`<span class='warning'>${e(this.name)} cannot be used unless bolted to the ground!</span>`);
      return true;
    }
    const L = user.pulling;
    if (L && user.intent === "grab" && L instanceof Living) {
      void this.stuffIn(user, L);
      return true;
    }
    this.startGibbing(user);
    return true;
  }
  private async stuffIn(user: Mob, L: Living) {
    if (!(L instanceof Carbon)) return user.toChat("<span class='warning'>This item is not suitable for the gibber!</span>");
    const C = L;
    if (C.buckledTo || C.buckledMobs.length) return user.toChat(`<span class='warning'>${e(C.name)} is attached to something!</span>`);
    if (!this.ignoreClothing) {
      const worn = C instanceof Human ? [...C.held, ...Object.values(C.slots)] : [...C.held];
      for (const I of worn) if (I && !(I.itemFlags & NODROP)) return user.toChat("<span class='warning'>Subject may not have abiotic items on!</span>");
    }
    user.visibleMessage(`<span class='danger'>${e(user.name)} starts to put ${e(C.name)} into the gibber!</span>`);
    if (await user.doAfter(this.gibtime, this)) {
      if (C && user.pulling === C && !C.buckledTo && !C.buckledMobs.length && !this.occupant) {
        user.visibleMessage(`<span class='danger'>${e(user.name)} stuffs ${e(C.name)} into the gibber!</span>`);
        C.forceMove(this);
        this.occupant = C;
        this.updateIcon();
      }
    }
  }
  /** The "empty gibber" verb */
  eject(user: Mob) {
    if (user.incapacitated()) return;
    this.goOut();
  }
  /** go_out() */
  goOut() {
    for (const c of [...this.contents]) (c as Movable).forceMove(this.getTurf());
    this.occupant = null;
    this.updateIcon();
  }
  /** startgibbing(): the occupant becomes meat (and skin), filled with what was in their blood */
  startGibbing(user: Mob) {
    if (this.operating) return;
    const occupant = this.occupant;
    if (!occupant) {
      this.audibleMessage("<span class='italics'>You hear a loud metallic grinding sound.</span>");
      return;
    }
    this.usePowerOnce(1000);
    this.audibleMessage("<span class='italics'>You hear a loud squelchy grinding sound.</span>");
    this.playSound("sound/machines/juicer.ogg", 50, true);
    this.operating = true;
    this.updateIcon();
    // start shaking: two pixels to one side and back, two hundred times
    const offset = prob(50) ? -2 : 2;
    world.fx({ kind: "animate", id: this.id, offsets: Array.from({ length: 200 }, () => [{ px: offset, py: 0, ms: 20 }, { px: 0, py: 0, ms: 0 }]).flat() }, this);
    const sourcename = occupant.realName || occupant.name;
    const sourcejob = occupant instanceof Human ? occupant.job : null;
    const sourcenutriment = ((occupant as Living & { nutrition?: number }).nutrition ?? 0) / 15;
    let gibtype = "/obj/effect/decal/cleanable/blood/gibs";
    let typeofmeat = "/obj/item/reagent_containers/food/snacks/meat/slab/human";
    let typeofskin: string | null = null;
    if (occupant instanceof Human) {
      typeofmeat = occupant.species.meat ?? typeofmeat;
      typeofskin = occupant.species.skinnedType;
    } else if (occupant instanceof Carbon) {
      const cv = resolvedVars(occupant.type);
      typeofmeat = pathOf(cv.typeOfMeat) ?? "/obj/item/reagent_containers/food/snacks/meat/slab";
      gibtype = pathOf(cv.gibType) ?? gibtype;
      if (occupant.isType("/mob/living/carbon/monkey")) typeofskin = "/obj/item/stack/sheet/animalhide/monkey";
      else if (occupant.isType("/mob/living/carbon/alien")) typeofskin = "/obj/item/stack/sheet/animalhide/xeno";
    }
    const occupantReagents = (occupant as Living & { reagents?: Reagents | null }).reagents ?? null;
    const occupantVolume = occupantReagents?.total ?? 0;
    const allmeat: Item[] = [];
    for (let i = 0; i < this.meatProduced; i++) {
      const newmeat = world.spawn<Item & { reagents?: Reagents; subjectname?: string; subjectjob?: string | null }>(typeofmeat, null);
      newmeat.name = `${sourcename} ${newmeat.name}`;
      if (newmeat.reagents) {
        newmeat.subjectname = sourcename;
        // Fat ones go first
        newmeat.reagents.add("/datum/reagent/consumable/nutriment", sourcenutriment / this.meatProduced);
        if (occupantVolume && occupantReagents) occupantReagents.transferTo(newmeat.reagents, occupantVolume / this.meatProduced);
        if (sourcejob) newmeat.subjectjob = sourcejob;
      }
      allmeat.push(newmeat);
    }
    const skin = typeofskin ? world.spawn<Item>(typeofskin, null) : null;
    log(LogCategory.Attack, `${user.userkey}/${user.name} gibbed ${occupant.userkey ?? "npc"}/${occupant.name}`);
    occupant.death(true);
    if (occupant.client) occupant.ghostize(false);
    occupant.qdel();
    this.occupant = null;
    const produced = this.meatProduced;
    this.addTimer(() => this.makeMeat(skin, allmeat, produced, gibtype), this.gibtime);
  }
  /** make_meat(): the meat and skin fly out, with gibs around */
  makeMeat(skin: Item | null, allmeat: Item[], meatProduced: number, gibtype: string) {
    this.playSound("sound/effects/splat.ogg", 50, true);
    this.operating = false;
    const T = this.getTurf();
    if (!T) return;
    const nearbyTurfs = [...world.turfsInRange(T, 3)].filter((t) => t !== T);
    if (skin) {
      skin.forceMove(this.loc);
      skin.throwAt(pick(nearbyTurfs), meatProduced, 3, null);
    }
    for (let i = 0; i < meatProduced; i++) {
      const meatslab = allmeat[i];
      meatslab.forceMove(this.loc);
      meatslab.throwAt(pick(nearbyTurfs), i + 1, 3, null);
      for (let j = 0; j < meatProduced; j++) {
        const gibturf = pick(nearbyTurfs);
        if (!gibturf.density && world.inView(gibturf, this)) world.spawn(gibtype, gibturf);
      }
    }
    this.operating = false;
    this.updateIcon();
  }
}

/** /obj/machinery/gibber/autogibber: whoever walks into it from its input side is gibbed on the spot */
export class AutoGibber extends Gibber {
  override type = "/obj/machinery/gibber/autogibber";
  inputDir = 1;
  override bumpedBy(AM: Movable) {
    super.bumpedBy(AM);
    if (!(AM instanceof Mob)) return;
    if (AM.loc !== this.getTurf()?.getStep(this.inputDir)) return;
    AM.forceMove(this);
    (AM as Mob & { gib?(): void }).gib?.();
  }
}

// ---- deep_fryer.dm ----

/** Things the fryer won't take: tools and containers */
const DEEPFRY_BLACKLISTED = ["/obj/item/screwdriver", "/obj/item/crowbar", "/obj/item/wrench", "/obj/item/wirecutters", "/obj/item/multitool", "/obj/item/weldingtool", "/obj/item/reagent_containers/glass", "/obj/item/reagent_containers/syringe", "/obj/item/reagent_containers/food/condiment", "/obj/item/storage", "/obj/item/smallDelivery", "/obj/item/his_grace"];
const COOKING_OIL = "/datum/reagent/consumable/cooking_oil";

/** /obj/item/reagent_containers/food/snacks/deepfryholder: whatever went in the fryer, now edible */
export class DeepFryHolder extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/deepfryholder";

  /** Initialize(fried): it looks like the fried thing; food gives up its reagents, anything else sits inside */
  takeFrom(fried: Item) {
    this.name = fried.name;
    this.icon = fried.icon;
    this.iconState = fried.iconState;
    this.color = fried.color;
    this.desc = fried.desc;
    this.addedOverlays = [...fried.overlays];
    this.lefthandFile = fried.lefthandFile;
    this.righthandFile = fried.righthandFile;
    this.itemState = fried.itemState;
    this.wClass = fried.wClass;
    this.slowdown = fried.slowdown;
    this.equipDelaySelf = fried.equipDelaySelf;
    this.equipDelayOther = fried.equipDelayOther;
    this.stripDelay = fried.stripDelay;
    this.speciesException = fried.speciesException;
    this.itemFlags = fried.itemFlags;
    this.objFlags = fried.objFlags;
    if (fried instanceof Snack) {
      fried.reagents.transferTo(this.reagents, fried.reagents.total);
      fried.qdel();
    } else {
      fried.forceMove(this);
      this.trash = fried;
    }
  }
  override destroy() {
    if (this.trash instanceof Item) this.trash.qdel();
    this.trash = null;
    super.destroy();
  }
  /** On_Consume(): the thing inside is gone with the first bite */
  override onConsume(eater: Living | null, user: Mob | null = null) {
    if (this.trash instanceof Item) this.trash.qdel();
    this.trash = null;
    super.onConsume(eater, user);
  }
  /** fry(): how fried it looks depends on how long it was in */
  fry(cookTime = 3000) {
    if (cookTime <= 1500) {
      this.color = "#a66736";
      this.name = `lightly-fried ${this.name}`;
      this.desc = `${this.desc ?? ""} It's been lightly fried in a deep fryer.`;
    } else if (cookTime <= 4900) {
      this.color = "#673f18";
      this.name = `fried ${this.name}`;
      this.desc = `${this.desc ?? ""} It's been fried, increasing its tastiness value by ${Math.floor(Math.random() * 75) + 1}%.`;
    } else if (cookTime <= 5900) {
      this.color = "#3f1704";
      this.name = `deep-fried ${this.name}`;
      this.desc = `${this.desc ?? ""} Deep-fried to perfection.`;
    } else {
      this.color = "#211309";
      this.name = "the physical manifestation of the very concept of fried foods";
      this.desc = "A heavily-fried...something.  Who can tell anymore?";
    }
    (this as DeepFryHolder & { foodtype?: number }).foodtype = ((this as DeepFryHolder & { foodtype?: number }).foodtype ?? 0) | (1 << 9);
  }
}

/** /obj/machinery/deepfryer */
export class DeepFryer extends Machinery {
  override type = "/obj/machinery/deepfryer";
  frying: DeepFryHolder | null = null;
  cookTime = 0;
  /** oil_use: oil used per tick */
  oilUse = 0.05;
  /** fry_speed: how quickly it fries */
  frySpeed = 1;
  fryingFried = false;
  fryingBurnt = false;
  reagents!: Reagents;
  private fryLoop: LoopingSound | null = null;

  override initialize() {
    this.reagents = new Reagents(50, this, ReagentFlag.OpenContainer);
    super.initialize();
    this.fryLoop = new LoopingSound("/datum/looping_sound/deep_fryer", [this], false);
    this.reagents.add(COOKING_OIL, 25);
    this.refreshParts();
  }
  override destroy() {
    this.fryLoop?.qdel();
    this.fryLoop = null;
    super.destroy();
  }
  /** RefreshParts() */
  refreshParts() {
    const oilEfficiency = partRating(this, "/obj/item/stock_parts/micro_laser") || 1;
    this.oilUse = 0.05 - oilEfficiency * 0.0095;
    this.frySpeed = oilEfficiency;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.frying) l.push(`You can make out ${e(this.frying.name)} in the oil.`);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Frying at <b>${this.frySpeed * 100}%</b> speed.<br>Using <b>${this.oilUse * 10}</b> units of oil per second.</span>`);
    return l;
  }
  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (I.isType("/obj/item/reagent_containers/pill")) {
      if (!this.reagents.total) return user.toChat(`<span class='warning'>There's nothing to dissolve ${e(I.name)} in!</span>`), true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} drops ${e(I.name)} into ${e(this.name)}.</span>`, `<span class='notice'>You dissolve ${e(I.name)} in ${e(this.name)}.</span>`);
      const R = (I as Item & { reagents?: Reagents }).reagents;
      if (R) R.transferTo(this.reagents, R.total);
      I.qdel();
      return true;
    }
    if (!this.reagents.has(COOKING_OIL)) return user.toChat(`<span class='warning'>${e(this.name)} has no cooking oil to fry with!</span>`), true;
    if (I.resistanceFlags & INDESTRUCTIBLE) return user.toChat(`<span class='warning'>You don't feel it would be wise to fry ${e(I.name)}...</span>`), true;
    if (I instanceof DeepFryHolder) return user.toChat("<span class='userdanger'>Your cooking skills are not up to the legendary Doublefry technique.</span>"), true;
    if (I.isTool("wrench") || I.isTool("screwdriver")) return super.attackBy(I, user);
    // vmstation: a master chef fries what the blacklist keeps out
    const master = !!user.mind?.traits.has(Trait.MasterChef);
    if ((!master && DEEPFRY_BLACKLISTED.some((t) => I.isType(t))) || I.itemFlags & NODROP) return super.attackBy(I, user);
    if (!this.frying && user.transferItemTo(I, this)) {
      user.toChat(`<span class='notice'>You put ${e(I.name)} into ${e(this.name)}.</span>`);
      const holder = world.spawn<DeepFryHolder>("/obj/item/reagent_containers/food/snacks/deepfryholder", this);
      holder.takeFrom(I);
      this.frying = holder;
      this.iconState = "fryer_on";
      this.fryLoop?.start();
    }
    return true;
  }
  override process() {
    const C = this.reagents.get(COOKING_OIL);
    if (!C) return;
    this.reagents.chemTemp = Number(resolvedVars(COOKING_OIL).fryTemperature) || 450;
    if (this.frying) {
      // Fried foods gain more of the oil thanks to space magic
      this.reagents.transferTo(this.frying.reagents, this.oilUse, this.frySpeed * 3);
      this.cookTime += this.frySpeed;
      if (this.cookTime >= 3000 && !this.fryingFried) {
        // Frying... frying... fried
        this.fryingFried = true;
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.audibleMessage(`<span class='notice'>${e(this.name)} dings!</span>`);
      } else if (this.cookTime >= 6000 && !this.fryingBurnt) {
        this.fryingBurnt = true;
        this.visibleMessage(`<span class='warning'>${e(this.name)} emits an acrid smell!</span>`);
      }
    }
    return undefined;
  }
  override attackAI(_user: Mob) {
    return false;
  }
  /** attack_hand(): takes out what's frying, or dunks a grabbed person's face in the oil */
  override attackHand(user: Mob): boolean {
    if (this.frying) {
      if (this.frying.loc === this) {
        user.toChat(`<span class='notice'>You eject ${e(this.frying.name)} from ${e(this.name)}.</span>`);
        this.frying.fry(this.cookTime);
        this.iconState = "fryer_off";
        this.frying.forceMove(this.getTurf());
        if (user.adjacent(this) && !user.isType("/mob/living/silicon")) user.putInHands(this.frying);
        this.frying = null;
        this.cookTime = 0;
        this.fryingFried = false;
        this.fryingBurnt = false;
        this.fryLoop?.stop();
        return true;
      }
    } else if (user.pulling && user.intent === "grab" && user.pulling instanceof Carbon && this.reagents.total) {
      if ((user as Living).grabState < GRAB_AGGRESSIVE) {
        user.toChat("<span class='warning'>You need a better grip to do that!</span>");
        return true;
      }
      const C = user.pulling;
      user.visibleMessage(`<span class='danger'>${e(user.name)} dunks ${e(C.name)}'s face in ${e(this.name)}!</span>`);
      this.reagents.reaction(C, 1);
      const permeability = 1 - ((C as Carbon & { getPermeabilityProtection?(zones: string[]): number }).getPermeabilityProtection?.(["head"]) ?? 0);
      C.applyDamage(Math.min(30 * permeability, this.reagents.total), "burn", "head");
      this.reagents.removeAll(this.reagents.total / 2);
      C.paralyze(6000);
      user.changeNextMove(800);
      return true;
    }
    return super.attackHand(user);
  }
}

registerType("/obj/machinery/gibber", Gibber);
registerType("/obj/machinery/gibber/autogibber", AutoGibber);
registerType("/obj/machinery/deepfryer", DeepFryer);
registerType("/obj/item/reagent_containers/food/snacks/deepfryholder", DeepFryHolder);

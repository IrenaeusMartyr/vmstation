// What sheets, rods and tiles do to one another (objects/items/stacks/sheets/glass.dm, leather.dm, mineral.dm and
// sheet_types.dm, rods.dm, tiles/tile_types.dm, wrap.dm), and shards of glass
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { messageAdminsHtml } from "../announce";
import { atmosSpawnAir } from "../atmos/air";
import { FeedbackType, SSblackbox } from "../blackbox";
import { caltropCrossed } from "../components/caltrop";
import { addFingerprint } from "../forensics";
import { isStationLevel } from "../levels";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { hasGravity } from "../power/gravity";
import { pick, rand } from "../util";
import { Stack, newStack } from "./items";

const METAL = "/obj/item/stack/sheet/metal";
const isSilicon = (user: Mob) => user.isType("/mob/living/silicon");

// ---- glass ----

/** One sheet and one rod make a reinforced sheet, which takes the old stack's place in the other hand if that was the
 * last of it */
function reinforce(glass: Stack, rods: Stack, user: Mob, result: string, what: string) {
  if (rods.getAmount() < 1 || glass.getAmount() < 1) return user.toChat(`<span class='warning'>You need one rod and one sheet of ${what} to make reinforced ${what}!</span>`);
  const RG = newStack(result, user.getTurf());
  addFingerprint(RG, user);
  const replace = user.getInactiveHeld() === glass;
  rods.use(1);
  glass.use(1);
  if (glass.destroyed && replace && !RG.destroyed) user.putInHands(RG);
}

export class GlassSheet extends Stack {
  override type = "/obj/item/stack/sheet/glass";
  override attackBy(W: Item, user: Mob) {
    addFingerprint(this, user);
    if (W instanceof Stack && W.isType("/obj/item/stack/cable_coil")) {
      if (this.getAmount() < 1 || W.getAmount() < 5) {
        user.toChat("<span class='warning'>You need five lengths of coil and one sheet of glass to make wired glass!</span>");
        return false;
      }
      W.use(5);
      this.use(1);
      user.toChat(`<span class='notice'>You attach wire to the ${e(this.name)}.</span>`);
      addFingerprint(newStack("/obj/item/stack/light_w", user.loc), user);
      return false;
    }
    if (W instanceof Stack && W.isType("/obj/item/stack/rods")) return reinforce(this, W, user, "/obj/item/stack/sheet/rglass", "glass"), false;
    return super.attackBy(W, user);
  }
}

export class PlasmaGlassSheet extends Stack {
  override type = "/obj/item/stack/sheet/plasmaglass";
  override attackBy(W: Item, user: Mob) {
    addFingerprint(this, user);
    if (W instanceof Stack && W.isType("/obj/item/stack/rods")) return reinforce(this, W, user, "/obj/item/stack/sheet/plasmarglass", "plasma glass"), false;
    return super.attackBy(W, user);
  }
}

/** /obj/item/shard */
export class Shard extends Item {
  override type = "/obj/item/shard";
  iconPrefix: string | null = null;

  override initialize() {
    super.initialize();
    const size = pick(["large", "medium", "small"]), spread = { large: 5, medium: 8, small: 12 }[size]!;
    this.iconState = `${this.iconPrefix ?? ""}${size}`;
    this.pixelX = rand(-spread, spread);
    this.pixelY = rand(-spread, spread);
    this.countMess("station_mess_created");
  }
  override destroy() {
    this.countMess("station_mess_destroyed");
    super.destroy();
  }
  private countMess(key: string) {
    const T = this.getTurf();
    if (T && isStationLevel(T.z)) SSblackbox.recordFeedback(FeedbackType.Tally, key, 1, this.name);
  }

  /** afterattack(): it cuts an unprotected hand */
  override afterAttack(A: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(A, user, proximity);
    if (!proximity || this.loc !== user || A.isTurf() || A.isType("/obj/item/storage")) return;
    if (!(user instanceof Living) || user.hasTrait(Trait.PiercImmune)) return;
    if (user instanceof Human ? user.getSlot("gloves") : !user.isType("/mob/living/carbon/monkey")) return;
    user.toChat(`<span class='warning'>${e(this.name)} cuts into your hand!</span>`);
    user.applyDamage(this.force * 0.5, "brute", user.activeHand ? "r_arm" : "l_arm");
  }
  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/lightreplacer")) return I.attackBy(this, user);
    return super.attackBy(I, user);
  }
  override async welderAct(user: Mob, I: Item) {
    await super.welderAct(user, I);
    if (!(await I.useTool(this, user, 0, 50))) return true;
    const NG = newStack("/obj/item/stack/sheet/glass", user.loc);
    user.toChat(`<span class='notice'>You add the newly-formed glass to the stack. It now contains ${NG.amount} sheet${NG.amount === 1 ? "" : "s"}.</span>`);
    this.qdel();
    return true;
  }
  /** Crossed(): a crunch underfoot, and the caltrop component at its force */
  override crossed(thing: Movable) {
    if (thing instanceof Living && hasGravity(this.getTurf())) this.playSound("sound/effects/glass_step.ogg", thing.hasTrait(Trait.LightStep) ? 30 : 50, true);
    caltropCrossed(this, thing, this.force);
  }
}

// ---- rods and tiles ----

export class Rods extends Stack {
  override type = "/obj/item/stack/rods";
  override updateIconState() {
    if (this.isCyborg) return;
    const n = this.getAmount();
    this.iconState = n > 0 && n <= 5 ? `rods-${n}` : "rods";
  }
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.isTool("welder")) {
      if (this.getAmount() < 2) user.toChat("<span class='warning'>You need at least two rods to do this!</span>");
      else if (await W.useTool(this, user, 0, 40)) {
        newStack(METAL, user.loc);
        user.visibleMessage(`${e(user.name)} shaped ${e(this.name)} into metal with ${e(W.name)}.`, `<span class='notice'>You shape ${e(this.name)} into metal with ${e(W.name)}.</span>`, "<span class='italics'>You hear welding.</span>");
        this.use(2);
      }
      return false;
    }
    if (W.isType("/obj/item/reagent_containers/food/snacks")) {
      if (this.amount !== 1) user.toChat("<span class='warning'>You must use a single rod!</span>");
      else if (W.wClass > 2) user.toChat(`<span class='warning'>The ingredient is too big for ${e(this.name)}!</span>`);
      else world.spawn<Item & { initializeCustomFood(base: Item, I: Item, user: Mob): void }>("/obj/item/reagent_containers/food/snacks/customizable/kebab", this.getTurf()).initializeCustomFood(this, W, user);
      return false;
    }
    return super.attackBy(W, user);
  }
}

/** /obj/item/stack/tile: four of those made from a mineral weld back into a sheet */
export class Tile extends Stack {
  override type = "/obj/item/stack/tile";
  mineralType: string | null = null;

  override initialize() {
    super.initialize();
    this.pixelX = rand(-3, 3);
    this.pixelY = rand(-3, 3);
  }
  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    return W.isTool("welder") ? this.reform(W, user) : super.attackBy(W, user);
  }
  private async reform(W: Item, user: Mob): Promise<false> {
    if (this.getAmount() < 4) return user.toChat("<span class='warning'>You need at least four tiles to do this!</span>"), false;
    if (!this.mineralType) return user.toChat("<span class='warning'>You can not reform this!</span>"), false;
    if (!(await W.useTool(this, user, 0, 40))) return false;
    if (this.mineralType === "plasma") {
      atmosSpawnAir(this, "plasma=5;TEMP=1000");
      user.visibleMessage(`<span class='warning'>${e(user.name)} sets the plasma tiles on fire!</span>`, "<span class='warning'>You set the plasma tiles on fire!</span>");
      this.qdel();
      return false;
    }
    const metal = this.mineralType === "metal", into = metal ? "metal" : "a sheet";
    newStack(metal ? METAL : `/obj/item/stack/sheet/mineral/${this.mineralType}`, user.loc);
    user.visibleMessage(`${e(user.name)} shaped ${e(this.name)} into ${into} with the welding tool.`, `<span class='notice'>You shaped ${e(this.name)} into ${into} with the welding tool.</span>`, "<span class='italics'>You hear welding.</span>");
    this.use(4);
    return false;
  }
}

// ---- hides, cardboard, plasma and sandbags ----

/** /obj/item/stack/sheet/animalhide: something sharp takes the hair off, for the washing machine */
export class AnimalHide extends Stack {
  override type = "/obj/item/stack/sheet/animalhide";
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (!W.sharpness) return super.attackBy(W, user);
    this.playSound("sound/weapons/slice.ogg", 50, true, -1);
    const name = e(this.name);
    user.visibleMessage(`${e(user.name)} starts cutting hair off the ${name}.`, `<span class='notice'>You start cutting the hair off the ${name}...</span>`, "<span class='italics'>You hear the sound of a knife rubbing against flesh.</span>");
    if (await user.doAfter(5000, this)) {
      user.toChat(`<span class='notice'>You cut the hair from this ${e(this.singularName)}.</span>`);
      newStack("/obj/item/stack/sheet/hairlesshide", user.getTurf(), 1);
      this.use(1);
    }
    return false;
  }
}

/** /obj/item/stack/sheet/wetleather: dried by heat, a sheet at a time, or all at once in a microwave */
export class WetLeather extends Stack {
  override type = "/obj/item/stack/sheet/wetleather";
  /** Reduced when exposed to high temperatures */
  wetness = 30;
  /** Kelvin to start drying */
  dryingThresholdTemperature = 500;

  override temperatureExpose(air: unknown, temperature: number, volume: number) {
    super.temperatureExpose(air, temperature, volume);
    if (temperature < this.dryingThresholdTemperature || --this.wetness) return;
    newStack("/obj/item/stack/sheet/leather", this.dropLocation(), 1);
    this.wetness = initial<number>(this.type, "wetness") ?? 30;
    this.use(1);
  }
  override microwaveAct(M: Atom | null): Item | null {
    super.microwaveAct(M);
    const leather = newStack("/obj/item/stack/sheet/leather", this.dropLocation(), this.amount);
    this.qdel();
    return leather;
  }
}

export class Cardboard extends Stack {
  override type = "/obj/item/stack/sheet/cardboard";
  override attackBy(I: Item, user: Mob) {
    if (!I.isType("/obj/item/stamp/clown") || this.loc?.isType("/obj/item/storage")) return super.attackBy(I, user);
    const droploc = this.dropLocation();
    if (this.use(1)) {
      I.playSound("sound/items/bikehorn.ogg", 50, true, -1);
      user.toChat("<span class='notice'>You stamp the cardboard! It's a clown box! Honk!</span>");
      world.spawn("/obj/item/storage/box/clown", droploc);
    }
    return false;
  }
}

/** /obj/item/stack/sheet/mineral/plasma: lit, the sheets turn into burning gas */
export class PlasmaSheet extends Stack {
  override type = "/obj/item/stack/sheet/mineral/plasma";
  override attackBy(W: Item, user: Mob) {
    // If the temperature of the object is over 300, then ignite
    if (W.isHot() <= 300) return super.attackBy(W, user);
    const T = this.getTurf();
    messageAdminsHtml(`Plasma sheets ignited by ${e(user.userkey ?? user.name)} in ${T?.x},${T?.y},${T?.z}`);
    log(LogCategory.Game, `Plasma sheets ignited by ${user.userkey}/${user.name} in ${T?.area.name} (${T?.x},${T?.y},${T?.z})`);
    this.fireAct(W.isHot(), 0);
    return true;
  }
  override fireAct(exposedTemperature: number, _exposedVolume: number) {
    atmosSpawnAir(this, `plasma=${this.amount * 10};TEMP=${exposedTemperature}`);
    this.qdel();
  }
}

export class EmptySandbag extends Item {
  override type = "/obj/item/emptysandbag";
  override attackBy(W: Item, user: Mob) {
    if (!(W instanceof Stack) || !W.isType("/obj/item/stack/ore/glass")) return super.attackBy(W, user);
    user.toChat("<span class='notice'>You fill the sandbag.</span>");
    const I = newStack("/obj/item/stack/sheet/mineral/sandbags", this.dropLocation());
    const near = user.adjacent(this) || user.holds(this);
    this.qdel();
    if (near && !isSilicon(user) && !I.destroyed) user.putInHands(I);
    W.use(1);
    return false;
  }
}

/** /obj/item/stack/wrapping_paper: the tube is left once it runs out */
export class WrappingPaper extends Stack {
  override type = "/obj/item/stack/wrapping_paper";
  override use(used: number, transfer = false, check = true): boolean {
    const T = this.getTurf();
    const had = super.use(used, transfer, check);
    if (this.destroyed && !transfer) world.spawn("/obj/item/c_tube", T);
    return had;
  }
}

registerType("/obj/item/stack/sheet/glass", GlassSheet);
registerType("/obj/item/stack/sheet/plasmaglass", PlasmaGlassSheet);
registerType("/obj/item/shard", Shard);
registerType("/obj/item/stack/rods", Rods);
registerType("/obj/item/stack/tile", Tile);
registerType("/obj/item/stack/sheet/animalhide", AnimalHide);
registerType("/obj/item/stack/sheet/wetleather", WetLeather);
registerType("/obj/item/stack/sheet/cardboard", Cardboard);
registerType("/obj/item/stack/sheet/mineral/plasma", PlasmaSheet);
registerType("/obj/item/emptysandbag", EmptySandbag);
registerType("/obj/item/stack/wrapping_paper", WrappingPaper);

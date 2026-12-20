// Grown produce, from modules/hydroponics/grown.dm and growninedible.dm, with the produce that does something
// special from grown/*.dm and the glowshroom structure from objects/effects/glowshroom.dm.
// Produce carries a copy of the seed it grew from: its stats decide the reagents inside (1 + potency * rate of
// each), the sprite's size, and what its trait genes do when it's made, eaten, slipped on, squashed or thrown.
// Produce placed on a map (or spawned by an admin) gets its seed type's default stats at potency 50.
import { logBomber } from "../bomber_log";
import type { ThrownThing } from "../../engine/movable";
import { Trait } from "../../engine/traits";
import { addAntiMagic, ITEM_SLOT } from "../combat/anti_magic";
import { isSubtype } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Snack } from "../reagents/containers";
import { Reagents, REAGENTS, reagentName } from "../reagents/holder";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SimpleAnimal } from "../mobs/simple";
import { explosion } from "../explosion";
import { ChemSmokeSpread } from "../effects/smoke";
import { Seed, TraitGene, type GrownLike } from "./seeds";
import { log, LogCategory } from "../../log";
import { SSobj } from "../../controllers/subsystems";
import { messageAdminsHtml } from "../announce";
import { pick, prob, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const traitsOf = (s: Seed | null) => (s ? s.genes.filter((g): g is TraitGene => g instanceof TraitGene) : []);

/** Initialize(mapload, new_seed): a copy of the parent seed, or the type's own seed at potency 50 */
function takeSeed(self: Item & { seed: Seed | null; seedSource?: Seed | null }) {
  const src = self.seedSource;
  self.seedSource = null;
  const raw = self.seed as unknown;
  self.seed = null;
  if (src instanceof Seed) self.seed = src.copy();
  else {
    const p = pathOf(raw);
    if (p && typeExists(p)) {
      self.seed = world.spawn<Seed>(p, null);
      self.seed.adjustPotency(50 - self.seed.potency);
    }
  }
}

/** /obj/item/reagent_containers/food/snacks/grown */
export class Grown extends Snack implements GrownLike {
  override type = "/obj/item/reagent_containers/food/snacks/grown";
  seed: Seed | null = null;
  /** The parent seed when grown in a tray (passed through spawn vars, like the original's new_seed argument) */
  seedSource: Seed | null = null;
  plantname = "";
  bitesizeMod = 0;
  splatType: string | null = "/obj/effect/decal/cleanable/food/plant_smudge";
  dryGrind = false;
  canDistill = true;
  distillReagent: unknown = null;
  wineFlavor: string | null = null;
  winePower = 10;

  override initialize() {
    super.initialize();
    if (!this.tastes) this.tastes = { [this.name]: 1 };
    takeSeed(this);
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    if (this.driedType === -1) this.driedType = this.type;
    if (this.seed) {
      for (const T of traitsOf(this.seed)) T.onNew(this);
      this.seed.prepareResult(this);
      this.resize = this.seed.potency / 100 + 0.5;
      this.addJuice();
    }
  }
  addJuice() {
    if (!this.reagents) return false;
    if (this.bitesizeMod) this.bitesize = 1 + Math.floor(this.reagents.total / this.bitesizeMod);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const T of traitsOf(this.seed)) if (T.examineLine) l.push(T.examineLine);
    return l;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/plant_analyzer")) {
      let msg = `<span class='info'>*---------*<br> This is a <span class='name'>${e(this.name)}</span>.<br>`;
      if (this.seed) msg += this.seed.analyzerText().replace(/\n/g, "<br>");
      let reag = "";
      if (this.seed) for (const rid of Object.keys(this.seed.reagentsAdd)) reag += `<br><span class='info'>- ${e(this.reagentName(rid))}: ${this.reagents.amount(rid)}</span>`;
      if (reag) msg += `${reag}<br><span class='info'>*---------*</span>`;
      user.toChat(msg);
      return true;
    }
    for (const T of traitsOf(this.seed)) T.onAttackBy(this, item, user);
    if (this.destroyed) return true;
    return super.attackBy(item, user, params);
  }
  reagentName(rid: string) {
    return REAGENTS.has(rid) ? reagentName(rid) : rid;
  }
  override attackSelf(user: Mob) {
    if (this.seed?.getGene("/datum/plant_gene/trait/squash")) return this.squash(user);
    super.attackSelf(user);
  }
  /** throw_impact(): caught produce does nothing, the rest acts on what it hit, and squashes if it can */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (!caught && this.seed) {
      for (const T of traitsOf(this.seed)) T.onThrowImpact(this, hit);
      if (this.seed.getGene("/datum/plant_gene/trait/squash")) this.squash(hit);
    }
    return caught;
  }
  squash(target: Atom) {
    const T = target.getTurf();
    if (!T) return;
    this.forceMove(T);
    const splat = pathOf(this.splatType);
    if (splat?.startsWith("/obj/effect/decal/cleanable/food/plant_smudge")) {
      if (this.fillingColor) {
        const O = world.spawn(splat, T);
        O.color = this.fillingColor;
        O.name = `${this.name} smudge`;
      }
    } else if (splat && typeExists(splat)) world.spawn(splat, T);
    if (this.trash) this.generateTrash(T);
    this.visibleMessage(`<span class='warning'>${e(this.name)} has been squashed.</span>`, undefined, "<span class='italics'>You hear a smack.</span>");
    for (const trait of traitsOf(this.seed)) trait.onSquash(this, target);
    if (this.destroyed) return;
    this.reagents.reaction(T, 1);
    for (const A of [...T.contents]) if (A !== this) this.reagents.reaction(A, 1);
    this.qdel();
  }
  /** On_Consume(): the trait genes get a say on every bite, given whoever did the feeding (usr) */
  override onConsume(eater: Living | null, user: Mob | null = null) {
    if (user instanceof Carbon && this.seed) for (const T of traitsOf(this.seed)) T.onConsume(this, user);
    super.onConsume(eater, user);
  }
  /** generate_trash(): grown trash (peels, shells) keeps the seed */
  override generateTrash(location: Atom | null): Item | null {
    if (typeof this.trash === "string" && isSubtype(this.trash, "/obj/item/grown")) {
      const made = world.spawn<Item>(this.trash, location, { seedSource: this.seed });
      this.trash = null;
      return made;
    }
    return super.generateTrash(location);
  }
  /** grind_requirements() */
  override grindRequirements(user: Mob | null) {
    if (this.dryGrind && !this.dry) {
      user?.toChat(`<span class='warning'>${e(this.name)} needs to be dry before it can be ground up!</span>`);
      return false;
    }
    return true;
  }
  /** on_grind()/on_juice(): the results take the produce's nutriment, which is then removed */
  override onGrind() {
    this.resultsFromNutriment("grindResults");
  }
  override onJuice() {
    this.resultsFromNutriment("juiceResults");
  }
  private resultsFromNutriment(field: "grindResults" | "juiceResults") {
    const self = this as Grown & Record<string, unknown>;
    const res = (self[field] ?? initial(this.type, field)) as Record<string, number> | null;
    if (!res || !Object.keys(res).length) return;
    const nutriment = this.reagents.amount("/datum/reagent/consumable/nutriment");
    const out: Record<string, number> = {};
    for (const k of Object.keys(res)) out[pathOf(k) ?? k] = nutriment;
    self[field] = out;
    this.reagents.remove("/datum/reagent/consumable/nutriment", Infinity);
    this.reagents.remove("/datum/reagent/consumable/nutriment/vitamin", Infinity);
  }
}

/** grown/shell: opening it leaves the trash in your hand */
export class ShellGrown extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/shell";
  override attackSelf(user: Mob) {
    if (!this.trash) return;
    const T = this.generateTrash(this.getTurf());
    this.qdel();
    if (T) {
      user.putInHands(T);
      user.toChat(`<span class='notice'>You open ${e(this.name)}'s shell, revealing a ${e(T.name)}.</span>`);
    }
  }
}

/** /obj/item/grown: things grown that aren't food (logs, flowers, peels, cotton) */
export class GrownItem extends Item implements GrownLike {
  override type = "/obj/item/grown";
  /** microwave_act(): nothing happens, not even dirt */
  override microwaveAct(): Item | null {
    return null;
  }
  seed: Seed | null = null;
  seedSource: Seed | null = null;
  reagents = new Reagents(50, this);
  trash: string | null = null;
  override initialize() {
    super.initialize();
    takeSeed(this);
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    if (this.seed) {
      for (const T of traitsOf(this.seed)) T.onNew(this);
      if (this.seed.product && this.isType(this.seed.product)) this.seed.prepareResult(this);
      this.resize = this.seed.potency / 100 + 0.5;
      this.addJuice();
    }
  }
  addJuice() {
    return !!this.reagents;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/plant_analyzer")) {
      let msg = `<span class='info'>*---------*<br> This is a <span class='name'>${e(this.name)}</span><br>`;
      if (this.seed) msg += this.seed.analyzerText().replace(/\n/g, "<br>");
      user.toChat(`${msg}</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  /** throw_impact(): unless caught, the plant's traits act on what it hit */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!super.throwImpact(hit, TT) && this.seed) for (const T of traitsOf(this.seed)) T.onThrowImpact(this, hit);
    return false;
  }
  squash(_target: Atom) {}
  /** on_grind(): every result scales with potency */
  override onGrind() {
    const self = this as GrownItem & { grindResults?: Record<string, number> };
    const res = self.grindResults ?? (initial(this.type, "grindResults") as Record<string, number> | null);
    if (!res || !this.seed) return;
    const out: Record<string, number> = {};
    for (const k of Object.keys(res)) out[pathOf(k) ?? k] = Math.floor(this.seed.potency);
    self.grindResults = out;
  }
}

// ---- grown/*.dm specials ----

/** cereals.dm meatwheat: crush it into a meat slab */
export class Meatwheat extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/meatwheat";
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} crushes ${e(this.name)} into meat.</span>`, `<span class='notice'>You crush ${e(this.name)} into something that resembles meat.</span>`);
    user.playSound("sound/effects/blobattack.ogg", 50, true);
    const M = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/meat/slab/meatwheat", null);
    this.qdel();
    if (!user.putInHands(M)) M.forceMove(user.getTurf());
  }
}

/** chili.dm ghost chili: warms the hand holding it, unless you wear gloves */
export class GhostChili extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/ghost_chili";
  heldMob: Mob | null = null;
  override pickup(user: Mob) {
    super.pickup(user);
    this.heldMob = user;
    SSobj.processing.add(this);
  }
  process() {
    const m = this.heldMob;
    if (m && this.loc === m && m.isHolding(this)) {
      if (m instanceof Human && m.slots.gloves) return undefined;
      if (m instanceof Living) m.bodytemperature += 15 * 0.02;
      if (prob(10)) m.toChat(`<span class='warning'>Your hand holding ${e(this.name)} burns!</span>`);
      return undefined;
    }
    this.heldMob = null;
    SSobj.processing.delete(this);
    return undefined;
  }
}

/** cotton.dm: pull the fibres into a stack */
export class Cotton extends GrownItem {
  override type = "/obj/item/grown/cotton";
  cottonType = "/obj/item/stack/sheet/cotton";
  cottonName = "raw cotton";
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You pull some ${this.cottonName} out of the ${e(this.name)}!</span>`);
    pileUp(pathOf(this.cottonType) ?? "/obj/item/stack/sheet/cotton", this.seed ? Math.floor(this.seed.potency / 25) : 0, this.cottonName, user);
    this.qdel();
  }
}

/** towercap.dm logs: anything sharp cuts them into planks, and a dried leaf wrapped around one makes a torch */
export class GrownLog extends GrownItem {
  override type = "/obj/item/grown/log";
  plankType = "/obj/item/stack/sheet/mineral/wood";
  plankName = "wooden planks";
  private static readonly WRAPS = ["/obj/item/reagent_containers/food/snacks/grown/tobacco", "/obj/item/reagent_containers/food/snacks/grown/tea", "/obj/item/reagent_containers/food/snacks/grown/ambrosia/vulgaris", "/obj/item/reagent_containers/food/snacks/grown/ambrosia/deus", "/obj/item/reagent_containers/food/snacks/grown/wheat"];
  /** CheckAccepted(): what can be wrapped around it */
  protected checkAccepted(I: Item): boolean {
    return GrownLog.WRAPS.some((t) => I.isType(t));
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.sharpness) {
      user.toChat(`<span class='notice'>You make ${this.plankName} out of ${e(this.name)}!</span>`);
      pileUp(pathOf(this.plankType) ?? "/obj/item/stack/sheet/mineral/wood", this.seed ? Math.floor(this.seed.potency / 25) : 0, this.plankName, user);
      this.qdel();
      return true;
    }
    if (!this.checkAccepted(W)) return super.attackBy(W, user, params);
    if (!(W as Grown).dry) return user.toChat("<span class='warning'>You must dry this first!</span>"), true;
    user.toChat(`<span class='notice'>You wrap ${e(W.name)} around the log, turning it into a torch!</span>`);
    const T = world.spawn<Item>("/obj/item/flashlight/flare/torch", user.loc);
    user.dropItemToGround(W);
    user.putInActiveHand(T);
    W.qdel();
    this.qdel();
    return true;
  }
}
/** Bamboo and steel logs make no torches */
export class BambooLog extends GrownLog {
  override type = "/obj/item/grown/log/bamboo";
  protected override checkAccepted() {
    return false;
  }
}
export class SteelLog extends GrownLog {
  override type = "/obj/item/grown/log/steel";
  protected override checkAccepted() {
    return false;
  }
}

/** Drops a fresh stack at someone's feet, topped up from the unfinished ones already there */
function pileUp(type: string, seedModifier: number, name: string, user: Mob): void {
  type Pile = Item & { amount: number; maxAmount: number };
  const pile = world.spawn<Pile>(type, user.loc, { amount: 1 + seedModifier });
  const old = pile.amount;
  for (const ST of [...(user.loc?.contents ?? [])]) {
    if (ST !== pile && ST.isType(type) && (ST as Pile).amount < (ST as Pile).maxAmount) (ST as Pile).attackBy(pile, user);
  }
  if (pile.amount > old) user.toChat(`<span class='notice'>You add the newly-formed ${name} to the stack. It now contains ${pile.amount} ${name}.</span>`);
}

/** citrus.dm combustible lemon: primed, it goes off like an IED a few seconds later */
export class FireLemon extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/firelemon";
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} primes ${e(this.name)}!</span>`, `<span class='userdanger'>You prime ${e(this.name)}!</span>`);
    logBomber(user, "primed a", this, "for detonation");
    (user as Mob & { throwMode?: boolean }).throwMode = true;
    this.iconState = "firelemon_active";
    this.changed();
    this.playSound("sound/weapons/armbomb.ogg", 75, true, -3);
    this.addTimer(() => this.prime(), rand(10, 60) * 100);
  }
  /** burn(): it goes off as it burns */
  override burn() {
    this.prime();
    super.burn();
  }
  override exAct() {
    this.qdel();
  }
  prime() {
    if (this.destroyed) return;
    const p = this.seed?.potency ?? 0;
    const flame = p <= 30 ? 1 : p <= 50 ? 2 : p <= 70 ? 3 : p <= 90 ? 4 : 5;
    if (this.loc && "unequip" in this.loc) (this.loc as Mob).dropItem(this);
    const t = this.getTurf();
    if (t) explosion(t, -1, -1, 2, 0, true, false, flame);
    this.qdel();
  }
}

/** citrus.dm extradimensional orange: looks different in your hand */
export class Orange3D extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/citrus/orange_3d";
  override pickup(user: Mob) {
    super.pickup(user);
    this.iconState = "orange";
    this.changed();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.iconState = "orang";
    this.changed();
  }
}

/** onion.dm: slicing one lets out its reagents as a smoke */
export class Onion extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/onion";
  override slice(accuracy: number, W: Item, user: Mob): boolean {
    const T = this.getTurf();
    // Slicing destroys the onion, so the smoke is set up beforehand
    const smoke = T && new ChemSmokeSpread().setUpChem(this.reagents, 0, T);
    if (!super.slice(accuracy, W, user)) return false;
    smoke?.start();
    return true;
  }
}

/** grass_carpet.dm: grass (and carpet) bundled into floor tiles */
export class GrassBundle extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/grass";
  stacktype = "/obj/item/stack/tile/grass";
  tileCoefficient = 0.02;
  override attackSelf(user: Mob) {
    user.toChat("<span class='notice'>You prepare the astroturf.</span>");
    let amt = 1 + Math.floor((this.seed?.potency ?? 0) * this.tileCoefficient);
    for (const G of [...(user.getTurf()?.contents ?? [])]) {
      if (!(G instanceof GrassBundle) || G.type !== this.type || G === this) continue;
      amt += 1 + Math.floor((G.seed?.potency ?? 0) * this.tileCoefficient);
      G.qdel();
    }
    world.spawn(pathOf(this.stacktype) ?? "/obj/item/stack/tile/grass", user.getTurf(), { amount: amt });
    this.qdel();
  }
}

/** Produce a sharp edge turns into something (carrot shiv, potato wedges, carved pumpkin, corncob pipe) */
function sharpTransform(self: Item, item: Item, user: Mob, result: string, message: string, toHand: boolean) {
  if (!(item.sharpness > 0)) return false;
  user.toChat(`<span class='notice'>${message}</span>`);
  if (self.loc === user) user.unequip(self, true);
  const made = world.spawn<Item>(result, toHand ? null : user.getTurf());
  self.qdel();
  if (toHand && !user.putInHands(made)) made.forceMove(user.getTurf());
  return true;
}
export class Carrot extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/carrot";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (sharpTransform(this, item, user, "/obj/item/kitchen/knife/carrotshiv", `You sharpen the carrot into a shiv with ${e(item.name)}.`, true)) return true;
    return super.attackBy(item, user, params);
  }
}
export class Potato extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/potato";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (!this.isType("/obj/item/reagent_containers/food/snacks/grown/potato/wedges") && sharpTransform(this, item, user, "/obj/item/reagent_containers/food/snacks/grown/potato/wedges", `You cut the potato into wedges with ${e(item.name)}.`, true)) return true;
    return super.attackBy(item, user, params);
  }
}
export class Pumpkin extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/pumpkin";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (sharpTransform(this, item, user, "/obj/item/clothing/head/hardhat/pumpkinhead", `You carve a face into ${e(this.name)}!`, false)) return true;
    return super.attackBy(item, user, params);
  }
}
export class Corncob extends GrownItem {
  override type = "/obj/item/grown/corncob";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (sharpTransform(this, item, user, "/obj/item/clothing/mask/cigarette/pipe/cobpipe", `You use ${e(item.name)} to fashion a pipe out of the corn cob!`, false)) return true;
    return super.attackBy(item, user, params);
  }
}
/** corn.dm snapcorn: pick snap pops off the cob */
export class Snapcorn extends GrownItem {
  override type = "/obj/item/grown/snapcorn";
  snapPops = 1;
  override addJuice() {
    super.addJuice();
    this.snapPops = Math.max(Math.round((this.seed?.potency ?? 0) / 8), 1);
    return true;
  }
  override attackSelf(user: Mob) {
    user.toChat("<span class='notice'>You pick a snap pop from the cob.</span>");
    const S = world.spawn<Item>("/obj/item/toy/snappop", user.getTurf());
    if (user instanceof Human) user.putInHands(S);
    this.snapPops--;
    if (!this.snapPops) {
      world.spawn("/obj/item/grown/corncob", user.getTurf());
      this.qdel();
    }
  }
}

/** rainbow_bunch.dm: each flower comes in one of eight colours with its crayon powder */
const RAINBOW: [string, string, string][] = [["red", "#DA0000", " This one is in a bright red color."], ["orange", "#FF9300", " This one is in a citrus orange color."], ["yellow", "#FFF200", " This one is in a bright yellow color."], ["green", "#A8E61D", " This one is in a grassy green color."], ["blue", "#00B7EF", " This one is in a soothing blue color."], ["purple", "#DA00FF", " This one is in a vibrant purple color."], ["black", "#1C1C1C", " This one is in a midnight black color."], ["white", "#FFFFFF", " This one is in a pure white color."]];
export class RainbowFlower extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/rainbow_flower";
  override initialize() {
    super.initialize();
    const [c, hex, d] = pick(RAINBOW);
    (this as Grown & { itemColor?: string }).itemColor = c;
    this.color = hex;
    this.desc += d;
    // list_reagents is set after the reagents were made, so (like the original) it only matters to grinders
    (this as Grown & { listReagents?: Record<string, number> }).listReagents = { [`/datum/reagent/colorful_reagent/crayonpowder/${c}`]: 3 };
  }
}

/** random.dm: strange produce brews into wine of random strength */
export class RandomGrown extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/random";
  override initialize() {
    super.initialize();
    this.winePower = rand(10, 150);
    if (prob(1)) this.winePower = 200;
  }
}

/** misc.dm cherry bombs: pluck the stem and the black powder inside heats up */
export class CherryBomb extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/cherry_bomb";
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} plucks the stem from ${e(this.name)}!</span>`, `<span class='userdanger'>You pluck the stem from ${e(this.name)}, which begins to hiss loudly!</span>`);
    logBomber(user, "primed a", this, "for detonation");
    this.prime();
  }
  override deconstruct(disassembled = true) {
    if (!disassembled) this.prime();
    if (!this.destroyed) this.qdel();
  }
  override exAct() {
    this.qdel();
  }
  prime() {
    this.iconState = "cherry_bomb_lit";
    this.changed();
    this.playSound("sound/effects/fuse.ogg", this.seed?.potency ?? 50, false);
    this.reagents.chemTemp = 1000;
    this.reagents.handleReactions();
  }
}

/** flowers.dm sunflower: FLOWER POWER */
export class Sunflower extends GrownItem {
  override type = "/obj/item/grown/sunflower";
  override attack(target: Mob, user: Mob) {
    target.toChat(`<font color='green'><b> ${e(user.name)} smacks you with a sunflower!</font><font color='yellow'><b>FLOWER POWER<b></font>`);
    user.toChat(`<font color='green'>Your sunflower's </font><font color='yellow'><b>FLOWER POWER</b></font><font color='green'>strikes ${e(target.name)}</font>`);
  }
}

/** flowers.dm novaflower: sets people on fire, burns bare hands, loses petals with every hit */
export class Novaflower extends GrownItem {
  override type = "/obj/item/grown/novaflower";
  override addJuice() {
    super.addJuice();
    this.force = Math.round(5 + (this.seed?.potency ?? 0) / 5);
    return true;
  }
  override attack(target: Mob, user: Mob) {
    if (user.playerOnHelpIntent) return;
    super.attack(target, user);
    if (!(target instanceof Living)) return;
    target.toChat(`<span class='danger'>You are lit on fire from the intense heat of the ${e(this.name)}!</span>`);
    target.fireStacks += (this.seed?.potency ?? 0) / 20;
    if (target.igniteMob()) {
      messageAdminsHtml(`${e(user.userkey ?? user.name)} set ${e(target.userkey ?? target.name)} on fire with ${e(this.name)}`);
      log(LogCategory.Attack, `${user.userkey} set ${target.userkey ?? target.name} on fire with ${this.name}`);
    }
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (this.force > 0) this.force -= rand(1, this.force / 3 + 1);
    else {
      user.toChat(`<span class='warning'>All the petals have fallen off the ${e(this.name)} from violent whacking!</span>`);
      this.qdel();
    }
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (user instanceof Human && !user.slots.gloves) {
      user.toChat(`<span class='danger'>The ${e(this.name)} burns your bare hand!</span>`);
      user.adjustFireLoss(rand(1, 5));
    }
  }
}

/** nettle.dm: stings bare hands, loses leaves with every hit; the death nettle stuns as well */
export class Nettle extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/nettle";
  override addJuice() {
    super.addJuice();
    const p = this.seed?.potency ?? 0;
    if (this.isType("/obj/item/reagent_containers/food/snacks/grown/nettle/death")) this.force = Math.round(5 + p / 2.5);
    else if (this.isType("/obj/item/reagent_containers/food/snacks/grown/nettle/basic")) this.force = Math.round(5 + p / 5);
    return true;
  }
  stingHand(user: Mob): boolean {
    if (!(user instanceof Carbon)) return false;
    if (user instanceof Human && user.slots.gloves) return false;
    if (user.hasTrait(Trait.PiercImmune)) return false;
    const arm = user.activeHand === 0 ? "l_arm" : "r_arm";
    user.applyDamage(this.force, "burn", arm);
    user.toChat("<span class='userdanger'>The nettle burns your bare hand!</span>");
    return true;
  }
  override pickup(user: Mob) {
    super.pickup(user);
    const stung = this.stingHand(user);
    if (stung && this.isType("/obj/item/reagent_containers/food/snacks/grown/nettle/death") && prob(50) && user instanceof Living) {
      user.paralyze(10000);
      user.toChat("<span class='userdanger'>You are stunned by the Deathnettle as you try picking it up!</span>");
    }
  }
  override async attack(target: Mob, user: Mob) {
    if (!this.isType("/obj/item/reagent_containers/food/snacks/grown/nettle/death") || user.intent !== Intent.Harm) return super.attack(target, user);
    await super.attack(target, user);
    if (!(target instanceof Living)) return;
    target.toChat("<span class='danger'>You are stunned by the powerful acid of the Deathnettle!</span>");
    log(LogCategory.Attack, `${user.userkey}/${user.name} attacked ${target.userkey ?? "npc"}/${target.name} with ${this.name}`);
    target.eyeBlurry = Math.max(target.eyeBlurry, this.force / 7);
    if (prob(20)) {
      target.unconscious(this.force / 0.3);
      target.paralyze(this.force / 0.75);
    }
    target.dropAllHeld();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (this.force > 0) this.force -= rand(1, this.force / 3 + 1);
    else {
      user.toChat("All the leaves have fallen off the nettle from violent whacking.");
      this.qdel();
    }
  }
}

/** melon.dm holymelon: wards off magic in hand, a use per 20 potency, then turns to ash */
export class Holymelon extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/holymelon";
  override initialize() {
    super.initialize();
    const uses = this.seed ? Math.floor(this.seed.potency / 20) : 1;
    addAntiMagic(this, true, true, false, ITEM_SLOT.HANDS, uses, true, (user, major) => this.blockMagic(user, major), (user) => this.expire(user)); // deliver us from evil o melon god
  }
  /** block_magic(): the component's reaction */
  private blockMagic(user: Mob, major: number) {
    if (major) user.toChat(`<span class='warning'>${e(this.name)} hums slightly, and seems to decay a bit.</span>`);
  }
  private expire(user: Mob) {
    user.toChat(`<span class='warning'>${e(this.name)} rapidly turns into ash!</span>`);
    const t = this.getTurf();
    this.qdel();
    if (t) world.spawn("/obj/effect/decal/cleanable/ash", t);
  }
}

/** mushrooms.dm walking mushroom: plant it and it walks */
export class WalkingMushroom extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/mushroom/walkingmushroom";
  override attackSelf(user: Mob) {
    const t = user.loc;
    if (!t?.isTurf() || t.isType("/turf/open/space")) return;
    const M = world.spawn<SimpleAnimal & { moveToDelay?: number }>("/mob/living/simple_animal/hostile/mushroom", t);
    const S = this.seed!;
    M.maxHealth += Math.floor(S.endurance / 4);
    M.meleeDamageLower += Math.floor(S.potency / 20);
    M.meleeDamageUpper += Math.floor(S.potency / 20);
    if (M.moveToDelay !== undefined) M.moveToDelay -= Math.floor(S.production / 50);
    M.health = M.maxHealth;
    this.qdel();
    user.toChat("<span class='notice'>You plant the walking mushroom.</span>");
  }
}

/** mushrooms.dm glowshroom, glowcap and shadowshroom: plant them on the floor or a wall */
export class GlowshroomGrown extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom";
  effectPath: unknown = "/obj/structure/glowshroom";
  override attackSelf(user: Mob) {
    const t = user.loc;
    if (t?.isType("/turf/open/space")) return;
    if (!t?.isTurf()) return void user.toChat(`<span class='warning'>You need more space to plant ${e(this.name)}.</span>`);
    let maxcount = 1;
    for (const d of [1, 2, 4, 8]) if ((t as Turf).getStep(d)?.isType("/turf/closed")) maxcount++;
    const count = t.contents.filter((c) => c.isType("/obj/structure/glowshroom")).length;
    if (count >= maxcount) return void user.toChat(`<span class='warning'>There are too many shrooms here to plant ${e(this.name)}.</span>`);
    world.spawn(pathOf(this.effectPath) ?? "/obj/structure/glowshroom", t, { seedSource: this.seed });
    user.toChat(`<span class='notice'>You plant ${e(this.name)}.</span>`);
    if (this.isType("/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom/shadowshroom")) investigateLog(this, `was planted by ${keyName(user)} at ${areaCoord(user)}`, InvestigateSubject.Botany);
    this.qdel();
  }
}

/** tomato.dm killer tomato: wake it up and it fights for you (or anyone) */
export class KillerTomato extends Grown {
  override type = "/obj/item/reagent_containers/food/snacks/grown/tomato/killer";
  awakening = false;
  override async attack(target: Mob, user: Mob) {
    if (this.awakening) return void user.toChat("<span class='warning'>The tomato is twitching and shaking, preventing you from eating it.</span>");
    return super.attack(target, user);
  }
  override attackSelf(user: Mob) {
    if (this.awakening || user.loc?.isType("/turf/open/space")) return;
    user.toChat("<span class='notice'>You begin to awaken the Killer Tomato...</span>");
    this.awakening = true;
    this.addTimer(() => this.awaken(), 3000);
  }
  awaken() {
    if (this.destroyed) return;
    const K = world.spawn<SimpleAnimal & { moveToDelay?: number }>("/mob/living/simple_animal/hostile/killertomato", this.getTurf());
    const S = this.seed!;
    K.maxHealth += Math.floor(S.endurance / 3);
    K.meleeDamageLower += Math.floor(S.potency / 10);
    K.meleeDamageUpper += Math.floor(S.potency / 10);
    if (K.moveToDelay !== undefined) K.moveToDelay -= Math.floor(S.production / 50);
    K.health = K.maxHealth;
    K.visibleMessage("<span class='notice'>The Killer Tomato growls as it suddenly awakens.</span>");
    this.qdel();
  }
}

// ---- glowshroom.dm ----
export class Glowshroom extends Structure {
  override type = "/obj/structure/glowshroom";
  override anchored = true;
  override density = false;
  delay = 120000;
  floor = 0;
  generation = 1;
  spreadIntoAdjacentChance = 60;
  myseed: Seed | null = null;
  seedSource: Seed | null = null;
  mutateStats = false;
  override initialize() {
    super.initialize();
    const raw = this.myseed as unknown;
    this.myseed = null;
    if (this.seedSource instanceof Seed) this.myseed = this.seedSource.copy();
    else {
      const p = pathOf(raw) ?? "/obj/item/seeds/glowshroom";
      this.myseed = world.spawn<Seed>(p, null);
    }
    this.seedSource = null;
    const S = this.myseed;
    S.forceMove(this);
    if (this.mutateStats) {
      S.adjustPotency(rand(-3, 6));
      S.adjustYield(rand(-1, 2));
      S.adjustProduction(rand(-3, 6));
      S.adjustEndurance(rand(-3, 6));
    }
    this.delay = this.delay - S.production * 10_000;
    this.objIntegrity = this.maxIntegrity = S.endurance;
    const G = S.getGene("/datum/plant_gene/trait/glow") as TraitGene | null;
    if (G) {
      this.lightRange = G.glowRange(S);
      this.lightPower = G.glowPower(S);
      if (G.glowColor()) this.lightColor = G.glowColor()!;
    }
    this.dir = this.calcDir();
    const base = String(initial(this.type, "iconState") ?? "glowshroom");
    if (!this.floor) {
      if (this.dir === 1) this.pixelY = 32;
      else if (this.dir === 2) this.pixelY = -32;
      else if (this.dir === 4) this.pixelX = 32;
      else if (this.dir === 8) this.pixelX = -32;
      this.iconState = `${base}${rand(1, 3)}`;
    } else this.iconState = base;
    this.changed();
    this.addTimer(() => this.spread(), this.delay);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const g = this.generation;
    const suf = g % 10 === 1 && g % 100 !== 11 ? "st" : g % 10 === 2 && g % 100 !== 12 ? "nd" : g % 10 === 3 && g % 100 !== 13 ? "rd" : "th";
    l.push(`This is a ${g}${suf} generation ${e(this.name)}!`);
    return l;
  }
  spread() {
    if (this.destroyed || this.isType("/obj/structure/glowshroom/single") || !this.myseed) return;
    const own = this.getTurf();
    if (!own) return;
    let planted = 0;
    for (let i = 0; i < this.myseed.yield; i++) {
      if (!prob((1 / (this.generation * this.generation)) * 100)) {
        planted++;
        continue;
      }
      const adjacentOk = prob(this.spreadIntoAdjacentChance);
      const possible: Turf[] = [];
      for (const earth of world.turfsInRange(own, 3)) {
        if (!earth.isType("/turf/open/floor") || earth.isType("/turf/open/lava") || earth.isType("/turf/open/floor/plating/beach/water")) continue;
        if (!world.lineOfSight(own, earth)) continue;
        if (adjacentOk || ![...world.turfsInRange(earth, 1)].some((n) => n.contents.some((c) => c instanceof Glowshroom))) possible.push(earth);
      }
      if (!possible.length) break;
      const newLoc = pick(possible);
      const shroomCount = newLoc.contents.filter((c) => c instanceof Glowshroom).length;
      let placeCount = 1;
      for (const d of [1, 2, 4, 8]) if (newLoc.getStep(d)?.density) placeCount++;
      if (shroomCount >= placeCount) continue;
      const child = world.spawn<Glowshroom>(this.type, newLoc, { seedSource: this.myseed, mutateStats: true });
      child.generation = this.generation + 1;
      planted++;
    }
    if (planted < this.myseed.yield) {
      this.myseed.yield -= planted;
      this.addTimer(() => this.spread(), this.delay);
    }
  }
  calcDir(): number {
    const loc = this.getTurf();
    let direction = 16;
    for (const d of [1, 2, 4, 8]) if (loc?.getStep(d)?.density) direction |= d;
    for (const s of loc?.contents ?? []) {
      if (s === this || !(s instanceof Glowshroom)) continue;
      if (s.floor) direction &= ~16;
      else direction &= ~s.dir;
    }
    const dirs: number[] = [];
    for (let i = 1; i <= 16; i <<= 1) if (direction & i) dirs.push(i);
    if (dirs.length) {
      let d = pick(dirs);
      if (d === 16) {
        this.floor = 1;
        d = 1;
      }
      return d;
    }
    this.floor = 1;
    return 1;
  }
  override temperatureExpose(_air: unknown, temperature: number) {
    if (temperature > 300) this.takeDamage(5, "burn", "melee", false);
  }
  override acidAct() {
    this.visibleMessage(`<span class='danger'>${e(this.name)} melts away!</span>`);
    const t = this.getTurf();
    if (t) world.spawn("/obj/effect/decal/cleanable/molten_object", t).desc = `Looks like this was a ${this.name} some time ago.`;
    this.qdel();
    return true;
  }
  override destroy() {
    this.myseed?.qdel();
    this.myseed = null;
    super.destroy();
  }
}

registerType("/obj/item/reagent_containers/food/snacks/grown", Grown);
registerType("/obj/item/reagent_containers/food/snacks/grown/shell", ShellGrown);
registerType("/obj/item/grown", GrownItem);
registerType("/obj/item/reagent_containers/food/snacks/grown/meatwheat", Meatwheat);
registerType("/obj/item/reagent_containers/food/snacks/grown/ghost_chili", GhostChili);
registerType("/obj/item/grown/cotton", Cotton);
registerType("/obj/item/grown/log", GrownLog);
registerType("/obj/item/grown/log/bamboo", BambooLog);
registerType("/obj/item/grown/log/steel", SteelLog);
registerType("/obj/item/reagent_containers/food/snacks/grown/firelemon", FireLemon);
registerType("/obj/item/reagent_containers/food/snacks/grown/citrus/orange_3d", Orange3D);
registerType("/obj/item/reagent_containers/food/snacks/grown/onion", Onion);
registerType("/obj/item/reagent_containers/food/snacks/grown/grass", GrassBundle);
registerType("/obj/item/reagent_containers/food/snacks/grown/carrot", Carrot);
registerType("/obj/item/reagent_containers/food/snacks/grown/potato", Potato);
registerType("/obj/item/reagent_containers/food/snacks/grown/pumpkin", Pumpkin);
registerType("/obj/item/grown/corncob", Corncob);
registerType("/obj/item/grown/snapcorn", Snapcorn);
registerType("/obj/item/reagent_containers/food/snacks/grown/rainbow_flower", RainbowFlower);
registerType("/obj/item/reagent_containers/food/snacks/grown/random", RandomGrown);
registerType("/obj/item/reagent_containers/food/snacks/grown/cherry_bomb", CherryBomb);
registerType("/obj/item/grown/sunflower", Sunflower);
registerType("/obj/item/grown/novaflower", Novaflower);
registerType("/obj/item/reagent_containers/food/snacks/grown/nettle", Nettle);
registerType("/obj/item/reagent_containers/food/snacks/grown/holymelon", Holymelon);
registerType("/obj/item/reagent_containers/food/snacks/grown/mushroom/walkingmushroom", WalkingMushroom);
registerType("/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom", GlowshroomGrown);
registerType("/obj/item/reagent_containers/food/snacks/grown/tomato/killer", KillerTomato);
registerType("/obj/structure/glowshroom", Glowshroom);

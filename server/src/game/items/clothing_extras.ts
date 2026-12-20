// Smaller clothing behaviours, from the files in modules/clothing: the ushanka's ear flaps, wigs you can restyle, the
// explorer gas mask, the cake hat, the reflector vest, gloves that can be cut or punch faster, beer goggles and
// blindfolds, the detective's candy corn, bandanas worn as neckerchiefs, the cardborg disguise and clothes that never
// come off.
import { escapeHtml as e, ColourPriority } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { SLOT_HEAD, type Item } from "../../engine/item";
import { Intent, NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { initial, subtypesOf } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Clothing, ClothingFlag, Gloves } from "./items";
import { Hardhat, Medal, Under, type Accessory } from "./uniforms";
import { adjustMask } from "./clothing_toggles";
import { Mask } from "./clothing_speech";
import { pocketOf } from "./pockets";
import { Carbon, Human } from "../mobs/human";
import { Living, IncorporealMove } from "../mobs/living";
import { HIT_APPENDS } from "../mobs/species";
import { accessories, hairState } from "../mobs/appearance_data";
import { SSobj } from "../../controllers/subsystems";
import { SSair, atmosSpawnAir } from "../atmos/air";
import { addSqueak } from "../components/squeak";
import { game } from "../hooks";
import { prompts } from "../input";
import { registerUI } from "../ui";
import { pick, prob, theName } from "../util";

const CLICK_CD_RAPID = 200;
const CLOTHING_TRAIT = "clothing";
/** The item's name at the start of a sentence */
const capName = (I: Item) => {
  const n = theName(e(I.name));
  return n[0].toUpperCase() + n.slice(1);
};

/** The ushanka: ear flaps up or down */
export class Ushanka extends Clothing {
  override type = "/obj/item/clothing/head/ushanka";
  earflaps = 1;
  override attackSelf(user: Mob) {
    this.earflaps = this.earflaps ? 0 : 1;
    this.iconState = this.itemState = this.earflaps ? "ushankadown" : "ushankaup";
    user.toChat(`<span class='notice'>You ${this.earflaps ? "lower" : "raise"} the ear flaps on the ushanka.</span>`);
    this.updateIcon();
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
}

/** Wigs: a hairstyle drawn on the head, restyled in hand. The natural wig takes the wearer's hair colour */
export class Wig extends Clothing {
  override type = "/obj/item/clothing/head/wig";
  hairStyle = "Very Long Hair";
  hairColor = "#000";
  /** can the colour be changed by hand? */
  adjustablecolor = true;
  override initialize() {
    if (this.type === "/obj/item/clothing/head/wig/random" || this.type === "/obj/item/clothing/head/wig/natural") this.hairStyle = pick(accessories("hair").filter((a) => a.name !== "Bald")).name;
    if (this.type === "/obj/item/clothing/head/wig/random") this.hairColor = `#${Math.floor(Math.random() * 0x1000).toString(16).padStart(3, "0")}`;
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    if (!hairState(this.hairStyle)) this.iconState = "pwig";
  }
  override buildOverlays(): Overlay[] {
    const s = hairState(this.hairStyle);
    return s ? [{ icon: "icons/mob/human_face", state: s, color: this.hairColor }] : [];
  }
  override wornOverlays(): Overlay[] {
    const s = hairState(this.hairStyle);
    return s ? [{ icon: "icons/mob/human_face", state: s, color: this.hairColor, layer: 14.1 }] : [];
  }
  override attackSelf(user: Mob) {
    const options = accessories("hair").filter((a) => a.name !== "Bald").map((a) => ({ id: a.name, name: a.name }));
    user.client?.openWindow({ id: `picker:wig${this.id}`, kind: "picker", title: "Wig Styling", width: 280, height: 420, data: { ui: "wig", action: "style", arg: "style", extra: { wig: this.id }, options } });
  }
  setStyle(user: Mob, style: string) {
    if (!user.adjacent(this) && !user.holds(this)) return;
    if (style && style !== this.hairStyle && accessories("hair").some((a) => a.name === style && a.name !== "Bald")) {
      this.hairStyle = style;
      user.visibleMessage(`<span class='notice'>${e(user.name)} changes ${e(this.name)}'s hairstyle to ${e(style)}.</span>`, `<span class='notice'>You change ${e(this.name)}'s hairstyle to ${e(style)}.</span>`);
    }
    if (this.adjustablecolor) user.client?.openWindow({ id: `textinput:wigcolor${this.id}`, kind: "textinput", title: "Choose Color", width: 300, height: 160, data: { ui: "wig", action: "color", arg: "text", extra: { wig: this.id }, prompt: "Hair colour (#rrggbb)", text: this.hairColor, maxLength: 7 } });
    this.updateIcon();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.type === "/obj/item/clothing/head/wig/natural" && user instanceof Human && slot === "head") {
      this.hairColor = user.hairColor;
      this.updateIcon();
      user.updateIcon();
    }
  }
}
registerUI("wig", (p, action, params) => {
  const w = world.get(Number(params.wig));
  const u = p.mob;
  if (!(w instanceof Wig) || !u) return;
  if (action === "style") w.setStyle(u, String(params.style ?? ""));
  else if (action === "color" && w.adjustablecolor && (u.adjacent(w) || u.holds(w))) {
    const c = String(params.text ?? "").trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) w.hairColor = c;
    w.updateIcon();
    if (w.loc instanceof Human) w.loc.updateIcon();
  }
});

/** The explorer gas mask: pushed out of the way it packs smaller */
export class ExplorerMask extends Mask {
  override type = "/obj/item/clothing/mask/gas/explorer";
  override initialize() {
    super.initialize();
    if (this.type === "/obj/item/clothing/mask/gas/explorer/folded") this.adjust(null);
  }
  adjust(user: Mob | null) {
    adjustMask(this, user);
    this.wClass = this.maskAdjusted ? 3 : 2;
  }
  override attackSelf(user: Mob) {
    this.adjust(user);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_mask") user.addAction({ id: `adjustmask_${this.id}`, name: "Adjust Mask", icon: this.icon, state: this.iconState, use: (m) => this.adjust(m) });
  }
}

/** The cake hat: light it and it burns, hits for burn damage, and sets things alight around it */
export class CakeHat extends Hardhat {
  override type = "/obj/item/clothing/head/hardhat/cakehat";
  override toggleHelmetLight(user: Mob) {
    super.toggleHelmetLight(user);
    if (this.on) {
      this.force = 15;
      this.throwforce = 15;
      this.damtype = "fire";
      this.hitsound = "sound/weapons/sear.ogg";
      this.heat = 999;
      SSobj.processing.add(this);
    } else {
      this.force = 0;
      this.throwforce = 0;
      this.damtype = "brute";
      this.hitsound = "sound/weapons/tap.ogg";
      this.heat = 0;
      SSobj.processing.delete(this);
    }
  }
  process() {
    if (!this.on || this.destroyed) return SSobj.processing.delete(this);
    let where = this.loc;
    if (where instanceof Human && (where.holds(this) || where.slots.head === (this as unknown as Item))) where = where.loc;
    if (where?.isTurf()) SSair.hotspotExpose(where, 700, 1);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** /obj/item/clothing/suit/armor/laserproof: the reflector vest turns back some of the energy that hits what it covers */
export class ReflectorVest extends Clothing {
  override type = "/obj/item/clothing/suit/armor/laserproof";
  hitReflectChance = 40;
  /** IsReflect(): shot where it isn't covering you, you don't get the reflection bonus */
  override isReflect(defZone: string | null): boolean {
    if (defZone !== "chest" && defZone !== "groin") return false;
    return prob(this.hitReflectChance);
  }
}

// ---- gloves ----
/** gloves/color/fyellow: cheap insulated gloves, as good as luck has them. The worn out ones are drawn from another bag */
export class BudgetGloves extends Gloves {
  override type = "/obj/item/clothing/gloves/color/fyellow";
  protected static readonly grades: number[] = [0, 0.5, 0.5, 0.5, 0.5, 0.75, 1.5];
  override initialize() {
    super.initialize();
    this.siemensCoefficient = pick((this.constructor as typeof BudgetGloves).grades);
  }
}
export class WornOutGloves extends BudgetGloves {
  override type = "/obj/item/clothing/gloves/color/fyellow/old";
  protected static override readonly grades = [0, 0, 0, 0.5, 0.5, 0.5, 0.75];
}

/** gloves/color/black: wirecutters make them fingerless, unless they've been dyed */
export class BlackGloves extends Gloves {
  override type = "/obj/item/clothing/gloves/color/black";
  canBeCut = true;
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.toolBehaviour === "wirecutter" && this.canBeCut && this.iconState === initial(this.type, "iconState")) {
      user.toChat(`<span class='notice'>You snip the fingertips off of ${theName(e(this.name))}.</span>`);
      I.playToolSound(this);
      world.spawn("/obj/item/clothing/gloves/fingerless", this.dropLocation());
      this.qdel();
      return false;
    }
    return super.attackBy(I, user, params);
  }
}

/** gloves/rapid: the Gloves of the North Star punch as fast as you can click, with a battle cry (datum/component/
 *  wearertargeting/punchcooldown) */
export class NorthStarGloves extends Gloves {
  override type = "/obj/item/clothing/gloves/rapid";
  warcry = "AT";
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    void this.changeWarcry(user);
  }
  /** changewarcry() */
  private async changeWarcry(user: Mob) {
    const cry = await prompts.text(user, "Battlecry", "What do you want your battlecry to be? Max length of 6 characters.", 6);
    if (!cry || this.destroyed || user.destroyed || (!user.adjacent(this) && !user.holds(this))) return;
    this.warcry = cry;
  }
  /** reducecooldown() */
  onPunch(M: Human, target: Atom) {
    if (M.intent !== Intent.Harm || !(target instanceof Living)) return;
    M.changeNextMove(CLICK_CD_RAPID);
    if (this.warcry) M.say(this.warcry);
  }
}
world.events.on("humanMeleeUnarmedAttack", (H: Human, target: Atom) => {
  const G = H.slots.gloves as Item | null;
  if (G instanceof NorthStarGloves) G.onPunch(H, target);
});

// ---- glasses ----
/** glasses/sunglasses/reagent: beer goggles also give the barkeeper's way with sliding drinks */
export class BeerGoggles extends Clothing {
  override type = "/obj/item/clothing/glasses/sunglasses/reagent";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (user instanceof Human && slot === "glasses") user.traits.add(Trait.BoozeSlider, CLOTHING_TRAIT);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (user instanceof Living) user.traits.delete(Trait.BoozeSlider, CLOTHING_TRAIT);
  }
}

/** glasses/blindfold */
export class Blindfold extends Clothing {
  override type = "/obj/item/clothing/glasses/blindfold";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "glasses" && user instanceof Living) user.becomeBlind(`blindfold_${this.id}`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (user instanceof Living) user.cureBlind(`blindfold_${this.id}`);
  }
}

/** glasses/blindfold/white: takes the colour of its first wearer's eyes */
export class WhiteBlindfold extends Blindfold {
  override type = "/obj/item/clothing/glasses/blindfold/white";
  coloredBefore = false;
  override equipped(user: Mob, slot: string) {
    if (user instanceof Human && slot === "glasses" && !this.coloredBefore) {
      this.addAtomColour(user.eyeColor.startsWith("#") ? user.eyeColor : `#${user.eyeColor}`, ColourPriority.Fixed);
      this.coloredBefore = true;
      user.updateIcon();
    }
    super.equipped(user, slot);
  }
}

/** glasses/thermal/monocle: different examiners see a different description */
export class ThermalMonocle extends Clothing {
  override type = "/obj/item/clothing/glasses/thermal/monocle";
  override examine(user: Mob) {
    const desc = this.desc ?? "";
    const { gender } = user as Mob & { gender?: string };
    if (gender === "male") this.desc = desc.replace("person", "man");
    else if (gender === "female") this.desc = desc.replace("person", "woman");
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
}

// ---- hats ----
/** head/fedora/det_hat: a flask in its pocket, and a candy corn every two minutes */
export class DetectiveHat extends Clothing {
  override type = "/obj/item/clothing/head/fedora/det_hat";
  candyCooldown = 0;
  override initialize() {
    super.initialize();
    world.spawn("/obj/item/reagent_containers/food/drinks/flask/det", pocketOf(this) ?? this);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>Alt-click to take a candy corn.</span>");
    return out;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return;
    super.altClick(user);
    if (this.loc !== user) return;
    if (this.candyCooldown >= world.time) return void user.toChat("<span class='warning'>You just took a candy corn! You should wait a couple minutes, lest you burn through your stash.</span>");
    user.putInHands(world.spawn<Item>("/obj/item/reagent_containers/food/snacks/candy_corn", this.getTurf()));
    user.toChat("You slip a candy corn from your hat.");
    this.candyCooldown = world.time + 120000;
  }
}

// ---- bandanas ----
/** mask/bandana: folded up to wear on the head, or tied round the neck with an alt-click */
export class Bandana extends Mask {
  override type = "/obj/item/clothing/mask/bandana";
  override attackSelf(user: Mob) {
    adjustMask(this, user);
  }
  override altClick(user: Mob) {
    super.altClick(user);
    const name = theName(e(this.name));
    if (user instanceof Carbon && user.getSlot("wear_mask") === this) return void user.toChat(`<span class='warning'>You can't tie ${name} while wearing it!</span>`);
    if (this.slotFlags & SLOT_HEAD) return void user.toChat(`<span class='warning'>You must undo ${name} before you can tie it into a neckerchief!</span>`);
    const hand = user.held.indexOf(this);
    if (hand < 0) return void user.toChat(`<span class='warning'>You must be holding ${name} in order to tie it!</span>`);
    const nk = world.spawn<Neckerchief>("/obj/item/clothing/neck/neckerchief", user.getTurf());
    nk.name = `${this.name} neckerchief`;
    nk.desc = `${this.desc} It's tied up like a neckerchief.`;
    nk.iconState = this.iconState;
    nk.sourceBandanaType = this.type;
    this.qdel();
    user.putInHand(nk, hand);
    user.visibleMessage(`<span class='notice'>${e(user.name)} ties ${name} up like a neckerchief.</span>`, `<span class='notice'>You tie ${name} up like a neckerchief.</span>`);
  }
}

/** neck/neckerchief: the bandana's own sprite, drawn lower */
export class Neckerchief extends Clothing {
  override type = "/obj/item/clothing/neck/neckerchief";
  sourceBandanaType: string | null = null;
  override wornOverlays(layer = 0): Overlay[] {
    return [...super.wornOverlays(layer), { icon: "icons/mob/mask", state: this.iconState, py: -3, layer: layer + 0.003 }];
  }
  override altClick(user: Mob) {
    super.altClick(user);
    if (!(user instanceof Carbon) || !this.sourceBandanaType) return;
    if (user.getSlot("neck") === this) return void user.toChat(`<span class='warning'>You can't untie ${theName(e(this.name))} while wearing it!</span>`);
    const hand = user.held.indexOf(this);
    if (hand < 0) return void user.toChat(`<span class='warning'>You must be holding ${theName(e(this.name))} in order to untie it!</span>`);
    const band = world.spawn<Item>(this.sourceBandanaType, user.getTurf());
    this.qdel();
    user.putInHand(band, hand);
    user.visibleMessage(`${e(user.name)} unties ${e(this.name)} back into a ${e(band.name)}`, `You untie ${e(this.name)} back into a ${e(band.name)}`);
  }
}

// ---- suits ----
/** suit/space/fragile: the emergency suit tears half the time it's hit, and no longer holds air */
export class FragileSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/fragile";
  torn = false;
  override hitReaction(owner: Mob): boolean {
    if (!this.torn && prob(50)) {
      owner.toChat(`<span class='warning'>${capName(this)} tears from the damage, breaking the air-tight seal!</span>`);
      this.clothingFlags &= ~ClothingFlag.StopsPressureDamage;
      this.name = `torn ${this.name}.`;
      this.desc = "A bulky suit meant to protect the user during emergency situations, at least until someone tore a hole in the suit.";
      this.torn = true;
      this.playSound("sound/weapons/slashmiss.ogg", 50, true);
      this.playSound("sound/effects/refill.ogg", 50, true);
    }
    return false;
  }
}

// suit/cardborg/disguise(): in the whole costume you look like a robot to robots, including yourself because you're
// totally a robot
const isCardborg = (M: Atom): M is Human => M instanceof Human && !!M.slots.wear_suit?.isType("/obj/item/clothing/suit/cardborg") && !!M.slots.head?.isType("/obj/item/clothing/head/cardborg");
const baseViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  const out = baseViewerAppearance(viewer, target, ap);
  if ((viewer !== target && !viewer.isType("/mob/living/silicon")) || !isCardborg(target)) return out;
  // Gotta look realistic
  return { ...out, icon: "icons/mob/robots", state: "robot", color: undefined, overlays: [{ icon: "icons/mob/robots", state: "robot_e" }] };
};

// ---- jumpsuits ----
/** under/color/random: one of the ordinary colours, on whoever it was put on */
export class RandomJumpsuit extends Under {
  override type = "/obj/item/clothing/under/color/random";
  override initialize() {
    super.initialize();
    const not = [this.type, "/obj/item/clothing/under/color/grey/glorf", "/obj/item/clothing/under/color/black/ghost"];
    const C = world.spawn<Item>(pick(subtypesOf("/obj/item/clothing/under/color").filter((p) => !not.includes(p))), this.loc);
    const H = this.loc;
    this.qdel();
    // Or else you end up with naked assistants running around everywhere
    if (H instanceof Human && !H.equipToSlot(C, "w_uniform")) C.qdel();
  }
}

/** under/color/grey/glorf: the ancient jumpsuit, and what its wearers say when they're hit */
export class AncientJumpsuit extends Under {
  override type = "/obj/item/clothing/under/color/grey/glorf";
  override hitReaction(owner: Mob): boolean {
    if (owner instanceof Human) void owner.forcesay(HIT_APPENDS);
    return false;
  }
}

/** under/costume/maid: comes with its apron */
export class MaidCostume extends Under {
  override type = "/obj/item/clothing/under/costume/maid";
  override initialize() {
    super.initialize();
    this.attachAccessory(world.spawn<Accessory>("/obj/item/clothing/accessory/maidapron", this), null);
  }
}

/** accessory/medal/plasma: made of plasma, and of course it's flammable */
export class PlasmaMedal extends Medal {
  override type = "/obj/item/clothing/accessory/medal/plasma";
  override temperatureExpose(_air: unknown, exposedTemperature: number, _exposedVolume: number) {
    if (exposedTemperature <= 300) return;
    atmosSpawnAir(this, `plasma=20;TEMP=${exposedTemperature}`);
    this.visibleMessage(`<span class='danger'> ${capName(this)} bursts into flame!</span>`);
    this.qdel();
  }
}

/** The shamebrero, the poncho of shame and the cult ghosts' jumpsuit: once on, they never come off */
for (const type of ["/obj/item/clothing/head/sombrero/shamebrero", "/obj/item/clothing/suit/poncho/ponchoshame"])
  registerType(type, class extends Clothing {
    override type = type;
    override initialize() {
      super.initialize();
      this.itemFlags |= NODROP;
    }
  });
registerType("/obj/item/clothing/under/color/black/ghost", class extends Under {
  override type = "/obj/item/clothing/under/color/black/ghost";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
});
/** The clown's jumpsuit honks */
registerType("/obj/item/clothing/under/rank/civilian/clown", class extends Under {
  override type = "/obj/item/clothing/under/rank/civilian/clown";
  override initialize() {
    super.initialize();
    addSqueak(this, { "sound/items/bikehorn.ogg": 1 }, 50);
  }
});

/** What the spooky ghost makes of its wearer (its user_vars_to_edit) */
const SPOOKY = { name: "Spooky Ghost", realName: "Spooky Ghost", incorporealMove: IncorporealMove.Basic, alpha: 150 };
type Spooked = { -readonly [K in keyof typeof SPOOKY]: (typeof SPOOKY)[K] };

/** /obj/item/clothing/suit/spookyghost: a bedsheet that makes its wearer a see-through ghost who walks through walls */
export class SpookyGhostSuit extends Clothing {
  override type = "/obj/item/clothing/suit/spookyghost";
  /** user_vars_remembered */
  private remembered: Spooked | null = null;

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_suit" || !(user instanceof Living)) return;
    const { name, realName, incorporealMove, alpha } = user;
    this.remembered = { name, realName, incorporealMove, alpha } as Spooked;
    Object.assign(user, SPOOKY);
    user.updateIcon();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    const before = this.remembered;
    if (!before || !(user instanceof Living)) return;
    this.remembered = null;
    // Whatever is no longer what the suit made it is best left alone
    for (const k of Object.keys(SPOOKY) as (keyof Spooked)[]) if (user[k] === SPOOKY[k]) Object.assign(user, { [k]: before[k] });
    user.updateIcon();
  }
}
registerType("/obj/item/clothing/suit/spookyghost", SpookyGhostSuit);

registerType("/obj/item/clothing/gloves/color/fyellow", BudgetGloves);
registerType("/obj/item/clothing/gloves/color/fyellow/old", WornOutGloves);
registerType("/obj/item/clothing/gloves/color/black", BlackGloves);
registerType("/obj/item/clothing/gloves/rapid", NorthStarGloves);
registerType("/obj/item/clothing/glasses/sunglasses/reagent", BeerGoggles);
registerType("/obj/item/clothing/glasses/blindfold", Blindfold);
registerType("/obj/item/clothing/glasses/blindfold/white", WhiteBlindfold);
registerType("/obj/item/clothing/glasses/thermal/monocle", ThermalMonocle);
registerType("/obj/item/clothing/head/fedora/det_hat", DetectiveHat);
registerType("/obj/item/clothing/mask/bandana", Bandana);
registerType("/obj/item/clothing/neck/neckerchief", Neckerchief);
registerType("/obj/item/clothing/suit/space/fragile", FragileSuit);
registerType("/obj/item/clothing/under/color/random", RandomJumpsuit);
registerType("/obj/item/clothing/under/color/grey/glorf", AncientJumpsuit);
registerType("/obj/item/clothing/under/costume/maid", MaidCostume);
registerType("/obj/item/clothing/accessory/medal/plasma", PlasmaMedal);
registerType("/obj/item/clothing/head/ushanka", Ushanka);
registerType("/obj/item/clothing/head/wig", Wig);
registerType("/obj/item/clothing/mask/gas/explorer", ExplorerMask);
registerType("/obj/item/clothing/head/hardhat/cakehat", CakeHat);
registerType("/obj/item/clothing/suit/armor/laserproof", ReflectorVest);

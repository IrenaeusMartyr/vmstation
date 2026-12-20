// Two-handed weapons (game/objects/items/twohanded.dm, the toy double-bladed sword from toys.dm). The fire axe and bone
// axe, wielded, smash windows and grilles in a swing. The double-bladed energy sword lights up (and burns) only wielded,
// takes a random blade colour or a rainbow once multitooled, reflects energy bolts and blocks while wielded, spins
// through half its hits and impales the clumsy; hulks can neither wield nor pick it up lit. Spears take a plasma glass
// tip and grenades for an explosive lance with an alt-click war cry; the Grey Tide sends out illusions of its wielder.
// Demonic pitchforks burn anyone with a soul who isn't a devil, and the ascended one blasts walls apart. The vibro sword
// parries everything and deflects bullets wielded.
import { addJousting, getJousting } from "../components/jousting";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, type AttackType } from "../../engine/item";
import { Intent, Mob } from "../../engine/mob";
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { hotspotExpose } from "../atmos/air";
import { addFingerprint, cleanAct, CLEAN_STRENGTH_BLOOD } from "../forensics";
import { Carbon, Human } from "../mobs/human";
import { Living, HEALTH_THRESHOLD_CRIT } from "../mobs/living";
import { takeBodypartDamage } from "../mobs/bodyparts";
import { Trait } from "../../engine/traits";
import { TwoHanded } from "./gear";
import { prompts } from "../input";
import { isDevil, ownsSoul } from "../antag/devil";
import { pick, prob, rand, pS, pTheir, pThem, pThey } from "../util";
import { sleep } from "../../engine/datum";

const IS_SHARP = 1;
const LIGHT_COLOR_RED = "#FA8282";
const LIGHT_COLOR_GREEN = "#64C864";
const LIGHT_COLOR_LIGHT_CYAN = "#7DE1E1";
const LIGHT_COLOR_LAVENDER = "#9B51FF";
const BULLET_FLYBYS = ["sound/weapons/bulletflyby.ogg", "sound/weapons/bulletflyby2.ogg", "sound/weapons/bulletflyby3.ogg"];

const isHulk = (m: Mob) => !!(m as Mob & { hasMutation?(t: string): boolean }).hasMutation?.("/datum/mutation/human/hulk");

// ---- fire axes ----

/** /obj/item/twohanded/fireaxe: wielded, windows and grilles go down in one swing */
export class FireAxe extends TwoHanded {
  override type = "/obj/item/twohanded/fireaxe";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !this.wielded) return;
    const O = target as Atom & { takeDamage?(amount: number, type: "brute", flag: "melee", sound: boolean): number };
    if (target.isType("/obj/structure/window")) O.takeDamage?.(200, "brute", "melee", false);
    else if (target.isType("/obj/structure/grille")) O.takeDamage?.(40, "brute", "melee", false);
  }
}

// ---- double-bladed energy swords ----

const SABER_LIGHTS: Record<string, string> = { red: LIGHT_COLOR_RED, green: LIGHT_COLOR_GREEN, blue: LIGHT_COLOR_LIGHT_CYAN, purple: LIGHT_COLOR_LAVENDER };

/** /obj/item/twohanded/dualsaber */
export class DualSaber extends TwoHanded {
  override type = "/obj/item/twohanded/dualsaber";
  wClassOn = 4;
  hacked = false;
  /** TWICE AS BRIGHT AS A REGULAR ESWORD */
  brightnessOn = 6;
  possibleColors = ["red", "blue", "green", "purple"];
  itemColor = "green";

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/twohanded/dualsaber/green")) this.possibleColors = ["green"];
    else if (this.isType("/obj/item/twohanded/dualsaber/red")) this.possibleColors = ["red"];
    else if (this.isType("/obj/item/twohanded/dualsaber/blue")) this.possibleColors = ["blue"];
    else if (this.isType("/obj/item/twohanded/dualsaber/purple")) this.possibleColors = ["purple"];
    if (this.possibleColors.length) {
      this.itemColor = pick(this.possibleColors);
      this.lightColor = SABER_LIGHTS[this.itemColor] ?? this.lightColor;
    }
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** update_icon(): the lit blade in its colour; the blade sheds any blood */
  override updateIconState() {
    this.iconState = this.wielded ? `dualsaber${this.itemColor}1` : "dualsaber0";
    cleanAct(this, CLEAN_STRENGTH_BLOOD);
  }

  override attack(target: Mob, user: Mob): unknown {
    if (isHulk(user)) {
      user.toChat("<span class='warning'>You grip the blade too hard and accidentally close it!</span>");
      this.unwield(user);
      return undefined;
    }
    const out = super.attack(target, user);
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && this.wielded && prob(40)) {
      this.impale(user);
      return out;
    }
    if (this.wielded && prob(50)) void this.jediSpin(user);
    return out;
  }

  /** jedi_spin(): round and round, with a flip every time it faces west */
  async jediSpin(user: Mob) {
    for (const dir of [1, 2, 4, 8, 4, 2, 1, 2, 4, 8, 4, 2]) {
      user.dir = dir;
      if (dir === 8) user.emote("flip");
      await sleep(1);
    }
  }

  /** impale(): the clumsy twirl right into it */
  impale(user: Living) {
    user.toChat(`<span class='warning'>You twirl around a bit before losing your balance and impaling yourself on ${e(this.name)}.</span>`);
    if (this.forceWielded) takeBodypartDamage(user as Carbon, 20, 25, 0, true, null, true);
    else user.adjustStaminaLoss(25);
  }

  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    return this.wielded ? super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType) : false;
  }

  /** attack_hulk(): still lit on the ground, the meaty hands leave it alone */
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (this.wielded) {
      user.toChat("<span class='warning'>You can't pick up such dangerous item with your meaty hands without losing fingers, better not to!</span>");
      return true;
    }
    return super.attackHulk(user, doesAttackAnimation);
  }

  override wield(user: Mob) {
    if (isHulk(user)) {
      user.toChat("<span class='warning'>You lack the grace to wield this!</span>");
      return;
    }
    super.wield(user);
    if (!this.wielded) return;
    this.sharpness = IS_SHARP;
    this.wClass = this.wClassOn;
    this.hitsound = "sound/weapons/blade1.ogg";
    SSobj.processing.add(this);
    this.lightRange = this.brightnessOn;
  }

  override unwield(user: Mob | null, showMessage = true) {
    this.sharpness = Number(initial(this.type, "sharpness") ?? 0);
    this.wClass = Number(initial(this.type, "wClass") ?? 2);
    super.unwield(user, showMessage);
    this.hitsound = "swing_hit";
    SSobj.processing.delete(this);
    this.lightRange = 0;
  }

  /** process(): a hacked blade cycles its colours, and a lit one is an open flame */
  process() {
    if (!this.wielded) return PROCESS_KILL;
    if (this.hacked) this.lightColor = pick([LIGHT_COLOR_RED, LIGHT_COLOR_GREEN, LIGHT_COLOR_LIGHT_CYAN, LIGHT_COLOR_LAVENDER]);
    const T = this.getTurf();
    if (T) hotspotExpose(T, 700, 5);
    return undefined;
  }

  override isReflect(): boolean {
    return this.wielded;
  }

  /** ignition_effect(): lighting things the way an energy sword does, then spinning about */
  override ignitionEffect(A: Atom, user: Mob): string {
    if (!this.wielded) return "";
    const inMouth = user instanceof Human && user.slots.wear_mask ? `, barely missing ${pTheir(user)} nose` : "";
    const out = `<span class='warning'>${e(user.name)} swings ${pTheir(user)} ${e(this.name)}${inMouth}. ${pThey(user, true)} light${pS(user)} ${pTheir(user)} ${e(A.name)} in the process.</span>`;
    if (this.hitsound) this.playSound(this.hitsound, this.getClampedVolume(), true, -1);
    addFingerprint(this, user);
    // Light your candles while spinning around the room
    void this.jediSpin(user);
    return out;
  }

  override attackBy(item: Item, user: Mob) {
    if (!item.isTool("multitool")) return super.attackBy(item, user);
    if (!this.hacked) {
      this.hacked = true;
      user.toChat("<span class='warning'>2XRNBW_ENGAGE</span>");
      this.itemColor = "rainbow";
      this.updateIcon();
    } else user.toChat("<span class='warning'>It's starting to look like a triple rainbow - no, nevermind.</span>");
    return true;
  }
}

/** /obj/item/twohanded/dualsaber/toy: plastic, so it neither blocks nor reflects */
export class ToyDualSaber extends DualSaber {
  override type = "/obj/item/twohanded/dualsaber/toy";
  override hitReaction(): boolean {
    return false;
  }
  override isReflect(): boolean {
    return false;
  }
}

// ---- spears ----

/** The grenade the next explosive lance is made with: new /obj/item/twohanded/spear/explosive(loc, G) */
let lanceGrenade: Item | null = null;

/** /obj/item/twohanded/spear */
export class Spear extends TwoHanded {
  override type = "/obj/item/twohanded/spear";
  warCry = "AAAAARGH!!!";
  iconPrefix = "spearglass";

  override initialize() {
    super.initialize();
    addJousting(this);
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    getJousting(this)?.onEquip(user);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    getJousting(this)?.onDrop(user);
  }

  override updateIconState() {
    this.iconState = `${this.iconPrefix}${this.wielded ? 1 : 0}`;
  }

  /** CheckParts(): a plasma glass tip makes it sharper, and a grenade makes it an explosive lance */
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const tip = this.contents.find((c) => c.isType("/obj/item/shard"));
    if (tip?.isType("/obj/item/shard/plasma")) {
      this.forceWielded = 19;
      this.forceUnwielded = 11;
      this.throwforce = 21;
      this.iconPrefix = "spearplasma";
    }
    this.updateIcon();
    tip?.qdel();
    const G = this.contents.find((c) => c.isType("/obj/item/grenade")) as Item | undefined;
    if (!G) return;
    lanceGrenade = G;
    const lance = world.spawn<Spear>("/obj/item/twohanded/spear/explosive", this.loc);
    lanceGrenade = null;
    lance.forceWielded = this.forceWielded;
    lance.forceUnwielded = this.forceUnwielded;
    lance.throwforce = this.throwforce;
    lance.iconPrefix = this.iconPrefix;
    this.qdel();
  }
}

/** /obj/item/twohanded/spear/explosive: a grenade on the end, set off on the first wielded hit with a war cry */
export class ExplosiveSpear extends Spear {
  override type = "/obj/item/twohanded/spear/explosive";
  explosive: (Item & { prime(): void }) | null = null;

  override initialize() {
    super.initialize();
    // For admin-spawned explosive lances
    const G = (lanceGrenade ?? world.spawn<Item>("/obj/item/grenade/iedcasing", null)) as Item & { prime(): void };
    G.forceMove(this);
    this.explosive = G;
    this.desc = `A makeshift spear with ${G.name} attached to it`;
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = `spearbomb${this.wielded ? 1 : 0}`;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>Alt-click to set your war cry.</span>");
    return out;
  }

  override altClick(user: Mob) {
    // canUseTopic(BE_CLOSE)
    if (user.incapacitated() || !user.adjacent(this)) return;
    super.altClick(user);
    if (this.loc !== user) return;
    void prompts.text(user, "", "What do you want your war cry to be? You will shout it when you hit someone in melee.", 50).then((input) => {
      const cry = (input ?? "").replace(/[<>]/g, "").trim();
      if (cry) this.warCry = cry;
    });
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !this.wielded || !this.explosive) return;
    user.say(this.warCry);
    this.explosive.forceMove(target);
    this.explosive.prime();
    this.qdel();
  }
}

/** /obj/item/twohanded/spear/grey_tide: each hit on the conscious may call up an illusion of its wielder */
export class GreyTide extends Spear {
  override type = "/obj/item/twohanded/spear/grey_tide";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !(user instanceof Living)) return;
    const own = `greytide(${user.id})`;
    if (!user.faction.includes(own)) user.faction.push(own);
    if (!(target instanceof Living) || target.isType("/mob/living/simple_animal/hostile/illusion")) return;
    if (target.stat || !prob(50)) return;
    const M = world.spawn<Living & { copyParent(original: Living, life: number, hp: number, damage: number, replicate: number): void; giveTarget(t: Atom): void }>("/mob/living/simple_animal/hostile/illusion", user.loc);
    M.faction = [...user.faction];
    M.copyParent(user, 100, user.health / 2.5, 12, 30);
    M.giveTarget(target);
  }
}

// ---- binoculars ----

/** world.view, and CONFIG default_view (15x15) as a half-width */
const WORLD_VIEW = 7;
/** world.icon_size */
const ICON_SIZE = 32;

/** /obj/item/twohanded/binoculars: held up to the eyes (wielded) the view widens and looks ten tiles the way you face,
 *  until you move */
export class Binoculars extends TwoHanded {
  override type = "/obj/item/twohanded/binoculars";
  listeningTo: Mob | null = null;
  zoomOutAmt = 6;
  zoomAmt = 10;

  override destroy() {
    this.listeningTo = null;
    super.destroy();
  }

  override wield(user: Mob) {
    super.wield(user);
    if (!this.wielded) return;
    // RegisterSignal(user, COMSIG_MOVABLE_MOVED, PROC_REF(unwield)): the "mobMoved" listener below
    this.listeningTo = user;
    user.visibleMessage(`${e(user.name)} holds ${e(this.name)} up to ${pTheir(user)} eyes.`, `You hold ${e(this.name)} up to your eyes.`);
    this.itemState = "binoculars_wielded";
    // regenerate_icons()
    user.updateIcon();
    const C = user.client;
    if (!C) return;
    let x = 0;
    let y = 0;
    switch (user.dir) {
      case NORTH:
        y = this.zoomAmt;
        break;
      case EAST:
        x = this.zoomAmt;
        break;
      case SOUTH:
        y = -this.zoomAmt;
        break;
      case WEST:
        x = -this.zoomAmt;
        break;
    }
    C.setViewRange(WORLD_VIEW + this.zoomOutAmt);
    C.pixelX = ICON_SIZE * x;
    C.pixelY = ICON_SIZE * y;
  }

  override unwield(user: Mob | null, showMessage = true) {
    super.unwield(user, showMessage);
    // UnregisterSignal(listeningTo, COMSIG_MOVABLE_MOVED)
    this.listeningTo = null;
    if (!user) return;
    user.visibleMessage(`${e(user.name)} lowers ${e(this.name)}.`, `You lower ${e(this.name)}.`);
    this.itemState = "binoculars";
    // regenerate_icons()
    user.updateIcon();
    if (user.client) {
      // regenerate_icons()
    user.updateIcon();
      const C = user.client;
      C.setViewRange(WORLD_VIEW);
      C.pixelX = 0;
      C.pixelY = 0;
    }
  }
}

/** COMSIG_MOVABLE_MOVED on whoever holds binoculars up: a step, or being moved, lowers them */
const binocularsMoved = (m: Mob) => {
  for (const I of m.held) if (I instanceof Binoculars && I.wielded && I.listeningTo === m) I.unwield(m);
};
world.events.on("mobMoved", binocularsMoved);
world.events.on("movableMoved", (AM: Atom) => {
  if (!(AM instanceof Mob)) return;
  for (const B of AM.held) if (B instanceof Binoculars && B.listeningTo === AM) B.unwield(AM);
});

// ---- pitchforks ----

/** /obj/item/twohanded/pitchfork/demonic: it burns anyone with a soul who isn't a devil */
export class DemonicPitchfork extends TwoHanded {
  override type = "/obj/item/twohanded/pitchfork/demonic";
  override initialize() {
    super.initialize();
    this.lightRange = 3;
    this.lightPower = 6;
    this.lightColor = LIGHT_COLOR_RED;
  }
  private sinner(user: Mob) {
    return !!user.mind && ownsSoul(user) && !isDevil(user);
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (!(user instanceof Living) || !this.sinner(user)) return;
    user.visibleMessage(`<span class='warning'>As ${e(user.name)} picks ${e(this.name)} up, ${e(user.name)}'s arms briefly catch fire.</span>`, `<span class='warning'>"As you pick up ${e(this.name)} your arms ignite, reminding you of all your past sins."</span>`);
    if (user instanceof Human) user.applyDamage(rand(this.force / 2, this.force), "burn", pick(["l_arm", "r_arm"]));
    else user.adjustFireLoss(rand(this.force / 2, this.force));
  }
  override attack(target: Mob, user: Mob): unknown {
    if (user instanceof Living && this.sinner(user)) {
      user.toChat(`<span class='warning'>${e(this.name)} burns in your hands.</span>`);
      user.applyDamage(rand(this.force / 2, this.force), "burn", pick(["l_arm", "r_arm"]));
    }
    return super.attack(target, user);
  }
}

/** /obj/item/twohanded/pitchfork/demonic/ascended: wielded, walls are blasted apart */
export class AscendedPitchfork extends DemonicPitchfork {
  override type = "/obj/item/twohanded/pitchfork/demonic/ascended";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !this.wielded || !target.isType("/turf/closed/wall")) return;
    const W = target as Atom & { breakWall(): unknown; scrapeAway(): unknown };
    user.visibleMessage(`<span class='danger'>${e(user.name)} blasts ${e(target.name)} with ${e(this.name)}!</span>`);
    target.playSound("sound/magic/disintegrate.ogg", 100, true);
    W.breakWall();
    W.scrapeAway();
  }
}

// ---- the vibro sword ----

/** /obj/item/twohanded/vibro_weapon: wielded, twice the block chance, and bullets too */
export class VibroWeapon extends TwoHanded {
  override type = "/obj/item/twohanded/vibro_weapon";
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, finalBlockChance: number, _damage: number, attackType: AttackType): boolean {
    if (this.wielded) finalBlockChance *= 2;
    if (!this.wielded && attackType === "projectile") return false;
    if (!prob(finalBlockChance)) return false;
    if (attackType === "projectile") {
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} deflects ${attackText} with ${e(this.name)}!</span>`);
      this.playSound(pick(BULLET_FLYBYS), 75, true);
    } else owner.visibleMessage(`<span class='danger'>${e(owner.name)} parries ${attackText} with ${e(this.name)}!</span>`);
    return true;
  }
}


// ---- the bo staff (sleeping_carp.dm) ----

/** /obj/item/twohanded/bostaff: blocks only wielded; wielded, a disarm-intent strike on a human beats their stamina
 *  down and can knock out cold anyone it leaves in crit. Honour forbids striking the downed, and the clumsy club
 *  themselves */
export class BoStaff extends TwoHanded {
  override type = "/obj/item/twohanded/bostaff";

  override updateIconState() {
    this.iconState = `bostaff${this.wielded ? 1 : 0}`;
  }

  override attack(target: Mob, user: Mob): unknown {
    addFingerprint(this, user);
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat(`<span class='warning'>You club yourself over the head with ${e(this.name)}.</span>`);
      user.paralyze(60);
      if (user instanceof Human) user.applyDamage(2 * this.force, "brute", "head");
      else if (user instanceof Carbon) takeBodypartDamage(user, 2 * this.force);
      else user.adjustBruteLoss(2 * this.force);
      return;
    }
    if (target.isType("/mob/living/silicon/robot") || !(target instanceof Living)) return super.attack(target, user);
    if (target.stat) return void user.toChat("<span class='warning'>It would be dishonorable to attack a foe while they cannot retaliate.</span>");
    if (user.intent !== Intent.Disarm || !this.wielded || !(target instanceof Human)) return super.attack(target, user);
    const H = target;
    const fluffmessages = [
      `${e(user.name)} clubs ${e(H.name)} with ${e(this.name)}!`,
      `${e(user.name)} smacks ${e(H.name)} with the butt of ${e(this.name)}!`,
      `${e(user.name)} broadsides ${e(H.name)} with ${e(this.name)}!`,
      `${e(user.name)} smashes ${e(H.name)}'s head with ${e(this.name)}!`,
      `${e(user.name)} beats ${e(H.name)} with front of ${e(this.name)}!`,
      `${e(user.name)} twirls and slams ${e(H.name)} with ${e(this.name)}!`,
    ];
    H.visibleMessage(`<span class='warning'>${pick(fluffmessages)}</span>`, `<span class='userdanger'>${pick(fluffmessages)}</span>`);
    user.getTurf()?.playSound("sound/effects/woodhit.ogg", 75, true, -1);
    H.adjustStaminaLoss(rand(13, 20));
    if (prob(10)) {
      H.visibleMessage(`<span class='warning'>${e(H.name)} collapses!</span>`, "<span class='userdanger'>Your legs give out!</span>");
      H.paralyze(80);
    }
    if (H.getStaminaLoss() && H.sleepingUntil <= world.time) {
      const totalHealth = H.health - H.getStaminaLoss();
      if (totalHealth <= HEALTH_THRESHOLD_CRIT && !H.stat) {
        H.visibleMessage(`<span class='warning'>${e(user.name)} delivers a heavy hit to ${e(H.name)}'s head, knocking ${pThem(H)} out cold!</span>`, `<span class='userdanger'>${e(user.name)} knocks you unconscious!</span>`);
        H.setSleeping(600);
        H.adjustOrganLoss("brain", 15, 150);
      }
    }
  }

  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (this.wielded) return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
    return false;
  }
}

registerType("/obj/item/twohanded/bostaff", BoStaff);
registerType("/obj/item/twohanded/fireaxe", FireAxe);
registerType("/obj/item/twohanded/dualsaber", DualSaber);
registerType("/obj/item/twohanded/dualsaber/toy", ToyDualSaber);
registerType("/obj/item/twohanded/spear", Spear);
registerType("/obj/item/twohanded/spear/explosive", ExplosiveSpear);
registerType("/obj/item/twohanded/spear/grey_tide", GreyTide);
registerType("/obj/item/twohanded/binoculars", Binoculars);
registerType("/obj/item/twohanded/pitchfork/demonic", DemonicPitchfork);
registerType("/obj/item/twohanded/pitchfork/demonic/ascended", AscendedPitchfork);
registerType("/obj/item/twohanded/vibro_weapon", VibroWeapon);

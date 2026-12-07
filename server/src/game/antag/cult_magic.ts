// modules/antagonists/cult/blood_magic.dm: Prepare Blood Magic carves spells into the cultist's flesh (one without an
// empowering rune, four beside one); each spell is its own action, most of them charging the hand with an aura that
// acts on whatever it touches.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { Carbon, Human, isBlockedTurf } from "../mobs/human";
import { Living } from "../mobs/living";
import { Cyborg, Silicon } from "../mobs/silicon";
import { SimpleAnimal } from "../mobs/simple";
import { Stack } from "../items/items";
import { Handcuffs } from "../combat/weapons";
import { Airlock } from "../machinery/doors";
import { beam } from "../effects/beam";
import { doSparks } from "../effects/effects";
import { empulse } from "../explosion";
import { speak } from "../speech";
import { prompts } from "../input";
import { game } from "../hooks";
import { antiMagicCheck } from "../combat/anti_magic";
import { log, LogCategory } from "../../log";
import { keyName } from "../investigate";
import { pS, pThey, pTheir, pTheyre, pThem } from "../util";
import { ProcHolder } from "../spells/spell";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { isAwayLevel } from "../levels";
import { isCultist } from "./cult";
import { CultAction } from "./cult_action";
import { EmpowerRune, Rune, teleportDestinations } from "./cult_runes";
import { makeNewConstruct } from "./constructs";
import { narsieAct } from "./narsie";
import { isServant } from "./clockcult";

const e = escapeHtml;
export const MAX_BLOODCHARGE = 4;
export const RUNELESS_MAX_BLOODCHARGE = 1;
export const BLOOD_SPEAR_COST = 150;
export const BLOOD_BARRAGE_COST = 300;
export const BLOOD_BEAM_COST = 500;
export const METAL_TO_CONSTRUCT_SHELL_CONVERSION = 50;
const BLOOD_VOLUME_SAFE = 475;
const LIGHT_COLOR_BLOOD_MAGIC = "#D00000";
const LIGHT_COLOR_HOLY_MAGIC = "#FFF743";
const ABOVE_MOB_LAYER = 4.1;
/** EMP_HEAVY */
const EMP_HEAVY = 1;

/** Every atom within `r` tiles of `A`'s turf, the turfs included: range() */
function atomsInRange(A: Atom, r: number): Atom[] {
  const T = A.getTurf();
  return T ? [...world.turfsInRange(T, r)].flatMap((x) => [x as Atom, ...x.contents]) : [];
}

/** input() over datums: each listed by its name, a repeated name numbered */
async function chooseByName<T extends { name: string }>(user: Mob, title: string, things: readonly T[]): Promise<T | null> {
  const byKey = new Map<string, T>();
  for (const T of things) {
    let key = T.name;
    for (let n = 2; byKey.has(key); n++) key = `${T.name} (${n})`;
    byKey.set(key, T);
  }
  const choice = await prompts.choose(user, title, [...byKey.keys()]);
  return choice === null ? null : byKey.get(choice) ?? null;
}

/** mob_light(): a light on the mob for a moment */
function mobLight(L: Living, color: string, range: number, duration: number): void {
  const glow = world.spawn("/obj/effect/dummy/lighting_obj/moblight", L);
  glow.lightRange = range;
  glow.lightColor = color;
  glow.addTimer(() => glow.qdel(), duration);
}

/** /datum/action/innate/cult/blood_magic: Prepare Blood Magic */
export class BloodMagic extends CultAction {
  override name = "Prepare Blood Magic";
  override buttonIconState = "carve";
  override desc = "Prepare blood magic by carving runes into your flesh. This is easier with an <b>empowering rune</b>.";
  readonly spells: BloodSpell[] = [];
  channeling = false;

  override remove(M: Mob | null): void {
    for (const X of [...this.spells]) X.destroy();
    super.remove(M);
  }

  override isAvailable(): boolean {
    if (!isCultist(this.owner)) return false;
    return super.isAvailable();
  }

  override activate(): void {
    void this.prepare();
  }

  /** Activate(): pick a spell and carve it, or remove one */
  async prepare(): Promise<BloodSpell | null> {
    const owner = this.owner;
    if (!(owner instanceof Living)) return null;
    const runeNear = () => atomsInRange(owner, 1).some((R) => R instanceof EmpowerRune);
    const rune = runeNear();
    const limit = rune ? MAX_BLOODCHARGE : RUNELESS_MAX_BLOODCHARGE;
    if (this.spells.length >= limit) {
      if (rune) owner.toChat(`<span class='cultitalic'>You cannot store more than ${MAX_BLOODCHARGE} spells. <b>Pick a spell to remove.</b></span>`);
      else owner.toChat(`<span class='cultitalic'><b><u>You cannot store more than ${RUNELESS_MAX_BLOODCHARGE} spells without an empowering rune! Pick a spell to remove.</b></u></span>`);
      (await chooseByName(owner, "Current Spells: Choose a spell to remove.", this.spells))?.destroy();
      return null;
    }
    const possibleSpells = new Map<string, new () => BloodSpell>();
    for (const J of BLOOD_SPELL_TYPES) possibleSpells.set(new J().name, J);
    const enteredSpellName = await prompts.choose(owner, "Spell Choices: Pick a blood spell to prepare...", [...possibleSpells.keys(), "(REMOVE SPELL)"]);
    if (enteredSpellName === "(REMOVE SPELL)") {
      (await chooseByName(owner, "Current Spells: Choose a spell to remove.", this.spells))?.destroy();
      return null;
    }
    const BS = enteredSpellName === null ? null : possibleSpells.get(enteredSpellName) ?? null;
    if (this.owner !== owner || owner.incapacitated() || !BS || (rune && !runeNear()) || this.spells.length >= limit) return null;
    owner.toChat("<span class='warning'>You begin to carve unnatural symbols into your flesh!</span>");
    owner.client?.sendSound({ file: "sound/weapons/slice.ogg", volume: 10 });
    if (!this.channeling) this.channeling = true;
    else {
      owner.toChat("<span class='cultitalic'>You are already invoking blood magic!</span>");
      return null;
    }
    let newSpell: BloodSpell | null = null;
    if (await owner.doAfter(100 - Number(rune) * 60, owner)) {
      if (owner instanceof Human) owner.bleed(40 - Number(rune) * 32);
      newSpell = new BS();
      newSpell.grantSpell(owner, this);
      this.spells.push(newSpell);
      owner.toChat(`<span class='warning'>Your wounds glow with power, you have prepared a ${e(newSpell.name)} invocation!</span>`);
    }
    this.channeling = false;
    return newSpell;
  }
}

/** /datum/action/innate/cult/blood_spell: a prepared spell, with its charges */
export abstract class BloodSpell extends CultAction {
  override name = "Blood Magic";
  override buttonIconState = "telerune";
  override desc = "Fear the Old Blood.";
  charges = 1;
  /** The aura the spell charges the hand with, if it flows from the hand */
  readonly magicPath: string | null = null;
  handMagic: BloodHand | null = null;
  allMagic: BloodMagic | null = null;
  /** To allow for updating tooltips */
  baseDesc = "";
  invocation: string | null = null;
  healthCost = 0;

  /** Grant(): the tooltip gets the cost and the uses */
  grantSpell(owner: Living, BM: BloodMagic): void {
    if (this.healthCost) this.desc += `<br>Deals <u>${this.healthCost} damage</u> to your arm per use.`;
    this.baseDesc = this.desc ?? "";
    this.desc += `<br><b><u>Has ${this.charges} use${this.charges === 1 ? "" : "s"} remaining</u></b>.`;
    this.allMagic = BM;
    this.grant(owner);
  }

  /** The tooltip with the uses left */
  updateUses(uses = this.charges): void {
    this.desc = `${this.baseDesc}<br><b><u>Has ${uses} use${uses === 1 ? "" : "s"} remaining</u></b>.`;
    this.updateButtonIcon();
  }

  override remove(M: Mob | null): void {
    if (this.allMagic) {
      const i = this.allMagic.spells.indexOf(this);
      if (i >= 0) this.allMagic.spells.splice(i, 1);
    }
    if (this.handMagic) {
      const hand = this.handMagic;
      this.handMagic = null;
      hand.qdel();
    }
    super.remove(M);
  }

  override destroy(): void {
    this.remove(this.owner);
  }

  override isAvailable(): boolean {
    if (!isCultist(this.owner) || this.owner!.incapacitated() || !this.charges) return false;
    return super.isAvailable();
  }

  override activate(): void {
    const owner = this.owner;
    // If this spell flows from the hand
    if (!this.magicPath || !owner) return;
    if (!this.handMagic) {
      const hand = world.spawn<BloodHand>(this.magicPath, owner);
      hand.bind(this);
      this.handMagic = hand;
      if (!owner.putInHands(hand, false)) {
        this.handMagic = null;
        hand.qdel();
        owner.toChat("<span class='warning'>You have no empty hand for invoking blood magic!</span>");
        return;
      }
      owner.toChat(`<span class='notice'>Your wounds glow as you invoke the ${e(this.name)}.</span>`);
      return;
    }
    const hand = this.handMagic;
    this.handMagic = null;
    hand.qdel();
    owner.toChat("<span class='warning'>You snuff out the spell, saving it for later.</span>");
  }
}

/** /datum/action/innate/cult/blood_spell/stun */
export class StunSpell extends BloodSpell {
  override name = "Stun";
  override desc = "Empowers your hand to stun and mute a victim on contact.";
  override buttonIconState = "hand";
  override readonly magicPath = "/obj/item/melee/blood_magic/stun";
  override healthCost = 10;
}

/** /datum/action/innate/cult/blood_spell/teleport */
export class TeleportSpell extends BloodSpell {
  override name = "Teleport";
  override desc = "Empowers your hand to teleport yourself or another cultist to a teleport rune on contact.";
  override buttonIconState = "tele";
  override readonly magicPath = "/obj/item/melee/blood_magic/teleport";
  override healthCost = 7;
}

/** /datum/action/innate/cult/blood_spell/emp */
export class EmpSpell extends BloodSpell {
  override name = "Electromagnetic Pulse";
  override desc = "Emits a large electromagnetic pulse.";
  override buttonIconState = "emp";
  override healthCost = 10;
  override invocation = "Ta'gh fara'qha fel d'amar det!";

  override activate(): void {
    const owner = this.owner!;
    owner.visibleMessage(`<span class='warning'>${e(owner.name)}'s hand flashes a bright blue!</span>`, "<span class='cultitalic'>You speak the cursed words, emitting an EMP blast from your hand.</span>");
    empulse(owner.getTurf()!, 2, 5);
    speak(owner, this.invocation!, "whisper");
    this.charges--;
    if (this.charges <= 0) this.destroy();
  }
}

/** /datum/action/innate/cult/blood_spell/shackles */
export class ShacklesSpell extends BloodSpell {
  override name = "Shadow Shackles";
  override desc = "Empowers your hand to start handcuffing victim on contact, and mute them if successful.";
  override buttonIconState = "cuff";
  override charges = 4;
  override readonly magicPath = "/obj/item/melee/blood_magic/shackles";
}

/** /datum/action/innate/cult/blood_spell/construction */
export class ConstructionSpell extends BloodSpell {
  override name = "Twisted Construction";
  override desc = "Empowers your hand to corrupt certain metalic objects.<br><u>Converts:</u><br>Plasteel into runed metal<br>50 metal into a construct shell<br>Living cyborgs into constructs after a delay<br>Cyborg shells into construct shells<br>Airlocks into brittle runed airlocks after a delay (harm intent)";
  override buttonIconState = "transmute";
  override readonly magicPath = "/obj/item/melee/blood_magic/construction";
  override healthCost = 12;
}

/** /datum/action/innate/cult/blood_spell/equipment: a ritual dagger, or the hand that arms a cultist */
export class EquipmentSpell extends BloodSpell {
  override name = "Summon Equipment";
  override desc = "Allows you to summon a ritual dagger, or empowers your hand to summon combat gear onto a cultist you touch, including cult armor, a cult bola, and a cult sword.";
  override buttonIconState = "equip";
  override readonly magicPath = "/obj/item/melee/blood_magic/armor";

  override activate(): void {
    void this.choose();
  }

  async choose(): Promise<void> {
    const owner = this.owner!;
    const choice = await prompts.alert(owner, "Choose your equipment type", "", ["Combat Equipment", "Ritual Dagger", "Cancel"]);
    if (choice === "Ritual Dagger") {
      const T = owner.getTurf();
      owner.visibleMessage(`<span class='warning'>${e(owner.name)}'s hand glows red for a moment.</span>`, "<span class='cultitalic'>Red light begins to shimmer and take form within your hand!</span>");
      const O = world.spawn<Item>("/obj/item/melee/cultblade/dagger", T);
      if (owner.putInHands(O, false)) owner.toChat("<span class='warning'>A ritual dagger appears in your hand!</span>");
      else owner.visibleMessage(`<span class='warning'>A ritual dagger appears at ${e(owner.name)}'s feet!</span>`, "<span class='cultitalic'>A ritual dagger materializes at your feet.</span>");
      owner.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      this.charges--;
      this.desc = `${this.baseDesc}<br><b><u>Has ${this.charges} use${this.charges === 1 ? "" : "s"} remaining</u></b>.`;
      if (this.charges <= 0) this.destroy();
    } else if (choice === "Combat Equipment") super.activate();
  }
}

/** /datum/action/innate/cult/blood_spell/horror: the next click curses someone in view with nightmares */
export class HorrorSpell extends BloodSpell {
  override name = "Hallucinations";
  override desc = "Gives hallucinations to a target at range. A silent and invisible spell.";
  override buttonIconState = "horror";
  override charges = 4;
  readonly PH = new HorrorHolder(this);

  override destroy(): void {
    super.destroy();
    if (!this.PH.destroyed) this.PH.destroy();
  }

  override activate(): void {
    // The important bit
    this.PH.toggle(this.owner!);
  }
}

/** The cultists see the cursed sparkle with blood, until the curse lifts */
const cursedTimers = new Map<Human, ReturnType<typeof setTimeout>>();

/** /obj/effect/proc_holder/horror */
class HorrorHolder extends ProcHolder {
  override type = "/obj/effect/proc_holder/horror";
  override rangedMousepointer = "icons/effects/cult_target.dmi";
  override hasAction = false;

  constructor(private attachedAction: HorrorSpell | null) {
    super();
  }

  override destroy(): void {
    const AA = this.attachedAction;
    this.attachedAction = null;
    super.destroy();
    if (AA && AA.owner) AA.destroy();
  }

  toggle(user: Mob): void {
    if (this.active) this.removeRangedAbility("<span class='cult'>You dispel the magic...</span>");
    else this.addRangedAbility(user, "<span class='cult'>You prepare to horrify a target...</span>");
  }

  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    if (user.incapacitated() || !isCultist(caller)) {
      this.removeRangedAbility();
      return false;
    }
    const T = user.getTurf();
    if (!T) return false;
    const action = this.attachedAction;
    if (!world.inView(T, target, 7) || !action) return false;
    if (!(target instanceof Human) || isCultist(target)) return false;
    const H = target;
    H.hallucination = Math.max(H.hallucination, 120);
    user.client?.sendSound({ file: "sound/effects/ghost.ogg", volume: 50 });
    // TIMER_OVERRIDE: a fresh curse starts the clock again
    const old = cursedTimers.get(H);
    if (old) clearTimeout(old);
    cursedTimers.set(H, setTimeout(() => {
      cursedTimers.delete(H);
      H.changed();
    }, 2400 * 100));
    H.changed();
    user.toChat(`<span class='cult'><b>${e(H.name)} has been cursed with living nightmares!</b></span>`);
    action.charges--;
    action.updateUses();
    if (action.charges <= 0) {
      this.removeRangedAbility("<span class='cult'>You have exhausted the spell's power!</span>");
      this.destroy();
    }
    return false;
  }
}

const baseViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  const out = baseViewerAppearance(viewer, target, ap);
  if (!(target instanceof Human) || !cursedTimers.has(target) || !isCultist(viewer)) return out;
  return { ...out, overlays: [...(out.overlays ?? []), { icon: "icons/effects/cult_effects", state: "bloodsparkles", layer: ABOVE_MOB_LAYER }] };
};

/** /datum/action/innate/cult/blood_spell/veiling: Conceal Presence, then its counterspell */
export class VeilingSpell extends BloodSpell {
  override name = "Conceal Presence";
  override desc = "Alternates between hiding and revealing nearby cult structures and runes.";
  override invocation = "Kla'atu barada nikt'o!";
  override buttonIconState = "gone";
  override charges = 10;
  /** if it reveals or not */
  revealing = false;

  override activate(): void {
    const owner = this.owner!;
    type Veiled = Atom & { conceal(): void; reveal(): void };
    const cultish = (A: Atom): A is Veiled => A instanceof Rune || A.isType("/obj/structure/destructible/cult") || A.isType("/turf/open/floor/engine/cult") || A.isType("/obj/machinery/door/airlock/cult");
    if (!this.revealing) {
      owner.visibleMessage(`<span class='warning'>Thin grey dust falls from ${e(owner.name)}'s hand!</span>`, "<span class='cultitalic'>You invoke the veiling spell, hiding nearby runes.</span>");
      this.charges--;
      owner.client?.sendSound({ file: "sound/magic/smoke.ogg", volume: 25 });
      speak(owner, this.invocation!, "whisper");
      for (const A of atomsInRange(owner, 5)) if (cultish(A)) A.conceal();
      this.revealing = true;
      this.name = "Reveal Runes";
      this.buttonIconState = "back";
    } else {
      owner.visibleMessage(`<span class='warning'>A flash of light shines from ${e(owner.name)}'s hand!</span>`, "<span class='cultitalic'>You invoke the counterspell, revealing nearby runes.</span>");
      this.charges--;
      speak(owner, this.invocation!, "whisper");
      owner.client?.sendSound({ file: "sound/magic/enter_blood.ogg", volume: 25 });
      // More range in case you weren't standing in exactly the same spot
      for (const A of atomsInRange(owner, 7)) if (A instanceof Rune) A.reveal();
      for (const A of atomsInRange(owner, 6)) if (cultish(A) && !(A instanceof Rune)) A.reveal();
      this.revealing = false;
      this.name = "Conceal Runes";
      this.buttonIconState = "gone";
    }
    if (this.charges <= 0) this.destroy();
    this.updateUses();
  }
}

/** /datum/action/innate/cult/blood_spell/manipulation: Blood Rites */
export class ManipulationSpell extends BloodSpell {
  override name = "Blood Rites";
  override desc = "Empowers your hand to absorb blood to be used for advanced rites, or heal a cultist on contact. Use the spell in-hand to cast advanced rites.";
  override invocation = "Fel'th Dol Ab'orod!";
  override buttonIconState = "manip";
  override charges = 5;
  override readonly magicPath = "/obj/item/melee/blood_magic/manipulator";
}

/** subtypesof(/datum/action/innate/cult/blood_spell) */
const BLOOD_SPELL_TYPES: (new () => BloodSpell)[] = [StunSpell, TeleportSpell, EmpSpell, ShacklesSpell, ConstructionSpell, EquipmentSpell, HorrorSpell, VeilingSpell, ManipulationSpell];

/** /obj/item/melee/blood_magic: the "magic hand" items */
export class BloodHand extends Item {
  override type = "/obj/item/melee/blood_magic";
  invocation: string | null = null;
  uses = 1;
  /** The amount of health taken from the user when invoking the spell */
  healthCost = 0;
  source: BloodSpell | null = null;

  /** New(loc, spell) */
  bind(spell: BloodSpell): void {
    this.source = spell;
    this.uses = spell.charges;
    this.healthCost = spell.healthCost;
  }

  override initialize(): void {
    super.initialize();
    this.itemFlags |= NODROP;
  }

  override destroy(): void {
    const source = this.source;
    if (source?.owner) {
      source.handMagic = null;
      if (this.uses <= 0) {
        this.source = null;
        source.destroy();
      } else {
        source.charges = this.uses;
        source.updateUses(this.uses);
      }
    }
    super.destroy();
  }

  override attackSelf(user: Mob): void {
    void this.afterAttack(user, user, true);
  }

  /** attack(), then afterattack(): the aura's spell runs on whoever it touches */
  override preAttack(target: Atom, user: Mob): boolean {
    if (target instanceof Mob) {
      this.attack(target, user);
      if (!this.destroyed) void this.afterAttack(target, user, true);
      return true;
    }
    return false;
  }

  override attack(M: Mob, user: Mob): void {
    if (!(user instanceof Carbon) || !isCultist(user)) {
      this.uses = 0;
      this.qdel();
      return;
    }
    log(LogCategory.Attack, `${keyName(user)} used a cult spell on ${keyName(M)} (${this.source?.name ?? ""})`);
    if (M instanceof Living) M.lastAttacker = user.ckey;
  }

  /** afterattack(): the whispered invocation, the arm's price, and the uses left */
  override afterAttack(target: Atom, user: Mob, proximity: boolean): void | Promise<void> {
    if (this.invocation) speak(user, this.invocation, "whisper");
    if (this.healthCost && user instanceof Living) user.applyDamage(this.healthCost, "brute", user.activeHand === 0 ? "l_arm" : "r_arm");
    if (this.uses <= 0) this.qdel();
    else this.source?.updateUses(this.uses);
  }
}

/** /obj/item/melee/blood_magic/stun */
export class StunAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/stun";
  override invocation = "Fuu ma'jin!";

  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (!(target instanceof Living) || !proximity) return;
    const L = target;
    if (isCultist(target)) return;
    if (isCultist(user) && user instanceof Living) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} holds up ${pTheir(user)} hand, which explodes in a flash of red light!</span>`, `<span class='cultitalic'>You attempt to stun ${e(L.name)} with the spell!</span>`);
      mobLight(user, LIGHT_COLOR_BLOOD_MAGIC, 3, 2);
      const antiMagicSource = antiMagicCheck(L);
      if (antiMagicSource) {
        mobLight(L, LIGHT_COLOR_HOLY_MAGIC, 2, 100);
        // -MUTATIONS_LAYER: beneath everything the mob wears
        const forbearance: Overlay = { icon: "icons/effects/genetics", state: "servitude", layer: 0.1 };
        L.addOverlay(forbearance);
        L.addTimer(() => L.cutOverlay(forbearance), 100);
        if (antiMagicSource instanceof Item) target.visibleMessage(`<span class='warning'>${e(L.name)} starts to glow in a halo of light!</span>`, `<span class='userdanger'>Your ${e(antiMagicSource.name)} begins to glow, emitting a blanket of holy light which surrounds you and protects you from the flash of light!</span>`);
        else target.visibleMessage(`<span class='warning'>${e(L.name)} starts to glow in a halo of light!</span>`, "<span class='userdanger'>A feeling of warmth washes over you, rays of holy light surround your body and protect you from the flash of light!</span>");
      } else {
        user.toChat(`<span class='cultitalic'>In a brilliant flash of red, ${e(L.name)} falls to the ground!</span>`);
        L.paralyze(160);
        L.flashAct(1, true);
        if (target instanceof Silicon) target.empAct(EMP_HEAVY);
        else if (target instanceof Carbon) {
          target.silent += 6;
          target.stuttering += 15;
          target.cultslurring += 15;
          target.jitter(15);
        }
        if (isServant(L)) L.adjustBruteLoss(15);
      }
      this.uses--;
    }
    super.afterAttack(target, user, proximity);
  }
}

/** /obj/item/melee/blood_magic/teleport */
export class TeleportAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/teleport";
  override invocation = "Sas'so c'arta forbici!";

  override async afterAttack(target: Atom, user: Mob, proximity: boolean): Promise<void> {
    if (!isCultist(target as Mob) || !proximity) {
      user.toChat("<span class='warning'>You can only teleport adjacent cultists with this spell!</span>");
      return;
    }
    if (!isCultist(user)) return;
    const potentialRunes = teleportDestinations(null, true);
    if (!potentialRunes.size) {
      user.toChat("<span class='warning'>There are no valid runes to teleport to!</span>");
      log(LogCategory.Game, "Teleport talisman failed - no other teleport runes");
      return;
    }
    const T = this.getTurf();
    if (T && isAwayLevel(T.z)) {
      user.toChat("<span class='cultitalic'>You are not in the right dimension!</span>");
      log(LogCategory.Game, "Teleport spell failed - user in away mission");
      return;
    }
    const inputRuneKey = await prompts.choose(user, "Rune to Teleport to: Choose a rune to teleport to.", [...potentialRunes.keys()]);
    const actualSelectedRune = inputRuneKey === null ? null : potentialRunes.get(inputRuneKey) ?? null;
    if (this.destroyed || !user.isHolding(this) || user.incapacitated() || !actualSelectedRune) return;
    const dest = actualSelectedRune.getTurf()!;
    if (isBlockedTurf(dest, true)) {
      user.toChat("<span class='warning'>The target rune is blocked. You cannot teleport there.</span>");
      return;
    }
    this.uses--;
    const origin = user.getTurf()!;
    const L = target as Living;
    if (doTeleport(L, dest, { channel: TELEPORT_CHANNEL_CULT })) {
      origin.visibleMessage(`<span class='warning'>Dust flows from ${e(user.name)}'s hand, and ${pThey(user)} disappear${pS(user)} with a sharp crack!</span>`, "<span class='cultitalic'>You speak the words of the talisman and find yourself somewhere else!</span>", "<i>You hear a sharp crack.</i>");
      dest.visibleMessage("<span class='warning'>There is a boom of outrushing air as something appears above the rune!</span>", undefined, "<i>You hear a boom.</i>");
    }
    super.afterAttack(target, user, proximity);
  }
}

/** /obj/item/melee/blood_magic/shackles */
export class ShacklesAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/shackles";
  override invocation = "In'totum Lig'abis!";

  override async afterAttack(target: Atom, user: Mob, proximity: boolean): Promise<void> {
    if (!isCultist(user) || !(target instanceof Carbon) || !proximity || !(user instanceof Living)) return;
    const C = target;
    if (C.getNumArms(false) >= 2) await this.cuffAttack(C, user);
    else {
      user.visibleMessage("<span class='cultitalic'>This victim doesn't have enough arms to complete the restraint!</span>");
      return;
    }
    super.afterAttack(target, user, proximity);
  }

  /** CuffAttack() */
  private async cuffAttack(C: Carbon, user: Living): Promise<void> {
    if (C.handcuffed) {
      user.toChat(`<span class='warning'>${e(C.name)} is already bound.</span>`);
      return;
    }
    this.playSound("sound/weapons/cablecuff.ogg", 30, true, -2);
    C.visibleMessage(`<span class='danger'>${e(user.name)} begins restraining ${e(C.name)} with dark magic!</span>`, `<span class='userdanger'>${e(user.name)} begins shaping dark magic shackles around your wrists!</span>`);
    if (!(await user.doAfter(30, C))) {
      user.toChat(`<span class='warning'>You fail to shackle ${e(C.name)}.</span>`);
      return;
    }
    if (C.handcuffed) {
      user.toChat(`<span class='warning'>${e(C.name)} is already bound.</span>`);
      return;
    }
    const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/energy/cult/used", C);
    if (C instanceof Human) C.equipToSlot(cuffs, "handcuffed", true);
    else C.handcuffed = cuffs;
    // update_handcuffed()
    C.dropAllHeld();
    C.stopPulling();
    C.silent += 5;
    user.toChat(`<span class='notice'>You shackle ${e(C.name)}.</span>`);
    log(LogCategory.Attack, `${keyName(user)} shackled ${keyName(C)}`);
    this.uses--;
  }
}

/** /obj/item/restraints/handcuffs/energy/cult: for the shackling spell; they shatter when they come off */
export class CultShackles extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/energy/cult";
  override trashtype = "/obj/item/restraints/handcuffs/energy/used";

  override dropped(user: Mob): void {
    if (this.isType("/obj/item/restraints/handcuffs/energy/cult/used")) user.visibleMessage(`<span class='danger'>${e(user.name)}'s shackles shatter in a discharge of dark magic!</span>`, `<span class='userdanger'>Your ${e(this.name)} shatters in a discharge of dark magic!</span>`);
    super.dropped(user);
  }
}

/** /obj/item/melee/blood_magic/construction: metal into shells, plasteel into runed metal, cyborgs into constructs */
export class ConstructionAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/construction";
  override invocation = "Ethra p'ni dedol!";
  channeling = false;

  override examine(user: Mob): string[] {
    return [...super.examine(user), `<u>A sinister spell used to convert:</u>\n\n\tPlasteel into runed metal\n\n\t${METAL_TO_CONSTRUCT_SHELL_CONVERSION} metal into a construct shell\n\n\tLiving cyborgs into constructs after a delay\n\n\tCyborg shells into construct shells\n\n\tAirlocks into brittle runed airlocks after a delay (harm intent)`];
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean): Promise<void> {
    if (!proximity || !isCultist(user)) return;
    if (this.channeling) {
      user.toChat("<span class='cultitalic'>You are already invoking twisted construction!</span>");
      return;
    }
    const T = target.getTurf()!;
    if (target instanceof Stack && target.isType("/obj/item/stack/sheet/metal")) {
      if (target.use(METAL_TO_CONSTRUCT_SHELL_CONVERSION)) {
        this.uses--;
        user.toChat("<span class='warning'>A dark cloud emanates from your hand and swirls around the metal, twisting it into a construct shell!</span>");
        world.spawn("/obj/structure/constructshell", T);
        user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      } else {
        user.toChat(`<span class='warning'>You need ${METAL_TO_CONSTRUCT_SHELL_CONVERSION} metal to produce a construct shell!</span>`);
        return;
      }
    } else if (target instanceof Stack && target.isType("/obj/item/stack/sheet/plasteel")) {
      const quantity = target.amount;
      if (target.use(quantity)) {
        this.uses--;
        world.spawn("/obj/item/stack/sheet/runed_metal", T, { amount: quantity });
        user.toChat("<span class='warning'>A dark cloud emanates from you hand and swirls around the plasteel, transforming it into runed metal!</span>");
        user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      }
    } else if (target instanceof Cyborg) {
      const candidate = target;
      if (candidate.mmi) {
        this.channeling = true;
        user.visibleMessage(`<span class='danger'>A dark cloud emanates from ${e(user.name)}'s hand and swirls around ${e(candidate.name)}!</span>`);
        T.playSound("sound/machines/airlock_alien_prying.ogg", 80, true);
        const prevColor = candidate.color;
        candidate.color = "black";
        if (!(await user.doAfter(90, candidate))) {
          this.channeling = false;
          candidate.color = prevColor;
          return;
        }
        candidate.empAct(EMP_HEAVY);
        const constructClass = await prompts.alert(user, "Please choose which type of construct you wish to create.", "", ["Juggernaut", "Wraith", "Artificer"]);
        if (candidate.destroyed) {
          this.channeling = false;
          return;
        }
        user.visibleMessage(`<span class='danger'>The dark cloud receedes from what was formerly ${e(candidate.name)}, revealing a\n ${constructClass}!</span>`);
        const path = { Juggernaut: "/mob/living/simple_animal/hostile/construct/armored", Wraith: "/mob/living/simple_animal/hostile/construct/wraith", Artificer: "/mob/living/simple_animal/hostile/construct/builder" }[constructClass ?? ""];
        if (path) makeNewConstruct(path, candidate, user, false, T);
        user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
        this.uses--;
        candidate.mmi = null;
        if (!candidate.destroyed) candidate.qdel();
        this.channeling = false;
      } else {
        this.uses--;
        user.toChat(`<span class='warning'>A dark cloud emanates from you hand and swirls around ${e(candidate.name)} - twisting it into a construct shell!</span>`);
        world.spawn("/obj/structure/constructshell", T);
        user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
        candidate.qdel();
      }
    } else if (target instanceof Airlock) {
      this.channeling = true;
      T.playSound("sound/machines/airlockforced.ogg", 50, true);
      doSparks(5, target);
      if (!(await user.doAfter(50, user))) {
        this.channeling = false;
        return;
      }
      if (target.destroyed) {
        this.channeling = false;
        return;
      }
      narsieAct(target);
      this.uses--;
      user.visibleMessage(`<span class='warning'>Black ribbons suddenly emanate from ${e(user.name)}'s hand and cling to the airlock - twisting and corrupting it!</span>`);
      user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      this.channeling = false;
    } else {
      user.toChat(`<span class='warning'>The spell will not work on ${e(target.name)}!</span>`);
      return;
    }
    super.afterAttack(target, user, proximity);
  }
}

/** /obj/item/melee/blood_magic/armor: a basic cultist combat loadout */
export class ArmingAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/armor";

  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (!(target instanceof Carbon) || !proximity) return;
    this.uses--;
    const C = target;
    C.visibleMessage(`<span class='warning'>Otherworldly armor suddenly appears on ${e(C.name)}!</span>`);
    const gear: [string, "w_uniform" | "wear_suit" | "shoes" | "back"][] = [["/obj/item/clothing/under/color/black", "w_uniform"], ["/obj/item/clothing/suit/hooded/cultrobes/alt", "wear_suit"], ["/obj/item/clothing/shoes/cult/alt", "shoes"], ["/obj/item/storage/backpack/cultpack", "back"]];
    // equip_to_slot_or_del()
    for (const [path, slot] of gear) {
      const I = world.spawn<Item>(path, user);
      if (!(C instanceof Human) || !C.equipToSlot(I, slot)) I.qdel();
    }
    // Clears the hands
    if (C === user) this.qdel();
    C.putInHands(world.spawn<Item>("/obj/item/melee/cultblade", user));
    C.putInHands(world.spawn<Item>("/obj/item/restraints/legcuffs/bola/cult", user));
    super.afterAttack(target, user, proximity);
  }
}

/** /obj/item/melee/blood_magic/manipulator: Blood Rites */
export class BloodRitesAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/manipulator";

  override examine(user: Mob): string[] {
    return [...super.examine(user), `Blood spear, blood bolt barrage, and blood beam cost ${BLOOD_SPEAR_COST}, ${BLOOD_BARRAGE_COST}, and ${BLOOD_BEAM_COST} charges respectively.`];
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean): void {
    if (!proximity || !(user instanceof Living)) return;
    if (target instanceof Human) {
      const H = target;
      if (H.noBlood()) {
        user.toChat("<span class='warning'>Blood rites do not work on species with no blood!</span>");
        return;
      }
      if (isCultist(H)) {
        if (H.stat === Stat.Dead) {
          user.toChat("<span class='warning'>Only a revive rune can bring back the dead!</span>");
          return;
        }
        if (H.bloodVolume < BLOOD_VOLUME_SAFE) {
          const restoreBlood = BLOOD_VOLUME_SAFE - H.bloodVolume;
          if (this.uses * 2 < restoreBlood) {
            H.bloodVolume += this.uses * 2;
            user.toChat("<span class='danger'>You use the last of your blood rites to restore what blood you could!</span>");
            this.uses = 0;
            super.afterAttack(target, user, proximity);
            return;
          }
          H.bloodVolume = BLOOD_VOLUME_SAFE;
          this.uses -= Math.round(restoreBlood / 2);
          user.toChat(`<span class='warning'>Your blood rites have restored ${H === user ? "your" : pTheir(H)} blood to safe levels!</span>`);
        }
        const overallDamage = H.getBruteLoss() + H.getFireLoss() + H.getToxLoss() + H.getOxyLoss();
        if (overallDamage === 0) user.toChat("<span class='cult'>That cultist doesn't require healing!</span>");
        else {
          let ratio = this.uses / overallDamage;
          if (H === user) {
            user.toChat("<span class='cult'><b>Your blood healing is far less efficient when used on yourself!</b></span>");
            // Healing is half as effective if you can't perform a full heal
            ratio *= 0.35;
            // Healing is 65% more "expensive" even if you can still perform the full heal
            this.uses -= Math.round(overallDamage);
          }
          if (ratio > 1) {
            ratio = 1;
            this.uses -= Math.round(overallDamage);
            H.visibleMessage(`<span class='warning'>${e(H.name)} is fully healed by ${H === user ? pTheir(H) : `${e(H.name)}'s`}'s blood magic!</span>`);
          } else {
            H.visibleMessage(`<span class='warning'>${e(H.name)} is partially healed by ${H === user ? pTheir(H) : `${e(H.name)}'s`} blood magic.</span>`);
            this.uses = 0;
          }
          ratio *= -1;
          H.adjustOxyLoss(overallDamage * ratio * (H.getOxyLoss() / overallDamage), false);
          H.adjustToxLoss(overallDamage * ratio * (H.getToxLoss() / overallDamage), false);
          H.adjustFireLoss(overallDamage * ratio * (H.getFireLoss() / overallDamage), false);
          H.adjustBruteLoss(overallDamage * ratio * (H.getBruteLoss() / overallDamage), false);
          H.updateHealth();
          H.getTurf()?.playSound("sound/magic/staff_healing.ogg", 25);
          world.spawn("/obj/effect/temp_visual/cult/sparks", H.getTurf());
          beam(user, H, "sendbeam", "icons/effects/beam.dmi", 15);
        }
      } else {
        const They = pTheir(H, true);
        if (H.stat === Stat.Dead) {
          user.toChat(`<span class='warning'>${They} blood has stopped flowing, you'll have to find another way to extract it.</span>`);
          return;
        }
        if (H.cultslurring) {
          user.toChat(`<span class='danger'>${They} blood has been tainted by an even stronger form of blood magic, it's no use to us like this!</span>`);
          return;
        }
        if (H.bloodVolume > BLOOD_VOLUME_SAFE) {
          H.bloodVolume -= 100;
          this.uses += 50;
          beam(user, H, "drainbeam", "icons/effects/beam.dmi", 10);
          H.getTurf()?.playSound("sound/magic/enter_blood.ogg", 50);
          H.visibleMessage(`<span class='danger'>${e(user.name)} has drained some of ${e(H.name)}'s blood!</span>`);
          user.toChat(`<span class='cultitalic'>Your blood rite gains 50 charges from draining ${e(H.name)}'s blood.</span>`);
          world.spawn("/obj/effect/temp_visual/cult/sparks", H.getTurf());
        } else {
          user.toChat(`<span class='warning'>${pTheyre(H, true)} missing too much blood - you cannot drain ${pThem(H)} further!</span>`);
          return;
        }
      }
    }
    if (target.isType("/mob/living/simple_animal/hostile/construct") && target instanceof SimpleAnimal) {
      const M = target;
      const missing = M.maxHealth - M.health;
      if (missing) {
        if (this.uses > missing) {
          M.adjustHealth(-missing);
          M.visibleMessage(`<span class='warning'>${e(M.name)} is fully healed by ${e(user.name)}'s blood magic!</span>`);
          this.uses -= missing;
        } else {
          M.adjustHealth(-this.uses);
          M.visibleMessage(`<span class='warning'>${e(M.name)} is partially healed by ${e(user.name)}'s blood magic!</span>`);
          this.uses = 0;
        }
        M.getTurf()?.playSound("sound/magic/staff_healing.ogg", 25);
        beam(user, M, "sendbeam", "icons/effects/beam.dmi", 10);
      }
    }
    if (target.isType("/obj/effect/decal/cleanable/blood")) this.bloodDraw(target, user);
    super.afterAttack(target, user, proximity);
  }

  /** blood_draw(): every pool of human blood in sight, and the blood on the user's shoes */
  private bloodDraw(target: Atom, user: Living): void {
    let temp = 0;
    const T = target.getTurf();
    if (!T) return;
    for (const B of atomsInRange(T, 2)) {
      if (!B.isType("/obj/effect/decal/cleanable/blood") || !world.inView(T, B, 2)) continue;
      const decal = B as Atom & { bloodState?: string; bloodiness?: number };
      if ((decal.bloodState ?? "blood") !== "blood") continue;
      const bloodiness = decal.bloodiness ?? 0;
      // Bonus for "pristine" bloodpools, also to prevent cheese with footprint spam
      if (bloodiness === 100) temp += 30;
      else temp += Math.max(bloodiness ** 2 / 800, 1);
      world.spawn("/obj/effect/temp_visual/cult/turf/floor", B.getTurf());
      B.qdel();
    }
    for (const TH of atomsInRange(T, 2)) if (TH.isType("/obj/effect/decal/cleanable/trail_holder") && world.inView(T, TH, 2)) TH.qdel();
    const shoecheck = user instanceof Human ? (user.slots.shoes as (Item & { bloodyShoes?: Record<string, number> }) | null) : null;
    const shoeBlood = shoecheck?.bloodyShoes?.["/datum/reagent/blood"] ?? 0;
    if (shoecheck?.bloodyShoes && shoeBlood) {
      temp += shoeBlood / 20;
      shoecheck.bloodyShoes["/datum/reagent/blood"] = 0;
    }
    if (!temp) return;
    beam(user, T, "drainbeam", "icons/effects/beam.dmi", 15);
    world.spawn("/obj/effect/temp_visual/cult/sparks", user.getTurf());
    T.playSound("sound/magic/enter_blood.ogg", 50);
    user.toChat(`<span class='cultitalic'>Your blood rite has gained ${Math.round(temp)} charge${Math.round(temp) === 1 ? "" : "s"} from blood sources around you!</span>`);
    this.uses += Math.max(1, Math.round(temp));
  }

  override attackSelf(user: Mob): void {
    if (isCultist(user) && user instanceof Living) void this.greaterRite(user);
  }

  /** attack_self(): a greater blood rite, paid in charges */
  private async greaterRite(user: Living): Promise<void> {
    const choice = await prompts.choose(user, "Greater Blood Rites: Choose a greater blood rite...", ["Blood Spear (150)", "Blood Bolt Barrage (300)", "Blood Beam (500)"]);
    if (!choice) {
      user.toChat("<span class='cultitalic'>You decide against conducting a greater blood rite.</span>");
      return;
    }
    if (choice === "Blood Spear (150)") {
      if (this.uses < BLOOD_SPEAR_COST) {
        user.toChat(`<span class='cultitalic'>You need ${BLOOD_SPEAR_COST} charges to perform this rite.</span>`);
        return;
      }
      this.uses -= BLOOD_SPEAR_COST;
      const T = user.getTurf();
      this.qdel();
      const rite = world.spawn<Item>("/obj/item/twohanded/cult_spear", T);
      world.events.emit("cultSpearBound", rite, user);
      if (user.putInHands(rite, false)) user.toChat(`<span class='cultitalic'>A ${e(rite.name)} appears in your hand!</span>`);
      else user.visibleMessage(`<span class='warning'>A ${e(rite.name)} appears at ${e(user.name)}'s feet!</span>`, `<span class='cultitalic'>A ${e(rite.name)} materializes at your feet.</span>`);
    } else if (choice === "Blood Bolt Barrage (300)") {
      if (this.uses < BLOOD_BARRAGE_COST) {
        user.toChat(`<span class='cultitalic'>You need ${BLOOD_BARRAGE_COST} charges to perform this rite.</span>`);
        return;
      }
      const rite = world.spawn<Item>("/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage/blood", null);
      this.uses -= BLOOD_BARRAGE_COST;
      this.qdel();
      if (user.putInHands(rite, false)) user.toChat("<span class='cult'><b>Your hands glow with power!</b></span>");
      else {
        user.toChat("<span class='cultitalic'>You need a free hand for this rite!</span>");
        rite.qdel();
      }
    } else if (choice === "Blood Beam (500)") {
      if (this.uses < BLOOD_BEAM_COST) {
        user.toChat(`<span class='cultitalic'>You need ${BLOOD_BEAM_COST} charges to perform this rite.</span>`);
        return;
      }
      const rite = world.spawn<Item>("/obj/item/blood_beam", null);
      this.uses -= BLOOD_BEAM_COST;
      this.qdel();
      if (user.putInHands(rite, false)) user.toChat("<span class='cultlarge'><b>Your hands glow with POWER OVERWHELMING!!!</b></span>");
      else {
        user.toChat("<span class='cultitalic'>You need a free hand for this rite!</span>");
        rite.qdel();
      }
    }
  }
}

registerType("/obj/item/melee/blood_magic", BloodHand);
registerType("/obj/item/melee/blood_magic/stun", StunAura);
registerType("/obj/item/melee/blood_magic/teleport", TeleportAura);
registerType("/obj/item/melee/blood_magic/shackles", ShacklesAura);
registerType("/obj/item/melee/blood_magic/construction", ConstructionAura);
registerType("/obj/item/melee/blood_magic/armor", ArmingAura);
registerType("/obj/item/melee/blood_magic/manipulator", BloodRitesAura);
registerType("/obj/item/restraints/handcuffs/energy/cult", CultShackles);

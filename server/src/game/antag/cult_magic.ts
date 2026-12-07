// Blood magic: the cult's prepared spells. Ported from modules/antagonists/cult/blood_magic.dm.
// Cultists carve spells into their flesh (one without a rune, up to four at an Empower rune), then invoke
// them from action buttons. Most spells charge the hand with an aura that acts on whatever it touches.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Human, isBlockedTurf } from "../mobs/human";
import { Living } from "../mobs/living";
import { Cyborg } from "../mobs/silicon";
import { Silicon } from "../mobs/silicon";
import { Stack } from "../items/items";
import { Handcuffs } from "../combat/weapons";
import { Airlock } from "../machinery/doors";
import { beam } from "../effects/beam";
import { empulse } from "../explosion";
import { speak } from "../speech";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pS, pThey } from "../util";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { isCultist } from "./cult";
import { Rune } from "./cult_runes";
import { Construct, makeNewConstruct } from "./constructs";
import { CultAction } from "./cult_action";

const e = escapeHtml;
function atomsInRange(t: Atom, r: number): Atom[] {
  return [...world.turfsInRange(t, r)].flatMap((x) => [x as Atom, ...x.contents]);
}
export const MAX_BLOODCHARGE = 4;
export const RUNELESS_MAX_BLOODCHARGE = 1;
export const BLOOD_SPEAR_COST = 150;
export const BLOOD_BARRAGE_COST = 300;
export const BLOOD_BEAM_COST = 500;
export const METAL_TO_CONSTRUCT_SHELL_CONVERSION = 50;
const BLOOD_VOLUME_SAFE = 475;
const ACTION_ICON = "icons/mob/actions/actions_cult";

interface SpellDef {
  id: string;
  name: string;
  desc: string;
  state: string;
  charges: number;
  healthCost?: number;
  /** The aura this spell charges the hand with */
  hand?: string;
  invocation?: string;
}
export const BLOOD_SPELLS: SpellDef[] = [
  { id: "stun", name: "Stun", desc: "Empowers your hand to stun and mute a victim on contact.", state: "hand", charges: 1, healthCost: 10, hand: "/obj/item/melee/blood_magic/stun" },
  { id: "teleport", name: "Teleport", desc: "Empowers your hand to teleport yourself or another cultist to a teleport rune on contact.", state: "tele", charges: 1, healthCost: 7, hand: "/obj/item/melee/blood_magic/teleport" },
  { id: "emp", name: "Electromagnetic Pulse", desc: "Emits a large electromagnetic pulse.", state: "emp", charges: 1, healthCost: 10, invocation: "Ta'gh fara'qha fel d'amar det!" },
  { id: "shackles", name: "Shadow Shackles", desc: "Empowers your hand to start handcuffing victim on contact, and mute them if successful.", state: "cuff", charges: 4, hand: "/obj/item/melee/blood_magic/shackles" },
  { id: "construction", name: "Twisted Construction", desc: "Empowers your hand to corrupt certain metalic objects. Converts plasteel into runed metal, 50 metal into a construct shell, living cyborgs into constructs after a delay, cyborg shells into construct shells, and airlocks into brittle runed airlocks after a delay.", state: "transmute", charges: 1, healthCost: 12, hand: "/obj/item/melee/blood_magic/construction" },
  { id: "equipment", name: "Summon Equipment", desc: "Allows you to summon a ritual dagger, or empowers your hand to summon combat gear onto a cultist you touch, including cult armor, a cult bola, and a cult sword.", state: "equip", charges: 1, hand: "/obj/item/melee/blood_magic/armor" },
  { id: "horror", name: "Hallucinations", desc: "Gives hallucinations to a target at range. A silent and invisible spell.", state: "horror", charges: 4 },
  { id: "veiling", name: "Conceal Presence", desc: "Alternates between hiding and revealing nearby cult structures and runes.", state: "gone", charges: 10, invocation: "Kla'atu barada nikt'o!" },
  { id: "manipulation", name: "Blood Rites", desc: "Empowers your hand to absorb blood to be used for advanced rites, or heal a cultist on contact. Use the spell in-hand to cast advanced rites.", state: "manip", charges: 5, hand: "/obj/item/melee/blood_magic/manipulator", invocation: "Fel'th Dol Ab'orod!" },
];
const spellDef = (id: string) => BLOOD_SPELLS.find((s) => s.id === id) ?? null;

let nextSpellId = 1;
export class BloodSpell {
  readonly uid = nextSpellId++;
  charges: number;
  hand: BloodHand | null = null;
  /** Conceal Presence flips between hiding and revealing */
  revealing = false;
  constructor(readonly def: SpellDef, readonly owner: Living) {
    this.charges = def.charges;
  }
  get actionId() {
    return `bloodspell_${this.uid}`;
  }
  get displayName() {
    if (this.def.id === "veiling") return this.revealing ? "Reveal Runes" : "Conceal Runes";
    return this.def.name;
  }
  refresh() {
    if (this.charges <= 0) return this.remove();
    this.owner.addAction({ id: this.actionId, theme: "cult", name: `${this.displayName} (${this.charges} use${this.charges === 1 ? "" : "s"})`, icon: ACTION_ICON, state: this.def.id === "veiling" && this.revealing ? "back" : this.def.state, bg: "bg_demon", use: () => this.activate() });
  }
  remove() {
    const m = magicOf(this.owner);
    m.spells = m.spells.filter((s) => s !== this);
    this.owner.removeAction(this.actionId);
    if (horrorPending.get(this.owner) === this) horrorPending.delete(this.owner);
    if (this.hand && !this.hand.destroyed) {
      this.hand.source = null;
      this.hand.dispose();
    }
    this.hand = null;
  }
  available() {
    return isCultist(this.owner) && !this.owner.incapacitated() && this.charges > 0;
  }
  activate() {
    const u = this.owner;
    if (!this.available()) return;
    if (this.def.hand) {
      if (this.hand && !this.hand.destroyed) {
        this.hand.dispose();
        return u.toChat("<span class='warning'>You snuff out the spell, saving it for later.</span>");
      }
      if (this.def.id === "equipment") {
        u.client?.openWindow({ id: "picker:cultequip", kind: "picker", title: "Choose your equipment type", width: 280, height: 200, data: { ui: "cultmagic", action: "equip", arg: "choice", extra: { spell: this.uid }, options: [{ id: "combat", name: "Combat Equipment" }, { id: "dagger", name: "Ritual Dagger" }] } });
        return;
      }
      return this.chargeHand();
    }
    switch (this.def.id) {
      case "emp":
        u.visibleMessage(`<span class='warning'>${e(u.name)}'s hand flashes a bright blue!</span>`, "<span class='cult italic'>You speak the cursed words, emitting an EMP blast from your hand.</span>");
        empulse(u.getTurf()!, 2, 5);
        speak(u, this.def.invocation!, "whisper");
        log(LogCategory.Attack, `${u.ckey} cast a cult EMP at ${u.getTurf()?.area.name}`);
        this.charges--;
        return this.refresh();
      case "horror":
        if (horrorPending.get(u) === this) {
          horrorPending.delete(u);
          return u.toChat("<span class='cult'>You dispel the magic...</span>");
        }
        horrorPending.set(u, this);
        return u.toChat("<span class='cult'>You prepare to horrify a target...</span>");
      case "veiling":
        return this.veil();
    }
  }
  chargeHand() {
    const u = this.owner;
    const hand = world.spawn<BloodHand>(this.def.hand!, u.getTurf()!);
    hand.bind(this);
    if (!u.putInHands(hand, false)) {
      hand.source = null;
      hand.dispose();
      return u.toChat("<span class='warning'>You have no empty hand for invoking blood magic!</span>");
    }
    this.hand = hand;
    u.toChat(`<span class='notice'>Your wounds glow as you invoke the ${e(this.def.name)}.</span>`);
  }
  veil() {
    const u = this.owner;
    const t = u.getTurf();
    if (!t) return;
    this.charges--;
    speak(u, this.def.invocation!, "whisper");
    if (!this.revealing) {
      u.visibleMessage(`<span class='warning'>Thin grey dust falls from ${e(u.name)}'s hand!</span>`, "<span class='cult italic'>You invoke the veiling spell, hiding nearby runes.</span>");
      u.playSound("sound/magic/smoke.ogg", 25, true);
      for (const a of atomsInRange(t, 5)) (a as Atom & { conceal?(): void }).conceal?.();
      this.revealing = true;
    } else {
      u.visibleMessage(`<span class='warning'>A flash of light shines from ${e(u.name)}'s hand!</span>`, "<span class='cult italic'>You invoke the counterspell, revealing nearby runes.</span>");
      u.playSound("sound/magic/enter_blood.ogg", 25, true);
      // More range in case you weren't standing in exactly the same spot
      for (const a of atomsInRange(t, 7)) (a as Atom & { reveal?(): void }).reveal?.();
      this.revealing = false;
    }
    this.refresh();
  }
}

/** Each cultist's prepared spells */
const magic = new WeakMap<Living, { spells: BloodSpell[]; channeling: boolean }>();
export function magicOf(m: Living) {
  let r = magic.get(m);
  if (!r) magic.set(m, (r = { spells: [], channeling: false }));
  return r;
}
/** Hallucinations is a ranged spell: the next click picks the victim */
const horrorPending = new WeakMap<Mob, BloodSpell>();

function nearEmpowerRune(u: Living) {
  const t = u.getTurf();
  return !!t && atomsInRange(t, 1).some((a) => a instanceof Rune && a.kind === "empower" && !a.destroyed);
}

/** The Prepare Blood Magic action */
export function prepareBloodMagic(u: Living) {
  if (!isCultist(u)) return;
  const m = magicOf(u);
  const rune = nearEmpowerRune(u);
  const limit = rune ? MAX_BLOODCHARGE : RUNELESS_MAX_BLOODCHARGE;
  if (m.spells.length >= limit) {
    u.toChat(rune ? `<span class='cult italic'>You cannot store more than ${MAX_BLOODCHARGE} spells. <b>Pick a spell to remove.</b></span>` : `<span class='cult italic'><b><u>You cannot store more than ${RUNELESS_MAX_BLOODCHARGE} spell${RUNELESS_MAX_BLOODCHARGE === 1 ? "" : "s"} without an empowering rune! Pick a spell to remove.</u></b></span>`);
    return openRemovePicker(u);
  }
  u.client?.openWindow({ id: "picker:cultmagic", kind: "picker", title: "Pick a blood spell to prepare...", width: 340, height: 380, data: { ui: "cultmagic", action: "prepare", arg: "spell", options: [...BLOOD_SPELLS.map((s) => ({ id: s.id, name: `${s.name} - ${s.desc}${s.healthCost ? ` Deals ${s.healthCost} damage to your arm per use.` : ""}` })), { id: "remove", name: "(REMOVE SPELL)" }] } });
}
function openRemovePicker(u: Living) {
  const m = magicOf(u);
  if (!m.spells.length) return;
  u.client?.openWindow({ id: "picker:cultmagicrm", kind: "picker", title: "Choose a spell to remove.", width: 300, height: 260, data: { ui: "cultmagic", action: "remove", arg: "spell", options: m.spells.map((s) => ({ id: String(s.uid), name: `${s.displayName} (${s.charges})` })) } });
}

/** Carving the chosen spell. Returns the new spell, or null if it was interrupted */
export async function carveSpell(u: Living, id: string): Promise<BloodSpell | null> {
  const d = spellDef(id);
  const m = magicOf(u);
  if (!d || !isCultist(u) || u.incapacitated()) return null;
  const rune = nearEmpowerRune(u);
  if (m.spells.length >= (rune ? MAX_BLOODCHARGE : RUNELESS_MAX_BLOODCHARGE)) return null;
  if (m.channeling) {
    u.toChat("<span class='cult italic'>You are already invoking blood magic!</span>");
    return null;
  }
  u.toChat("<span class='warning'>You begin to carve unnatural symbols into your flesh!</span>");
  u.client?.sendSound({ file: "sound/weapons/slice.ogg", volume: 10 });
  m.channeling = true;
  const ok = await u.doAfter(rune ? 40 : 100, u);
  m.channeling = false;
  if (!ok || !isCultist(u)) return null;
  // Carving bleeds you. Far less with the rune's help
  if (u instanceof Human) u.bloodVolume = Math.max(0, u.bloodVolume - (rune ? 8 : 40));
  const s = new BloodSpell(d, u);
  m.spells.push(s);
  s.refresh();
  u.toChat(`<span class='warning'>Your wounds glow with power, you have prepared a ${e(d.name)} invocation!</span>`);
  return s;
}

/** /datum/action/innate/cult/blood_magic: Prepare Blood Magic */
export class BloodMagic extends CultAction {
  override name = "Prepare Blood Magic";
  override buttonIconState = "carve";
  override desc = "Prepare blood magic by carving runes into your flesh. This is easier with an <b>empowering rune</b>.";

  override activate(): void {
    if (this.owner instanceof Living) prepareBloodMagic(this.owner);
  }

  /** The prepared spells go with it */
  override remove(M: Mob | null): void {
    if (M instanceof Living) for (const s of [...magicOf(M).spells]) s.remove();
    super.remove(M);
  }
}

// Hallucinations: the next click on a non-cultist human in view curses them
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  const s = horrorPending.get(user);
  if (!s) return;
  if (!(user instanceof Living) || user.incapacitated() || !isCultist(user)) {
    horrorPending.delete(user);
    return;
  }
  result.handled = true;
  if (!(target instanceof Human) || isCultist(target) || !world.inView(user, target, 7)) return;
  const h = target as Human & { hallucination?: number };
  h.hallucination = Math.max(h.hallucination ?? 0, 120);
  user.client?.sendSound({ file: "sound/effects/ghost.ogg", volume: 50 });
  user.toChat(`<span class='cult'><b>${e(h.name)} has been cursed with living nightmares!</b></span>`);
  log(LogCategory.Attack, `${user.ckey} cursed ${h.ckey ?? "npc"}/${h.name} with cult hallucinations`);
  s.charges--;
  if (s.charges <= 0) {
    horrorPending.delete(user);
    user.toChat("<span class='cult'>You have exhausted the spell's power!</span>");
  }
  s.refresh();
});

// ---- the hand auras ----
export class BloodHand extends Item {
  override type = "/obj/item/melee/blood_magic";
  source: BloodSpell | null = null;
  uses = 1;
  healthCost = 0;
  invocation = "";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  bind(s: BloodSpell) {
    this.source = s;
    this.uses = s.charges;
    this.healthCost = s.def.healthCost ?? 0;
  }
  /** Gone from the hand: the spell keeps whatever uses are left */
  dispose() {
    if (this.destroyed) return;
    const s = this.source;
    this.source = null;
    if (s) {
      s.hand = null;
      s.charges = this.uses;
      s.refresh();
    }
    if (this.loc instanceof Mob) this.loc.unequip(this, true);
    this.qdel();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.dispose();
  }
  override attack(target: Mob, user: Mob) {}
  override preAttack(target: Atom, user: Mob) {
    if (!(user instanceof Living) || !isCultist(user)) {
      this.uses = 0;
      this.dispose();
      return true;
    }
    if (target instanceof Living) {
      target.lastAttacker = user.ckey;
      log(LogCategory.Attack, `${user.ckey} used a cult spell (${this.name}) on ${target.ckey ?? "npc"}/${target.name}`);
    }
    void this.touch(target, user);
    return true;
  }
  override attackSelf(user: Mob) {
    if (user instanceof Living && isCultist(user)) void this.touch(user, user);
  }
  /** The aura's effect. Return true if the spell went off (invocation and arm damage follow) */
  async cast(target: Atom, user: Living): Promise<boolean> {
    return false;
  }
  async touch(target: Atom, user: Living) {
    if (!(await this.cast(target, user)) || this.destroyed) return;
    this.finish(user);
  }
  finish(user: Living) {
    if (this.invocation) speak(user, this.invocation, "whisper");
    if (this.healthCost) user.applyDamage(this.healthCost, "brute", user.activeHand === 0 ? "l_arm" : "r_arm");
    if (this.uses <= 0) this.dispose();
    else if (this.source) {
      this.source.charges = this.uses;
      this.source.refresh();
    }
  }
}

export class StunAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/stun";
  override invocation = "Fuu ma'jin!";
  override async cast(target: Atom, user: Living) {
    if (!(target instanceof Living) || target === user || isCultist(target)) return false;
    user.visibleMessage(`<span class='warning'>${e(user.name)} holds up their hand, which explodes in a flash of red light!</span>`, `<span class='cult italic'>You attempt to stun ${e(target.name)} with the spell!</span>`);
    if (target.traits.has(Trait.AntiMagic)) {
      target.visibleMessage(`<span class='warning'>${e(target.name)} starts to glow in a halo of light!</span>`, "<span class='userdanger'>A feeling of warmth washes over you, rays of holy light surround your body and protect you from the flash of light!</span>");
    } else {
      user.toChat(`<span class='cult italic'>In a brilliant flash of red, ${e(target.name)} falls to the ground!</span>`);
      target.paralyze(160);
      target.flashAct(1, true);
      if (target instanceof Silicon) target.empAct(1);
      else if (target instanceof Human) {
        target.silent += 6;
        target.stuttering += 15;
        cultSlurring.set(target, Date.now() + 15_000);
        target.jitteriness += 15;
      }
    }
    this.uses--;
    return true;
  }
}
/** Victims of the stun aura: their blood is too tainted for blood rites while this lasts */
export const cultSlurring = new WeakMap<Living, number>();

export class TeleportAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/teleport";
  override invocation = "Sas'so c'arta forbici!";
  override async cast(target: Atom, user: Living) {
    if (!(target instanceof Living) || !isCultist(target) || !user.adjacent(target)) {
      user.toChat("<span class='warning'>You can only teleport adjacent cultists with this spell!</span>");
      return false;
    }
    const runes = [...world.instancesOf(Rune)].filter((a) => a.kind === "teleport" && !a.destroyed && world.level(a.z)?.trait !== "away");
    if (!runes.length) {
      user.toChat("<span class='warning'>There are no valid runes to teleport to!</span>");
      return false;
    }
    if (world.level(user.z)?.trait === "away") {
      user.toChat("<span class='cult italic'>You are not in the right dimension!</span>");
      return false;
    }
    user.client?.openWindow({ id: "picker:cultteleaura", kind: "picker", title: "Choose a rune to teleport to.", width: 300, height: 320, data: { ui: "cultmagic", action: "teleport", arg: "dest", extra: { hand: this.id, target: target.id }, options: runes.map((r) => ({ id: String(r.id), name: `${r.keyword ? `${r.keyword} ` : ""}${r.getTurf()?.area.name ?? "somewhere"}` })) } });
    return false;
  }
  teleportTo(user: Living, target: Living, dest: Rune) {
    if (!user.isHolding(this) || user.incapacitated() || dest.destroyed || !user.adjacent(target)) return;
    const there = dest.getTurf();
    if (!there || isBlockedTurf(there, true)) return user.toChat("<span class='warning'>The target rune is blocked. You cannot teleport there.</span>");
    const origin = user.getTurf()!;
    this.uses--;
    if (doTeleport(target, there, { channel: TELEPORT_CHANNEL_CULT })) {
      origin.visibleMessage(`<span class='warning'>Dust flows from ${e(user.name)}'s hand, and ${pThey(user)} disappear${pS(user)} with a sharp crack!</span>`);
      user.toChat("<span class='cult italic'>You speak the words of the talisman and find yourself somewhere else!</span>");
      there.visibleMessage("<span class='warning'>There is a boom of outrushing air as something appears above the rune!</span>");
      log(LogCategory.Game, `${user.ckey} teleported ${target.ckey ?? target.name} to a rune in ${there.area.name}`);
    }
    this.finish(user);
  }
}

export class ShacklesAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/shackles";
  override invocation = "In'totum Lig'abis!";
  override async cast(target: Atom, user: Living) {
    if (!(target instanceof Human) || target === user) return false;
    if (target.handcuffed) {
      user.toChat(`<span class='warning'>${e(target.name)} is already bound.</span>`);
      return false;
    }
    this.playSound("sound/weapons/cablecuff.ogg", 30, true, -2);
    target.visibleMessage(`<span class='danger'>${e(user.name)} begins restraining ${e(target.name)} with dark magic!</span>`, `<span class='userdanger'>${e(user.name)} begins shaping dark magic shackles around your wrists!</span>`, undefined, target);
    if (!(await user.doAfter(30, target)) || this.destroyed) {
      user.toChat(`<span class='warning'>You fail to shackle ${e(target.name)}.</span>`);
      return false;
    }
    if (target.handcuffed) {
      user.toChat(`<span class='warning'>${e(target.name)} is already bound.</span>`);
      return false;
    }
    const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/energy/cult/used", target.getTurf()!);
    target.equipToSlot(cuffs, "handcuffed", true);
    target.dropAllHeld();
    target.stopPulling();
    target.silent += 5;
    user.toChat(`<span class='notice'>You shackle ${e(target.name)}.</span>`);
    log(LogCategory.Attack, `${user.ckey} shackled ${target.ckey ?? "npc"}/${target.name}`);
    this.uses--;
    return true;
  }
}

/** For the shackling spell. They shatter when they come off */
export class CultShackles extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/energy/cult";
  override trashtype = "/obj/item/restraints/handcuffs/energy/used";
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.isType("/obj/item/restraints/handcuffs/energy/cult/used")) user.visibleMessage(`<span class='danger'>${e(user.name)}'s shackles shatter in a discharge of dark magic!</span>`, `<span class='userdanger'>Your ${e(this.name)} shatters in a discharge of dark magic!</span>`);
    if (!this.destroyed) this.addTimer(() => this.destroyed || this.qdel(), 0);
  }
}

export class ConstructionAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/construction";
  override invocation = "Ethra p'ni dedol!";
  channeling = false;
  override examine(user: Mob) {
    return [...super.examine(user), `<u>A sinister spell used to convert:</u><br>Plasteel into runed metal<br>${METAL_TO_CONSTRUCT_SHELL_CONVERSION} metal into a construct shell<br>Living cyborgs into constructs after a delay<br>Cyborg shells into construct shells<br>Airlocks into brittle runed airlocks after a delay (harm intent)`];
  }
  override async cast(target: Atom, user: Living) {
    if (this.channeling) {
      user.toChat("<span class='cult italic'>You are already invoking twisted construction!</span>");
      return false;
    }
    const t = target.getTurf();
    if (!t) return false;
    if (target instanceof Stack && target.isType("/obj/item/stack/sheet/metal")) {
      if (!target.use(METAL_TO_CONSTRUCT_SHELL_CONVERSION)) {
        user.toChat(`<span class='warning'>You need ${METAL_TO_CONSTRUCT_SHELL_CONVERSION} metal to produce a construct shell!</span>`);
        return false;
      }
      this.uses--;
      user.toChat("<span class='warning'>A dark cloud emanates from your hand and swirls around the metal, twisting it into a construct shell!</span>");
      world.spawn("/obj/structure/constructshell", t);
      user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      return true;
    }
    if (target instanceof Stack && target.isType("/obj/item/stack/sheet/plasteel")) {
      const quantity = target.amount;
      if (!target.use(quantity)) return false;
      this.uses--;
      world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: quantity });
      user.toChat("<span class='warning'>A dark cloud emanates from your hand and swirls around the plasteel, transforming it into runed metal!</span>");
      user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      return true;
    }
    if (target instanceof Cyborg) {
      // A borg with someone in it becomes a construct; an empty shell becomes a construct shell
      if (!target.ckey) {
        this.uses--;
        user.toChat(`<span class='warning'>A dark cloud emanates from your hand and swirls around ${e(target.name)} - twisting it into a construct shell!</span>`);
        world.spawn("/obj/structure/constructshell", t);
        user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
        target.qdel();
        return true;
      }
      this.channeling = true;
      user.visibleMessage(`<span class='danger'>A dark cloud emanates from ${e(user.name)}'s hand and swirls around ${e(target.name)}!</span>`);
      t.playSound("sound/machines/airlock_alien_prying.ogg", 80, true);
      const prev = target.color;
      target.color = "#000000";
      const ok = await user.doAfter(90, target);
      if (!ok || target.destroyed || this.destroyed) {
        this.channeling = false;
        if (!target.destroyed) target.color = prev;
        return false;
      }
      target.empAct(1);
      user.client?.openWindow({ id: "picker:cultborg", kind: "picker", title: "Please choose which type of construct you wish to create.", width: 300, height: 220, data: { ui: "cultmagic", action: "construct", arg: "kind", extra: { hand: this.id, borg: target.id }, options: ["Juggernaut", "Wraith", "Artificer"].map((k) => ({ id: k, name: k })) } });
      return false;
    }
    if (target instanceof Airlock && !target.isType("/obj/machinery/door/airlock/cult")) {
      this.channeling = true;
      t.playSound("sound/machines/airlockforced.ogg", 50, true);
      world.spawn("/obj/effect/particle_effect/sparks", t);
      const ok = await user.doAfter(50, user);
      this.channeling = false;
      if (!ok || target.destroyed || this.destroyed) return false;
      corruptAirlock(target);
      this.uses--;
      user.visibleMessage(`<span class='warning'>Black ribbons suddenly emanate from ${e(user.name)}'s hand and cling to the airlock - twisting and corrupting it!</span>`);
      user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
      return true;
    }
    user.toChat(`<span class='warning'>The spell will not work on ${e(target.name)}!</span>`);
    return false;
  }
  finishBorg(user: Living, borg: Cyborg, kind: string) {
    this.channeling = false;
    const paths: Record<string, string> = { Juggernaut: "/mob/living/simple_animal/hostile/construct/armored", Wraith: "/mob/living/simple_animal/hostile/construct/wraith", Artificer: "/mob/living/simple_animal/hostile/construct/builder" };
    const t = borg.getTurf();
    if (borg.destroyed || !paths[kind] || !t || this.destroyed) return;
    user.visibleMessage(`<span class='danger'>The dark cloud receedes from what was formerly ${e(borg.name)}, revealing a ${kind}!</span>`);
    makeNewConstruct(paths[kind], borg, user, false, t);
    user.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
    log(LogCategory.Game, `${user.ckey} turned the cyborg ${borg.ckey ?? borg.name} into a ${kind}`);
    if (!borg.destroyed) borg.qdel();
    this.uses--;
    this.finish(user);
  }
}

/** Airlock narsie_act(): blood magic leaves a brittle cult airlock; with the Geometer here, a proper one */
export function corruptAirlock(a: Airlock, narsieHere = false) {
  const t = a.getTurf();
  if (!t || a.isType("/obj/machinery/door/airlock/cult")) return null;
  let path = "/obj/machinery/door/airlock/cult/weak";
  if (narsieHere) {
    const runed = Math.random() < 0.2;
    path = a.glass ? (runed ? "/obj/machinery/door/airlock/cult/glass" : "/obj/machinery/door/airlock/cult/unruned/glass") : runed ? "/obj/machinery/door/airlock/cult" : "/obj/machinery/door/airlock/cult/unruned";
  }
  const name = a.name;
  a.qdel();
  const n = world.spawn<Airlock>(path, t);
  if (narsieHere) n.name = name;
  return n;
}

export class ArmingAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/armor";
  override async cast(target: Atom, user: Living) {
    if (!(target instanceof Human)) return false;
    this.uses--;
    target.visibleMessage(`<span class='warning'>Otherworldly armor suddenly appears on ${e(target.name)}!</span>`);
    const t = target.getTurf()!;
    const gear: [string, "w_uniform" | "wear_suit" | "shoes" | "back"][] = [["/obj/item/clothing/under/color/black", "w_uniform"], ["/obj/item/clothing/suit/hooded/cultrobes/alt", "wear_suit"], ["/obj/item/clothing/shoes/cult/alt", "shoes"], ["/obj/item/storage/backpack/cultpack", "back"]];
    for (const [path, slot] of gear) {
      const it = world.spawn<Item>(path, t);
      if (!target.equipToSlot(it, slot, true)) it.qdel();
    }
    // Arming yourself clears your hands for the sword
    if (target === user) {
      this.finish(user);
      if (!this.destroyed) this.dispose();
    }
    for (const path of ["/obj/item/melee/cultblade", "/obj/item/restraints/legcuffs/bola/cult"]) target.putInHands(world.spawn<Item>(path, t));
    return target !== user;
  }
}

export class BloodRitesAura extends BloodHand {
  override type = "/obj/item/melee/blood_magic/manipulator";
  override examine(user: Mob) {
    return [...super.examine(user), `Blood spear, blood bolt barrage, and blood beam cost ${BLOOD_SPEAR_COST}, ${BLOOD_BARRAGE_COST}, and ${BLOOD_BEAM_COST} charges respectively.`];
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Living) || !isCultist(user)) return;
    user.client?.openWindow({ id: "picker:cultrites", kind: "picker", title: "Choose a greater blood rite...", width: 300, height: 220, data: { ui: "cultmagic", action: "rite", arg: "rite", extra: { hand: this.id }, options: [{ id: "spear", name: `Blood Spear (${BLOOD_SPEAR_COST})` }, { id: "barrage", name: `Blood Bolt Barrage (${BLOOD_BARRAGE_COST})` }, { id: "beam", name: `Blood Beam (${BLOOD_BEAM_COST})` }] } });
  }
  override async cast(target: Atom, user: Living) {
    if (target instanceof Human) {
      if (target.traits.has("noblood" as Trait)) {
        user.toChat("<span class='warning'>Blood rites do not work on species with no blood!</span>");
        return false;
      }
      if (isCultist(target)) return this.healCultist(target, user);
      if (target.stat === Stat.Dead) {
        user.toChat("<span class='warning'>Their blood has stopped flowing, you'll have to find another way to extract it.</span>");
        return false;
      }
      if ((cultSlurring.get(target) ?? 0) > Date.now()) {
        user.toChat("<span class='danger'>Their blood has been tainted by an even stronger form of blood magic, it's no use to us like this!</span>");
        return false;
      }
      if (target.bloodVolume <= BLOOD_VOLUME_SAFE) {
        user.toChat("<span class='warning'>They're missing too much blood - you cannot drain them further!</span>");
        return false;
      }
      target.bloodVolume -= 100;
      this.uses += 50;
      beam(user, target, "drainbeam", "icons/effects/beam.dmi", 10);
      target.playSound("sound/magic/enter_blood.ogg", 50);
      target.visibleMessage(`<span class='danger'>${e(user.name)} has drained some of ${e(target.name)}'s blood!</span>`);
      user.toChat(`<span class='cult italic'>Your blood rite gains 50 charges from draining ${e(target.name)}'s blood.</span>`);
      world.spawn("/obj/effect/temp_visual/cult/sparks", target.getTurf()!);
      return true;
    }
    if (target instanceof Construct) {
      const missing = target.maxHealth - target.health;
      if (missing <= 0) return false;
      const healed = Math.min(missing, this.uses);
      target.adjustBruteLoss(-healed);
      this.uses -= healed;
      target.visibleMessage(`<span class='warning'>${e(target.name)} is ${healed === missing ? "fully" : "partially"} healed by ${e(user.name)}'s blood magic!</span>`);
      target.playSound("sound/magic/staff_healing.ogg", 25);
      beam(user, target, "sendbeam", "icons/effects/beam.dmi", 10);
      return true;
    }
    if (target.isType("/obj/effect/decal/cleanable/blood")) return this.bloodDraw(target, user);
    return false;
  }
  healCultist(h: Human, user: Living) {
    if (h.stat === Stat.Dead) {
      user.toChat("<span class='warning'>Only a revive rune can bring back the dead!</span>");
      return false;
    }
    if (h.bloodVolume < BLOOD_VOLUME_SAFE) {
      const restore = BLOOD_VOLUME_SAFE - h.bloodVolume;
      if (this.uses * 2 < restore) {
        h.bloodVolume += this.uses * 2;
        user.toChat("<span class='danger'>You use the last of your blood rites to restore what blood you could!</span>");
        this.uses = 0;
        return true;
      }
      h.bloodVolume = BLOOD_VOLUME_SAFE;
      this.uses -= Math.round(restore / 2);
      user.toChat(`<span class='warning'>Your blood rites have restored ${h === user ? "your" : "their"} blood to safe levels!</span>`);
    }
    const overall = h.getBruteLoss() + h.getFireLoss() + h.toxLoss + h.oxyLoss;
    if (overall === 0) {
      user.toChat("<span class='cult'>That cultist doesn't require healing!</span>");
      return true;
    }
    let ratio = this.uses / overall;
    if (h === user) {
      user.toChat("<span class='cult'><b>Your blood healing is far less efficient when used on yourself!</b></span>");
      ratio *= 0.35;
      this.uses -= Math.round(overall);
    }
    if (ratio > 1) {
      ratio = 1;
      this.uses -= Math.round(overall);
      h.visibleMessage(`<span class='warning'>${e(h.name)} is fully healed by ${h === user ? "their" : `${e(user.name)}'s`} blood magic!</span>`);
    } else {
      h.visibleMessage(`<span class='warning'>${e(h.name)} is partially healed by ${h === user ? "their" : `${e(user.name)}'s`} blood magic.</span>`);
      this.uses = 0;
    }
    this.uses = Math.max(0, this.uses);
    const [brute, burn, tox, oxy] = [h.getBruteLoss(), h.getFireLoss(), h.toxLoss, h.oxyLoss];
    h.adjustOxyLoss(-oxy * ratio, false);
    h.adjustToxLoss(-tox * ratio, false);
    h.adjustFireLoss(-burn * ratio, false);
    h.adjustBruteLoss(-brute * ratio, false);
    h.updateHealth();
    h.playSound("sound/magic/staff_healing.ogg", 25);
    world.spawn("/obj/effect/temp_visual/cult/sparks", h.getTurf()!);
    beam(user, h, "sendbeam", "icons/effects/beam.dmi", 15);
    return true;
  }
  bloodDraw(target: Atom, user: Living) {
    const t = target.getTurf();
    if (!t) return false;
    let gained = 0;
    for (const a of atomsInRange(t, 2)) {
      if (a.destroyed || !world.inView(t, a, 2)) continue;
      if (a.isType("/obj/effect/decal/cleanable/blood") && !a.isType("/obj/effect/decal/cleanable/blood/gibs/old") && !a.isType("/obj/effect/decal/cleanable/blood/old")) {
        const bloodiness = Number((a as Atom & { bloodiness?: number }).bloodiness ?? 100);
        // A bonus for "pristine" pools, which also stops footprint spam from paying out
        gained += bloodiness >= 100 ? 30 : Math.max((bloodiness * bloodiness) / 800, 1);
        world.spawn("/obj/effect/temp_visual/cult/turf/floor", a.getTurf()!);
        a.qdel();
      } else if (a.isType("/obj/effect/decal/cleanable/trail_holder")) a.qdel();
    }
    if (!gained) return false;
    beam(user, t, "drainbeam", "icons/effects/beam.dmi", 15);
    world.spawn("/obj/effect/temp_visual/cult/sparks", user.getTurf()!);
    t.playSound("sound/magic/enter_blood.ogg", 50);
    const n = Math.max(1, Math.round(gained));
    user.toChat(`<span class='cult italic'>Your blood rite has gained ${n} charge${n === 1 ? "" : "s"} from blood sources around you!</span>`);
    this.uses += n;
    return true;
  }
  /** The greater rites: trade charges for a blood spear, a bolt barrage, or a blood beam */
  greaterRite(user: Living, rite: string) {
    const rites: Record<string, { cost: number; path: string; msg: string }> = {
      spear: { cost: BLOOD_SPEAR_COST, path: "/obj/item/twohanded/cult_spear", msg: "" },
      barrage: { cost: BLOOD_BARRAGE_COST, path: "/obj/item/gun/ballistic/rifle/boltaction/enchanted/arcane_barrage/blood", msg: "<span class='cult'><b>Your hands glow with power!</b></span>" },
      beam: { cost: BLOOD_BEAM_COST, path: "/obj/item/blood_beam", msg: "<span class='cultlarge'><b>Your hands glow with POWER OVERWHELMING!!!</b></span>" },
    };
    const r = rites[rite];
    if (!r || !user.isHolding(this)) return;
    if (this.uses < r.cost) return user.toChat(`<span class='cult italic'>You need ${r.cost} charges to perform this rite.</span>`);
    this.uses -= r.cost;
    const t = user.getTurf()!;
    // The aura is spent on the rite; whatever charges remain go back to the spell
    this.dispose();
    const it = world.spawn<Item>(r.path, t);
    log(LogCategory.Game, `${user.ckey} performed the ${rite} blood rite`);
    if (rite === "spear") {
      world.events.emit("cultSpearBound", it, user);
      if (user.putInHands(it, false)) user.toChat(`<span class='cult italic'>A ${e(it.name)} appears in your hand!</span>`);
      else user.visibleMessage(`<span class='warning'>A ${e(it.name)} appears at ${e(user.name)}'s feet!</span>`, `<span class='cult italic'>A ${e(it.name)} materializes at your feet.</span>`);
      return;
    }
    if (user.putInHands(it, false)) user.toChat(r.msg);
    else {
      user.toChat("<span class='cult italic'>You need a free hand for this rite!</span>");
      it.qdel();
    }
  }
}

registerUI("cultmagic", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Living) || !isCultist(u)) return;
  const m = magicOf(u);
  if (action === "prepare") {
    if (params.spell === "remove") return openRemovePicker(u);
    await carveSpell(u, String(params.spell));
    return;
  }
  if (action === "remove") {
    m.spells.find((s) => String(s.uid) === String(params.spell))?.remove();
    return;
  }
  if (action === "equip") {
    const s = m.spells.find((x) => String(x.uid) === String(params.spell));
    if (!s || !s.available()) return;
    if (params.choice === "combat") return s.chargeHand();
    if (params.choice !== "dagger") return;
    u.visibleMessage(`<span class='warning'>${e(u.name)}'s hand glows red for a moment.</span>`, "<span class='cult italic'>Red light begins to shimmer and take form within your hand!</span>");
    const dagger = world.spawn<Item>("/obj/item/melee/cultblade/dagger", u.getTurf()!);
    if (u.putInHands(dagger, false)) u.toChat("<span class='warning'>A ritual dagger appears in your hand!</span>");
    else u.visibleMessage(`<span class='warning'>A ritual dagger appears at ${e(u.name)}'s feet!</span>`, "<span class='cult italic'>A ritual dagger materializes at your feet.</span>");
    u.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 25 });
    s.charges--;
    return s.refresh();
  }
  const hand = world.get(Number(params.hand));
  if (!(hand instanceof BloodHand) || !u.isHolding(hand)) return;
  if (action === "teleport" && hand instanceof TeleportAura) {
    const target = world.get(Number(params.target));
    const dest = world.get(Number(params.dest));
    if (target instanceof Living && dest instanceof Rune) hand.teleportTo(u, target, dest);
  } else if (action === "construct" && hand instanceof ConstructionAura) {
    const borg = world.get(Number(params.borg));
    if (borg instanceof Cyborg) hand.finishBorg(u, borg, String(params.kind));
    else hand.channeling = false;
  } else if (action === "rite" && hand instanceof BloodRitesAura) hand.greaterRite(u, String(params.rite));
});

registerType("/obj/item/melee/blood_magic", BloodHand);
registerType("/obj/item/melee/blood_magic/stun", StunAura);
registerType("/obj/item/melee/blood_magic/teleport", TeleportAura);
registerType("/obj/item/melee/blood_magic/shackles", ShacklesAura);
registerType("/obj/item/melee/blood_magic/construction", ConstructionAura);
registerType("/obj/item/melee/blood_magic/armor", ArmingAura);
registerType("/obj/item/melee/blood_magic/manipulator", BloodRitesAura);
registerType("/obj/item/restraints/handcuffs/energy/cult", CultShackles);

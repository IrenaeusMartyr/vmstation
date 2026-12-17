// Xenomorph organs and powers (mob/living/carbon/alien/organs.dm, humanoid/alien_powers.dm, the caste and larva powers,
// special/alien_embryo.dm and items/body_egg.dm). Each alien organ grants its powers to whoever has it, alien or
// not: the plasma vessel stores plasma and regrows it on weeds, the hive node links to the hivemind, the resin
// spinner, acid gland, neurotoxin gland and egg sac shape the hive. The embryo grows in a host until a larva bursts out.
import { prompts } from "../input";
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { CLICK_CD_CLICK_ABILITY, Mob, Stat, type ClickIntercept, type ClickParams, type MobAction } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Organ, getOrgan, getOrganByType, organs } from "../medical/organs";
import { antiMagicCheck } from "../combat/anti_magic";
import { fireProjectile, Projectile } from "../combat/weapons";
import { followLink } from "../mobs/observer";
import { SpecialRole } from "./roles";
import { pollGhostCandidates } from "../ghost_poll";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";

const ACTIONS = "icons/mob/actions/actions_xeno";
const isAlien = (m: Atom | null | undefined): boolean => m instanceof Carbon && m.isType("/mob/living/carbon/alien");
const isLarva = (m: Atom | null | undefined) => !!m?.isType("/mob/living/carbon/alien/larva");
const isAlienAdult = (m: Atom | null | undefined) => !!m?.isType("/mob/living/carbon/alien/humanoid");

// ---- plasma (alien_powers.dm) ----

/** getPlasma() */
export function getPlasma(C: Carbon): number {
  const V = getOrganByType(C, "/obj/item/organ/alien/plasmavessel") as PlasmaVessel | null;
  return V ? V.storedPlasma : 0;
}
/** adjustPlasma(): a larva grows with every gain; an alien's display updates */
export function adjustPlasma(C: Carbon, amount: number): boolean {
  const L = C as Carbon & { amountGrown?: number; maxGrown?: number };
  if (isLarva(C) && C.stat !== Stat.Dead && amount > 0 && L.amountGrown !== undefined) L.amountGrown = Math.min(L.amountGrown + 1, L.maxGrown ?? 100);
  const V = getOrganByType(C, "/obj/item/organ/alien/plasmavessel") as PlasmaVessel | null;
  if (!V) return false;
  V.storedPlasma = Math.min(Math.max(V.storedPlasma + amount, 0), V.maxPlasma);
  C.updateHud();
  return true;
}
/** usePlasma() */
export function usePlasma(C: Carbon, amount: number): boolean {
  if (getPlasma(C) >= amount) {
    adjustPlasma(C, -amount);
    return true;
  }
  return false;
}

// ---- the powers (/obj/effect/proc_holder/alien) ----

export interface AlienPower {
  id: string;
  name: string;
  desc: string;
  plasmaCost: number;
  checkTurf: boolean;
  icon: string;
  /** fire(): true if the plasma should be spent */
  fire(user: Carbon): boolean | Promise<boolean>;
  onGain?(user: Carbon): void;
  onLose?(user: Carbon): void;
  /** Toggled abilities (sneak, neurotoxin) */
  active?: boolean;
}

/** cost_check() */
export function costCheck(P: AlienPower, user: Carbon, silent = false): boolean {
  if (user.stat) {
    if (!silent) user.toChat("<span class='noticealien'>You must be conscious to do this.</span>");
    return false;
  }
  if (getPlasma(user) < P.plasmaCost) {
    if (!silent) user.toChat("<span class='noticealien'>Not enough plasma stored.</span>");
    return false;
  }
  const T = user.loc;
  if (P.checkTurf && (!T?.isTurf() || T.isType("/turf/open/space"))) {
    if (!silent) user.toChat("<span class='noticealien'>Bad place for a garden!</span>");
    return false;
  }
  return true;
}

/** The powers each mob has (abilities), by power id */
const abilities = new WeakMap<Mob, Map<string, AlienPower>>();
export function abilitiesOf(m: Mob): Map<string, AlienPower> {
  let a = abilities.get(m);
  if (!a) abilities.set(m, (a = new Map()));
  return a;
}
/** AddAbility(): the power's action button */
export function addAbility(m: Carbon, P: AlienPower) {
  abilitiesOf(m).set(P.id, P);
  P.onGain?.(m);
  const action: MobAction = { id: `alien_${P.id}`, name: P.plasmaCost > 0 ? `${P.name} (${P.plasmaCost})` : P.name, icon: ACTIONS, state: P.icon, bg: "bg_alien", use: () => void clickPower(m, P) };
  m.addAction(action);
}
export function removeAbility(m: Carbon, P: AlienPower) {
  abilitiesOf(m).delete(P.id);
  P.onLose?.(m);
  m.removeAction(`alien_${P.id}`);
}
/** Click(): pay for the power if it went off */
async function clickPower(user: Carbon, P: AlienPower) {
  if (!costCheck(P, user)) return;
  if ((await P.fire(user)) && !user.destroyed) adjustPlasma(user, -P.plasmaCost);
}

/** check_vent_block(): laying eggs and shaping resin over a vent needs confirming */
async function checkVentBlock(user: Carbon): Promise<boolean> {
  const atmosThing = user.loc?.contents.find((c) => c.isType("/obj/machinery/atmospherics/components/unary"));
  if (!atmosThing) return true;
  return (await prompts.alert(user, `Laying eggs and shaping resin here would block access to ${atmosThing.name}. Do you want to continue?`, "Blocking Atmospheric Component", ["Yes", "No"])) === "Yes";
}

// Choices answered through windows
const pending = new Map<string, (answer: string | null) => void>();
let nextAsk = 1;
function askChoice(user: Mob, message: string, options: string[], title = ""): Promise<string | null> {
  const key = `xa${nextAsk++}`;
  return new Promise((resolve) => {
    pending.set(key, resolve);
    user.client?.openWindow({ id: `picker:${key}`, kind: "picker", title: title || message, width: 360, height: 260, data: { ui: "xeno_ask", action: "answer", arg: "choice", extra: { key }, options: options.map((o) => ({ id: o, name: o })), message } });
    if (!user.client) resolve(null);
  });
}
function askText(user: Mob, prompt: string, title: string, numeric = false): Promise<string | null> {
  const key = `xa${nextAsk++}`;
  return new Promise((resolve) => {
    pending.set(key, resolve);
    user.client?.openWindow({ id: `textinput:${key}`, kind: numeric ? "number" : "textinput", title, width: 320, height: 180, data: { ui: "xeno_ask", action: "answer", arg: "choice", extra: { key }, prompt, maxLength: 1024 } });
    if (!user.client) resolve(null);
  });
}
registerUI("xeno_ask", (_p, action, params) => {
  if (action !== "answer") return;
  const key = String(params.key ?? "");
  const r = pending.get(key);
  if (!r) return;
  pending.delete(key);
  r(params.choice === undefined || params.choice === null ? null : String(params.choice));
});
/** For tests and scripted use: answer the next question this way */
export const xenoAsk = { askChoice, askText };

/** oview(user): the living things it can see */
const oviewLiving = (user: Mob) => world.mobsInView(user, 7).filter((m): m is Living => m instanceof Living && m !== user);

export const POWERS: Record<string, () => AlienPower> = {
  plant: () => ({ id: "plant", name: "Plant Weeds", desc: "Plants some alien weeds.", plasmaCost: 50, checkTurf: true, icon: "alien_plant",
    fire(user) {
      if (user.getTurf()?.contents.some((c) => c.isType("/obj/structure/alien/weeds/node"))) {
        user.toChat("There's already a weed node here.");
        return false;
      }
      user.visibleMessage(`<span class='alertalien'>${e(user.name)} has planted some alien weeds!</span>`);
      world.spawn("/obj/structure/alien/weeds/node", user.loc);
      return true;
    } }),
  whisper: () => ({ id: "whisper", name: "Whisper", desc: "Whisper to someone.", plasmaCost: 10, checkTurf: false, icon: "alien_whisper",
    async fire(user) {
      const options = oviewLiving(user);
      const choice = await askChoice(user, "Select who to whisper to:", options.map((m) => `${m.name} (${m.id})`), "Whisper to?");
      const M = options.find((m) => `${m.name} (${m.id})` === choice);
      if (!M) return false;
      if (antiMagicCheck(M, false, false, true, 0)) {
        user.toChat(`<span class='noticealien'>As you try to communicate with ${e(M.name)}, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>`);
        return false;
      }
      const msg = (await askText(user, "Message:", "Alien Whisper"))?.replace(/[<>]/g, "").trim();
      if (!msg) return false;
      if (antiMagicCheck(M, false, false, true, 0)) {
        user.toChat(`<span class='notice'>As you try to communicate with ${e(M.name)}, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>`);
        return false;
      }
      log(LogCategory.Say, `${user.userkey}/${user.name} (alien whisper) to ${M.userkey ?? "npc"}/${M.name}: ${msg}`);
      M.toChat(`<span class='noticealien'>You hear a strange, alien voice in your head...</span>${e(msg)}`);
      user.toChat(`<span class='noticealien'>You said: "${e(msg)}" to ${e(M.name)}</span>`);
      for (const ded of world.mobs) if (ded.isType("/mob/dead/observer")) ded.toChat(`${followLink(user)} <span class='name'>${e(user.name)}</span> <span class='alertalien'>Alien Whisper --> </span> ${followLink(M)} <span class='name'>${e(M.name)}</span> <span class='noticealien'>${e(msg)}</span>`);
      return true;
    } }),
  transfer: () => ({ id: "transfer", name: "Transfer Plasma", desc: "Transfer Plasma to another alien.", plasmaCost: 0, checkTurf: false, icon: "alien_transfer",
    async fire(user) {
      const around = world.mobsInView(user, 7).filter((A): A is Carbon => A instanceof Carbon && A !== user && !!getOrganByType(A, "/obj/item/organ/alien/plasmavessel"));
      const choice = await askChoice(user, "Select who to transfer to:", around.map((m) => `${m.name} (${m.id})`), "Transfer plasma to?");
      const M = around.find((m) => `${m.name} (${m.id})` === choice);
      if (!M) return false;
      const raw = Number(await askText(user, "Amount:", `Transfer Plasma to ${M.name}`, true));
      if (raw) {
        const amount = Math.min(Math.abs(Math.round(raw)), getPlasma(user));
        if (Math.max(Math.abs(M.x - user.x), Math.abs(M.y - user.y)) <= 1 && M.z === user.z) {
          adjustPlasma(M, amount);
          adjustPlasma(user, -amount);
          M.toChat(`<span class='noticealien'>${e(user.name)} has transferred ${amount} plasma to you.</span>`);
          user.toChat(`<span class='noticealien'>You transfer ${amount} plasma to ${e(M.name)}</span>`);
        } else user.toChat("<span class='noticealien'>You need to be closer!</span>");
      }
      return false;
    } }),
  acid: () => ({ id: "acid", name: "Corrosive Acid", desc: "Drench an object in acid, destroying it over time.", plasmaCost: 200, checkTurf: false, icon: "alien_acid",
    async fire(user) {
      const near = [...world.inRange(user, 1)].filter((a) => a !== user && (a.isTurf() || (a.isType("/obj") && a.loc?.isTurf())));
      const choice = await askChoice(user, "Select what to dissolve:", near.map((a) => `${a.name} (${a.id})`), "Dissolve");
      const O = near.find((a) => `${a.name} (${a.id})` === choice);
      if (!O || user.incapacitated()) return false;
      return corrode(O, user);
    } }),
  neurotoxin: () => ({ id: "neurotoxin", name: "Spit Neurotoxin", desc: "Spits neurotoxin at someone, paralyzing them for a short time.", plasmaCost: 0, checkTurf: false, icon: "alien_neurotoxin_0", active: false,
    fire(user) {
      const P = abilitiesOf(user).get("neurotoxin")!;
      if (P.active) removeRangedAbility(user, "<span class='notice'>You empty your neurotoxin gland.</span>");
      else addRangedAbility(user, P, "<span class='notice'>You prepare your neurotoxin gland. <B>Left-click to fire at a target!</B></span>");
      return true;
    },
    onLose(user) {
      removeRangedAbility(user);
    } }),
  resin: () => ({ id: "resin", name: "Secrete Resin", desc: "Secrete tough malleable resin.", plasmaCost: 55, checkTurf: true, icon: "alien_resin",
    async fire(user) {
      if (user.loc?.contents.some((c) => c.isType("/obj/structure/alien/resin"))) {
        user.toChat("<span class='danger'>There is already a resin structure there.</span>");
        return false;
      }
      if (!(await checkVentBlock(user))) return false;
      const structures: Record<string, string> = { "resin wall": "/obj/structure/alien/resin/wall", "resin membrane": "/obj/structure/alien/resin/membrane", "resin nest": "/obj/structure/bed/nest" };
      const choice = await askChoice(user, "Choose what you wish to shape.", Object.keys(structures), "Resin building");
      if (!choice || !structures[choice]) return false;
      if (!costCheck(POWERS.resin(), user)) return false;
      user.toChat(`<span class='notice'>You shape a ${choice}.</span>`);
      user.visibleMessage(`<span class='notice'>${e(user.name)} vomits up a thick purple substance and begins to shape it.</span>`);
      world.spawn(structures[choice], user.loc);
      return true;
    } }),
  sneak: () => ({ id: "sneak", name: "Sneak", desc: "Blend into the shadows to stalk your prey.", plasmaCost: 0, checkTurf: false, icon: "alien_sneak", active: false,
    fire(user) {
      const P = abilitiesOf(user).get("sneak")!;
      const A = user as Carbon & { sneaking?: boolean };
      if (!P.active) {
        // Still easy to see in lit areas with bright tiles, almost invisible on resin
        user.alpha = 75;
        A.sneaking = true;
        P.active = true;
        user.toChat("<span class='noticealien'>You blend into the shadows...</span>");
      } else {
        user.alpha = 255;
        A.sneaking = false;
        P.active = false;
        user.toChat("<span class='noticealien'>You reveal yourself!</span>");
      }
      return true;
    } }),
  lay_egg: () => ({ id: "lay_egg", name: "Lay Egg", desc: "Lay an egg to produce huggers to impregnate prey with.", plasmaCost: 75, checkTurf: true, icon: "alien_egg",
    async fire(user) {
      if (user.getTurf()?.contents.some((c) => c.isType("/obj/structure/alien/egg"))) {
        user.toChat("<span class='alertalien'>There's already an egg here.</span>");
        return false;
      }
      if (!(await checkVentBlock(user))) return false;
      user.visibleMessage(`<span class='alertalien'>${e(user.name)} has laid an egg!</span>`);
      world.spawn("/obj/structure/alien/egg", user.loc);
      return true;
    } }),
};

/** corrode(): acid on something next to the alien */
export function corrode(target: Atom, user: Carbon): boolean {
  if (Math.max(Math.abs(target.x - user.x), Math.abs(target.y - user.y)) <= 1 && target.z === user.z && target !== user) {
    if (target.acidAct(200, 100)) {
      user.visibleMessage(`<span class='alertalien'>${e(user.name)} vomits globs of vile stuff all over ${e(target.name)}. It begins to sizzle and melt under the bubbling mess of acid!</span>`);
      return true;
    }
    user.toChat("<span class='noticealien'>You cannot dissolve this object.</span>");
    return false;
  }
  user.toChat(`<span class='noticealien'>${e(target.name)} is too far away.</span>`);
  return false;
}

// ---- the neurotoxin's ranged ability ----
const rangedAbility = new WeakMap<Mob, AlienPower>();
function addRangedAbility(user: Carbon, P: AlienPower, msg: string) {
  rangedAbility.set(user, P);
  user.clickIntercept = neurotoxinIntercept;
  P.active = true;
  user.toChat(msg);
  // add_ranged_ability(): adult aliens drool
  if (isAlienAdult(user)) (user as Carbon & { drooling?: boolean }).drooling = true;
  updateNeuroButton(user, P);
  user.updateIcon();
}
function removeRangedAbility(user: Carbon, msg?: string) {
  const P = rangedAbility.get(user);
  if (isAlienAdult(user)) (user as Carbon & { drooling?: boolean }).drooling = false;
  rangedAbility.delete(user);
  if (user.clickIntercept === neurotoxinIntercept) user.clickIntercept = null;
  if (P) {
    P.active = false;
    updateNeuroButton(user, P);
  }
  if (msg) user.toChat(msg);
  user.updateIcon();
}
function updateNeuroButton(user: Carbon, P: AlienPower) {
  P.icon = `alien_neurotoxin_${P.active ? 1 : 0}`;
  const a = user.actions.find((x) => x.id === `alien_${P.id}`);
  if (a) a.state = P.icon;
  user.updateHud();
}
/** The neurotoxin's InterceptClickOn(): spit at what was clicked. A spit takes the click; a carbon out of it or out of
 *  plasma loses the ability, and the click goes on as usual */
const neurotoxinIntercept: ClickIntercept = {
  interceptClickOn(user: Mob, _params: ClickParams, target: Atom): boolean {
    // proc_holder/InterceptClickOn()
    user.nextClick = Date.now() + CLICK_CD_CLICK_ABILITY * 100;
    user.faceAtom(target);
    const pCost = 50;
    if (!(user instanceof Carbon) || user.stat) {
      removeRangedAbility(user as Carbon);
      return false;
    }
    if (getPlasma(user) < pCost) {
      user.toChat(`<span class='warning'>You need at least ${pCost} plasma to spit.</span>`);
      removeRangedAbility(user);
      return false;
    }
    const T = user.loc;
    const U = user.getTurf()?.getStep(user.dir);
    if (!U || !T?.isTurf()) return false;
    user.visibleMessage(`<span class='danger'>${e(user.name)} spits neurotoxin!`, "<span class='alertalien'>You spit neurotoxin.</span>");
    fireProjectile("/obj/item/projectile/bullet/neurotoxin", T as Turf, target, user);
    world.events.emit("newtonianMove", user, dirAway(U, T as Turf));
    adjustPlasma(user, -pCost);
    return true;
  },
};
function dirAway(from: Turf, to: Turf) {
  let d = 0;
  if (to.y > from.y) d |= 1;
  else if (to.y < from.y) d |= 2;
  if (to.x > from.x) d |= 4;
  else if (to.x < from.x) d |= 8;
  return d;
}

// ---- the organs (organs.dm) ----

export class AlienOrgan extends Organ {
  override type = "/obj/item/organ/alien";
  /** Power ids this organ grants */
  powerIds: string[] = [];
  powers: AlienPower[] = [];
  override initialize() {
    super.initialize();
    this.powers = this.powerIds.map((id) => POWERS[id]());
  }
  override onInsert(M: Carbon) {
    super.onInsert(M);
    for (const P of this.powers) addAbility(M, P);
  }
  override onRemove(M: Carbon, noIdTransfer = false) {
    for (const P of this.powers) removeAbility(M, P);
    super.onRemove(M, noIdTransfer);
  }
}

export class PlasmaVessel extends AlienOrgan {
  override type = "/obj/item/organ/alien/plasmavessel";
  override powerIds = ["plant", "transfer"];
  storedPlasma = 100;
  maxPlasma = 250;
  healRate = 5;
  plasmaRate = 10;
  override initialize() {
    if (this.isType("/obj/item/organ/alien/plasmavessel/small/tiny")) this.powerIds = ["transfer"];
    super.initialize();
  }
  /** on_life(): on weeds it heals its owner, or fills up if they are unhurt; elsewhere it slowly refills */
  override onLife() {
    const o = this.owner;
    if (!o) return;
    if (o.loc?.contents.some((c) => c.isType("/obj/structure/alien/weeds"))) {
      if (o.health >= o.maxHealth) adjustPlasma(o, this.plasmaRate);
      else {
        let healAmt = this.healRate;
        if (!isAlien(o)) healAmt *= 0.2;
        adjustPlasma(o, this.plasmaRate * 0.5);
        o.adjustBruteLoss(-healAmt);
        o.adjustFireLoss(-healAmt);
        o.adjustOxyLoss(-healAmt);
        o.adjustCloneLoss(-healAmt);
      }
    } else adjustPlasma(o, this.plasmaRate * 0.1);
  }
}

/** QUEEN_DEATH_DEBUFF_DURATION */
const QUEEN_DEATH_DEBUFF_DURATION = 2400;
export class HiveNode extends AlienOrgan {
  override type = "/obj/item/organ/alien/hivenode";
  override powerIds = ["whisper"];
  /** The queen died recently: aliens are heavily weakened while this lasts */
  recentQueenDeath = false;
  override onInsert(M: Carbon) {
    super.onInsert(M);
    const f = (M as Carbon & { faction?: string[] }).faction;
    if (f && !f.includes("alien")) f.push("alien");
  }
  override onRemove(M: Carbon, noIdTransfer = false) {
    const f = (M as Carbon & { faction?: string[] }).faction;
    if (f) (M as Carbon & { faction: string[] }).faction = f.filter((x) => x !== "alien");
    super.onRemove(M, noIdTransfer);
  }
  /** queen_death(): every alien pays for letting the queen die */
  queenDeath() {
    const o = this.owner;
    if (!o || o.stat === Stat.Dead) return;
    if (isAlien(o)) {
      o.toChat("<span class='userdanger'>Your Queen has been struck down!</span>");
      o.toChat("<span class='danger'>You are struck with overwhelming agony! You feel confused, and your connection to the hivemind is severed.</span>");
      o.emote("roar");
      // Actually just slows them down a bit
      o.stun(200);
    } else if (o.isType("/mob/living/carbon/human")) {
      // Humans, being more fragile, are more overwhelmed by the mental backlash
      o.toChat("<span class='danger'>You feel a splitting pain in your head, and are struck with a wave of nausea. You cannot hear the hivemind anymore!</span>");
      o.emote("scream");
      o.paralyze(100);
    }
    o.jitteriness += 30;
    o.confused += 30;
    o.stuttering += 30;
    this.recentQueenDeath = true;
    o.throwAlert("alien_noqueen", "/obj/screen/alert/alien_vulnerable");
    this.addTimer(() => this.clearQueenDeath(), QUEEN_DEATH_DEBUFF_DURATION);
  }
  clearQueenDeath() {
    if (this.destroyed) return;
    this.recentQueenDeath = false;
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='noticealien'>The pain of the queen's death is easing. You begin to hear the hivemind again.</span>");
    o.clearAlert("alien_noqueen");
  }
}

export class ResinSpinner extends AlienOrgan {
  override type = "/obj/item/organ/alien/resinspinner";
  override powerIds = ["resin"];
}
export class AcidGland extends AlienOrgan {
  override type = "/obj/item/organ/alien/acid";
  override powerIds = ["acid"];
}
export class NeurotoxinGland extends AlienOrgan {
  override type = "/obj/item/organ/alien/neurotoxin";
  override powerIds = ["neurotoxin"];
}
export class EggSac extends AlienOrgan {
  override type = "/obj/item/organ/alien/eggsac";
  override powerIds = ["lay_egg"];
}

/** hivecheck(): a hive node not stunned by the queen's death */
export function hivecheck(m: Mob): HiveNode | null {
  if (!(m instanceof Carbon)) return null;
  const N = getOrganByType(m, "/obj/item/organ/alien/hivenode") as HiveNode | null;
  return N && !N.recentQueenDeath ? N : null;
}

// ---- the embryo (body_egg.dm, alien_embryo.dm) ----

export class BodyEgg extends Organ {
  override type = "/obj/item/organ/body_egg";
  processing = false;
  override onFind(finder: Living) {
    super.onFind(finder);
    finder.toChat(`<span class='warning'>You found an unknown alien organism in ${e(this.owner?.name ?? "someone")}'s ${this.zone}!</span>`);
  }
  override onInsert(M: Carbon) {
    super.onInsert(M);
    M.traits.add(Trait.XenoHost, "generic");
    if (!this.processing) {
      this.processing = true;
      this.processTick();
    }
    M.updateHud();
  }
  override onRemove(M: Carbon, noIdTransfer = false) {
    this.processing = false;
    M.traits.delete(Trait.XenoHost, "generic");
    M.updateHud();
    super.onRemove(M, noIdTransfer);
  }
  /** process() on SSobj, every two seconds */
  processTick() {
    if (!this.processing || this.destroyed) return;
    const o = this.owner;
    if (o) {
      if (!organs(o).includes(this)) {
        this.remove(o);
        return;
      }
      this.eggProcess();
    }
    if (this.processing) this.addTimer(() => this.processTick(), 20);
  }
  eggProcess() {}
}

export class AlienEmbryo extends BodyEgg {
  override type = "/obj/item/organ/body_egg/alien_embryo";
  stage = 0;
  bursting = false;
  override onFind(finder: Living) {
    super.onFind(finder);
    if (this.stage < 4) finder.toChat("It's small and weak, barely the size of a foetus.");
    else {
      finder.toChat("It's grown quite large, and writhes slightly as you look at it.");
      if (prob(10)) void this.attemptGrow(false);
    }
  }
  override onLife() {
    const o = this.owner;
    if (!o) return;
    switch (this.stage) {
      case 2:
      case 3:
        if (prob(2)) o.emote("sneeze");
        if (prob(2)) o.emote("cough");
        if (prob(2)) o.toChat("<span class='danger'>Your throat feels sore.</span>");
        if (prob(2)) o.toChat("<span class='danger'>Mucous runs down the back of your throat.</span>");
        break;
      case 4:
        if (prob(2)) o.emote("sneeze");
        if (prob(2)) o.emote("cough");
        if (prob(4)) {
          o.toChat("<span class='danger'>Your muscles ache.</span>");
          if (prob(20)) o.adjustBruteLoss(1);
        }
        if (prob(4)) {
          o.toChat("<span class='danger'>Your stomach hurts.</span>");
          if (prob(20)) o.adjustToxLoss(1);
        }
        break;
      case 5:
        o.toChat("<span class='danger'>You feel something tearing its way out of your stomach...</span>");
        o.adjustToxLoss(10);
        break;
    }
  }
  override eggProcess() {
    const o = this.owner!;
    if (this.stage < 5 && prob(3)) this.stage++;
    if (this.stage === 5 && prob(50)) {
      // Mid-surgery on the chest, past opening it up: it wriggles out instead
      const surgeries = (o as Carbon & { surgeries?: { location: string; currentStepPath?(): string }[] }).surgeries ?? [];
      if (surgeries.some((S) => S.location === "chest" && S.currentStepPath?.()?.startsWith("/datum/surgery_step/manipulate_organs"))) return void this.attemptGrow(false);
      void this.attemptGrow();
    }
  }
  /** AttemptGrow(): a ghost volunteers, and the larva bursts (or wriggles) out */
  async attemptGrow(gibOnSuccess = true) {
    const o = this.owner;
    if (!o || this.bursting) return;
    this.bursting = true;
    const candidates = await pollGhostCandidates(`Do you want to play as an alien larva that will burst out of ${o.name}?`, SpecialRole.Alien, { beSpecialFlag: SpecialRole.Alien, seconds: 10, ignoreCategory: "alien_larva" });
    if (this.destroyed || o.destroyed) return;
    if (!candidates.length || !this.owner) {
      this.bursting = false;
      this.stage = 4;
      return;
    }
    const ghost = candidates[Math.floor(Math.random() * candidates.length)];
    const overlay = { icon: "icons/mob/alien", state: "burst_lie", layer: 30 };
    o.addOverlay(overlay);
    const newXeno = world.spawn<Living & { notransform: boolean }>("/mob/living/carbon/alien/larva", o.getTurf());
    ghost.setMob(newXeno);
    newXeno.client?.sendSound({ file: "sound/voice/hiss5", volume: 100 });
    // So it doesn't move during the bursting animation
    newXeno.notransform = true;
    newXeno.invisibility = 101;
    await new Promise((r) => setTimeout(r, 600));
    if (this.destroyed || o.destroyed) return;
    newXeno.notransform = false;
    newXeno.invisibility = 0;
    if (gibOnSuccess) {
      newXeno.visibleMessage(`<span class='danger'>${e(newXeno.name)} bursts out of ${e(o.name)} in a shower of gore!</span>`, `<span class='userdanger'>You exit ${e(o.name)}, your previous host.</span>`);
      o.gib();
    } else {
      newXeno.visibleMessage(`<span class='danger'>${e(newXeno.name)} wriggles out of ${e(o.name)}!</span>`, `<span class='userdanger'>You exit ${e(o.name)}, your previous host.</span>`);
      o.adjustBruteLoss(40);
      o.cutOverlay(overlay);
    }
    this.qdel();
  }
}

/** The infection icons aliens see on their hosts (AddInfectionImages) */
export function infectionStateFor(viewer: Mob, target: Atom): string | null {
  if (!isAlien(viewer) || !(target instanceof Carbon) || !target.hasTrait(Trait.XenoHost)) return null;
  const A = getOrganByType(target, "/obj/item/organ/body_egg/alien_embryo") as AlienEmbryo | null;
  return A ? `infected${A.stage}` : null;
}

// New(loc): an egg made inside a carbon goes straight in
world.events.on("atomSpawned", (a: Atom) => {
  if (a instanceof BodyEgg && a.loc instanceof Carbon && !a.owner) a.insert(a.loc);
});

registerType("/obj/item/organ/alien", AlienOrgan);
registerType("/obj/item/organ/alien/plasmavessel", PlasmaVessel);
registerType("/obj/item/organ/alien/hivenode", HiveNode);
registerType("/obj/item/organ/alien/resinspinner", ResinSpinner);
registerType("/obj/item/organ/alien/acid", AcidGland);
registerType("/obj/item/organ/alien/neurotoxin", NeurotoxinGland);
registerType("/obj/item/organ/alien/eggsac", EggSac);
registerType("/obj/item/organ/body_egg", BodyEgg);
registerType("/obj/item/organ/body_egg/alien_embryo", AlienEmbryo);

void Movable;
void rand;
void getOrgan;

/** /obj/item/projectile/bullet/neurotoxin: aliens shrug off their own spit */
export class NeurotoxinSpit extends Projectile {
  override type = "/obj/item/projectile/bullet/neurotoxin";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    if (target.isType("/mob/living/carbon/alien")) {
      this.paralyze = 0;
      this.nodamage = true;
    }
    return super.onHit(target, blocked);
  }
}
registerType("/obj/item/projectile/bullet/neurotoxin", NeurotoxinSpit);

// The clockwork slab and its scripture. Ported from clockcult/clock_items/clockwork_slab.dm, clock_scripture.dm,
// clock_scriptures/*.dm and clock_helpers/slab_abilities.dm. Also the things the Driver scripture makes:
// sigils (clock_effects/clock_sigils.dm), the integration cog, wraith spectacles, replicant manacles and Kindle,
// and their status effects (vanguard, belligerent, kindle, ichorial stain, wraith spectacles).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon, Cyborg } from "../mobs/silicon";
import { Handcuffs, Projectile, fireProjectile } from "../combat/weapons";
import { Clothing } from "../items/items";
import { Apc } from "../power/power";
import { defineStatus, applyStatus, hasStatus, removeStatus, type StatusEffect } from "../status_effects";
import { getOrgan } from "../medical/organs";
import { findGhost } from "../medical/medical";
import { registerUI } from "../ui";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { Trait } from "../../engine/traits";
import { isCultist } from "./cult";
import {
  clockState, clockObjects, isServant, isEligibleServant, addServant, adjustClockworkPower, hasClockworkPower, canAccessClockworkPower,
  hierophantMessage, text2ratvar, clockworkSay, antiMagicSource, displayPower, componentSpan, componentColorBright, isReebe, reebeHome,
  scriptureUnlocked, allServants, SCRIPTURE_DRIVER, SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION, BELLIGERENT_EYE, VANGUARD_COGWHEEL,
  GEIS_CAPACITOR, REPLICANT_ALLOY, HIEROPHANT_ANSIBLE, ABSCOND_ABDUCTION_COST, SIGIL_ACCESS_RANGE, MIN_CLOCKCULT_POWER,
} from "./clockcult";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";

// ---- the scripture framework (clock_scripture.dm) ----
export interface Recital {
  def: Scripture;
  invoker: Living;
  slab: ClockworkSlab;
  channelTime: number;
  powerCost: number;
  /** For channeled scripture */
  chantInterval: number;
  /** Set when a ranged ability resolves */
  successful?: boolean;
}
export interface Scripture {
  id: string;
  name: string;
  descname: string;
  desc: string;
  usageTip: string;
  invocations: string[];
  channelTime: number;
  powerCost: number;
  whispered?: boolean;
  tier: string;
  primary: string;
  sortPriority: number;
  important?: boolean;
  quickbind?: boolean;
  quickbindDesc?: string;
  invokersRequired?: number;
  multipleInvokers?: boolean;
  multipleOptional?: boolean;
  specialPowerText?: string;
  specialPowerCost?: number;
  /** Cyborg-only scripture never shows in the slab's list */
  hidden?: boolean;
  check?(r: Recital): boolean;
  preRecital?(r: Recital): void;
  effect(r: Recital): boolean | Promise<boolean>;
  fail?(r: Recital): void;
  postRecital?(r: Recital): void;
}
export const SCRIPTURE = new Map<string, Scripture>();
export function addScripture(s: Scripture) {
  SCRIPTURE.set(s.id, s);
}
/** Generals' complaints about reciting far from the station */
const PENALTY: Record<string, [string[], number]> = {
  [BELLIGERENT_EYE]: [["Go to the station.", "Useless.", "Don't waste time.", "Pathetic.", "Wasteful."], 55],
  [VANGUARD_COGWHEEL]: [["Child, this is too far out!", "The barrier isn't thin enough for for me to help!", "Please, go to the station so I can assist you.", "Don't waste my Cogs on this...", "There isn't enough time to linger out here!"], 25],
  [GEIS_CAPACITOR]: [["Fool! Get to the station and don't waste capacitors.", "You go this far out and expect help?", "The veil is too strong, idiot.", "How does the Justicar get anything done with servants like you?", "Oh, you love wasting time, don't you?"], 40],
  [REPLICANT_ALLOY]: [["You disgrace our master's name with this endeavour.", "This is too far from the station to be a good base.", "This will take too long, friend.", "The barrier isn't weakened enough to make this practical.", "Don't waste alloy."], 10],
  [HIEROPHANT_ANSIBLE]: [["You'd be easy to hunt in that little hunk of metal.", "Boss says you need to get back to the beacon.", "Boss says I can kill you if you do this again.", "Sending you power is too difficult here.", "Boss says stop wasting time."], 70],
};

/** can_recite_scripture() */
export function canReciteScripture(m: Mob, potentially = false) {
  return isServant(m) && (potentially || (m.stat === Stat.Conscious && m.canSpeak())) && (!!clockState.ratvarAwakens || m instanceof Human || m instanceof Silicon);
}
function nearbyReciters(invoker: Living) {
  const t = invoker.getTurf();
  if (!t) return [];
  return [...world.mobsInView(t, 1)].filter((m): m is Living => m instanceof Living && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= 1 && canReciteScripture(m));
}
function offstation(z: number) {
  const trait = world.level(z)?.trait;
  return z !== world.stationZ && trait !== "centcom" && trait !== "mining" && !isReebe(z);
}

/** run_scripture() */
export async function runScripture(def: Scripture, slab: ClockworkSlab, invoker: Living): Promise<boolean> {
  const r: Recital = { def, invoker, slab, channelTime: def.channelTime, powerCost: def.powerCost, chantInterval: 10 };
  if (!canRecite(r) || !hasRequirements(r)) return false;
  if (slab.busy) return invoker.toChat(`<span class='warning'>${e(slab.name)} refuses to work, displaying the message: "${e(slab.busy)}!"</span>`), false;
  def.preRecital?.(r);
  slab.busy = `Invocation (${def.name}) in progress`;
  if (clockState.ratvarAwakens) r.channelTime *= 0.5;
  else if (!slab.noCost) adjustClockworkPower(-r.powerCost);
  r.channelTime *= slab.speedMultiplier;
  let ok = false;
  try {
    ok = (await recital(r)) && (def.check?.(r) ?? true) && !!(await def.effect(r));
  } finally {
    if (!ok && !clockState.ratvarAwakens && !slab.noCost) adjustClockworkPower(r.powerCost);
    slab.busy = null;
    def.postRecital?.(r);
  }
  if (ok) log(LogCategory.Game, `${invoker.ckey}/${invoker.name} recited ${def.name}`);
  return ok;
}
function canRecite(r: Recital) {
  if (!r.invoker || r.invoker.getActiveHeld() !== r.slab && !(r.invoker instanceof Cyborg && r.invoker.holds(r.slab))) return false;
  if (!r.invoker.canSpeak()) return r.invoker.toChat("<span class='warning'>You are unable to speak the words of the scripture!</span>"), false;
  return true;
}
function hasRequirements(r: Recital) {
  const { invoker, slab, def } = r;
  let penalty = false;
  if (!clockState.ratvarAwakens && !slab.noCost) {
    const t = invoker.getTurf();
    if (!t || offstation(t.z)) {
      r.channelTime *= 2;
      r.powerCost *= 2;
      r.chantInterval *= 2;
      penalty = true;
    }
    if (!hasClockworkPower(r.powerCost)) return invoker.toChat(`<span class='warning'>There isn't enough power to recite this scripture! (${displayPower(clockState.power)}/${displayPower(r.powerCost)})</span>`), false;
  }
  if (def.multipleInvokers && !def.multipleOptional && !clockState.ratvarAwakens && !slab.noCost) {
    const n = nearbyReciters(invoker).length;
    const need = def.invokersRequired ?? 1;
    if (n < need) return invoker.toChat(`<span class='warning'>There aren't enough non-mute servants nearby (${n}/${need})!</span>`), false;
  }
  if (def.check && !def.check(r)) return false;
  if (penalty && !slab.busy) {
    const [lines, chance] = PENALTY[def.primary] ?? [[], 0];
    if (lines.length) {
      let msg = pick(lines);
      if (prob(chance)) msg = text2ratvar(msg);
      invoker.toChat(`<span class='${componentSpan(def.primary)}_large'>"${e(msg)}"</span>`);
      invoker.client?.sendSound({ file: "sound/magic/clockwork/invoke_general.ogg", volume: 50 });
    }
  }
  return true;
}
async function recital(r: Recital) {
  const { def, invoker } = r;
  const speakAll = () => {
    const who = def.multipleInvokers ? nearbyReciters(invoker) : [invoker];
    for (const inv of def.invocations) for (const w of who) clockworkSay(w, text2ratvar(inv), !!def.whispered);
  };
  if (!r.channelTime && def.invocations.length) speakAll();
  invoker.toChat(`<span class='brass'>You ${r.channelTime <= 0 ? "recite" : "begin reciting"} a piece of scripture entitled "${e(def.name)}".</span>`);
  if (!r.channelTime) return true;
  // The chant: one line every so often while the channel runs
  let chanting = true;
  const lines = [...def.invocations];
  const step = Math.max(1, r.channelTime / Math.max(1, lines.length));
  const say = () => {
    if (!chanting || r.slab.destroyed) return;
    const line = lines.shift();
    if (line === undefined) return;
    const who = def.multipleInvokers ? nearbyReciters(invoker) : [invoker];
    for (const w of who) clockworkSay(w, text2ratvar(line), !!def.whispered);
    if (lines.length) invoker.addTimer(say, step);
  };
  invoker.addTimer(say, step);
  const ok = await invoker.doAfter(r.channelTime, invoker, { needHands: false });
  chanting = false;
  if (!ok || !(def.check?.(r) ?? true)) {
    def.fail?.(r);
    return false;
  }
  return true;
}

/** Channeled scripture: starts right away, then chants and does something each time */
export async function channel(r: Recital, chants: string[], amount: number, each: (i: number) => boolean) {
  for (let i = 1; i <= amount; i++) {
    if (!(await r.invoker.doAfter(r.chantInterval, r.invoker, { needHands: false })) || !canRecite(r)) break;
    clockworkSay(r.invoker, text2ratvar(pick(chants)), !!r.def.whispered);
    if (!each(i)) break;
  }
  r.invoker.toChat("<span class='brass'>You cease your chant.</span>");
  return true;
}

/** create_object: makes something at the invoker's feet */
export function createObject(opts: { path: string; creator?: string; observer?: string; putInHands?: boolean; onePerTile?: boolean; spaceAllowed?: boolean; preventPath?: string; check?(r: Recital): boolean; after?(r: Recital, made: Atom): void }) {
  return {
    check(r: Recital) {
      const t = r.invoker.getTurf();
      if (!t) return false;
      if (!opts.spaceAllowed && t.isType("/turf/open/space")) return r.invoker.toChat("<span class='warning'>You need solid ground to place this object!</span>"), false;
      if (opts.onePerTile && t.contents.some((c) => c.isType(opts.preventPath ?? opts.path))) return r.invoker.toChat("<span class='warning'>You can only place one of this object on each tile!</span>"), false;
      return opts.check ? opts.check(r) : true;
    },
    effect(r: Recital) {
      const t = r.invoker.getTurf();
      if (!t) return false;
      if (opts.creator && opts.observer) r.invoker.visibleMessage(opts.observer, opts.creator, undefined, r.invoker);
      else if (opts.creator) r.invoker.toChat(opts.creator);
      const made = world.spawn(opts.path, t);
      if (made instanceof Item && opts.putInHands !== false) r.invoker.putInHands(made);
      opts.after?.(r, made);
      return true;
    },
  };
}

// ---- ranged slab abilities (slab_abilities.dm): the slab eats the next click ----
interface SlabAbility {
  user: Living;
  slab: ClockworkSlab;
  inProgress: boolean;
  finished: boolean;
  successful: boolean;
  click(target: Atom): boolean | Promise<boolean>;
  done?: () => void;
}
const abilities = new WeakMap<Mob, SlabAbility>();
function removeAbility(a: SlabAbility) {
  if (a.finished) return;
  a.finished = true;
  if (abilities.get(a.user) === a) abilities.delete(a.user);
  a.slab.overlayState = null;
  a.slab.updateIcon();
  a.done?.();
}
export function rangedAbility(opts: { overlay: string; message: string; timeout: number; click(a: SlabAbility, target: Atom): boolean | Promise<boolean> }) {
  return async (r: Recital) => {
    const ability: SlabAbility = { user: r.invoker, slab: r.slab, inProgress: false, finished: false, successful: false, click: (t) => opts.click(ability, t) };
    const old = abilities.get(r.invoker);
    if (old) removeAbility(old);
    abilities.set(r.invoker, ability);
    r.slab.overlayState = opts.overlay;
    r.slab.updateIcon();
    r.invoker.toChat(opts.message);
    await new Promise<void>((resolve) => {
      ability.done = resolve;
      if (opts.timeout) {
        const end = Date.now() + opts.timeout * 100;
        const poll = () => {
          if (ability.finished) return;
          if (!ability.inProgress && Date.now() > end) return removeAbility(ability);
          r.invoker.addTimer(poll, 5);
        };
        r.invoker.addTimer(poll, 5);
      }
    });
    return ability.successful;
  };
}
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  const a = abilities.get(user);
  if (!a || a.finished) return;
  result.handled = true;
  if (a.inProgress) return;
  if (a.user.incapacitated() || a.slab.destroyed || !a.user.isHolding(a.slab) || target === a.slab) return removeAbility(a);
  const t = a.user.loc;
  if (!t?.isTurf()) return;
  void (async () => {
    const r = await a.click(target);
    if (r) removeAbility(a);
  })();
});

// ---- the clockwork slab ----
export class ClockworkSlab extends Item {
  override type = "/obj/item/clockwork/slab";
  clockworkDesc = "";
  busy: string | null = null;
  noCost = false;
  speedMultiplier = 1;
  selectedTier = SCRIPTURE_DRIVER;
  recollecting = false;
  recollectionCategory = "Default";
  quickbound: (string | null)[] = ["abscond", "kindle", "hateful_manacles"];
  maximumQuickbound = 5;
  overlayState: string | null = null;
  /** Traps waiting to be linked to a trigger */
  linking: Atom | null = null;
  private bearer: Mob | null = null;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
    if (this.isType("/obj/item/clockwork/slab/internal") || this.isType("/obj/item/clockwork/slab/debug")) {
      this.noCost = true;
      if (this.isType("/obj/item/clockwork/slab/debug")) this.speedMultiplier = 0;
      if (this.isType("/obj/item/clockwork/slab/internal")) this.quickbound = [];
    }
    const borg = CYBORG_SLABS.find(([path]) => this.isType(path));
    if (borg) {
      this.quickbound = [...borg[1]];
      this.maximumQuickbound = 6;
    }
    if (clockState.ratvarApproaches) this.supercharge();
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  supercharge() {
    if (this.name.startsWith("supercharged")) return;
    this.name = `supercharged ${this.name}`;
    this.speedMultiplier = Math.max(0.1, this.speedMultiplier - 0.25);
  }
  /** process(): slabs are very weak power generators */
  tick() {
    if (clockState.ratvarApproaches) this.supercharge();
    adjustClockworkPower(0.1);
  }
  override updateIcon() {
    this.overlays.length = 0;
    if (this.overlayState) this.overlays.push({ icon: this.icon, state: this.overlayState });
    super.updateIcon?.();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    const servantEyes = isServant(user) || user instanceof Observer;
    if (servantEyes && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    if (servantEyes) {
      this.quickbound.forEach((id) => {
        const s = id ? SCRIPTURE.get(id) : null;
        if (s) out.push(`<b>Quickbind</b> button: <span class='${componentSpan(s.primary)}'>${e(s.name)}</span>.`);
      });
      out.push(`<b>Available power:</b> <span class='bold brass'>${displayPower(clockState.power)}.</span>`);
    }
    return out;
  }
  override attackSelf(user: Mob) {
    if (!(user instanceof Living)) return;
    if (isCultist(user)) {
      user.toChat("<span class='heavy_brass'>\"You reek of blood. You've got a lot of nerve to even look at that slab.\"</span>");
      user.visibleMessage(`<span class='warning'>A sizzling sound comes from ${e(user.name)}'s hands!</span>`, `<span class='userdanger'>${e(this.name)} suddenly grows extremely hot in your hands!</span>`, undefined, user);
      this.playSound("sound/weapons/sear.ogg", 50, true);
      user.dropItem(this);
      user.emote("scream");
      user.applyDamage(5, "burn", "l_arm");
      user.applyDamage(5, "burn", "r_arm");
      return;
    }
    if (!isServant(user)) {
      user.toChat(`<span class='warning'>The information on ${e(this.name)}'s display shifts rapidly. After a moment, your head begins to pound, and you tear your eyes away.</span>`);
      user.confused += 5;
      user.dizziness += 5;
      return;
    }
    if (this.busy) return user.toChat(`<span class='warning'>${e(this.name)} refuses to work, displaying the message: "${e(this.busy)}!"</span>`);
    if (!this.noCost && !canReciteScripture(user)) return user.toChat(`<span class='nezbere'>${e(this.name)} hums fitfully in your hands, but doesn't seem to do anything...</span>`);
    if (this.isType("/obj/item/clockwork/slab/cyborg") && !clockState.ratvarAwakens) return user.toChat("<span class='warning'>Use the action buttons to recite your limited set of scripture!</span>");
    this.openUI(user);
  }
  override attackHand(user: Mob) {
    if (this.isType("/obj/item/clockwork/slab/debug") && !isServant(user)) addServant(user);
    return super.attackHand(user);
  }
  /** Alt-click cancels a trap link in progress */
  altClick(user: Mob) {
    if (!isServant(user) || !this.linking || !user.holds(this)) return false;
    this.linking = null;
    user.toChat("<span class='notice'>Object link canceled.</span>");
    return true;
  }
  openUI(user: Mob) {
    user.client?.openWindow({ id: `clockslab${this.id}`, kind: "clockwork_slab", title: this.name, width: 800, height: 460, data: this.uiData(user) });
  }
  uiData(_user: Mob) {
    const tier = this.selectedTier;
    const tierInfo = tier === SCRIPTURE_DRIVER || scriptureUnlocked(tier)
      ? "These scriptures are permanently unlocked."
      : tier === SCRIPTURE_SCRIPT
        ? `These scriptures will automatically unlock when the Ark is halfway ready or if ${displayPower(25000)} of power is reached.`
        : `Unlock these optional scriptures by converting another servant or if ${displayPower(40000)} of power is reached.`;
    const list = [...SCRIPTURE.values()].filter((s) => s.tier === tier && !s.hidden).sort((a, b) => a.sortPriority - b.sortPriority);
    return {
      slab: this.id,
      power: displayPower(clockState.power),
      selected: tier,
      tiers: [SCRIPTURE_DRIVER, SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION],
      unlocked: tier === SCRIPTURE_DRIVER || scriptureUnlocked(tier) || !!clockState.ratvarAwakens,
      tierInfo,
      scripture: list.map((s) => ({
        id: s.id,
        name: s.name,
        descname: s.descname,
        color: componentColorBright(s.primary),
        important: !!s.important,
        tip: `${s.desc}\n${s.usageTip}`,
        required: `(${displayPower(s.powerCost)}${s.specialPowerText ? ` + ${s.specialPowerText.replace("POWERCOST", displayPower(s.specialPowerCost ?? 0))}` : ""})`,
        quickbind: !!s.quickbind,
        bound: this.quickbound.indexOf(s.id) + 1,
        invokers: (s.invokersRequired ?? 1) > 1 ? s.invokersRequired : 0,
      })),
      recollection: this.recollecting,
      categories: clockState.ratvarAwakens ? [] : RECOLLECTION_CATEGORIES,
      recText: this.recollecting ? recollectionText(this.recollectionCategory) : "",
      recBinds: this.recollecting ? this.quickbindText() : "",
    };
  }
  quickbindText() {
    const lines = ["<font color=#BE8700 size=3>Quickbound Scripture</font><br><i>You can have up to five scriptures bound to action buttons for easy use.</i><br><br>"];
    for (let i = 0; i < this.maximumQuickbound; i++) {
      const s = this.quickbound[i] ? SCRIPTURE.get(this.quickbound[i]!) : null;
      lines.push(s ? `A <b>Quickbind</b> slot, currently set to <b><font color=${componentColorBright(s.primary)}>${e(s.name)}</font></b>.<br>` : "A <b>Quickbind</b> slot, currently set to <b><font color=#BE8700>Nothing</font></b>.<br>");
    }
    return lines.join("");
  }
  /** recite_scripture() */
  async recite(id: string, user: Mob) {
    const def = SCRIPTURE.get(id);
    if (!def || !(user instanceof Living) || (!this.noCost && !canReciteScripture(user))) return false;
    if (user.getActiveHeld() !== this && !(user instanceof Cyborg && user.holds(this))) return user.toChat("<span class='warning'>You need to hold the slab in your active hand to recite scripture!</span>"), false;
    if (!clockState.ratvarAwakens && !this.noCost && !scriptureUnlocked(def.tier)) return user.toChat("<span class='warning'>That scripture is not unlocked, and cannot be recited!</span>"), false;
    return runScripture(def, this, user);
  }
  quickbindToSlot(id: string, index: number) {
    if (!SCRIPTURE.has(id) || this.quickbound.includes(id)) return;
    while (this.quickbound.length < index + 1) this.quickbound.push(null);
    const old = this.quickbound[index] ? SCRIPTURE.get(this.quickbound[index]!) : null;
    if (old && !old.quickbind) return;
    this.quickbound[index] = id;
    this.updateQuickbind();
  }
  unbind(id: string) {
    const i = this.quickbound.indexOf(id);
    if (i < 0) return;
    if (i === this.quickbound.length - 1) this.quickbound.pop();
    else this.quickbound[i] = null;
    this.updateQuickbind();
  }
  /** update_quickbind(): action buttons for each bound scripture */
  updateQuickbind() {
    const m = this.bearer;
    if (!m) return;
    for (const a of [...m.actions]) if (a.id.startsWith(`clockbind${this.id}_`)) m.removeAction(a.id);
    if (!isServant(m)) return;
    this.quickbound.forEach((id, i) => {
      const s = id ? SCRIPTURE.get(id) : null;
      if (!s) return;
      m.addAction({ id: `clockbind${this.id}_${i}`, name: `${s.name} (${i + 1})`, icon: CLOCK_ICON, state: s.name, bg: "bg_clock", use: (u) => void this.recite(s.id, u) });
    });
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.bearer = user;
    this.updateQuickbind();
  }
  unequippedBy(user: Mob) {
    for (const a of [...user.actions]) if (a.id.startsWith(`clockbind${this.id}_`)) user.removeAction(a.id);
    if (this.bearer === user) this.bearer = null;
    const a = abilities.get(user);
    if (a && a.slab === this) removeAbility(a);
  }
}
/** The cyborg modules' limited scripture */
const CYBORG_SLABS: [string, string[]][] = [
  ["/obj/item/clockwork/slab/cyborg/engineer", ["abscond", "replicant", "sigil_of_transmission"]],
  ["/obj/item/clockwork/slab/cyborg/medical", ["abscond", "linked_vanguard", "sentinels_compromise", "vitality_matrix"]],
  ["/obj/item/clockwork/slab/cyborg/security", ["abscond", "hateful_manacles", "judicial_marker"]],
  ["/obj/item/clockwork/slab/cyborg/peacekeeper", ["abscond", "hateful_manacles", "judicial_marker"]],
  ["/obj/item/clockwork/slab/cyborg/janitor", ["abscond", "replicant", "sigil_of_transgression", "ocular_warden", "mania_motor"]],
  ["/obj/item/clockwork/slab/cyborg/service", ["abscond", "replicant", "spatial_gateway", "clockwork_obelisk"]],
  ["/obj/item/clockwork/slab/cyborg/miner", ["abscond", "linked_vanguard", "spatial_gateway"]],
  ["/obj/item/clockwork/slab/cyborg", ["abscond", "judicial_marker", "linked_vanguard"]],
];
world.events.on("clockScriptureChanged", () => {
  for (const o of clockObjects) if (o instanceof ClockworkSlab) o.updateQuickbind();
});
world.events.on("clockProcess", () => {
  for (const o of [...clockObjects]) if (o instanceof ClockworkSlab) o.tick();
});

registerUI("clockwork_slab", (p, action, params) => {
  const user = p.mob;
  const slab = [...clockObjects].find((o): o is ClockworkSlab => o instanceof ClockworkSlab && o.id === Number(params.slab));
  if (!user || !slab || !isServant(user) || !(user.holds(slab))) return;
  if (action === "toggle") slab.recollecting = !slab.recollecting;
  else if (action === "select" && [SCRIPTURE_DRIVER, SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION].includes(String(params.tier))) slab.selectedTier = String(params.tier);
  else if (action === "rec_category") slab.recollectionCategory = String(params.category);
  else if (action === "recite") void slab.recite(String(params.id), user);
  else if (action === "bind") {
    const id = String(params.id);
    if (slab.quickbound.includes(id)) slab.unbind(id);
    else {
      const idx = Math.round(Number(params.index)) - 1;
      if (idx >= 0 && idx < slab.maximumQuickbound) slab.quickbindToSlot(id, idx);
    }
  }
  slab.openUI(user);
});

// ---- recollection: the slab's tutorial (abridged from the original's sections) ----
const RECOLLECTION_CATEGORIES = [
  { name: "Getting Started", desc: "First-time servant? Read this first." },
  { name: "Basics", desc: "A primer on how to play as a servant." },
  { name: "Terminology", desc: "Common acronyms, words, and terms." },
  { name: "Scripture", desc: "Information on scripture, ancient tools used by the cult." },
  { name: "Power", desc: "The power system that certain objects use to function." },
  { name: "Conversion", desc: "Converting the crew, cyborgs, and very walls to your cause." },
];
function recollectionText(section: string) {
  if (clockState.ratvarAwakens) return `<font color=#BE8700 size=3><b>${"HONOR RATVAR ".repeat(100)}</b></font>`;
  const head = `<font color=#BE8700 size=3><b><center>${e(text2ratvar("Purge all untruths and honor Engine."))}</center></b></font><br><b><i>NOTICE:</b> This information is out of date. Read the Ark & You primer in your backpack or read the wiki page for current info.</i><br><hr><br>These pages serve as the archives of Ratvar, the Clockwork Justiciar. This section of your slab has information on being as a Servant, advice for what to do next, and pointers for serving the master well. You should recommended that you check this area for help if you get stuck or need guidance on what to do next.<br><br><i>Disclaimer: Many objects, terms, and phrases, such as Servant, Cache, and Slab, are capitalized like proper nouns. This is a quirk of the Ratvarian language; do not let it confuse you! You are free to use the names in pronoun form when speaking in normal languages.</i><br>`;
  const sections: Record<string, string> = {
    Default: "You can browse the above sections as you please. They're designed to be read in order, but feel free to pick and choose between them.",
    "Getting Started": "<font color=#BE8700 size=3>Getting Started</font><br><br>Welcome, Servant! This section houses the utmost basics of being a Servant of Ratvar, and is much more informal than the other sections. Being a Servant of Ratvar is a very complex role, with many systems, objects, and resources to use effectively and creatively.<br><br>If this is your first time being a Servant, relax. It's very much possible that you'll fail, but it's impossible to learn without making mistakes. For the time being, use the Hierophant Network button in the top left-hand corner of your screen to try and get in touch with your fellow Servants; ignore the others for now. This button will let you send messages across space and time to all other Servants. This makes it great for coordinating, and you should use it often! <i>Note:</i> Using this will cause you to whisper your message aloud, so doing so in a public place is very suspicious and you should try to restrict it to private use.<br><br>For now, welcome! If you're looking to learn, you should start with the <b>Basics</b> section, then move onto <b>Scripture</b>. At the very least, you should read the <b><i>Conversion</i></b> section, as it outlines the most important aspects of being a Servant. Good luck!<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>",
    Basics: "<font color=#BE8700 size=3>Servant Basics</font><br><br>The first thing any Servant should know is their slab, inside and out. The clockwork slab is by far your most important tool. It allows you to speak with your fellow Servants, use your abilities, and should be kept safe and hidden on your person at all times. If you have not done so already, it's a good idea to check for any fellow Servants using the Hierophant Network button in the top-left corner of your screen; due to the cult's nature, teamwork is an instrumental component of your success.<br><br>As a Servant of Ratvar, the tools you are given focus around building and maintaining bases and outposts. A great deal of your power comes from stationary structures, and without constructing a base somewhere, it's essentially impossible to succeed.<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>",
    Terminology: "<font color=#BE8700 size=3>Common Servant Terminology</font><br><i>This isn't intended to be read all at once; you are advised to treat it moreso as a glossary.</i><br><br><font color=#BE8700><b>Servant:</b></font> A person or robot who serves Ratvar. You are one of these.<br><font color=#BE8700><b>CV:</b></font> Construction Value. All clockwork structures, floors, and walls increase this number.<br><font color=#BE8700><b>Vitality:</b></font> Used for healing effects, produced by Ratvarian spear attacks and Vitality Matrices.<br><font color=#BE8700><b>Ark:</b></font> The cult's win condition, a huge structure that needs to be defended.<br><br><font color=#BE8700><b>Slab:</b></font> A clockwork slab, a Servant's most important tool. You're holding one! Keep it safe and hidden.<br><font color=#BE8700><b>Visor:</b></font> A judicial visor, which is a pair of glasses that can smite an area for a brief stun and delayed explosion.<br><font color=#BE8700><b>Wraith Specs:</b></font> Wraith spectacles, which provide true sight (X-ray, night vision) but damage the wearer's eyes.<br><font color=#BE8700><b>Spear:</b></font> A Ratvarian spear, which is a very powerful melee weapon that produces Vitality.<br><font color=#BE8700><b>Fabricator:</b></font> A replica fabricator, which converts objects into clockwork versions.<br><font color=#BE8700><b>Marauder:</b></font> A clockwork marauder, which is a powerful bodyguard that hides in its owner.<br><font color=#BE8700><b>Warden:</b></font> An ocular warden, which is a ranged turret that damages non-Servants that see it.<br><font color=#BE8700><b>Motor*:</b></font> A mania motor, which serves as area-denial through negative effects and eventual conversion.<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>",
    Scripture: "<font color=#BE8700 size=3>The Ancient Scripture</font><br><br>If you have experience with the Nar-Sian cult (or the \"blood cult\") then you will know of runes. They are the manifestations of the Geometer's power, and where most of the cult's supernatural ability comes from. The Servant equivalent of runes is called <b>scripture</b>, and unlike runes, scripture is loaded into your clockwork slab.<br><br>Each piece of scripture has widely-varying effects. Your most important scripture, <b>Sigil of Submission</b>, is used to convert humans and silicons, and is your first priority. Scripture is separated into three tiers: <b>Drivers</b>, <b>Scripts</b>, and <b>Applications</b>. Drivers are always unlocked; Scripts unlock when the Ark is halfway prepared; Applications unlock with your first convert. Either can also be unlocked by gathering enough power.<br><br>Using scripture costs power. When you recite scripture, its cost is drawn from the power shared by all Servants, and refunded if the recital fails.<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>",
    Power: `<font color=#BE8700 size=3>Power! Unlimited Power!</font><br><br>Almost all clockwork structures require power to function in some way. There is nothing special about this power; it's mere electricity, and can be harnessed in several ways.<br><br>It is recommended that a <b>Sigil of Transmission</b> is created. This sigil serves as both battery and power generator for nearby clockwork structures. Generating power is less easy. The most reliable and efficient way is using brass sheets; attacking a sigil of transmission with brass sheets will convert them to power, at a rate of <b>${displayPower(250)}</b> per sheet. Integration cogs placed in APCs also siphon power steadily.<br><br>Without power, many structures will not function, making a base vulnerable to attack. For this reason, it is critical that you keep an eye on your power reserves and ensure that they remain comfortably high.<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>`,
    Conversion: "<font color=#BE8700 size=3>Growing the Ranks</font><br><br>Because the Servants of Ratvar are a cult, the main method to gain more power is to \"enlighten\" normal crew into new Servants. It should also be noted that <i>silicon crew, such as cyborgs and the AI, can be converted just like normal crew</i> and will gain special abilities.<br><br><font color=#BE8700><b>Converting:</b></font> The <b>sigil of submission</b> converts any non-Servant that stands on it for eight seconds, as long as a Servant is nearby or a sigil of transgression shares its tile. Make sure sigils of submission are placed only in bases or otherwise hidden spots.<br><br><font color=#BE8700><b>Converting Humans:</b></font> If able, removing a headset is essential, as is restraining them through handcuffs or Hateful Manacles. Some crew, like security, are implanted with mindshield implants; these will prevent conversion and must be surgically removed. <i>Note:</i> The captain is <i>never</i> an eligible convert and should instead be killed or imprisoned.<br><br><font color=#BE8700><b>Converting Silicons:</b></font> Stack a sigil of transgression and a sigil of submission, and a crossing cyborg will be stunned and helpless to escape before they are converted. A converted AI brings its cyborgs with it, but can no longer speak in anything but Ratvarian.<br><br><font color=#BE8700 size=3>-=-=-=-=-=-</font>",
  };
  return `${head}<br><br>${sections[section] ?? `<font color=#BE8700 size=3>404: ${e(section)} Not Found!</font><br><br>One of the cogscarabs must've misplaced this section, because the game wasn't able to find any info regarding it. Report this to the coders!`}<br><br>`;
}

// ---- the base clockwork item and effect ----
export class ClockworkItem extends Item {
  override type = "/obj/item/clockwork";
  clockworkDesc = "";
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    if ((isServant(user) || user instanceof Observer) && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
}

// ---- sigils (clock_sigils.dm) ----
export class Sigil extends Structure {
  override type = "/obj/effect/clockwork/sigil";
  override density = false;
  clockworkDesc = "A sigil of some purpose.";
  affectsServants = false;
  statAffected: Stat = Stat.Conscious;
  sigilName = "Sigil";
  resistString = "glows blinding white";
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const desc = this.desc;
    if ((isServant(user) || user instanceof Observer) && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.force) {
      if (isServant(user) && user.intent !== "harm") return false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} scatters ${e(this.name)} with ${e(item.name)}!</span>`, `<span class='danger'>You scatter ${e(this.name)} with ${e(item.name)}!</span>`, undefined, user);
      this.qdel();
      return true;
    }
    return false;
  }
  override attackHand(user: Mob) {
    if (user instanceof Carbon && user.stat === Stat.Conscious) {
      if (isServant(user) && user.intent !== "harm") return false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} stamps out ${e(this.name)}!</span>`, `<span class='danger'>You stomp on ${e(this.name)}, scattering it into thousands of particles.</span>`, undefined, user);
      this.qdel();
      return true;
    }
    return false;
  }
  override exAct(_severity: number) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} scatters into thousands of particles.</span>`);
    this.qdel();
  }
  override takeDamage() {
    return 0;
  }
  override crossed(a: Movable, oldLoc: Atom | null) {
    super.crossed(a, oldLoc);
    if (!(a instanceof Living) || a.stat > this.statAffected) return;
    if (isServant(a) && !this.affectsServants) return;
    if (!a.ckey && !hasStatus(a, "sigil_mark")) return;
    if (a.isType("/mob/living/simple_animal/drone")) return;
    const anti = antiMagicSource(a);
    if (anti) {
      if (anti instanceof Item) a.visibleMessage(`<span class='warning'>${e(a.name)}'s ${e(anti.name)} ${this.resistString}, protecting them from ${e(this.name)}'s effects!</span>`, `<span class='userdanger'>Your ${e(anti.name)} ${this.resistString}, protecting you!</span>`, undefined, a);
      return;
    }
    void this.sigilEffects(a);
  }
  sigilEffects(_l: Living): void | Promise<void> {}
}

/** Sigil of Transgression: stuns the first heretic over it and flashes the rest */
export class SigilTransgression extends Sigil {
  override type = "/obj/effect/clockwork/sigil/transgression";
  override clockworkDesc = "A sigil that will stun the next non-Servant to cross it.";
  override sigilName = "Sigil of Transgression";
  override sigilEffects(l: Living) {
    const flashed = !l.isBlind();
    l.flash(1, 25);
    const t = this.getTurf();
    if (t) for (const m of world.mobsInView(t, 5)) if (m instanceof Living && !isServant(m) && m !== l) m.flash(1, 25);
    if (isCultist(l)) {
      l.toChat("<span class='heavy_brass'>\"Watch your step, wretch.\"</span>");
      l.adjustBruteLoss(10);
      l.paralyze(80);
    }
    l.visibleMessage(`<span class='warning'>${e(this.name)} appears around ${e(l.name)} in a burst of light!</span>`, `<span class='userdanger'>${flashed ? "An unseen force" : "The glowing sigil around you"} holds you in place!</span>`, undefined, l);
    l.stun(40);
    applyStatus(l, "belligerent");
    if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/transgression", t);
    this.qdel();
  }
}

/** Sigil of Submission: eight seconds on it and you're one of us */
export class SigilSubmission extends Sigil {
  override type = "/obj/effect/clockwork/sigil/submission";
  override clockworkDesc = "A sigil that will enslave any non-Servant that remains on it for 8 seconds. Cannot penetrate mindshield implants.";
  override statAffected = Stat.Unconscious;
  override resistString = "glows faintly yellow";
  override sigilName = "Sigil of Submission";
  convertTime = 80;
  override async sigilEffects(l: Living) {
    const t = this.getTurf();
    if (!t) return;
    const hasSigil = t.contents.some((c) => c instanceof SigilTransgression);
    const hasServant = world.mobsInView(t, 3).some((m) => m instanceof Living && isServant(m) && m.stat === Stat.Conscious && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= 3);
    if (!hasSigil && !hasServant) return this.visibleMessage(`<span class='danger'>${e(this.name)} strains into a gentle violet color, but quietly fades...</span>`);
    l.visibleMessage(`<span class='warning'>${e(this.name)} begins to glow a piercing magenta!</span>`, "<span class='sevtug'>You feel something start to invade your mind...</span>", undefined, l);
    const oldColor = this.color;
    this.color = "#AF0AAF";
    const glow = world.spawn("/obj/effect/temp_visual/ratvar/sigil/submission", t);
    const stayed = await new Promise<boolean>((resolve) => {
      const end = Date.now() + this.convertTime * 100;
      const poll = () => {
        if (this.destroyed || l.destroyed || l.getTurf() !== t) return resolve(false);
        if (Date.now() >= end) return resolve(true);
        this.addTimer(poll, 1);
      };
      this.addTimer(poll, 1);
    });
    if (!glow.destroyed) glow.qdel();
    this.color = oldColor;
    if (!stayed) return this.visibleMessage(`<span class='warning'>${e(this.name)} slowly stops glowing!</span>`);
    if (isEligibleServant(l)) {
      l.toChat("<span class='heavy_brass'>\"You belong to me now.\"</span>");
      if (!clockState.applicationUnlocked) {
        clockState.applicationUnlocked = true;
        hierophantMessage("<span class='large_brass bold'>With the conversion of a new servant the Ark's power grows. Application scriptures are now available.</span>");
      }
    }
    if (addServant(l)) {
      log(LogCategory.Attack, `${l.ckey}/${l.name}'s conversion was done with a ${this.sigilName}`);
      if (l instanceof Human && l.handcuffed) {
        const cuffs = l.handcuffed;
        l.unequip(cuffs, true);
        cuffs.forceMove(t);
      }
    }
    l.paralyze(50);
    if (l instanceof Carbon) l.silent += 5;
    const message = `${this.sigilName} in ${e(t.area.name)} <span class='sevtug'>${isServant(l) ? "successfully converted" : "failed to convert"}</span>`;
    for (const m of world.mobs) {
      if (m instanceof Observer) m.toChat(`<a href='?follow=${l.id}'>(F)</a> <span class='heavy_brass'>${message} ${e(l.realName)}!</span>`);
      else if (isServant(m)) m.toChat(`<span class='heavy_brass'>${message} ${m === l ? "you" : e(l.realName)}!</span>`);
    }
    this.visibleMessage(`<span class='warning'>${e(this.name)} slowly stops glowing!</span>`);
  }
}

/** Sigil of Transmission: the cult's power, reachable from here */
export class SigilTransmission extends Sigil {
  override type = "/obj/effect/clockwork/sigil/transmission";
  override clockworkDesc = "A sigil that serves as power generation and a battery for clockwork structures, linked to all other sigils of its type.";
  override resistString = "glows faintly";
  override sigilName = "Sigil of Transmission";
  override affectsServants = true;
  override initialize() {
    super.initialize();
    this.updateGlow();
  }
  updateGlow() {
    const charge = clockState.power;
    this.alpha = clockState.ratvarAwakens ? 255 : Math.min(Math.ceil((50 + charge * 0.02) / 35) * 35, 255);
    this.lightRange = charge ? this.alpha * 0.02 : 0;
    this.lightPower = Math.max(this.alpha * 0.01, 0.1);
  }
  override exAct(severity: number) {
    if (severity === 3) {
      adjustClockworkPower(500);
      this.visibleMessage(`<span class='warning'>${e(this.name)} flares a brilliant orange!</span>`);
      return;
    }
    super.exAct(severity);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      const t = this.getTurf();
      let n = 0;
      if (t) for (const turf of world.turfsInRange(t, SIGIL_ACCESS_RANGE)) n += turf.contents.filter((c) => c.isType("/obj/structure/destructible/clockwork/powered")).length;
      out.push(`<span class='${clockState.power ? "brass" : "alloy"}'>It is storing <b>${displayPower(clockState.power)}</b> of shared power, and <b>${n}</b> clockwork structure${n === 1 ? " is" : "s are"} in range.</span>`);
      if (user instanceof Cyborg) out.push(`<span class='brass'>You can recharge from the ${this.sigilName} by crossing it.</span>`);
    }
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    // Brass sheets feed the network
    if (item.isType("/obj/item/stack/tile/brass") && isServant(user)) {
      const n = (item as Item & { amount?: number }).amount ?? 1;
      adjustClockworkPower(n * 250);
      user.toChat(`<span class='brass'>You feed ${n} brass sheet${n === 1 ? "" : "s"} into ${e(this.name)}, charging the network.</span>`);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  override async sigilEffects(l: Living) {
    if (isServant(l)) {
      if (l instanceof Cyborg) await this.chargeCyborg(l);
    } else if (clockState.power) l.toChat("<span class='brass'>You feel a slight, static shock.</span>");
  }
  cyborgChecks(c: Cyborg, silent = false) {
    const cell = (c as Cyborg & { cell?: { charge: number; maxcharge: number } | null }).cell;
    const say = (m: string) => !silent && c.toChat(`<span class='warning'>${m}</span>`);
    if (!cell) return say("You have no cell!"), false;
    if (!clockState.power) return say("There is no power available across sigils!"), false;
    if (cell.charge > cell.maxcharge - MIN_CLOCKCULT_POWER) return say("You are already at maximum charge!"), false;
    return true;
  }
  async chargeCyborg(c: Cyborg) {
    if (!this.cyborgChecks(c)) return;
    c.toChat(`<span class='brass'>You start to charge from the ${this.sigilName}...</span>`);
    if (!(await c.doAfter(50, this, { needHands: false })) || !this.cyborgChecks(c, true)) return;
    const cell = (c as Cyborg & { cell?: { charge: number; maxcharge: number } | null }).cell!;
    const giving = Math.min(Math.floor((cell.maxcharge - cell.charge) / MIN_CLOCKCULT_POWER) * MIN_CLOCKCULT_POWER, clockState.power);
    if (adjustClockworkPower(-giving)) {
      c.visibleMessage(`<span class='warning'>${e(c.name)} glows a brilliant orange!</span>`);
      cell.charge = Math.min(cell.maxcharge, cell.charge + giving);
    }
  }
}
world.events.on("clockPowerChanged", () => {
  for (const o of clockObjects) if (o instanceof SigilTransmission) o.updateGlow();
});

/** Vitality Matrix: drains heretics to heal (and revive) servants */
export class SigilVitality extends Sigil {
  override type = "/obj/effect/clockwork/sigil/vitality";
  override clockworkDesc = "A sigil that will drain non-Servants that remain on it. Servants that remain on it will be healed if it has any vitality drained.";
  override affectsServants = true;
  override statAffected = Stat.Dead;
  override resistString = "glows shimmering yellow";
  override sigilName = "Vitality Matrix";
  reviveCost = 150;
  active = false;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push(`<span class='${clockState.vitality ? "inathneq_small" : "alloy"}'>It has access to <b>${clockState.ratvarAwakens ? "INFINITE" : Math.round(clockState.vitality)}</b> units of vitality.</span>`);
      out.push(clockState.ratvarAwakens ? "<span class='inathneq_small'>It can revive Servants at no cost!</span>" : `<span class='inathneq_small'>It can revive Servants at a cost of <b>${this.reviveCost}</b> vitality.</span>`);
    }
    return out;
  }
  override async sigilEffects(l: Living) {
    if (this.active) return;
    this.alpha = 255;
    await new Promise<void>((r) => this.addTimer(r, 10));
    const t = this.getTurf();
    let consumed = false;
    let cycle = 3;
    const stillOn = () => !l.destroyed && !this.destroyed && l.getTurf() === t && !l.buckledTo;
    while (stillOn() && (!isServant(l) || clockState.ratvarAwakens || clockState.vitality > 0)) {
      this.active = true;
      if (++cycle >= 4) {
        if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/vitality", t);
        cycle = 0;
      }
      if (!isServant(l)) {
        let drained = 0;
        if (l.stat === Stat.Dead && !consumed) {
          consumed = true;
          drained = l.maxHealth;
          l.playSound("sound/magic/wandodeath.ogg", 50, true);
          l.visibleMessage(`<span class='warning'>${e(l.name)} collapses in on themselves as ${e(this.name)} flares bright blue!</span>`);
          l.toChat(`<span class='inathneq_large'>"${e(text2ratvar("Your life will not be wasted."))}"</span>`);
          if (l instanceof Human) for (const it of [...l.held, ...Object.values(l.slots)]) if (it) { l.unequip(it, true); it.forceMove(t); }
          l.dust();
        } else drained = l.adjustToxLoss(!clockState.ratvarAwakens && l.stat === Stat.Conscious ? 1 : 1.5);
        if (!drained) break;
        clockState.vitality += drained;
      } else {
        if (l.stat === Stat.Dead) {
          const cost = clockState.ratvarAwakens ? 0 : this.reviveCost;
          const ghost = findGhost(l);
          if (clockState.vitality >= cost && (ghost || l.client)) {
            if (hasStatus(l, "ichorial_stain")) {
              this.visibleMessage(`<span class='boldwarning'>${e(this.name)} strains, but nothing happens...</span>`);
              const puller = l.pulledBy;
              if (puller instanceof Mob) puller.toChat(`<span class='userdanger'>${e(l.name)} was already revived recently by a vitality matrix! Wait a bit longer!</span>`);
            } else {
              l.revive(true);
              if (ghost?.mob instanceof Observer) ghost.mob.reenterCorpse();
              if (t) world.spawn("/obj/effect/temp_visual/ratvar/sigil/vitality", t);
              l.playSound("sound/magic/staff_healing.ogg", 50, true);
              l.toChat(`<span class='inathneq'>"${e(text2ratvar("You will be okay, child."))}"</span>`);
              applyStatus(l, "ichorial_stain");
              clockState.vitality -= cost;
            }
          }
          break;
        }
        let forCycle = 3;
        if (!clockState.ratvarAwakens) forCycle = Math.min(clockState.vitality, l.stat === Stat.Conscious ? 2 : 3);
        const used = healOrdered(l, forCycle);
        if (!used) break;
        if (!clockState.ratvarAwakens) clockState.vitality -= used;
      }
      await new Promise<void>((r) => this.addTimer(r, 2));
    }
    this.active = false;
    this.alpha = 75;
  }
}
/** heal_ordered_damage(): clone, toxin, burn, brute, oxygen */
function healOrdered(l: Living, amount: number) {
  let left = amount;
  const order: [() => number, (n: number) => void][] = [
    [() => l.cloneLoss, (n) => l.adjustCloneLoss(-n, false)],
    [() => l.toxLoss, (n) => l.adjustToxLoss(-n, false)],
    [() => l.getFireLoss(), (n) => l.adjustFireLoss(-n, false)],
    [() => l.getBruteLoss(), (n) => l.adjustBruteLoss(-n, false)],
    [() => l.oxyLoss, (n) => l.adjustOxyLoss(-n, false)],
  ];
  for (const [get, heal] of order) {
    if (left <= 0) break;
    const n = Math.min(get(), left);
    if (n > 0) {
      heal(n);
      left -= n;
    }
  }
  l.updateHealth();
  return amount - left;
}

// ---- the integration cog: a cult power siphon in an APC ----
export class IntegrationCog extends ClockworkItem {
  override type = "/obj/item/clockwork/integration_cog";
  apc: Apc | null = null;
}
const cogs = new WeakMap<Apc, IntegrationCog>();
world.events.on("itemUsedOn", async (item: Item, user: Mob, target: Atom, combo: { handled: boolean }) => {
  if (!(target instanceof Apc)) return;
  if (item instanceof IntegrationCog && isServant(user)) {
    combo.handled = true;
    if (cogs.has(target)) return user.toChat("<span class='warning'>This APC already has a cog.</span>");
    if (!target.opened) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} slices ${e(target.name)}'s cover lock, and it swings wide open!</span>`, `<span class='alloy'>You slice ${e(target.name)}'s cover lock apart with ${e(item.name)}, and the cover swings open.</span>`, undefined, user);
      target.opened = 1;
      target.coverlocked = false;
      target.updateIcon();
      return;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} presses ${e(item.name)} into ${e(target.name)}!</span>`, `<span class='alloy'>You hold ${e(item.name)} in place within ${e(target.name)}, and it slowly begins to warm up...</span>`, undefined, user);
    target.playSound("sound/machines/click.ogg", 50, true);
    if (!(await user.doAfter(70, target)) || cogs.has(target)) return;
    user.visibleMessage(`<span class='warning'>${e(user.name)} installs ${e(item.name)} in ${e(target.name)}!</span>`, "<span class='alloy'>Replicant alloy rapidly covers the APC's innards, replacing the machinery.</span><br><span class='brass'>This APC will now passively provide power for the cult!</span>", undefined, user);
    user.playSound("sound/machines/clockcult/integration_cog_install.ogg", 50, true);
    user.unequip(item, true);
    item.forceMove(target);
    item.apc = target;
    cogs.set(target, item);
    target.playSound("sound/machines/clockcult/steam_whoosh.ogg", 50, false);
    target.opened = 0;
    target.locked = false;
    target.updateIcon();
    return;
  }
  // A crowbar tears it back out of an open APC
  if (item.toolBehaviour === "crowbar" && target.opened && cogs.has(target)) {
    combo.handled = true;
    const cog = cogs.get(target)!;
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts prying ${e(cog.name)} from ${e(target.name)}...</span>`, `<span class='notice'>You painstakingly start tearing ${e(cog.name)} out of ${e(target.name)}'s guts...</span>`, undefined, user);
    item.playSound("sound/items/crowbar.ogg", 50, true);
    if (!(await user.doAfter(100, target)) || cogs.get(target) !== cog) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} destroys ${e(cog.name)} in ${e(target.name)}!</span>`, `<span class='notice'>${e(cog.name)} comes free with a clank and snaps in two as the machinery returns to normal!</span>`, undefined, user);
    target.playSound("sound/items/deconstruct.ogg", 50, true);
    cogs.delete(target);
    cog.qdel();
  }
});
world.events.on("clockProcess", () => {
  // The original ran on fast process (5 W a second, 10 while the cell is above a quarter)
  for (const o of clockObjects) {
    if (!(o instanceof IntegrationCog) || !o.apc || o.apc.destroyed || o.loc !== o.apc) continue;
    const apc = o.apc;
    if (apc.hasCell && apc.cellCharge / apc.cellMax > 0.25) {
      apc.cellCharge = Math.max(0, apc.cellCharge - 2.5);
      adjustClockworkPower(5);
    } else adjustClockworkPower(2.5);
  }
});
export function apcHasCog(apc: Apc) {
  return cogs.has(apc);
}

// ---- wraith spectacles: true sight, at the cost of your eyes ----
export class WraithSpectacles extends Clothing {
  override type = "/obj/item/clothing/glasses/wraith_spectacles";
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override attackSelf(user: Mob) {
    this.up = !this.up;
    user.toChat(`<span class='notice'>You push ${e(this.name)} ${this.up ? "up out of" : "down into"} your face.</span>`);
    if (user instanceof Human && user.slots.glasses === this) {
      world.events.emit("equipChanged", user);
      if (!this.up) this.putOn(user);
    }
  }
  /** blind_cultist(): Nar'Sie's dogs lose their eyes */
  blindCultist(v: Human) {
    if (!isCultist(v)) return false;
    v.toChat("<span class='heavy_brass'>\"It looks like Nar'Sie's dogs really don't value their eyes.\"</span>");
    v.toChat("<span class='userdanger'>Your eyes explode with horrific pain!</span>");
    v.emote("scream");
    const eyes = getOrgan(v, "eye_sight");
    eyes?.setDamage(eyes.maxHealth);
    v.eyeBlurry += 30;
    v.eyeBlind += 30;
    return true;
  }
  putOn(user: Human) {
    if (user.hasTrait(Trait.Blind)) return user.toChat("<span class='heavy_brass'>\"You're blind, idiot. Stop embarrassing yourself.\"</span>");
    if (this.blindCultist(user)) return;
    if (isServant(user)) {
      user.toChat(`<span class='heavy_brass'>As you put on the spectacles, all is revealed to you.${clockState.ratvarAwakens || clockState.ratvarApproaches ? "" : " Your eyes begin to itch - you cannot do this for long."}</span>`);
      const ws = hasStatus(user, "wraith_spectacles");
      if (ws) wraithEyeDamage(ws);
      else applyStatus(user, "wraith_spectacles");
    } else user.toChat("<span class='heavy_brass'>You put on the spectacles, but you can't see through the glass.</span>");
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "glasses" && !this.up && user instanceof Human) this.putOn(user);
  }
  /** True sight for servants, and nothing at all for anyone else */
  seesTrue(user: Mob) {
    return !this.up && isServant(user);
  }
}
world.events.on("equipChanged", (h: Human) => {
  const g = h.slots.glasses;
  if (!(g instanceof WraithSpectacles) || g.up) return;
  if (g.seesTrue(h)) h.sight = 4 | 8 | 16;
  else h.eyeBlind = Math.max(h.eyeBlind, 2);
});
function wraithEyeDamage(s: StatusEffect) {
  const h = s.owner;
  if (!(h instanceof Human) || h.hasTrait(Trait.Blind)) return;
  const eyes = getOrgan(h, "eye_sight");
  eyes?.applyDamage(0.5);
  const done = ((s.data.done as number) ?? 0) + 0.5;
  s.data.done = done;
  if (done >= 20) h.eyeBlurry += 2;
  if (done >= 30) {
    if (!s.data.nearsighted) h.toChat("<span class='nzcrentr'>Your vision doubles, then trembles. Darkness begins to close in. You can't keep this up!</span>");
    s.data.nearsighted = true;
  }
  if (done >= 45) {
    if (!h.hasTrait(Trait.Blind)) h.toChat("<span class='nzcrentr_large'>A piercing white light floods your vision. Suddenly, all goes dark!</span>");
    if (eyes) eyes.setDamage(eyes.maxHealth);
  }
  if (prob(Math.min(20, 5 + done))) h.toChat("<span class='nzcrentr_small'><i>Your eyes continue to burn.</i></span>");
}
defineStatus({
  id: "wraith_spectacles",
  duration: -1,
  tickInterval: 20,
  alert: "wraith_spectacles",
  apply(s) {
    if (!(s.owner instanceof Human)) return false;
    s.data.done = 0;
    wraithEyeDamage(s);
  },
  tick(s) {
    const h = s.owner;
    if (!(h instanceof Human)) return void removeStatus(h, "wraith_spectacles");
    const g = h.slots.glasses;
    const eyes = getOrgan(h, "eye_sight");
    if (g instanceof WraithSpectacles && !g.up && !clockState.ratvarAwakens && !clockState.ratvarApproaches) return wraithEyeDamage(s);
    const done = (s.data.done as number) ?? 0;
    if (s.data.nearsighted) h.eyeBlurry = Math.max(h.eyeBlurry, 2);
    if (clockState.ratvarAwakens) {
      s.data.nearsighted = false;
      eyes?.applyDamage(-done);
      s.data.done = 0;
    } else if (prob(50) && done) {
      eyes?.applyDamage(-1);
      s.data.done = Math.max(0, done - 1);
    }
    if ((s.data.done as number) < 30) s.data.nearsighted = false;
    if (!s.data.done) removeStatus(h, "wraith_spectacles");
  },
});

// ---- replicant manacles: like zipties, and they break when removed ----
export class ClockworkManacles extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/clockwork";
}
// DROPDEL: however they come off, they come apart
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (item instanceof ClockworkManacles) {
    user.visibleMessage(`<span class='danger'>${e(user.name)}'s ${e(item.name)} come apart at the seams!</span>`, `<span class='userdanger'>Your ${e(item.name)} break apart as they're removed!</span>`, undefined, user);
    item.addTimer(() => item.destroyed || item.qdel(), 0);
  } else if (item instanceof ClockworkSlab) item.unequippedBy(user);
});

// ---- Kindle's bolt ----
export class KindleBolt extends Projectile {
  override type = "/obj/item/projectile/kindle";
  override nodamage = true;
  override range = 3;
  override onRange() {
    this.visibleMessage(`<span class='warning'>${e(this.name)} flickers out!</span>`);
    super.onRange();
  }
  override onHit(target: Atom) {
    if (!(target instanceof Living)) return;
    if (isServant(target) || target.stat !== Stat.Conscious || hasStatus(target, "kindle")) return;
    const anti = antiMagicSource(target);
    target.playSound("sound/magic/fireball.ogg", 50, true);
    if (anti) {
      if (anti instanceof Item) target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes flare with dim light!</span>`, `<span class='userdanger'>Your ${e(anti.name)} glows white-hot against you as it absorbs ${e(this.name)}'s power!</span>`, undefined, target);
      else target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes flare with dim light!</span>`);
      target.playSound("sound/weapons/sear.ogg", 50, true);
      return;
    }
    target.visibleMessage(`<span class='warning'>${e(target.name)}'s eyes blaze with brilliant light!</span>`, "<span class='userdanger'>Your vision suddenly screams with white-hot light!</span>", undefined, target);
    target.paralyze(15);
    applyStatus(target, "kindle");
    target.flash(1, 25);
    if (isCultist(target)) target.adjustFireLoss(15);
  }
}

// ---- status effects ----
defineStatus({
  id: "belligerent",
  duration: 70,
  tickInterval: 1,
  statusType: "replace",
  alert: "belligerent",
  apply: (s) => belligerentToggle(s, true),
  tick(s) {
    if (!belligerentToggle(s)) removeStatus(s.owner, "belligerent");
  },
  remove(s) {
    if (s.owner.moveIntent === "walk") s.owner.moveIntent = "run";
  },
});
function belligerentToggle(s: StatusEffect, force = false) {
  const o = s.owner;
  if (!(o instanceof Carbon) || isServant(o) || antiMagicSource(o)) return false;
  if (force || o.moveIntent !== "walk") {
    if (clockState.ratvarAwakens) o.paralyze(20);
    const dmg = isCultist(o) ? 10 : 2;
    o.applyDamage(dmg * 0.5, "burn", "l_leg");
    o.applyDamage(dmg * 0.5, "burn", "r_leg");
  }
  if (o.moveIntent !== "walk") {
    o.toChat(isCultist(o) ? "<span class='warning'>Your legs burn with pain!</span>" : "<span class='warning'>Your legs shiver with pain!</span>");
    o.moveIntent = "walk";
    o.updateHud();
  }
  return true;
}
defineStatus({
  id: "vanguard",
  duration: 200,
  tickInterval: 5,
  statusType: "replace",
  alert: "vanguard",
  apply(s) {
    const o = s.owner;
    log(LogCategory.Attack, `${o.ckey}/${o.name} gained Vanguard stun immunity`);
    o.addStunAbsorption("vanguard", Infinity, 1, "'s yellow aura momentarily intensifies!", "Your ward absorbs the stun!", " radiating with a soft yellow light!");
    o.visibleMessage(`<span class='warning'>${e(o.name)} begins to faintly glow!</span>`, "<span class='brass'>You will absorb all stuns for the next twenty seconds.</span>", undefined, o);
    o.stunnedUntil = o.knockdownUntil = o.paralyzedUntil = 0;
    o.updateMobility();
  },
  remove(s) {
    const o = s.owner;
    const v = o.stunAbsorption.get("vanguard");
    let blocked = 0;
    if (v) {
      blocked = Math.floor(Math.min(v.absorbed * 0.25, 400));
      v.endTime = 0;
    }
    if (o.stat === Stat.Dead) return;
    let msg = "<span class='warning'>You feel your Vanguard quietly fade...</span>";
    const others = [...o.stunAbsorption.values()].some((a) => a !== v && a.endTime > Date.now() && a.priority > (v?.priority ?? 0));
    if (!clockState.ratvarAwakens && blocked && !others) {
      o.paralyze(blocked);
      msg = "<span class='boldwarning'>The weight of the Vanguard's protection crashes down upon you!</span>";
      if (blocked >= 300) {
        msg += "<br><span class='userdanger'>You faint from the exertion!</span>";
        o.unconscious(blocked * 2);
      }
    } else blocked = 0;
    o.visibleMessage(`<span class='warning'>${e(o.name)}'s glowing aura fades!</span>`, msg, undefined, o);
    log(LogCategory.Attack, `${o.ckey}/${o.name} lost Vanguard stun immunity${blocked ? ` and was stunned for ${blocked}` : ""}`);
  },
});
defineStatus({
  id: "kindle",
  duration: 100,
  tickInterval: 5,
  alert: "kindle",
  apply(s) {
    s.data.oldHealth = s.owner.health;
  },
  tick(s) {
    const o = s.owner;
    o.paralyze(15);
    if (o instanceof Carbon) {
      o.silent = Math.max(2, o.silent);
      o.stuttering = Math.max(5, o.stuttering);
    }
    const diff = (s.data.oldHealth as number) - o.health;
    if (!diff) return;
    o.visibleMessage(`<span class='warning'>The light in ${e(o.name)}'s eyes dims as they're harmed!</span>`, "<span class='boldannounce'>The dazzling lights dim as you're harmed!</span>", undefined, o);
    s.expires -= diff * 2 * 100;
    s.data.oldHealth = o.health;
  },
  remove(s) {
    s.owner.visibleMessage(`<span class='warning'>The light in ${e(s.owner.name)}'s eyes fades!</span>`, "<span class='boldannounce'>You snap out of your daze!</span>", undefined, s.owner);
  },
});
defineStatus({
  id: "ichorial_stain",
  duration: 600,
  alert: "ichorial_stain",
  examineText: "<span class='warning'>SUBJECTPRONOUN is drenched in thick, blue ichor!</span>",
  apply(s) {
    s.owner.visibleMessage(`<span class='danger'>${e(s.owner.name)} gets back up, their body dripping blue ichor!</span>`, "<span class='userdanger'>Thick blue ichor covers your body; you can't be revived like this again until it dries!</span>", undefined, s.owner);
  },
  remove(s) {
    s.owner.visibleMessage(`<span class='danger'>The blue ichor on ${e(s.owner.name)}'s body dries out!</span>`, "<span class='boldnotice'>The ichor on your body is dry - you can now be revived by vitality matrices again!</span>", undefined, s.owner);
  },
});

// ---- the Driver scripture (scripture_drivers.dm) ----
addScripture({
  id: "integration_cog", name: "Integration Cog", descname: "Power Generation",
  desc: "Fabricates an integration cog, which can be used on an open APC to replace its innards and passively siphon its power.",
  usageTip: "Tampering isn't visible unless the APC is opened. You can use the cog on a locked APC to unlock it.",
  invocations: ["Take that which sustains them!"], channelTime: 10, powerCost: 10, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: HIEROPHANT_ANSIBLE, sortPriority: 1, important: true, quickbind: true,
  quickbindDesc: "Creates an integration cog, which can be used to siphon power from an open APC.",
  ...createObject({ path: "/obj/item/clockwork/integration_cog", spaceAllowed: true, creator: "<span class='brass'>You form an integration cog, which can be inserted into an open APC to passively siphon power.</span>" }),
});
addScripture({
  id: "sigil_of_transgression", name: "Sigil of Transgression", descname: "Trap, Stunning",
  desc: "Wards a tile with a sigil, which will briefly stun the next non-Servant to cross it and apply Belligerent to them.",
  usageTip: "The sigil does not silence its victim, and is generally used to soften potential converts or would-be invaders.",
  invocations: ["Divinity, smite...", "...those who trespass here!"], channelTime: 50, powerCost: 50, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: HIEROPHANT_ANSIBLE, sortPriority: 2, quickbind: true,
  quickbindDesc: "Creates a Sigil of Transgression, which will briefly stun and slow the next non-Servant to cross it.",
  ...createObject({ path: "/obj/effect/clockwork/sigil/transgression", onePerTile: true, creator: "<span class='brass'>A sigil silently appears below you. The next non-Servant to cross it will be smitten.</span>" }),
});
addScripture({
  id: "sigil_of_submission", name: "Sigil of Submission", descname: "Trap, Conversion",
  desc: "Places a luminous sigil that will convert any non-Servants that remain on it for 8 seconds.",
  usageTip: "This is the primary conversion method, though it will not penetrate mindshield implants.",
  invocations: ["Divinity, enlighten...", "...those who trespass here!"], channelTime: 60, powerCost: 125, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: HIEROPHANT_ANSIBLE, sortPriority: 3, quickbind: true,
  quickbindDesc: "Creates a Sigil of Submission, which will convert non-Servants that remain on it.",
  ...createObject({ path: "/obj/effect/clockwork/sigil/submission", onePerTile: true, creator: "<span class='brass'>A luminous sigil appears below you. Any non-Servants to cross it will be converted after 8 seconds if they do not move.</span>" }),
});
addScripture({
  id: "kindle", name: "Kindle", descname: "Short-Range Single-Target Stun",
  desc: "Charges your slab with divine energy, allowing you to overwhelm a target with Ratvar's light.",
  usageTip: "The light can be used from up to two tiles away. Damage taken will GREATLY REDUCE the stun's duration.",
  invocations: ["Divinity, show them your light!"], channelTime: 30, powerCost: 125, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: BELLIGERENT_EYE, sortPriority: 4, important: true, quickbind: true,
  quickbindDesc: "Stuns and mutes a target from a short range.",
  effect: rangedAbility({
    overlay: "volt", timeout: 150,
    message: "<span class='brass'><i>You charge the clockwork slab with divine energy.</i><br><b>Left-click a target within melee range to stun!<br>Click your slab to cancel.</b></span>",
    click(a, target) {
      const t = a.user.getTurf();
      if (!t || !world.mobsInView(t, 7).includes(target as Mob) && !target.getTurf()) return false;
      a.successful = true;
      a.user.toChat("<span class='brass'>You release the light of Ratvar!</span>");
      clockworkSay(a.user, text2ratvar("Purge all untruths and honor Engine!"));
      log(LogCategory.Attack, `${a.user.ckey}/${a.user.name} fired Kindle at ${target.name}`);
      a.user.playSound("sound/magic/blink.ogg", 50, true);
      fireProjectile("/obj/item/projectile/kindle", t, target, a.user);
      return true;
    },
  }),
});
addScripture({
  id: "hateful_manacles", name: "Hateful Manacles", descname: "Handcuffs",
  desc: "Forms replicant manacles around a target's wrists that function like handcuffs.",
  usageTip: "The manacles are about as strong as zipties, and break when removed.",
  invocations: ["Shackle the heretic!", "Break them in body and spirit!"], channelTime: 15, powerCost: 25, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: BELLIGERENT_EYE, sortPriority: 5, important: true, quickbind: true,
  quickbindDesc: "Applies handcuffs to a struck target.",
  effect: rangedAbility({
    overlay: "hateful_manacles", timeout: 200,
    message: "<span class='neovgre_small'><i>You charge the clockwork slab with divine energy.</i><br><b>Left-click a target within melee range to shackle!<br>Click your slab to cancel.</b></span>",
    async click(a, target) {
      const u = a.user;
      if (!(target instanceof Human) || !u.adjacent(target)) return false;
      if (isServant(target)) return u.toChat("<span class='neovgre'>\"They're a servant.\"</span>"), false;
      if (target.stat !== Stat.Conscious) return u.toChat("<span class='neovgre'>\"There is use in shackling the dead, but for examples.\"</span>"), false;
      if (target.handcuffed instanceof ClockworkManacles) return u.toChat("<span class='neovgre'>\"They're already helpless, no?\"</span>"), false;
      u.playSound("sound/weapons/handcuffs.ogg", 30, true);
      u.visibleMessage(`<span class='danger'>${e(u.name)} begins forming manacles around ${e(target.name)}'s wrists!</span>`, `<span class='neovgre_small'>You begin shaping replicant alloy into manacles around ${e(target.name)}'s wrists...</span>`, undefined, u);
      target.toChat(`<span class='userdanger'>${e(u.name)} begins forming manacles around your wrists!</span>`);
      a.inProgress = true;
      const ok = await u.doAfter(30, target);
      a.inProgress = false;
      if (ok && !target.handcuffed) {
        const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/clockwork", target.getTurf());
        target.equipToSlot(cuffs, "handcuffed", true);
        target.dropAllHeld();
        u.toChat(`<span class='neovgre_small'>You shackle ${e(target.name)}.</span>`);
        log(LogCategory.Attack, `${u.ckey}/${u.name} handcuffed ${target.ckey ?? "npc"}/${target.name} with Hateful Manacles`);
      } else u.toChat(`<span class='warning'>You fail to shackle ${e(target.name)}.</span>`);
      a.successful = true;
      return true;
    },
  }),
});
const vanguardActive = (m: Living) => (m.stunAbsorption.get("vanguard")?.endTime ?? 0) > Date.now();
addScripture({
  id: "vanguard", name: "Vanguard", descname: "Self Stun Immunity",
  desc: "Provides twenty seconds of stun immunity. At the end of the twenty seconds, the invoker is knocked down for the equivalent of 25% of all stuns they absorbed. Excessive absorption will cause unconsciousness.",
  usageTip: "You cannot reactivate Vanguard while still shielded by it.",
  invocations: ["Shield me...", "...from darkness!"], channelTime: 30, powerCost: 25,
  tier: SCRIPTURE_DRIVER, primary: VANGUARD_COGWHEEL, sortPriority: 6, quickbind: true,
  quickbindDesc: "Allows you to temporarily absorb stuns. All stuns absorbed will affect you when disabled.",
  check(r) {
    if (!clockState.ratvarAwakens && vanguardActive(r.invoker)) return r.invoker.toChat("<span class='warning'>You are already shielded by a Vanguard!</span>"), false;
    return true;
  },
  effect(r) {
    if (clockState.ratvarAwakens) {
      for (const m of world.mobsInView(r.invoker, 7)) if (m instanceof Living && m.stat !== Stat.Dead && isServant(m)) applyStatus(m, "vanguard");
    } else applyStatus(r.invoker, "vanguard");
    return true;
  },
});
addScripture({
  id: "sentinels_compromise", name: "Sentinel's Compromise", descname: "Convert Brute/Burn/Oxygen to Half Toxin",
  desc: "Charges your slab with healing power, allowing you to convert all of a target Servant's brute, burn, and oxygen damage to half as much toxin damage.",
  usageTip: "The Compromise is very fast to invoke, and will remove holy water from the target Servant.",
  invocations: ["Mend the wounds of...", "...my inferior flesh."], channelTime: 30, powerCost: 100,
  tier: SCRIPTURE_DRIVER, primary: VANGUARD_COGWHEEL, sortPriority: 7, quickbind: true,
  quickbindDesc: "Allows you to convert a Servant's brute, burn, and oxygen damage to half toxin damage.<br><b>Click your slab to disable.</b>",
  effect: rangedAbility({
    overlay: "compromise", timeout: 0,
    message: "<span class='inathneq_small'><i>You charge the clockwork slab with healing power.</i><br><b>Left-click a fellow Servant or yourself to heal!<br>Click your slab to cancel.</b></span>",
    click(a, target) {
      const u = a.user;
      if (!(target instanceof Living) || !world.mobsInView(u, 7).includes(target)) return false;
      if (!isServant(target)) return u.toChat(`<span class='inathneq'>"${e(target.name)} does not yet serve Ratvar."</span>`), false;
      if (target.stat === Stat.Dead) return u.toChat(`<span class='inathneq'>"They're dead. ${e(text2ratvar("Oh, child. To have your life cut short..."))}"</span>`), false;
      const brute = target.getBruteLoss();
      const burn = target.getFireLoss();
      const oxy = target.oxyLoss;
      const total = brute + burn + oxy;
      const reagents = (target as Living & { reagents?: { amount(p: string): number; remove(p: string, n: number): void } }).reagents;
      const holy = (reagents?.amount("/datum/reagent/water/holywater") ?? 0) > 0;
      if (!total && !holy) return u.toChat(`<span class='inathneq'>"${e(target.name)} is unhurt and untainted."</span>`), false;
      a.successful = true;
      u.toChat(`<span class='brass'>You bathe ${target === u ? "yourself" : e(target.name)} in Inath-neq's power!</span>`);
      const t = target.getTurf();
      for (let i = 0; i < Math.max(Math.round(total * 0.05), 1); i++) if (t) world.spawn("/obj/effect/temp_visual/heal", t, { color: "#1E8CE1" });
      if (total) {
        target.adjustBruteLoss(-brute, false);
        target.adjustFireLoss(-burn, false);
        target.adjustOxyLoss(-oxy, false);
        target.adjustToxLoss(total * 0.5);
        clockworkSay(u, text2ratvar(`${holy ? "Heal tainted" : "Mend wounded"} flesh!`));
        log(LogCategory.Attack, `${u.ckey}/${u.name} healed ${target.ckey}/${target.name} with Sentinel's Compromise`);
        target.visibleMessage(`<span class='warning'>A blue light washes over ${e(target.name)}, ${holy ? "causing them to briefly glow as it mends" : " mending"} their bruises and burns!</span>`, `<span class='heavy_brass'>You feel Inath-neq's power healing your wounds${holy ? " and purging the darkness within you" : ""}, but a deep nausea overcomes you!</span>`, undefined, target);
      } else {
        clockworkSay(u, text2ratvar("Purge foul darkness!"));
        target.visibleMessage(`<span class='warning'>A blue light washes over ${e(target.name)}, causing them to briefly glow!</span>`, "<span class='heavy_brass'>You feel Inath-neq's power purging the darkness within you!</span>", undefined, target);
      }
      target.playSound("sound/magic/staff_healing.ogg", 50, true);
      if (holy) reagents?.remove("/datum/reagent/water/holywater", 1000);
      return true;
    },
  }),
});
addScripture({
  id: "abscond", name: "Abscond", descname: "Return to Reebe",
  desc: "Yanks you through space, returning you to home base.",
  usageTip: "This can't be used while on Reebe, for obvious reasons.",
  invocations: ["As we bid farewell, and return to the stars...", "...we shall find our way home."], channelTime: 50, powerCost: 5, whispered: true,
  specialPowerText: "POWERCOST to bring pulled creature", specialPowerCost: ABSCOND_ABDUCTION_COST,
  tier: SCRIPTURE_DRIVER, primary: GEIS_CAPACITOR, sortPriority: 8, important: true, quickbind: true,
  quickbindDesc: "Returns you to Reebe.",
  check(r) {
    if (isReebe(r.invoker.z)) return r.invoker.toChat("<span class='danger'>You're already at Reebe.</span>"), false;
    if (!reebeHome()) return r.invoker.toChat("<span class='danger'>There is nowhere to return to.</span>"), false;
    return true;
  },
  effect(r) {
    const u = r.invoker;
    const pulled = u.pulling instanceof Living && hasClockworkPower(ABSCOND_ABDUCTION_COST) ? u.pulling : null;
    const t = reebeHome();
    if (!t) return false;
    u.visibleMessage(`<span class='warning'>${e(u.name)} flickers and phases out of existence!</span>`, "<span class='bold sevtug_small'>You feel a dizzying sense of vertigo as you're yanked back to Reebe!</span>", undefined, u);
    t.visibleMessage(`<span class='warning'>${e(u.name)} flickers and phases into existence!</span>`);
    u.playSound("sound/magic/magic_missile.ogg", 50, true);
    t.playSound("sound/magic/magic_missile.ogg", 50, true);
    doSparks(5, u);
    doSparks(5, t);
    if (pulled) {
      adjustClockworkPower(-ABSCOND_ABDUCTION_COST);
      pulled.forceMove(t);
    }
    u.forceMove(t);
    return true;
  },
});
addScripture({
  id: "replicant", name: "Replicant", descname: "New Clockwork Slab",
  desc: "Creates a new clockwork slab.",
  usageTip: "This is inefficient as a way to produce components, as the slab produced must be held by someone with no other slabs to produce components.",
  invocations: ["Metal, become greater!"], channelTime: 10, powerCost: 25, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: GEIS_CAPACITOR, sortPriority: 9, important: true, quickbind: true,
  quickbindDesc: "Creates a new Clockwork Slab.",
  ...createObject({ path: "/obj/item/clockwork/slab", spaceAllowed: true, creator: "<span class='brass'>You copy a piece of replicant alloy and command it into a new slab.</span>" }),
});
addScripture({
  id: "wraith_spectacles", name: "Wraith Spectacles", descname: "Limited Xray Vision Glasses",
  desc: "Fabricates a pair of glasses which grant true sight but cause gradual vision loss.",
  usageTip: "\"True sight\" means that you are able to see through walls and in darkness.",
  invocations: ["Show the truth of this world to me!"], channelTime: 10, powerCost: 50, whispered: true,
  tier: SCRIPTURE_DRIVER, primary: GEIS_CAPACITOR, sortPriority: 10, quickbind: true,
  quickbindDesc: "Creates a pair of Wraith Spectacles, which grant true sight but cause gradual vision loss.",
  ...createObject({ path: "/obj/item/clothing/glasses/wraith_spectacles", spaceAllowed: true, creator: "<span class='brass'>You form a pair of wraith spectacles, which grant true sight but cause gradual vision loss.</span>" }),
});

void allServants;
void REPLICANT_ALLOY;
void canAccessClockworkPower;
void Structure;
export type { Turf };

registerType("/obj/item/clockwork", ClockworkItem);
registerType("/obj/item/clockwork/slab", ClockworkSlab);
registerType("/obj/item/clockwork/integration_cog", IntegrationCog);
registerType("/obj/item/clothing/glasses/wraith_spectacles", WraithSpectacles);
registerType("/obj/item/restraints/handcuffs/clockwork", ClockworkManacles);
registerType("/obj/item/projectile/kindle", KindleBolt);
registerType("/obj/effect/clockwork/sigil", Sigil);
registerType("/obj/effect/clockwork/sigil/transgression", SigilTransgression);
registerType("/obj/effect/clockwork/sigil/submission", SigilSubmission);
registerType("/obj/effect/clockwork/sigil/transmission", SigilTransmission);
registerType("/obj/effect/clockwork/sigil/vitality", SigilVitality);

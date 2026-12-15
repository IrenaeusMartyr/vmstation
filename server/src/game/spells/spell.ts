// The spell framework (modules/spells/spell.dm, datums/action.dm's spell actions, mind/mob AddSpell and RemoveSpell).
// A proc holder is an ability with an action button; it may take over the user's next click as a ranged ability. A
// spell recharges (or counts charges, or costs the caster something), has requirements (robes and hat, cult armour,
// being human, being physical, being conscious and manifested, no antimagic), is spoken aloud or whispered, picks its
// targets (a chosen or random mob, every mob around, the turfs around, or only the caster), and leaves sparks, smoke
// and overlays behind. Spells live on the mob, or on its mind and so follow the person when they change bodies.
import { Datum } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { CLICK_CD_CLICK_ABILITY, Mob, Stat, type ClickIntercept, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { antiMagicCheck } from "../combat/anti_magic";
import { livingSay, speak } from "../speech";
import { prompts } from "../input";
import { doSparks } from "../effects/effects";
import { SmokeSpread } from "../effects/smoke";
import { SSfastprocess } from "../../controllers/subsystems";
import { extraStatTabs } from "../verbs";
import { getLine } from "../util";
import { log, LogCategory } from "../../log";
import { pick, prob, pTheyre } from "../util";

export const TARGET_CLOSEST = 1;
export const TARGET_RANDOM = 2;

/** The clothes that let a wizard cast (casting_clothes) */
const CASTING_CLOTHES = [
  "/obj/item/clothing/suit/wizrobe", "/obj/item/clothing/suit/space/hardsuit/wizard", "/obj/item/clothing/head/wizard",
  "/obj/item/clothing/head/helmet/space/hardsuit/wizard", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard",
  "/obj/item/clothing/head/helmet/space/hardsuit/shielded/wizard",
];
const isCastingClothes = (I: Item | null | undefined) => !!I && CASTING_CLOTHES.some((p) => I.isType(p));

// ---- the proc holder ----

let nextHolderId = 1;
/** The mob whose next click each ranged ability takes */
const rangedAbilities = new WeakMap<Mob, ProcHolder>();

/** /obj/effect/proc_holder: an ability with an action button */
export abstract class ProcHolder extends Datum implements ClickIntercept {
  readonly uid = nextHolderId++;
  name = "";
  desc = "";
  /** The stat panel it goes on */
  panel = "Debug";
  /** Toggle abilities, and ranged abilities while armed */
  active = false;
  rangedMousepointer: string | null = null;
  rangedAbilityUser: Mob | null = null;
  rangedClickcdOverride = -1;
  hasAction = true;
  action: MobAction | null = null;
  actionIcon = "icons/mob/actions/actions_spells";
  actionIconState = "spell_default";
  actionBackgroundIconState = "bg_spell";
  /** Whoever holds the action button */
  owner: Mob | null = null;

  /** Initialize(): the action button */
  init() {
    if (this.hasAction) this.action = this.makeAction();
    return this;
  }
  makeAction(): MobAction {
    return {
      id: `procholder_${this.uid}`,
      name: this.name,
      icon: this.actionIcon,
      state: this.actionIconState,
      bg: this.actionBackgroundIconState,
      isAvailable: (m) => this.isAvailable(m),
      use: (m) => this.trigger(m),
    };
  }
  /** The action's IsAvailable() */
  isAvailable(_m: Mob): boolean {
    return true;
  }
  /** The action's Trigger(): Click() */
  trigger(user: Mob) {
    this.click(user);
  }
  click(user: Mob) {
    this.fire(user);
  }
  onGain(_user: Mob) {}
  onLose(_user: Mob) {}
  fire(_user: Mob): boolean {
    return true;
  }
  getPanelText(): string {
    return "";
  }
  /** Grant(): the button on a mob's HUD */
  grant(M: Mob) {
    if (this.owner && this.owner !== M) this.removeAction();
    this.owner = M;
    if (this.action) M.addAction(this.action);
  }
  removeAction() {
    if (this.owner && this.action) this.owner.removeAction(this.action.id);
    this.owner = null;
  }
  /** UpdateButtonIcon() */
  updateButtonIcon() {
    if (this.action) {
      this.action.state = this.actionIconState;
      this.action.name = this.name;
    }
    this.owner?.updateHud();
  }
  updateIcon() {
    this.updateButtonIcon();
  }
  override destroy() {
    this.removeAction();
    if (this.rangedAbilityUser) this.removeRangedAbility();
    super.destroy();
  }

  /** InterceptClickOn(): true when the click failed */
  interceptClickOn(caller: Mob, _params: Record<string, unknown>, A: Atom): boolean {
    const current = rangedAbilities.get(caller);
    if (current !== this || this.rangedAbilityUser !== caller) {
      caller.toChat(`<span class='warning'><b>${e(current?.name ?? this.name)}</b> has been disabled.</span>`);
      current?.removeRangedAbility();
      return true;
    }
    caller.nextClick = Date.now() + (this.rangedClickcdOverride >= 0 ? this.rangedClickcdOverride : CLICK_CD_CLICK_ABILITY) * 100;
    caller.faceAtom(A);
    return false;
  }
  /** add_ranged_ability(): take over the user's next clicks */
  addRangedAbility(user: Mob, msg: string | null = null, forced = false) {
    if (!user || !user.client) return;
    const current = rangedAbilities.get(user);
    if (current && current !== this) {
      if (!forced) return;
      user.toChat(`<span class='warning'><b>${e(current.name)}</b> has been replaced by <b>${e(this.name)}</b>.</span>`);
      current.removeRangedAbility();
    }
    rangedAbilities.set(user, this);
    user.clickIntercept = this;
    this.rangedAbilityUser = user;
    if (msg) user.toChat(msg);
    this.active = true;
    this.updateIcon();
  }
  /** remove_ranged_ability() */
  removeRangedAbility(msg: string | null = null) {
    const user = this.rangedAbilityUser;
    if (!user || !user.client || (rangedAbilities.get(user) && rangedAbilities.get(user) !== this)) return;
    rangedAbilities.delete(user);
    user.clickIntercept = null;
    if (msg) user.toChat(msg);
    this.rangedAbilityUser = null;
    this.active = false;
    this.updateIcon();
  }
}

// living/Login(): a ranged ability readied before the player left is still readied
world.events.on("mobLogin", (m: Mob) => {
  const ability = rangedAbilities.get(m);
  if (ability) m.toChat(`<span class='notice'>You currently have <b>${e(ability.name)}</b> active!</span>`);
});

/** The ranged ability currently taking a mob's clicks */
export function rangedAbilityOf(m: Mob) {
  return rangedAbilities.get(m) ?? null;
}

// ---- spells ----

/** The spells processing on SSfastprocess */
const recharging = new Set<Spell>();

export abstract class Spell extends ProcHolder {
  override name = "Spell";
  override desc = "A wizard spell.";
  override panel = "Spells";
  /** The sound it makes when cast */
  sound: string | null = null;
  school = "evocation";
  /** "recharge", "charges", or "holdervar" (it costs the caster something) */
  chargeType: "recharge" | "charges" | "holdervar" = "recharge";
  /** The recharge time in deciseconds, or the starting charges */
  chargeMax = 100;
  /** Counts up to chargeMax while recharging, or down as charges are spent */
  chargeCounter = 0;
  stillRechargingMsg = "<span class='notice'>The spell is still recharging.</span>";
  recharging = true;
  holderVarType = "bruteloss";
  holderVarAmount = 20;
  /** Needs the robe and hat */
  clothesReq = true;
  /** Needs the cult's robes */
  cultReq = false;
  humanReq = false;
  /** Brains and pAIs can't cast it */
  nonabstractReq = false;
  /** Can be cast while unconscious or dead (ghost spells) */
  statAllowed = false;
  /** Can be cast while phased (blood crawling, jaunting) */
  phaseAllowed = false;
  antimagicAllowed = false;
  invocation = "HURP DURP";
  invocationEmoteSelf: string | null = null;
  invocationType: "none" | "whisper" | "emote" | "shout" = "none";
  /** The spell's range; the outer radius for area spells */
  range = 7;
  /** Said to whoever it affects */
  message = "";
  selectionType: "view" | "range" = "view";
  spellLevel = 0;
  levelMax = 4;
  /** The cooldown once quickened four times */
  cooldownMin = 0;
  /** Simple mobs can't use it */
  playerLock = true;
  overlay = 0;
  overlayIcon = "icons/obj/wizard";
  overlayIconState = "spell";
  overlayLifespan = 0;
  sparksSpread = 0;
  sparksAmt = 0;
  /** 1 harmless, 2 harmful, 3 sleeping */
  smokeSpread = 0;
  smokeAmt = 0;
  /** Castable on the CentCom level */
  centcomCancast = true;

  override init() {
    super.init();
    this.stillRechargingMsg = `<span class='warning'>${e(this.name)} is still recharging!</span>`;
    this.chargeCounter = this.chargeMax;
    recharging.add(this);
    return this;
  }
  override destroy() {
    recharging.delete(this);
    super.destroy();
  }
  override isAvailable(m: Mob) {
    return this.canCast(m);
  }

  /** Click(): check, then pick targets */
  override click(user: Mob) {
    if (this.castCheck(false, user)) this.chooseTargets(user);
  }

  /** cast_check(): whether it can be cast now, spending the charge if so */
  castCheck(skipcharge = false, user: Mob | null = this.owner): boolean {
    if (!user) return false;
    const lists = spellsOf(user);
    if (this.playerLock) {
      if (!lists.mind.includes(this) && !lists.mob.includes(this)) {
        user.toChat("<span class='warning'>You shouldn't have this spell! Something's wrong.</span>");
        return false;
      }
    } else if (!lists.mob.includes(this)) return false;
    const T = user.getTurf();
    if (T && world.level(T.z)?.trait === "centcom" && !this.centcomCancast) {
      user.toChat("<span class='warning'>You can't cast this spell here!</span>");
      return false;
    }
    if (!skipcharge && !this.chargeCheck(user)) return false;
    if (user.stat && !this.statAllowed) {
      user.toChat("<span class='warning'>Not when you're incapacitated!</span>");
      return false;
    }
    if (!this.antimagicAllowed) {
      const antimagic = antiMagicCheck(user, true, false, false, 0, true);
      if (antimagic) {
        if (antimagic instanceof Item) user.toChat(`<span class='notice'>${e(antimagic.name)} is interfering with your magic.</span>`);
        else user.toChat("<span class='warning'>Magic seems to flee from you, you can't gather enough power to cast this spell.</span>");
        return false;
      }
    }
    if (!this.phaseAllowed && user.loc?.isType("/obj/effect/dummy")) {
      user.toChat(`<span class='warning'>${e(this.name)} cannot be cast unless you are completely manifested in the material plane!</span>`);
      return false;
    }
    if (user instanceof Human) {
      if ((this.invocationType === "whisper" || this.invocationType === "shout") && !user.canSpeak()) {
        user.toChat("<span class='warning'>You can't get the words out!</span>");
        return false;
      }
      if (this.clothesReq) {
        if (!isCastingClothes(user.slots.wear_suit)) {
          user.toChat("<span class='warning'>You don't feel strong enough without your robe!</span>");
          return false;
        }
        if (!isCastingClothes(user.slots.head)) {
          user.toChat("<span class='warning'>You don't feel strong enough without your hat!</span>");
          return false;
        }
      }
      if (this.cultReq) {
        const suit = user.slots.wear_suit;
        if (!suit?.isType("/obj/item/clothing/suit/magusred") && !suit?.isType("/obj/item/clothing/suit/space/hardsuit/cult")) {
          user.toChat("<span class='warning'>You don't feel strong enough without your armor.</span>");
          return false;
        }
        const head = user.slots.head;
        if (!head?.isType("/obj/item/clothing/head/magus") && !head?.isType("/obj/item/clothing/head/helmet/space/hardsuit/cult")) {
          user.toChat("<span class='warning'>You don't feel strong enough without your helmet.</span>");
          return false;
        }
      }
    } else {
      if (this.clothesReq || this.humanReq) {
        user.toChat("<span class='warning'>This spell can only be cast by humans!</span>");
        return false;
      }
      if (this.nonabstractReq && (user.isType("/mob/living/brain") || user.isType("/mob/living/silicon/pai"))) {
        user.toChat("<span class='warning'>This spell can only be cast by physical beings!</span>");
        return false;
      }
    }
    if (!skipcharge) {
      if (this.chargeType === "recharge") this.chargeCounter = 0; // It starts recharging once the targets are picked
      else if (this.chargeType === "charges") this.chargeCounter--; // Given back if picking targets fails
      else this.adjustVar(user, this.holderVarType, this.holderVarAmount);
    }
    this.updateButtonIcon();
    return true;
  }

  /** charge_check() */
  chargeCheck(user: Mob, silent = false): boolean {
    if (this.chargeType === "recharge") {
      if (this.chargeCounter < this.chargeMax) {
        if (!silent) user.toChat(this.stillRechargingMsg);
        return false;
      }
    } else if (this.chargeType === "charges") {
      if (!this.chargeCounter) {
        if (!silent) user.toChat(`<span class='warning'>${e(this.name)} has no charges left!</span>`);
        return false;
      }
    }
    return true;
  }

  /** invocation(): the words, or the gesture. Half the time a shout or whisper runs its words together */
  invoke(user: Mob) {
    switch (this.invocationType) {
      case "shout": {
        const words = prob(50) ? this.invocation : this.invocation.replace(/ /g, "`");
        if (user instanceof Living) livingSay(user, words, { forced: "spell" });
        else user.say(words);
        break;
      }
      case "whisper":
        speak(user, prob(50) ? this.invocation : this.invocation.replace(/ /g, "`"), "whisper");
        break;
      case "emote":
        user.visibleMessage(this.invocation, this.invocationEmoteSelf ?? undefined);
        break;
    }
  }
  playMagSound(user: Mob | null = this.owner) {
    const T = user?.getTurf();
    if (T && this.sound) world.playSound(T, this.sound, 50, true);
  }

  /** process(): a decisecond of charge every decisecond */
  process() {
    if (this.recharging && this.chargeType === "recharge" && this.chargeCounter < this.chargeMax) {
      // Processes five times a second instead of ten
      this.chargeCounter += 2;
      if (this.chargeCounter >= this.chargeMax) {
        this.chargeCounter = this.chargeMax;
        this.recharging = false;
        this.updateButtonIcon();
      }
    }
  }

  /** choose_targets(): each kind picks its own */
  chooseTargets(_user: Mob) {}
  canTarget(_target: Atom): boolean {
    return true;
  }
  startRecharge() {
    this.recharging = true;
  }

  /** perform(): cast on the chosen targets */
  perform(targets: Atom[] | null, recharge = true, user: Mob | null = this.owner) {
    this.beforeCast(targets ?? []);
    if (user) this.invoke(user);
    if (user?.userkey) log(LogCategory.Attack, `${user.userkey}/${user.name} cast the spell ${this.name}.`);
    if (recharge) this.recharging = true;
    if (this.sound) this.playMagSound(user);
    // COMSIG_MOB_CAST_SPELL, from the newer /tg/station (the honorbound read it)
    if (user) world.events.emit("mobCastSpell", user, this);
    this.cast(targets ?? [], user);
    this.afterCast(targets ?? []);
    this.updateButtonIcon();
  }
  /** before_cast(): the spell overlay on each target */
  beforeCast(targets: Atom[]): unknown {
    if (this.overlay) {
      for (const target of targets) {
        const location = target instanceof Living ? target.loc : target.isTurf() ? target : null;
        if (!location) continue;
        const spell = world.spawn<import("../../engine/obj").Obj>("/obj/effect/overlay", location);
        spell.icon = this.overlayIcon;
        spell.iconState = this.overlayIconState;
        spell.anchored = true;
        spell.density = false;
        spell.addTimer(() => spell.qdel(), this.overlayLifespan);
      }
    }
    return null;
  }
  /** after_cast(): the message, sparks and smoke at each target */
  afterCast(targets: Atom[]) {
    for (const target of targets) {
      const location = target instanceof Living ? target.loc : target.isTurf() ? target : null;
      if (target instanceof Living && this.message) target.toChat(this.message);
      if (this.sparksSpread && location) doSparks(this.sparksAmt, false, location);
      if (this.smokeSpread && location) {
        const kind = this.smokeSpread === 1 ? "/obj/effect/particle_effect/smoke" : this.smokeSpread === 2 ? "/obj/effect/particle_effect/smoke/bad" : this.smokeSpread === 3 ? "/obj/effect/particle_effect/smoke/sleeping" : null;
        if (kind) new SmokeSpread(kind).setUp(this.smokeAmt, location).start();
      }
    }
  }
  cast(_targets: Atom[], _user: Mob | null) {}

  /** revert_cast(): give the charge back */
  revertCast(user: Mob | null = this.owner) {
    if (this.chargeType === "recharge") this.chargeCounter = this.chargeMax;
    else if (this.chargeType === "charges") this.chargeCounter++;
    else if (user) this.adjustVar(user, this.holderVarType, -this.holderVarAmount);
    this.updateButtonIcon();
  }

  /** adjust_var(): the holder-var cost */
  adjustVar(target: Mob, type: string, amount: number) {
    if (!(target instanceof Living)) return;
    switch (type) {
      case "bruteloss":
        target.adjustBruteLoss(amount);
        break;
      case "fireloss":
        target.adjustFireLoss(amount);
        break;
      case "toxloss":
        target.adjustToxLoss(amount);
        break;
      case "oxyloss":
        target.adjustOxyLoss(amount);
        break;
      case "stun":
        target.stun(Math.max(0, (target.stunnedUntil - Date.now()) / 100 + amount));
        break;
      case "knockdown":
        target.knockdown(Math.max(0, (target.knockdownUntil - Date.now()) / 100 + amount));
        break;
      case "paralyze":
        target.paralyze(Math.max(0, (target.paralyzedUntil - Date.now()) / 100 + amount));
        break;
      case "immobilize":
        target.immobilize(Math.max(0, amount));
        break;
      case "unconscious":
        target.unconscious(Math.max(0, (target.unconsciousUntil - Date.now()) / 100 + amount));
        break;
      default: {
        // The original adjusts any var by name
        const t = target as unknown as Record<string, unknown>;
        if (typeof t[type] === "number") t[type] = (t[type] as number) + amount;
      }
    }
  }

  /** can_be_cast_by() */
  canBeCastBy(caster: Mob) {
    return !((this.humanReq || this.clothesReq) && !(caster instanceof Human));
  }

  /** can_cast(): the quiet check, for the button's colour */
  canCast(user: Mob | null = this.owner): boolean {
    if (!user) return false;
    const lists = spellsOf(user);
    if (!lists.mind.includes(this) && !lists.mob.includes(this)) return false;
    if (!this.chargeCheck(user, true)) return false;
    if (user.stat && !this.statAllowed) return false;
    if (!this.antimagicAllowed && antiMagicCheck(user, true, false, false, 0, true)) return false;
    if (!(user instanceof Human)) {
      if (this.clothesReq || this.humanReq) return false;
      if (this.nonabstractReq && (user.isType("/mob/living/brain") || user.isType("/mob/living/silicon/pai"))) return false;
    }
    return true;
  }

  /** The stat panel line for it */
  statLine(): [string, string] {
    switch (this.chargeType) {
      case "recharge":
        return [`${this.chargeCounter / 10}/${this.chargeMax / 10}`, this.name];
      case "charges":
        return [`${this.chargeCounter}/${this.chargeMax}`, this.name];
      default:
        return [`${this.holderVarType} ${this.holderVarAmount}`, this.name];
    }
  }
}

SSfastprocess.processing.add({
  get destroyed() {
    return false;
  },
  process() {
    for (const S of recharging) S.process();
  },
});

/** view_or_range(): what the spell can reach */
export function viewOrRange(range: number, center: Mob, selection: "view" | "range"): Atom[] {
  const T = center.getTurf();
  if (!T || range < 0) return [];
  const out: Atom[] = [];
  for (const t of world.turfsInRange(T, range)) {
    if (selection === "view" && !world.inView(center, t, range)) continue;
    out.push(t, ...t.contents);
  }
  return out;
}

/** /obj/effect/proc_holder/spell/targeted: mobs, one picked or several at random */
export abstract class TargetedSpell extends Spell {
  /** 0 for everything in range, 1 for one chosen target, more for that many at random */
  maxTargets = 1;
  /** With several targets, each can only be picked once */
  targetIgnorePrev = true;
  includeUser = false;
  /** Picks a target rather than asking the caster */
  randomTarget = false;
  randomTargetPriority = TARGET_CLOSEST;

  override chooseTargets(user: Mob) {
    void this.chooseTargetsAsync(user);
  }
  async chooseTargetsAsync(user: Mob) {
    let targets: Atom[] = [];
    const inReach = () => viewOrRange(this.range, user, this.selectionType).filter((a): a is Living => a instanceof Living);
    if (this.maxTargets === 0) {
      for (const target of inReach()) if (this.canTarget(target)) targets.push(target);
    } else if (this.maxTargets === 1) {
      if (this.range < 0) targets.push(user);
      else {
        const possible = inReach().filter((M) => (this.includeUser || M !== user) && this.canTarget(M));
        let M: Living | null = null;
        if (!this.randomTarget) {
          const names = possible.map((p, i) => `${p.name} (${i + 1})`);
          const choice = await prompts.choose(user, "Choose the target for the spell.", names);
          M = choice ? possible[names.indexOf(choice)] ?? null : null;
        } else if (this.randomTargetPriority === TARGET_RANDOM) M = possible.length ? pick(possible) : null;
        else {
          for (const L of possible) {
            if (M) {
              if (dist(user, L) < dist(user, M) && losCheck(user, L)) M = L;
            } else if (losCheck(user, L)) M = L;
          }
        }
        // A target still in range after the choice
        if (M && viewOrRange(this.range, user, this.selectionType).includes(M)) targets.push(M);
      }
    } else {
      const possible = inReach().filter((t) => this.canTarget(t));
      for (let i = 1; i <= this.maxTargets; i++) {
        if (!possible.length) break;
        const target = pick(possible);
        if (this.targetIgnorePrev) possible.splice(possible.indexOf(target), 1);
        targets.push(target);
      }
    }
    if (!this.includeUser) targets = targets.filter((t) => t !== user);
    // Nothing to cast on: the spell isn't wasted
    if (!targets.length) return void this.revertCast(user);
    this.perform(targets, true, user);
  }
}

/**
 * /obj/effect/proc_holder/spell/pointed, from the newer /tg/station (pointed.dm at tgstation 09ab61ae0): the button arms
 * it, and the next click on a target casts it
 */
export abstract class PointedSpell extends Spell {
  override rangedMousepointer = "icons/effects/throw_target.dmi";
  override actionIconState = "projectile";
  /** Message showing to the spell owner upon deactivating pointed spell. */
  deactiveMsg = "You dispel the magic...";
  /** Message showing to the spell owner upon activating pointed spell. */
  activeMsg = "You prepare to use the spell on a target...";
  /** Variable dictating if the user is allowed to cast a spell on himself. */
  selfCastable = false;
  /** Variable dictating if the spell will use turf based aim assist */
  aimAssist = true;
  /** The button's icon state, without the armed 1 */
  private baseActionIconState = "";

  override init() {
    this.baseActionIconState = this.actionIconState;
    return super.init();
  }

  override click(user: Mob) {
    if (!(user instanceof Living)) return;
    if (!this.canCast(user)) {
      this.removeRangedAbility(`<span class='warning'>You can no longer cast ${e(this.name)}!</span>`);
      return;
    }
    if (this.active) this.removeRangedAbility(`<span class='notice'>${this.deactiveMsg}</span>`);
    else this.addRangedAbility(user, `<span class='notice'>${this.activeMsg} <B>Left-click to activate spell on a target!</B></span>`, true);
  }

  override onLose(_user: Mob) {
    this.removeRangedAbility();
  }

  override updateIcon() {
    if (!this.action) return;
    this.actionIconState = `${this.baseActionIconState}${this.active ? 1 : ""}`;
    this.updateButtonIcon();
  }

  override interceptClickOn(caller: Mob, params: Record<string, unknown>, clicked: Atom): boolean {
    if (super.interceptClickOn(caller, params, clicked)) return true;
    let target = clicked;
    if (this.aimAssist && target.isTurf()) {
      const possibleTargets = target.contents.filter((A) => this.interceptCheck(caller, A, true));
      if (possibleTargets.length === 1) target = possibleTargets[0];
    }
    if (!this.interceptCheck(caller, target)) return true;
    if (!this.castCheck(false, caller)) return true;
    this.perform([target], true, caller);
    this.removeRangedAbility();
    // Do not do any underlying actions after the spell cast
    return true;
  }

  /** intercept_check(): the spell's own checks on what was clicked */
  interceptCheck(user: Mob, target: Atom, silent = false): boolean {
    if (!this.selfCastable && target === user) {
      if (!silent) user.toChat("<span class='warning'>You cannot cast the spell on yourself!</span>");
      return false;
    }
    if (!viewOrRange(this.range, user, this.selectionType).includes(target)) {
      if (!silent) user.toChat(`<span class='warning'>${pTheyre(target as Mob, true)} too far away!</span>`);
      return false;
    }
    return this.canTargetBy(target, user, silent);
  }

  /** can_target(target, user, silent) */
  canTargetBy(_target: Atom, _user: Mob, _silent: boolean): boolean {
    return true;
  }
}

/** /obj/effect/proc_holder/spell/aoe_turf: every turf in view or range, outside the inner radius */
export abstract class AoeTurfSpell extends Spell {
  innerRadius = -1;
  override chooseTargets(user: Mob) {
    const inner = new Set(viewOrRange(this.innerRadius, user, this.selectionType));
    const targets: Turf[] = [];
    for (const target of viewOrRange(this.range, user, this.selectionType)) {
      if (!target.isTurf() || !this.canTarget(target)) continue;
      if (!inner.has(target)) targets.push(target as Turf);
    }
    if (!targets.length) return void this.revertCast(user);
    this.perform(targets, true, user);
  }
}

/** /obj/effect/proc_holder/spell/self: only the caster */
export abstract class SelfSpell extends Spell {
  override range = -1;
  override chooseTargets(user: Mob) {
    if (!user) return void this.revertCast(user);
    this.perform(null, true, user);
  }
}

/** Lesser Heal: mostly here to show how casting works */
export class BasicHeal extends SelfSpell {
  override type = "/obj/effect/proc_holder/spell/self/basic_heal";
  override name = "Lesser Heal";
  override desc = "Heals a small amount of brute and burn damage.";
  override humanReq = true;
  override clothesReq = false;
  override chargeMax = 100;
  override cooldownMin = 50;
  override invocation = "Victus sano!";
  override invocationType: Spell["invocationType"] = "whisper";
  override school = "restoration";
  override sound = "sound/magic/staff_healing.ogg";
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return;
    user.visibleMessage(`<span class='warning'>A wreath of gentle light passes over ${e(user.name)}!</span>`, "<span class='notice'>You wreath yourself in healing light!</span>");
    user.adjustBruteLoss(-10);
    user.adjustFireLoss(-10);
  }
}

function dist(a: Atom, b: Atom) {
  return a.z !== b.z ? Infinity : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}
/** los_check(): nothing in the way from A to B that a table-passing object couldn't pass */
export function losCheck(A: Atom, B: Atom): boolean {
  const from = A.getTurf();
  const to = B.getTurf();
  if (!from || !to) return false;
  for (const T of getLine(from, to)) {
    if (T.density) return false;
    for (const AM of T.contents) if (AM !== A && AM !== B && AM.density && !AM.isType("/obj/structure/table")) return false;
  }
  return true;
}

// ---- the spell lists ----

interface SpellLists {
  /** mob_spell_list */
  mob: Spell[];
  /** mind.spell_list: they follow the person to a new body */
  mind: Spell[];
}
const lists = new WeakMap<Mob, SpellLists>();
export function spellsOf(m: Mob): SpellLists {
  let L = lists.get(m);
  if (!L) lists.set(m, (L = { mob: [], mind: [] }));
  return L;
}
/** Every spell a mob can use */
export function allSpellsOf(m: Mob): Spell[] {
  const L = spellsOf(m);
  return [...L.mind, ...L.mob];
}
/** mob.AddSpell() */
export function addSpell(m: Mob, S: Spell) {
  spellsOf(m).mob.push(S);
  S.grant(m);
}
/** mind.AddSpell() */
export function mindAddSpell(m: Mob, S: Spell) {
  spellsOf(m).mind.push(S);
  S.grant(m);
}
/** mob.RemoveSpell(): every spell of that type */
export function removeSpell(m: Mob, type: string) {
  const L = spellsOf(m);
  for (const S of [...L.mob]) {
    if (!S.isType(type)) continue;
    L.mob.splice(L.mob.indexOf(S), 1);
    S.destroy();
  }
}
/** mind.RemoveSpell() */
export function mindRemoveSpell(m: Mob, type: string) {
  const L = spellsOf(m);
  for (const S of [...L.mind]) {
    if (!S.isType(type)) continue;
    L.mind.splice(L.mind.indexOf(S), 1);
    S.destroy();
  }
}
/** mind.RemoveAllSpells() */
export function mindRemoveAllSpells(m: Mob) {
  const L = spellsOf(m);
  for (const S of [...L.mind]) S.destroy();
  L.mind = [];
}
export function hasSpell(m: Mob, type: string) {
  return allSpellsOf(m).some((S) => S.isType(type));
}

// mind.transfer_to(): the mind's spells go with the person
world.events.on("mindTransferred", (from: Mob, to: Mob) => {
  const F = spellsOf(from);
  const T = spellsOf(to);
  for (const S of F.mind) {
    T.mind.push(S);
    S.grant(to);
  }
  F.mind = [];
});

// ---- creating spells by type ----

const spellTypes = new Map<string, new () => Spell>();
export function registerSpell(path: string, ctor: new () => Spell) {
  spellTypes.set(path, ctor);
}
/** new spell_type() */
export function createSpell<T extends Spell = Spell>(path: string): T {
  const ctor = spellTypes.get(path);
  if (!ctor) throw new Error(`unknown spell type ${path}`);
  return new ctor().init() as T;
}
export function spellTypeExists(path: string) {
  return spellTypes.has(path);
}
export function spellPaths(): string[] {
  return [...spellTypes.keys()];
}

// The stat panel: each spell under its panel, with its charge
extraStatTabs.push((m: Mob) => {
  const tabs = new Map<string, [string, string][]>();
  for (const S of allSpellsOf(m)) {
    if (!tabs.has(S.panel)) tabs.set(S.panel, []);
    tabs.get(S.panel)!.push(S.statLine());
  }
  return [...tabs].map(([name, lines]) => ({ name, lines }));
});

registerSpell("/obj/effect/proc_holder/spell/self/basic_heal", BasicHeal);

void Stat;

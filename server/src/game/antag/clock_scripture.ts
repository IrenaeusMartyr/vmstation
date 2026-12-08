// The scripture framework (clockcult/clock_scripture.dm) and the slab-bound ranged abilities
// (clock_helpers/slab_abilities.dm). Each piece of scripture is a class named by its original type path, and
// reads its vars from the typetree; the concrete scripture lives beside the things it makes.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { resolvedVars } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { ProcHolder } from "../spells/spell";
import { prompts } from "../input";
import { pick, prob } from "../util";
import {
  clockState, clockObjects, isServant, adjustClockworkPower, hasClockworkPower, displayPower, text2ratvar, clockworkSay, componentSpan,
  isReebe, ratvarAct, BELLIGERENT_EYE, VANGUARD_COGWHEEL, GEIS_CAPACITOR, REPLICANT_ALLOY, HIEROPHANT_ANSIBLE,
} from "./clockcult";
import type { ClockworkSlab } from "./clock_slab";
import { SSblackbox, FeedbackType } from "../blackbox";

/** The tier of scripture that never shows in a slab's list: the cyborg-only pieces */
export const SCRIPTURE_PERIPHERAL = "Peripheral";

/** can_recite_scripture() */
export function canReciteScripture(m: Mob, canPotentially = false) {
  return isServant(m) && (canPotentially || (m.stat === Stat.Conscious && m.canSpeak())) && (!!clockState.ratvarAwakens || m instanceof Human || m instanceof Silicon);
}

/** The servants able to recite within a tile of the invoker: range(1) */
function nearbyReciters(invoker: Living) {
  const t = invoker.getTurf();
  if (!t) return [];
  const out: Living[] = [];
  for (const turf of world.turfsInRange(t, 1)) for (const c of turf.contents) if (c instanceof Living && canReciteScripture(c)) out.push(c);
  return out;
}

const sleepDs = (ds: number) => new Promise<void>((resolve) => setTimeout(resolve, ds * 100));

export interface ScriptureClass {
  readonly path: string;
  new (): ClockworkScripture;
}

/** Every piece of scripture, by type path */
const registry = new Map<string, ScriptureClass>();
export function registerScripture(cls: ScriptureClass) {
  registry.set(cls.path, cls);
}
export function scriptureClass(path: string) {
  return registry.get(path) ?? null;
}
let allScriptureCache: ClockworkScripture[] | null = null;
/** generate_all_scripture(): one of each, sorted by sort_priority */
export function allScripture() {
  if (!allScriptureCache) allScriptureCache = [...registry.values()].map((cls) => ClockworkScripture.make(cls)).sort((a, b) => a.sortPriority - b.sortPriority);
  return allScriptureCache;
}
/** GLOB.all_scripture[path] */
export function scriptureInfo(path: string) {
  return allScripture().find((s) => s.type === path) ?? null;
}

/** Generals' complaints about reciting far from the station, and how likely each is to speak Ratvarian */
const OFFSTATION_PENALTY: Record<string, [string[], number]> = {
  [BELLIGERENT_EYE]: [["Go to the station.", "Useless.", "Don't waste time.", "Pathetic.", "Wasteful."], 55],
  [VANGUARD_COGWHEEL]: [["Child, this is too far out!", "The barrier isn't thin enough for for me to help!", "Please, go to the station so I can assist you.", "Don't waste my Cogs on this...", "There isn't enough time to linger out here!"], 25],
  [GEIS_CAPACITOR]: [["Fool! Get to the station and don't waste capacitors.", "You go this far out and expect help?", "The veil is too strong, idiot.", "How does the Justicar get anything done with servants like you?", "Oh, you love wasting time, don't you?"], 40],
  [REPLICANT_ALLOY]: [["You disgrace our master's name with this endeavour.", "This is too far from the station to be a good base.", "This will take too long, friend.", "The barrier isn't weakened enough to make this practical.", "Don't waste alloy."], 10],
  [HIEROPHANT_ANSIBLE]: [["You'd be easy to hunt in that little hunk of metal.", "Boss says you need to get back to the beacon.", "Boss says I can kill you if you do this again.", "Sending you power is too difficult here.", "Boss says stop wasting time."], 70],
};

/** /datum/clockwork_scripture */
export abstract class ClockworkScripture {
  static readonly path: string = "/datum/clockwork_scripture";
  /** A simple name for the scripture's effect */
  descname = "useless";
  name = "scripture";
  desc = "Ancient Ratvarian lore. This piece seems particularly mundane.";
  /** Spoken over the channel, in the ancient language of Ratvar */
  invocations: string[] = [];
  /** If the invocation's words are being spoken */
  chanting = false;
  /** How long the ritual takes to chant, in deciseconds */
  channelTime = 10;
  /** How much power it takes to invoke */
  powerCost = 5;
  /** Shown for scripture with an extra power cost; POWERCOST is replaced by it */
  specialPowerText: string | null = null;
  specialPowerCost = 0;
  slab: ClockworkSlab | null = null;
  invoker!: Living;
  whispered = false;
  usageTip = "This piece seems to serve no purpose and is a waste of components.";
  invokersRequired = 1;
  multipleInvokersUsed = false;
  /** More invokers bolster it, but aren't needed */
  multipleInvokersOptional = false;
  tier = SCRIPTURE_PERIPHERAL;
  quickbind = false;
  quickbindDesc = "This shouldn't be quickbindable. File a bug report!";
  primaryComponent: string | null = null;
  /** Shown in italics in the slab */
  important = false;
  sortPriority = 1;

  get type() {
    return (this.constructor as ScriptureClass).path;
  }

  /** new V: the typetree's vars, then New()'s creation_update() */
  static make(cls: ScriptureClass, slab: ClockworkSlab | null = null, invoker: Living | null = null) {
    const s = new cls();
    s.loadVars();
    s.slab = slab;
    if (invoker) s.invoker = invoker;
    s.onNew();
    return s;
  }
  protected loadVars() {
    const vars = resolvedVars(this.type);
    const self = this as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(vars)) {
      if (!(k in self) || typeof self[k] === "function") continue;
      self[k] = v && typeof v === "object" && "$type" in (v as object) ? (v as { $type: string }).$type : Array.isArray(v) ? [...v] : v;
    }
  }
  /** New() */
  protected onNew() {
    this.creationUpdate();
  }
  /** Updates any on-creation effects; true if something changed */
  creationUpdate() {
    return false;
  }

  /** run_scripture() */
  async runScripture(): Promise<boolean> {
    const slab = this.slab!;
    let successful = false;
    if (this.canRecite() && (await this.hasRequirements())) {
      if (slab.busy) {
        this.invoker.toChat(`<span class='warning'>${e(slab.name)} refuses to work, displaying the message: "${e(slab.busy)}!"</span>`);
        return false;
      }
      this.preRecital();
      slab.busy = `Invocation (${this.name}) in progress`;
      if (clockState.ratvarAwakens) this.channelTime *= 0.5;
      else if (!slab.noCost) adjustClockworkPower(-this.powerCost);
      this.channelTime *= slab.speedMultiplier;
      // Failing any of these refunds the power; with Ratvar up or a debug slab, that's free power
      if (!(await this.recital()) || !(await this.checkSpecialRequirements()) || !(await this.scriptureEffects())) adjustClockworkPower(this.powerCost);
      else {
        successful = true;
        if (!slab.noCost && !clockState.ratvarAwakens) SSblackbox.recordFeedback(FeedbackType.Tally, "clockcult_scripture_recited", 1, this.name);
      }
    }
    slab.busy = null;
    this.postRecital();
    return successful;
  }

  /** If the words can be spoken */
  canRecite() {
    if (!this.invoker || !this.slab || this.invoker.getActiveHeld() !== this.slab) return false;
    if (!this.invoker.canSpeak()) {
      this.invoker.toChat("<span class='warning'>You are unable to speak the words of the scripture!</span>");
      return false;
    }
    return true;
  }

  /** If there's the power and the invokers to do it */
  async hasRequirements() {
    const { invoker, slab } = this;
    let checkedPenalty = false;
    if (!clockState.ratvarAwakens && !slab!.noCost) {
      checkedPenalty = this.checkOffstationPenalty();
      if (!hasClockworkPower(this.powerCost)) {
        invoker.toChat(`<span class='warning'>There isn't enough power to recite this scripture! (${displayPower(clockState.power)}/${displayPower(this.powerCost)})</span>`);
        return false;
      }
    }
    if (this.multipleInvokersUsed && !this.multipleInvokersOptional && !clockState.ratvarAwakens && !slab!.noCost) {
      const nearby = nearbyReciters(invoker).length;
      if (nearby < this.invokersRequired) {
        invoker.toChat(`<span class='warning'>There aren't enough non-mute servants nearby (${nearby}/${this.invokersRequired})!</span>`);
        return false;
      }
    }
    if (!(await this.checkSpecialRequirements())) return false;
    if (checkedPenalty && !slab!.busy) {
      const penalty = this.primaryComponent ? OFFSTATION_PENALTY[this.primaryComponent] : undefined;
      if (penalty) {
        let message = pick(penalty[0]);
        if (prob(penalty[1])) message = text2ratvar(message);
        invoker.toChat(`<span class='${componentSpan(this.primaryComponent!)}_large'>"${message}"</span>`);
        invoker.client?.sendSound({ file: "sound/magic/clockwork/invoke_general.ogg", volume: 100 });
      }
    }
    return true;
  }

  /** Off the station, CentCom, Lavaland and Reebe, it takes twice as long and costs twice as much */
  checkOffstationPenalty() {
    const t = this.invoker.getTurf();
    const trait = t ? world.level(t.z)?.trait : undefined;
    if (!t || (trait !== "centcom" && t.z !== world.stationZ && trait !== "mining" && !isReebe(t.z))) {
      this.channelTime *= 2;
      this.powerCost *= 2;
      return true;
    }
    return false;
  }

  /** Special requirements, checked before and throughout the invocation */
  checkSpecialRequirements(): boolean | Promise<boolean> {
    return true;
  }

  /** The process of speaking the words */
  async recital() {
    const { invoker } = this;
    if (!this.channelTime && this.invocations.length) {
      const speakers = this.multipleInvokersUsed ? nearbyReciters(invoker) : [invoker];
      for (const L of speakers) for (const invocation of this.invocations) clockworkSay(L, text2ratvar(invocation), this.whispered);
    }
    invoker.toChat(`<span class='brass'>You ${this.channelTime <= 0 ? "recite" : "begin reciting"} a piece of scripture entitled "${e(this.name)}".</span>`);
    if (!this.channelTime) return true;
    void this.chant();
    // A pending prompt (a construct's confirmation) doesn't break the channel
    const stillValid = () => {
      const ok = this.checkSpecialRequirements();
      return ok instanceof Promise || ok;
    };
    if (!(await invoker.doAfter(this.channelTime, invoker, { extraChecks: stillValid }))) {
      this.slab!.busy = null;
      this.chanting = false;
      this.scriptureFail();
      return false;
    }
    this.chanting = false;
    return true;
  }

  /** chant(): one invocation every so often while the channel runs */
  async chant() {
    this.chanting = true;
    for (const invocation of this.invocations) {
      await sleepDs(this.channelTime / this.invocations.length);
      if (!this.slab || this.slab.destroyed || !this.chanting) return;
      if (this.multipleInvokersUsed) for (const L of nearbyReciters(this.invoker)) clockworkSay(L, text2ratvar(invocation), this.whispered);
      else clockworkSay(this.invoker, text2ratvar(invocation), this.whispered);
    }
  }

  /** The actual effects of the recital after its conclusion */
  scriptureEffects(): boolean | Promise<boolean> {
    return false;
  }
  /** Called if the scripture fails to invoke */
  scriptureFail() {}
  /** Called before the scripture is recited */
  preRecital() {}
  /** Called after the scripture is recited */
  postRecital() {}
}

/** Channeled scripture begins instantly but runs constantly */
export abstract class ChanneledScripture extends ClockworkScripture {
  static override readonly path: string = "/datum/clockwork_scripture/channeled";
  chantInvocations: string[] = ["AYY LMAO"];
  /** Times the chant is spoken */
  chantAmount = 5;
  /** Deciseconds between each time the chant is spoken aloud */
  chantInterval = 10;

  override checkOffstationPenalty() {
    const penalised = super.checkOffstationPenalty();
    if (penalised) this.chantInterval *= 2;
    return penalised;
  }
  override async scriptureEffects() {
    for (let i = 1; i <= this.chantAmount; i++) {
      if (!(await this.invoker.doAfter(this.chantInterval, this.invoker, { extraChecks: () => this.canRecite() }))) break;
      clockworkSay(this.invoker, text2ratvar(pick(this.chantInvocations)), this.whispered);
      if (!this.chantEffects(i)) break;
    }
    if (this.invoker && this.slab) this.chantEndEffects();
    return true;
  }
  /** The chant's periodic effects */
  chantEffects(_chantNumber: number): boolean {
    return false;
  }
  /** The chant's effect upon ending */
  chantEndEffects() {
    this.invoker.toChat("<span class='brass'>You cease your chant.</span>");
  }
}

/** Creates an object at the invoker's feet */
export abstract class CreateObjectScripture extends ClockworkScripture {
  static override readonly path: string = "/datum/clockwork_scripture/create_object";
  objectPath = "/obj/item/clockwork";
  putObjectInHands = true;
  /** Shown to the invoker */
  creatorMessage: string | null = "<span class='brass'>You create a meme.</span>";
  observerMessage: string | null = null;
  onePerTile = false;
  preventPath: string | null = null;
  spaceAllowed = false;

  protected override onNew() {
    super.onNew();
    if (!this.preventPath) this.preventPath = this.objectPath;
  }
  override checkSpecialRequirements(): boolean | Promise<boolean> {
    const t = this.invoker.getTurf();
    if (!this.spaceAllowed && t?.isType("/turf/open/space")) {
      this.invoker.toChat("<span class='warning'>You need solid ground to place this object!</span>");
      return false;
    }
    if (this.onePerTile && t?.contents.some((c) => c.isType(this.preventPath!))) {
      this.invoker.toChat("<span class='warning'>You can only place one of this object on each tile!</span>");
      return false;
    }
    return true;
  }
  override scriptureEffects(): boolean | Promise<boolean> {
    if (this.creatorMessage && this.observerMessage) this.invoker.visibleMessage(this.observerMessage, this.creatorMessage, undefined, this.invoker);
    else if (this.creatorMessage) this.invoker.toChat(this.creatorMessage);
    const made = world.spawn(this.objectPath, this.invoker.getTurf());
    // Buffed right away if Ratvar is up
    ratvarAct(made);
    if (made instanceof Item && this.putObjectInHands && !made.destroyed) this.invoker.putInHands(made);
    return true;
  }
}

/** Creates construct shells */
export abstract class ConstructScripture extends CreateObjectScripture {
  static override readonly path: string = "/datum/clockwork_scripture/create_object/construct";
  override putObjectInHands = false;
  /** The type of construct the scripture is made to create, even if not directly */
  constructType: string | null = null;
  /** How many constructs of this type can exist */
  constructLimit = 1;
  /** Meant for fighting, and shouldn't be at the base before the assault */
  combatConstruct = false;
  /** If the servant confirmed they want one off the station */
  confirmed = false;

  override async checkSpecialRequirements() {
    this.updateConstructLimit();
    const constructs = this.getConstructs();
    if (constructs >= this.constructLimit) {
      this.invoker.toChat(`<span class='warning'>There are too many constructs of this type (${constructs})! You may only have ${Math.round(this.constructLimit)} at once.</span>`);
      return false;
    }
    const ark = clockState.ark;
    if (ark && !ark.active && this.combatConstruct && isReebe(this.invoker.z) && !this.confirmed) {
      // Putting marauders on the base during the preparation phase is a bad idea
      if ((await prompts.alert(this.invoker, "This is a combat construct, and you cannot easily get it to the station. Are you sure you want to make one here?", "Construct Alert", ["Yes", "Cancel"])) === "Cancel") return false;
      if (!isServant(this.invoker) || !this.slab || !this.invoker.holds(this.slab)) return false;
      this.confirmed = true;
    }
    return true;
  }
  override postRecital() {
    this.creationUpdate();
    this.confirmed = false;
  }
  getConstructs() {
    let constructs = 0;
    for (const m of world.mobs) if (this.constructType && m.isType(this.constructType) && isServant(m)) constructs++;
    for (const o of clockObjects) if (o.isType(this.objectPath)) constructs++;
    return constructs;
  }
  /** For dynamic limits */
  updateConstructLimit() {}
}

/** /obj/effect/proc_holder/slab: a slab-bound ability that takes the next click */
export class SlabAbility extends ProcHolder {
  override type = "/obj/effect/proc_holder/slab";
  override hasAction = false;
  slab: ClockworkSlab | null = null;
  successful = false;
  finished = false;
  inProgress = false;

  override destroy() {
    this.slab = null;
    super.destroy();
  }
  override removeRangedAbility(msg: string | null = null) {
    super.removeRangedAbility(msg);
    this.finished = true;
    this.addTimer(() => this.qdel(), 6);
  }
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target) || this.inProgress) return true;
    const user = this.rangedAbilityUser!;
    if (user.incapacitated() || !this.slab || !user.held.includes(this.slab) || target === this.slab) {
      this.removeRangedAbility();
      return true;
    }
    return false;
  }
  /** The user's own tile, which the ability needs to be on */
  protected userTurf(): Turf | null {
    const loc = this.rangedAbilityUser?.loc;
    return loc?.isTurf() ? (loc as Turf) : null;
  }
}
export interface SlabAbilityClass {
  new (): SlabAbility;
}

/** Uses a ranged slab ability, returning only once it's been used, interrupted, or timed out */
export abstract class RangedAbilityScripture extends ClockworkScripture {
  static override readonly path: string = "/datum/clockwork_scripture/ranged_ability";
  slabOverlay: string | null = null;
  abstract readonly ability: SlabAbilityClass;
  rangedMessage = "This is a huge goddamn bug, how'd you cast this?";
  timeoutTime = 0;
  /** If moving and swapping hands is allowed during the while */
  allowMobility = true;

  override async scriptureEffects() {
    const slab = this.slab!;
    const invoker = this.invoker;
    if (this.slabOverlay) {
      slab.overlayState = this.slabOverlay;
      slab.inhandOverlayState = this.slabOverlay;
      slab.updateIcon();
    }
    const ability = new this.ability().init();
    slab.slabAbility = ability;
    ability.slab = slab;
    ability.addRangedAbility(invoker, this.rangedMessage);
    invoker.updateInhands();
    const endTime = Date.now() + this.timeoutTime * 100;
    let progbar = this.timeoutTime > 0;
    if (progbar) invoker.client?.sendProgress(slab.id, this.timeoutTime * 100);
    const t = invoker.getTurf();
    while (!slab.destroyed && slab.slabAbility && !slab.slabAbility.finished && (slab.slabAbility.inProgress || !this.timeoutTime || Date.now() <= endTime) && (this.allowMobility || (this.canRecite() && t === invoker.getTurf()))) {
      if (progbar && slab.slabAbility.inProgress) {
        invoker.client?.sendProgress(slab.id, 0);
        progbar = false;
      }
      await sleepDs(1);
    }
    if (progbar) invoker.client?.sendProgress(slab.id, 0);
    let successful = false;
    if (!slab.destroyed) {
      if (slab.slabAbility) {
        successful = slab.slabAbility.successful;
        if (!slab.slabAbility.finished) slab.slabAbility.removeRangedAbility();
      }
      slab.overlayState = null;
      slab.inhandOverlayState = null;
      slab.updateIcon();
      invoker.updateInhands();
    }
    return successful;
  }
}

/** The stun absorption a Vanguard gives, while it lasts */
export function hasVanguard(m: Living) {
  return (m.stunAbsorption.get("vanguard")?.endTime ?? 0) > Date.now();
}

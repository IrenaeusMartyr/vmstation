// Cloning (machinery/cloning.dm and machinery/computer/cloning.dm). The console scans whoever is in the DNA scanner
// beside it into a record (mind, DNA, quirks, traumas, insurance, a health implant), and grows a record in a linked
// pod: a maimed body with limbs and organs reattached as the cellular damage heals, the mind put in at once and the
// ghost pulled back in when it comes out. Body-only scans grow empty bodies; disks carry records between consoles
import crypto from "node:crypto";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { componentParts } from "../machinery/construction";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer, ghostOf, grabGhost, ghostize } from "../mobs/observer";
import { getDNA, hardsetDna, easyRandmut, domutcheck } from "../genetics/dna";
import { POSITIVE, NEGATIVE, MINOR_NEGATIVE, RACEMUT, badMutations, notGoodMutations, allMutations } from "../genetics/mutation";
import { DataDisk, type BufferSlot } from "../genetics/console";
import { Organ, ORGAN_FROZEN, ORGAN_VITAL, organs } from "./organs";
import type { Bodypart } from "../mobs/bodyparts";
import { traumasOf, gainTrauma, type Trauma } from "./traumas";
import { quirksCloneData, cloneQuirk } from "../quirks";
import { HealthImplant, implantsOf } from "../items/implants";
import { Radio, broadcast, FREQS } from "../radio";
import { gibberish } from "../machinery/telecomms";
import { ClonerGasMixture } from "../atmos/gas";
import { startCountdown, type Countdown } from "../effects/countdown";
import { economyFlags, getAccount, departmentBudgets, type Account } from "../economy";
import { damnationTypeOf, isHellbound } from "../antag/devil";
import { gameOptions } from "../gamemodes/game_options";
import { minds, type Mind } from "../mind";
import { roundstartRaces } from "../mobs/species";
import { resolvedVars } from "../../engine/typetree";
import { link } from "../computers/programs";
import { prompts } from "../input";
import { pollGhostCandidates } from "../ghost_poll";
import { openUI, updateUIs, type UIHost } from "../ui";
import { addFingerprint } from "../forensics";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { CARDINALS } from "@vmstation/shared";

/** Clones start with this much cellular damage */
const CLONE_INITIAL_DAMAGE = 150;
const MINIMUM_HEAL_LEVEL = 40;
/** The scanner level a console needs (with an efficient pod) to autoprocess */
const AUTOCLONING_MINIMAL_LEVEL = 3;
const CLONING_POD_TRAIT = "cloning-pod";
const POD_TRAITS = [Trait.StableHeart, Trait.StableLiver, Trait.EmoteMute, Trait.Mute, Trait.NoBreath, Trait.NoCritDamage];

/** growclone()'s result */
export enum CloningResult {
  None = 0,
  Success = 1 << 0,
  DeleteRecord = 1 << 1,
}

/** When the ghost goes back into the clone */
export enum GrabGhostWhen {
  Fresh = "fresh",
  Mature = "mature",
}

/** A cloning record's fields */
export interface CloneFields {
  name: string;
  id: string;
  UE: string;
  UI: string;
  SE: Map<string, string>;
  blood_type: string;
  mrace: string;
  features: Record<string, string>;
  factions: string[];
  /** Quirk name to its clone_data() */
  quirks: Map<string, unknown>;
  traumas: Trauma[];
  bank_account: Account | null;
  mindref: Mind | null;
  last_death: number;
  body_only: boolean;
  imp?: HealthImplant;
}

/** /datum/data/record */
export interface CloneRecord {
  fields: CloneFields;
}

/** The atmosphere inside every pod: nitrogen at a standard pressure, never changing */
const CLONER_AIR = new ClonerGasMixture();

/** get_mob_or_brainmob() */
function mobOrBrainmob(occupant: Atom | null): Living | null {
  if (occupant instanceof Living) return occupant;
  const brainmob = (occupant as (Atom & { brainmob?: Living | null }) | null)?.brainmob;
  return brainmob ?? null;
}

/** find_record(): the first record whose field matches */
function findRecord(field: "id" | "UE" | "mindref", value: unknown, records: CloneRecord[]) {
  return records.find((R) => R.fields[field] === value) ?? null;
}

/** /obj/machinery/clonepod */
export class ClonePod extends Machinery {
  override type = "/obj/machinery/clonepod";
  /** The clone is released once its health reaches this */
  healLevel = MINIMUM_HEAL_LEVEL;
  /** The linked console (a prototype console gets none of the status messages, not being a cloning console) */
  connected: CloningConsole | PrototypeCloningConsole | null = null;
  /** Full of an exploded clone that has to come out */
  mess = false;
  /** One clone attempt at a time */
  attempting = false;
  speedCoeff = 0;
  efficiency = 0;
  clonemind: Mind | null = null;
  grabGhostWhen = GrabGhostWhen.Mature;
  internalRadio = true;
  radio: Radio | null = null;
  radioKey = "/obj/item/encryptionkey/headset_med";
  countdown: Countdown | null = null;
  unattachedFlesh: Item[] = [];
  fleshNumber = 0;
  currentInsurance: Account | null = null;
  /** The emagged pod's directive, and who emagged it */
  slaveLaws = "";
  slaveMaster = "";
  fairMarketPrice = 5;
  paymentDepartment = "MED";
  override occupant: Living | null = null;

  override initialize() {
    super.initialize();
    this.countdown = startCountdown(this, () => (this.occupant ? Math.round(this.getCompletion()) : null), { color: "#18d100", size: 1 });
    this.countdown?.stop();
    if (this.internalRadio) {
      this.radio = world.spawn<Radio>("/obj/item/radio", this);
      this.radio.keyslot = this.radioKey;
      this.radio.subspaceTransmission = true;
      this.radio.canhearRange = 0;
      this.radio.recalcChannels();
      this.radio.channels.Medical = true;
    }
    this.refreshParts();
  }

  override destroy() {
    const occupant = this.occupant;
    this.goOut();
    if (occupant) log(LogCategory.Game, `CLONING: ${occupant.ckey ?? occupant.name} ejected from ${this.name} at ${this.areaCoord()} due to Destroy().`);
    this.radio?.qdel();
    this.radio = null;
    this.countdown?.qdel();
    this.countdown = null;
    this.connected?.detachCloner(this);
    for (const fl of this.unattachedFlesh) fl.qdel();
    this.unattachedFlesh = [];
    super.destroy();
  }

  areaCoord() {
    const T = this.getTurf();
    return `${T?.area.name ?? "nowhere"} (${this.x},${this.y},${this.z})`;
  }

  /** SPEAK(): on the medical channel */
  speak(message: string) {
    if (this.radio) broadcast(this.radio, this, message, "galactic_common", FREQS.Medical);
  }

  refreshParts() {
    this.speedCoeff = 0;
    this.efficiency = 0;
    for (const S of componentParts(this)) {
      const rating = Number((S as Item & { rating?: number }).rating ?? 1);
      if (S.isType("/obj/item/stock_parts/scanning_module")) this.efficiency += rating;
      else if (S.isType("/obj/item/stock_parts/manipulator")) this.speedCoeff += rating;
    }
    this.healLevel = Math.min(100, Math.max(MINIMUM_HEAL_LEVEL, this.efficiency * 15 + 10));
  }

  /** attack_hand() and attack_ai(): a look at it */
  override attackHand(user: Mob) {
    user.examinate(this);
    return true;
  }
  override attackAI(user: Mob) {
    user.examinate(this);
    return true;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>The <i>linking</i> device can be <i>scanned<i> with a multitool.</span>");
    if (user.adjacent(this) || user instanceof Observer) {
      out.push(`<span class='notice'>The status display reads: Cloning speed at <b>${this.speedCoeff * 50}%</b>.<br>Predicted amount of cellular damage: <b>${100 - this.healLevel}%</b>.</span>`);
      if (this.efficiency > 5) out.push("<span class='notice'>Pod has been upgraded to support autoprocessing and apply beneficial mutations.</span>");
    }
    if (this.mess) out.push("It's filled with blood and viscera. You swear you can see it moving...");
    if (this.isOperational() && this.occupant && this.occupant.stat !== Stat.Dead) out.push(`Current clone cycle is ${Math.round(this.getCompletion())}% complete.`);
    return out;
  }

  /** return_air(): the clone isn't in contact with the room */
  returnAir() {
    return CLONER_AIR;
  }

  getCompletion() {
    const M = this.occupant;
    return M ? 100 * ((M.health + 100) / (this.healLevel + 100)) : 0;
  }

  /** growclone(): a body for the record, the mind put in it (unless it's to be empty) */
  growClone(clonename: string, ui: string, mutationIndex: Map<string, string>, mindref: Mind | null, lastDeath: number, mrace: string, features: Record<string, string>, factions: string[], quirks: Map<string, unknown>, insurance: Account | null, traumas: Trauma[], empty: boolean): CloningResult {
    if (this.panelOpen) return CloningResult.None;
    if (this.mess || this.attempting) return CloningResult.None;
    if (!empty) {
      this.clonemind = mindref && minds.includes(mindref) ? mindref : null;
      const M = this.clonemind;
      if (!M) return CloningResult.None;
      // The soul has advanced, the record has not
      if (M.lastDeath !== lastDeath) return CloningResult.None;
      const current = M.current;
      if (current && !current.destroyed) {
        if (current.stat !== Stat.Dead) return CloningResult.None;
        if ((current as Living).suiciding) return CloningResult.None;
      }
      if (!this.mindActive(M)) {
        // A ghost that can't go back can't be cloned
        const G = current ? ghostOf(current) : null;
        if (!G) return CloningResult.None;
      }
      if (damnationTypeOf(M.key)) {
        void this.horrifyingSound();
        this.mess = true;
        this.iconState = "pod_g";
        this.updateIcon();
        return CloningResult.None;
      }
      this.currentInsurance = insurance;
    }
    const H = this.startBody(clonename, ui, mutationIndex, mrace, features, true);

    if (!empty && this.clonemind) {
      this.transferMind(this.clonemind, H);
      if (this.grabGhostWhen === GrabGhostWhen.Fresh) {
        grabGhost(H);
        H.toChat("<span class='notice'><b>Consciousness slowly creeps over you as your body regenerates.</b><br><i>So this is what cloning feels like?</i></span>");
      }
      if (this.grabGhostWhen === GrabGhostWhen.Mature) {
        // Only does anything if they were still in their old body and not already a ghost
        if (H.client) ghostize(H, true);
        ghostOf(H, true)?.toChat("<span class='notice'>Your body is beginning to regenerate in a cloning pod. You will become conscious when it is complete.</span>");
      }
    }
    for (const f of factions) if (!H.faction.includes(f)) H.faction.push(f);
    for (const [name, data] of quirks) cloneQuirk(H, name, data);
    for (const BT of traumas) {
      const cloned = traumaOnClone(BT);
      if (cloned) gainTrauma(H, cloned.path, BT.resilience, cloned.data);
    }
    setClonedAppearance(H);
    H.suiciding = false;
    this.attempting = false;
    return CloningResult.Success;
  }

  /** The body grown from the DNA, maimed and kept unconscious in the pod, with any genetic drift from its parts */
  protected startBody(clonename: string, ui: string, mutationIndex: Map<string, string>, mrace: string, features: Record<string, string>, checkRadImmune: boolean) {
    this.attempting = true;
    this.countdown?.start();
    const H = world.spawn<Human>("/mob/living/carbon/human", this);
    hardsetDna(H, { ui, mutationIndex, newrealName: H.realName, speciesId: mrace, newfeatures: features });
    // Species that can't mutate get no drift (the experimental pod never checks)
    if (!checkRadImmune || !H.hasTrait(Trait.RadImmune)) {
      if (this.efficiency > 2) getDNA(H).removeMutationGroup([...notGoodMutations, ...badMutations]);
      if (this.efficiency > 5 && prob(20)) easyRandmut(H, POSITIVE);
      if (this.efficiency < 3 && prob(50)) easyRandmut(H, NEGATIVE + MINOR_NEGATIVE);
    }
    // An edge case: a clone could speak at just the wrong moment
    H.silent = 20;
    this.occupant = H;
    H.realName = clonename || `clone (${rand(1, 999)})`;
    H.name = H.realName;
    this.iconState = "pod_1";
    this.maimClone(H);
    for (const t of POD_TRAITS) H.traits.add(t, CLONING_POD_TRAIT);
    H.unconscious(80);
    return H;
  }

  /** Whether the mind's player is in its body (living Logout() clears mind.active when the key leaves it) */
  private mindActive(M: Mind) {
    return M.active && !!M.current && [...world.players].some((p) => p.ckey === M.key && p.mob === M.current);
  }

  /** transfer_to(): a mind whose player has left its body goes without them, and its ghost now belongs to the clone */
  private transferMind(M: Mind, H: Human) {
    if (!this.mindActive(M)) M.active = false;
    M.transferTo(H);
  }

  /** horrifyingsound(): the damned */
  private async horrifyingSound() {
    for (let i = 0; i < 5; i++) {
      this.playSound(pick(["sound/hallucinations/growl1.ogg", "sound/hallucinations/growl2.ogg", "sound/hallucinations/growl3.ogg"]), 100, true);
      await this.sleep(1);
    }
    await this.sleep(10);
    this.playSound("sound/hallucinations/wail.ogg", 100, true);
  }

  private sleep(ds: number) {
    return new Promise<void>((resolve) => this.addTimer(resolve, ds));
  }

  /** process(): grow the clone and attach its parts, then let it out; eject on power loss, death or unpaid bills */
  override process(_seconds: number) {
    const M = this.occupant;
    if (!this.isOperational()) {
      if (M) {
        this.goOut();
        log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to power loss.`);
        this.connectedMessage("Clone Ejected: Loss of power.");
      }
    } else if (M && M.loc === this) {
      if (economyFlags.fullAncap) {
        const I = this.currentInsurance;
        if (!I) {
          this.goOut();
          log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to invalid bank account.`);
          this.connectedMessage("Clone Ejected: No bank account.");
          if (this.internalRadio) this.speak(`The cloning of ${M.realName} has been terminated due to no bank account to draw payment from.`);
        } else if (I.balance < this.fairMarketPrice) {
          this.goOut();
          log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to insufficient funds.`);
          this.connectedMessage("Clone Ejected: Out of Money.");
          if (this.internalRadio) this.speak(`The cloning of ${M.realName} has been ended prematurely due to being unable to pay.`);
        } else {
          I.balance -= this.fairMarketPrice;
          departmentBudgets[this.paymentDepartment] += this.fairMarketPrice;
        }
      }
      // An unpaid clone still goes through the checks below, out of the pod or not
      if (M.stat === Stat.Dead || M.suiciding || isHellbound(M)) {
        this.connectedMessage("Clone Rejected: Deceased.");
        if (this.internalRadio) this.speak(`The cloning of ${M.realName} has been aborted due to unrecoverable tissue failure.`);
        this.goOut();
        log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} after suiciding.`);
      } else if (M.cloneLoss > 100 - this.healLevel) {
        M.unconscious(80);
        M.adjustCloneLoss(-((this.speedCoeff / 2) * gameOptions.damageMultiplier));
        // The default cloner shouldn't make incomplete clones
        const progress = CLONE_INITIAL_DAMAGE - M.getCloneLoss() + (100 - MINIMUM_HEAL_LEVEL);
        const milestone = CLONE_INITIAL_DAMAGE / this.fleshNumber;
        const installed = this.fleshNumber - this.unattachedFlesh.length;
        if (progress / milestone >= installed && this.unattachedFlesh.length) {
          const I = this.unattachedFlesh.splice(rand(0, this.unattachedFlesh.length - 1), 1)[0];
          this.attachFlesh(I, M);
        }
        this.usePowerOnce(7500);
      } else {
        this.connectedMessage("Cloning Process Complete.");
        if (this.internalRadio) this.speak(`The cloning cycle of ${M.realName} is complete.`);
        // A cloner upgraded to debugging levels can leave organs and limbs behind
        for (const I of this.unattachedFlesh) this.attachFlesh(I, M);
        this.goOut();
        log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} completed cloning cycle in ${this.name} at ${this.areaCoord()}.`);
      }
    } else {
      this.occupant = null;
      if (!this.mess && !this.panelOpen) this.iconState = "pod_0";
      this.usePowerOnce(200);
    }
    return undefined;
  }

  /** An organ goes back in (thawed), a limb back on */
  private attachFlesh(I: Item, M: Living) {
    if (!(M instanceof Carbon)) return;
    if (I instanceof Organ) {
      I.organFlags &= ~ORGAN_FROZEN;
      I.insert(M);
    } else (I as Bodypart).attachLimb(M);
  }

  override async attackBy(W: Item, user: Mob) {
    if (!(this.occupant || this.mess) && W.isTool("screwdriver")) {
      // default_deconstruction_screwdriver(): the maintenance icon while open
      this.panelOpen = !this.panelOpen;
      this.iconState = this.panelOpen ? `${this.iconState}_maintenance` : "pod_0";
      user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${e(this.name)}.</span>`);
      W.playToolSound(this, 50);
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    if (W.isTool("multitool")) {
      if (!W.isType("/obj/item/multitool")) {
        user.toChat(`<span class='warning'>${e(W.name)} has no data buffer!</span>`);
        return true;
      }
      const P = W as Item & { buffer?: Atom | null };
      if (P.buffer instanceof CloningConsole) {
        if (P.buffer.getTurf()?.area !== this.getTurf()?.area) {
          user.toChat("<font color = #666633>-% Cannot link machines across power zones. Buffer cleared %-</font color>");
          P.buffer = null;
          return true;
        }
        user.toChat(`<font color = #666633>-% Successfully linked ${e(P.buffer.name)} with ${e(this.name)} %-</font color>`);
        this.connected?.detachCloner(this);
        P.buffer.attachCloner(this);
      } else {
        P.buffer = this;
        user.toChat(`<font color = #666633>-% Successfully stored ${this.id} ${e(this.name)} in buffer %-</font color>`);
      }
      return true;
    }
    const M = this.occupant;
    const id = (W as Item & { getId?(): { access: number[] } | null }).getId?.();
    if (id) {
      if (!this.checkAccessList(id.access)) {
        user.toChat("<span class='danger'>Access Denied.</span>");
        return true;
      }
      if (!(M || this.mess)) {
        user.toChat("<span class='danger'>Error: Pod has no occupant.</span>");
        return true;
      }
      addFingerprint(this, user);
      this.connectedMessage("Emergency Ejection");
      this.speak(`An emergency ejection of ${this.clonemind?.name ?? ""} has occurred. Survival not guaranteed.`);
      user.toChat("<span class='notice'>You force an emergency ejection. </span>");
      this.goOut();
      log(LogCategory.Game, `CLONING: ${user.ckey ?? user.name} manually ejected ${M?.ckey ?? M?.name ?? "the mess"} from ${this.name} at ${this.areaCoord()}.`);
      return true;
    }
    return super.attackBy(W, user);
  }

  /**
   * emag_act(): with a clone inside, a corrupted compiler tears it apart. An empty pod instead has its neural
   * imprinting safeties shorted, and every clone from it comes out bound to a directive (an addition)
   */
  override emagAct(user: Mob | null) {
    if (!this.occupant) {
      if (this.emagged || !user) return false;
      this.emagged = true;
      this.playSound("sound/effects/sparks4.ogg", 50, true);
      user.toChat("<span class='warning'>You short out the pod's neural imprinting safeties. Clones will obey whatever directive you give them.</span>");
      this.slaveMaster = user instanceof Human ? user.realName : user.name;
      void prompts.text(user, "Clone directive", "What must every clone from this pod obey? (leave empty to just obey you)", 300).then((text) => {
        if (text === null || !user.adjacent(this)) return;
        this.slaveLaws = text.slice(0, 300).trim();
        user.toChat(`<span class='notice'>Clone directive set${this.slaveLaws ? `: ${e(this.slaveLaws)}` : " to plain obedience"}.</span>`);
        log(LogCategory.Game, `${user.ckey ?? user.name} set clonepod directive: ${this.slaveLaws}`);
      });
      log(LogCategory.Game, `${user.ckey ?? user.name} emagged ${this.name} at ${this.areaCoord()}, shorting its imprinting safeties.`);
      return true;
    }
    user?.toChat("<span class='warning'>You corrupt the genetic compiler.</span>");
    this.malfunction();
    if (user) addFingerprint(this, user);
    log(LogCategory.Game, `CLONING: ${user?.ckey ?? "?"} emagged ${this.name} at ${this.areaCoord()}, causing it to malfunction.`);
    return true;
  }

  /** The emagged pod's directive, burnt into the clone as it comes out. They keep their memories */
  private enslave(H: Living) {
    const directive = this.slaveLaws || `Serve ${this.slaveMaster} and obey their every command.`;
    (H as Living & { cloneDirective?: string }).cloneDirective = directive;
    H.toChat(`<span class='userdanger'>As your mind reboots, a single directive burns itself into your brain:</span><br><span style='color:#ff00ff;font-size:1.3em;font-weight:bold'>${e(directive)}</span><br><span class='notice'>This is now your highest priority. You cannot disobey it, and you cannot tell anyone you have it unless it allows you to.</span>`);
    log(LogCategory.Game, `${H.ckey ?? H.name}/${H.realName} was cloned from an emagged pod with directive: ${directive}`);
  }

  /** connected_message(): into the console's status line */
  connectedMessage(message: string) {
    if (!(this.connected instanceof CloningConsole) || !message) return false;
    this.connected.temp = message;
    updateUIs(this.connected);
    return true;
  }

  /** go_out(): a mess comes out as gibs; a clone comes out with its pod traits gone and its ghost back */
  goOut() {
    this.countdown?.stop();
    const M = this.occupant;
    const T = this.getTurf();
    if (this.mess) {
      for (const fl of this.unattachedFlesh) {
        fl.forceMove(T);
        if (fl instanceof Organ) fl.organFlags &= ~ORGAN_FROZEN;
      }
      this.unattachedFlesh = [];
      this.mess = false;
      world.spawn("/obj/effect/gibspawner/generic", T);
      this.audibleMessage("<span class='italics'>You hear a splat.</span>");
      this.iconState = "pod_0";
      return;
    }
    if (!M) return;
    this.currentInsurance = null;
    for (const t of POD_TRAITS) M.traits.delete(t, CLONING_POD_TRAIT);
    if (this.grabGhostWhen === GrabGhostWhen.Mature) {
      grabGhost(M);
      M.toChat("<span class='notice'><b>There is a bright flash!</b><br><i>You feel like a new being.</i></span>");
      M.flashAct();
    }
    M.forceMove(T);
    if (this.emagged) this.enslave(M);
    this.iconState = "pod_0";
    // Out before any monkeyising; powers manifest now
    if (M instanceof Carbon) domutcheck(M);
    for (const fl of this.unattachedFlesh) fl.qdel();
    this.unattachedFlesh = [];
    this.occupant = null;
    this.clonemind = null;
  }

  /** malfunction(): every part grown so far comes off again, and the mind is dragged in to feel it */
  malfunction() {
    const M = this.occupant;
    if (!M) return;
    this.connectedMessage("Critical Error!");
    this.speak("Critical error! Please contact a Thinktronic Systems technician, as your warranty may be affected.");
    this.mess = true;
    if (M instanceof Human) this.maimClone(M);
    this.iconState = "pod_g";
    if (this.clonemind && M.mind !== this.clonemind) this.clonemind.transferTo(M);
    grabGhost(M);
    M.client?.sendFx({ kind: "color", colorSteps: [{ matrix: [0x96 / 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ms: 0 }, { matrix: null, ms: 10000 }] });
    M.toChat("<span class='warning'><b>Agony blazes across your consciousness as your body is torn apart.</b><br><i>Is this what dying is like? Yes it is.</i></span>");
    this.playSound("sound/machines/warning-buzzer.ogg", 50, false);
    M.client?.sendSound({ file: "sound/hallucinations/veryfar_noise", volume: 50 });
    log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} destroyed within ${this.name} at ${this.areaCoord()} due to malfunction.`);
    M.addTimer(() => M.qdel(), 40);
  }

  relaymove(user: Mob) {
    if (user instanceof Living) this.containerResist(user);
  }

  containerResist(user: Living) {
    if (user.stat === Stat.Conscious) this.goOut();
  }

  override empAct(severity: number) {
    super.empAct(severity);
    const M = this.occupant;
    if (M && prob(100 / (severity * this.efficiency))) {
      this.connectedMessage(gibberish("EMP-caused Accidental Ejection", 0));
      this.speak(gibberish(`Exposure to electromagnetic fields has caused the ejection of ${M.realName} prematurely.`, 0));
      this.goOut();
      log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to EMP pulse.`);
    }
  }

  override exAct(severity: number, target?: Atom) {
    super.exAct(severity, target);
    const M = this.occupant;
    if (!this.destroyed && M) {
      this.goOut();
      log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to explosion.`);
    }
  }

  override deconstruct(disassembled = true) {
    const M = this.occupant;
    if (M) {
      this.goOut();
      log(LogCategory.Game, `CLONING: ${M.ckey ?? M.name} ejected from ${this.name} at ${this.areaCoord()} due to deconstruction.`);
    }
    super.deconstruct(disassembled);
  }

  /** maim_clone(): full cellular damage, and the arms, legs and every organ but the vital ones held back */
  maimClone(H: Human) {
    for (const fl of this.unattachedFlesh) fl.qdel();
    this.unattachedFlesh = [];
    H.setCloneLoss(CLONE_INITIAL_DAMAGE);
    if (!H.hasTrait(Trait.NoDismember)) {
      for (const zone of ["r_arm", "l_arm", "r_leg", "l_leg"]) {
        const BP = H.getBodypart(zone);
        if (!BP) continue;
        BP.dropLimb();
        BP.forceMove(this);
        this.unattachedFlesh.push(BP);
      }
    }
    for (const O of organs(H)) {
      if (O.organFlags & ORGAN_VITAL) continue;
      O.organFlags |= ORGAN_FROZEN;
      O.remove(H, true);
      O.forceMove(this);
      this.unattachedFlesh.push(O);
    }
    this.fleshNumber = this.unattachedFlesh.length;
  }
}

/** /obj/machinery/clonepod/experimental: grows a body regardless of whose it was, and a volunteering ghost gets it */
export class ExperimentalClonePod extends ClonePod {
  override type = "/obj/machinery/clonepod/experimental";
  override internalRadio = false;

  override growClone(clonename: string, ui: string, mutationIndex: Map<string, string>, _mindref: Mind | null, _lastDeath: number, mrace: string, features: Record<string, string>, factions: string[]): CloningResult {
    if (this.panelOpen) return CloningResult.None;
    if (this.mess || this.attempting) return CloningResult.None;
    const H = this.startBody(clonename, ui, mutationIndex, mrace, features, false);
    void this.pollForClone(H, clonename, factions);
    // So autoprocess doesn't spam clones unless a body is left in the scanner
    return CloningResult.DeleteRecord | CloningResult.Success;
  }

  /** pollCandidatesForMob(): a ghost volunteers for the defective clone, then it settles as any clone does */
  private async pollForClone(H: Human, clonename: string, factions: string[]) {
    let candidates = await pollGhostCandidates(`Do you want to play as ${clonename}'s defective clone?`, null, null, 10);
    if (H.destroyed || !H.loc) candidates = [];
    if (candidates.length) pick(candidates).setMob(H);
    if (this.grabGhostWhen === GrabGhostWhen.Fresh) {
      grabGhost(H);
      H.toChat("<span class='notice'><b>Consciousness slowly creeps over you as your body regenerates.</b><br><i>So this is what cloning feels like?</i></span>");
    }
    if (this.grabGhostWhen === GrabGhostWhen.Mature) {
      // The volunteer is put straight back out, to wake when the body is done
      if (H.client) ghostize(H, true);
      ghostOf(H, true)?.toChat("<span class='notice'>Your body is beginning to regenerate in a cloning pod. You will become conscious when it is complete.</span>");
    }
    for (const f of factions) if (!H.faction.includes(f)) H.faction.push(f);
    setClonedAppearance(H);
    H.suiciding = false;
    this.attempting = false;
  }
}

/** on_clone(): a clonable trauma comes back new; a phobia keeps what it fears */
function traumaOnClone(BT: Trauma): { path: string; data: Record<string, unknown> } | null {
  if (resolvedClonable(BT.path) === false) return null;
  return { path: BT.path, data: BT.path.startsWith("/datum/brain_trauma/mild/phobia") ? { type: BT.data.type } : {} };
}
function resolvedClonable(path: string) {
  return (resolvedVars(path) as { clonable?: boolean }).clonable;
}

/** set_cloned_appearance(): bedhead, a full beard (or none) and no underwear */
function setClonedAppearance(H: Human) {
  H.facialHairStyle = H.gender === "male" ? "Full Beard" : "Shaved";
  H.hairStyle = pick(["Bedhead", "Bedhead 2", "Bedhead 3"]);
  H.underwear = "Nude";
  H.updateIcon();
}

/** The console's screens */
export enum CloningMenu {
  Main = 1,
  Records = 2,
  Record = 3,
  ConfirmDelete = 4,
}

/** /obj/machinery/computer/cloning */
export class CloningConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/cloning";
  scanner: (Machinery & { occupant: Living | null; locked: boolean; scanLevel: number }) | null = null;
  pods: ClonePod[] = [];
  temp = "Inactive";
  scantempCkey: string | null = null;
  scantemp = "Ready to Scan";
  menu = CloningMenu.Main;
  records: CloneRecord[] = [];
  activeRecord: CloneRecord | null = null;
  diskette: DataDisk | null = null;
  includeSe = false;
  includeUi = false;
  includeUe = false;
  loading = false;
  autoprocess = false;
  uiKind = "browse";
  uiSize: [number, number] = [400, 500];

  override initialize() {
    super.initialize();
    this.updateModules(true);
  }

  override destroy() {
    for (const P of [...this.pods]) this.detachCloner(P);
    super.destroy();
  }

  /** GetAvailablePod(): a free working pod, unless that mind is already growing in one */
  getAvailablePod(mind: Mind | null = null) {
    for (const pod of this.pods) {
      if (pod.occupant && pod.clonemind === mind) return null;
      if (pod.isOperational() && !(pod.occupant || pod.mess)) return pod;
    }
    return null;
  }

  hasEfficientPod() {
    return this.pods.some((pod) => pod.isOperational() && pod.efficiency > 5);
  }

  /** GetAvailableEfficientPod(): the pod already growing that mind, or else the first free efficient one */
  getAvailableEfficientPod(mind: Mind | null = null) {
    let found: ClonePod | null = null;
    for (const pod of this.pods) {
      if (pod.occupant && pod.clonemind === mind) return pod;
      if (!found && pod.isOperational() && !(pod.occupant || pod.mess) && pod.efficiency > 5) found = pod;
    }
    return found;
  }

  /** Autoprocess: scan whoever's in a good scanner, and grow every record a pod can take */
  override process(_seconds: number) {
    if (!(this.scanner && this.pods.length && this.autoprocess)) return undefined;
    if (this.scanner.occupant && this.scanner.scanLevel > 2) this.scanOccupant(this.scanner.occupant, null, false);
    for (const R of [...this.records]) {
      const pod = this.getAvailableEfficientPod(R.fields.mindref);
      if (!pod) return undefined;
      if (pod.occupant) break;
      const result = growCloneFromRecord(pod, R, false);
      if (result & CloningResult.Success) {
        this.temp = `${e(R.fields.name)} => <font class='good'>Cloning cycle in progress...</font>`;
        log(LogCategory.Game, `CLONING: Cloning of ${R.fields.mindref?.key ?? R.fields.name} automatically started via autoprocess - ${this.name}. Pod: ${pod.name} at ${pod.areaCoord()}.`);
      }
      if (result & CloningResult.DeleteRecord) this.records.splice(this.records.indexOf(R), 1);
    }
    return undefined;
  }

  updateModules(findFirstCloner: boolean) {
    this.scanner = this.findScanner();
    if (findFirstCloner && !this.pods.length) this.findCloner();
  }

  private cardinalNeighbours<T extends Atom>(match: (a: Atom) => a is T): T[] {
    const here = this.getTurf();
    const out: T[] = [];
    if (!here) return out;
    for (const dir of CARDINALS) {
      const found = (here.getStep(dir)?.contents as Atom[] | undefined)?.find(match);
      if (found) out.push(found);
    }
    return out;
  }

  findScanner() {
    const isScanner = (a: Atom): a is CloningConsole["scanner"] & Atom => a.isType("/obj/machinery/dna_scannernew");
    return this.cardinalNeighbours(isScanner).find((S) => S.isOperational()) ?? null;
  }

  findCloner() {
    for (const pod of this.cardinalNeighbours((a): a is ClonePod => a instanceof ClonePod)) if (pod.isOperational()) this.attachCloner(pod);
  }

  attachCloner(pod: ClonePod) {
    if (pod.connected) return;
    pod.connected = this;
    if (!this.pods.includes(pod)) this.pods.push(pod);
  }

  detachCloner(pod: ClonePod) {
    pod.connected = null;
    const i = this.pods.indexOf(pod);
    if (i >= 0) this.pods.splice(i, 1);
  }

  override attackBy(W: Item, user: Mob) {
    if (W instanceof DataDisk) {
      if (!this.diskette) {
        if (!user.transferItemTo(W, this)) return true;
        this.diskette = W;
        user.toChat(`<span class='notice'>You insert ${e(W.name)}.</span>`);
        this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
        updateUIs(this);
      }
      return true;
    }
    if (W.isTool("multitool")) {
      if (!W.isType("/obj/item/multitool")) {
        user.toChat(`<span class='warning'>${e(W.name)} has no data buffer!</span>`);
        return true;
      }
      const P = W as Item & { buffer?: Atom | null };
      if (P.buffer instanceof ClonePod) {
        if (P.buffer.getTurf()?.area !== this.getTurf()?.area) {
          user.toChat("<font color = #666633>-% Cannot link machines across power zones. Buffer cleared %-</font color>");
          P.buffer = null;
          return true;
        }
        user.toChat(`<font color = #666633>-% Successfully linked ${e(P.buffer.name)} with ${e(this.name)} %-</font color>`);
        const pod = P.buffer;
        pod.connected?.detachCloner(pod);
        this.attachCloner(pod);
      } else {
        P.buffer = this;
        user.toChat(`<font color = #666633>-% Successfully stored ${this.id} ${e(this.name)} in buffer %-</font color>`);
      }
      return true;
    }
    return super.attackBy(W, user);
  }

  uiTitle() {
    return "Cloning System Control";
  }

  uiData(user: Mob): { html: string } {
    this.updateModules(true);
    let dat = link("refresh", "Refresh");
    if (this.scanner && this.hasEfficientPod() && this.scanner.scanLevel >= AUTOCLONING_MINIMAL_LEVEL) dat += this.autoprocess ? link("task", "Stop autoprocess", { task: "stopautoprocess" }) : link("task", "Autoprocess", { task: "autoprocess" });
    else dat += "<span class='linkOff'>Autoprocess</span>";
    dat += `<h3>Cloning Pod Status</h3><div class='statusDisplay'>${this.temp}&nbsp;</div>`;
    switch (this.menu) {
      case CloningMenu.Main: {
        if (!this.scanner || !this.pods.length) {
          dat += "<h3>Modules</h3>";
          if (!this.scanner) dat += "<font class='bad'>ERROR: No Scanner detected!</font><br>";
          if (!this.pods.length) dat += "<font class='bad'>ERROR: No Pod detected</font><br>";
        }
        if (this.scanner) {
          const occ = mobOrBrainmob(this.scanner.occupant);
          dat += "<h3>Scanner Functions</h3><div class='statusDisplay'>";
          if (!occ) dat += "Scanner Unoccupied";
          else if (this.loading) dat += `${e(occ.name)} => Scanning...`;
          else {
            if (occ.ckey !== this.scantempCkey) {
              this.scantemp = "Ready to Scan";
              this.scantempCkey = occ.ckey;
            }
            dat += `${e(occ.name)} => ${this.scantemp}`;
          }
          dat += "</div>";
          if (occ) {
            dat += link("scan", "Start Scan");
            dat += link("scan", "Body-Only Scan", { bodyOnly: 1 });
            dat += `<br>${link("lock", this.scanner.locked ? "Unlock Scanner" : "Lock Scanner")}`;
          } else dat += "<span class='linkOff'>Start Scan</span>";
        }
        dat += "<h3>Database Functions</h3>";
        dat += this.records.length ? `${link("menu", `View Records (${this.records.length})`, { menu: CloningMenu.Records })}<br>` : "<span class='linkOff'>View Records (0)</span><br>";
        if (this.diskette) dat += `${link("disk", "Eject Disk", { disk: "eject" })}<br>`;
        break;
      }
      case CloningMenu.Records:
        dat += `<h3>Current records</h3>${link("menu", "&lt;&lt; Back", { menu: CloningMenu.Main })}<br><br>`;
        for (const R of this.records) dat += `<h4>${e(R.fields.name)}</h4>Scan ID ${R.fields.id} ${link("view_rec", "View Record", { id: R.fields.id })}`;
        break;
      case CloningMenu.Record: {
        dat += `<h3>Selected Record</h3>${link("menu", "&lt;&lt; Back", { menu: CloningMenu.Records })}<br>`;
        const R = this.activeRecord;
        if (!R) {
          dat += "<font class='bad'>Record not found.</font>";
          break;
        }
        const F = R.fields;
        dat += `<h4>${e(F.name)}${F.body_only ? " - BODY-ONLY" : ""}</h4>`;
        dat += `Scan ID ${F.id} ${!F.body_only ? link("clone", "Clone", { id: F.id }) : ""} ${link("clone", "Empty Clone", { id: F.id, empty: 1 })}<br>`;
        const H = F.imp;
        if (H && !H.destroyed) dat += `<b>Health Implant Data:</b><br />${H.senseHealth()}<br><br />`;
        else dat += "<font class='bad'>Unable to locate Health Implant.</font><br /><br />";
        dat += `<b>Unique Identifier:</b><br /><span class='highlight'>${F.UI}</span><br>`;
        dat += "<b>Structural Enzymes:</b><br /><span class='highlight'>";
        for (const [key, val] of F.SE) if (key !== RACEMUT) dat += `${e(allMutations.get(key)?.alias ?? key)}: ${val}<br />`;
        dat += "</span><br />";
        if (this.diskette?.fields) {
          const D = this.diskette.fields as BufferSlot & Partial<CloneFields>;
          dat += "<div class='block'><h4>Inserted Disk</h4><b>Contents:</b> ";
          const L: string[] = [];
          if (D.UI) L.push("Unique Identifier");
          if (D.UE && D.name && D.blood_type) L.push("Unique Enzymes");
          if (D.SE) L.push("Structural Enzymes");
          dat += L.length ? L.join(" + ") : "Empty";
          const C = user instanceof Human ? user.getIdCard() : null;
          dat += C && this.checkAccessList(C.access) ? `<br />${link("disk", "Load From Disk", { disk: "load" })}` : "<span class='linkOff'>Cannot Load From Disk: Access Denied</span>";
          if (D.SE) dat += `<br />${this.includeSe ? link("task", "Currently Including SE", { task: "exclude_se" }) : link("task", "Currently Excluding SE", { task: "include_se" })}`;
          if (D.UI) dat += `<br />${this.includeUi ? link("task", "Currently Including UI", { task: "exclude_ui" }) : link("task", "Currently Excluding UI", { task: "include_ui" })}`;
          if (D.UE) dat += `<br />${this.includeUe ? link("task", "Currently Including UE", { task: "exclude_ue" }) : link("task", "Currently Excluding UE", { task: "include_ue" })}`;
          dat += `<br />${link("disk", "Save to Disk", { disk: "save" })}</div>`;
        }
        dat += `<font size=1>${link("del_rec", "Delete Record")}</font>`;
        break;
      }
      case CloningMenu.ConfirmDelete:
        if (!this.activeRecord) {
          this.menu = CloningMenu.Records;
          return this.uiData(user);
        }
        dat += `<b>${link("del_rec", "Please confirm.")}</b><br><b>${link("menu", "Cancel", { menu: CloningMenu.Record })}</b>`;
        break;
    }
    return { html: dat };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.loading) return false;
    const S = this.scanner;
    switch (action) {
      case "task":
        switch (String(params.task)) {
          case "autoprocess":
            if (S && this.hasEfficientPod() && S.scanLevel >= AUTOCLONING_MINIMAL_LEVEL) {
              this.autoprocess = true;
              this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
            }
            break;
          case "stopautoprocess":
            this.autoprocess = false;
            this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
            break;
          case "include_se":
            this.includeSe = true;
            break;
          case "exclude_se":
            this.includeSe = false;
            break;
          case "include_ui":
            this.includeUi = true;
            break;
          case "exclude_ui":
            this.includeUi = false;
            break;
          case "include_ue":
            this.includeUe = true;
            break;
          case "exclude_ue":
            this.includeUe = false;
            break;
        }
        break;
      case "scan": {
        if (!S || !S.isOperational()) break;
        this.scantemp = "";
        const bodyOnly = !!params.bodyOnly;
        this.loading = true;
        updateUIs(this);
        this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
        this.say("Initiating scan...");
        this.addTimer(() => {
          this.scanOccupant(S.occupant, user, bodyOnly);
          this.loading = false;
          updateUIs(this);
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        }, 20);
        break;
      }
      // No locking an open scanner
      case "lock":
        if (!S || !S.isOperational()) break;
        if (!S.locked && S.occupant) {
          S.locked = true;
          this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
        } else {
          S.locked = false;
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        }
        break;
      case "view_rec":
        this.playSound("terminal_type", 25, false);
        this.activeRecord = findRecord("id", String(params.id), this.records);
        if (this.activeRecord) this.menu = CloningMenu.Record;
        else this.temp = "Record missing.";
        break;
      case "del_rec": {
        const R = this.activeRecord;
        if (!R || this.menu < CloningMenu.Record) return false;
        if (this.menu === CloningMenu.Record) {
          const C = user instanceof Human ? user.getIdCard() : null;
          // Body-only scans aren't as important, and anyone can delete them
          const hasAccess = (!!C && this.checkAccessList(C.access)) || R.fields.body_only;
          if (hasAccess) {
            this.temp = "Delete record?";
            this.menu = CloningMenu.ConfirmDelete;
            this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
          } else {
            this.temp = "Access Denied";
            this.menu = CloningMenu.Records;
            this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
          }
        } else if (this.menu === CloningMenu.ConfirmDelete) {
          log(LogCategory.Game, `CLONING: ${user.ckey ?? user.name} deleted ${R.fields.mindref?.key ?? R.fields.name}'s cloning records from ${this.name}.`);
          this.temp = `${e(R.fields.name)} => Record deleted.`;
          this.records.splice(this.records.indexOf(R), 1);
          this.activeRecord = null;
          this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
          this.menu = CloningMenu.Records;
        }
        break;
      }
      case "disk":
        switch (String(params.disk)) {
          case "load": {
            const D = this.diskette?.fields as (BufferSlot & Partial<CloneFields>) | null | undefined;
            if (!D) {
              this.temp = "<font class='bad'>Load error.</font>";
              this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
              return true;
            }
            const R = this.activeRecord;
            if (!R) {
              this.temp = "<font class='bad'>Record error.</font>";
              this.menu = CloningMenu.Main;
              this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
              return true;
            }
            const overwrite = <K extends "UE" | "name" | "blood_type" | "UI" | "SE">(field: K) => {
              if (D[field]) (R.fields as Pick<CloneFields, K>)[field] = D[field] as CloneFields[K];
            };
            if (this.includeUe) {
              overwrite("UE");
              overwrite("name");
              overwrite("blood_type");
            }
            if (this.includeUi) overwrite("UI");
            if (this.includeSe) overwrite("SE");
            log(LogCategory.Game, `CLONING: ${user.ckey ?? user.name} uploaded ${R.fields.mindref?.key ?? R.fields.name}'s cloning records to ${this.name} via ${this.diskette!.name}.`);
            this.temp = "Load successful.";
            this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
            break;
          }
          case "eject":
            if (this.diskette) {
              this.diskette.forceMove(this.loc);
              this.diskette = null;
              this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
            }
            break;
          case "save": {
            const R = this.activeRecord;
            if (!this.diskette || this.diskette.readOnly || !R) {
              this.temp = "<font class='bad'>Save error.</font>";
              this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
              return true;
            }
            log(LogCategory.Game, `CLONING: ${user.ckey ?? user.name} added ${R.fields.mindref?.key ?? R.fields.name}'s cloning records to ${this.diskette.name} via ${this.name}.`);
            this.diskette.fields = { ...R.fields } as BufferSlot;
            this.diskette.name = `data disk - '${R.fields.name}'`;
            this.temp = "Save successful.";
            this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
            break;
          }
        }
        break;
      case "refresh":
        this.playSound("terminal_type", 25, false);
        break;
      case "clone":
        this.cloneRecord(user, String(params.id), !!params.empty);
        break;
      case "menu":
        this.menu = Number(params.menu) as CloningMenu;
        this.playSound("terminal_type", 25, false);
        break;
    }
    addFingerprint(this, user);
    return true;
  }

  /** The clone link: a free pod, the config's say-so, and a body grown */
  private cloneRecord(user: Mob, id: string, empty: boolean) {
    const C = findRecord("id", id, this.records);
    if (!C) {
      this.temp = "<font class='bad'>Data corruption.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    if (C.fields.body_only && !empty) {
      this.temp = "<font class='bad'>Cannot initiate regular cloning with body-only scans.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    }
    const pod = this.getAvailablePod();
    let success = false;
    // Nobody to clone, no pod, a busy pod or one full of gibs
    if (!this.pods.length) {
      this.temp = "<font class='bad'>No Clonepods detected.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else if (!pod) {
      this.temp = "<font class='bad'>No Clonepods available.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else if (!gameOptions.revivalCloning && !empty) {
      this.temp = "<font class='bad'>Unable to initiate cloning cycle.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else if (pod.occupant) {
      this.temp = "<font class='bad'>Cloning cycle already in progress.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else {
      const result = growCloneFromRecord(pod, C, empty);
      if (result & CloningResult.Success) {
        this.temp = `${e(C.fields.name)} => <font class='good'>Cloning cycle in progress...</font>`;
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
        if (this.activeRecord === C) this.activeRecord = null;
        this.menu = CloningMenu.Main;
        success = true;
        log(LogCategory.Game, `CLONING: ${user.ckey ?? user.name} initiated ${empty ? "EMPTY " : ""}cloning of ${C.fields.mindref?.key ?? C.fields.name} via ${this.name}. Pod: ${pod.name} at ${pod.areaCoord()}.`);
      }
      if (result & CloningResult.DeleteRecord) {
        if (this.activeRecord === C) this.activeRecord = null;
        this.menu = CloningMenu.Main;
        this.records.splice(this.records.indexOf(C), 1);
      }
    }
    if (!success) {
      this.temp = `${e(C.fields.name)} => <font class='bad'>Initialisation failure.</font>`;
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    }
  }

  /** scan_occupant(): a record of the body and mind, or of the body alone */
  scanOccupant(occupant: Atom | null, M: Mob | null, bodyOnly: boolean) {
    const L = mobOrBrainmob(occupant);
    let dnaHolder: Human | null = null;
    let bankAccount: Account | null = null;
    if (L instanceof Human) {
      dnaHolder = L;
      bankAccount = getAccount(L.getIdCard()?.account) ?? null;
    }
    const storedDna = (L as (Living & { storedDna?: { uniqueEnzymes: string; uniIdentity: string; mutationIndex: Map<string, string>; bloodType: string; features: Record<string, string>; speciesId: string } }) | null)?.storedDna;
    const dna = dnaHolder ? (() => {
      const D = getDNA(dnaHolder!);
      return { uniqueEnzymes: D.uniqueEnzymes, uniIdentity: D.uniIdentity, mutationIndex: D.mutationIndex, bloodType: D.bloodType, features: dnaHolder!.features, speciesId: dnaHolder!.speciesId, dnaDatum: D };
    })() : storedDna ? { ...storedDna, dnaDatum: null } : null;
    if (!L || !dna) {
      this.scantemp = "<font class='bad'>Unable to locate valid genetic data.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    if (!bodyOnly && (L.suiciding || isHellbound(L))) {
      this.scantemp = "<font class='bad'>Subject's brain is not responding to scanning stimuli.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    if ((L instanceof Human && L.husked) && this.scanner!.scanLevel < 2) {
      this.scantemp = "<font class='bad'>Subject's body is too damaged to scan properly.</font>";
      this.playSound("sound/machines/terminal_alert.ogg", 50, false);
      return;
    }
    if (L.hasTrait(Trait.BadDna)) {
      this.scantemp = "<font class='bad'>Subject's DNA is damaged beyond any hope of recovery.</font>";
      this.playSound("sound/machines/terminal_alert.ogg", 50, false);
      return;
    }
    if (!bodyOnly && !L.mind) {
      this.scantemp = "<font class='bad'>Mental interface failure.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    if (!bodyOnly && economyFlags.fullAncap && !bankAccount) {
      this.scantemp = "<font class='average'>Subject is either missing an ID card with a bank account on it, or does not have an account to begin with. Please ensure the ID card is on the body before attempting to scan.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    // The species is kept, so one that holds state isn't deleted with the body
    if (dna.dnaDatum) dna.dnaDatum.deleteSpecies = false;
    const R: CloneRecord = {
      fields: {
        mrace: dna.speciesId || pick(roundstartRaces()).id,
        name: L.realName,
        id: crypto.createHash("md5").update(L.realName).digest("hex").slice(1, 5),
        UE: dna.uniqueEnzymes,
        UI: dna.uniIdentity,
        SE: dna.mutationIndex,
        blood_type: dna.bloodType,
        features: dna.features,
        factions: (L as Living & { faction?: string[] }).faction ?? [],
        quirks: L instanceof Human ? quirksCloneData(L) : new Map(),
        traumas: L instanceof Human ? traumasOf(L) : ((L as Living & { traumas?: Trauma[] }).traumas ?? []),
        bank_account: bankAccount,
        mindref: L.mind,
        last_death: L.stat === Stat.Dead ? L.mind?.lastDeath ?? -1 : -1,
        body_only: bodyOnly,
      },
    };
    if (!bodyOnly && L instanceof Human) {
      // A health implant, if it hasn't one
      let imp = implantsOf(L).find((I): I is HealthImplant => I instanceof HealthImplant) ?? null;
      if (!imp) {
        imp = world.spawn<HealthImplant>("/obj/item/implant/health", null);
        imp.implant(L, null, true);
      }
      R.fields.imp = imp;
    }
    let old = findRecord("mindref", L.mind, this.records);
    if (bodyOnly) {
      // Body-only records can't be told apart by mind, so the DNA does it; a mind-and-body record is never overwritten
      old = findRecord("UE", dna.uniqueEnzymes, this.records);
      if (old && (old.fields.UI !== dna.uniIdentity || !old.fields.body_only)) old = null;
    }
    if (old) {
      this.records.splice(this.records.indexOf(old), 1);
      this.scantemp = "Record updated.";
    } else this.scantemp = "Subject successfully scanned.";
    this.records.push(R);
    log(LogCategory.Game, `CLONING: ${M ? M.ckey ?? M.name : "Autoprocess"} added the ${bodyOnly ? "body-only " : ""}record of ${L.ckey ?? L.name} to ${this.name}.`);
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
  }

  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
}

/** /obj/machinery/computer/prototype_cloning: scan and clone in one go, with no records, autocloning or safety checks */
export class PrototypeCloningConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/prototype_cloning";
  scanner: CloningConsole["scanner"] = null;
  pods: ClonePod[] = [];
  temp = "Inactive";
  scantemp = "Ready to Scan";
  loading = false;
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];

  override initialize() {
    super.initialize();
    this.updateModules(true);
  }

  override destroy() {
    for (const P of [...this.pods]) this.detachCloner(P);
    super.destroy();
  }

  getAvailablePod() {
    return this.pods.find((pod) => pod.isOperational() && !(pod.occupant || pod.mess)) ?? null;
  }

  updateModules(findFirstCloner: boolean) {
    const T = this.getTurf();
    const near = (match: (a: Atom) => boolean) => CARDINALS.map((d) => (T?.getStep(d)?.contents as Atom[] | undefined)?.find(match)).filter((a): a is Atom => !!a);
    this.scanner = (near((a) => a.isType("/obj/machinery/dna_scannernew")).find((S) => (S as Machinery).isOperational()) as CloningConsole["scanner"]) ?? null;
    if (findFirstCloner && !this.pods.length) for (const pod of near((a) => a instanceof ExperimentalClonePod) as ExperimentalClonePod[]) if (pod.isOperational()) this.attachCloner(pod);
  }

  attachCloner(pod: ClonePod) {
    if (pod.connected) return;
    pod.connected = this;
    if (!this.pods.includes(pod)) this.pods.push(pod);
  }

  detachCloner(pod: ClonePod) {
    pod.connected = null;
    const i = this.pods.indexOf(pod);
    if (i >= 0) this.pods.splice(i, 1);
  }

  override attackBy(W: Item, user: Mob) {
    if (!W.isTool("multitool")) return super.attackBy(W, user);
    if (!W.isType("/obj/item/multitool")) {
      user.toChat(`<span class='warning'>${e(W.name)} has no data buffer!</span>`);
      return true;
    }
    const P = W as Item & { buffer?: Atom | null };
    if (P.buffer instanceof ExperimentalClonePod) {
      if (P.buffer.getTurf()?.area !== this.getTurf()?.area) {
        user.toChat("<font color = #666633>-% Cannot link machines across power zones. Buffer cleared %-</font color>");
        P.buffer = null;
        return true;
      }
      user.toChat(`<font color = #666633>-% Successfully linked ${e(P.buffer.name)} with ${e(this.name)} %-</font color>`);
      const pod = P.buffer;
      pod.connected?.detachCloner(pod);
      this.attachCloner(pod);
    } else {
      P.buffer = this;
      user.toChat(`<font color = #666633>-% Successfully stored ${this.id} ${e(this.name)} in buffer %-</font color>`);
    }
    return true;
  }

  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    user.setMachine(this);
    addFingerprint(this, user);
    openUI(user, this);
    return true;
  }

  uiTitle() {
    return "Prototype Cloning System Control";
  }

  uiData(_user: Mob) {
    this.updateModules(true);
    let dat = link("refresh", "Refresh");
    dat += `<h3>Cloning Pod Status</h3><div class='statusDisplay'>${this.temp}&nbsp;</div>`;
    if (!this.scanner || !this.pods.length) {
      dat += "<h3>Modules</h3>";
      if (!this.scanner) dat += "<font class='bad'>ERROR: No Scanner detected!</font><br>";
      if (!this.pods.length) dat += "<font class='bad'>ERROR: No Pod detected</font><br>";
    }
    if (this.scanner) {
      const occ = mobOrBrainmob(this.scanner.occupant);
      dat += "<h3>Cloning</h3><div class='statusDisplay'>";
      if (!occ) dat += "Scanner Unoccupied";
      else if (this.loading) dat += `${e(occ.name)} => Scanning...`;
      else {
        this.scantemp = "Ready to Clone";
        dat += `${e(occ.name)} => ${this.scantemp}`;
      }
      dat += "</div>";
      if (occ) dat += `${link("clone", "Clone")}<br>${link("lock", this.scanner.locked ? "Unlock Scanner" : "Lock Scanner")}`;
      else dat += "<span class='linkOff'>Clone</span>";
    }
    return { html: dat };
  }

  uiAct(user: Mob, action: string) {
    if (this.loading) return false;
    const S = this.scanner;
    if (action === "clone" && S && S.isOperational()) {
      this.scantemp = "";
      this.loading = true;
      updateUIs(this);
      this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
      this.say("Initiating scan...");
      this.addTimer(() => {
        this.cloneOccupant(S.occupant);
        this.loading = false;
        updateUIs(this);
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
      }, 20);
    } else if (action === "lock" && S && S.isOperational()) {
      // No locking an open scanner
      if (!S.locked && S.occupant) {
        S.locked = true;
        this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      } else {
        S.locked = false;
        this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
      }
    } else if (action === "refresh") this.playSound("terminal_type", 25, false);
    addFingerprint(this, user);
    return true;
  }

  /** clone_occupant(): straight from the body in the scanner */
  cloneOccupant(occupant: Atom | null) {
    const L = mobOrBrainmob(occupant);
    const dna = L instanceof Human ? getDNA(L) : null;
    if (!L || !dna) {
      this.scantemp = "<font class='bad'>Unable to locate valid genetic data.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
      return;
    }
    if (L instanceof Human && L.husked && this.scanner!.scanLevel < 2) {
      this.scantemp = "<font class='bad'>Subject's body is too damaged to scan properly.</font>";
      this.playSound("sound/machines/terminal_alert.ogg", 50, false);
      return;
    }
    if (L.hasTrait(Trait.BadDna)) {
      this.scantemp = "<font class='bad'>Subject's DNA is damaged beyond any hope of recovery.</font>";
      this.playSound("sound/machines/terminal_alert.ogg", 50, false);
      return;
    }
    const cloneSpecies = (L as Human).speciesId || pick(roundstartRaces()).id;
    const pod = this.getAvailablePod();
    // Nobody to clone, no pod, a busy pod or one full of gibs
    if (!this.pods.length) {
      this.temp = "<font class='bad'>No Clonepods detected.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else if (!pod) {
      this.temp = "<font class='bad'>No Clonepods available.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else if (pod.occupant) {
      this.temp = "<font class='bad'>Cloning cycle already in progress.</font>";
      this.playSound("sound/machines/terminal_prompt_deny.ogg", 50, false);
    } else {
      pod.growClone(L.realName, dna.uniIdentity, dna.mutationIndex, null, 0, cloneSpecies, (L as Human).features, (L as Human).faction, new Map(), null, [], false);
      this.temp = `${e(L.realName)} => <font class='good'>Cloning data sent to pod.</font>`;
      this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
    }
  }
}

/** grow_clone_from_record() */
export function growCloneFromRecord(pod: ClonePod, R: CloneRecord, empty: boolean) {
  const F = R.fields;
  return pod.growClone(F.name, F.UI, F.SE, F.mindref, F.last_death, F.mrace, F.features, F.factions, F.quirks, F.bank_account, F.traumas, empty);
}

registerType("/obj/machinery/clonepod", ClonePod);
registerType("/obj/machinery/computer/cloning", CloningConsole);
registerType("/obj/machinery/clonepod/experimental", ExperimentalClonePod);
registerType("/obj/machinery/computer/prototype_cloning", PrototypeCloningConsole);

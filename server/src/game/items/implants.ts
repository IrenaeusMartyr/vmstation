// Implants, from game/objects/items/implants: the implant itself (what goes in, what a second one of the kind does,
// the action button, the death and emote triggers), each kind of implant, the implanter, the implant case and the
// implant pad. Surgery's implant removal takes them out again
import { unbrainwash } from "../antag/brainwashing";
import { ReagentFlag } from "../reagents/reagent_flags";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import { TimerFlag } from "../../engine/datum";
import { registerType } from "../../engine/registry";
import type { Human } from "../mobs/human";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { Radio, type EncryptionKey } from "../radio";
import { Trait } from "../../engine/traits";
import { empulse, explosion } from "../explosion";
import { HeadRevolutionary, Revolutionary } from "../antag/revolution";
import { isCultist } from "../antag/cult";
import { addUplink, uplinkOf } from "../uplink/uplink";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { ActionCheck, ItemAction, type ActionItem } from "../action";
import { Storage } from "./storage";
import { CardboardBox } from "../objects/closets";
import { addBloodDNA, bloodOf } from "../forensics";
import { prompts } from "../input";
import { openUI, updateUIs, type UIHost } from "../ui";
import type { Movable } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import { playSoundLocal } from "../../engine/sound";

/** COMSIG_IMPLANT_OTHER's answers: what an implant already there does about a new one */
export enum ImplantOther {
  None = 0,
  StopImplanting = 1 << 0,
  DeleteNew = 1 << 1,
  DeleteOld = 1 << 2,
}

/** The path an implanter or case var (imp_type) names */
const typePath = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));

/** /obj/item/implant */
export class Implant extends Item implements ActionItem {
  override type = "/obj/item/implant";
  /** Has an action button: false for the "always on" kinds like the mindshield */
  activated: boolean | number = true;
  impIn: Living | null = null;
  itemColor: string | null = "b";
  allowMultiple = false;
  uses = -1;
  /** actions: the buttons the implant gives while it's in someone */
  readonly actions: ItemAction[] = [];

  override initialize() {
    super.initialize();
    this.actions.push(this.makeAction());
  }

  /** actions_types: /datum/action/item_action/hands_free/activate */
  protected makeAction(): ItemAction {
    const A = new ItemAction(this);
    A.name = "Activate";
    A.checkFlags = ActionCheck.Conscious;
    return A;
  }

  /** trigger(): an emote the host made */
  trigger(_emote: string, _source: Living): void {}

  /** activate(): COMSIG_IMPLANT_ACTIVATED, then whatever the kind of implant does */
  activate(_cause?: unknown): void {}

  uiActionClick(_user: Mob, _action: ItemAction): void {
    this.activate("action_button");
  }

  /** can_be_implanted_in(): for human-only and other special requirements */
  canBeImplantedIn(_target: Living): boolean {
    return true;
  }

  /** COMSIG_IMPLANT_IMPLANTING: before anything is checked */
  protected implanting(_user: Mob | null): void {}

  /** COMSIG_IMPLANT_OTHER: this implant, already in the host, about a new one going in */
  otherImplant(_newImplant: Implant): ImplantOther {
    return ImplantOther.None;
  }

  /**
   * implant(): true if the implant went in (or was absorbed into one already there), false if there's no room for it.
   * Another of the kind tops up the first's uses, to twice what it started with, unless the kind allows several
   */
  implant(target: Living, user: Mob | null = null, _silent = false, force = false): boolean {
    this.implanting(user);
    if (!force && (!target.canBeImplanted() || !this.canBeImplantedIn(target))) return false;
    for (const impE of [...target.implants]) {
      const flags = impE.otherImplant(this);
      if (flags & ImplantOther.DeleteNew) {
        this.qdel();
        return true;
      }
      if (flags & ImplantOther.DeleteOld) {
        impE.qdel();
        continue;
      }
      if (flags & ImplantOther.StopImplanting) return false;
      if (impE.isType(this.type) && !this.allowMultiple) {
        const initialUses = Number(initial(impE.type, "uses") ?? -1);
        if (impE.uses < initialUses * 2) {
          if (this.uses === -1) impE.uses = -1;
          else impE.uses = Math.min(impE.uses + this.uses, initialUses * 2);
          this.qdel();
          return true;
        }
        return false;
      }
    }
    this.forceMove(target);
    this.impIn = target;
    target.implants.push(this);
    if (this.activated) for (const A of this.actions) A.grant(target);
    target.updateHud();
    if (user) log(LogCategory.Attack, `${keyName(user)} implanted ${keyName(target)} with a ${this.name}`);
    return true;
  }

  /** removed(): out of the host. The buttons are granted to them again rather than taken away, as the original did */
  removed(source: Living, _silent = false, _special = 0): boolean {
    this.forceMove(null);
    this.impIn = null;
    source.implants = source.implants.filter((I) => I !== this);
    for (const A of this.actions) A.grant(source);
    source.updateHud();
    return true;
  }

  override destroy() {
    if (this.impIn) this.removed(this.impIn);
    for (const A of this.actions.splice(0)) A.qdel();
    super.destroy();
  }

  /** get_data(): what the implant pad shows */
  getData(): string {
    return "No information available";
  }
}

/** /obj/item/implant/mindshield */
export class MindshieldImplant extends Implant {
  override type = "/obj/item/implant/mindshield";
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Nanotrasen Employee Management Implant<BR>
				<b>Life:</b> Ten years.<BR>
				<b>Important Notes:</b> Personnel injected with this device are much more resistant to brainwashing.<BR>
				<HR>
				<b>Implant Details:</b><BR>
				<b>Function:</b> Contains a small pod of nanobots that protects the host's mental functions from manipulation.<BR>
				<b>Special Features:</b> Will prevent and cure most forms of brainwashing.<BR>
				<b>Integrity:</b> Implant will last so long as the nanobots are inside the bloodstream.`;
  }
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    if (!super.implant(target, user, silent, force)) return false;
    const mind = target.mind;
    if (!mind) {
      target.traits.add(Trait.Mindshield, "implant");
      target.updateHud();
      return true;
    }
    unbrainwash(target);
    if (mind.hasAntagDatum(HeadRevolutionary) || mind.unconvertable) {
      if (!silent) target.visibleMessage(`<span class='warning'>${e(target.name)} seems to resist the implant!</span>`, "<span class='warning'>You feel something interfering with your mental conditioning, but you resist it!</span>");
      this.removed(target, true);
      // The implant is still used
      this.qdel();
      return true;
    }
    mind.hasAntagDatum(Revolutionary)?.removeRevolutionary(false, user);
    if (!silent) {
      if (isCultist(target)) target.toChat("<span class='warning'>You feel something interfering with your mental conditioning, but you resist it!</span>");
      else target.toChat("<span class='notice'>You feel a sense of peace and security. You are now protected from brainwashing.</span>");
    }
    target.traits.add(Trait.Mindshield, "implant");
    target.updateHud();
    return true;
  }
  override removed(target: Living, silent = false, special = 0): boolean {
    if (!super.removed(target, silent, special)) return false;
    target.traits.delete(Trait.Mindshield, "implant");
    target.updateHud();
    if (target.stat !== Stat.Dead && !silent) target.toChat("<span class='boldnotice'>Your mind suddenly feels terribly vulnerable. You are no longer safe from brainwashing.</span>");
    return true;
  }
}

/** GLOB.tracked_implants: what the prisoner management console and the teleporters can find */
export const trackedImplants = new Set<TrackingImplant>();
/** /obj/item/implant/tracking */
export class TrackingImplant extends Implant {
  override type = "/obj/item/implant/tracking";
  /** For how many milliseconds after the host's death the implant works */
  lifespanPostmortem = 600000;
  /** Implantees act as teleporter beacons */
  allowTeleport = true;
  /** Its host has been dead for too long */
  expired(host: Living): boolean {
    return host.stat === Stat.Dead && world.time - host.timeOfDeath > this.lifespanPostmortem;
  }
  override initialize() {
    super.initialize();
    trackedImplants.add(this);
  }
  override destroy() {
    super.destroy();
    trackedImplants.delete(this);
  }
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Tracking Beacon<BR>
				<b>Life:</b> 10 minutes after death of host.<BR>
				<b>Important Notes:</b> Implant also works as a teleporter beacon.<BR>
				<HR>
				<b>Implant Details:</b> <BR>
				<b>Function:</b> Continuously transmits low power signal. Useful for tracking.<BR>
				<b>Special Features:</b><BR>
				<i>Neuro-Safe</i>- Specialized shell absorbs excess voltages self-destructing the chip if
				a malfunction occurs thereby securing safety of subject. The implant will melt and
				disintegrate into bio-safe elements.<BR>
				<b>Integrity:</b> Gradient creates slight risk of being overcharged and frying the
				circuitry. As a result neurotoxins can cause massive damage.`;
  }
}
/** /obj/item/implant/tracking/c38: the TRAC bullet's, which runs down after a few minutes */
export class TracImplant extends TrackingImplant {
  override type = "/obj/item/implant/tracking/c38";
  lifespan = 300000;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), this.lifespan);
  }
}

/** GLOB.tracked_chem_implants */
export const trackedChemImplants = new Set<ChemImplant>();
/** /obj/item/implant/chem: fifty units, let out by the prisoner console or the host's death */
export class ChemImplant extends Implant {
  override type = "/obj/item/implant/chem";
  reagents = new Reagents(50, this, ReagentFlag.OpenContainer);
  override initialize() {
    super.initialize();
    trackedChemImplants.add(this);
  }
  override destroy() {
    trackedChemImplants.delete(this);
    super.destroy();
  }
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Robust Corp MJ-420 Prisoner Management Implant<BR>
				<b>Life:</b> Deactivates upon death but remains within the body.<BR>
				<b>Important Notes: Due to the system functioning off of nutrients in the implanted subject's body, the subject<BR>
				will suffer from an increased appetite.</B><BR>
				<HR>
				<b>Implant Details:</b><BR>
				<b>Function:</b> Contains a small capsule that can contain various chemicals. Upon receiving a specially encoded signal<BR>
				the implant releases the chemicals directly into the blood stream.<BR>
				<b>Special Features:</b>
				<i>Micro-Capsule</i>- Can be loaded with any sort of chemical agent via the common syringe and can hold 50 units.<BR>
				Can only be loaded while still in its original case.<BR>
				<b>Integrity:</b> Implant will last so long as the subject is alive.`;
  }
  override trigger(emote: string, source: Living) {
    if (emote !== "deathgasp") return;
    if (source instanceof Living && source.stat !== Stat.Dead) return;
    this.activate(this.reagents.total);
  }
  /** activate(): "action_button" lets out everything, a number that many units */
  override activate(cause?: unknown) {
    super.activate(cause);
    const R = this.impIn;
    if (!cause || !R) return;
    const injectamount = cause === "action_button" ? this.reagents.total : Number(cause);
    // trans_to(): only a carbon has reagents to take it
    if (R instanceof Carbon) this.reagents.transferTo(R.reagents, injectamount);
    R.toChat("<span class='italics'>You hear a faint beep.</span>");
    if (!this.reagents.total) {
      R.toChat("<span class='italics'>You hear a faint click from your chest.</span>");
      this.qdel();
    }
  }
}

/** /obj/item/implant/explosive: the microbomb, set off by its button or the host's death */
export class ExplosiveImplant extends Implant {
  override type = "/obj/item/implant/explosive";
  weak = 2;
  medium = 0.8;
  heavy = 0.4;
  delay = 700;
  /** The DOUWANNABLOWUP window is open */
  popup = false;
  active = false;
  protected override makeAction(): ItemAction {
    // explosive_implant: always available
    const A = new ItemAction(this);
    A.name = "Activate Explosive Implant";
    A.checkFlags = ActionCheck.None;
    return A;
  }
  override onMobDeath(_L: Mob, _gibbed: boolean) {
    void this.activate("death");
  }
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Robust Corp RX-78 Employee Management Implant<BR>
				<b>Life:</b> Activates upon death.<BR>
				<b>Important Notes:</b> Explodes<BR>
				<HR>
				<b>Implant Details:</b><BR>
				<b>Function:</b> Contains a compact, electrically detonated explosive that detonates upon receiving a specially encoded signal or upon host death.<BR>
				<b>Special Features:</b> Explodes<BR>
				`;
  }
  override async activate(cause?: unknown) {
    super.activate(cause);
    if (!cause || !this.impIn || this.active) return;
    // A second press while the confirmation is still open goes off without asking
    if (cause === "action_button" && !this.popup) {
      this.popup = true;
      const response = await prompts.alert(this.impIn, `Are you sure you want to activate your ${this.name}? This will cause you to explode!`, `${this.name} Confirmation`, ["Yes", "No"]);
      this.popup = false;
      if (response !== "Yes") return;
    }
    if (!this.impIn || this.active || this.destroyed) return;
    this.heavy = Math.floor(this.heavy);
    this.medium = Math.floor(this.medium);
    this.weak = Math.floor(this.weak);
    this.impIn.toChat(`<span class='notice'>You activate your ${e(this.name)}.</span>`);
    this.active = true;
    const boomturf = this.impIn.getTurf();
    messageAdminsHtml(`${e(keyName(this.impIn))} has activated their ${e(this.name)} at ${boomturf ? `${boomturf.x}, ${boomturf.y}, ${boomturf.z}` : "nullspace"}, with cause of ${e(String(cause))}.`);
    // If the delay is short, just blow up already
    if (this.delay <= 700) {
      this.detonate();
      return;
    }
    await this.timedExplosion();
  }
  private detonate() {
    explosion(this, this.heavy, this.medium, this.weak, this.weak, true, false, this.weak);
    this.impIn?.gib();
    this.qdel();
  }
  /** timed_explosion(): four beeps, a quarter of the delay apart */
  private async timedExplosion() {
    const sleep = (ms: number) => new Promise<void>((r) => this.addTimer(r, ms));
    const host = this.impIn!;
    host.visibleMessage(`<span class='warning'>${e(host.name)} starts beeping ominously!</span>`);
    const beep = () => (this.loc ?? host).playSound("sound/items/timer.ogg", 30, false);
    beep();
    await sleep(this.delay * 0.25);
    if (this.impIn && !this.impIn.stat) {
      this.impIn.visibleMessage(`<span class='warning'>${e(this.impIn.name)} doubles over in pain!</span>`);
      this.impIn.paralyze(14000);
    }
    beep();
    await sleep(this.delay * 0.25);
    beep();
    await sleep(this.delay * 0.25);
    beep();
    await sleep(this.delay * 0.25);
    this.detonate();
  }
  /** A second microbomb adds its yield and delay to the first */
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    const existing = target.implants.find((X): X is ExplosiveImplant => X.isType(this.type));
    if (existing) {
      existing.heavy += this.heavy;
      existing.medium += this.medium;
      existing.weak += this.weak;
      existing.delay += this.delay;
      this.qdel();
      return true;
    }
    return super.implant(target, user, silent, force);
  }
}
/** /obj/item/implant/explosive/macro: won't go in beside another, but swallows a microbomb that's there */
export class MacrobombImplant extends ExplosiveImplant {
  override type = "/obj/item/implant/explosive/macro";
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    if (target.implants.some((X) => X.isType(this.type))) return false;
    const imp = target.implants.find((Y): Y is ExplosiveImplant => Y instanceof ExplosiveImplant);
    if (imp) {
      this.heavy += imp.heavy;
      this.medium += imp.medium;
      this.weak += imp.weak;
      this.delay += imp.delay;
      imp.qdel();
    }
    return super.implant(target, user, silent, force);
  }
}

/** /obj/item/implant/freedom: slips the cuffs */
export class FreedomImplant extends Implant {
  override type = "/obj/item/implant/freedom";
  override itemColor = "r";
  override activate(cause?: unknown) {
    super.activate(cause);
    this.uses--;
    this.impIn?.toChat("You feel a faint click.");
    if (this.impIn instanceof Carbon) this.impIn.uncuff();
    if (!this.uses) this.qdel();
  }
  override getData() {
    return `
<b>Implant Specifications:</b><BR>
<b>Name:</b> Freedom Beacon<BR>
<b>Life:</b> optimum 5 uses<BR>
<b>Important Notes:</b> <font color='red'>Illegal</font><BR>
<HR>
<b>Implant Details:</b> <BR>
<b>Function:</b> Transmits a specialized cluster of signals to override handcuff locking
mechanisms<BR>
<b>Special Features:</b><BR>
<i>Neuro-Scan</i>- Analyzes certain shadow signals in the nervous system<BR>
<HR>
No Implant Specifics`;
  }
}

/** /obj/item/implant/adrenalin: up from any stun, three times */
export class AdrenalImplant extends Implant {
  override type = "/obj/item/implant/adrenalin";
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Cybersun Industries Adrenaline Implant<BR>
				<b>Life:</b> Five days.<BR>
				<b>Important Notes:</b> <font color='red'>Illegal</font><BR>
				<HR>
				<b>Implant Details:</b> Subjects injected with implant can activate an injection of medical cocktails.<BR>
				<b>Function:</b> Removes stuns, increases speed, and has a mild healing effect.<BR>
				<b>Integrity:</b> Implant can only be used three times before reserves are depleted.`;
  }
  override activate(cause?: unknown) {
    super.activate(cause);
    this.uses--;
    const L = this.impIn;
    if (!L) return;
    L.toChat("<span class='notice'>You feel a sudden surge of energy!</span>");
    L.setStun(0);
    L.setKnockdown(0);
    L.setUnconscious(0);
    L.setParalyzed(0);
    L.setImmobilized(0);
    L.adjustStaminaLoss(-75);
    L.setResting(false);
    L.updateMobility();
    // Only carbons have reagents: on anything else the original stopped here, the implant not yet used up
    if (!(L instanceof Carbon)) return;
    L.reagents.add("/datum/reagent/medicine/synaptizine", 10);
    L.reagents.add("/datum/reagent/medicine/omnizine", 10);
    L.reagents.add("/datum/reagent/medicine/stimulants", 10);
    if (!this.uses) this.qdel();
  }
}

/** /obj/item/implant/emp */
export class EmpImplant extends Implant {
  override type = "/obj/item/implant/emp";
  override activate(cause?: unknown) {
    super.activate(cause);
    this.uses--;
    empulse(this.impIn, 3, 5);
    if (!this.uses) this.qdel();
  }
}

/** /obj/item/implant/health: the damage readout the cloning console shows */
export class HealthImplant extends Implant {
  override type = "/obj/item/implant/health";
  healthstring = "";
  /** sensehealth() */
  senseHealth(): string {
    const L = this.impIn;
    if (!L) return "ERROR";
    this.healthstring = `<small>Oxygen Deprivation Damage => ${Math.round(L.oxyLoss)}<br />Fire Damage => ${Math.floor(L.getFireLoss())}<br />Toxin Damage => ${Math.round(L.toxLoss)}<br />Brute Force Damage => ${Math.floor(L.getBruteLoss())}</small>`;
    if (!this.healthstring) this.healthstring = "ERROR";
    return this.healthstring;
  }
}

/** The internal radio implant on its host: living/radio() talks into it before anything else */
export interface InternalRadio {
  radio: Radio;
}
/** /obj/item/implant/radio: an internal headset that needs no ears */
export class RadioImplant extends Implant implements InternalRadio {
  override type = "/obj/item/implant/radio";
  radio!: Radio;
  radioKey: unknown = null;
  subspaceTransmission = false;
  override initialize() {
    super.initialize();
    const radio = world.spawn<Radio>("/obj/item/radio", this);
    radio.name = "internal radio";
    radio.subspaceTransmission = this.subspaceTransmission;
    radio.canhearRange = 0;
    const key = typePath(this.radioKey);
    if (key) radio.keyslot = world.spawn<EncryptionKey>(key, null);
    radio.recalculateChannels();
    this.radio = radio;
  }
  override activate(cause?: unknown) {
    super.activate(cause);
    if (this.impIn) openUI(this.impIn, this.radio);
  }
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Internal Radio Implant<BR>
				<b>Life:</b> 24 hours<BR>
				<b>Implant Details:</b> Allows user to use an internal radio, useful if user expects equipment loss, or cannot equip conventional radios.`;
  }
}

/** /obj/item/implant/uplink: an uplink under the skin, opened with the implant's button */
export class UplinkImplant extends Implant {
  override type = "/obj/item/implant/uplink";
  startingTc = 0;
  override initialize() {
    super.initialize();
    addUplink(this, { lockable: true, enabled: false, startingTc: this.startingTc });
  }
  /** implanting(): the uplink is the implanter's */
  protected override implanting(user: Mob | null) {
    uplinkOf(this)?.implanting(user);
  }
  /** old_implant() and new_implant(): a new uplink implant pours its telecrystals into this one */
  override otherImplant(newImplant: Implant): ImplantOther {
    const mine = uplinkOf(this);
    const theirs = uplinkOf(newImplant);
    if (!mine || !theirs) return ImplantOther.None;
    mine.absorbImplant(theirs);
    return ImplantOther.DeleteNew;
  }
  override activate(cause?: unknown) {
    super.activate(cause);
    uplinkOf(this)?.implantActivated(this.impIn);
  }
}

/** /datum/component/storage/concrete/implant: the bluespace pocket */
const POCKET = { maxWClass: WEIGHT_CLASS_NORMAL, maxCombinedWClass: 6, maxItems: 2 };
/** /obj/item/implant/storage: two items in a bluespace pocket, more with each implant added */
export class StorageImplant extends Implant {
  override type = "/obj/item/implant/storage";
  override itemColor = "r";
  maxSlotStacking = 4;
  pocket: Storage | null = null;
  /** AddComponent(/datum/component/storage/concrete/implant): a new pocket, or a bigger one */
  addPocket() {
    if (this.pocket) {
      this.pocket.maxCombinedWClass += POCKET.maxCombinedWClass;
      this.pocket.storageSlots += POCKET.maxItems;
      return;
    }
    const STR = world.spawn<Storage>("/obj/item/storage", this);
    STR.name = this.name;
    STR.maxWClass = POCKET.maxWClass;
    STR.maxCombinedWClass = POCKET.maxCombinedWClass;
    STR.storageSlots = POCKET.maxItems;
    STR.cantHold = ["/obj/item/disk/nuclear"];
    STR.silentStorage = true;
    STR.allowBigNesting = true;
    this.pocket = STR;
  }
  override activate(cause?: unknown) {
    super.activate(cause);
    if (this.impIn) this.pocket?.openStorage(this.impIn, true);
  }
  override removed(source: Living, silent = false, special = 0): boolean {
    const lostimplant = this.pocket;
    if (!special && lostimplant) {
      const blood = bloodOf(source);
      for (const I of lostimplant.contents) addBloodDNA(I, blood);
      const T = source.getTurf();
      for (const I of [...lostimplant.contents]) I.forceMove(T);
      source.visibleMessage(`<span class='warning'>A bluespace pocket opens around ${e(this.name)} as it exits ${e(source.name)}, spewing out its contents and rupturing the surrounding tissue!</span>`);
      source.applyDamage(20, "brute", "chest");
      lostimplant.qdel();
      this.pocket = null;
    }
    return super.removed(source, silent, special);
  }
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    const impE = target.implants.find((X): X is StorageImplant => X.isType(this.type));
    if (impE) {
      const STR = impE.pocket;
      if (!STR || STR.storageSlots < this.maxSlotStacking) {
        impE.addPocket();
        this.qdel();
        return true;
      }
      return false;
    }
    this.addPocket();
    return super.implant(target, user, silent, force);
  }
}

/** /obj/structure/closet/cardboard/agent: the S3 implant's box, unseen until something walks into it */
export class AgentBox extends CardboardBox {
  override type = "/obj/structure/closet/cardboard/agent";
  override initialize() {
    super.initialize();
    this.goInvisible();
  }
  /** go_invisible(): animate(alpha = 0, time = 20) */
  private goInvisible() {
    const steps = 4;
    const from = this.alpha;
    for (let i = 1; i <= steps; i++) this.addTimer(() => (this.alpha = Math.round(from * (1 - i / steps))), (20 * i) / steps);
  }
  override open(user: Atom | null = null): boolean {
    const opened = super.open(user);
    this.qdel();
    return opened;
  }
  reveal() {
    this.alpha = 255;
    this.addTimer(() => this.goInvisible(), 1000, TimerFlag.Override | TimerFlag.Unique, "go_invisible");
  }
  override bump(thing: Atom): boolean {
    const bumped = super.bump(thing);
    if (thing instanceof Living) this.reveal();
    return bumped;
  }
  override bumpedBy(thing: Movable) {
    super.bumpedBy(thing);
    if (thing instanceof Living) this.reveal();
  }
}
/** /datum/action/item_action/agent_box: into the box, or out of it */
class AgentBoxAction extends ItemAction {
  override name = "Deploy Box";
  override desc = "Find inner peace, here, in the box.";
  override checkFlags = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;
  override backgroundIconState = "bg_agent";
  /** The world.time of the last deploy; the next waits ten seconds */
  cooldown = 0;
  constructor(target: ActionItem) {
    super(target);
    this.iconIcon = "icons/mob/actions/actions_items";
    this.buttonIconState = "deploy_box";
  }
  override trigger(): boolean {
    if (!super.trigger()) return false;
    const owner = this.owner as Living;
    if (owner.loc instanceof AgentBox) {
      const box = owner.loc;
      playSoundLocal(owner, null, "sound/misc/box_deploy.ogg", 50, true);
      box.open(owner);
      return true;
    }
    // Box closing from here on out. Not out of mechs or welded closets
    if (!owner.loc?.isType("/turf")) {
      owner.toChat("<span class = 'notice'>You need more space to activate this implant.</span>");
      return true;
    }
    if (this.cooldown < world.time - 10000) {
      const box = world.spawn<AgentBox>("/obj/structure/closet/cardboard/agent", owner.loc);
      owner.forceMove(box);
      this.cooldown = world.time;
      playSoundLocal(owner, null, "sound/misc/box_deploy.ogg", 50, true);
    }
    return true;
  }
}
/** /obj/item/implant/stealth: the S3 implant */
export class StealthImplant extends Implant {
  override type = "/obj/item/implant/stealth";
  protected override makeAction(): ItemAction {
    return new AgentBoxAction(this);
  }
}

/** /obj/item/implant/weapons_auth: lets the host fire implant-locked guns */
export class WeaponsAuthImplant extends Implant {
  override type = "/obj/item/implant/weapons_auth";
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Firearms Authentication Implant<BR>
				<b>Life:</b> 4 hours after death of host<BR>
				<b>Implant Details:</b> <BR>
				<b>Function:</b> Allows operation of implant-locked weaponry, preventing equipment from falling into enemy hands.`;
  }
}
/** /obj/item/implant/sad_trombone */
export class SadTromboneImplant extends Implant {
  override type = "/obj/item/implant/sad_trombone";
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Honk Co. Sad Trombone Implant<BR>
				<b>Life:</b> Activates upon death.<BR>
				`;
  }
  override trigger(emote: string) {
    if (emote === "deathgasp") this.loc?.playSound("sound/misc/sadtrombone.ogg", 50, false);
  }
}
/** /obj/item/implant/exile: the gateway won't take the host home */
export class ExileImplant extends Implant {
  override type = "/obj/item/implant/exile";
  override getData() {
    return `<b>Implant Specifications:</b><BR>
				<b>Name:</b> Nanotrasen Employee Exile Implant<BR>
				<b>Implant Details:</b> The onboard gateway system has been modified to reject entry by individuals containing this implant<BR>`;
  }
}

/** Implanters and cases take a label from a pen: true when the label was set or cleared */
async function penLabel(target: Item, user: Mob, pen: Item, illegible: string, label: (t: string) => string, unlabelled: string) {
  if (!user.isLiterate()) {
    user.toChat(`<span class='notice'>${illegible}</span>`);
    return;
  }
  const raw = await prompts.text(user, target.name, "What would you like the label to be?", 1024);
  if (user.getActiveHeld() !== pen) return;
  if (user.incapacitated() || !(user.adjacent(target) || user.holds(target))) return;
  const t = e(raw ?? "").trim();
  target.name = t ? label(t) : unlabelled;
}

/** /obj/item/implanter */
export class Implanter extends Item {
  override type = "/obj/item/implanter";
  imp: Item | null = null;
  impType: unknown = null;
  override initialize() {
    super.initialize();
    const path = typePath(this.impType);
    if (path) this.imp = world.spawn<Item>(path, this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.imp ? "implanter1" : "implanter0";
  }
  override async attack(M: Mob, user: Mob) {
    if (!(M instanceof Living) || !this.imp) return;
    if (M !== user) M.visibleMessage(`<span class='warning'>${e(user.name)} is attempting to implant ${e(M.name)}.</span>`);
    if (!M.getTurf() || (M !== user && !(await user.doMob(M, 5000)))) return;
    const imp = this.imp;
    // The internal GPS's implanter holds no implant at all, and implants nothing
    if (this.destroyed || !(imp instanceof Implant)) return;
    if (imp.implant(M, user)) {
      if (M === user) user.toChat("<span class='notice'>You implant yourself.</span>");
      else M.visibleMessage(`${e(user.name)} has implanted ${e(M.name)}.`, `<span class='notice'>${e(user.name)} implants you.</span>`);
      this.imp = null;
      this.updateIcon();
    } else user.toChat(`<span class='warning'>${e(this.name)} fails to implant ${e(M.name)}.</span>`);
  }
  override attackBy(W: Item, user: Mob) {
    if (!W.isType("/obj/item/pen")) return super.attackBy(W, user);
    void penLabel(this, user, W, `You prod at ${e(this.name)} with ${e(W.name)}!`, (t) => `implanter (${t})`, "implanter");
    return true;
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.imp) {
      this.imp = null;
      this.updateIcon();
    }
  }
}

/** /obj/item/implantcase */
export class ImplantCase extends Item {
  override type = "/obj/item/implantcase";
  imp: Implant | null = null;
  impType: unknown = null;
  /** The implant's reagents, so a syringe can fill a chem implant through the glass */
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    const path = typePath(this.impType);
    if (path) this.imp = world.spawn<Implant>(path, this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.imp ? `implantcase-${this.imp.itemColor}` : "implantcase-0";
    this.reagents = (this.imp as Implant & { reagents?: Reagents } | null)?.reagents ?? null;
  }
  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/pen")) {
      void penLabel(this, user, W, `You scribble illegibly on the side of ${e(this.name)}!`, (t) => `implant case - '${t}'`, "implant case");
      return true;
    }
    if (W instanceof Implanter) {
      const I = W;
      if (I.imp) {
        if (this.imp || (I.imp as Implant).impIn) return true;
        const moving = I.imp as Implant;
        moving.forceMove(this);
        this.imp = moving;
        I.imp = null;
        this.updateIcon();
        I.updateIcon();
      } else {
        if (this.imp) {
          const moving = this.imp;
          moving.forceMove(I);
          I.imp = moving;
          this.imp = null;
          this.updateIcon();
        }
        I.updateIcon();
      }
      return true;
    }
    return super.attackBy(W, user);
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.imp) {
      this.imp = null;
      this.updateIcon();
    }
  }
}
/** /obj/item/implantcase/chem: a syringe fills the implant inside */
export class ChemImplantCase extends ImplantCase {
  override type = "/obj/item/implantcase/chem";
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W.isType("/obj/item/reagent_containers/syringe") && this.imp) {
      void W.afterAttack(this.imp, user, true, params);
      return true;
    }
    return super.attackBy(W, user);
  }
}

/** /obj/item/implantpad: reads the implant in the case put into it */
export class ImplantPad extends Item implements UIHost {
  override type = "/obj/item/implantpad";
  case: ImplantCase | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  override updateIconState() {
    this.iconState = `implantpad-${this.case && !this.case.destroyed ? 1 : 0}`;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user.holds(this)) {
      out.push(`It ${this.case ? `contains ${e(this.case.name)}` : "is currently empty"}.`);
      if (this.case) out.push(`<span class='info'>Alt-click to remove ${e(this.case.name)}.</span>`);
    } else if (this.case) out.push("<span class='warning'>There seems to be something inside it, but you can't quite tell what from here...</span>");
    return out;
  }
  /** handle_atom_del() */
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.case && thing.destroyed) {
      this.case = null;
      this.updateIcon();
      updateUIs(this);
    }
  }
  override altClick(user: Mob) {
    if (!this.uiCanUse(user)) return false;
    if (!this.case) {
      user.toChat(`<span class='warning'>There's no implant to remove from ${e(this.name)}.</span>`);
      return true;
    }
    const C = this.case;
    this.case = null;
    user.putInHands(C);
    updateUIs(this);
    this.updateIcon();
    return true;
  }
  override attackBy(C: Item, user: Mob) {
    if (C instanceof ImplantCase && !this.case) {
      if (!user.transferItemTo(C, this)) return true;
      this.case = C;
      updateUIs(this);
      this.updateIcon();
      return true;
    }
    return super.attackBy(C, user);
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  /** canUseTopic(BE_CLOSE, FALSE, NO_TK) */
  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user.adjacent(this) || user.holds(this));
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    let dat = "<B>Implant Mini-Computer:</B><HR>";
    if (this.case) {
      if (this.case.imp) dat += this.case.imp.getData();
      else dat += "The implant casing is empty.";
    } else dat += "Please insert an implant casing!";
    return { html: dat };
  }
  uiAct() {
    return false;
  }
}

/** Outfits' implants, put in quietly on equip */
world.events.on("outfitImplants", (h: Human, paths: string[]) => {
  for (const p of paths) world.spawn<Implant>(p, h).implant(h, null, true);
});

registerType("/obj/item/implant", Implant);
registerType("/obj/item/implant/mindshield", MindshieldImplant);
registerType("/obj/item/implant/tracking", TrackingImplant);
registerType("/obj/item/implant/tracking/c38", TracImplant);
registerType("/obj/item/implant/chem", ChemImplant);
registerType("/obj/item/implant/explosive", ExplosiveImplant);
registerType("/obj/item/implant/explosive/macro", MacrobombImplant);
registerType("/obj/item/implant/freedom", FreedomImplant);
registerType("/obj/item/implant/adrenalin", AdrenalImplant);
registerType("/obj/item/implant/emp", EmpImplant);
registerType("/obj/item/implant/uplink", UplinkImplant);
registerType("/obj/item/implant/radio", RadioImplant);
registerType("/obj/item/implant/storage", StorageImplant);
registerType("/obj/item/implant/stealth", StealthImplant);
registerType("/obj/item/implant/weapons_auth", WeaponsAuthImplant);
registerType("/obj/item/implant/sad_trombone", SadTromboneImplant);
registerType("/obj/item/implant/exile", ExileImplant);
registerType("/obj/item/implant/health", HealthImplant);
registerType("/obj/structure/closet/cardboard/agent", AgentBox);
registerType("/obj/item/implanter", Implanter);
registerType("/obj/item/implantcase", ImplantCase);
registerType("/obj/item/implantcase/chem", ChemImplantCase);
registerType("/obj/item/implantpad", ImplantPad);

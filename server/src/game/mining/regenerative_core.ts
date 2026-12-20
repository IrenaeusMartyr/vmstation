// Regenerative cores (modules/mining/equipment/regenerative_core.dm): the hivelord's core and the legion's soul, and
// the hivelord stabilizer. Smear a core on someone and it holds them together; it rots in four minutes unless
// stabilized or implanted, and implanted it revives its owner fully once they fall into crit (or when used).
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { escapeHtml, type Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { ActionCheck, ItemAction } from "../action";
import { SSblackbox, FeedbackType } from "../blackbox";
import { Organ } from "../medical/organs";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { addMoodEvent } from "../mood";
import { pThem } from "../util";
import { applyStatus } from "../status_effects";
import type { Overlay } from "@vmstation/shared";

const e = escapeHtml;

/** STATUS_EFFECT_REGENERATIVE_CORE */
const STATUS_EFFECT_REGENERATIVE_CORE = "Regenerative Core";

// ---- the hivelord stabilizer ----

/** /obj/item/hivelordstabilizer: inject it into a core so it never goes inert */
export class HivelordStabilizer extends Item {
  override type = "/obj/item/hivelordstabilizer";
  override afterAttack(M: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(M, user, proximity, params);
    if (!(M instanceof RegenerativeCore)) {
      user.toChat("<span class='warning'>The stabilizer only works on certain types of monster organs, generally regenerative in nature.</span>");
      return;
    }
    M.preserve();
    user.toChat(`<span class='notice'>You inject the ${e(M.name)} with the stabilizer. It will no longer go inert.</span>`);
    this.qdel();
  }
}

// ---- the cores ----

/** /datum/action/item_action/organ_action/use: "Use [the organ]", only while it's in someone */
class OrganUseAction extends ItemAction {
  override checkFlags = ActionCheck.Conscious;
  constructor(readonly organ: RegenerativeCore) {
    super(organ);
    this.name = `Use ${organ.name}`;
  }
  override isAvailable(): boolean {
    if (!this.organ.owner) return false;
    return super.isAvailable();
  }
}

/** /obj/item/organ/regenerative_core */
export class RegenerativeCore extends Organ {
  override type = "/obj/item/organ/regenerative_core";
  override slot = "hivecore";
  inert = false;
  preserved = false;
  private readonly action = new OrganUseAction(this);

  override initialize() {
    super.initialize();
    this.addTimer(() => this.inertCheck(), 240000);
    if (this.isType("/obj/item/organ/regenerative_core/legion")) this.updateIcon();
  }

  /** inert_check() */
  private inertCheck() {
    if (!this.preserved) this.goInert();
  }

  /** preserved() */
  preserve(implanted = false) {
    this.inert = false;
    this.preserved = true;
    this.updateIcon();
    this.desc = this.isType("/obj/item/organ/regenerative_core/legion")
      ? `${this.name} has been stabilized. It is preserved, allowing you to use it to heal completely without danger of decay.`
      : "All that remains of a hivelord. It is preserved, allowing you to use it to heal completely without danger of decay.";
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, implanted ? "implanted" : "stabilizer"]);
  }

  /** go_inert() */
  goInert() {
    this.inert = true;
    this.name = "decayed regenerative core";
    this.desc = "All that remains of a hivelord. It has decayed, and is completely useless.";
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "inert"]);
    this.updateIcon();
    if (this.isType("/obj/item/organ/regenerative_core/legion")) this.desc = `${this.name} has become inert. It has decayed, and is completely useless.`;
  }

  /** update_icon(): every core, the hivelord's too, is drawn as the legion's soul */
  override updateIconState() {
    this.iconState = this.inert ? "legion_soul_inert" : "legion_soul";
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.inert && !this.preserved) o.push({ icon: this.icon, state: "legion_soul_crackle" });
    return o;
  }
  override updateIcon() {
    super.updateIcon();
    this.action.updateButtonIcon();
  }

  /** ui_action_click() */
  uiActionClick() {
    const owner = this.owner;
    if (this.inert) owner?.toChat(`<span class='notice'>${e(this.name)} breaks down as it tries to activate.</span>`);
    else owner?.revive(true);
    this.qdel();
  }

  /** on_life() */
  override onLife() {
    super.onLife();
    if (this.owner && this.owner.health <= this.owner.critThreshold) this.uiActionClick();
  }

  /** applyto(): handles applying the core, logging and status/mood events */
  applyTo(target: Atom, user: Mob) {
    if (!(target instanceof Human)) return;
    const H = target;
    if (this.inert) return void user.toChat(`<span class='notice'>${e(this.name)} has decayed and can no longer be used to heal.</span>`);
    if (H.stat === Stat.Dead) return void user.toChat(`<span class='notice'>${e(this.name)} is useless on the dead.</span>`);
    if (H !== user) {
      H.visibleMessage(`${e(user.name)} forces ${e(H.name)} to apply ${e(this.name)}... Black tendrils entangle and reinforce ${pThem(H)}!`);
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "used", "other"]);
    } else {
      user.toChat(`<span class='notice'>You start to smear ${e(this.name)} on yourself. Disgusting tendrils hold you together and allow you to keep moving, but for how long?</span>`);
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "used", "self"]);
    }
    applyStatus(H, STATUS_EFFECT_REGENERATIVE_CORE);
    addMoodEvent(H, "core", "/datum/mood_event/healsbadman"); // Now THIS is a miner buff (fixed - nerf)
    this.qdel();
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (proximity) this.applyTo(target, user);
  }

  override attackSelf(user: Mob) {
    if (user instanceof Living && user.canUseTopic(this, true, false, true)) this.applyTo(user, user);
  }

  /** Insert(): implanted, it's preserved */
  override onInsert(M: Carbon) {
    super.onInsert(M);
    this.action.grant(M);
    if (!this.preserved && !this.inert) {
      this.preserve(true);
      this.owner?.visibleMessage(`<span class='notice'>${e(this.name)} stabilizes as it's inserted.</span>`);
    }
  }

  /** Remove(): taken out, it rots */
  override remove(M: Carbon, special = false, noIdTransfer = false) {
    if (!this.inert && !special) {
      this.owner?.visibleMessage(`<span class='notice'>${e(this.name)} rapidly decays as it's removed.</span>`);
      this.goInert();
    }
    this.action.remove(M);
    super.remove(M, special, noIdTransfer);
  }

  /** prepare_eat(): it can't be eaten */
  override prepareEat(): Item | null {
    return null;
  }
}

registerType("/obj/item/organ/regenerative_core", RegenerativeCore);
registerType("/obj/item/hivelordstabilizer", HivelordStabilizer);

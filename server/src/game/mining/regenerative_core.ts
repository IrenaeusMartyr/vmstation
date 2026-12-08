// Regenerative cores, ported from modules/mining/equipment/regenerative_core.dm (the core and the
// hivelord stabilizer). Smear a core on someone to heal them; it rots in four minutes unless stabilized or implanted.
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { SSblackbox, FeedbackType } from "../blackbox";

export class RegenerativeCore extends Item {
  override type = "/obj/item/organ/regenerative_core";
  inert = false;
  preserved = false;
  override initialize() {
    super.initialize();
    this.addTimer(() => { if (!this.preserved) this.goInert(); }, 2400);
  }
  preserve(implanted = false) {
    this.inert = false;
    this.preserved = true;
    this.desc = "All that remains of a hivelord. It is preserved, allowing you to use it to heal completely without danger of decay.";
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, implanted ? "implanted" : "stabilizer"]);
  }
  goInert() {
    this.inert = true;
    this.name = "decayed regenerative core";
    this.desc = "All that remains of a hivelord. It has decayed, and is completely useless.";
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "inert"]);
    this.updateIcon();
  }
  override updateIconState() {
    if (this.inert) this.iconState = this.isType("/obj/item/organ/regenerative_core/legion") ? "legion_soul_inert" : "roro core 2";
  }
  applyTo(target: Atom, user: Mob) {
    if (!(target instanceof Human)) return;
    if (this.inert) return void user.toChat(`<span class='notice'>${escapeHtml(this.name)} has decayed and can no longer be used to heal.</span>`);
    if (target.stat === Stat.Dead) return void user.toChat(`<span class='notice'>${escapeHtml(this.name)} is useless on the dead.</span>`);
    if (target !== user) {
      target.visibleMessage(`${escapeHtml(user.name)} forces ${escapeHtml(target.name)} to apply ${escapeHtml(this.name)}... Black tendrils entangle and reinforce them!`);
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "used", "other"]);
    } else {
      user.toChat(`<span class='notice'>You start to smear ${escapeHtml(this.name)} on yourself. Disgusting tendrils hold you together and allow you to keep moving, but for how long?</span>`);
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "hivelord_core", 1, [this.type, "used", "self"]);
    }
    world.events.emit("applyStatus", target, "Regenerative Core");
    world.events.emit("moodEvent", target, "core", "healsbadman");
    this.qdel();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity) this.applyTo(target, user);
  }
  override attackSelf(user: Mob) {
    this.applyTo(user, user);
  }
}

/** the stabilizing serum: inject it into a core so it never goes inert */
export class HivelordStabilizer extends Item {
  override type = "/obj/item/hivelordstabilizer";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!(target instanceof RegenerativeCore)) return void user.toChat("<span class='warning'>The stabilizer only works on certain types of monster organs, generally regenerative in nature.</span>");
    target.preserve();
    user.toChat(`<span class='notice'>You inject the ${escapeHtml(target.name)} with the stabilizer. It will no longer go inert.</span>`);
    this.qdel();
  }
}

registerType("/obj/item/organ/regenerative_core", RegenerativeCore);
registerType("/obj/item/hivelordstabilizer", HivelordStabilizer);

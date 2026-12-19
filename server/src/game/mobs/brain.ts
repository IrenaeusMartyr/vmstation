// The brain mob (code/modules/mob/living/brain: brain.dm, life.dm, death.dm, status_procs.dm, say.dm, emote.dm).
// Whoever's brain it is lives on in it after it leaves their head: inside the brain organ they are dead and can't do
// anything, inside an MMI or a positronic brain they wake up, can speak (EMPs scramble them) and emote, and the
// container decides where they go. Brains have no eyes or ears, can't be exploded or flashed, and never move on
// their own.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Living, HEALTH_THRESHOLD_DEAD } from "./living";
import { Emote, registerEmote } from "../emote";
import { gibberish, prob } from "../util";
import type { Radio } from "../radio";
import { ITALICS, REDUCE_RANGE } from "../../engine/item";
import { livingRadio, MODE_HEADSET } from "../speech";

/** The container a brain mob can be in: an MMI (or positronic brain) */
export interface BrainContainer extends Atom {
  brain: (Atom & { brainDeath: boolean }) | null;
  radio: Radio | null;
  /** The exosuit the MMI pilots, if any */
  mecha: Atom | null;
  updateIcon(): void;
}

/** /mob/living/brain */
export class BrainMob extends Living {
  override type = "/mob/living/brain";
  /** UnarmedAttack(): nothing, rather than the default attack_animal() */
  override unarmedAttack(_A: Atom, _proximity: boolean) {}
  /** container: the MMI it is in, if any */
  container: BrainContainer | null = null;
  /** timeofhostdeath */
  timeOfHostDeath = 0;
  /** emp_damage: scrambles speech, wears off by one a tick */
  empDamage = 0;
  /** stored_dna: the identity of the body it came from */
  storedDna: { realName: string; bloodType?: string; species?: string } | null = null;
  /** We start dead by default */
  override stat = Stat.Dead;
  override density = false;

  override initialize() {
    super.initialize();
    this.storedDna ??= { realName: this.realName };
    // Not spawned in an MMI or brain organ (most likely admin spawned): it gets a brain to live in
    if (this.loc?.isTurf()) {
      const OB = world.spawn<Atom & { brainmob: BrainMob | null }>("/obj/item/organ/brain", this.loc);
      OB.brainmob = this;
      this.forceMove(OB);
    }
  }

  override destroy() {
    // Brains can die again
    if (this.userkey && this.stat !== Stat.Dead) this.death(true);
    if (this.client) this.ghostize(false);
    this.container = null;
    super.destroy();
  }

  /** update_mobility(): only a brain piloting an exosuit counts as mobile */
  override canMove() {
    return !!this.container?.mecha && super.canMove();
  }
  override updateMobility() {}

  /** You can't blow up brain mobs; it breaks transferring them out of exploding cyborgs */
  override exAct(_severity: number) {}
  override blobAct() {}
  /** No eyes and no ears */
  getEyeProtection() {
    return 2;
  }
  override flashProtection() {
    return 2;
  }
  override getEarProtection() {
    return 2;
  }
  override flashAct() {
    return false;
  }
  override blindEyes() {}
  override blurEyes() {}

  /** can_be_revived(): only in a container, and not beaten past death */
  override canBeRevived() {
    return !!this.container && this.health > HEALTH_THRESHOLD_DEAD;
  }

  /** fully_replace_character_name() keeps the stored identity in step */
  setRealName(name: string) {
    this.name = this.realName = name;
    if (this.storedDna) this.storedDna.realName = name;
  }

  /**
   * forceMove(): a brain goes where its container goes. Moving into a brain organ or an MMI is the one move it makes
   * itself.
   */
  override forceMove(destination: Atom | null): boolean {
    if (this.container && destination !== this.container) return (this.container as unknown as { forceMove(d: Atom | null): boolean }).forceMove(destination);
    if (this.loc?.isType("/obj/item/organ/brain") && destination !== this.loc && !destination?.isType("/obj/item/mmi")) return (this.loc as Atom & { forceMove(d: Atom | null): boolean }).forceMove(destination);
    return super.forceMove(destination);
  }

  /** The brain organ it is in, if it isn't in an MMI */
  brainOrgan(): (Atom & { brainDeath: boolean; traumas?: unknown[] }) | null {
    if (this.container?.brain) return this.container.brain;
    if (this.loc?.isType("/obj/item/organ/brain")) return this.loc as Atom & { brainDeath: boolean };
    return null;
  }

  // ---- life.dm ----
  override life(seconds: number) {
    if (this.destroyed || !this.loc) return;
    super.life(seconds);
    this.handleEmpDamage();
  }
  /** handle_emp_damage() */
  handleEmpDamage() {
    if (!this.empDamage) return;
    if (this.stat === Stat.Dead) this.empDamage = 0;
    else this.empDamage = Math.max(this.empDamage - 1, 0);
  }
  /** Brains have no status effects or traits to tick */
  override handleEnvironment() {}

  /** update_stat(): beaten past death, the brain itself is dead for good */
  override updateStat() {
    if (this.health <= HEALTH_THRESHOLD_DEAD) {
      if (this.stat !== Stat.Dead) this.death();
      const BR = this.brainOrgan();
      if (BR) BR.brainDeath = true;
    }
  }

  // ---- death.dm ----
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.stat = Stat.Dead;
    if (!gibbed && this.container) {
      const mmi = this.container;
      mmi.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s MMI flatlines!</span>`, "<span class='italics'>You hear something flatline.</span>");
      mmi.updateIcon();
    }
    super.death(gibbed);
  }
  override gib() {
    // The MMI goes with it, or the brain organ it's in
    if (this.container) (this.container as Atom & { qdel(): void }).qdel();
    else if (this.loc?.isType("/obj/item/organ/brain")) (this.loc as Atom & { qdel(): void }).qdel();
    super.gib();
  }

  // ---- say.dm ----
  /** say(): only an MMI lets a brain speak, and EMP damage scrambles it */
  override say(message: string) {
    if (!this.container || !this.container.isType("/obj/item/mmi")) return;
    if (prob(this.empDamage * 4)) {
      // A 10% chance to lose the message entirely
      if (prob(10)) return;
      message = gibberish(message, this.empDamage * 6);
    }
    super.say(message);
  }
  /** brain/radio(): the headset key goes through the MMI's radio */
  radioSay(message: string, mode: string | null, spans: string[], language: string | null): number {
    if (mode === MODE_HEADSET && this.container?.isType("/obj/item/mmi")) {
      const R = this.container;
      if (R.radio) {
        R.radio.talkInto(this, message, null, null, language);
        return ITALICS | REDUCE_RANGE;
      }
      return 0;
    }
    return livingRadio(this, message, mode, spans, language);
  }
}

registerType("/mob/living/brain", BrainMob);

// emote.dm: brain emotes need the brain to be in an MMI
registerEmote("/datum/emote/brain", class extends Emote {
  override canRunEmote(user: Mob, statusCheck: boolean, intentional: boolean) {
    return super.canRunEmote(user, statusCheck, intentional) && user instanceof BrainMob && !!user.container?.isType("/obj/item/mmi");
  }
});

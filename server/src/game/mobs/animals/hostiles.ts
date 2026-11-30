// Assorted hostile mobs with their own tricks. Ported from modules/mob/living/simple_animal/hostile/
// {mimic,statue}.dm: crate mimics sit still until you're right next to them, and the statue can only move or
// attack while nobody is looking at it
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { HostileAnimal } from "../simple";
import { Living } from "../living";
import { Carbon } from "../human";
import { Light } from "../../machinery/lights";
import { prob } from "../../util";

const e = escapeHtml;

// ---- crate mimics ----
export class CrateMimic extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/mimic/crate";
  attemptOpen = false;
  baseIcon = "";
  override initialize() {
    super.initialize();
    this.baseIcon = this.iconState;
    // A mapped mimic swallows the loot it was placed on
    for (const c of [...(this.getTurf()?.contents ?? [])]) if (c instanceof Item) c.forceMove(this);
  }
  /** ListTargets(1): until it's woken up, it only notices someone right next to it */
  override findTarget() {
    if (this.attemptOpen) return super.findTarget();
    const t = world.mobsInView(this, 1).find((m): m is Living => m instanceof Living && m !== this && m.stat !== Stat.Dead && !(m instanceof HostileAnimal && m.faction.some((f) => this.faction.includes(f))));
    if (t) this.trigger();
    return t ?? null;
  }
  trigger() {
    if (this.attemptOpen) return;
    this.visibleMessage(`<b>${e(this.name)}</b> starts to move!`);
    this.attemptOpen = true;
  }
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) this.trigger();
    return super.adjustBruteLoss(amount, update);
  }
  override attackTarget(t: Living) {
    const before = this.lastAttack;
    this.iconState = `${this.baseIcon}open`;
    super.attackTarget(t);
    if (this.lastAttack === before) return;
    this.addTimer(() => (this.iconState = this.baseIcon), 5);
    if (prob(15) && t instanceof Carbon) {
      t.paralyze(40);
      t.visibleMessage(`<span class='danger'>${e(this.name)} knocks down ${e(t.name)}!</span>`, `<span class='userdanger'>${e(this.name)} knocks you down!</span>`);
    }
  }
  /** It dies back into a crate, with the loot still inside */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    const crate = world.spawn<Atom>("/obj/structure/closet/crate", this.getTurf());
    for (const c of [...this.contents]) if (c instanceof Item) c.forceMove(crate);
    super.death(gibbed);
    this.qdel();
  }
}

// ---- the statue ----
export class Statue extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/statue";
  cannotBeSeen = true;
  override initialize() {
    super.initialize();
    this.actions.push(
      statueAction("flicker", "Flicker Lights", "blink", (m) => {
        for (const t of world.turfsInRange(m, 14)) for (const c of t.contents) if (c instanceof Light) c.flicker();
      }),
      statueAction("blindness", "Blindness", "blind", (m) => {
        for (const l of world.mobsInView(m, 10)) {
          if (!(l instanceof Living) || l === m || l instanceof Statue) continue;
          l.eyeBlind = Math.max(l.eyeBlind, 4);
        }
      }),
    );
  }
  /** can_be_seen(): someone with a client, who isn't blind, can see us (or where we're going) */
  canBeSeen(dest?: Turf | null): Mob | null {
    if (!this.cannotBeSeen) return null;
    const checks: Atom[] = [this];
    if (dest && dest !== this.getTurf()) checks.push(dest);
    for (const c of checks) {
      for (const m of world.mobsInView(c, 7)) {
        if (m === this || !(m instanceof Living) || !m.client || m.stat !== Stat.Conscious || m instanceof Statue) continue;
        if (m.eyeBlind || m.isType("/mob/living/silicon/ai")) continue;
        return m;
      }
    }
    return null;
  }
  override relayMove(dir: number) {
    const dest = this.getTurf()?.getStep(dir);
    if (this.canBeSeen(dest)) return this.toChat("<span class='warning'>You cannot move, there are eyes on you!</span>");
    super.relayMove(dir);
  }
  override step(dir: number) {
    if (this.canBeSeen(this.getTurf()?.getStep(dir))) return false;
    return super.step(dir);
  }
  override attackTarget(t: Living) {
    if (this.canBeSeen(this.getTurf())) {
      if (this.client) this.toChat("<span class='warning'>You cannot attack, there are eyes on you!</span>");
      return;
    }
    super.attackTarget(t);
  }
  override faceAtom(a: Atom) {
    if (!this.canBeSeen(this.getTurf())) super.faceAtom(a);
  }
  override life(seconds: number) {
    super.life(seconds);
    // Whoever is watching (and closer) becomes the new target
    if (!this.client && this.target) {
      const watching = this.canBeSeen();
      if (watching instanceof Living && watching !== this.target) {
        const d = (a: Atom) => Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y));
        if (d(watching) < d(this.target)) this.target = watching;
      }
    }
  }
}
function statueAction(id: string, name: string, state: string, use: (m: Mob) => void): MobAction {
  return { id, name, icon: "icons/mob/actions/actions_spells.dmi", state, bg: "bg_spell", use };
}

// ---- space carp (carp.dm): random colours (silver is rare), the mouth stays its own colour; megacarp regenerate ----
const CARP_COLORS: Record<string, string> = {
  lightpurple: "#c3b9f1", lightpink: "#da77a8", green: "#70ff25", grape: "#df0afb", swamp: "#e5e75a", turquoise: "#04e1ed", brown: "#ca805a",
  teal: "#20e28e", lightblue: "#4d88cc", rusty: "#dd5f34", beige: "#bbaeaf", yellow: "#f3ca4a", blue: "#09bae1", palegreen: "#7ef099",
};
export class Carp extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/carp";
  randomColor = true;
  rarechance = 1;
  regenCooldown = 0;
  override initialize() {
    super.initialize();
    if (this.isType("/mob/living/simple_animal/hostile/carp/holocarp") || this.isType("/mob/living/simple_animal/hostile/carp/megacarp")) this.randomColor = false;
    if (this.randomColor) this.color = prob(this.rarechance) ? "#fdfbf3" : Object.values(CARP_COLORS)[Math.floor(Math.random() * Object.keys(CARP_COLORS).length)];
    if (this.isType("/mob/living/simple_animal/hostile/carp/megacarp")) {
      this.meleeDamageLower += 2 + Math.floor(Math.random() * 9);
      this.meleeDamageUpper += 10 + Math.floor(Math.random() * 11);
      this.maxHealth += 30 + Math.floor(Math.random() * 31);
      this.health = this.maxHealth;
      this.moveToDelay = 3 + Math.floor(Math.random() * 5);
    }
    this.updateIcon();
  }
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.randomColor) out.push({ icon: this.icon, state: this.stat === Stat.Dead ? "base_dead_mouth" : "base_mouth" });
    return out;
  }
  override death(gibbed = false) {
    super.death(gibbed);
    this.updateIcon();
  }
  // Megacarp heal 4 a tick once they've gone six seconds without being hurt
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) this.regenCooldown = world.time + 60;
    return super.adjustBruteLoss(amount, update);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.isType("/mob/living/simple_animal/hostile/carp/megacarp") && this.stat !== Stat.Dead && this.regenCooldown < world.time && this.bruteLoss + this.fireLoss > 0) {
      this.adjustBruteLoss(-4);
    }
  }
}

registerType("/mob/living/simple_animal/hostile/carp", Carp);
registerType("/mob/living/simple_animal/hostile/mimic/crate", CrateMimic);
registerType("/mob/living/simple_animal/hostile/statue", Statue);

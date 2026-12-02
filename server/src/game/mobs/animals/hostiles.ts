// Assorted hostile mobs with their own tricks. Ported from modules/mob/living/simple_animal/hostile/
// {mimic,statue}.dm: crate mimics sit still until you're right next to them, and the statue can only move or
// attack while nobody is looking at it
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { HostileAnimal, SimpleAnimal } from "../simple";
import type { Movable } from "../../../engine/movable";
import { Beam, BeamSegment, beam } from "../../effects/beam";
import { Living } from "../living";
import { Carbon } from "../human";
import { Light } from "../../machinery/lights";
import { Structure } from "../../objects/structures";
import { pick, prob } from "../../util";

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
    if (this.isType("/mob/living/simple_animal/hostile/carp/megacarp") && this.stat !== Stat.Dead && this.regenCooldown < world.time && this.getBruteLoss() + this.getFireLoss() > 0) {
      this.adjustBruteLoss(-4);
    }
  }
}

// ---- the regal rat (regalrat.dm): a mouse that ate royal cheese. Fills its coffers, raises an army of rats ----
const RAT_TRASH = ["/obj/item/cigbutt", "/obj/item/trash/cheesie", "/obj/item/trash/candy", "/obj/item/trash/chips", "/obj/item/trash/pistachios", "/obj/item/trash/plate", "/obj/item/trash/popcorn", "/obj/item/trash/raisins", "/obj/item/trash/sosjerky", "/obj/item/trash/syndi_cakes"];
const RAT_COINS = ["/obj/item/coin/iron", "/obj/item/coin/silver", "/obj/item/coin/gold"];
/** Rats and their kings fight anyone serving another king */
function ratLoyal(a: Living, b: Living) {
  return a instanceof HostileAnimal && b instanceof HostileAnimal && a.faction.join() === b.faction.join();
}
export class RegalRat extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/regalrat";
  cofferReady = 0;
  riotReady = 0;
  override initialize() {
    super.initialize();
    this.actions.push(
      { id: "coffer", name: "Fill Coffers", icon: "icons/mob/actions/actions_animal.dmi", state: "coffer", bg: "bg_clock", use: () => this.fillCoffers() },
      { id: "riot", name: "Raise Army", icon: "icons/mob/actions/actions_animal.dmi", state: "riot", bg: "bg_clock", use: () => this.raiseArmy() },
    );
    // A ghost may take the throne
    void import("../../ghost_poll").then(({ pollGhosts }) => pollGhosts("Do you want to play as the Royal Rat?", 10)).then((c) => {
      if (!c.length || this.client || this.destroyed) return;
      pick(c).setMob(this);
      for (const p of world.players) if (p.mob?.isType("/mob/dead")) p.toChat(`<span class='ghostalert'>All rise for the rat king, ascendant to the throne in ${e(this.getTurf()?.area.name ?? "maintenance")}!</span>`);
    });
  }
  override findTarget(): Living | null {
    const base = super.findTarget();
    if (base && (base instanceof RegalRat || base instanceof Rat) && ratLoyal(this, base)) return null;
    return base;
  }
  override aiTick() {
    if (!this.client && this.stat === Stat.Conscious) {
      if (prob(20)) this.raiseArmy();
      else if (prob(50)) this.fillCoffers();
    }
    super.aiTick();
  }
  /** Trash, dirt, coins and (rarely) cheese */
  fillCoffers() {
    if (world.time < this.cofferReady) return;
    this.cofferReady = world.time + 50;
    const t = this.getTurf();
    const roll = 1 + Math.floor(Math.random() * 100);
    if (roll <= 2) {
      this.toChat("<span class='notice'>AMAZING! You found a cheese wheel!</span>");
      world.spawn("/obj/item/reagent_containers/food/snacks/store/cheesewheel", t);
    } else if (roll <= 5) {
      this.toChat("<span class='notice'>Score! You find some cheese!</span>");
      world.spawn("/obj/item/reagent_containers/food/snacks/cheesewedge", t);
    } else if (roll <= 10) {
      this.toChat("<span class='notice'>You find some leftover coins.</span>");
      const coin = pick(RAT_COINS);
      for (let i = 1 + Math.floor(Math.random() * 3); i > 0; i--) world.spawn(coin, t);
    } else if (roll === 11) {
      this.toChat("<span class='notice'>You find a... Hmm... This coin doesn't look right.</span>");
      world.spawn(prob(50) ? "/obj/item/coin/twoheaded" : "/obj/item/coin/antagtoken", t);
    } else if (roll <= 40) {
      this.toChat("<span class='notice'>You just find more garbage and dirt. Lovely, but beneath you now.</span>");
      world.spawn("/obj/effect/decal/cleanable/dirt", t);
      world.spawn(pick(RAT_TRASH), t);
    } else {
      this.toChat("<span class='notice'>Drat. Nothing.</span>");
      world.spawn("/obj/effect/decal/cleanable/dirt", t);
    }
  }
  /** Every mouse nearby becomes one of our rats; with none around, a mouse comes to our side */
  raiseArmy() {
    if (world.time < this.riotReady) return;
    this.riotReady = world.time + 80;
    let any = false;
    for (const m of world.mobsInView(this, 5)) {
      if (!m.isType("/mob/living/simple_animal/mouse") || m === (this as unknown)) continue;
      const rat = world.spawn<Rat>("/mob/living/simple_animal/hostile/rat", m.getTurf());
      rat.faction = [...this.faction];
      const player = [...world.players].find((p) => p.mob === m);
      if (player && m.stat === Stat.Conscious) player.setMob(rat);
      m.qdel();
      any = true;
    }
    if (any) this.visibleMessage(`<span class='warning'>${e(this.name)} commands its army to action, mutating them into rats!</span>`);
    else {
      world.spawn("/mob/living/simple_animal/mouse", this.getTurf());
      this.visibleMessage(`<span class='warning'>${e(this.name)} commands a mouse to its side!</span>`);
    }
  }
  /** Cheese heals the king */
  eatCheese(cheese: Item) {
    if (this.health >= this.maxHealth) return this.toChat("<span class='warning'>You are not hurt!</span>");
    this.toChat(`<span class='green'>You eat ${e(cheese.name)}, restoring some health.</span>`);
    this.adjustBruteLoss(cheese.isType("/obj/item/reagent_containers/food/snacks/store/cheesewheel") ? -50 : -10);
    cheese.qdel();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(ratLoyal(user, this) ? "<span class='notice'>This is your king. Long live his majesty!</span>" : "<span class='warning'>This is a false king! Strike him down!</span>");
    else if (user instanceof RegalRat && user !== this) out.push("<span class='warning'>Who is this foolish false king? This will not stand!</span>");
    return out;
  }
}
export class Rat extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/rat";
  override findTarget(): Living | null {
    const base = super.findTarget();
    if (base && (base instanceof RegalRat || base instanceof Rat) && ratLoyal(this, base)) return null;
    return base;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Rat) out.push(ratLoyal(user, this) ? "<span class='notice'>You both serve the same king.</span>" : "<span class='warning'>This fool serves a different king!</span>");
    else if (user instanceof RegalRat) out.push(ratLoyal(user, this) ? "<span class='notice'>This rat serves under you.</span>" : "<span class='warning'>This peasant serves a different king! Strike him down!</span>");
    return out;
  }
}
// A player rat king clicking cheese eats it
world.events.on("preClick", (m: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(m instanceof RegalRat) || !m.adjacent(target)) return;
  if (target.isType("/obj/item/reagent_containers/food/snacks/cheesewedge") || target.isType("/obj/item/reagent_containers/food/snacks/store/cheesewheel")) {
    pre.handled = true;
    m.eatCheese(target as Item);
  }
});

// ---- the venus human trap (venus_human_trap.dm): entangles up to four victims and reels them in ----
export class VenusHumanTrap extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/venus_human_trap";
  /** Each victim and the vine holding them */
  entangled = new Map<Living, Beam>();
  maxGrasps = 4;
  graspChance = 20;
  graspPullChance = 85;
  graspRange = 4;
  clearLine(to: Atom) {
    const a = this.getTurf(), b = to.getTurf();
    return !!a && !!b && world.lineOfSight(a, b) && !b.density;
  }
  override findTarget() {
    const t = super.findTarget();
    return t && this.entangled.has(t) ? null : t;
  }
  override aiTick() {
    super.aiTick();
    if (this.client || this.stat !== Stat.Conscious) return this.releaseAll();
    for (const l of [...this.entangled.keys()]) {
      const vine = this.entangled.get(l);
      if (l.destroyed || l.stat === Stat.Dead || vine?.finished || Math.max(Math.abs(l.x - this.x), Math.abs(l.y - this.y)) > this.graspRange + 1) {
        vine?.end();
        this.entangled.delete(l);
        continue;
      }
      if (this.adjacent(l)) this.attackTarget(l);
      else if (prob(this.graspPullChance)) {
        this.faceAtom(l);
        l.step(dirBetweenAtoms(l, this)); // reel them in
        l.paralyze(60); // you can't get away now
      }
    }
    if (this.entangled.size >= this.maxGrasps) return;
    for (const l of world.mobsInView(this, this.graspRange)) {
      if (!(l instanceof Living) || l === this || this.entangled.has(l) || l === this.target || l.stat === Stat.Dead) continue;
      if (l instanceof HostileAnimal && l.faction.some((f) => this.faction.includes(f))) continue;
      if (!this.clearLine(l) || !prob(this.graspChance)) continue;
      l.toChat(`<span class='userdanger'>${e(this.name)} has you entangled!</span>`);
      this.entangled.set(l, beam(this, l, "vine", "icons/effects/beam.dmi", Infinity, 5, "/obj/effect/ebeam/vine"));
      break; // one new victim per cycle
    }
  }
  releaseAll() {
    for (const v of this.entangled.values()) v.end();
    this.entangled.clear();
  }
  override death(gibbed = false) {
    this.releaseAll();
    super.death(gibbed);
  }
  override qdel() {
    this.releaseAll();
    super.qdel();
  }
  /** A lash of vines at range */
  override openFire(t: Atom) {
    if (!this.clearLine(t) || !(t instanceof Living)) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    t.attackedUnarmed(this, this.meleeDamageLower, this.attacktext, "sound/weapons/bladeslice.ogg");
  }
}
function dirBetweenAtoms(a: Atom, b: Atom) {
  const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || 1;
}
/** The flower bud: two minutes after it appears, it bears fruit */
export class FlowerBud extends Structure {
  override type = "/obj/structure/alien/resin/flower_bud_enemy";
  vines: Beam[] = [];
  override initialize() {
    super.initialize();
    // Anchored by four vines to the corners around it
    for (const [dx, dy] of [[-2, 2], [2, 2], [-2, -2], [2, -2]]) {
      const t = world.turfAt(this.x + dx, this.y + dy, this.z);
      // These don't move, so a second between updates is plenty
      if (t) this.vines.push(beam(this, t, "vine", "icons/effects/beam.dmi", Infinity, 5, "/obj/effect/ebeam/vine", 10));
    }
    this.addTimer(() => {
      if (this.destroyed) return;
      this.visibleMessage("<span class='danger'>the plant has borne fruit!</span>");
      world.spawn("/mob/living/simple_animal/hostile/venus_human_trap", this.getTurf());
      this.qdel();
    }, 1200);
  }
}

/** A thick, thorny vine: it hurts to walk through */
export class VineSegment extends BeamSegment {
  override type = "/obj/effect/ebeam/vine";
  override initialize() {
    super.initialize();
    this.mouseOpacity = 1;
  }
  override crossed(thing: Movable) {
    if (!(thing instanceof Living) || (thing instanceof SimpleAnimal && thing.faction.includes("vines"))) return;
    thing.adjustBruteLoss(5);
    thing.toChat("<span class='alert'>You cut yourself on the thorny vines.</span>");
  }
}
registerType("/obj/effect/ebeam/vine", VineSegment);
registerType("/mob/living/simple_animal/hostile/venus_human_trap", VenusHumanTrap);
registerType("/obj/structure/alien/resin/flower_bud_enemy", FlowerBud);
registerType("/mob/living/simple_animal/hostile/regalrat", RegalRat);
registerType("/mob/living/simple_animal/hostile/rat", Rat);
registerType("/mob/living/simple_animal/hostile/carp", Carp);
registerType("/mob/living/simple_animal/hostile/mimic/crate", CrateMimic);
registerType("/mob/living/simple_animal/hostile/statue", Statue);

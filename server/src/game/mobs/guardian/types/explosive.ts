// Explosive (guardian/types/explosive.dm): blows targets elsewhere, and turns objects into booby traps
import { escapeHtml as e, type Atom } from "../../../../engine/atom";
import { Mob } from "../../../../engine/mob";
import type { Movable } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { Obj } from "../../../../engine/obj";
import { deltimer, type TimerId } from "../../../../engine/datum";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../../../effects/teleport";
import { prob, displayTimeText } from "../../../util";
import { Living } from "../../living";
import { Guardian } from "../guardian";

/** EXPLODE_HEAVY */
const EXPLODE_HEAVY = 2;

/** The objects armed as bombs, and by which guardian (the boom signals registered on them) */
const bombs = new Map<Atom, ExplosiveGuardian>();

/** /mob/living/simple_animal/hostile/guardian/bomb */
class ExplosiveGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/bomb";
  bombCooldown = 0;
  /** disable()'s timers, TIMER_UNIQUE|TIMER_OVERRIDE per object */
  private readonly disableTimers = new Map<Atom, TimerId | null>();

  override statTabs() {
    const tabs = super.statTabs();
    if (this.bombCooldown >= world.time) tabs.find((t) => t.name === "Status")?.lines.push(["Bomb Cooldown Remaining", displayTimeText(this.bombCooldown - world.time)]);
    return tabs;
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && prob(40) && t instanceof Living) {
      const M = t;
      if (!M.anchored && M !== this.summoner && !this.hasmatchingsummoner(M)) {
        world.spawn("/obj/effect/temp_visual/guardian/phase/out", M.getTurf());
        doTeleport(M, M, { precision: 10, channel: TELEPORT_CHANNEL_BLUESPACE });
        for (const L of [...world.turfsInRange(M, 1)].flatMap((T) => T.contents)) {
          if (!(L instanceof Living)) continue;
          if (this.hasmatchingsummoner(L)) continue; // if the summoner matches don't hurt them
          if (L !== this && L !== this.summoner) L.applyDamage(15, "brute");
        }
        world.spawn("/obj/effect/temp_visual/explosion", M.getTurf());
      }
    }
    return r;
  }

  override altClickOn(A: Atom) {
    if (A.isTurf() || A.isType("/area")) return;
    if (this.loc === this.summoner) {
      this.toChat("<span class='danger'><B>You must be manifested to create bombs!</B></span>");
      return;
    }
    if (!(A instanceof Obj) || !this.adjacent(A)) return;
    if (this.bombCooldown <= world.time && !this.stat) {
      this.toChat("<span class='danger'><B>Success! Bomb armed!</B></span>");
      this.bombCooldown = world.time + 20000;
      bombs.set(A, this);
      deltimer(this.disableTimers.get(A) ?? null);
      this.disableTimers.set(A, this.addTimer(() => this.disable(A), 60000));
    } else this.toChat("<span class='danger'><B>Your powers are on cooldown! You must wait 20 seconds between bombs.</B></span>");
  }

  /** kaboom(): only a living thing sets it off; a hit with an item hands over the item instead, which does nothing */
  kaboom(source: Atom, explodee: unknown) {
    if (!(explodee instanceof Living)) return;
    if (explodee === this || explodee === this.summoner || this.hasmatchingsummoner(explodee)) return;
    explodee.toChat(`<span class='danger'><B>${e(source.name)} was boobytrapped!</B></span>`);
    this.toChat(`<span class='danger'><B>Success! Your trap caught ${e(explodee.name)}</B></span>`);
    const T = source.getTurf();
    T?.playSound("sound/effects/explosion2.ogg", 200, true);
    world.spawn("/obj/effect/temp_visual/explosion", T);
    explodee.exAct(EXPLODE_HEAVY);
    if (bombs.get(source) === this) bombs.delete(source);
  }

  /** disable(): still says so when the trap went off */
  private disable(A: Atom) {
    this.disableTimers.delete(A);
    this.toChat("<span class='danger'><B>Failure! Your trap didn't catch anyone this time.</B></span>");
    if (bombs.get(A) === this) bombs.delete(A);
  }

  /** display_examine() */
  displayExamine(out: string[]) {
    out.push(`<span class='holoparasite'>It glows with a strange <font color="${this.nameDatum.colour}">light</font>!</span>`);
  }
}

// COMSIG_PARENT_ATTACKBY and COMSIG_ATOM_ATTACK_HAND
world.events.on("touched", (target: Atom, user: Mob, I: unknown) => {
  const G = bombs.get(target);
  if (G) G.kaboom(target, I ? I : user);
});
// COMSIG_ATOM_BUMPED
world.events.on("atomBumped", (target: Atom, AM: Movable) => {
  const G = bombs.get(target);
  if (G) G.kaboom(target, AM);
});
// COMSIG_PARENT_EXAMINE
world.events.on("examineExtra", (A: Atom, _user: Mob, out: string[]) => bombs.get(A)?.displayExamine(out));

registerType("/mob/living/simple_animal/hostile/guardian/bomb", ExplosiveGuardian);

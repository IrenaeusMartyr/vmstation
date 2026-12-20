// The immovable rod (modules/events/immovable_rod.dm): it flies straight across the z-level a tile every 100 ms,
// smashing anything dense in its path and running people through, and is deleted once it reaches its destination or
// leaves the level. An aimed rod heads for its target first. A Research Director can suplex it, and a rod-form wizard
// is thrown out of it. The wizard's rod (rod_form.dm) carries its wizard, goes only so far, and bounces off antimagic.
import { Effect } from "./effects";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Mob, Stat } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { dirTo } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { antiMagicCheck } from "../combat/anti_magic";
import { SmokeSpread } from "./smoke";
import { edgeTarget } from "./edge";
import { prob } from "../util";
import { SSaugury } from "../gamemodes/augury";

/** The start, destination and aim of the next rod, read by its New() */
let pending: { end: Atom | null; aimedAt: Atom | null } | null = null;
/** new /obj/effect/immovablerod(start, end, aimed_at) */
export function spawnRod<T extends ImmovableRod = ImmovableRod>(type: string, start: Turf, end: Atom | null, aimedAt: Atom | null = null): T {
  pending = { end, aimedAt };
  try {
    return world.spawn<T>(type, start);
  } finally {
    pending = null;
  }
}

export class ImmovableRod extends Effect {
  override type = "/obj/effect/immovablerod";
  override density = true;
  override anchored = true;
  wizard: Living | null = null;
  zOriginal = 0;
  destination: Atom | null = null;
  notify = true;
  specialTarget: Atom | null = null;

  override initialize() {
    super.initialize();
    this.zOriginal = this.z;
    SSaugury.registerDoom(this, 2000);
    this.destination = pending?.end ?? null;
    this.specialTarget = pending?.aimedAt ?? null;
    const special = this.specialTarget?.getTurf();
    if (special && special.z === this.zOriginal) this.walkTowards(this.specialTarget, 50);
    else if (this.destination && this.destination.z === this.zOriginal) this.walkTowards(this.destination, 50);
  }
  /** Moved() */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.z !== this.zOriginal || this.loc === this.destination) return void this.qdel();
    if (this.specialTarget && this.loc === this.specialTarget.getTurf()) this.completeTrajectory();
  }
  /** complete_trajectory(): the target hit, off to the edge of the map */
  completeTrajectory() {
    this.specialTarget = null;
    this.destination = edgeTarget(this, this.dir);
    this.walkTowards(this.destination, 50);
  }
  override exAct() {}

  /** Bump(): whatever is in the way is smashed, and one time in four the rod is through it at once */
  override bump(clong: Atom): boolean {
    if (prob(10)) {
      this.playSound("sound/effects/bang.ogg", 50, true);
      this.audibleMessage("<span class='danger'>You hear a CLANG!</span>");
    }
    if (prob(25)) this.forceMove(clong.getTurf());
    if (this.specialTarget && clong === this.specialTarget) this.completeTrajectory();
    if (clong.isTurf() || clong instanceof Obj) {
      if (clong instanceof ImmovableRod) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} collides with ${e(clong.name)}!</span>`);
        new SmokeSpread().setUp(2, this.getTurf()).start();
        clong.qdel();
        this.qdel();
        return false;
      }
      if (clong.density) clong.exAct(2);
    } else if (clong instanceof Living) this.penetrate(clong);
    return false;
  }
  /** penetrate() */
  penetrate(L: Living) {
    L.visibleMessage(`<span class='danger'>${e(L.name)} is penetrated by an immovable rod!</span>`, "<span class='userdanger'>The rod penetrates you!</span>", "<span class='danger'>You hear a CLANG!</span>");
    if (L instanceof Human) L.adjustBruteLoss(160);
    if (!L.destroyed && (L.density || prob(10))) L.exAct(2);
  }

  /** attack_hand(): a Research Director can suplex it */
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return false;
    const job = (user as Human & { job?: string | null }).job ?? user.getIdCard()?.assignment ?? null;
    if (job !== "Research Director") return false;
    this.playSound("sound/effects/meteorimpact.ogg", 100, true);
    for (const M of world.mobsInView(this, 8)) if (!M.stat) M.client?.sendFx({ kind: "shake", duration: 200 } as never);
    if (this.wizard) {
      user.visibleMessage(`<span class='boldwarning'>${e(this.name)} transforms into ${e(this.wizard.name)} as ${e(user.name)} suplexes them!</span>`, `<span class='warning'>As you grab ${e(this.name)}, it suddenly turns into ${e(this.wizard.name)} as you suplex them!</span>`);
      this.wizard.toChat(`<span class='boldwarning'>You're suddenly jolted out of rod-form as ${e(user.name)} somehow manages to grab you, slamming you into the ground!</span>`);
      this.wizard.stun(6000);
      this.wizard.adjustBruteLoss(25);
      this.qdel();
    } else {
      user.visibleMessage(`<span class='boldwarning'>${e(user.name)} suplexes ${e(this.name)} into the ground!</span>`, `<span class='warning'>You suplex ${e(this.name)} into the ground!</span>`);
      world.spawn("/obj/structure/festivus/anchored", this.getTurf());
      world.spawn("/obj/effect/anomaly/flux", this.getTurf());
      this.qdel();
    }
    return true;
  }
}

/** The wizard's rod: it carries its wizard, and goes only so far */
export class WizardRod extends ImmovableRod {
  override type = "/obj/effect/immovablerod/wizard";
  maxDistance = 13;
  damageBonus = 0;
  startTurf: Turf | null = null;
  override notify = false;
  /** Move(): no further than its range */
  override step(dir: number, ignoreAnchored = false): boolean {
    const T = this.getTurf();
    if (this.startTurf && T && Math.max(Math.abs(this.startTurf.x - T.x), Math.abs(this.startTurf.y - T.y)) >= this.maxDistance) {
      this.qdel();
      return false;
    }
    return super.step(dir, ignoreAnchored);
  }
  override destroy() {
    const W = this.wizard;
    if (W) {
      W.traits.delete(Trait.Godmode, "rod_form");
      W.notransform = false;
      W.forceMove(this.getTurf());
    }
    super.destroy();
  }
  override penetrate(L: Living) {
    if (antiMagicCheck(L)) {
      L.visibleMessage(`<span class='danger'>${e(this.name)} hits ${e(L.name)}, but it bounces back, then vanishes!</span>`, `<span class='userdanger'>${e(this.name)} hits you... but it bounces back, then vanishes!</span>`, "<span class='danger'>You hear a weak, sad, CLANG.</span>");
      this.qdel();
      return;
    }
    L.visibleMessage(`<span class='danger'>${e(L.name)} is penetrated by an immovable rod!</span>`, "<span class='userdanger'>The rod penetrates you!</span>", "<span class='danger'>You hear a CLANG!</span>");
    L.adjustBruteLoss(70 + this.damageBonus);
  }
}

registerType("/obj/effect/immovablerod", ImmovableRod);
registerType("/obj/effect/immovablerod/wizard", WizardRod);

void Stat;

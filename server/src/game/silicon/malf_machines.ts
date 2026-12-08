// The malf AI's machines: the animated machine (simple_animal/hostile/mimic.dm, mimic/copy/machine) and the
// Automatic Robotic Factory 5000 (game/machinery/transformer.dm).
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { CopyMimic } from "../combat/magic";
import { Machinery, BROKEN, NOPOWER } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { AI, Cyborg } from "../mobs/silicon";
import { Cell } from "../power/cell";
import type { Turf } from "../../engine/turf";
import { log, LogCategory } from "../../log";

/** /mob/living/simple_animal/hostile/mimic/copy/machine: a machine overridden by the AI */
export class MachineMimic extends CopyMimic {
  override type = "/mob/living/simple_animal/hostile/mimic/copy/machine";
  override speak = ["HUMANS ARE IMPERFECT!", "YOU SHALL BE ASSIMILATED!", "YOU ARE HARMING YOURSELF", "You have been deemed hazardous. Will you comply?", "My logic is undeniable.", "One of us.", "FLESH IS WEAK", "THIS ISN'T WAR, THIS IS EXTERMINATION!"];
  override speakChance = 7;
  /** CanAttack(): never its AI, nor the cyborgs synced to it */
  override canAttack(theTarget: Atom | null): boolean {
    if (theTarget === this.creator) return false;
    if (theTarget instanceof Cyborg && theTarget.connectedAi === this.creator) return false;
    return super.canAttack(theTarget);
  }
}

// Override Machine: the machine rises up
world.events.on("animateMachine", (M: Machinery, ai: AI) => {
  const T = M.getTurf();
  if (!T) return;
  const mimic = world.spawn<MachineMimic>("/mob/living/simple_animal/hostile/mimic/copy/machine", T);
  // Copied whatever it is, and the machine itself consumed
  mimic.copyObject(M, ai, true);
});

/** /obj/machinery/transformer: human goes in, cyborg comes out */
export class Transformer extends Machinery {
  override type = "/obj/machinery/transformer";
  override density = false;
  transformDead = false;
  transformStanding = false;
  /** One minute between uses */
  cooldownDuration = 600;
  cooldown = false;
  cooldownTimer = 0;
  robotCellCharge = 5000;
  masterAI: AI | null = null;
  countdown: (Atom & { attach(a: Atom): void; start(): void; getValue: (a: Atom) => string | number | null }) | null = null;

  override initialize() {
    super.initialize();
    // Three conveyors under and either side of it, running west
    for (const dx of [-1, 0, 1]) {
      const t = world.turfAt(this.x + dx, this.y, this.z);
      if (t) world.spawn("/obj/machinery/conveyor/auto", t, { dir: 8 });
    }
    this.countdown = world.spawn("/obj/effect/countdown/transformer", null) as unknown as Transformer["countdown"];
    if (this.countdown) {
      this.countdown.attach(this);
      this.countdown.getValue = () => (this.cooldown ? Math.max(0, Math.round((this.cooldownTimer - world.time) / 10)) : null);
      this.countdown.start();
    }
    this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.cooldown && (user.isType("/mob/living/silicon") || user.isType("/mob/dead/observer"))) l.push(`It will be ready in ${Math.ceil((this.cooldownTimer - world.time) / 10)} seconds.`);
    return l;
  }

  override destroy() {
    this.countdown?.qdel();
    this.countdown = null;
    super.destroy();
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = this.stat & (BROKEN | NOPOWER) || this.cooldown ? "separator-AO0" : "separator-AO1";
  }

  /** Bumped(): only a human lying down, coming in from the east */
  override bumpedBy(AM: Movable) {
    if (this.cooldown) return;
    if (!(AM instanceof Human)) return;
    const moveDir = AM.x > this.x ? 4 : AM.x < this.x ? 8 : 0;
    if ((this.transformStanding || AM.lying) && moveDir === 4) {
      AM.forceMove(this.getTurf());
      void this.doTransform(AM);
    }
  }

  /** CanPass(): things other than humans come through from the east, so they don't block the belt */
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (!(mover instanceof Human)) return mover.x > this.x ? super.canPass(mover, target, from) : false;
    return false;
  }

  override process() {
    if (this.cooldown && this.cooldownTimer <= world.time) {
      this.cooldown = false;
      this.updateIcon();
    }
    return undefined;
  }

  /** do_transform() */
  async doTransform(H: Human) {
    if (this.stat & (BROKEN | NOPOWER)) return;
    if (this.cooldown) return;
    if (!this.transformDead && H.stat === Stat.Dead) {
      this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
      return;
    }
    this.cooldown = true;
    this.cooldownTimer = world.time + this.cooldownDuration;
    this.updateIcon();
    this.playSound("sound/items/welder.ogg", 50, true);
    // It is painful
    H.emote("scream");
    // Hurt the human, but don't try to kill them
    H.adjustBruteLoss(Math.max(0, 80 - H.getBruteLoss()));
    await new Promise((r) => setTimeout(r, 500));
    this.usePowerOnce(5000);
    const out = { robot: null as Cyborg | null };
    world.events.emit("robotize", H, out);
    const R = out.robot;
    if (!R) return;
    const cell = world.spawn<Cell>("/obj/item/stock_parts/cell/upgraded/plus", R);
    cell.charge = this.robotCellCharge;
    R.cell = cell;
    // So it can't jump out of the gate right away
    R.setLockdown(true);
    if (this.masterAI) {
      R.connectedAi = this.masterAI;
      R.lawupdate = true;
      R.lawsync();
    }
    log(LogCategory.Game, `${H.ckey ?? H.name} was turned into a cyborg by a robotics factory at ${this.x},${this.y},${this.z}`);
    this.addTimer(() => void this.unlockNewRobot(R), 50);
  }

  /** unlock_new_robot() */
  async unlockNewRobot(R: Cyborg) {
    this.playSound("sound/machines/ping.ogg", 50, false);
    await new Promise((r) => setTimeout(r, 3000));
    if (R.destroyed) return;
    R.setLockdown(false);
    if (R.connectedAi) R.connectedAi.toChat(`<br><br><span class='notice'>NOTICE - New cyborg connection detected: ${escapeHtml(R.name)}</span><br>`);
  }
}

registerType("/mob/living/simple_animal/hostile/mimic/copy/machine", MachineMimic);
registerType("/obj/machinery/transformer", Transformer);

/** human/Robotize(): the items fall off, a cyborg takes the body's place and the player goes with it */
world.events.on("robotize", (H: Human, out: { robot: Cyborg | null }) => {
  const T = H.getTurf();
  if (!T) return;
  for (const W of H.allItems()) {
    H.unequip(W, true);
    W.forceMove(T);
  }
  const R = world.spawn<Cyborg>("/mob/living/silicon/robot", T);
  const p = H.client;
  if (p) p.setMob(R);
  out.robot = R;
  H.qdel();
});


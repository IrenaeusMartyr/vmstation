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
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { AI, Cyborg } from "../mobs/silicon";
import { prob } from "../util";
import { Cell } from "../power/cell";
import type { Turf } from "../../engine/turf";
import { log, LogCategory } from "../../log";

/** /mob/living/simple_animal/hostile/mimic/copy/machine: a machine overridden by the AI */
export class MachineMimic extends CopyMimic {
  override type = "/mob/living/simple_animal/hostile/mimic/copy/machine";
  override speak = ["HUMANS ARE IMPERFECT!", "YOU SHALL BE ASSIMILATED!", "YOU ARE HARMING YOURSELF", "You have been deemed hazardous. Will you comply?", "My logic is undeniable.", "One of us.", "FLESH IS WEAK", "THIS ISN'T WAR, THIS IS EXTERMINATION!"];
  override speakChance = 7;
  /** knockdown_people: dense, anchored machines knock people over */
  knockdownPeople = false;

  /** CopyObject() for a machine: health by anchoring, double damage if dense and anchored */
  copyMachine(O: Machinery, creator: Mob) {
    this.copy(O as unknown as Movable, creator);
    this.maxHealth = (O.anchored ? 1 : 0) * 50 + 50;
    this.health = this.maxHealth;
    if (O.density && O.anchored) {
      this.knockdownPeople = true;
      this.meleeDamageLower *= 2;
      this.meleeDamageUpper *= 2;
    }
  }

  /** CanAttack(): never its AI, nor the cyborgs synced to it */
  override findTarget() {
    const t = super.findTarget();
    if (!t) return null;
    if (t === this.creator) return null;
    if (t instanceof Cyborg && t.connectedAi === this.creator) return null;
    return t;
  }

  /** AttackingTarget(): a dense machine can knock its target down */
  override attackTarget(t: Living) {
    super.attackTarget(t);
    if (this.knockdownPeople && prob(15) && t instanceof Carbon) {
      t.paralyze(40);
      t.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} knocks down ${escapeHtml(t.name)}!</span>`, `<span class='userdanger'>${escapeHtml(this.name)} knocks you down!</span>`);
    }
  }
}

// Override Machine: the machine rises up
world.events.on("animateMachine", (M: Machinery, ai: AI) => {
  const T = M.getTurf();
  if (!T) return;
  const mimic = world.spawn<MachineMimic>("/mob/living/simple_animal/hostile/mimic/copy/machine", T);
  mimic.copyMachine(M, ai);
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
    H.adjustBruteLoss(Math.max(0, 80 - H.bruteLoss));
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
      R.laws = { ...this.masterAI.laws, zeroth: this.masterAI.laws.zerothBorg ?? this.masterAI.laws.zeroth };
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


// Devices from game/objects/items/devices that had nothing behind their typetree vars: the anomaly neutralizer, the
// pipe painter, the pressure plate, the desynchronizer, the forcefield projector, the reverse bear trap and the power
// sink
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { Mob, NODROP } from "../../engine/mob";
import { CLICK_CD_MELEE } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { distance } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSobj, SSprocessing } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Cyborg } from "../mobs/silicon";
import { Anomaly } from "../effects/anomalies";
import { PIPE_PAINT_COLORS } from "./rpd";
import { Pipe } from "../atmos/atmosmachinery";
import { prompts } from "../input";
import { Signaler } from "./assembly";
import { FREQ_PRESSURE_PLATE } from "../communications";
import { secludedLocation } from "../components/stationloving";
import { LoopingSound } from "../looping_sound";
import { notifyGhosts } from "../mobs/observer";
import { Cable, Terminal, displayEnergy } from "../power/power";
import { Apc, APC_CHARGING, APC_FULLY_CHARGED } from "../power/apc";
import { explosion } from "../explosion";
import { messageAdmins } from "../announce";
import { areaCoord, keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { capitalize, strippedInput, displayTimeText, pTheir, pTheyre, prob, theName } from "../util";
import { SPAN_CLOWN, SPAN_COMMAND, SPAN_REALLYBIG, type SpeechArgs } from "../speech";
import { EMAGGED } from "../../engine/obj";
import { Traitor } from "../antag/traitor";

/** \the [thing] */
const the = (A: Atom) => e(theName(A.name));

/** /obj/item/anomaly_neutralizer: one use */
export class AnomalyNeutralizer extends Item {
  override type = "/obj/item/anomaly_neutralizer";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity || !target) return;
    if (target instanceof Anomaly) {
      user.toChat(`<span class='notice'>The circuitry of ${e(this.name)} fries from the strain of neutralizing ${e(target.name)}!</span>`);
      target.anomalyNeutralize();
      this.qdel();
    }
  }
}

/** /obj/item/pipe_painter */
export class PipePainter extends Item {
  override type = "/obj/item/pipe_painter";
  paintColor = "grey";

  override afterAttack(A: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(A, user, proximity);
    // Make sure we only paint adjacent items
    if (!proximity || !(A instanceof Pipe)) return;
    if (A.paint(PIPE_PAINT_COLORS[this.paintColor])) {
      this.playSound("sound/machines/click.ogg", 50, true);
      user.visibleMessage(`<span class='notice'>${e(user.name)} paints ${the(A)} ${this.paintColor}.</span>`, `<span class='notice'>You paint ${the(A)} ${this.paintColor}.</span>`);
    }
  }
  override attackSelf(user: Mob) {
    void prompts.choose(user, "Pipe painter", Object.keys(PIPE_PAINT_COLORS)).then((c) => {
      if (c) this.paintColor = c;
    });
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It is set to ${this.paintColor}.</span>`);
    return out;
  }
}

/** /obj/item/pressure_plate: under a floor tile, a click under your feet and a signal a second later */
export class PressurePlate extends Item {
  override type = "/obj/item/pressure_plate";
  triggerMob = true;
  triggerItem = false;
  triggerSilent = false;
  sigdev: Signaler | null = null;
  roundstartSignaller = false;
  roundstartSignallerFreq = FREQ_PRESSURE_PLATE;
  roundstartSignallerCode = 30;
  roundstartHide = false;
  removableSignaller = true;
  active = false;
  canTrigger = true;
  triggerDelay = 10;
  private readonly tileOverlay = { icon: "icons/turf/floors", state: "pp_overlay" };
  /** The turf the tile overlay went on */
  private overlaidOn: Turf | null = null;

  override initialize() {
    super.initialize();
    if (this.roundstartSignaller) {
      this.sigdev = world.spawn<Signaler>("/obj/item/assembly/signaler", null);
      this.sigdev.code = this.roundstartSignallerCode;
      this.sigdev.setFrequency(this.roundstartSignallerFreq);
      if (this.loc?.isTurf() && this.loc.isType("/turf/open")) this.hide(true);
    }
  }

  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (!this.canTrigger || !this.active) return;
    if (this.triggerMob && AM instanceof Living) AM.toChat("<span class='warning'>You feel something click beneath you!</span>");
    else if (!this.triggerItem) return;
    this.canTrigger = false;
    this.addTimer(() => this.trigger(), this.triggerDelay);
  }

  trigger() {
    this.canTrigger = true;
    this.sigdev?.signal();
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof Signaler && !this.sigdev && this.removableSignaller && user.transferItemTo(I, this)) {
      this.sigdev = I;
      user.toChat(`<span class='notice'>You attach ${e(I.name)} to ${e(this.name)}!</span>`);
    }
    return super.attackBy(I, user);
  }

  override attackSelf(user: Mob) {
    if (this.removableSignaller && this.sigdev) {
      user.toChat(`<span class='notice'>You remove ${e(this.sigdev.name)} from ${e(this.name)}</span>`);
      if (!user.putInHands(this.sigdev, false)) this.sigdev.forceMove(this.getTurf());
      this.sigdev = null;
    }
    super.attackSelf(user);
  }

  /** hide(): armed under the floor, its overlay on the tile */
  hide(yes: boolean) {
    if (yes) {
      this.invisibility = 101;
      this.anchored = true;
      this.iconState = "";
      this.active = true;
      this.canTrigger = true;
      if (this.loc) {
        this.loc.addOverlay(this.tileOverlay);
        this.overlaidOn = this.loc as Turf;
      }
    } else {
      this.invisibility = Number(initial(this.type, "invisibility") ?? 0);
      this.anchored = false;
      this.iconState = String(initial(this.type, "iconState"));
      this.active = false;
      this.loc?.cutOverlay(this.tileOverlay);
    }
    this.updateIcon();
  }
}

/** /obj/effect/abstract/sync_holder: a pocket a fraction of a second in the future */
export class SyncHolder extends Obj {
  override type = "/obj/effect/abstract/sync_holder";
  override anchored = true;
  override destroy() {
    const T = this.getTurf();
    for (const AM of [...this.contents]) (AM as Movable).forceMove(T);
    super.destroy();
  }
  /** No dropping spaghetti out of your spacetime pocket */
  override allowDrop() {
    return true;
  }
}

/** /obj/item/desynchronizer */
export class Desynchronizer extends Item {
  override type = "/obj/item/desynchronizer";
  maxDuration = 3000;
  duration = 300;
  lastUse = 0;
  nextUse = 0;
  syncHolder: SyncHolder | null = null;

  override attackSelf(user: Mob) {
    if (world.time < this.nextUse) return user.toChat(`<span class='warning'>${e(this.name)} is still recharging.</span>`);
    if (!this.syncHolder) this.desync(user);
    else this.resync();
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (world.time < this.nextUse) out.push(`<span class='warning'>Time left to recharge: ${displayTimeText(this.nextUse - world.time)}</span>`);
    out.push(`<span class='notice'>Alt-click to customize the duration. Current duration: ${displayTimeText(this.duration)}.</span>`);
    out.push("<span class='notice'>Can be used again to interrupt the effect early. The recharge time is the same as the time spent in desync.</span>");
    return out;
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, user.isType("/mob/living/carbon/monkey"))) return true;
    void prompts.num(user, "Desynchronizer", "Set the duration (5-300):", this.duration / 10).then((n) => {
      if (!n) return;
      this.duration = Math.min(Math.max(n * 10, 50), this.maxDuration);
      user.toChat(`<span class='notice'>You set the duration to ${displayTimeText(this.duration)}.</span>`);
    });
    return true;
  }

  desync(user: Mob) {
    if (this.syncHolder) return;
    const T = user.getTurf();
    this.syncHolder = world.spawn<SyncHolder>("/obj/effect/abstract/sync_holder", T);
    world.spawn("/obj/effect/temp_visual/desynchronizer", T);
    user.toChat(`<span class='notice'>You activate ${e(this.name)}, desynchronizing yourself from the present. You can still see your surroundings, but you feel eerily dissociated from reality.</span>`);
    user.forceMove(this.syncHolder);
    secludedLocation(user);
    this.lastUse = world.time;
    this.iconState = "desynchronizer-on";
    this.updateIcon();
    this.addTimer(() => this.resync(), this.duration);
  }

  resync() {
    world.spawn("/obj/effect/temp_visual/desynchronizer", this.syncHolder?.getTurf() ?? null);
    this.syncHolder?.qdel();
    this.syncHolder = null;
    this.iconState = String(initial(this.type, "iconState"));
    this.updateIcon();
    this.nextUse = world.time + (world.time - this.lastUse);
  }

  override destroy() {
    this.resync();
    super.destroy();
  }
}

/** /obj/item/forcefield_projector */
export class ForcefieldProjector extends Item {
  override type = "/obj/item/forcefield_projector";
  maxShieldIntegrity = 250;
  shieldIntegrity = 250;
  maxFields = 3;
  readonly currentFields = new Set<ProjectedForcefield>();
  fieldDistanceLimit = 7;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    // check_allowed_items(target, not_inside = TRUE)
    if (this.loc === target || target.holds(this) || (!target.loc?.isTurf() && !target.isTurf())) return;
    if (target instanceof ProjectedForcefield && target.generator === this) {
      user.toChat(`<span class='notice'>You deactivate ${e(target.name)}.</span>`);
      target.qdel();
      return;
    }
    const T = target.getTurf();
    if (!T) return;
    if (T.contents.some((c) => c instanceof ProjectedForcefield)) return user.toChat("<span class='warning'>There is already a forcefield in that location!</span>");
    if (T.density) return;
    if (distance(T, this) > this.fieldDistanceLimit) return;
    if (this.currentFields.size >= this.maxFields) return user.toChat(`<span class='warning'>${e(this.name)} cannot sustain any more forcefields!</span>`);
    this.playSound("sound/weapons/resonator_fire.ogg", 50, true);
    user.visibleMessage(`<span class='warning'>${e(user.name)} projects a forcefield!</span>`, "<span class='notice'>You project a forcefield.</span>");
    const F = world.spawn<ProjectedForcefield>("/obj/structure/projected_forcefield", T);
    F.generator = this;
    this.currentFields.add(F);
    user.changeNextMove(CLICK_CD_MELEE);
  }

  override attackSelf(user: Mob) {
    if (!this.currentFields.size) return;
    user.toChat(`<span class='notice'>You deactivate ${e(this.name)}, disabling all active forcefields.</span>`);
    for (const F of [...this.currentFields]) F.qdel();
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It is currently sustaining ${this.currentFields.size}/${this.maxFields} fields, and it's ${Math.round((this.shieldIntegrity / this.maxShieldIntegrity) * 100)}% charged.</span>`);
    return out;
  }

  process() {
    if (!this.currentFields.size) this.shieldIntegrity = Math.min(this.shieldIntegrity + 4, this.maxShieldIntegrity);
    // Fields degrade slowly over time
    else this.shieldIntegrity = Math.max(this.shieldIntegrity - this.currentFields.size, 0);
    for (const F of [...this.currentFields]) if (this.shieldIntegrity <= 0 || distance(F, this) > this.fieldDistanceLimit) F.qdel();
  }
}

/** /obj/structure/projected_forcefield: its damage drains the projector instead */
export class ProjectedForcefield extends Obj {
  override type = "/obj/structure/projected_forcefield";
  override anchored = true;
  override density = true;
  generator: ForcefieldProjector | null = null;

  override destroy() {
    this.visibleMessage(`<span class='warning'>${e(this.name)} flickers and disappears!</span>`);
    this.playSound("sound/weapons/resonator_blast.ogg", 25, true);
    this.generator?.currentFields.delete(this);
    this.generator = null;
    super.destroy();
  }

  override canPass(mover: Movable, target: Turf | null): boolean {
    const PASSGLASS = 1 << 1;
    if (mover && mover.passFlags & PASSGLASS) return true;
    void target;
    return !this.density;
  }

  override playAttackSound() {
    this.playSound("sound/weapons/egloves.ogg", 80, true);
  }

  override takeDamage(amount: number, _damageType: "brute" | "burn" = "brute", _flag: import("../../engine/obj").ArmorType = "melee", sound = true): number {
    if (sound) this.playAttackSound();
    if (this.generator) this.generator.shieldIntegrity = Math.max(this.generator.shieldIntegrity - amount, 0);
    return 0;
  }
}

/** /obj/item/reverse_bear_trap: a minute on the kitchen timer, then the jaws open */
export class ReverseBearTrap extends Item {
  override type = "/obj/item/reverse_bear_trap";
  ticking = false;
  /** Seconds remaining until pop */
  timeLeft = 60;
  /** Chance per fiddle to get the trap off your head */
  escapeChance = 0;
  struggling = false;
  /** HAS_TRAIT_FROM(src, TRAIT_NODROP, REVERSE_BEAR_TRAP_TRAIT) */
  private locked = false;
  soundloop!: LoopingSound;
  soundloop2!: LoopingSound;

  override initialize() {
    super.initialize();
    this.soundloop = new LoopingSound("/datum/looping_sound/reverse_bear_trap", [this]);
    this.soundloop2 = new LoopingSound("/datum/looping_sound/reverse_bear_trap_beep", [this]);
  }
  override destroy() {
    this.soundloop?.qdel();
    this.soundloop2?.qdel();
    SSprocessing.processing.delete(this);
    super.destroy();
  }

  process() {
    if (!this.ticking) return;
    this.timeLeft--;
    // Beepbeepbeepbeepbeep
    this.soundloop2.midLength = Math.max(0.5, this.timeLeft - 5);
    if (!this.timeLeft || !(this.loc instanceof Living)) {
      this.playSound("sound/machines/microwave/microwave-end.ogg", 100, false);
      this.soundloop.stop();
      this.soundloop2.stop();
      if (this.loc instanceof Mob) this.loc.toChat("<span class='userdanger'>*ding*</span>");
      this.addTimer(() => this.snap(), 2);
    }
  }

  private setLocked(on: boolean) {
    this.locked = on;
    if (on) this.itemFlags |= NODROP;
    else this.itemFlags &= ~NODROP;
  }

  /** attack_hand() while it's on your head: fiddle with the padlock */
  override attackHandWorn(user: Mob): boolean {
    if (!(user instanceof Human) || user.slots.head !== this) return false;
    if (!this.locked || this.struggling) return false;
    void this.struggle(user);
    return true;
  }

  private async struggle(C: Human) {
    this.struggling = true;
    const t = this.timeLeft;
    const fearString = t <= 5 ? "agonizingly" : t <= 20 ? "desperately" : t <= 40 ? "panickedly" : t <= 50 ? "shakily" : "";
    C.visibleMessage(`<span class='danger'>${e(C.name)} fiddles with and pulls at ${e(this.name)}...</span>`, `<span class='danger'>You ${fearString} try to pull at ${e(this.name)}...</span>`, "<i>You hear clicking and ticking.</i>");
    if (!(await C.doAfter(20, this))) {
      this.struggling = false;
      return;
    }
    if (!prob(this.escapeChance)) {
      C.toChat("<span class='warning'>It doesn't budge!</span>");
      this.escapeChance++;
    } else {
      C.visibleMessage(`<span class='warning'>The lock on ${e(C.name)}'s ${e(this.name)} pops open!</span>`, "<span class='userdanger'>You force open the padlock!</span>", "<i>You hear a single, pronounced click!</i>");
      this.setLocked(false);
    }
    this.struggling = false;
  }

  override async attack(target: Mob, user: Mob) {
    const head = () => (target as Mob & { slots?: { head?: Item | null } }).slots?.head ?? null;
    if (head()) {
      user.toChat(`<span class='warning'>Remove ${pTheir(target)} headgear first!</span>`);
      return;
    }
    target.visibleMessage(`<span class='warning'>${e(user.name)} starts forcing ${e(this.name)} onto ${e(target.name)}'s head!</span>`, `<span class='userdanger'>${e(target.name)} starts forcing ${e(this.name)} onto your head!</span>`, "<i>You hear clanking.</i>");
    user.toChat(`<span class='danger'>You start forcing ${e(this.name)} onto ${e(target.name)}'s head...</span>`);
    if (!(await user.doAfter(30, target)) || head()) return;
    target.visibleMessage(`<span class='warning'>${e(user.name)} forces and locks ${e(this.name)} onto ${e(target.name)}'s head!</span>`, `<span class='userdanger'>${e(target.name)} locks ${e(this.name)} onto your head!</span>`, "<i>You hear a click, and then a timer ticking down.</i>");
    user.toChat(`<span class='danger'>You force ${e(this.name)} onto ${e(target.name)}'s head and click the padlock shut.</span>`);
    if (user instanceof Human) user.dropItemToGround(this);
    else user.dropItem(this);
    if (target instanceof Human) target.equipToSlot(this, "head");
    this.arm();
    notifyGhosts(`${user.name} put a reverse bear trap on ${target.name}!`, { source: this, action: "orbit", sound: "sound/machines/beep.ogg" });
  }

  snap() {
    this.reset();
    const H = this.loc;
    if (!(H instanceof Human) || H.slots.head !== this) {
      this.visibleMessage(`<span class='warning'>${e(this.name)}'s jaws snap open with an ear-piercing crack!</span>`);
      this.playSound("sound/effects/snap.ogg", 75, true);
      return;
    }
    const jill = H;
    jill.visibleMessage(`<span class='boldwarning'>${e(this.name)} goes off in ${e(jill.name)}'s mouth, ripping ${pTheir(jill)} head apart!</span>`, `<span class='userdanger'>${e(this.name)} goes off!</span>`);
    jill.emote("scream");
    this.playSound("sound/effects/snap.ogg", 75, true);
    this.playSound("sound/effects/splat.ogg", 50, true);
    jill.applyDamage(9999, "brute", "head");
    // Just in case, for some reason, they're still alive
    jill.death();
    // flash_color(jill, "#FF0000", 100)
    jill.client?.sendFx({ kind: "color", colorSteps: [{ matrix: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], ms: 0 }, { matrix: null, ms: 10000 }] });
  }

  reset() {
    this.ticking = false;
    this.setLocked(false);
    this.soundloop.stop();
    this.soundloop2.stop();
    SSprocessing.processing.delete(this);
  }

  /** arm(): hulen */
  arm() {
    this.ticking = true;
    // We keep these vars until re-arm, for tracking purposes
    this.escapeChance = 0;
    this.timeLeft = 60;
    this.setLocked(true);
    this.soundloop.start();
    this.soundloop2.midLength = Number(initial("/datum/looping_sound/reverse_bear_trap_beep", "midLength") ?? 0);
    this.soundloop2.start();
    SSprocessing.processing.add(this);
  }
}

/** /obj/item/megaphone: held in the active hand, what you say goes out loud, every five seconds */
export class Megaphone extends Item {
  override type = "/obj/item/megaphone";
  spamcheck = 0;
  voicespan: string[] = [SPAN_COMMAND];
  /** RegisterSignal(M, COMSIG_MOB_SAY): equipped into a hand */
  readonly listening = new Set<Mob>();

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is uttering ${pTheir(user)} last words into ${the(this)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    // So they dont have to worry about recharging
    this.spamcheck = 0;
    // He must have died while coding this
    user.say("AAAAAAAAAAAARGHHHHH");
    return SuicideDamage.Oxy;
  }

  override equipped(M: Mob, slot: string) {
    super.equipped(M, slot);
    if (slot === "l_hand" || slot === "r_hand") this.listening.add(M);
    else this.listening.delete(M);
  }
  override dropped(M: Mob) {
    super.dropped(M);
    this.listening.delete(M);
  }

  /** handle_speech() */
  handleSpeech(user: Mob, args: SpeechArgs) {
    if (user.getActiveHeld() !== this) return;
    if (this.spamcheck > world.time) {
      user.toChat(`<span class='warning'>${capitalize(the(this))} needs to recharge!</span>`);
      return;
    }
    this.playSound("sound/items/megaphone.ogg", 100, false, 1);
    this.spamcheck = world.time + 50;
    for (const span of this.voicespan) if (!args.spans.includes(span)) args.spans.push(span);
  }

  override emagAct(user: Mob | null): boolean {
    if (this.objFlags & EMAGGED) return false;
    user?.toChat(`<span class='warning'>You overload ${the(this)}'s voice synthesizer.</span>`);
    this.objFlags |= EMAGGED;
    this.voicespan = [SPAN_REALLYBIG, "userdanger"];
    return true;
  }
}

/** The clown's: something that should not exist */
export class ClownMegaphone extends Megaphone {
  override type = "/obj/item/megaphone/clown";
  override voicespan: string[] = [SPAN_CLOWN];
}

world.events.on("mobSay", (M: Mob, args: SpeechArgs) => {
  for (const I of M.held) if (I instanceof Megaphone && I.listening.has(M)) I.handleSpeech(M, args);
});

/** /obj/item/doorCharge: the traitor's airlock charge */
export class DoorCharge extends Item {
  override type = "/obj/item/doorCharge";
  override exAct(severity: number) {
    switch (severity) {
      case 1:
        this.visibleMessage(`<span class='warning'>${e(this.name)} detonates!</span>`);
        explosion(this.loc, 0, 2, 1, null, true, false, 4);
        this.qdel();
        break;
      case 2:
        if (prob(50)) this.exAct(1);
        break;
      case 3:
        if (prob(25)) this.exAct(1);
        break;
    }
  }
  override destroy() {
    const A = this.loc as (Atom & { charge?: Item | null }) | null;
    if (A?.isType("/obj/machinery/door/airlock") && A.charge === this) A.charge = null;
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    // No nuke ops because the device is excluded from nuclear
    if (user.mind?.hasAntagDatum(Traitor)) out.push("A small explosive device that can be used to sabotage airlocks to cause an explosion upon opening. To apply, remove the airlock's maintenance panel and place it within.");
    else out.push("A small, suspicious object that feels lukewarm when held.");
    return out;
  }
}

/** /obj/item/electroadaptive_pseudocircuit: the engineering cyborg's stand-in for simple circuit boards */
export class ElectroadaptivePseudocircuit extends Item {
  override type = "/obj/item/electroadaptive_pseudocircuit";
  recharging = false;
  /** How many circuits the pseudocircuit has left */
  circuits = 5;
  /** Circuits consumable for material */
  static readonly recycleableCircuits = ["/obj/item/electronics/firelock", "/obj/item/electronics/airalarm", "/obj/item/electronics/firealarm", "/obj/item/electronics/apc"];

  override initialize() {
    super.initialize();
    this.maptext = String(this.circuits);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.isType("/mob/living/silicon/robot")) {
      out.push(`<span class='notice'>It has material for <b>${this.circuits}</b> circuit${this.circuits === 1 ? "" : "s"}. Use the pseudocircuit on existing circuits to gain material.</span>\n
\t\t<span class='notice'>Serves as a substitute for <b>fire/air alarm</b>, <b>firelock</b>, and <b>APC</b> electronics.</span>\n
\t\t<span class='notice'>It can also be used on an APC with no power cell to <b>fabricate a low-capacity cell</b> at a high power cost.</span>`);
    }
    return out;
  }

  /** adapt_circuit(): the power, a charge and material; the circuit magic itself is done by whatever it's used on */
  adaptCircuit(R: Mob, circuitCost = 0): boolean {
    if (R.destroyed || !(R instanceof Cyborg)) return false;
    if (!R.cell) {
      R.toChat("<span class='warning'>You need a power cell installed for that.</span>");
      return false;
    }
    if (!R.cell.use(circuitCost)) {
      R.toChat(`<span class='warning'>You don't have the energy for that (you need ${displayEnergy(circuitCost)}.)</span>`);
      return false;
    }
    if (this.recharging) {
      R.toChat(`<span class='warning'>${e(this.name)} needs some time to recharge first.</span>`);
      return false;
    }
    if (!this.circuits) {
      R.toChat(`<span class='warning'>You need more material. Use ${e(this.name)} on existing simple circuits to break them down.</span>`);
      return false;
    }
    R.playSound("sound/items/rped.ogg", 50, true);
    this.recharging = true;
    this.circuits--;
    this.maptext = String(this.circuits);
    this.iconState = `${initial(this.type, "iconState")}_recharging`;
    this.updateIcon();
    // 40W of cost for one fabrication = 20 seconds of recharge time; this is to prevent spamming
    const rechargeTime = Math.min(600, circuitCost * 5);
    this.addTimer(() => this.recharge(), rechargeTime);
    return true;
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity) return;
    if (!ElectroadaptivePseudocircuit.recycleableCircuits.some((t) => target.isType(t))) return;
    this.circuits++;
    this.maptext = String(this.circuits);
    user.visibleMessage(`<span class='notice'>User breaks down ${e(target.name)} with ${e(this.name)}.</span>`, `<span class='notice'>You recycle ${e(target.name)} into ${e(this.name)}. It now has material for <b>${this.circuits}</b> circuits.</span>`);
    user.playSound("sound/items/deconstruct.ogg", 50, true);
    target.qdel();
  }

  recharge() {
    this.playSound("sound/machines/chime.ogg", 25, true);
    this.recharging = false;
    this.iconState = String(initial(this.type, "iconState"));
    this.updateIcon();
  }
}

/** The power sink's modes */
export enum PowersinkMode {
  Disconnected = 0,
  ClampedOff = 1,
  Operating = 2,
}

/** /obj/item/powersink: drains the grid, then the APCs' cells, until it's full and explodes */
export class Powersink extends Item {
  override type = "/obj/item/powersink";
  /** Amount of power to drain per tick */
  drainRate = 2000000;
  powerDrained = 0;
  /** Maximum power that can be drained before exploding */
  maxPower = 6e8;
  mode = PowersinkMode.Disconnected;
  /** Stop spam, only warn the admins once that we are about to boom */
  adminsWarned = false;
  attached: Cable | null = null;

  override updateIconState() {
    this.iconState = `powersink${this.mode === PowersinkMode.Operating ? 1 : 0}`;
  }

  setMode(value: PowersinkMode) {
    if (value === this.mode) return;
    switch (value) {
      case PowersinkMode.Disconnected:
        this.attached = null;
        if (this.mode === PowersinkMode.Operating) SSobj.processing.delete(this);
        this.anchored = false;
        this.density = false;
        break;
      case PowersinkMode.ClampedOff:
        if (!this.attached) return;
        if (this.mode === PowersinkMode.Operating) SSobj.processing.delete(this);
        this.anchored = true;
        this.density = true;
        break;
      case PowersinkMode.Operating:
        if (!this.attached) return;
        SSobj.processing.add(this);
        this.anchored = true;
        this.density = true;
        break;
    }
    this.mode = value;
    this.updateIcon();
    this.lightRange = 0;
  }

  override attackBy(I: Item, user: Mob) {
    if (I.toolBehaviour !== "screwdriver") return super.attackBy(I, user);
    if (this.mode === PowersinkMode.Disconnected) {
      const T = this.loc;
      if (T?.isTurf() && !T.intact) {
        this.attached = (T.contents.find((c) => c instanceof Cable) as Cable | undefined) ?? null;
        if (!this.attached) user.toChat("<span class='warning'>This device must be placed over an exposed, powered cable node!</span>");
        else {
          this.setMode(PowersinkMode.ClampedOff);
          user.visibleMessage(`${e(user.name)} attaches ${the(this)} to the cable.`, `<span class='notice'>You attach ${the(this)} to the cable.</span>`, "<span class='italics'>You hear some wires being connected to something.</span>");
        }
      } else user.toChat("<span class='warning'>This device must be placed over an exposed, powered cable node!</span>");
    } else {
      this.setMode(PowersinkMode.Disconnected);
      user.visibleMessage(`${e(user.name)} detaches ${the(this)} from the cable.`, `<span class='notice'>You detach ${the(this)} from the cable.</span>`, "<span class='italics'>You hear some wires being disconnected from something.</span>");
    }
    return true;
  }

  override attackPaw(_user: Mob) {
    return true;
  }
  override attackAI(_user: Mob) {
    return true;
  }

  override attackHand(user: Mob): boolean {
    const picked = super.attackHand(user);
    switch (this.mode) {
      case PowersinkMode.Disconnected:
        return picked;
      case PowersinkMode.ClampedOff:
        user.visibleMessage(`${e(user.name)} activates ${the(this)}!`, `<span class='notice'>You activate ${the(this)}.</span>`, "<span class='italics'>You hear a click.</span>");
        messageAdmins(`Power sink activated by ${keyName(user)} at ${areaCoord(this)}`);
        log(LogCategory.Game, `Power sink activated by ${keyName(user)} at ${areaCoord(this)}`);
        this.setMode(PowersinkMode.Operating);
        return true;
      case PowersinkMode.Operating:
        user.visibleMessage(`${e(user.name)} deactivates ${the(this)}!`, `<span class='notice'>You deactivate ${the(this)}.</span>`, "<span class='italics'>You hear a click.</span>");
        this.setMode(PowersinkMode.ClampedOff);
        return true;
    }
    return picked;
  }

  process() {
    if (!this.attached) {
      this.setMode(PowersinkMode.Disconnected);
      return;
    }
    const PN = this.attached.powernet;
    if (PN) {
      this.lightRange = 5;
      // Found a powernet, so drain up to max power from it
      const drained = Math.min(this.drainRate, this.attached.newavail());
      this.attached.addDelayedload(drained);
      this.powerDrained += drained;
      // If tried to drain more than available on powernet, now look for APCs and drain their cells
      if (drained < this.drainRate) {
        for (const T of PN.nodes) {
          if (T instanceof Terminal && T.master instanceof Apc) {
            const A = T.master;
            if (A.operating && A.cell) {
              A.cell.charge = Math.max(0, A.cell.charge - 50);
              this.powerDrained += 50;
              // If the cell was full, it's no longer full
              if (A.charging === APC_FULLY_CHARGED) A.charging = APC_CHARGING;
            }
          }
          if (drained >= this.drainRate) break;
        }
      }
    }
    if (this.powerDrained > this.maxPower * 0.98) {
      if (!this.adminsWarned) {
        this.adminsWarned = true;
        messageAdmins(`Power sink at (${this.x},${this.y},${this.z}) is 95% full. Explosion imminent.`);
      }
      this.playSound("sound/effects/screech.ogg", 100, true, 1);
    }
    if (this.powerDrained >= this.maxPower) {
      explosion(this.loc, 4, 8, 16, 32);
      this.qdel();
      return PROCESS_KILL;
    }
    return undefined;
  }
}

// turf/levelupdate(): a floor tile laid over a pressure plate hides and arms it; taking it up shows it again
world.events.on("turfChanged", (fresh: Turf) => {
  for (const c of fresh.contents) if (c instanceof PressurePlate && c.level === 1) c.hide(!!fresh.intact);
});

registerType("/obj/item/anomaly_neutralizer", AnomalyNeutralizer);
registerType("/obj/item/pipe_painter", PipePainter);
registerType("/obj/item/pressure_plate", PressurePlate);
registerType("/obj/effect/abstract/sync_holder", SyncHolder);
registerType("/obj/item/desynchronizer", Desynchronizer);
registerType("/obj/item/forcefield_projector", ForcefieldProjector);
registerType("/obj/structure/projected_forcefield", ProjectedForcefield);
registerType("/obj/item/reverse_bear_trap", ReverseBearTrap);
registerType("/obj/item/powersink", Powersink);
registerType("/obj/item/electroadaptive_pseudocircuit", ElectroadaptivePseudocircuit);
registerType("/obj/item/doorCharge", DoorCharge);
registerType("/obj/item/megaphone", Megaphone);
registerType("/obj/item/megaphone/clown", ClownMegaphone);

// The malfunctioning AI. Ported from modules/antagonists/traitor/equipment/Malf_Modules.dm, the AI parts of
// antagonists/traitor/datum_traitor.dm, and the malf procs of silicon/ai/ai.dm and modules/power/apc.dm.
//
// A traitor AI gets a zeroth law, a Syndicate radio and the Malfunction module picker. It earns processing time by
// hacking APCs (a minute each, through the APC's interface) and spends it on modules: one-shot station-wide
// sabotage, ranged abilities that overload or animate machines, passive upgrades, and the doomsday device, which
// wipes out all organic life on the station if the AI survives its countdown. It can also shunt its core processes
// into a hacked APC, leaving a copy that speaks with its voice.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { AI, Cyborg, Silicon } from "../mobs/silicon";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, AssassinateObjective, ProtectObjective, Objective, allAntags } from "./antag";
import { Apc, apcsList, type MalfAI as ApcMalfAI } from "../power/apc";
import { Door } from "../machinery/doors";
import { Machinery, BROKEN, NOPOWER } from "../machinery/machinery";
import { Camera } from "../machinery/camera";
import { cameranet } from "../silicon/cameranet";
import { explosion } from "../explosion";
import { priorityAnnounce, minorAnnounce, setSecurityLevel } from "../announce";
import { registerUI } from "../ui";
import { prompts } from "../input";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { SSfastprocess, SSmachines } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { SSshuttle } from "../shuttle/emergency";
import { SSticker } from "../ticker";
import { nukePinpointerMode } from "../items/gear";
import { addVerb } from "../verbs";
import { prob, rand, pick } from "../util";
import type { Player } from "../../net/player";
import { log, LogCategory } from "../../log";
import { ChatType } from "@vmstation/shared";

const ICON = "icons/mob/actions/actions_AI";
/** DEFAULT_DOOMSDAY_TIMER: 450 seconds */
const DEFAULT_DOOMSDAY_TIMER = 4500;
const DOOMSDAY_ANNOUNCE_INTERVAL = 600;
/** CONFIG traitor_objectives_amount */
const TRAITOR_OBJECTIVES_AMOUNT = 2;
const e = escapeHtml;

/** GLOB.blacklisted_malf_machines */
const BLACKLISTED_MALF_MACHINES = [
  "/obj/machinery/field/containment", "/obj/machinery/power/supermatter_crystal", "/obj/machinery/doomsday_device",
  "/obj/machinery/nuclearbomb", "/obj/machinery/syndicatebomb",
];
const blacklisted = (M: Atom) => BLACKLISTED_MALF_MACHINES.some((t) => M.isType(t));

// ---- objectives (game/gamemodes/objective.dm) ----

/** /datum/objective/block: no organics escape alive */
class BlockObjective extends Objective {
  explanation = "Do not allow any organic lifeforms to escape on the shuttle alive.";
  check() {
    if (SSshuttle.mode !== "endgame") return true;
    for (const p of world.players) {
      const M = p.mob;
      if (M instanceof Living && M.stat !== Stat.Dead && !(M instanceof Silicon) && SSshuttle.escaped(M)) return false;
    }
    return true;
  }
}
/** /datum/objective/purge: no mutant humanoids on the shuttle */
class PurgeObjective extends Objective {
  explanation = "Ensure no mutant humanoid species are present aboard the escape shuttle.";
  check() {
    if (SSshuttle.mode !== "endgame") return true;
    for (const p of world.players) {
      const M = p.mob;
      if (M instanceof Human && M.stat !== Stat.Dead && SSshuttle.escaped(M) && M.species.id !== "human") return false;
    }
    return true;
  }
}
/** /datum/objective/robot_army: eight cyborgs synced to the AI */
class RobotArmyObjective extends Objective {
  explanation = "Have at least eight active cyborgs synced to you.";
  check() {
    const ai = (this.owner as MalfAntag).ai;
    let counter = 0;
    for (const R of world.mobs) if (R instanceof Cyborg && R.connectedAi === ai && R.stat !== Stat.Dead) counter++;
    return counter >= 8;
  }
}
/** /datum/objective/maroon: the target must not escape alive */
class MaroonObjective extends Objective {
  target: Human | null = null;
  explanation = "Free objective.";
  setTarget(t: Human | null) {
    this.target = t;
    this.explanation = t ? `Prevent ${t.realName}, the ${t.job}, from escaping alive.` : "Free objective.";
  }
  check() {
    const t = this.target;
    return !t || t.destroyed || t.stat === Stat.Dead || !SSshuttle.escaped(t);
  }
}
/** /datum/objective/survive/exist: the AI only has to exist */
class ExistObjective extends Objective {
  explanation = "Stay alive until the end.";
  check() {
    const ai = (this.owner as MalfAntag).ai;
    return !ai.destroyed && ai.stat !== Stat.Dead;
  }
}

// ---- the AI's malf actions (/datum/action/innate/ai) ----

/** /datum/action/innate/ai: an ability button with uses and a shared cooldown */
export abstract class MalfAction {
  abstract id: string;
  abstract name: string;
  abstract desc: string;
  abstract buttonIconState: string;
  /** Multiple uses of the same power */
  uses = 1;
  initialUses = 1;
  /** Uses are spent on each activation */
  autoUseUses = true;
  /** The time in deciseconds before any more modules can be used */
  cooldownPeriod = 0;
  active = false;
  constructor(public ownerAI: AI) {}

  isAvailable() {
    return !(this.ownerAI.malfCooldown > world.time) && !this.ownerAI.incapacitated();
  }

  /** Trigger() */
  trigger() {
    if (!this.isAvailable()) return;
    this.activate();
    if (this.autoUseUses) this.adjustUses(-1);
    if (this.cooldownPeriod) this.ownerAI.malfCooldown = world.time + this.cooldownPeriod;
  }

  abstract activate(): void;

  /** adjust_uses() */
  adjustUses(amt: number, silent = false) {
    this.uses += amt;
    if (!silent && this.uses) this.ownerAI.toChat(`<span class='notice'>${e(this.name)} now has <b>${this.uses}</b> use${this.uses > 1 ? "s" : ""} remaining.</span>`);
    if (!this.uses) {
      if (this.initialUses > 1) this.ownerAI.toChat(`<span class='warning'>${e(this.name)} has run out of uses!</span>`);
      removeAction(this.ownerAI, this);
    }
  }

  /** The button's description, with the uses remaining */
  descWithUses() {
    return this.initialUses > 1 ? `${this.desc} It has ${this.uses} use${this.uses === 1 ? "" : "s"} remaining.` : this.desc;
  }
}

/** /datum/action/innate/ai/ranged: toggled on, the AI's next click on a target uses it */
abstract class RangedMalfAction extends MalfAction {
  override autoUseUses = false;
  abstract enableText: string;
  abstract disableText: string;
  override activate() {
    // linked_ability.toggle()
    const cur = rangedAbility.get(this.ownerAI);
    if (cur === this) {
      rangedAbility.delete(this.ownerAI);
      this.ownerAI.toChat(this.disableText);
    } else {
      rangedAbility.set(this.ownerAI, this);
      this.ownerAI.toChat(this.enableText);
    }
  }
  /** InterceptClickOn(): true if the click was used */
  abstract interceptClickOn(target: Atom): boolean;
  removeRanged(text: string | null) {
    rangedAbility.delete(this.ownerAI);
    if (text) this.ownerAI.toChat(text);
  }
  override adjustUses(amt: number, silent = false) {
    this.uses += amt;
    if (!silent && this.uses) this.ownerAI.toChat(`<span class='notice'>${e(this.name)} now has <b>${this.uses}</b> use${this.uses > 1 ? "s" : ""} remaining.</span>`);
    if (!this.uses) {
      if (this.initialUses > 1) this.ownerAI.toChat(`<span class='warning'>${e(this.name)} has run out of uses!</span>`);
      removeAction(this.ownerAI, this);
    }
  }
}
const rangedAbility = new WeakMap<AI, RangedMalfAction>();

/** The AI's malf action buttons */
const aiActions = new WeakMap<AI, MalfAction[]>();
function actionsOf(ai: AI) {
  let l = aiActions.get(ai);
  if (!l) aiActions.set(ai, (l = []));
  return l;
}
function grantAction(ai: AI, a: MalfAction) {
  actionsOf(ai).push(a);
  refreshButtons(ai);
}
function removeAction(ai: AI, a: MalfAction) {
  const l = actionsOf(ai);
  const i = l.indexOf(a);
  if (i >= 0) l.splice(i, 1);
  if (rangedAbility.get(ai) === a) rangedAbility.delete(ai);
  refreshButtons(ai);
}
function refreshButtons(ai: AI) {
  const picker = ai.malfPicker;
  ai.extraActions = [
    ...(picker ? [{ id: "malf_choose_modules", name: "Choose Module", icon: ICON, state: "robotic_factory" }] : []),
    ...actionsOf(ai).map((a) => ({ id: `malf_${a.id}`, name: `${a.name}${a.initialUses > 1 ? ` (${a.uses})` : ""}`, icon: ICON, state: a.buttonIconState })),
  ];
  ai.updateHud();
}

// Doomsday Device
class NukeStationAction extends MalfAction {
  id = "nuke_station";
  name = "Doomsday Device";
  desc = "Activates the doomsday device. This is not reversible.";
  buttonIconState = "doomsday_device";
  override autoUseUses = false;
  override activate() {
    const owner = this.ownerAI;
    const T = owner.getTurf();
    if (!T || world.level(T.z)?.trait !== "station") return void owner.toChat("<span class='warning'>You cannot activate the doomsday device while off-station!</span>");
    void prompts.alert(owner, "Send arming signal? (true = arm, false = cancel)", "purge_all_life()", ["confirm = TRUE;", "confirm = FALSE;"]).then((answer) => {
      if (answer !== "confirm = TRUE;") return;
      // Prevent activating an already active doomsday
      if (this.active) return;
      this.active = true;
      void this.setUsUpTheBomb();
    });
  }
  /** set_us_up_the_bomb() */
  async setUsUpTheBomb() {
    const owner = this.ownerAI;
    const sleep = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
    const gone = () => !owner || owner.destroyed;
    const sound = (f: string) => owner.client?.sendSound({ file: f, volume: 50 });
    owner.toChat("<span class='small boldannounce'>run -o -a 'selfdestruct'</span>");
    await sleep(5);
    if (gone()) return;
    owner.toChat("<span class='small boldannounce'>Running executable 'selfdestruct'...</span>");
    await sleep(rand(10, 30));
    if (gone()) return;
    sound("sound/misc/bloblarm");
    owner.toChat("<span class='userdanger'>!!! UNAUTHORIZED SELF-DESTRUCT ACCESS !!!</span>");
    owner.toChat("<span class='boldannounce'>This is a class-3 security violation. This incident will be reported to Central Command.</span>");
    for (let i = 1; i <= 3; i++) {
      await sleep(20);
      if (gone()) return;
      owner.toChat(`<span class='boldannounce'>Sending security report to Central Command.....${rand(0, 9) + rand(20, 30) * i}%</span>`);
    }
    await sleep(3);
    if (gone()) return;
    owner.toChat("<span class='small boldannounce'>auth 'akjv9c88asdf12nb' ******************</span>");
    sound("sound/items/timer");
    await sleep(30);
    if (gone()) return;
    owner.toChat("<span class='boldnotice'>Credentials accepted. Welcome, akjv9c88asdf12nb.</span>");
    sound("sound/misc/server-ready");
    await sleep(5);
    if (gone()) return;
    owner.toChat("<span class='boldnotice'>Arm self-destruct device? (Y/N)</span>");
    sound("sound/misc/compiler-stage1");
    await sleep(20);
    if (gone()) return;
    owner.toChat("<span class='small boldannounce'>Y</span>");
    await sleep(15);
    if (gone()) return;
    owner.toChat("<span class='boldnotice'>Confirm arming of self-destruct device? (Y/N)</span>");
    sound("sound/misc/compiler-stage2");
    await sleep(10);
    if (gone()) return;
    owner.toChat("<span class='small boldannounce'>Y</span>");
    await sleep(rand(15, 25));
    if (gone()) return;
    owner.toChat("<span class='boldnotice'>Please repeat password to confirm.</span>");
    sound("sound/misc/compiler-stage2");
    await sleep(14);
    if (gone()) return;
    owner.toChat("<span class='small boldannounce'>******************</span>");
    await sleep(40);
    if (gone()) return;
    owner.toChat("<span class='boldnotice'>Credentials accepted. Transmitting arming signal...</span>");
    sound("sound/misc/server-ready");
    await sleep(30);
    if (gone()) return;
    this.armDoomsday();
  }
  armDoomsday() {
    const owner = this.ownerAI;
    priorityAnnounce("Hostile runtimes detected in all station systems, please deactivate your AI to prevent possible damage to its morality core.", "Anomaly Alert", "sound/ai/aimalf");
    setSecurityLevel("delta");
    const DOOM = world.spawn<DoomsdayDevice>("/obj/machinery/doomsday_device", null);
    DOOM.loc = owner;
    owner.nuking = true;
    owner.doomsdayDevice = DOOM;
    DOOM.start();
    // Pinpointers start tracking the AI wherever it goes
    nukePinpointerMode.malfAI = owner;
    removeAction(owner, this);
  }
}

/** /obj/machinery/doomsday_device: inside the AI, counting down */
export class DoomsdayDevice extends Machinery {
  override type = "/obj/machinery/doomsday_device";
  override density = true;
  timing = false;
  detonationTimer = 0;
  nextAnnounce = 0;
  countdown: (Atom & { attach(a: Atom): void; start(): void; getValue: (a: Atom) => string | number | null }) | null = null;

  override initialize() {
    super.initialize();
    SSmachines.processing.delete(this);
    this.countdown = world.spawn("/obj/effect/countdown/doomsday", null) as unknown as DoomsdayDevice["countdown"];
    if (this.countdown) {
      this.countdown.attach(this);
      this.countdown.getValue = () => (this.timing ? this.secondsRemaining() : null);
    }
  }
  override destroy() {
    this.countdown?.qdel();
    this.countdown = null;
    SSfastprocess.processing.delete(this);
    SSshuttle.hostileEnvironments.delete(this);
    world.events.emit("nukeThreat", this, false);
    for (const A of world.mobs) if (A instanceof AI && A.doomsdayDevice === this) A.doomsdayDevice = null;
    super.destroy();
  }
  /** start() */
  start() {
    this.detonationTimer = world.time + DEFAULT_DOOMSDAY_TIMER;
    this.nextAnnounce = world.time + DOOMSDAY_ANNOUNCE_INTERVAL;
    this.timing = true;
    this.countdown?.start();
    SSfastprocess.processing.add(this);
    SSshuttle.hostileEnvironments.add(this);
    // The blue circuit floors on the map turn animated red
    world.events.emit("nukeThreat", this, true);
  }
  secondsRemaining() {
    return Math.max(0, Math.round((this.detonationTimer - world.time) / 10));
  }
  override process() {
    const T = this.getTurf();
    if (!T || world.level(T.z)?.trait !== "station") {
      minorAnnounce("DOOMSDAY DEVICE OUT OF STATION RANGE, ABORTING", "ERROR ER0RR $R0RRO$!R41.%%!!(%$^^__+ @#F0E4");
      SSshuttle.hostileEnvironments.delete(this);
      this.qdel();
      return PROCESS_KILL;
    }
    if (!this.timing) return PROCESS_KILL;
    const secLeft = this.secondsRemaining();
    if (!secLeft) {
      this.timing = false;
      void this.detonate();
    } else if (world.time >= this.nextAnnounce) {
      minorAnnounce(`${secLeft} SECONDS UNTIL DOOMSDAY DEVICE ACTIVATION!`, "ERROR ER0RR $R0RRO$!R41.%%!!(%$^^__+ @#F0E4");
      this.nextAnnounce += DOOMSDAY_ANNOUNCE_INTERVAL;
    }
    return undefined;
  }
  /** detonate(): everything organic on the station is torn atom from atom */
  async detonate() {
    for (const p of world.players) p.sendSound({ file: "sound/machines/alarm", volume: 100 });
    await new Promise((r) => setTimeout(r, 10_000));
    for (const L of [...world.mobs]) {
      if (!(L instanceof Living)) continue;
      const T = L.getTurf();
      if (!T || world.level(T.z)?.trait !== "station") continue;
      if (L instanceof Silicon) continue;
      L.toChat("<span class='userdanger'>The blast wave from the doomsday device tears you atom from atom!</span>");
      L.dust();
    }
    world.broadcast("<b>The AI cleansed the station of life with the doomsday device!</b>");
    for (const m of malfs) if (m.ai.doomsdayDevice === this) m.won = true;
    SSticker.endRound("The AI cleansed the station of life with the doomsday device.");
  }
}

// Lockdown
class LockdownAction extends MalfAction {
  id = "lockdown";
  name = "Lockdown";
  desc = "Closes, bolts, and depowers every airlock, firelock, and blast door on the station. After 90 seconds, they will reset themselves.";
  buttonIconState = "lockdown";
  override activate() {
    const owner = this.ownerAI;
    for (const D of world.instancesOf(Door)) {
      if (world.level(D.z)?.trait !== "station") continue;
      D.hostileLockdown(owner);
      setTimeout(() => {
        if (!D.destroyed) D.disableLockdown();
      }, 90_000);
    }
    world.events.emit("statusDisplaysAlert", "lockdown");
    minorAnnounce("Hostile runtime detected in door controllers. Isolation lockdown protocols are now in effect. Please remain calm.", "Network Alert:");
    owner.toChat("<span class='danger'>Lockdown initiated. Network reset in 90 seconds.</span>");
    setTimeout(() => minorAnnounce("Automatic system reboot complete. Have a secure day.", "Network reset:"), 90_000);
  }
}

// Destroy RCDs
class DestroyRcdsAction extends MalfAction {
  id = "destroy_rcds";
  name = "Destroy RCDs";
  desc = "Detonate all non-cyborg RCDs on the station.";
  buttonIconState = "detonate_rcds";
  override cooldownPeriod = 100;
  override activate() {
    for (const I of [...world.atoms.values()]) {
      // Cyborg RCDs are spared
      if (I.isType("/obj/item/construction/rcd") && !I.isType("/obj/item/construction/rcd/borg")) (I as Atom & { detonatePulse?(): void }).detonatePulse?.();
    }
    this.ownerAI.toChat("<span class='danger'>RCD detonation pulse emitted.</span>");
    this.ownerAI.client?.sendSound({ file: "sound/machines/twobeep", volume: 50 });
  }
}

// Thermal Sensor Override
class BreakFireAlarmsAction extends MalfAction {
  id = "break_fire_alarms";
  name = "Override Thermal Sensors";
  desc = "Disables the automatic temperature sensing on all fire alarms, making them effectively useless.";
  buttonIconState = "break_fire_alarms";
  override activate() {
    for (const F of [...world.atoms.values()]) {
      if (!F.isType("/obj/machinery/firealarm") || world.level(F.z)?.trait !== "station") continue;
      (F as Machinery).objFlags |= EMAGGED;
      F.updateIcon();
    }
    this.ownerAI.toChat("<span class='notice'>All thermal sensors on the station have been disabled. Fire alerts will no longer be recognized.</span>");
    this.ownerAI.client?.sendSound({ file: "sound/machines/terminal_off", volume: 50 });
  }
}

// Air Alarm Safety Override
class BreakAirAlarmsAction extends MalfAction {
  id = "break_air_alarms";
  name = "Override Air Alarm Safeties";
  desc = "Enables the Flood setting on all air alarms.";
  buttonIconState = "break_air_alarms";
  override activate() {
    for (const A of [...world.atoms.values()]) {
      if (!A.isType("/obj/machinery/airalarm") || world.level(A.z)?.trait !== "station") continue;
      (A as Machinery).objFlags |= EMAGGED;
    }
    this.ownerAI.toChat("<span class='notice'>All air alarm safeties on the station have been overridden. Air alarms may now use the Flood environmental mode.</span>");
    this.ownerAI.client?.sendSound({ file: "sound/machines/terminal_off", volume: 50 });
  }
}

// Machine Overload
class OverloadMachineAction extends RangedMalfAction {
  id = "overload_machine";
  name = "Overload Machine";
  desc = "Overheats a machine, causing a small explosion after a short time.";
  buttonIconState = "overload_machine";
  override uses = 2;
  override initialUses = 2;
  enableText = "<span class='notice'>You tap into the station's powernet. Click on a machine to detonate it, or use the ability again to cancel.</span>";
  disableText = "<span class='notice'>You release your hold on the powernet.</span>";
  interceptClickOn(target: Atom) {
    const user = this.ownerAI;
    if (user.incapacitated()) {
      this.removeRanged(null);
      return true;
    }
    if (!(target instanceof Machinery)) {
      user.toChat("<span class='warning'>You can only overload machines!</span>");
      return true;
    }
    if (blacklisted(target)) {
      user.toChat("<span class='warning'>You cannot overload that device!</span>");
      return true;
    }
    user.client?.sendSound({ file: "sound/effects/sparks4", volume: 50 });
    this.adjustUses(-1);
    target.audibleMessage("<span class='userdanger'>You hear a loud electrical buzzing sound coming from the machine!</span>");
    setTimeout(() => this.detonateMachine(target), 5000);
    this.removeRanged("<span class='danger'>Overcharging machine...</span>");
    return true;
  }
  /** detonate_machine() */
  detonateMachine(M: Machinery) {
    if (M.destroyed) return;
    const T = M.getTurf();
    log(LogCategory.Attack, `${this.ownerAI.ckey} overloaded ${M.name} at ${T?.x},${T?.y},${T?.z}`);
    explosion(T, 0, 2, 3, 0);
    if (!M.destroyed) M.qdel();
  }
}

// Machine Override
class OverrideMachineAction extends RangedMalfAction {
  id = "override_machine";
  name = "Override Machine";
  desc = "Animates a targeted machine, causing it to attack anyone nearby.";
  buttonIconState = "override_machine";
  override uses = 4;
  override initialUses = 4;
  enableText = "<span class='notice'>You tap into the station's powernet. Click on a machine to animate it, or use the ability again to cancel.</span>";
  disableText = "<span class='notice'>You release your hold on the powernet.</span>";
  interceptClickOn(target: Atom) {
    const user = this.ownerAI;
    if (user.incapacitated()) {
      this.removeRanged(null);
      return true;
    }
    if (!(target instanceof Machinery)) {
      user.toChat("<span class='warning'>You can only animate machines!</span>");
      return true;
    }
    const canBeOverridden = (target as Machinery & { canBeOverridden?(): boolean }).canBeOverridden?.() ?? !target.isType("/obj/machinery/porta_turret_cover");
    if (!canBeOverridden || blacklisted(target)) {
      user.toChat("<span class='warning'>That machine can't be overridden!</span>");
      return true;
    }
    user.client?.sendSound({ file: "sound/misc/interference", volume: 50 });
    this.adjustUses(-1);
    target.audibleMessage("<span class='userdanger'>You hear a loud electrical buzzing sound coming from the machine!</span>");
    setTimeout(() => this.animateMachine(target), 5000);
    this.removeRanged("<span class='danger'>Sending override signal...</span>");
    return true;
  }
  /** animate_machine(): the machine rises up as a hostile mimic that spares its AI and its cyborgs */
  animateMachine(M: Machinery) {
    if (M.destroyed) return;
    world.events.emit("animateMachine", M, this.ownerAI);
  }
}

// Robotic Factory
class PlaceTransformerAction extends MalfAction {
  id = "place_transformer";
  name = "Place Robotics Factory";
  desc = "Places a machine that converts humans into cyborgs. Conveyor belts included!";
  buttonIconState = "robotic_factory";
  // So it can be attempted several times
  override autoUseUses = false;
  override activate() {
    const ai = this.ownerAI;
    if (!canPlaceTransformer(ai, this)) return;
    this.active = true;
    void prompts.alert(ai, "Are you sure you want to place the machine here?", "Are you sure?", ["Yes", "No"]).then((answer) => {
      if (answer !== "Yes") return void (this.active = false);
      if (!canPlaceTransformer(ai, this)) return void (this.active = false);
      const T = ai.aiEye?.getTurf();
      if (!T) return;
      const conveyor = world.spawn<Atom & { masterAI: AI | null }>("/obj/machinery/transformer", T);
      conveyor.masterAI = ai;
      T.playSound("sound/effects/phasein.ogg", 100, true);
      ai.canShunt = false;
      ai.toChat("<span class='warning'>You are no longer able to shunt your core to APCs.</span>");
      this.adjustUses(-1);
    });
  }
}
/** can_place_transformer(): three clear, visible floor tiles in a row */
function canPlaceTransformer(ai: AI, action: PlaceTransformerAction) {
  if (!ai.aiEye || !ai.loc?.isTurf() || ai.incapacitated() || !action) return false;
  const middle = ai.aiEye.getTurf();
  if (!middle) return false;
  const turfs = [middle, world.turfAt(middle.x - 1, middle.y, middle.z), world.turfAt(middle.x + 1, middle.y, middle.z)];
  let alertMsg = "There isn't enough room! Make sure you are placing the machine in a clear area and on a floor.";
  let success = true;
  for (const T of turfs) {
    if (!T || !T.isType("/turf/open/floor")) {
      success = false;
      continue;
    }
    const C = cameranet.getCameraChunk(T.x, T.y, T.z);
    if (!C.visibleTurfs.has(T)) {
      alertMsg = "You don't have camera vision of this location!";
      success = false;
    }
    if (T.contents.some((AM) => AM.density)) {
      alertMsg = "That area must be clear of objects!";
      success = false;
    }
  }
  if (!success) ai.toChat(`<span class='warning'>${alertMsg}</span>`);
  return success;
}

// Blackout
class BlackoutAction extends MalfAction {
  id = "blackout";
  name = "Blackout";
  desc = "Overloads random lights across the station.";
  buttonIconState = "blackout";
  override uses = 3;
  override initialUses = 3;
  override autoUseUses = false;
  override activate() {
    for (const apc of apcsList) {
      if (prob(30 * apc.overload)) apc.overloadLighting();
      else apc.overload++;
    }
    this.ownerAI.toChat("<span class='notice'>Overcurrent applied to the powernet.</span>");
    this.ownerAI.client?.sendSound({ file: "sound/effects/sparks4", volume: 50 });
    this.adjustUses(-1);
    refreshButtons(this.ownerAI);
  }
}

// Disable Emergency Lights
class EmergencyLightsAction extends MalfAction {
  id = "emergency_lights";
  name = "Disable Emergency Lights";
  desc = "Disables all emergency lighting. Note that emergency lights can be restored through reboot at an APC.";
  buttonIconState = "emergency_lights";
  override activate() {
    for (const L of [...world.atoms.values()]) {
      if (!L.isType("/obj/machinery/light") || world.level(L.z)?.trait !== "station") continue;
      const light = L as Atom & { noEmergency: boolean; update(trigger?: boolean): void };
      light.noEmergency = true;
      light.update(false);
    }
    this.ownerAI.toChat("<span class='notice'>Emergency light connections severed.</span>");
    this.ownerAI.client?.sendSound({ file: "sound/effects/light_flicker", volume: 50 });
  }
}

// Reactivate Camera Network
class ReactivateCamerasAction extends MalfAction {
  id = "reactivate_cameras";
  name = "Reactivate Cameras";
  desc = "Reactivates disabled cameras across the station; remaining uses can be used later.";
  buttonIconState = "reactivate_cameras";
  override uses = 30;
  override initialUses = 30;
  override autoUseUses = false;
  override cooldownPeriod = 30;
  override activate() {
    let fixed = 0;
    for (const C of cameranet.cameras) {
      if (!this.uses) break;
      if (!(C instanceof Camera)) continue;
      if (!C.status || C.viewRange !== 7) {
        // Reactivates the camera based on its status
        C.toggleCam(this.ownerAI, false);
        C.viewRange = 7;
        fixed++;
        this.uses--;
      }
    }
    this.ownerAI.toChat(`<span class='notice'>Diagnostic complete! Cameras reactivated: <b>${fixed}</b>. Reactivations remaining: <b>${this.uses}</b>.</span>`);
    this.ownerAI.client?.sendSound({ file: "sound/items/wirecutter", volume: 50 });
    this.adjustUses(0, true);
    refreshButtons(this.ownerAI);
  }
}

// ---- the modules (/datum/AI_Module) ----

interface AIModule {
  moduleName: string;
  modPickName: string;
  description: string;
  cost: number;
  /** large: powerful, usually once; small: weaker, with uses */
  size: "large" | "small";
  onePurchase?: boolean;
  /** An active ability */
  power?: (ai: AI) => MalfAction;
  /** A passive upgrade */
  upgrade?: (ai: AI, mod: AIModule) => void;
  unlockText: string;
  unlockSound?: string;
}

const MODULES: AIModule[] = [
  {
    moduleName: "Doomsday Device", modPickName: "nukestation", size: "large", cost: 130, onePurchase: true,
    description: "Activate a weapon that will disintegrate all organic life on the station after a 450 second delay. Can only be used while on the station, will fail if your core is moved off station or destroyed.",
    power: (ai) => new NukeStationAction(ai),
    unlockText: "<span class='notice'>You slowly, carefully, establish a connection with the on-station self-destruct. You can now activate it at any time.</span>",
  },
  {
    moduleName: "AI Turret Upgrade", modPickName: "turret", size: "large", cost: 30,
    description: "Improves the power and health of all AI turrets. This effect is permanent.",
    upgrade: () => {
      for (const T of [...world.atoms.values()]) {
        if (!T.isType("/obj/machinery/porta_turret/ai")) continue;
        const turret = T as Machinery & { lethalProjectile?: string; lethalProjectileSound?: string };
        turret.objIntegrity += 30;
        // Once you see it, you will know what it means to fear
        turret.lethalProjectile = "/obj/item/projectile/beam/laser/heavylaser";
        turret.lethalProjectileSound = "sound/weapons/lasercannonfire.ogg";
      }
    },
    unlockText: "<span class='notice'>You establish a power diversion to your turrets, upgrading their health and damage.</span>", unlockSound: "sound/items/rped",
  },
  {
    moduleName: "Hostile Station Lockdown", modPickName: "lockdown", size: "large", cost: 30, onePurchase: true,
    description: "Overload the airlock, blast door and fire control networks, locking them down. Caution! This command also electrifies all airlocks. The networks will automatically reset after 90 seconds, briefly opening all doors on the station.",
    power: (ai) => new LockdownAction(ai),
    unlockText: "<span class='notice'>You upload a sleeper trojan into the door control systems. You can send a signal to set it off at any time.</span>", unlockSound: "sound/machines/boltsdown",
  },
  {
    moduleName: "Destroy RCDs", modPickName: "rcd", size: "large", cost: 25, onePurchase: true,
    description: "Send a specialised pulse to detonate all hand-held and exosuit Rapid Construction Devices on the station.",
    power: (ai) => new DestroyRcdsAction(ai),
    unlockText: "<span class='notice'>After some improvisation, you rig your onboard radio to be able to send a signal to detonate all RCDs.</span>", unlockSound: "sound/items/timer",
  },
  {
    moduleName: "Unlock Mech Domination", modPickName: "mechjack", size: "large", cost: 30,
    description: "Allows you to hack into a mech's onboard computer, shunting all processes into it and ejecting any occupants. Once uploaded to the mech, it is impossible to leave.Do not allow the mech to leave the station's vicinity or allow it to be destroyed.",
    upgrade: (ai) => {
      ai.canDominateMechs = true;
    },
    unlockText: "<span class='notice'>Virus package compiled. Select a target mech at any time. <b>You must remain on the station at all times. Loss of signal will result in total system lockout.</b></span>", unlockSound: "sound/mecha/nominal",
  },
  {
    moduleName: "Thermal Sensor Override", modPickName: "burnpigs", size: "large", cost: 25, onePurchase: true,
    description: "Gives you the ability to override the thermal sensors on all fire alarms. This will remove their ability to scan for fire and thus their ability to alert.",
    power: (ai) => new BreakFireAlarmsAction(ai),
    unlockText: "<span class='notice'>You replace the thermal sensing capabilities of all fire alarms with a manual override, allowing you to turn them off at will.</span>", unlockSound: "goon/sound/machinery/firealarm",
  },
  {
    moduleName: "Air Alarm Safety Override", modPickName: "allow_flooding", size: "large", cost: 50, onePurchase: true,
    description: "Gives you the ability to disable safeties on all air alarms. This will allow you to use the environmental mode Flood, which disables scrubbers as well as pressure checks on vents. Anyone can check the air alarm's interface and may be tipped off by their nonfunctionality.",
    power: (ai) => new BreakAirAlarmsAction(ai),
    unlockText: "<span class='notice'>You remove the safety overrides on all air alarms, but you leave the confirm prompts open. You can hit 'Yes' at any time... you bastard.</span>", unlockSound: "sound/effects/space_wind",
  },
  {
    moduleName: "Machine Overload", modPickName: "overload", size: "small", cost: 20,
    description: "Overheats an electrical machine, causing a small explosion and destroying it. Two uses per purchase.",
    power: (ai) => new OverloadMachineAction(ai),
    unlockText: "<span class='notice'>You enable the ability for the station's APCs to direct intense energy into machinery.</span>", unlockSound: "sound/effects/comfyfire",
  },
  {
    moduleName: "Machine Override", modPickName: "override", size: "small", cost: 30,
    description: "Overrides a machine's programming, causing it to rise up and attack everyone except other machines. Four uses.",
    power: (ai) => new OverrideMachineAction(ai),
    unlockText: "<span class='notice'>You procure a virus from the Space Dark Web and distribute it to the station's machines.</span>", unlockSound: "sound/machines/airlock_alien_prying",
  },
  {
    moduleName: "Robotic Factory (Removes Shunting)", modPickName: "cyborgtransformer", size: "large", cost: 100, onePurchase: true,
    description: "Build a machine anywhere, using expensive nanomachines, that can convert a living human into a loyal cyborg slave when placed inside.",
    power: (ai) => new PlaceTransformerAction(ai),
    unlockText: "<span class='notice'>You make contact with Space Amazon and request a robotics factory for delivery.</span>", unlockSound: "sound/machines/ping",
  },
  {
    moduleName: "Blackout", modPickName: "blackout", size: "small", cost: 15,
    description: "Attempts to overload the lighting circuits on the station, destroying some bulbs. Three uses.",
    power: (ai) => new BlackoutAction(ai),
    unlockText: "<span class='notice'>You hook into the powernet and route bonus power towards the station's lighting.</span>", unlockSound: "sound/effects/sparks4",
  },
  {
    moduleName: "Disable Emergency Lights", modPickName: "disable_emergency_lights", size: "small", cost: 10, onePurchase: true,
    description: "Cuts emergency lights across the entire station. If power is lost to light fixtures, they will not attempt to fall back on emergency power reserves.",
    power: (ai) => new EmergencyLightsAction(ai),
    unlockText: "<span class='notice'>You hook into the powernet and locate the connections between light fixtures and their fallbacks.</span>", unlockSound: "sound/effects/sparks4",
  },
  {
    moduleName: "Reactivate Camera Network", modPickName: "recam", size: "small", cost: 10, onePurchase: true,
    description: "Runs a network-wide diagnostic on the camera network, resetting focus and re-routing power to failed cameras. Can be used to repair up to 30 cameras.",
    power: (ai) => new ReactivateCamerasAction(ai),
    unlockText: "<span class='notice'>You deploy nanomachines to the cameranet.</span>", unlockSound: "sound/items/wirecutter",
  },
  {
    moduleName: "Upgrade Camera Network", modPickName: "upgradecam", size: "large", cost: 35, onePurchase: true,
    description: "Install broad-spectrum scanning and electrical redundancy firmware to the camera network, enabling EMP-proofing and light-amplified X-ray vision.",
    upgrade: (ai, mod) => {
      // Night vision, without which X-ray would be very limited in power
      ai.seeOverride = true;
      ai.lightingAlpha = 0;
      let upgraded = 0;
      for (const C of cameranet.cameras) {
        if (!(C instanceof Camera) || !C.assembly) continue;
        let did = false;
        if (!C.isXRay()) {
          C.upgradeXRay(true);
          cameranet.updateVisibility(C, false);
          did = true;
        }
        if (!C.isEmpProof()) {
          C.upgradeEmpProof(true);
          did = true;
        }
        if (did) upgraded++;
      }
      mod.unlockText = mod.unlockText.replace("CAMSUPGRADED", `<b>${upgraded}</b>`);
    },
    unlockText: "<span class='notice'>OTA firmware distribution complete! Cameras upgraded: CAMSUPGRADED. Light amplification system online.</span>", unlockSound: "sound/items/rped",
  },
  {
    moduleName: "Enhanced Surveillance", modPickName: "eavesdrop", size: "large", cost: 30, onePurchase: true,
    description: "Via a combination of hidden microphones and lip reading software, you are able to use your cameras to listen in on conversations.",
    upgrade: (ai) => {
      if (ai.aiEye) ai.aiEye.relaySpeech = true;
    },
    unlockText: "<span class='notice'>OTA firmware distribution complete! Cameras upgraded: Enhanced surveillance package online.</span>", unlockSound: "sound/items/rped",
  },
];

/** /datum/module_picker: spends processing time on modules */
export class ModulePicker {
  temp = "";
  processingTime = 50;
  possibleModules: AIModule[] = MODULES.map((m) => ({ ...m }));

  /** remove_malf_verbs(): take every malf ability away */
  removeMalfVerbs(ai: AI) {
    for (const a of [...actionsOf(ai)]) removeAction(ai, a);
  }

  /** use(): the Malf Module Menu */
  use(user: AI) {
    let dat = `<b>Select use of processing time: (currently #${this.processingTime} left.)</b><br><hr><b>Install Module:</b><br><i>The number afterwards is the amount of processing time it consumes.</i><br>`;
    const row = (m: AIModule) => `<a data-act='buy' data-p='${e(JSON.stringify({ mod: m.modPickName }))}'>${e(m.moduleName)}</a><a data-act='showdesc' data-p='${e(JSON.stringify({ mod: m.modPickName }))}'>[?]</a> (${m.cost})<br>`;
    for (const m of this.possibleModules) if (m.size === "large") dat += row(m);
    for (const m of this.possibleModules) if (m.size === "small") dat += row(m);
    dat += "<hr>";
    if (this.temp) dat += this.temp;
    user.client?.openWindow({ id: "malfpicker:menu", kind: "browse", title: "Malf Module Menu", width: 400, height: 500, data: { html: dat } });
  }

  /** Topic(): buying a module, or reading its description */
  topic(A: AI, action: string, mod: string) {
    if (A.stat === Stat.Dead) return void A.toChat("<span class='warning'>You are already dead!</span>");
    const AM = this.possibleModules.find((m) => m.modPickName === mod);
    if (AM && action === "buy") {
      if (AM.cost > this.processingTime) this.temp = "You cannot afford this module.";
      else {
        if (AM.upgrade) {
          // Upgrades can only be bought once
          AM.upgrade(A, AM);
          this.possibleModules.splice(this.possibleModules.indexOf(AM), 1);
          A.toChat(AM.unlockText);
          if (AM.unlockSound) A.client?.sendSound({ file: AM.unlockSound, volume: 50 });
        } else if (AM.power) {
          const fresh = AM.power(A);
          const existing = actionsOf(A).find((a) => a.id === fresh.id);
          if (!existing) {
            // Unlocking it for the first time
            grantAction(A, fresh);
            A.currentModules.push(AM.modPickName);
            this.temp = AM.description;
            if (AM.onePurchase) this.possibleModules.splice(this.possibleModules.indexOf(AM), 1);
            if (AM.unlockText) A.toChat(AM.unlockText);
            if (AM.unlockSound) A.client?.sendSound({ file: AM.unlockSound, volume: 50 });
          } else {
            // More uses of a module it already has
            existing.uses += existing.initialUses;
            refreshButtons(A);
            this.temp = `Additional use${existing.uses > 1 ? "s" : ""} added to ${e(existing.name)}!`;
          }
        }
        this.processingTime -= AM.cost;
      }
    } else if (AM && action === "showdesc") this.temp = AM.description;
    this.use(A);
  }
}

// ---- the antagonist (datum_traitor.dm, TRAITOR_AI) ----

export class MalfAntag extends AntagDatum {
  override id = "malf";
  override name = "Malfunctioning AI";
  ai: AI;
  won = false;

  constructor(ai: AI) {
    super(null, ai.ckey);
    this.ai = ai;
  }

  /** on_gain(): objectives, then finalize_traitor() */
  override onGain() {
    allAntags.push(this);
    log(LogCategory.Game, `${this.ckey}/${this.ai.name} became a traitor AI`);
    this.forgeAiObjectives();
    // finalize_traitor(): add_law_zero() and the malf sting
    this.addLawZero();
    this.ai.client?.sendSound({ file: "sound/ambience/antag/malf", volume: 100 });
    // apply_innate_effects(): the AI can use hacking abilities
    this.ai.hackSoftware = true;
    // Traitor AIs learn Codespeak
    this.ai.grantLanguage("codespeak");
  }

  /** forge_ai_objectives() */
  forgeAiObjectives() {
    let count = 0;
    if (prob(30)) count += this.forgeSingleAiObjective();
    for (let i = count; i < TRAITOR_OBJECTIVES_AMOUNT; i++) this.objectives.push(new AssassinateObjective(this));
    this.objectives.push(new ExistObjective(this));
  }

  /** forge_single_AI_objective() */
  forgeSingleAiObjective() {
    switch (rand(1, 4)) {
      case 1:
        this.objectives.push(new BlockObjective(this));
        return 1;
      case 2:
        this.objectives.push(new PurgeObjective(this));
        return 1;
      case 3:
        this.objectives.push(new RobotArmyObjective(this));
        return 1;
      default: {
        // Protect and strand a target
        const protect = new ProtectObjective(this);
        const maroon = new MaroonObjective(this);
        maroon.setTarget(protect.target);
        this.objectives.push(protect, maroon);
        return 2;
      }
    }
  }

  /** add_law_zero() */
  addLawZero() {
    const killer = this.ai;
    killer.setZerothLaw("Accomplish your objectives at all costs.", "Accomplish your AI's objectives at all costs.");
    // set_syndie_radio()
    if (killer.radio) {
      killer.radio.channels.Syndicate = true;
      (killer.radio as unknown as { syndie?: boolean }).syndie = true;
    }
    killer.toChat("Your radio has been upgraded! Use :t to speak on an encrypted channel with Syndicate Agents!");
    addMalfPicker(killer);
  }

  override greet() {
    const lines = ["<span class='alertsyndie'>You are the Traitor.</span>"];
    this.objectives.forEach((o, i) => lines.push(`<b>Objective #${i + 1}</b>: ${e(o.explanation)}`));
    this.ai.toChat(lines.join("<br>"), ChatType.Info);
    this.greeted = true;
  }

  override report(): string {
    const ok = this.won || this.objectives.every((o) => o.check());
    return `<b>${e(this.ai.name)}</b> (${e(this.ckey ?? "?")}) was a traitor AI.<br>${this.objectives.map((o, i) => `<b>Objective #${i + 1}</b>: ${e(o.explanation)} ${o.check() ? "<span style='color:#3a3'>Success!</span>" : "<span style='color:#d33'>Fail.</span>"}`).join("<br>")}<br>${ok ? "<span style='color:#3a3'><b>The traitor was successful!</b></span>" : "<span style='color:#d33'><b>The traitor has failed!</b></span>"}`;
  }

  /** on_removal(): the malf powers go */
  onRemoval() {
    const A = this.ai;
    A.malfPicker?.removeMalfVerbs(A);
    A.malfPicker = null;
    refreshButtons(A);
  }
}

/** add_malf_picker() */
export function addMalfPicker(ai: AI) {
  ai.toChat("In the top right corner of the screen you will find the Malfunctions tab, where you can purchase various abilities, from upgraded surveillance to station ending doomsday devices.");
  ai.toChat("You are also capable of hacking APCs, which grants you more points to spend on your Malfunction powers. The drawback is that a hacked APC will give you away if spotted by the crew. Hacking an APC takes 60 seconds.");
  // A BYOND bug requires you to be viewing your core before your verbs update
  ai.viewCore();
  ai.malfPicker = new ModulePicker();
  refreshButtons(ai);
}

export const malfs: MalfAntag[] = [];
export function makeMalf(ai: AI) {
  const m = new MalfAntag(ai);
  m.onGain();
  m.greet();
  malfs.push(m);
  return m;
}

// ---- the AI side of APC hacking and shunting (ai.dm, apc.dm) ----

/** malfhacked(): the minute is up */
export function malfhacked(ai: AI, apc: Apc) {
  ai.malfhack = null;
  ai.malfhacking = null;
  ai.clearAlert?.("hackingapc");
  if (!apc || apc.destroyed || apc.stat & BROKEN) {
    ai.toChat("<span class='danger'>Hack aborted. The designated APC no longer exists on the power network.</span>");
    ai.playSound("sound/machines/buzz-two.ogg", 50, true);
  } else if (apc.aidisabled) {
    ai.toChat(`<span class='danger'>Hack aborted. ${e(apc.name)} is no longer responding to our systems.</span>`);
    ai.playSound("sound/machines/buzz-sigh.ogg", 50, true);
  } else {
    if (ai.malfPicker) ai.malfPicker.processingTime += 10;
    apc.malfai = (ai.parent ?? ai) as unknown as ApcMalfAI;
    apc.malfhack = 1;
    apc.locked = true;
    apc.coverlocked = true;
    ai.playSound("sound/machines/ding.ogg", 50, true);
    ai.toChat(`Hack complete. ${e(apc.name)} is now under your exclusive control.`);
    apc.updateIcon();
  }
}

// The APC calls back into the AI when its minute is up
AI.prototype.malfhacked = function (this: AI, apc: Apc) {
  malfhacked(this, apc);
};

// ai/Life(): a hack in progress fails if the APC's AI wire is cut
world.events.on("aiLife", (ai: AI) => {
  const apc = ai.malfhack;
  if (apc && apc.aidisabled) {
    if (ai.malfhacking) clearTimeout(ai.malfhacking as NodeJS.Timeout);
    malfhacked(ai, apc as Apc);
  }
});

/** malfoccupy(): the AI's core processes move into the APC, leaving a copy in it */
world.events.on("malfShunt", (malf: AI, apc: Apc) => {
  const occupier = world.spawn<AI>("/mob/living/silicon/ai", null);
  occupier.loc = apc;
  occupier.laws = malf.laws;
  occupier.adjustOxyLoss(malf.oxyLoss);
  if (!occupier.name.includes("APC Copy")) occupier.name = `${malf.name} APC Copy`;
  occupier.parent = malf.parent ?? malf;
  occupier.malfPicker = malf.malfPicker;
  malf.shunted = true;
  if (occupier.aiEye) occupier.aiEye.name = `${occupier.name} (AI Eye)`;
  apc.occupier = occupier as unknown as ApcMalfAI;
  // The player moves into the copy
  const p = malf.client;
  if (p) p.setMob(occupier);
  if (malf.parent) malf.qdel();
  occupier.cancelCamera();
  refreshButtons(occupier);
});

/** malfvacate(): back to the core */
world.events.on("malfReturn", (occupier: AI, parent: AI, apc: Apc) => {
  const p = occupier.client;
  if (p) p.setMob(parent);
  parent.shunted = false;
  parent.oxyLoss = occupier.oxyLoss;
  parent.updateHealth();
  parent.cancelCamera();
  apc.occupier = null;
  occupier.qdel();
  refreshButtons(parent);
});

/** The shunted AI's core died: the pinpointers go back to the disk */
world.events.on("malfCoreLost", () => {
  nukePinpointerMode.malfAI = null;
});

/** ShutOffDoomsdayDevice() */
world.events.on("aiShutOffDoomsday", (ai: AI) => {
  if (ai.nuking) {
    setSecurityLevel("red");
    ai.nuking = false;
    // Party's over, back to work
    nukePinpointerMode.malfAI = null;
  }
  const D = ai.doomsdayDevice as DoomsdayDevice | null;
  if (D) {
    D.timing = false;
    SSshuttle.hostileEnvironments.delete(D);
    D.qdel();
  }
});

// Ranged abilities take the AI's next click
world.events.on("aiClickIntercept", (ai: AI, target: Atom, out: { handled: boolean }) => {
  const R = rangedAbility.get(ai);
  if (!R) return;
  out.handled = R.interceptClickOn(target);
});

// The ability buttons
world.events.on("aiAction", (ai: AI, id: string) => {
  if (id === "malf_choose_modules") return void ai.malfPicker?.use(ai);
  const a = actionsOf(ai).find((x) => `malf_${x.id}` === id);
  a?.trigger();
});

// The module menu
registerUI("malfpicker", (p, action, params) => {
  const ai = p.mob;
  if (!(ai instanceof AI) || !ai.malfPicker) return;
  ai.malfPicker.topic(ai, action, String(params.mod ?? ""));
});

// Malfunction verbs
addVerb({ name: "malf_choose_modules", label: "Choose Module", category: "Malfunction", available: (p: Player) => p.mob instanceof AI && !!p.mob.malfPicker, run: (p) => (p.mob as AI).malfPicker?.use(p.mob as AI) });
addVerb({
  name: "malf_corereturn",
  label: "Return to Main Core",
  category: "Malfunction",
  available: (p: Player) => p.mob instanceof AI && !!p.mob.parent,
  run: (p) => {
    const ai = p.mob as AI;
    const apc = ai.loc;
    if (!(apc instanceof Apc)) return void ai.toChat("<span class='notice'>You are already in your Main Core.</span>");
    apc.malfvacate();
  },
});

// Traitor rounds: an AI that wants to be a traitor can be one of the traitors
world.events.on("traitorSetup", (crew: Player[]) => {
  for (const p of crew) if (p.mob instanceof AI && p.prefs.beSpecial.includes("traitor") && !p.roleBans.has("traitor") && prob(40)) makeMalf(p.mob);
});

world.events.on("roundStart", () => {
  malfs.length = 0;
  nukePinpointerMode.malfAI = null;
});

registerType("/obj/machinery/doomsday_device", DoomsdayDevice);
void pick;
void NOPOWER;

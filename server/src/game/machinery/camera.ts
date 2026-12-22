// Security cameras. Ported from game/machinery/camera/camera.dm, presets.dm and motion.dm.
//
// A working camera adds what it can see to the AI camera net. Cameras can be upgraded through their open panel:
// plasma shields them from EMPs, an analyzer gives them X-ray sight, and a proximity sensor makes them motion
// sensitive, raising a Motion alarm for silicons when something moves near them. Cutting the wires toggles them, a
// multitool knocks the focus off, and welding takes them back to their assembly.
import { ProximityMonitor } from "../effects/proximity";
import { STAGE_FIVE } from "../../engine/singularity_stage";
import { Fullscreen } from "../../engine/fullscreen";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Area } from "../../engine/area";
import { escapeHtml, type Atom, EmpProtect } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { Stat, SEE_INVISIBLE_LIVING, SEE_TURFS, SEE_MOBS, SEE_OBJS } from "../../engine/mob";
import { renderPaper } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, BROKEN, EMPED, ACTIVE_POWER_USE } from "./machinery";
import { NODECONSTRUCT_1 } from "./construction";
import { PROCESS_KILL } from "../../controllers/master";
import { CameraAssembly, STATE_FINISHED, STATE_WRENCHED } from "./camera_assembly";
import { cameranet } from "../silicon/cameranet";
import { Living } from "../mobs/living";
import { prob } from "../util";

export const CAMERA_UPGRADE_XRAY = 1;
export const CAMERA_UPGRADE_EMP_PROOF = 2;
export const CAMERA_UPGRADE_MOTION = 4;
/** AI_CAMERA_LUMINOSITY */
const AI_CAMERA_LUMINOSITY = 5;
/** STAGE_FIVE */

const e = escapeHtml;

/** /obj/machinery/camera */
export class Camera extends Machinery {
  /** get_remote_view_fullscreens(): an unfocused camera */
  override getRemoteViewFullscreens(user: Mob) {
    if (this.viewRange === this.shortRange) user.overlayFullscreen("remote_view", Fullscreen.Impaired, 2);
  }
  override type = "/obj/machinery/camera";
  /** update_remote_sight(): no ghosts through cameras; X-ray ones see through walls, the rest see nothing extra */
  override updateRemoteSight(user: Mob): boolean {
    user.seeInvisible = SEE_INVISIBLE_LIVING; // can't see ghosts through cameras
    if (this.isXRay()) {
      user.sight |= SEE_TURFS | SEE_MOBS | SEE_OBJS;
      user.seeInDark = Math.max(user.seeInDark, 8);
    } else {
      user.sight = 0;
      user.seeInDark = 2;
    }
    return true;
  }
  override usePower = ACTIVE_POWER_USE;
  override idlePowerUsage = 5;
  override activePowerUsage = 10;
  override maxIntegrity = 100;
  override integrityFailure = 50;
  /** The base icon update_icon() uses; icon_state is for mapping */
  defaultCameraIcon = "camera";
  network: string[] = ["ss13"];
  cTag: string | null = null;
  status = true;
  /** Ignores the roundstart chance to start broken */
  startActive = false;
  invuln: boolean | null = null;
  bug: Item | null = null;
  assembly: CameraAssembly | null = null;
  myarea: Area | null = null;
  viewRange = 7;
  shortRange = 2;
  alarmOn = false;
  busy = false;
  /** Consecutive EMPs */
  emped = 0;
  inUseLights = 0;
  /** CAMERA_UPGRADE_* flags */
  upgrades = 0;
  /** Whether it lights up when an AI views it */
  internalLight = true;
  // motion.dm
  localMotionTargets = new Set<Mob>();
  detectTime = 0;
  areaMotion: AIMonitoredArea | null = null;
  /** Don't forget, there's another 3 seconds in queueAlarm() */
  alarmDelay = 30;
  proximityMonitor: ProximityMonitor | null = null;

  override initialize() {
    this.network = this.network.map((n) => n.toLowerCase());
    if (!this.armor) this.armor = { melee: 50, bullet: 20, laser: 20, energy: 20, bomb: 0, bio: 0, rad: 0, fire: 90, acid: 50 };
    super.initialize();
    if (!this.assembly) {
      this.assembly = world.spawn<CameraAssembly>("/obj/structure/camera_assembly", null);
      this.assembly.loc = this;
      this.assembly.state = STATE_FINISHED;
    } else this.takeAssembly(this.assembly);
    cameranet.cameras.add(this);
    cameranet.addCamera(this);
    if (this.loc?.isTurf()) {
      this.myarea = this.getTurf()!.area;
      areaCameras(this.myarea).add(this);
    }
    this.proximityMonitor = new ProximityMonitor(this, 1);
    // Presets
    if (this.isType("/obj/machinery/camera/emp_proof") || this.isType("/obj/machinery/camera/all")) this.upgradeEmpProof();
    if (this.isType("/obj/machinery/camera/xray") || this.isType("/obj/machinery/camera/all")) this.upgradeXRay();
    if (this.isType("/obj/machinery/camera/motion") || this.isType("/obj/machinery/camera/emp_proof/motion") || this.isType("/obj/machinery/camera/all")) this.upgradeMotion();
    if (this.isType("/obj/machinery/camera/motion/thunderdome")) this.proximityMonitor.setRange(7);
    if (world.mapload && this.z === world.stationZ && prob(3) && !this.startActive) this.toggleCam(null, false);
    // This is handled by toggle_cam, so no need to update it twice
    else this.updateIcon();
  }

  /** autoname/LateInitialize(): the area's name and a number */
  lateInitialize() {
    if (!this.isType("/obj/machinery/camera/autoname")) return;
    let number = 1;
    const A = this.getTurf()?.area;
    if (!A) return;
    for (const C of world.instancesOf(Camera)) {
      if (C === this || !C.isType("/obj/machinery/camera/autoname")) continue;
      if (C.getTurf()?.area.type === A.type && C.autonameNumber) number = Math.max(number, C.autonameNumber + 1);
    }
    this.autonameNumber = number;
    this.cTag = `${A.name} #${number}`;
  }
  autonameNumber = 0;

  /** Initialize(mapload, CA): a camera built from an assembly takes its upgrades */
  takeAssembly(CA: CameraAssembly) {
    this.assembly = CA;
    if (CA.xrayModule) this.upgradeXRay();
    else if (CA.malfXrayFirmwarePresent) this.upgradeXRay(true);
    if (CA.empModule) this.upgradeEmpProof();
    else if (CA.malfXrayFirmwarePresent) this.upgradeEmpProof(true);
    if (CA.proxyModule) this.upgradeMotion();
  }

  /** connect_to_shuttle(): the networks get the shuttle's number */
  connectToShuttle(_port: unknown, _dock: unknown, idnum: number) {
    this.network = this.network.map((n) => `${idnum}${n}`);
  }

  override destroy() {
    // Kick anyone viewing out and remove it from the camera chunks
    if (this.canUse()) this.toggleCam(null, false);
    cameranet.cameras.delete(this);
    if (this.myarea) areaCameras(this.myarea).delete(this);
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    this.assembly?.qdel();
    this.assembly = null;
    if (this.bug) {
      (this.bug as Item & { buggedCameras?: Map<string, Camera>; current?: Camera | null }).buggedCameras?.delete(this.cTag ?? "");
      const B = this.bug as Item & { current?: Camera | null };
      if (B.current === this) B.current = null;
      this.bug = null;
    }
    this.cancelCameraAlarm();
    // motion.dm
    this.areaMotion?.motioncameras.delete(this);
    this.cancelAlarm();
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    // Don't reveal upgrades from the malf AI's Upgrade Camera Network
    if (this.isEmpProof(true)) l.push("It has electromagnetic interference shielding installed.");
    else l.push("<span class='info'>It can be shielded against electromagnetic interference with some <b>plasma</b>.</span>");
    if (this.isXRay(true)) l.push("It has an X-ray photodiode installed.");
    else l.push("<span class='info'>It can be upgraded with an X-ray photodiode with an <b>analyzer</b>.</span>");
    if (this.isMotion()) l.push("It has a proximity sensor installed.");
    else l.push("<span class='info'>It can be upgraded with a <b>proximity sensor</b>.</span>");
    if (!this.status) {
      l.push("<span class='info'>It's currently deactivated.</span>");
      if (!this.panelOpen && this.powered()) l.push("<span class='notice'>You'll need to open its maintenance panel with a <b>screwdriver</b> to turn it back on.</span>");
    }
    if (this.panelOpen) {
      l.push("<span class='info'>Its maintenance panel is currently open.</span>");
      if (!this.status && this.powered()) l.push("<span class='info'>It can reactivated with a <b>screwdriver</b>.</span>");
    }
    return l;
  }

  override get empProtection() {
    return this.isEmpProof() ? EmpProtect.Self | EmpProtect.Wires | EmpProtect.Contents : 0;
  }
  override empAct(severity: number) {
    const protection = super.empAct(severity) ?? 0;
    if (!this.status || protection & EmpProtect.Self) return;
    if (!prob(150 / severity)) return;
    this.updateIcon();
    const previous = this.network;
    this.network = [];
    cameranet.removeCamera(this);
    this.stat |= EMPED;
    this.lightRange = 0;
    this.emped++;
    this.updateIcon();
    const thisemp = this.emped;
    this.addTimer(() => this.postEmpReset(thisemp, previous), 900);
    this.kickViewers();
  }

  /** post_emp_reset() */
  postEmpReset(thisemp: number, previousNetwork: string[]) {
    if (this.destroyed) return;
    // The camera alarm goes off even if more EMPs are in effect
    this.triggerCameraAlarm();
    if (this.emped !== thisemp) return;
    this.network = previousNetwork;
    this.stat &= ~EMPED;
    this.updateIcon();
    if (this.canUse()) cameranet.addCamera(this);
    this.emped = 0;
    this.addTimer(() => this.cancelCameraAlarm(), 100);
  }

  override exAct(severity: number) {
    if (this.invuln) return;
    super.exAct(severity);
  }

  /** setViewRange() */
  setViewRange(num = 7) {
    this.viewRange = num;
    cameranet.updateVisibility(this, false);
  }

  /** shock() */
  shock(user: Mob) {
    if (!(user instanceof Living)) return;
    user.electrocuteAct(10, this);
  }

  override singularityPull(S: Atom, currentSize: number) {
    // Strong enough to pull anchored things: the camera is ripped off the wall
    if (this.status && currentSize >= STAGE_FIVE) this.toggleCam(null, false);
    super.singularityPull(S, currentSize);
  }

  // ---- construction ----

  override screwdriverAct(user: Mob, I: Item): boolean {
    this.panelOpen = !this.panelOpen;
    user.toChat(`<span class='notice'>You screw the camera's panel ${this.panelOpen ? "open" : "closed"}.</span>`);
    I.playToolSound(this);
    this.updateIcon();
    return true;
  }

  override wirecutterAct(user: Mob, I: Item) {
    if (!this.panelOpen) return false;
    this.toggleCam(user, true);
    // A simple way to heal the camera
    this.objIntegrity = this.maxIntegrity;
    I.playToolSound(this);
    return true;
  }

  override multitoolAct(user: Mob, _I: Item) {
    if (!this.panelOpen) return false;
    const initial = 7;
    this.setViewRange(this.viewRange === initial ? this.shortRange : initial);
    user.toChat(`<span class='notice'>You ${this.viewRange === initial ? "restore" : "mess up"} the camera's focus.</span>`);
    return true;
  }

  override async welderAct(user: Mob, I: Item) {
    if (!this.panelOpen) return false;
    if (!I.toolStartCheck(user, 0)) return true;
    user.toChat(`<span class='notice'>You start to weld ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, 100, 50)) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} unwelds ${e(this.name)}, leaving it as just a frame bolted to the wall.</span>`, "<span class='warning'>You unweld the camera, leaving it as just a frame bolted to the wall</span>");
      this.deconstruct(true);
    }
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // Upgrades
    if (this.panelOpen) {
      if (I.isTool("analyzer")) {
        if (!this.isXRay(true)) {
          if (user.holds(I) && user.unequip(I) === null) return true;
          this.upgradeXRay(false, true);
          user.toChat(`<span class='notice'>You attach ${e(I.name)} into ${e(this.assembly?.name ?? "the assembly")}'s inner circuits.</span>`);
          I.qdel();
        } else user.toChat(`<span class='notice'>${e(this.name)} already has that upgrade!</span>`);
        return true;
      }
      if (I.isType("/obj/item/stack/sheet/mineral/plasma")) {
        if (!this.isEmpProof(true)) {
          return I.useTool(this, user, 0, 0, 1).then((ok) => {
            if (ok) {
              this.upgradeEmpProof(false, true);
              user.toChat(`<span class='notice'>You attach ${e(I.name)} into ${e(this.assembly?.name ?? "the assembly")}'s inner circuits.</span>`);
            }
            return true;
          });
        }
        user.toChat(`<span class='notice'>${e(this.name)} already has that upgrade!</span>`);
        return true;
      }
      if (I.isType("/obj/item/assembly/prox_sensor")) {
        if (!this.isMotion()) {
          if (user.holds(I) && user.unequip(I) === null) return true;
          this.upgradeMotion();
          user.toChat(`<span class='notice'>You attach ${e(I.name)} into ${e(this.assembly?.name ?? "the assembly")}'s inner circuits.</span>`);
          I.qdel();
        } else user.toChat(`<span class='notice'>${e(this.name)} already has that upgrade!</span>`);
        return true;
      }
    }
    // Holding a paper or PDA up to the camera
    if ((I.isType("/obj/item/paper") || I.isType("/obj/item/pda")) && user instanceof Living) {
      const paper = I as Item & { info?: string; notehtml?: string };
      const itemname = I.name;
      // A paper's markdown is shown as the paper window shows it; a PDA's note is already HTML
      const info = I.isType("/obj/item/paper") ? renderPaper(paper.info ?? "") : paper.notehtml ?? "";
      user.toChat(`<span class='notice'>You hold ${e(itemname)} up to the camera...</span>`);
      user.changeNextMove(8);
      world.events.emit("paperHeldToCamera", this, user, itemname, info);
      return true;
    }
    if (I.isType("/obj/item/camera_bug")) {
      if (!this.canUse()) {
        user.toChat("<span class='notice'>Camera non-functional.</span>");
        return true;
      }
      const B = I as Item & { buggedCameras?: Map<string, Camera> };
      if (this.bug) {
        user.toChat("<span class='notice'>Camera bug removed.</span>");
        B.buggedCameras?.delete(this.cTag ?? "");
        this.bug = null;
      } else {
        user.toChat("<span class='notice'>Camera bugged.</span>");
        this.bug = I;
        B.buggedCameras?.set(this.cTag ?? "", this);
      }
      return true;
    }
    if (I.isType("/obj/item/pai_cable")) {
      (I as Item & { plugin?(m: Machinery, u: Mob): void }).plugin?.(this, user);
      return true;
    }
    return super.attackBy(I, user, params);
  }

  /** attack_ai() (tracking.dm): the AI switches to the camera */
  override attackAI(user: Mob) {
    // An admin's web panel looks through any of them, working or not
    if (!user.isType("/mob/dead") && !(user.isType("/mob/living/silicon/ai") && this.canUse())) return true;
    world.events.emit("cameraAttackAI", this, user);
    return true;
  }

  /** run_obj_armor(): weak melee hits don't hurt an intact camera */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Machinery["takeDamage"]>[2] = "melee", sound = true): number {
    if (flag === "melee" && amount < 12 && !(this.stat & BROKEN)) return 0;
    return super.takeDamage(amount, damageType, flag, sound);
  }

  override objBreak() {
    if (this.status && !(this.flags1 & NODECONSTRUCT_1)) {
      this.triggerCameraAlarm();
      this.toggleCam(null, false);
    }
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const T = this.getTurf();
      if (disassembled) {
        if (!this.assembly) this.assembly = world.spawn<CameraAssembly>("/obj/structure/camera_assembly", null);
        this.assembly.forceMove(T);
        this.assembly.state = STATE_WRENCHED;
        this.assembly.dir = this.dir;
        this.assembly = null;
      } else {
        const I = world.spawn<Item>("/obj/item/wallframe/camera", T);
        I.objIntegrity = I.maxIntegrity * 0.5;
        const coil = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/cable_coil", T);
        coil.amount = 2;
        coil.updateIcon();
      }
    }
    this.qdel();
  }

  override updateIconState() {
    const xray = this.isXRay(true) ? "xray" : "";
    if (!this.status) this.iconState = `${xray}${this.defaultCameraIcon}_off`;
    else if (this.stat & EMPED) this.iconState = `${xray}${this.defaultCameraIcon}_emp`;
    else this.iconState = `${xray}${this.defaultCameraIcon}${this.inUseLights ? "_in_use" : ""}`;
  }

  /** toggle_cam() */
  toggleCam(user: Mob | null, displaymessage = true) {
    this.status = !this.status;
    if (this.canUse()) {
      cameranet.addCamera(this);
      if (this.loc?.isTurf()) {
        this.myarea = this.getTurf()!.area;
        areaCameras(this.myarea).add(this);
      } else this.myarea = null;
    } else {
      this.lightRange = 0;
      cameranet.removeCamera(this);
      if (this.myarea) areaCameras(this.myarea).delete(this);
    }
    cameranet.updateChunk(this.x, this.y, this.z);
    let changeMsg = "deactivates";
    if (this.status) {
      changeMsg = "reactivates";
      this.triggerCameraAlarm();
      this.addTimer(() => this.cancelCameraAlarm(), 100);
    }
    if (displaymessage) {
      if (user) this.visibleMessage(`<span class='danger'>${e(user.name)} ${changeMsg} ${e(this.name)}!</span>`);
      else this.visibleMessage(`<span class='danger'>${e(this.name)} ${changeMsg}!</span>`);
      this.playSound("sound/items/wirecutter.ogg", 100, true);
    }
    this.updateIcon();
    // Disconnect anyone using the camera, even if it was turned back on
    this.kickViewers();
  }

  /** Anyone looking through the camera gets static */
  private kickViewers() {
    for (const p of world.players) {
      const M = p.mob;
      if (M && M.eye === this) {
        (M as Mob & { unsetMachine?(): void }).unsetMachine?.();
        M.eye = null;
        M.toChat("The screen bursts into static.");
      }
    }
  }

  /** triggerCameraAlarm(): silicons get a Camera alarm */
  triggerCameraAlarm() {
    this.alarmOn = true;
    const A = this.getTurf()?.area;
    if (A) world.events.emit("siliconAlarmTriggered", "Camera", A, [this], this);
  }

  /** cancelCameraAlarm() */
  cancelCameraAlarm() {
    this.alarmOn = false;
    const A = this.getTurf()?.area;
    if (A) world.events.emit("siliconAlarmCancelled", "Camera", A, this);
  }

  /** beforeShuttleMove() and afterShuttleMove(): it stops seeing where it was and starts where it is */
  override beforeShuttleMove() {
    super.beforeShuttleMove();
    cameranet.removeCamera(this);
  }
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    cameranet.addCamera(this);
  }

  /** can_use() */
  canUse() {
    if (!this.status) return false;
    if (this.stat & EMPED) return false;
    return true;
  }

  /** can_see(): every turf in range with X-ray, otherwise the turfs in view */
  canSee(): Turf[] {
    const pos = this.getTurf();
    if (!pos) return [];
    const r = this.viewRange;
    const out: Turf[] = [];
    if (this.isXRay()) {
      for (let x = pos.x - r; x <= pos.x + r; x++) for (let y = pos.y - r; y <= pos.y + r; y++) {
        const t = world.turfAt(x, y, pos.z);
        if (t) out.push(t);
      }
      return out;
    }
    const mask = world.visibleMask(pos.x, pos.y, pos.z, r, r);
    const w = r * 2 + 1;
    for (let my = 0; my < w; my++) for (let mx = 0; mx < w; mx++) {
      if (!mask[my * w + mx]) continue;
      const t = world.turfAt(pos.x - r + mx, pos.y + r - my, pos.z);
      if (t) out.push(t);
    }
    return out;
  }

  /** Togglelight(): an AI looking through it lights it up, unless an AI is already lighting it */
  togglelight(on: boolean) {
    for (const A of world.mobs) {
      const lit = (A as Mob & { litCameras?: Set<Camera> }).litCameras;
      if (A.isType("/mob/living/silicon/ai") && lit?.has(this)) return;
    }
    this.lightRange = on ? AI_CAMERA_LUMINOSITY : 0;
  }

  // ---- upgrades (presets.dm) ----

  isEmpProof(ignoreMalfUpgrades = false) {
    return !!(this.upgrades & CAMERA_UPGRADE_EMP_PROOF) && !(ignoreMalfUpgrades && this.assembly?.malfEmpFirmwareActive);
  }
  upgradeEmpProof(malfUpgrade = false, ignoreMalfUpgrades = false) {
    if (this.isEmpProof(ignoreMalfUpgrades)) return;
    const A = this.assembly;
    if (A) {
      if (malfUpgrade) {
        // Don't add parts: reconstructing it keeps the upgrade
        A.malfEmpFirmwareActive = true;
        A.malfEmpFirmwarePresent = true;
      } else if (!A.empModule) {
        A.empModule = world.spawn<Item>("/obj/item/stack/sheet/mineral/plasma", null);
        A.empModule.loc = A;
        if (A.malfEmpFirmwareActive) A.malfEmpFirmwareActive = false;
      }
    }
    this.upgrades |= CAMERA_UPGRADE_EMP_PROOF;
  }
  removeEmpProof(ignoreMalfUpgrades = false) {
    if (ignoreMalfUpgrades) return;
    this.upgrades &= ~CAMERA_UPGRADE_EMP_PROOF;
  }

  isXRay(ignoreMalfUpgrades = false) {
    return !!(this.upgrades & CAMERA_UPGRADE_XRAY) && !(ignoreMalfUpgrades && this.assembly?.malfXrayFirmwareActive);
  }
  upgradeXRay(malfUpgrade = false, ignoreMalfUpgrades = false) {
    if (this.isXRay(ignoreMalfUpgrades)) return;
    const A = this.assembly;
    if (A) {
      if (malfUpgrade) {
        A.malfXrayFirmwareActive = true;
        A.malfXrayFirmwarePresent = true;
      } else if (!A.xrayModule) {
        A.xrayModule = world.spawn<Item>("/obj/item/analyzer", null);
        A.xrayModule.loc = A;
        if (A.malfXrayFirmwareActive) A.malfXrayFirmwareActive = false;
      }
      A.updateIcon();
    }
    this.upgrades |= CAMERA_UPGRADE_XRAY;
    this.updateIcon();
  }
  removeXRay(ignoreMalfUpgrades = false) {
    if (!ignoreMalfUpgrades) this.upgrades &= ~CAMERA_UPGRADE_XRAY;
    this.updateIcon();
  }

  isMotion() {
    return !!(this.upgrades & CAMERA_UPGRADE_MOTION);
  }
  upgradeMotion() {
    if (this.isMotion()) return;
    if (this.name === "security camera") this.name = "motion-sensitive security camera";
    if (this.assembly && !this.assembly.proxyModule) {
      this.assembly.proxyModule = world.spawn<Item>("/obj/item/assembly/prox_sensor", null);
      this.assembly.proxyModule.loc = this.assembly;
    }
    this.upgrades |= CAMERA_UPGRADE_MOTION;
  }
  removeMotion() {
    if (this.name === "motion-sensitive security camera") this.name = "security camera";
    this.upgrades &= ~CAMERA_UPGRADE_MOTION;
  }

  // ---- motion.dm ----

  /** process(): the motion camera's event loop */
  override process() {
    if (this.isType("/obj/machinery/camera/motion/thunderdome")) return this.thunderdomeProcess();
    if (!this.isMotion()) return PROCESS_KILL;
    if (this.stat & EMPED) return undefined;
    if (this.detectTime > 0) {
      const elapsed = world.time - this.detectTime;
      if (elapsed > this.alarmDelay) this.triggerAlarm();
    } else if (this.detectTime === -1) {
      for (const target of [...this.getTargetList()]) {
        // Not part of a monitored area and out of range, or dead
        if (target.destroyed || target.stat === Stat.Dead || (!this.areaMotion && !inRange(this, target, 1))) this.lostTarget(target);
      }
    }
    return undefined;
  }

  getTargetList() {
    return this.areaMotion ? this.areaMotion.motionTargets : this.localMotionTargets;
  }

  /** newTarget() */
  newTarget(target: Mob) {
    if (target.isType("/mob/living/silicon/ai")) return false;
    // Start the clock
    if (this.detectTime === 0) this.detectTime = world.time;
    this.getTargetList().add(target);
    return true;
  }

  /** lostTargetRef() */
  lostTarget(target: Mob) {
    const targets = this.getTargetList();
    targets.delete(target);
    if (targets.size === 0) this.cancelAlarm();
  }

  /** cancelAlarm(): the Motion alarm */
  cancelAlarm() {
    if (this.detectTime === -1 && this.status) {
      const A = this.getTurf()?.area;
      if (A) world.events.emit("siliconAlarmCancelled", "Motion", A, this);
    }
    this.detectTime = 0;
    return true;
  }

  /** triggerAlarm(): the Motion alarm */
  triggerAlarm() {
    if (!this.detectTime) return false;
    if (this.status) {
      const A = this.getTurf()?.area;
      if (A) world.events.emit("siliconAlarmTriggered", "Motion", A, [this], this);
      this.visibleMessage(`<span class='warning'>A red light flashes on the ${e(this.name)}!</span>`);
    }
    this.detectTime = -1;
    return true;
  }

  /** HasProximity(): a camera outside an AI monitored area notices the living near it */
  override hasProximity(AM: Movable) {
    if (this.isType("/obj/machinery/camera/motion/thunderdome")) {
      if (!(AM instanceof Living) || AM.getTurf()?.area !== this.getTurf()?.area) return;
      this.localMotionTargets.add(AM);
      if (!this.detectTime) world.events.emit("thunderdomeTelescreens", true);
      this.detectTime = world.time + 300;
      return;
    }
    if (!this.areaMotion && AM instanceof Living) this.newTarget(AM);
  }

  /** thunderdome/process(): the entertainment telescreens show the fight while someone is in the arena */
  private thunderdomeProcess() {
    if (!this.detectTime) return undefined;
    for (const target of [...this.localMotionTargets]) {
      if (target.destroyed || target.stat === Stat.Dead || !inRange(this, target, 7) || this.getTurf()?.area !== target.getTurf()?.area) this.localMotionTargets.delete(target);
    }
    if (this.localMotionTargets.size) this.detectTime = world.time + 300;
    else if (world.time > this.detectTime) {
      this.detectTime = 0;
      world.events.emit("thunderdomeTelescreens", false);
    }
    return undefined;
  }
}

function inRange(a: { getTurf(): Turf | null }, b: { getTurf(): Turf | null }, r: number) {
  const A = a.getTurf(), B = b.getTurf();
  return !!A && !!B && A.z === B.z && Math.max(Math.abs(A.x - B.x), Math.abs(A.y - B.y)) <= r;
}

/** area.cameras */
export function areaCameras(A: Area) {
  return A.cameras as Set<Camera>;
}

/** seen_by_camera(): a working camera within four tiles that can see the mob */
export function seenByCamera(M: Mob): Camera | null {
  const T = M.getTurf();
  if (!T) return null;
  for (const C of world.instancesOf(Camera)) {
    if (C === (M as unknown) || !inRange(C, M, 4)) continue;
    const CT = C.getTurf();
    if (CT && world.lineOfSight(CT, T) && C.canUse()) return C;
  }
  return null;
}

/** near_range_camera(): a working camera within four tiles */
export function nearRangeCamera(M: Mob): Camera | null {
  for (const C of world.instancesOf(Camera)) if (inRange(C, M, 4) && C.canUse()) return C;
  return null;
}

/** /area/ai_monitored: motion cameras in here share one list of targets, fed as mobs come and go. The area takes
 * its cameras as it initialises on the map, which is before the cameras have initialised and been made motion-sensitive */
export class AIMonitoredArea extends Area {
  override type = "/area/ai_monitored";
  readonly motioncameras = new Set<Camera>();
  readonly motionTargets = new Set<Mob>();

  override initialize() {
    super.initialize();
    if (!world.mapload) return;
    for (const T of this.turfs) {
      for (const M of T.contents) {
        if (!(M instanceof Camera) || !M.isMotion()) continue;
        this.motioncameras.add(M);
        M.areaMotion = this;
      }
    }
  }

  /** Entered(): only one camera needs to know */
  override entered(O: Movable, oldLoc: Atom | null) {
    super.entered(O, oldLoc);
    if (!O.isType("/mob")) return;
    for (const cam of this.motioncameras) {
      cam.newTarget(O as Mob);
      return;
    }
  }
  /** Exited() */
  override exited(O: Movable, newLoc: Atom | null) {
    super.exited(O, newLoc);
    if (!O.isType("/mob")) return;
    for (const cam of this.motioncameras) {
      cam.lostTarget(O as Mob);
      return;
    }
  }
}

registerType("/obj/machinery/camera", Camera);
registerType("/area/ai_monitored", AIMonitoredArea);

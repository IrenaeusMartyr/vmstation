// The abductor mothership's machinery (antagonists/abductor/machinery) and its alien operating table: the console
// (supplies, the emergency teleporter, the agent vest's modes and disguises), the telepad, the Human Observation
// Console with its remote camera eye, the experimentation machine that sends specimens home and scores the team,
// and the replacement organ storage that dispenses glands.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Mob, Stat, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf } from "../../engine/typetree";
import { dirOffset } from "@vmstation/shared";
import { Machinery } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Human, Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { cameranet, type CameraChunk } from "../silicon/cameranet";
import { Table } from "../objects/structures";
import { doSparks } from "../effects/effects";
import { spawnPointFor } from "../jobs";
import { registerUI } from "../ui";
import { antiMagicCheck } from "../combat/anti_magic";
import { Gland } from "./abductor_glands";
import {
  abductorConsoles, ABDUCTOR_TRAINING, ABDUCTOR_SCIENTIST_TRAINING, AbductorGizmo, AbductorVest, makeAbductee,
  AbductorAntag, type AbductorConsoleLike, type IconSnapshot,
} from "./abductor";
import { pick, shuffle, rand } from "../util";
import { mindOf } from "../mind";

const VEST_STEALTH = 1;
const ABDUCTOR_VEST_TRAIT = "abductor_vest";
const isAbductor = (m: Atom | null | undefined) => m instanceof Human && m.speciesId === "abductor";
const hasTraining = (m: Mob) => !!(m as Living).hasTrait?.(ABDUCTOR_TRAINING);

/** GLOB.teleportlocs: an area on the station that isn't a shuttle or protected from teleports */
function teleportLocation(): Turf | null {
  const areas = [...world.areas.values()].filter((A) => !A.isType("/area/shuttle") && !A.noteleport && A.turfs.length && world.levelsWithTrait("station").some((l) => l.z === A.turfs[0].z));
  if (!areas.length) return null;
  // forceMove() into an area puts the mob at the area's first turf
  return pick(areas).turfs[0];
}

/** /obj/machinery/abductor: indestructible, and tied to a team */
export class AbductorMachine extends Machinery {
  override type = "/obj/machinery/abductor";
  teamNumber = 0;
}

// ---- the telepad (pad.dm) ----

export class AbductorPad extends AbductorMachine {
  override type = "/obj/machinery/abductor/pad";
  teleportTarget: Turf | null = null;
  warp(target: Living) {
    if (!target.buckledTo) target.forceMove(this.getTurf());
  }
  /** Send(): whoever stands on the pad goes to the drop-off point, disoriented */
  send() {
    if (!this.teleportTarget) this.teleportTarget = teleportLocation();
    this.flick("alien-pad");
    for (const target of [...(this.getTurf()?.contents ?? [])]) {
      if (!(target instanceof Living) || !this.teleportTarget) continue;
      target.forceMove(this.teleportTarget);
      world.spawn("/obj/effect/temp_visual/dir_setting/ninja", target.getTurf(), { dir: target.dir });
      target.toChat("<span class='warning'>The instability of the warp leaves you disoriented!</span>");
      target.stun(60);
    }
  }
  /** Retrieve(): a specimen (or an abductor recalled by implant) appears on the pad */
  retrieve(target: Living) {
    this.flick("alien-pad");
    world.spawn("/obj/effect/temp_visual/dir_setting/ninja", target.getTurf(), { dir: target.dir });
    this.warp(target);
  }
  doMobToLoc(place: Turf, target: Movable) {
    this.flick("alien-pad");
    target.forceMove(place);
    world.spawn("/obj/effect/temp_visual/dir_setting/ninja", target.getTurf(), { dir: target.dir });
  }
  /** MobToLoc(): one person beamed down, after the eight-second warning flash */
  mobToLoc(place: Turf, target: Living) {
    world.spawn("/obj/effect/temp_visual/teleport_abductor", place);
    this.addTimer(() => this.doMobToLoc(place, target), 80);
  }
  doPadToLoc(place: Turf) {
    this.flick("alien-pad");
    for (const target of [...(this.getTurf()?.contents ?? [])]) {
      if (!(target instanceof Living)) continue;
      target.forceMove(place);
      world.spawn("/obj/effect/temp_visual/dir_setting/ninja", target.getTurf(), { dir: target.dir });
    }
  }
  /** PadToLoc(): everyone on the pad beamed down */
  padToLoc(place: Turf) {
    world.spawn("/obj/effect/temp_visual/teleport_abductor", place);
    this.addTimer(() => this.doPadToLoc(place), 80);
  }
}

/** The warning flash where they will land: sparks, then eight seconds of light */
world.events.on("atomSpawned", (a: Atom) => {
  if (a.isType("/obj/effect/temp_visual/teleport_abductor") && a.loc) doSparks(10, a.loc);
});

// ---- the console (console.dm) ----

export class AbductorConsole extends AbductorMachine implements AbductorConsoleLike {
  override type = "/obj/machinery/abductor/console";
  gizmo: AbductorGizmo | null = null;
  vest: AbductorVest | null = null;
  experiment: AbductorExperiment | null = null;
  pad: AbductorPad | null = null;
  camera: AbductorCamera | null = null;
  disguises = new Map<string, IconSnapshot>();

  override initialize() {
    super.initialize();
    abductorConsoles.add(this);
    // LateInitialize(): find the team's other machines once the whole map is in
    this.addTimer(() => this.lateInitialize(), 1);
  }
  override destroy() {
    abductorConsoles.delete(this);
    super.destroy();
  }
  lateInitialize() {
    if (!this.teamNumber) return;
    for (const p of world.instancesOf(AbductorPad)) if (p.teamNumber === this.teamNumber) {
      this.pad = p;
      break;
    }
    for (const x of world.instancesOf(AbductorExperiment)) if (x.teamNumber === this.teamNumber) {
      this.experiment = x;
      x.console = this;
    }
    for (const c of world.instancesOf(AbductorCamera)) if (c.teamNumber === this.teamNumber) {
      this.camera = c;
      c.console = this;
    }
  }

  override attackHand(user: Mob) {
    if (!hasTraining(user)) {
      user.toChat("<span class='warning'>You start mashing alien buttons at random!</span>");
      void user.doAfter(100, this).then((ok) => {
        if (ok) this.teleporterSend();
      });
      return true;
    }
    this.openMenu(user);
    return true;
  }

  openMenu(user: Mob) {
    const link = (p: Record<string, unknown>, label: string) => `<a href='#' data-act='console' data-p='${e(JSON.stringify({ console: this.id, ...p }))}'>${label}</a>`;
    let dat = "<H3> Abductsoft 3000 </H3>";
    if (this.experiment) {
      dat += `Collected Samples : ${this.experiment.points} <br>`;
      dat += `Gear Credits: ${this.experiment.credits} <br>`;
      dat += "<b>Transfer data in exchange for supplies:</b><br>";
      dat += `${link({ dispense: "baton" }, "Advanced Baton (2 Credits)")}<br>`;
      dat += `${link({ dispense: "mind_device" }, "Mental Interface Device (2 Credits)")}<br>`;
      dat += `${link({ dispense: "chem_dispenser" }, "Reagent Synthetizer (2 Credits)")}<br>`;
      dat += `${link({ dispense: "helmet" }, "Agent Helmet")}<br>`;
      dat += `${link({ dispense: "vest" }, "Agent Vest")}<br>`;
      dat += `${link({ dispense: "silencer" }, "Radio Silencer")}<br>`;
      dat += `${link({ dispense: "tool" }, "Science Tool")}<br>`;
      dat += `${link({ dispense: "tongue" }, "Superlingual Matrix")}<br>`;
    } else dat += "<span class='bad'>NO EXPERIMENT MACHINE DETECTED</span> <br>";
    if (this.pad) {
      dat += "<span class='bad'>Emergency Teleporter System.</span>";
      dat += "<span class='bad'>Consider using primary observation console first.</span>";
      dat += `${link({ teleporter_send: 1 }, "Activate Teleporter")}<br>`;
      dat += this.gizmo?.marked ? `${link({ teleporter_retrieve: 1 }, "Retrieve Mark")}<br>` : "<span class='linkOff'>Retrieve Mark</span><br>";
    } else dat += "<span class='bad'>NO TELEPAD DETECTED</span></br>";
    if (this.vest) {
      dat += "<h4> Agent Vest Mode </h4><br>";
      if (this.vest.mode === VEST_STEALTH) dat += `${link({ flip_vest: 1 }, "Combat")}<span class='linkOff'>Stealth</span>`;
      else dat += `<span class='linkOff'>Combat</span>${link({ flip_vest: 1 }, "Stealth")}`;
      dat += "<br>";
      dat += `${link({ select_disguise: 1 }, "Select Agent Vest Disguise")}<br>`;
      dat += `${link({ toggle_vest: 1 }, this.vest.lockedBy.has(ABDUCTOR_VEST_TRAIT) ? "Unlock Vest" : "Lock Vest")}<br>`;
    } else dat += "<span class='bad'>NO AGENT VEST DETECTED</span>";
    user.client?.openWindow({ id: `abductor_console:${this.id}`, kind: "browse", title: "Abductor Console", width: 400, height: 500, data: { html: dat } });
  }

  topic(user: Mob, params: Record<string, unknown>) {
    if (params.teleporter_send) this.teleporterSend();
    else if (params.teleporter_retrieve) this.teleporterRetrieve();
    else if (params.flip_vest) this.flipVest();
    else if (params.toggle_vest) this.vest?.toggleNodrop();
    else if (params.select_disguise) this.selectDisguise(user);
    else if (params.dispense) {
      const what: Record<string, [string, number]> = {
        baton: ["/obj/item/abductor/baton", 2],
        helmet: ["/obj/item/clothing/head/helmet/abductor", 1],
        silencer: ["/obj/item/abductor/silencer", 1],
        tool: ["/obj/item/abductor/gizmo", 1],
        vest: ["/obj/item/clothing/suit/armor/abductor/vest", 1],
        mind_device: ["/obj/item/abductor/mind_device", 2],
        chem_dispenser: ["/obj/item/abductor_machine_beacon/chem_dispenser", 2],
        tongue: ["/obj/item/organ/tongue/abductor", 1],
      };
      const d = what[String(params.dispense)];
      if (d) this.dispense(d[0], d[1]);
    } else if (params.disguise !== undefined) {
      const chosen = this.disguises.get(String(params.disguise));
      if (chosen && this.vest && (params.remote || user.adjacent(this))) this.vest.setDisguise(chosen);
      return;
    }
    this.openMenu(user);
  }

  teleporterRetrieve() {
    if (this.pad && this.gizmo?.marked) this.pad.retrieve(this.gizmo.marked);
  }
  teleporterSend() {
    this.pad?.send();
  }
  flipVest() {
    this.vest?.flipMode();
  }
  /** SelectDisguise(): a radial menu of the scanned specimens */
  selectDisguise(user: Mob, remote = false) {
    const options = [...this.disguises.keys()].map((name) => ({ id: name, name }));
    if (!options.length) return;
    user.client?.openWindow({ id: `picker:abductordisguise${this.id}`, kind: "picker", title: "Select Agent Vest Disguise", width: 320, height: 360, data: { ui: "abductor_disguise", action: "pick", arg: "name", extra: { console: this.id, remote }, options } });
  }
  /** SetDroppoint(): where experiment subjects are released */
  setDroppoint(location: Turf | null, user: Mob) {
    if (!location || !location.isType("/turf/open")) return void user.toChat("<span class='warning'>That place is not safe for the specimen.</span>");
    if (this.pad) {
      this.pad.teleportTarget = location;
      user.toChat("<span class='notice'>Location marked as test subject release point.</span>");
    }
  }
  /** AddSnapshot(): a scanned look for the vest; scanning again updates it */
  addSnapshot(target: Human) {
    if (antiMagicCheck(target, false, false, true, 0)) {
      this.say("Subject wearing specialized protective tinfoil gear, unable to get a proper scan!");
      return;
    }
    // get_overlays_copy(list(HANDS_LAYER)): everything but what they are holding
    const overlays = target.buildOverlays().filter((o) => (o.layer ?? 0) < 20 || (o.layer ?? 0) >= 21);
    this.disguises.set(target.name, { name: target.name, overlays });
  }
  addGizmo(G: AbductorGizmo): boolean {
    if (G === this.gizmo && G.console === this) return false;
    if (G.console) G.console.gizmo = null;
    this.gizmo = G;
    G.console = this;
    return true;
  }
  addVest(V: AbductorVest): boolean {
    if (this.vest === V) return false;
    for (const C of abductorConsoles) if (C.vest === V) {
      C.vest = null;
      break;
    }
    this.vest = V;
    return true;
  }
  override attackBy(O: Item, user: Mob) {
    if (O instanceof AbductorGizmo && this.addGizmo(O)) return void user.toChat("<span class='notice'>You link the tool to the console.</span>"), true;
    if (O instanceof AbductorVest && this.addVest(O)) return void user.toChat("<span class='notice'>You link the vest to the console.</span>"), true;
    return super.attackBy(O, user);
  }
  dispense(item: string, cost = 1) {
    if (this.experiment && this.experiment.credits >= cost) {
      this.experiment.credits -= cost;
      this.say("Incoming supply!");
      let dropLocation: Atom | null = this.loc;
      if (this.pad) {
        this.pad.flick("alien-pad");
        dropLocation = this.pad.loc;
      }
      world.spawn(item, dropLocation);
    } else this.say("Insufficent data!");
  }
}

registerUI("abductor_console", (p, action, params) => {
  const C = world.get(Number(params.console));
  const user = p.mob;
  if (!(C instanceof AbductorConsole) || !user || !user.adjacent(C) || user.incapacitated()) return;
  if (action === "console") C.topic(user, params);
});
registerUI("abductor_disguise", (p, action, params) => {
  const C = world.get(Number(params.console));
  const user = p.mob;
  if (!(C instanceof AbductorConsole) || !user || action !== "pick") return;
  C.topic(user, { disguise: params.name, remote: params.remote });
});

// ---- the Human Observation Console (camera.dm) ----

/** /mob/camera/aiEye/remote/abductor: sees what the station's cameras see */
export class AbductorEye extends Mob {
  override type = "/mob/camera/aiEye/remote";
  override density = false;
  origin: AbductorCamera | null = null;
  visibleCameraChunks = new Set<CameraChunk>();
  staticVisibilityRange = 16;
  useStatic = 1;
  override initialize() {
    super.initialize();
    this.icon = "icons/mob/cameramob";
    this.iconState = "abductor_camera";
    this.mouseOpacity = 0;
    // INVISIBILITY_OBSERVER
    this.invisibility = 60;
  }
  setEyeLoc(T: Turf | null) {
    if (!T) return;
    this.glideMs = 0;
    this.setLoc(T, false);
    cameranet.visibility([this]);
  }
  remoteMove(_user: Mob, dir: number) {
    const t = this.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (!dest) return;
    this.glideMs = 50;
    this.setLoc(dest, true);
    cameranet.visibility([this]);
  }
  override destroy() {
    for (const c of [...this.visibleCameraChunks]) c.remove(this);
    super.destroy();
  }
}

export class AbductorCamera extends Computer {
  override type = "/obj/machinery/computer/camera_advanced/abductor";
  teamNumber = 0;
  networks = ["ss13", "abductor"];
  console: AbductorConsole | null = null;
  eyeobj: AbductorEye | null = null;
  currentUser: Mob | null = null;
  override buildOverlays() {
    return [];
  }

  override attackHand(user: Mob) {
    if (!this.isOperational() || !(user instanceof Carbon)) return false;
    if (this.currentUser && this.currentUser !== user) return void user.toChat("<span class='warning'>The console is already in use!</span>"), true;
    if (!this.console) return false;
    if (!this.eyeobj || this.eyeobj.destroyed) this.createEye();
    this.giveEyeControl(user);
    return true;
  }

  /** CreateEye(): the eye starts at a station camera */
  createEye() {
    let start: Turf | null = null;
    for (const C of world.instancesOf(Machinery)) {
      if (!C.isType("/obj/machinery/camera") || !(C as Machinery & { canUse?(): boolean }).canUse?.()) continue;
      const nets = ((C as Machinery & { network?: string[] }).network ?? []).map((n) => String(n).toLowerCase());
      if (nets.some((n) => this.networks.includes(n))) {
        start = C.getTurf();
        break;
      }
    }
    this.eyeobj = world.spawn<AbductorEye>("/mob/camera/aiEye/remote", null);
    this.eyeobj.origin = this;
    this.eyeobj.setEyeLoc(start ?? this.getTurf());
  }

  giveEyeControl(user: Mob) {
    this.currentUser = user;
    user.eye = this.eyeobj;
    this.grantActions(user);
  }

  removeEyeControl(user: Mob) {
    if (user.eye === this.eyeobj) user.eye = null;
    user.actions = user.actions.filter((a) => !a.id.startsWith("abductor_cam_"));
    user.updateHud();
    if (this.currentUser === user) this.currentUser = null;
  }

  /** GrantActions(): the camera's own actions, then the console's */
  grantActions(user: Mob) {
    const icon = "icons/mob/actions/actions_minor_antag";
    const C = this.console!;
    const eyeTurf = () => this.eyeobj?.getTurf() ?? null;
    const visible = (t: Turf | null) => {
      if (!t) return false;
      cameranet.getCameraChunk(t.x, t.y, t.z);
      return cameranet.checkTurfVis(t);
    };
    const acts: MobAction[] = [
      { id: "abductor_cam_off", name: "End Camera View", icon: "icons/mob/actions/actions_silicon", state: "camera_off", use: (m) => this.removeEyeControl(m) },
      // Send To: everyone on the pad, to where the eye is, if a camera sees it
      { id: "abductor_cam_in", name: "Send To", icon, state: "beam_down", use: () => { const t = eyeTurf(); if (C.pad && visible(t)) C.pad.padToLoc(t!); } },
      { id: "abductor_cam_out", name: "Retrieve", icon, state: "beam_up", use: () => C.teleporterRetrieve() },
      { id: "abductor_cam_self", name: "Send Self", icon, state: "beam_down", use: (m) => { const t = eyeTurf(); if (C.pad && visible(t) && m instanceof Living) C.pad.mobToLoc(t!, m); } },
      { id: "abductor_cam_vest", name: "Switch Vest Mode", icon, state: "vest_mode", use: () => C.flipVest() },
      { id: "abductor_cam_disguise", name: "Switch Vest Disguise", icon, state: "vest_disguise", use: (m) => C.selectDisguise(m, true) },
      { id: "abductor_cam_drop", name: "Set Experiment Release Point", icon, state: "set_drop", use: (m) => C.setDroppoint(eyeTurf(), m) },
    ];
    user.actions = [...user.actions.filter((a) => !a.id.startsWith("abductor_cam_")), ...acts];
    user.updateHud();
  }

  /** IsScientist() */
  isScientist(H: Mob) {
    return !!(H as Living).hasTrait?.(ABDUCTOR_SCIENTIST_TRAINING);
  }
}
// Walking away from the console ends the remote view (remove_eye_control)
world.events.on("mobMoved", (m: Mob) => {
  const eye = m.eye;
  if (eye instanceof AbductorEye && eye.origin && !m.adjacent(eye.origin)) eye.origin.removeEyeControl(m);
});

// ---- the experimentation machine (experiment.dm) ----

export class AbductorExperiment extends AbductorMachine {
  override type = "/obj/machinery/abductor/experiment";
  stateOpen = true;
  points = 0;
  credits = 0;
  history: Human[] = [];
  abducteeMinds: Mob[] = [];
  flash = " - || - ";
  console: AbductorConsole | null = null;
  messageCooldown = 0;
  breakoutTime = 450;

  override updateIconState() {
    this.iconState = this.stateOpen ? "experiment-open" : "experiment";
  }

  /** MouseDrop_T(): drag a human in */
  mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || user.stat || user.lying || user.incapacitated() || !user.adjacent(this) || !user.adjacent(target) || !(target instanceof Human)) return false;
    if (isAbductor(target)) return false;
    this.closeMachine(target);
    return true;
  }

  override attackHand(user: Mob) {
    this.experimentUI(user);
    return true;
  }

  openMachine() {
    if (this.stateOpen) return;
    this.stateOpen = true;
    this.density = false;
    const T = this.getTurf();
    for (const A of [...this.contents]) {
      (A as Movable).forceMove(T);
      if (A instanceof Living) A.updateMobility();
    }
    this.occupant = null;
    this.updateIcon();
  }

  closeMachine(target: Atom | null = null) {
    for (const A of this.getTurf()?.contents ?? []) if (isAbductor(A)) return;
    if (!this.stateOpen) return;
    this.stateOpen = false;
    this.density = true;
    if (!target) {
      for (const am of this.getTurf()?.contents ?? []) {
        if (!(am instanceof Living) || am.buckledMobs.length || am.buckledTo || am.mobSize >= 3) continue;
        target = am;
      }
    }
    if (target instanceof Living && !target.buckledMobs.length && !target.buckledTo) {
      this.occupant = target;
      target.forceMove(this);
    }
    this.updateIcon();
  }

  /** relaymove(): the door won't budge */
  relaymove(user: Mob) {
    if (user.stat !== Stat.Conscious) return;
    if (this.messageCooldown <= world.time) {
      this.messageCooldown = world.time + 50;
      user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
    }
  }

  /** container_resist(): forty-five seconds of kicking at the door */
  async containerResist(user: Living) {
    user.changeNextMove(100);
    user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the door of ${e(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${e(this.name)} and start pushing the door open... (this will take about ${Math.round(this.breakoutTime / 10)} seconds.)</span>`);
    if (await user.doAfter(this.breakoutTime, this)) {
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen) return;
      user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
      this.openMachine();
    }
  }

  experimentUI(user: Mob) {
    const link = (p: Record<string, unknown>, label: string) => `<a href='#' data-act='experiment' data-p='${e(JSON.stringify({ machine: this.id, ...p }))}'>${label}</a>`;
    let dat = "<h3> Experiment </h3>";
    const occupant = this.occupant;
    if (occupant) {
      dat += "<table><tr><td>";
      dat += `${link({ experiment: 1 }, "Probe")}<br>`;
      dat += `${link({ experiment: 2 }, "Dissect")}<br>`;
      dat += `${link({ experiment: 3 }, "Analyze")}<br>`;
      dat += "</td></tr></table>";
    } else dat += "<span class='linkOff'>Experiment </span>";
    if (!occupant) dat += "<h3>Machine Unoccupied</h3>";
    else {
      dat += "<h3>Subject Status : </h3>";
      dat += `${e(occupant.name)} => `;
      dat += occupant.stat === Stat.Conscious ? "<span class='good'>Conscious</span>" : occupant.stat === Stat.Unconscious ? "<span class='average'>Unconscious</span>" : occupant.stat === Stat.Dead ? "<span class='bad'>Deceased</span>" : "<span class='average'>Unconscious</span>";
    }
    dat += "<br>";
    dat += this.flash;
    dat += "<br>";
    dat += link({ refresh: 1 }, "Scan");
    dat += this.stateOpen ? link({ close: 1 }, "Close") : link({ open: 1 }, "Open");
    user.client?.openWindow({ id: `experiment:${this.id}`, kind: "browse", title: "Probing Console", width: 300, height: 300, data: { html: dat } });
  }

  async topic(user: Mob, params: Record<string, unknown>) {
    if (user === this.occupant) return;
    if (params.refresh) return this.experimentUI(user);
    if (params.open) return this.openMachine();
    if (params.close) return this.closeMachine();
    const occupant = this.occupant;
    if (occupant instanceof Human && occupant.stat !== Stat.Dead && params.experiment) this.flash = await this.experiment(occupant, Number(params.experiment), user);
    this.experimentUI(user);
  }

  /** Experiment(): a specimen with a gland is started up, sent home and scored */
  async experiment(H: Human, type: number, user: Mob): Promise<string> {
    const userAbductor = user.mind?.hasAntagDatum(AbductorAntag);
    if (!userAbductor) return "<span class='bad'>Authorization failure. Contact mothership immidiately.</span>";
    let pointReward = 0;
    if (this.history.includes(H)) return "<span class='bad'>Specimen already in database.</span>";
    if (H.stat === Stat.Dead) {
      this.say("Specimen deceased - please provide fresh sample.");
      return "<span class='bad'>Specimen deceased.</span>";
    }
    const glandTest = H.contents.find((c): c is Gland => c instanceof Gland && c.owner === H);
    if (!glandTest) {
      this.say("Experimental dissection not detected!");
      return "<span class='bad'>No glands detected!</span>";
    }
    if (H.ckey) {
      this.history.push(H);
      this.abducteeMinds.push(H);
      this.say("Processing specimen...");
      await new Promise((r) => setTimeout(r, 500));
      if (type === 1) H.toChat("<span class='warning'>You feel violated.</span>");
      else if (type === 2) H.toChat("<span class='warning'>You feel yourself being sliced apart and put back together.</span>");
      else if (type === 3) H.toChat("<span class='warning'>You feel intensely watched.</span>");
      await new Promise((r) => setTimeout(r, 500));
      userAbductor.getTeam()?.abductees.push(mindOf(H));
      makeAbductee(H);
      for (const G of H.contents) if (G instanceof Gland && G.owner === H) {
        G.start();
        pointReward++;
      }
      if (pointReward > 0) {
        this.openMachine();
        this.sendBack(H);
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.points += pointReward;
        this.credits += pointReward;
        return `<span class='good'>Experiment successful! ${pointReward} new data-points collected.</span>`;
      }
      this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
      return "<span class='bad'>Experiment failed! No replacement organ detected.</span>";
    }
    this.say("Brain activity nonexistent - disposing sample...");
    this.openMachine();
    this.sendBack(H);
    return "<span class='bad'>Specimen braindead - disposed.</span>";
  }

  /** SendBack(): asleep and uncuffed, to the release point or to arrivals */
  sendBack(H: Human) {
    H.sleeping(160);
    if (H.handcuffed) H.unequip(H.handcuffed, true);
    const target = this.console?.pad?.teleportTarget;
    if (target) return void H.forceMove(target);
    // Area not chosen, or not safe: teleport to arrivals
    const T = spawnPointFor("", true);
    if (T) H.forceMove(T);
  }
}

registerUI("experiment", (p, action, params) => {
  const M = world.get(Number(params.machine));
  const user = p.mob;
  if (!(M instanceof AbductorExperiment) || !user || !user.adjacent(M) || user.incapacitated() || action !== "experiment") return;
  void M.topic(user, params);
});

// ---- the replacement organ storage (dispenser.dm) ----

export class GlandDispenser extends AbductorMachine {
  override type = "/obj/machinery/abductor/gland_dispenser";
  glandTypes: string[] = [];
  glandColors: string[] = [];
  amounts: number[] = [];
  override initialize() {
    super.initialize();
    this.glandTypes = shuffle(subtypesOf("/obj/item/organ/heart/gland").filter((p) => p !== "/obj/item/organ/heart/gland"));
    // A random colour for each kind
    this.glandColors = this.glandTypes.map(() => `rgb(${rand(0, 255)},${rand(0, 255)},${rand(0, 255)})`);
    this.amounts = this.glandTypes.map(() => rand(1, 5));
  }
  override attackHand(user: Mob) {
    if (!isAbductor(user)) return false;
    this.openMenu(user);
    return true;
  }
  openMenu(user: Mob) {
    const box = "float:left;width:20px;height:20px;margin:5px;border:1px solid rgba(0,0,0,.2);text-align:center;";
    let dat = "";
    let itemCount = 0;
    for (let i = 0; i < this.glandColors.length; i++) {
      itemCount++;
      dat += `<a href='#' data-act='dispense' data-p='${e(JSON.stringify({ machine: this.id, i }))}' style='${box}background-color:${this.glandColors[i]}'>${this.amounts[i]}</a>`;
      // Four boxes per line
      if (itemCount === 4) {
        dat += "<br style='clear:both'><br>";
        itemCount = 0;
      }
    }
    user.client?.openWindow({ id: `glands:${this.id}`, kind: "browse", title: "Gland Dispenser", width: 200, height: 200, data: { html: dat } });
  }
  override attackBy(W: Item, user: Mob) {
    if (W instanceof Gland) {
      if (!user.transferItemTo(W, this)) return true;
      for (let i = 0; i < this.glandTypes.length; i++) if (this.glandTypes[i] === W.type) this.amounts[i]++;
      return true;
    }
    return super.attackBy(W, user);
  }
  dispense(i: number) {
    if (this.amounts[i] > 0) {
      this.amounts[i]--;
      world.spawn(this.glandTypes[i], this.getTurf());
    }
  }
}
registerUI("glands", (p, action, params) => {
  const M = world.get(Number(params.machine));
  const user = p.mob;
  if (!(M instanceof GlandDispenser) || !user || !user.adjacent(M) || action !== "dispense") return;
  M.dispense(Number(params.i));
  M.openMenu(user);
});

// ---- the alien operating table (abduction_gear.dm) ----

/** A carbon lying on it gets kept topped up with corazone */
export class AbductorOptable extends Table {
  override type = "/obj/structure/table/optable/abductor";
  static readonly INJECTED = ["/datum/reagent/medicine/corazone"];
  processing = false;
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    if (!(AM instanceof Carbon)) return;
    AM.toChat("<span class='danger'>You feel a series of tiny pricks!</span>");
    if (!this.processing) {
      this.processing = true;
      this.process();
    }
  }
  /** process(): every two seconds while a carbon lies on it */
  process() {
    let any = false;
    for (const C of this.getTurf()?.contents ?? []) {
      if (!(C instanceof Carbon)) continue;
      any = true;
      for (const chem of AbductorOptable.INJECTED) if (C.reagents.amount(chem) < 1) C.reagents.add(chem, 1);
    }
    if (any && !this.destroyed) this.addTimer(() => this.process(), 20);
    else this.processing = false;
  }
}

registerType("/obj/machinery/abductor", AbductorMachine);
registerType("/obj/machinery/abductor/pad", AbductorPad);
registerType("/obj/machinery/abductor/console", AbductorConsole);
registerType("/obj/machinery/computer/camera_advanced/abductor", AbductorCamera);
registerType("/obj/machinery/abductor/experiment", AbductorExperiment);
registerType("/obj/machinery/abductor/gland_dispenser", GlandDispenser);
registerType("/mob/camera/aiEye/remote", AbductorEye);
registerType("/obj/structure/table/optable/abductor", AbductorOptable);

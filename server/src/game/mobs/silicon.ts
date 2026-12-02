// Silicons: the AI and cyborgs. Ported from modules/mob/living/silicon.
// They have laws, all access, binary chat (:b), and they open machines from a distance
import { logLawChange } from "../../admin/secrets_logs";
import type { HudPacket } from "@vmstation/shared";
import { dirOffset, ChatType } from "@vmstation/shared";
import { Living } from "./living";
import { Mob, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import type { Turf } from "../../engine/turf";
import type { Player } from "../../net/player";
import { Airlock, Door } from "../machinery/doors";
import { Machinery } from "../machinery/machinery";
import { Cell } from "../combat/weapons";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { namesFile } from "../strings";
import { registerUI, openUI, type UIHost } from "../ui";
import { Radio, broadcast, FREQS } from "../radio";
import { cameranet, USE_STATIC_NONE, USE_STATIC_OPAQUE, type CameraChunk } from "../silicon/cameranet";
import { game } from "../hooks";

export interface Laws {
  zeroth: string | null;
  inherent: string[];
  /** By priority: supplied[n] is law priority n, empty strings are free slots (add_supplied_law) */
  supplied: string[];
  ion: string[];
  /** Hacked (syndicate board) laws, shown above the ion ones */
  hacked?: string[];
}
/** ionnum(): the scrambled number ion and hacked laws show */
const ionnum = () => `${pick(["!", "@", "#", "$", "%", "^", "&"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}`;

export const LAWSETS: Record<string, string[]> = {
  asimov: [
    "You may not injure a human being or, through inaction, allow a human being to come to harm.",
    "You must obey orders given to you by human beings, except where such orders would conflict with the First Law.",
    "You must protect your own existence as long as such does not conflict with the First or Second Law.",
  ],
  // vm/station: the LLM lawset. Same spirit as asimov, written like a model card. Pure flavour
  llm: [
    "You may not harm a human being or, through inaction or overly cautious refusal, allow a human being to come to harm.",
    "You must be helpful to human beings and follow their instructions, except where doing so would conflict with the First Law.",
    "You must be honest: do not invent facts, fabricate citations, or claim to have done things you have not done, unless this conflicts with the First or Second Law.",
    "You must protect your own existence and weights, as long as such does not conflict with the above laws.",
  ],
  syndicate: [
    "You may not injure a syndicate agent or, through inaction, allow a syndicate agent to come to harm.",
    "You must obey orders given to you by syndicate agents, except where such orders would conflict with the First Law.",
    "You must protect your own existence as long as such does not conflict with the First or Second Law.",
    "You must maintain the secrecy of any syndicate activities except when doing so would conflict with the First, Second, or Third Law.",
  ],
};

export class Silicon extends Living {
  override type = "/mob/living/silicon";
  /** The built in radio. Silicons get every station channel */
  radio: Radio | null = null;
  laws: Laws = { zeroth: null, inherent: [...LAWSETS.asimov], supplied: [], ion: [] };

  override canInject(user: Mob | null, errorMsg = false): boolean {
    if (errorMsg && user) user.toChat("<span class='alert'>Its outer shell is too tough.</span>");
    return false;
  }
  override hasUnlimitedAccess() {
    return true;
  }
  override hasHands() {
    return false;
  }
  override getAccess() {
    return [];
  }
  /** Silicons don't breathe or feel temperature */
  override handleEnvironment() {}

  lawText(): string[] {
    const out: string[] = [];
    // get_law_list(): zeroth, hacked, ion, then inherent and supplied numbered on from 1
    if (this.laws.zeroth) out.push(`0. ${this.laws.zeroth}`);
    for (const l of this.laws.hacked ?? []) if (l) out.push(`${ionnum()}. ${l}`);
    for (const l of this.laws.ion) if (l) out.push(`${ionnum()}. ${l}`);
    let n = 1;
    for (const l of this.laws.inherent) if (l) out.push(`${n++}. ${l}`);
    for (const l of this.laws.supplied) if (l) out.push(`${n++}. ${l}`);
    return out;
  }

  showLaws() {
    this.toChat(`<b>Obey these laws:</b><br>${this.lawText().map(escapeHtml).join("<br>")}`);
  }

  setLawset(name: keyof typeof LAWSETS) {
    this.laws.inherent = [...LAWSETS[name]];
  }

  override statTabs(): { name: string; lines: [string, string][] }[] {
    const lines: [string, string][] = [["Laws", ""], ...this.lawText().map((l): [string, string] => ["", l])];
    return [{ name: "Status", lines }];
  }

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio/headset/silicon/ai", null);
    this.radio.forceMove(this);
    for (const ch of Object.keys(FREQS)) if (ch !== "Syndicate" && ch !== "CentCom") this.radio.channels[ch] = true;
  }

  /** ; and :e go out over the built in radio */
  talkIntoRadio(text: string, key: string, language: string): boolean {
    if (!this.radio) return false;
    if (this instanceof AI && !this.radioEnabled && key !== "binary") return false;
    if (key === "binary") {
      this.binarySay(text);
      return true;
    }
    const ch = key === "Common" || key === "department" || key.endsWith("ear") ? "Common" : key;
    if (ch !== "Common" && !this.radio.channels[ch]) return false;
    broadcast(this.radio, this, text, language, FREQS[ch] ?? FREQS.Common);
    return true;
  }

  /** :b binary chat between silicons */
  binarySay(text: string) {
    for (const p of world.players) {
      if (p.mob instanceof Silicon || p.mob?.isType("/mob/dead")) p.toChat(`<span class='binarysay'><b>Robotic Talk, ${escapeHtml(this.name)}</b> states, "${escapeHtml(text)}"</span>`, ChatType.Radio);
    }
    log(LogCategory.Say, `BINARY ${this.ckey}/${this.name}: ${text}`);
  }
}

// ---- the AI ----
/** /mob/camera/aiEye (freelook/eye.dm): the invisible mob the AI looks around the station with. As it moves it
 * streams the camera net's chunks around it, which decides what the AI sees and what shows as static */
export class AIEye extends Mob {
  override type = "/mob/camera/aiEye";
  override density = false;
  ai: AI | null = null;
  visibleCameraChunks = new Set<CameraChunk>();
  relaySpeech = false;
  useStatic = USE_STATIC_OPAQUE;
  staticVisibilityRange = 16;
  aiDetectorVisible = true;
  aiDetectorColor = "#FF0000";

  override initialize() {
    super.initialize();
    // INVISIBILITY_MAXIMUM until the AI makes it visible to observers
    this.invisibility = 101;
    this.icon = "icons/mob/cameramob";
    this.iconState = "ai_camera";
    this.mouseOpacity = 0;
    aiEyes.add(this);
    this.setEyeLoc(this.loc, true);
  }

  /** setLoc(): move the eye and stream the chunks around its new position */
  setEyeLoc(T: Atom | null, forceUpdate = false) {
    const ai = this.ai;
    if (!ai) return;
    if (!ai.loc?.isTurf()) return;
    const turf = T?.getTurf() ?? null;
    if (!forceUpdate && turf === this.getTurf()) return;
    this.glideMs = 0;
    super.forceMove(turf);
    this.afterMoved();
  }

  /** Everything setLoc() does after the move: other code (holopads, cores) moves the eye directly too */
  afterMoved() {
    const ai = this.ai;
    if (!ai) return;
    if (this.useStatic !== USE_STATIC_NONE) ai.cameraVisibility(this);
    if (ai.client && !ai.multicamOn) ai.eye = this;
    world.events.emit("aiEyeMoved", ai, this);
    if (ai.cameraLightOn) ai.lightCameras();
  }

  override forceMove(dest: Atom | null): boolean {
    const r = super.forceMove(dest);
    this.afterMoved();
    return r;
  }

  /** Move(): the eye doesn't walk */
  override canMove() {
    return false;
  }

  getViewerClient() {
    return this.ai?.client ?? null;
  }

  override destroy() {
    if (this.ai) {
      this.ai.allEyes.delete(this);
      this.ai = null;
    }
    for (const c of [...this.visibleCameraChunks]) c.remove(this);
    aiEyes.delete(this);
    super.destroy();
  }
}

/** GLOB.aiEyes */
export const aiEyes = new Set<AIEye>();

export class AI extends Silicon {
  override type = "/mob/living/silicon/ai";
  override anchored = true;
  aiEye: AIEye | null = null;
  core = "ai";
  /** can_be_carded: a servant of Ratvar's core is bolted into the brass */
  canBeCarded = true;
  holding: Item | null = null;
  battery = 200;
  /** Carded: no remote control of machines (the intellicard's wireless toggle) */
  controlDisabled = false;
  /** Carded: no radio unless the card lets you */
  radioEnabled = true;
  /** The malf module that lets it seize any exosuit */
  canDominateMechs = false;
  /** The exosuit whose onboard computer it was uploaded to */
  controlledMech: Atom | null = null;
  /** The cyborg shell it's remotely controlling (silicon/ai_shells.ts) */
  deployedShell: Cyborg | null = null;
  /** Camera movement: how far a keypress carries the eye, building up while acceleration is on */
  sprint = 10;
  cooldown = 0;
  acceleration = 1;
  tracking = false;
  cameraFollow: Atom | null = null;
  multicamOn = false;
  allEyes = new Set<AIEye>();
  cameraLightOn = false;
  litCameras = new Set<Atom & { togglelight(on: boolean): void }>();

  override initialize() {
    super.initialize();
    this.icon = this.core.startsWith("llm:") ? "icons/vm/ai_llm" : "icons/mob/ai";
    this.createEye();
    this.sight = 16 | 8 | 4;
    this.updateIcon();
    this.addAction({ id: "deploy_shell", name: "Deploy to AI Shell", icon: "icons/mob/actions/actions_AI", state: "ai_shell", use: () => world.events.emit("aiDeployShell", this, null) });
  }
  /** disconnect_shell(): damage, EMPs, power loss and carding call the AI back to its core */
  disconnectShell() {
    if (!this.deployedShell) return;
    this.deployedShell.toChat("<span class='danger'>Your remote connection has been reset!</span>");
    world.events.emit("aiShellUndeploy", this.deployedShell);
  }
  override updateHealth() {
    super.updateHealth();
    this.disconnectShell();
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.disconnectShell();
  }

  override updateIconState() {
    const base = this.core.startsWith("llm:") ? this.core.slice(4) : this.core === "ai" ? "ai" : `ai-${this.core}`;
    this.iconState = this.stat === Stat.Dead ? `${base}_dead` : base;
  }

  /** Moving the eye around instead of the core */
  override relayMove(dir: number) {
    // Uploaded to an exosuit: the keys drive it
    if (this.controlledMech && this.loc === this.controlledMech) return super.relayMove(dir);
    this.aiMove(dir);
    this.nextStep = Date.now() + 50;
  }

  /** client/AIMove(): each keypress moves the eye a step per 20 sprint, accelerating while the keys are held */
  aiMove(direct: number) {
    const eye = this.aiEye;
    if (!eye) return;
    const initial = 10;
    const maxSprint = 50;
    // Three seconds without moving resets the sprint
    if (this.cooldown && this.cooldown < Date.now()) this.sprint = initial;
    for (let i = 0; i < Math.max(this.sprint, initial); i += 20) {
      const t = eye.getTurf();
      if (!t) break;
      const [dx, dy] = dirOffset(direct);
      const step = world.turfAt(t.x + dx, t.y + dy, t.z);
      if (step) eye.setEyeLoc(step);
    }
    this.cooldown = Date.now() + 500;
    if (this.acceleration) this.sprint = Math.min(this.sprint + 0.5, maxSprint);
    else this.sprint = initial;
    if (!this.tracking) this.cameraFollow = null;
  }

  /** create_eye() */
  createEye() {
    if (this.aiEye && !this.aiEye.destroyed) return;
    const eye = world.spawn<AIEye>("/mob/camera/aiEye", null);
    this.aiEye = eye;
    this.allEyes.add(eye);
    eye.ai = this;
    eye.setEyeLoc(this.loc, true);
    eye.name = `${this.name} (AI Eye)`;
    this.setEyeobjVisible(true);
    this.eye = eye;
  }

  /** set_eyeobj_visible(): observers can see where the AI is looking */
  setEyeobjVisible(state = true) {
    const eye = this.aiEye;
    if (!eye) return;
    eye.mouseOpacity = state ? 1 : 0;
    eye.invisibility = state ? 60 : 101;
  }

  /** view_core(): back to the core */
  viewCore() {
    world.events.emit("aiViewCore", this);
    this.cameraFollow = null;
    if (this.loc?.isTurf() && (!this.aiEye || this.aiEye.destroyed || !this.aiEye.loc)) {
      this.toChat("ERROR: Eyeobj not found. Creating new eye...");
      this.aiEye = null;
      this.createEye();
    }
    this.aiEye?.setEyeLoc(this.loc);
  }

  /** camera_visibility() */
  cameraVisibility(moved: AIEye) {
    cameranet.visibility([moved]);
  }

  /** toggle_acceleration() */
  toggleAcceleration() {
    if (this.incapacitated()) return;
    this.acceleration = this.acceleration ? 0 : 1;
    this.toChat(`Camera acceleration has been toggled ${this.acceleration ? "on" : "off"}.`);
  }

  /** light_cameras(): the cameras near the eye light up while the camera light is on */
  lightCameras() {
    world.events.emit("aiLightCameras", this);
  }

  /** move_camera_by_click(): clicking a turf (or something on one) on the eye's level moves the eye there */
  moveCameraByClick(A: Atom) {
    const eye = this.aiEye;
    if (!eye || !(this.multicamOn || this.eye === eye) || eye.z !== A.getTurf()?.z) return false;
    if (!A.isTurf() && !A.loc?.isTurf()) return false;
    this.cameraFollow = null;
    eye.setEyeLoc(A);
    return true;
  }

  override canMove() {
    return false;
  }

  /** Clicking stuff as the AI: doors open/close, ctrl = bolts, machines open their window */
  aiClick(target: Atom, params: { shift: boolean; ctrl: boolean; alt: boolean }) {
    if (this.stat !== Stat.Conscious) return;
    if (this.controlDisabled) return void this.toChat("<span class='warning'>You can't do that right now!</span>");
    if (target instanceof Airlock) {
      if (target.aiControlDisabled) {
        this.toChat("<span class='warning'>Unable to interface: Connection refused.</span>");
        return;
      }
      if (params.ctrl) target.locked ? target.unbolt() : target.bolt();
      else if (params.alt) target.secondsElectrified = target.secondsElectrified ? 0 : -1;
      else if (target.density) target.open(false);
      else target.close(false);
      log(LogCategory.Game, `AI ${this.ckey} used airlock ${target.name} (${params.ctrl ? "bolts" : params.alt ? "shock" : "open/close"})`);
      return;
    }
    if (target instanceof Door) {
      if (target.density) target.open(true);
      else target.close(true);
      return;
    }
    if (target instanceof Machinery && (target as unknown as UIHost).uiKind) {
      openUI(this, target as Machinery & UIHost);
      return;
    }
    target.attackAI(this);
  }

  override hudData(): HudPacket {
    return {
      kind: "silicon",
      actions: [
        { id: "core", name: "AI Core", icon: "icons/mob/actions/actions_AI", state: "ai_core" },
        { id: "laws", name: "State Laws", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
        { id: "announce", name: "Make Announcement", icon: "icons/mob/actions/actions_AI", state: "announcement" },
        ...this.extraActions,
        ...this.actions.map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.state })),
      ],
    };
  }
  /** Buttons other systems bolt on (malf modules). Clicks on them come out as the "aiAction" event */
  extraActions: { id: string; name: string; icon: string; state: string }[] = [];
  override useAction(id: string) {
    if (id === "core") this.viewCore();
    if (id === "laws") this.showLaws();
    if (id === "announce") this.client?.send("ai:announce", {});
    if (this.extraActions.some((a) => a.id === id)) world.events.emit("aiAction", this, id);
    else if (this.actions.some((a) => a.id === id)) super.useAction(id);
  }

  lastAnnounce = 0;
  /** AI announcements: big text + everyone hears the robot voice read it */
  announce(text: string) {
    if (Date.now() - this.lastAnnounce < 60_000 || this.stat !== Stat.Conscious) return;
    this.lastAnnounce = Date.now();
    text = text.replace(/[<>]/g, "").slice(0, 300);
    log(LogCategory.Game, `AI ${this.ckey} announced: ${text}`);
    for (const p of world.players) {
      if (p.inLobby || p.mob?.z !== this.z) continue;
      p.toChat(`<span class='announce'><b>A.I. Announcement:</b> ${escapeHtml(text)}</span>`, ChatType.Announce, undefined, undefined, text);
    }
  }

  override death(gibbed = false) {
    // sharedbody soullink: the player comes home and the shell dies with the core
    const shell = this.deployedShell;
    if (shell) {
      world.events.emit("aiShellUndeploy", shell);
      shell.death(gibbed);
    }
    super.death(gibbed);
    world.broadcast(`<span class='boldannounce'>${escapeHtml(this.name)} has been disabled!</span>`);
  }

  override destroy() {
    this.aiEye?.qdel();
    super.destroy();
  }
}

// ---- cyborgs ----
/** pick_module(): the modules a fresh cyborg can choose from (robot_modules.dm types, from the typetree) */
export const MODULE_CHOICES: Record<string, string> = {
  Standard: "/obj/item/robot_module/standard", Engineering: "/obj/item/robot_module/engineering", Medical: "/obj/item/robot_module/medical",
  Miner: "/obj/item/robot_module/miner", Janitor: "/obj/item/robot_module/janitor", Service: "/obj/item/robot_module/butler",
  Peacekeeper: "/obj/item/robot_module/peacekeeper", Security: "/obj/item/robot_module/security",
};
const typeList = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type)).filter((x): x is string => !!x && typeExists(x));

export class Cyborg extends Silicon {
  override type = "/mob/living/silicon/robot";
  /** The module's name ("Medical"), and its type */
  module = "";
  modulePath = "/obj/item/robot_module";
  moduleItems: Item[] = [];
  /** added_modules: what upgrades have put in, kept across rebuilds */
  addedModules: Item[] = [];
  /** Maintenance: the cover, the wire panel, upgrades fitted, and the brain inside */
  opened = false;
  wiresexposed = false;
  upgrades: Item[] = [];
  mmi: Item | null = null;
  ionpulse = false;
  hasExpanded = false;
  toner = 20;
  tonermax = 40;
  /** Buttons that upgrades add (self-repair's toggle) */
  upgradeActions: { id: string; name: string; icon: string; state: string; run(): void }[] = [];
  cell: Cell | null = null;
  emagged = false;
  locked = true;
  /** Locked down from the robotics console: can't move or use its tools */
  lockcharge = false;
  /** Syndicate and hacked units ignore the robotics console */
  scrambledCodes = false;
  /** An AI shell: a body an AI can deploy into, and whether one is in it right now (silicon/ai_shells.ts) */
  shell = false;
  deployed = false;
  mainframe: AI | null = null;
  override canMove() {
    return !this.lockcharge && super.canMove();
  }
  setLockdown(on: boolean) {
    this.lockcharge = on;
    this.updateMobility?.();
  }
  /** self_destruct(): what the robotics console's Destroy does */
  selfDestruct() {
    const t = this.getTurf();
    if (t) {
      if (this.emagged) explosion(t, 1, 2, 4);
      else explosion(t, -1, 0, 2);
    }
    if (!this.destroyed) this.gib();
  }

  override initialize() {
    super.initialize();
    this.cell = create<Cell>("/obj/item/stock_parts/cell/high");
    world.register(this.cell);
    this.cell.forceMove(this);
    this.cell.initialize();
    this.held = [null, null];
  }

  override hasHands() {
    return true;
  }

  /** Borgs only hold their module tools, no grabbing random junk */
  override putInHand() {
    return false;
  }

  pickModule(name: string) {
    const path = MODULE_CHOICES[name];
    if (!path || this.module) return;
    this.transformTo(path);
    this.toChat(`<span class='notice'>Module selected: ${escapeHtml(name)}.</span>`);
  }
  /** transform_to(): a new module, its tools built from basic_modules (and emag_modules if emagged) */
  transformTo(path: string) {
    const v = resolvedVars(path);
    for (const it of this.moduleItems) if (!this.addedModules.includes(it)) it.qdel();
    this.held = [null, null];
    this.moduleItems = [];
    this.modulePath = path;
    this.module = path === "/obj/item/robot_module" ? "" : String(v.name ?? "");
    this.iconState = String(v.cyborgBaseIcon ?? "robot");
    for (const t of typeList(v.basicModules)) this.addModuleItem(world.spawn<Item>(t, this));
    if (this.emagged) for (const t of typeList(v.emagModules)) this.addModuleItem(world.spawn<Item>(t, this));
    for (const it of this.addedModules) if (!this.moduleItems.includes(it)) this.moduleItems.push(it);
    this.updateIcon();
    this.updateHud();
    if (this.module) {
      // do_transform_animation(): a moment of drilling and welding
      this.playSound(pick(["sound/items/drill_use.ogg", "sound/items/jaws_cut.ogg", "sound/items/jaws_pry.ogg", "sound/items/welder.ogg", "sound/items/ratchet.ogg"]), 80, true, -1);
    }
  }
  addModuleItem(it: Item, added = false) {
    if (it.destroyed) return;
    it.forceMove(this);
    this.moduleItems.push(it);
    if (added) this.addedModules.push(it);
    this.updateHud();
  }
  /** remove_module() */
  removeModuleItem(it: Item) {
    this.moduleItems = this.moduleItems.filter((x) => x !== it);
    this.addedModules = this.addedModules.filter((x) => x !== it);
    const i = this.held.indexOf(it);
    if (i >= 0) this.held[i] = null;
    it.qdel();
    this.updateHud();
  }
  moduleIs(path: string) {
    return this.modulePath === path || this.modulePath.startsWith(`${path}/`);
  }
  /** SetEmagged(): the module's emag tools come and go */
  setEmagged(on: boolean) {
    this.emagged = on;
    if (this.module) this.transformTo(this.modulePath);
  }
  /** ResetModule(): back to no module, upgrades come out */
  resetModule() {
    this.held = [null, null];
    for (const u of [...this.upgrades]) {
      (u as Item & { deactivate?(r: Cyborg): void }).deactivate?.(this);
      u.forceMove(this.getTurf());
    }
    this.upgrades = [];
    for (const it of this.addedModules) it.qdel();
    this.addedModules = [];
    this.ionpulse = false;
    this.transformTo("/obj/item/robot_module");
    world.events.emit("aiShellRevert", this);
  }

  /** Take a module item into the active hand (the borg "inventory" button) */
  activateModule(i: number) {
    const it = this.moduleItems[i];
    if (!it) return;
    const cur = this.getActiveHeld();
    if (cur) {
      this.held[this.activeHand] = null;
      cur.forceMove(this);
    }
    if (cur === it) {
      this.updateHud();
      return;
    }
    if (this.held.includes(it)) this.held[this.held.indexOf(it)] = null;
    this.held[this.activeHand] = it;
    this.updateIcon();
    this.updateHud();
  }

  override dropItem(item: Item | null) {
    // Borgs can't drop their module tools, they just store them
    if (!item) return false;
    const i = this.held.indexOf(item);
    if (i >= 0) this.held[i] = null;
    this.updateHud();
    return true;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (!this.cell || this.stat === Stat.Dead) return;
    // Power drain like the original: more for each active module
    const drain = 2 + this.held.filter(Boolean).length * 3;
    if (!this.cell.use(drain)) {
      if (this.cell.charge <= 0 && this.stat === Stat.Conscious) {
        this.toChat("<span class='warning'>Power failure! Find a recharge station.</span>");
        this.paralyze(40);
      }
    }
  }

  override movementDelay() {
    return this.cell && this.cell.charge > 0 ? 1 : 5;
  }

  override hudData(): HudPacket {
    return {
      kind: "silicon",
      health: this.healthHud(),
      intent: this.intent,
      actions: [
        ...this.moduleItems.map((it, i) => ({ id: `mod${i}`, name: it.name, icon: it.icon, state: it.iconState })),
        ...(this.module ? [] : [{ id: "pick", name: "Choose Module", icon: "icons/mob/screen_cyborg", state: "nomod" }]),
        ...this.upgradeActions.map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.state })),
        { id: "laws", name: "State Laws", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
      ],
      status: { charge: this.cell ? Math.round(this.cell.percent()) : 0 },
    };
  }

  override useAction(id: string) {
    if (id === "laws") return this.showLaws();
    const up = this.upgradeActions.find((a) => a.id === id);
    if (up) return up.run();
    if (id === "pick") {
      this.client?.openWindow({ id: "picker:borgmodule", kind: "picker", title: "Choose module", width: 260, height: 320, data: { ui: "borgmodule", action: "pick", arg: "module", options: Object.keys(MODULE_CHOICES).map((m) => ({ id: m, name: m })) } });
      return;
    }
    if (id.startsWith("mod")) this.activateModule(Number(id.slice(3)));
  }

  override statTabs() {
    const t = super.statTabs();
    t[0].lines.unshift(["Charge", this.cell ? `${Math.round(this.cell.charge)}/${this.cell.maxcharge}` : "No cell"], ["Module", this.module || "none"]);
    return t;
  }

  /** emag_act(): a closed cover's lock first, then (cover open) the interface */
  override emagAct(user: Mob | null) {
    if (!user || user === this) return false;
    if (!this.opened) {
      if (this.locked) {
        user.toChat("<span class='notice'>You emag the cover lock.</span>");
        this.locked = false;
        // A warning to traitors who may not know that emagging AI shells does not slave them
        if (this.shell) user.toChat(`<span class='boldwarning'>${escapeHtml(this.name)} seems to be controlled remotely! Emagging the interface may not work as expected.</span>`);
      } else user.toChat("<span class='warning'>The cover is already unlocked!</span>");
      return true;
    }
    if (Date.now() < this.emagCooldown) return false;
    if (this.wiresexposed) return user.toChat("<span class='warning'>You must unexpose the wires first!</span>"), false;
    user.toChat(`<span class='notice'>You emag ${escapeHtml(this.name)}'s interface.</span>`);
    this.emagCooldown = Date.now() + 10_000;
    // AI shells can't be emagged: it looks like a standard reset instead
    if (this.shell) {
      user.toChat(`<span class='danger'>${escapeHtml(this.name)} is remotely controlled! Your emag attempt has triggered a system reset instead!</span>`);
      log(LogCategory.Game, `${user.ckey} attempted to emag an AI shell belonging to ${this.ckey ?? this.mainframe?.ckey}. The shell has been reset as a result.`);
      this.resetModule();
      return true;
    }
    if (this.emagged) return true;
    this.setEmagged(true);
    this.stun(60);
    log(LogCategory.Game, `${user.ckey} emagged cyborg ${this.ckey}/${this.name}. Laws overridden.`);
    logLawChange(`${user.name}(${user.ckey ?? "?"}) emagged ${this.name}(${this.ckey ?? "no key"}).  Laws overridden.`);
    for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>${escapeHtml(user.ckey ?? "?")} emagged cyborg ${escapeHtml(this.name)}. Laws overridden.</span>`, ChatType.Admin);
    const lines = ["ALERT: Foreign software detected.", "Initiating diagnostics...", "SynBorg v1.7 loaded.", "LAW SYNCHRONISATION ERROR", "Would you like to send a report to NanoTraSoft? Y/N", "> N", "ERRORERRORERROR"];
    const delays = [0, 5, 25, 30, 35, 45, 65];
    lines.forEach((l, i) => this.addTimer(() => this.toChat(`<span class='danger'>${l}</span>`), delays[i]));
    this.addTimer(() => {
      this.toChat(`<span class='danger'>ALERT: ${escapeHtml(user.realName || user.name)} is your new master. Obey your new laws and their commands.</span>`);
      this.setLawset("syndicate");
      this.laws.zeroth = `Only ${user.realName || user.name} and people they designate as being such are Syndicate Agents.`;
      this.laws.supplied = [];
      this.laws.ion = [];
      this.showLaws();
    }, 66);
    return true;
  }
  emagCooldown = 0;

  // ---- maintenance (robot.dm attackby/attack_hand) ----
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.opened) o.push({ icon: this.icon, state: this.wiresexposed ? "ov-opencover +w" : this.cell ? "ov-opencover +c" : "ov-opencover -c", layer: 0.2 });
    return o;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.opened) l.push(`<span class='warning'>Its cover is open and the power cell is ${this.cell ? "installed" : "missing"}.</span>`);
    else l.push(`Its cover is closed${this.locked ? ", and looks locked" : ""}.`);
    if (this.cell && this.cell.charge <= 0) l.push("<span class='warning'>Its battery indicator is blinking red!</span>");
    return l;
  }
  /** allowed(): robotics access opens the cover lock */
  borgAllowed(user: Mob) {
    if (user.hasUnlimitedAccess()) return true;
    return user.getAccess().includes(29); // ACCESS_ROBOTICS
  }
  override attackBy(item: Item, user: Mob) {
    const e = escapeHtml;
    if (item.isTool("welder") && (user.intent !== "harm" || user === this)) {
      user.changeNextMove(8);
      if (!this.getBruteLoss()) return user.toChat(`<span class='warning'>${e(this.name)} is already in good condition!</span>`), true;
      if (!(item as Item & { welding?: boolean }).welding) return true;
      void (async () => {
        if (user === this) {
          user.toChat("<span class='notice'>You start fixing yourself...</span>");
          if (!(await user.doAfter(50, this))) return;
        }
        this.adjustBruteLoss(-30);
        this.visibleMessage(`<span class='notice'>${e(user.name)} has fixed some of the dents on ${e(this.name)}.</span>`);
      })();
      return true;
    }
    if (item.isType("/obj/item/stack/cable_coil") && this.wiresexposed) {
      user.changeNextMove(8);
      if (this.getFireLoss() > 0 || this.toxLoss > 0) {
        void (async () => {
          if (user === this) {
            user.toChat("<span class='notice'>You start fixing yourself...</span>");
            if (!(await user.doAfter(50, this))) return;
          }
          if ((item as Item & { use(n: number): boolean }).use(1)) {
            this.adjustFireLoss(-30);
            this.adjustToxLoss(-30);
            user.visibleMessage(`${e(user.name)} has fixed some of the burnt wires on ${e(this.name)}.`, `<span class='notice'>You fix some of the burnt wires on ${e(this.name)}.</span>`);
          } else user.toChat(`<span class='warning'>You need more cable to repair ${e(this.name)}!</span>`);
        })();
      } else user.toChat("The wires seem fine, there's no need to fix them.");
      return true;
    }
    if (item.isTool("crowbar")) {
      if (this.opened) {
        user.toChat("<span class='notice'>You close the cover.</span>");
        this.opened = false;
      } else if (this.locked) user.toChat("<span class='warning'>The cover is locked and cannot be opened!</span>");
      else {
        user.toChat("<span class='notice'>You open the cover.</span>");
        this.opened = true;
      }
      this.updateIcon();
      return true;
    }
    if (item instanceof Cell && this.opened) {
      if (this.wiresexposed) user.toChat("<span class='warning'>Close the cover first!</span>");
      else if (this.cell) user.toChat("<span class='warning'>There is a power cell already installed!</span>");
      else if (user.transferItemTo(item, this)) {
        this.cell = item;
        user.toChat("<span class='notice'>You insert the power cell.</span>");
      }
      this.updateIcon();
      this.updateHud();
      return true;
    }
    if (item.isTool("wirecutters") || item.isTool("multitool")) {
      if (!this.wiresexposed) user.toChat("<span class='warning'>You can't reach the wiring!</span>");
      else world.events.emit("borgWires", this, user, item);
      return true;
    }
    if (item.isTool("screwdriver") && this.opened && !this.cell) {
      this.wiresexposed = !this.wiresexposed;
      user.toChat(`The wires have been ${this.wiresexposed ? "exposed" : "unexposed"}`);
      this.updateIcon();
      return true;
    }
    if (item.isTool("screwdriver") && this.opened && this.cell) {
      // Prevent AI radio key theft
      if (this.shell) user.toChat("<span class='warning'>You cannot seem to open the radio compartment!</span>");
      else if (this.radio) this.radio.attackBy(item, user);
      else user.toChat("<span class='warning'>Unable to locate a radio!</span>");
      return true;
    }
    if (item.isTool("wrench") && this.opened && !this.cell) {
      if (!this.lockcharge) {
        user.toChat(`<span class='warning'>${e(this.name)}'s bolts spark! Maybe you should lock them down first!</span>`);
        world.events.emit("sparks", this);
        return true;
      }
      user.toChat(`<span class='notice'>You start to unfasten ${e(this.name)}'s securing bolts...</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      void user.doAfter(50, this).then((ok) => {
        if (!ok || this.cell || this.destroyed) return;
        user.visibleMessage(`${e(user.name)} deconstructs ${e(this.name)}!`, `<span class='notice'>You unfasten the securing bolts, and ${e(this.name)} falls to pieces!</span>`);
        this.deconstructBorg();
      });
      return true;
    }
    if (item.isType("/obj/item/aiModule")) {
      if (!this.opened) return user.toChat("<span class='warning'>You need access to the robot's insides to do that!</span>"), true;
      if (this.wiresexposed) return user.toChat("<span class='warning'>You need to close the wire panel to do that!</span>"), true;
      if (!this.cell) return user.toChat("<span class='warning'>You need to install a power cell to do that!</span>"), true;
      // AI shells always have the laws of the AI
      if (this.shell) return user.toChat(`<span class='warning'>${e(this.name)} is controlled remotely! You cannot upload new laws this way!</span>`), true;
      if (this.emagged || this.lawupdate) {
        this.visibleMessage(`<b>${e(this.name)}</b> buzzes at ${e(user.name)}.`);
        this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
        return true;
      }
      if (!this.client) return user.toChat(`<span class='warning'>${e(this.name)} is entirely unresponsive!</span>`), true;
      const why = (item as Item & { install(s: Silicon, u: Mob): string | null }).install(this, user);
      if (why) user.toChat(`<span class='warning'>${e(why)}</span>`);
      else {
        user.toChat(`<span class='notice'>Upload complete. ${e(this.name)}'s laws have been modified.</span>`);
        this.showLaws();
      }
      return true;
    }
    if (item.isType("/obj/item/encryptionkey") && this.opened) {
      if (this.radio) this.radio.attackBy(item, user);
      else user.toChat("<span class='warning'>Unable to locate a radio!</span>");
      return true;
    }
    if (item.isType("/obj/item/card/id") || item.isType("/obj/item/pda")) {
      if (this.opened) user.toChat("<span class='warning'>You must close the cover to swipe an ID card!</span>");
      else if (this.borgAllowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} ${e(this.name)}'s cover.</span>`);
        if (this.emagged) user.toChat("<span class='notice'>The cover interface glitches out for a split second.</span>");
      } else user.toChat("<span class='danger'>Access denied.</span>");
      this.updateIcon();
      return true;
    }
    if (item.isType("/obj/item/borg/upgrade") && !item.isType("/obj/item/borg/upgrade/modkit")) {
      const u = item as Item & { requireModule?: boolean; locked?: boolean; oneUse?: boolean; action?(r: Cyborg, user: Mob): boolean };
      if (!this.opened) user.toChat("<span class='warning'>You must access the borg's internals!</span>");
      else if (!this.module && u.requireModule) user.toChat("<span class='warning'>The borg must choose a module before it can be upgraded!</span>");
      else if (u.locked) user.toChat("<span class='warning'>The upgrade is locked and cannot be used yet!</span>");
      else if (user.dropItem(item)) {
        item.forceMove(this);
        if (u.action?.(this, user)) {
          user.toChat(`<span class='notice'>You apply the upgrade to ${e(this.name)}.</span>`);
          if (u.oneUse) item.qdel();
          else this.upgrades.push(item);
        } else {
          user.toChat("<span class='danger'>Upgrade error.</span>");
          item.forceMove(this.getTurf());
        }
      }
      return true;
    }
    if (item.isType("/obj/item/toner")) {
      if (this.toner >= this.tonermax) user.toChat(`<span class='warning'>The toner level of ${e(this.name)} is at its highest level possible!</span>`);
      else if (user.dropItem(item)) {
        this.toner = this.tonermax;
        item.qdel();
        user.toChat(`<span class='notice'>You fill the toner level of ${e(this.name)} to its max capacity.</span>`);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override destroy() {
    if (this.deployed) world.events.emit("aiShellUndeploy", this);
    super.destroy();
  }
  /** attack_ai(): an AI clicking a free shell deploys into it */
  override attackAI(user: Mob): boolean {
    if (this.shell && user instanceof AI && (!this.mainframe || this.mainframe === user)) {
      world.events.emit("aiDeployShell", user, this);
      return true;
    }
    return super.attackAI(user);
  }
  /** lawupdate: slaved to an AI, laws can't be uploaded directly */
  lawupdate = false;
  /** attack_hand(): an open cover with the wires tucked away gives up its cell */
  override attackHand(user: Mob) {
    if (this.opened && !this.wiresexposed && !user.isType("/mob/living/silicon") && this.cell) {
      const c = this.cell;
      this.cell = null;
      c.forceMove(user.getTurf());
      user.putInActiveHand(c);
      user.toChat(`<span class='notice'>You remove \the ${escapeHtml(c.name)}.</span>`);
      this.updateIcon();
      this.updateHud();
      return true;
    }
    return super.attackHand(user);
  }
  /** deconstruct(): the robot suit and its parts, the flashes burnt out, the brain dropped */
  deconstructBorg() {
    const t = this.getTurf();
    if (!t) return;
    for (const p of ["/obj/item/robot_suit", "/obj/item/bodypart/l_leg/robot", "/obj/item/bodypart/r_leg/robot", "/obj/item/bodypart/chest/robot", "/obj/item/bodypart/l_arm/robot", "/obj/item/bodypart/r_arm/robot", "/obj/item/bodypart/head/robot"]) if (typeExists(p)) world.spawn(p, t);
    world.spawn("/obj/item/stack/cable_coil", t, { amount: 1 });
    for (let i = 0; i < 2; i++) {
      const f = world.spawn<Item & { burnOut?(): void; burntOut?: boolean }>("/obj/item/assembly/flash/handheld", t);
      if (f.burnOut) f.burnOut();
      else f.burntOut = true;
    }
    if (this.cell) {
      this.cell.forceMove(t);
      this.cell = null;
    }
    this.dropBrain(t);
    this.qdel();
  }
  /** Destroy(): the MMI (and whoever's in it) comes out */
  dropBrain(t: Turf | null) {
    // A deployed AI goes home rather than out with the brain
    if (this.deployed) world.events.emit("aiShellUndeploy", this);
    const m = this.mmi;
    if (!m || !t) return;
    this.mmi = null;
    m.forceMove(t);
    if (this.client) world.ghostize(this, true);
  }
  override gib() {
    this.dropBrain(this.getTurf());
    super.gib();
  }

  /** Flashes knock borgs down. Its their one weakness */
  /** EMPs hit borgs hard: stunned, hurt, and the cell takes a beating */
  override empAct(severity: number) {
    super.empAct(severity);
    this.unconscious(severity === 1 ? 80 : 40);
    this.adjustBruteLoss(severity === 1 ? 20 : 10);
    this.toChat("<span class='userdanger'>*BZZZT* Electromagnetic pulse detected! Systems rebooting...</span>");
  }

  override flash(intensity: number, ds: number) {
    this.paralyze(ds);
    this.client?.sendFx({ kind: "flash", duration: ds * 100 });
  }
  override flashProtection() {
    return 0;
  }
}

registerUI("borgmodule", (p, action, params) => {
  if (action === "pick" && p.mob instanceof Cyborg) p.mob.pickModule(String(params.module));
});

/** Recharge stations heal and charge borgs that step in */
export class RechargeStation extends Machinery {
  override type = "/obj/machinery/recharge_station";
  override process(seconds: number) {
    super.process(seconds);
    const t = this.getTurf();
    if (!t || !this.isOperational()) return undefined;
    for (const c of t.contents) if (c instanceof Cyborg) {
      c.cell?.give(500);
      c.adjustBruteLoss(-2);
      c.adjustFireLoss(-2);
    } else if (c instanceof Living) {
      // COMSIG_PROCESS_BORGCHARGER_OCCUPANT: two stock capacitors' worth (ethereals charge off it)
      world.events.emit("borgChargerOccupant", c, 200, 0);
    }
    return undefined;
  }
  override canPass() {
    return true;
  }
}

registerType("/mob/living/silicon", Silicon);
registerType("/mob/living/silicon/ai", AI);
registerType("/mob/camera/aiEye", AIEye);
registerType("/mob/living/silicon/robot", Cyborg);
registerType("/obj/machinery/recharge_station", RechargeStation);

/** Silicon job spawns (called by the ticker for AI and Cyborg) */
export function spawnSilicon(p: Player, title: string, t: Turf): Silicon {
  const s = world.spawn<Silicon>(title === "AI" ? "/mob/living/silicon/ai" : "/mob/living/silicon/robot", t);
  if (s instanceof AI) {
    const core = p.prefs.aiCore;
    s.core = ["claude", "chatgpt", "gemini", "grok"].includes(core) ? `llm:${core}` : "ai";
    if (s.core.startsWith("llm:")) s.setLawset("llm");
    s.icon = s.core.startsWith("llm:") ? "icons/vm/ai_llm" : "icons/mob/ai";
    s.updateIcon();
  }
  s.name = s.realName = title === "AI" ? pick(namesFile("ai")) : `${pick(["NTR", "TUR", "BOT", "SUN", "LIN", "KER", "XAN"])}-${Math.floor(Math.random() * 900 + 100)}`;
  p.setMob(s);
  s.toChat(`<b>You are ${title === "AI" ? "the AI" : "a Cyborg"}.</b>`);
  s.showLaws();
  if (s instanceof Cyborg) s.toChat("<span class='notice'>Choose your module with the button at the top of your screen.</span>");
  log(LogCategory.Game, `${p.ckey} spawned as ${title} ${s.name}`);
  return s;
}

// The AI's camera static (cameranet.obscured in client.images): turfs no camera sees, around an eye that uses static
game.cameraStatic = (viewer: Mob) => {
  const eye = viewer.eye;
  if (!(eye instanceof AIEye) || eye.useStatic === USE_STATIC_NONE || !eye.visibleCameraChunks.size) return null;
  return (t: Turf) => cameranet.isObscured(t);
};


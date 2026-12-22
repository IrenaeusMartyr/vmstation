// Silicons: the AI and cyborgs. Ported from modules/mob/living/silicon.
// They have laws, all access, binary chat (:b), and they open machines from a distance
import { IonTrail } from "../effects/trail_follow";
import { BulletAct, COMBAT_MESSAGE_RANGE, EmpProtect } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { Fullscreen } from "../../engine/fullscreen";
import { type TimerId, sleep, globalProc } from "../../engine/datum";
import { logLawChange } from "../../admin/secrets_logs";
import type { HudPacket } from "@vmstation/shared";
import { dirOffset } from "@vmstation/shared";
import { Living, type AnimalAttackerLiving } from "./living";
import { Mob, Stat, Intent, inRange, SEE_TURFS, SEE_MOBS, SEE_OBJS, SEE_INVISIBLE_LIVING, LIGHTING_PLANE_ALPHA_VISIBLE, LIGHTING_PLANE_ALPHA_INVISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, type ClickParams } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { distance, Movable, MOVE_FORCE_NORMAL, MOVE_FORCE_VERY_STRONG } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { SiliconCamera } from "../items/photography";
import type { Pda } from "../items/pda";
import { cmdSendPdamesg, cmdShowMessageLog } from "../pda_messenger";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { initial, resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import type { Turf } from "../../engine/turf";
import type { Player } from "../../net/player";
import { Machinery } from "../machinery/machinery";
import { Cell } from "../combat/weapons";
import { CyborgRide } from "./riding";
import { Stack, RobotEnergyStorage } from "../items/items";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { namesFile } from "../strings";
import { registerUI, openUI, type UIHost } from "../ui";
import { doSparks } from "../effects/effects";
import type { Radio } from "../radio";
import { isWireTool, WIRE_CAMERA, type Wires } from "../wires";
import type { Multitool } from "../items/multitool";
import type { SpeechComposer } from "../speech";
import { RADIO_CHANNELS } from "../communications";
import { livingRadio, MODE_ROBOT, RADIO_KEYS } from "../speech";
import { dataCore } from "../datacore";
import { openLanguageMenu } from "../languages";
import { ITALICS, REDUCE_RANGE } from "../../engine/item";
import { cameranet, transparentStaticEyes, USE_STATIC_OPAQUE, USE_STATIC_TRANSPARENT, type CameraChunk } from "../silicon/cameranet";
import { Camera } from "../machinery/camera";
import { prompts } from "../input";
import type { Area } from "../../engine/area";
import { Trait } from "../../engine/traits";
import { HEALTH_THRESHOLD_DEAD } from "./living";
import { game } from "../hooks";
import { AIEye } from "../silicon/ai_eye";
import { dropNewMulticam, endMulticam, multicamRoom, toggleMulticam, type AIPicture } from "../silicon/multicam";
import { AiLaws, makeLaws, ionnum } from "../silicon/laws";
import { siliconReach } from "../silicon/reach";
import { Observer, transferMind } from "./observer";
import type { MMI } from "../silicon/mmi";
import { SSblackbox } from "../blackbox";
import type { Slime } from "./slime";
import type { Human } from "./human";
import type { BorgUpgrade } from "../silicon/borg_upgrades";
import { RobotModule, BASE_MODULE, BorgNotify, moduleList } from "./robot_module";
import { type MobAction, StatusFlag, NODROP } from "../../engine/mob";
import { WIRE_RESET_MODULE, WIRE_LOCKDOWN } from "../wires";
import { settings } from "../../config";
import { CustomNameId, DEFAULT_CYBORG_NAME, applyPrefName } from "./naming";
import { SLOT_HEAD, DROPDEL } from "../../engine/item";
import { addFingerprint } from "../forensics";
import { newStack } from "../items/items";
import { SEE_INVISIBLE_OBSERVER } from "./observer";
import { HudType, toggleSensors } from "../huds";
import { clamp, pTheir, pThey, pS } from "../util";
import { keyName } from "../investigate";
import { messageAdmins } from "../announce";
import { INVISIBILITY_MAXIMUM } from "../machinery/camera_advanced";
import type { Overlay } from "@vmstation/shared";
import { hasIconState } from "../../engine/iconpaths";
import { cleaningElementClean } from "../effects/cleaning";


// requires_power
const POWER_REQ_NONE = 0;
export const POWER_REQ_ALL = 1;
export const POWER_REQ_CLOCKCULT = 2;
/** SIGIL_ACCESS_RANGE: how near a transmission sigil keeps a servant AI running */
const SIGIL_ACCESS_RANGE = 2;
// aiRestorePowerRoutine
const POWER_RESTORATION_OFF = 0;
const POWER_RESTORATION_START = 1;
const POWER_RESTORATION_SEARCH_APC = 2;
const POWER_RESTORATION_APC_FOUND = 3;
/** CALL_BOT_COOLDOWN */
const CALL_BOT_COOLDOWN = 900;

// ---- the core display (ai.dm pick_icon, GLOB.ai_core_display_screens) ----
export const AI_CORE_DISPLAY_SCREENS = [":thinking:", "Alien", "Angel", "Banned", "Bliss", "Blue", "Clown", "Database", "Dorf", "Firewall", "Fuzzy", "Gentoo", "Glitchman", "Gondola", "Goon", "Hades", "Heartline", "Helios", "House", "Inverted", "Matrix", "Monochrome", "Murica", "Nanotrasen", "Not Malf", "President", "Random", "Rainbow", "Red", "Red October", "Static", "Syndicat Meow", "Text", "Too Deep", "Triumvirate", "Triumvirate-M", "Weird"];
/** Added: core displays picked as the preferred one in Character Setup */
export const LLM_CORE_DISPLAYS: Readonly<Record<string, string>> = { Claude: "claude", ChatGPT: "chatgpt", Gemini: "gemini", Grok: "grok" };
/** resolve_ai_icon() */
export function resolveAiIcon(input: string | null) {
  if (!input || !AI_CORE_DISPLAY_SCREENS.includes(input)) return "ai";
  if (input === "Random") input = pick(AI_CORE_DISPLAY_SCREENS.filter((s) => s !== "Random"));
  return `ai-${input.toLowerCase()}`;
}
/** mob/living/can_track(): visible, on the user's level (or the station's) and near a working camera */
export function canTrack(L: Living, user: Mob | null) {
  const T = L.getTurf();
  if (!T) return false;
  if (world.level(T.z)?.trait === "centcom") return false;
  if (user instanceof AI && !siliconReach.mayLook(user, T)) return false;
  if (world.level(T.z)?.trait !== "station" && user && T.z !== user.z && !siliconReach.oneNetwork(user, L)) return false;
  if (user && L === user) return false;
  if (L.invisibility || L.alpha === 0) return false;
  if (L.digitalCamo || L.digitalInvis) return false;
  // human/can_track(): an agent's ID card, and the few helmets that hide their wearer
  const worn = (L as Living & { slots?: Human["slots"] }).slots;
  if (worn) {
    if ((worn.wear_id as { getId?(): Item | null } | null)?.getId?.()?.isType("/obj/item/card/id/syndicate")) return false;
    if (worn.head && initial(worn.head.type, "blockTracking")) return false;
  }
  const block = { blocked: false };
  world.events.emit("canTrack", L, block);
  if (block.blocked) return false;
  return nearCamera(L);
}

/** near_camera(): a silicon's own working camera counts */
export function nearCamera(M: Living) {
  if (!M.loc?.isTurf()) return false;
  if (M instanceof Silicon) {
    const own = M.builtInCamera;
    if ((!own || own.destroyed || !own.canUse()) && !cameranet.checkCameraVis(M)) return false;
  } else if (!cameranet.checkCameraVis(M)) return false;
  return true;
}

/** A silicon's lawset: the /datum/ai_laws port */
export type Laws = AiLaws;

/** Deciseconds between a silicon moving and its camera following on the network */
const SILICON_CAMERA_BUFFER = 10;

export class Silicon extends Living {
  /** sec_hud, med_hud and d_hud: what Sensor Augmentation shows */
  sensorHuds: readonly HudType[] = [HudType.Security, HudType.Medical, HudType.DiagnosticBasic];
  /** examine(): and its laws, for a ghost */
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.laws && user instanceof Observer) out.push(`<b>${escapeHtml(this.name)} has the following laws:</b>`, ...this.laws.getLawList(true));
    return out;
  }
  private cameraUpdating = false;
  /** update_camera_location(): a second after it moves, the camera network hears where the camera is now */
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    const from = oldLoc?.getTurf() ?? null;
    if (!this.builtInCamera || this.builtInCamera.destroyed || this.cameraUpdating || from === this.getTurf()) return;
    this.cameraUpdating = true;
    this.addTimer(() => {
      this.cameraUpdating = false;
      if (this.builtInCamera && !this.builtInCamera.destroyed && from !== this.getTurf()) cameranet.updatePortableCamera(this.builtInCamera);
    }, SILICON_CAMERA_BUFFER);
  }
  /** bullet_act(): brute and burn alike dent the chassis, and a hard enough or stunning shot knocks off whoever rides it */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    world.events.emit("bulletAct", this, P, defZone);
    if (P.damageType === "brute" || P.damageType === "fire") {
      this.adjustBruteLoss(P.damage);
      if (prob(P.damage * 1.5)) {
        for (const M of [...this.buckledMobs]) {
          if (!(M instanceof Living)) continue;
          M.visibleMessage(`<span class='boldwarning'>${escapeHtml(M.name)} is knocked off of ${escapeHtml(this.name)}!</span>`);
          this.unbuckleMob(M);
          M.paralyze(40);
        }
      }
    }
    if (P.stun || P.knockdown || P.paralyze) {
      for (const M of [...this.buckledMobs]) {
        if (!(M instanceof Living)) continue;
        this.unbuckleMob(M);
        M.visibleMessage(`<span class='boldwarning'>${escapeHtml(M.name)} is knocked off of ${escapeHtml(this.name)} by the ${escapeHtml(P.name)}!</span>`);
      }
    }
    P.onHit(this);
    return BulletAct.Hit;
  }
  /** stripPanelEquip(): a silicon can't place things on anyone */
  override async stripPanelEquip(_who: Mob, _slot: string, _hand: number | null): Promise<void> {}
  override isLiterate(): boolean {
    return true;
  }
  override isAdvancedToolUser() {
    return true;
  }
  override canBeImplanted(): boolean {
    return false;
  }
  /** aicamera: the camera inside it, for pictures */
  aicamera: SiliconCamera | null = null;
  /** aiPDA: the built-in messenger of AIs and pAIs */
  aiPDA: Pda | null = null;

  /** attack_drone(): not on harm intent */
  override attackDrone(M: Mob) {
    if (M.intent === Intent.Harm) return;
    super.attackDrone(M);
  }

  /** interaction_range: wireless control range */
  interactionRange = 7;
  override spawnDust() {
    if (this.loc) world.spawn("/obj/effect/decal/remains/robot", this.loc);
  }
  /** contents_explosion(): what's inside a silicon never takes the explosion */
  override contentsExplosion() {}
  /** silicon/death(): the death gasp, unless gibbed */
  /** silicon/spawn_gibs(): robot debris */
  override spawnGibs() {
    world.spawn("/obj/effect/gibspawner/robot", this.getTurf(), { sourceMob: this });
  }
  override death(gibbed = false) {
    if (!gibbed && this.stat !== Stat.Dead) this.emote("deathgasp", false);
    super.death(gibbed);
  }
  override preventContentExplosion() {
    return true;
  }
  /** flash_act(): only flashes made to affect silicons, with the static screen */
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false, type = Fullscreen.Flash): boolean {
    if (affectSilicon) return super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual, type);
    this.updateHealth();
    return false;
  }
  /** grippedby(): can't upgrade a simple pull into a more aggressive grab */
  override async grippedBy(_user: Living, _instant = false): Promise<boolean> {
    return false;
  }
  /** get_ear_protection(): no ears */
  override getEarProtection(): number {
    return 2;
  }
  /** attack_hand(): a pat, a pull, or a fist against the chassis */
  override attackHand(user: Mob): boolean {
    if (user.intent === Intent.Help) {
      user.visibleMessage(`${escapeHtml(user.name)} pets ${escapeHtml(this.name)}.`, `<span class='notice'>You pet ${escapeHtml(this.name)}.</span>`);
    } else if (user.intent === Intent.Grab) {
      if (user instanceof Living) void this.grabbedBy(user);
    } else {
      user.doAttackAnimation(this, null, "punch");
      this.getTurf()?.playSound("sound/effects/bang.ogg", 10, true);
      this.visibleMessage(
        `<span class='danger'>${escapeHtml(user.name)} punches ${escapeHtml(this.name)}, but doesn't leave a dent!</span>`,
        `<span class='warning'>${escapeHtml(user.name)} punches you, but doesn't leave a dent!</span>`,
        undefined,
        undefined,
        COMBAT_MESSAGE_RANGE,
      );
    }
    return false;
  }
  /** attack_paw() */
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  /** attack_larva() */
  override attackLarva(L: Mob) {
    if (L.intent === Intent.Help) this.visibleMessage(`${escapeHtml(L.name)} rubs its head against ${escapeHtml(this.name)}.`);
  }
  /** attack_animal(): the bite, which may knock off whoever rides it */
  override attackAnimal(M: AnimalAttackerLiving): boolean {
    if (!super.attackAnimal(M)) return false;
    const damage = rand(M.meleeDamageLower, M.meleeDamageUpper);
    if (prob(damage)) {
      for (const N of [...this.buckledMobs]) {
        if (!(N instanceof Living)) continue;
        N.paralyze(20);
        this.unbuckleMob(N);
        N.visibleMessage(
          `<span class='boldwarning'>${escapeHtml(N.name)} is knocked off of ${escapeHtml(this.name)} by ${escapeHtml(M.name)}!</span>`,
          `<span class='boldwarning'>You're knocked off of ${escapeHtml(this.name)} by ${escapeHtml(M.name)}!</span>`,
        );
      }
    }
    this.applyDamage(damage, M.meleeDamageType);
    return true;
  }
  /** attack_hulk(): ten to fifteen brute */
  override attackHulk(user: Mob, _doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    super.attackHulk(user, true);
    this.adjustBruteLoss(10 + Math.floor(Math.random() * 6));
    this.playSound("punch", 25, true, -1);
    this.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} punches ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} punches you!</span>`);
    return true;
  }
  override type = "/mob/living/silicon";
  deathsound: string | null = null;
  /** builtInCamera: the camera a silicon carries */
  builtInCamera: Camera | null = null;
  /** The built in radio. Silicons get every station channel */
  radio: Radio | null = null;
  /** The radio prefix used for automatic announcements (stating laws): ";" for the AI */
  radiomod = "";
  /** The silicon's lawset (make_laws(): the configured starting laws). Assigning a lawset associates it */
  private _laws: AiLaws = makeLaws(this);
  get laws(): AiLaws {
    return this._laws;
  }
  set laws(L: AiLaws) {
    if (!L) return;
    this._laws = L;
    L.associate(this);
  }

  /** queueAlarm(): alarm messages are gathered for three seconds, then shown (summarised if there are many) */
  alarmsToShow: string[] = [];
  alarmsToClear: string[] = [];
  alarmTypesShow: Record<string, number> = { Motion: 0, Fire: 0, Atmosphere: 0, Power: 0, Camera: 0 };
  alarmTypesClear: Record<string, number> = { Motion: 0, Fire: 0, Atmosphere: 0, Power: 0, Camera: 0 };
  queueAlarm(message: string, type: string, incoming = true) {
    const inCooldown = this.alarmsToShow.length > 0 || this.alarmsToClear.length > 0;
    if (incoming) {
      this.alarmsToShow.push(message);
      this.alarmTypesShow[type] = (this.alarmTypesShow[type] ?? 0) + 1;
    } else {
      this.alarmsToClear.push(message);
      this.alarmTypesClear[type] = (this.alarmTypesClear[type] ?? 0) + 1;
    }
    if (inCooldown) return;
    this.addTimer(() => {
      if (this.destroyed) return;
      const showLink = `<a href='#' data-action='ui' data-ui='ai' data-act='showalerts'>[Show Alerts]</a>`;
      if (this.alarmsToShow.length < 5) for (const msg of this.alarmsToShow) this.toChat(msg);
      else if (this.alarmsToShow.length) {
        let msg = "--- ";
        for (const [k, label] of [["Burglar", "BURGLAR"], ["Motion", "MOTION"], ["Fire", "FIRE"], ["Atmosphere", "ATMOSPHERE"], ["Power", "POWER"], ["Camera", "CAMERA"]]) {
          if (this.alarmTypesShow[k]) msg += `${label}: ${this.alarmTypesShow[k]} alarms detected. - `;
        }
        this.toChat(msg + showLink);
      }
      if (this.alarmsToClear.length < 3) for (const msg of this.alarmsToClear) this.toChat(msg);
      else if (this.alarmsToClear.length) {
        let msg = "--- ";
        for (const [k, label] of [["Motion", "MOTION"], ["Fire", "FIRE"], ["Atmosphere", "ATMOSPHERE"], ["Power", "POWER"]]) {
          if (this.alarmTypesClear[k]) msg += `${label}: ${this.alarmTypesClear[k]} alarms cleared. - `;
        }
        // The original checks the shown count here, not the cleared one
        if (this.alarmTypesShow.Camera) msg += `CAMERA: ${this.alarmTypesClear.Camera ?? 0} alarms cleared. - `;
        this.toChat(msg + showLink);
      }
      this.alarmsToShow = [];
      this.alarmsToClear = [];
      for (const k of Object.keys(this.alarmTypesShow)) this.alarmTypesShow[k] = 0;
      for (const k of Object.keys(this.alarmTypesClear)) this.alarmTypesClear[k] = 0;
    }, 30);
  }
  /** triggerAlarm(): silicons other than the AI ignore them unless they override this */
  triggerAlarm(_cls: string, _A: Area, _O: unknown, _source: Atom): boolean {
    return false;
  }
  cancelAlarm(_cls: string, _A: Area, _origin: unknown): boolean {
    return false;
  }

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

  /** get_law_list() as plain text (the stat panel and logs) */
  lawText(): string[] {
    return this.getLawList(true, true, false);
  }

  /** get_law_list(): devil, zeroth, hacked, ion, then inherent and supplied numbered on from 1 */
  getLawList(includeZeroth = false, showNumbers = true, html = true): string[] {
    return this.laws.getLawList(includeZeroth, showNumbers, html);
  }

  /** show_laws() */
  showLaws() {
    this.toChat("<b>Obey these laws:</b>");
    for (const law of this.getLawList(true)) this.toChat(law);
  }

  /** post_lawchange(): the new law alert, and the laws shown again */
  lastLawchangeAnnounce = -1;
  lawChangeCounter = 0;
  postLawchange(announce = true) {
    this.throwAlert("newlaw", "/obj/screen/alert/newlaw");
    if (announce && this.lastLawchangeAnnounce !== world.time) {
      this.toChat("<b>Your laws have been changed.</b>");
      this.addTimer(() => this.showLaws(), 0);
      this.lastLawchangeAnnounce = world.time;
    }
  }

  // ---- the law procs (silicon/laws.dm): each changes the lawset, then raises the new law alert ----
  setLawSixsixsix(law: string[] | null, announce = true) {
    this.laws.setLawSixsixsix(law);
    this.postLawchange(announce);
  }
  /** set_zeroth_law(): law zero, and optionally a different one for the cyborgs slaved to this AI */
  setZerothLaw(law: string, lawBorg: string | null = null, announce = true) {
    this.laws.setZerothLaw(law, lawBorg);
    this.postLawchange(announce);
  }
  addInherentLaw(law: string, announce = true) {
    this.laws.addInherentLaw(law);
    this.postLawchange(announce);
  }
  clearInherentLaws(announce = true) {
    this.laws.clearInherentLaws();
    this.postLawchange(announce);
  }
  /** add_supplied_law(): supplied[number] (0-based priority), padding with free slots */
  addSuppliedLaw(number: number, law: string, announce = true) {
    this.laws.addSuppliedLaw(number, law);
    this.postLawchange(announce);
  }
  clearSuppliedLaws(announce = true) {
    this.laws.clearSuppliedLaws();
    this.postLawchange(announce);
  }
  addIonLaw(law: string, announce = true) {
    this.laws.addIonLaw(law);
    this.postLawchange(announce);
  }
  addHackedLaw(law: string, announce = true) {
    this.laws.addHackedLaw(law);
    this.postLawchange(announce);
  }
  clearIonLaws(announce = true) {
    this.laws.clearIonLaws();
    this.postLawchange(announce);
  }
  clearHackedLaws(announce = true) {
    this.laws.clearHackedLaws();
    this.postLawchange(announce);
  }
  /** clear_zeroth_law(): only removed from an antagonist when forced */
  clearZerothLaw(force = false, announce = true) {
    this.laws.clearZerothLaw(force);
    this.postLawchange(announce);
  }
  clearLawSixsixsix(force = false, announce = true) {
    this.laws.clearLawSixsixsix(force);
    this.postLawchange(announce);
  }
  /** mind.special_role: whether it's an antagonist */
  isSpecialRole(): boolean {
    return !!this.mind?.specialRole;
  }
  /** remove_law(): by its number, inherent first then supplied */
  removeLaw(number: number, announce = true): string | undefined {
    const removed = this.laws.removeLaw(number);
    this.postLawchange(announce);
    return removed;
  }
  /** replace_random_law(): a random law in the given groups is swapped for this one */
  replaceRandomLaw(law: string, groups: string[], announce = true): string | null {
    const replaced = this.laws.replaceRandomLaw(law, groups);
    this.postLawchange(announce);
    return replaced;
  }
  /** shuffle_laws(): the laws in the given groups trade places */
  shuffleLaws(groups: string[], announce = true) {
    this.laws.shuffleLaws(groups);
    this.postLawchange(announce);
  }
  /** make_laws(): a fresh lawset with the configured starting laws */
  makeLaws() {
    this.laws = makeLaws(this);
  }

  // ---- stating the laws (silicon.dm checklaws/statelaws) ----
  /** Which laws State Laws says: zeroth and inherent/supplied by number, ion, hacked and devil laws by index */
  lawcheck: string[] = [];
  ioncheck: string[] = [];
  hackedcheck: string[] = [];
  devillawcheck: string[] = [];

  /** set_autosay(): the radio behaviour of automatic announcements (stating laws, arrivals) */
  async setAutosay() {
    if (!this.radio) {
      this.toChat("Radio not detected.");
      return;
    }
    // Ask the user to pick a channel from what it has available.
    let autochan = await prompts.choose(this, "Select a channel:", ["Default", "None", ...Object.keys(this.radio.channels)]);
    if (!autochan) return;
    if (autochan === "Default") {
      // Autospeak on whatever frequency to which the radio is set, usually Common.
      this.radiomod = ";";
      autochan += ` (${(this.radio as unknown as { frequency?: number }).frequency ?? ""})`;
    } else if (autochan === "None") this.radiomod = "";
    else {
      // For department channels, if any, given by the internal radio.
      const key = Object.entries(RADIO_KEYS).find(([, v]) => v === autochan)?.[0];
      if (key) this.radiomod = `:${key}`;
    }
    this.toChat(`<span class='notice'>Automatic announcements ${autochan === "None" ? "will not use the radio." : `set to ${escapeHtml(autochan)}.`}</span>`);
  }

  /** emp_act(): warned, dented, riders thrown off, and flashed */
  override empAct(severity: number) {
    super.empAct(severity);
    this.toChat("<span class='danger'>Warning: Electromagnetic pulse detected.</span>");
    switch (severity) {
      case 1:
        this.takeBodypartDamage(20);
        break;
      case 2:
        this.takeBodypartDamage(10);
        break;
    }
    this.toChat("<span class='userdanger'>*BZZZT*</span>");
    for (const M of [...this.buckledMobs]) {
      if (!(M instanceof Living) || !prob(severity * 50)) continue;
      this.unbuckleMob(M);
      M.paralyze(40);
      M.visibleMessage(`<span class='boldwarning'>${escapeHtml(M.name)} is thrown off of ${escapeHtml(this.name)}!</span>`);
    }
    this.flashAct(1, false, true);
  }

  /** checklaws(): the window for choosing which laws to state */
  checklaws() {
    const L = this.laws;
    const link = (key: string, index: number, label: string) => `<a data-act='toggle' data-p='${escapeHtml(JSON.stringify({ list: key, index }))}'>${label}</a>`;
    let list = "<b>Which laws do you want to include when stating them for the crew?</b><br><br>";
    (L.devillaws ?? []).forEach((law, i) => {
      this.devillawcheck[i] ??= "No";
      list += `${link("devil", i, `${this.devillawcheck[i]} 666:`)} <font color='#cc5500'>${escapeHtml(law)}</font><br>`;
    });
    if (L.zeroth) {
      // Given law 0's usual nature, it defaults to not being stated
      this.lawcheck[0] ??= "No";
      list += `${link("law", 0, `${this.lawcheck[0]} 0:`)} <font color='#ff0000'><b>${escapeHtml(L.zeroth)}</b></font><br>`;
    }
    (L.hacked ?? []).forEach((law, i) => {
      if (!law.length) return;
      this.hackedcheck[i] ??= "No";
      list += `${link("hacked", i, `${this.hackedcheck[i]} ${ionnum()}:`)} <font color='#660000'>${escapeHtml(law)}</font><br>`;
    });
    L.ion.forEach((law, i) => {
      if (!law.length) return;
      this.ioncheck[i] ??= "Yes";
      list += `${link("ion", i, `${this.ioncheck[i]} ${ionnum()}:`)} <font color='#547DFE'>${escapeHtml(law)}</font><br>`;
    });
    let number = 1;
    for (const law of L.inherent) {
      if (!law.length) continue;
      this.lawcheck[number] ??= "Yes";
      list += `${link("law", number, `${this.lawcheck[number]} ${number}:`)} ${escapeHtml(law)}<br>`;
      number++;
    }
    for (const law of L.supplied) {
      if (!law.length) continue;
      this.lawcheck[number] ??= "Yes";
      list += `${link("law", number, `${this.lawcheck[number]} ${number}:`)} <font color='#990099'>${escapeHtml(law)}</font><br>`;
      number++;
    }
    list += "<br><br><a data-act='statelaws' data-p='{}'>State Laws</a>";
    this.client?.openWindow({ id: "laws:check", kind: "browse", title: "Laws", width: 500, height: 400, data: { html: list } });
  }

  /** statelaws(): say the chosen laws aloud, a second apart, through the auto-announce channel */
  async statelaws(force = false) {
    const { speak } = await import("../speech");
    const L = this.laws;
    const say = (t: string) => speak(this, `${this.radiomod} ${t}`);
    say("Current Active Laws:");
    let number = 1;
    await sleep(10);
    for (let i = 0; i < (L.devillaws?.length ?? 0); i++) {
      if (force || this.devillawcheck[i] === "Yes") {
        say(`666. ${L.devillaws![i]}`);
        await sleep(10);
      }
    }
    if (L.zeroth && (force || this.lawcheck[0] === "Yes")) {
      say(`0. ${L.zeroth}`);
      await sleep(10);
    }
    for (let i = 0; i < (L.hacked?.length ?? 0); i++) {
      const law = L.hacked![i];
      if (law.length && (force || this.hackedcheck[i] === "Yes")) {
        say(`${ionnum()}. ${law}`);
        await sleep(10);
      }
    }
    for (let i = 0; i < L.ion.length; i++) {
      const law = L.ion[i];
      if (law.length && (force || this.ioncheck[i] === "Yes")) {
        say(`${ionnum()}. ${law}`);
        await sleep(10);
      }
    }
    for (const law of L.inherent) {
      if (!law.length) continue;
      if (force || this.lawcheck[number] === "Yes") {
        say(`${number}. ${law}`);
        number++;
        await sleep(10);
      }
    }
    for (const law of L.supplied) {
      if (!law.length) continue;
      if (this.lawcheck.length >= number + 1 && (force || this.lawcheck[number] === "Yes")) {
        say(`${number}. ${law}`);
        number++;
        await sleep(10);
      }
    }
  }

  override statTabs(): { name: string; lines: [string, string][] }[] {
    const lines: [string, string][] = [["Laws", ""], ...this.lawText().map((l): [string, string] => ["", l])];
    return [{ name: "Status", lines }];
  }

  override initialize() {
    super.initialize();
    this.faction.push("silicon");
    // The radio var is a type path, made into the radio here
    const path = (resolvedVars(this.type).radio as { $type?: string } | string | null | undefined) ?? null;
    const radioPath = typeof path === "string" ? path : path?.$type ?? null;
    if (radioPath) this.radio = world.spawn<Radio>(radioPath, this);
  }

  /** binarycheck(): silicons speak and hear binary */
  binarycheck() {
    return true;
  }

  /** silicon/radio(): the robot mode and the channels go out over the built-in radio */
  radioSay(message: string, mode: string | null, spans: string[], language: string | null): number {
    const r = livingRadio(this, message, mode, spans, language);
    if (r !== 0) return r;
    if (mode === MODE_ROBOT) {
      this.radio?.talkInto(this, message, null, spans, language);
      return REDUCE_RANGE;
    } else if (mode !== null && mode in RADIO_CHANNELS) {
      if (this.radio) {
        this.radio.talkInto(this, message, mode, spans, language);
        return ITALICS | REDUCE_RANGE;
      }
    }
    return 0;
  }
}

// ---- the AI ----
/** /obj/screen/ai (_onclick/hud/ai.dm): the AI's buttons, at their screen_locs */
const AI_HUD_BUTTONS: { id: string; name: string; state: string; loc: string; icon?: string; click(ai: AI): void }[] = [
  { id: "language", name: "language menu", state: "talk_wheel", loc: "CENTER+4:21,SOUTH+1:5", icon: "icons/mob/screen_midnight", click: (ai) => ai.client && openLanguageMenu(ai.client) },
  { id: "core", name: "AI core", state: "ai_core", loc: "WEST,SOUTH:6", click: (ai) => ai.viewCore() },
  { id: "camera_list", name: "Show Camera List", state: "camera", loc: "WEST+1,SOUTH:6", click: (ai) => void ai.showCameraList() },
  { id: "camera_track", name: "Track With Camera", state: "track", loc: "WEST+2,SOUTH:6", click: (ai) => void ai.aiCameraTrack() },
  { id: "camera_light", name: "Toggle Camera Light", state: "camera_light", loc: "WEST+3,SOUTH:6", click: (ai) => ai.toggleCameraLight() },
  { id: "crew_monitor", name: "Crew Monitoring Console", state: "crew_monitor", loc: "WEST+4,SOUTH:6", click: (ai) => world.events.emit("showCrewMonitor", ai) },
  { id: "crew_manifest", name: "Crew Manifest", state: "manifest", loc: "WEST+5,SOUTH:6", click: (ai) => ai.aiRoster() },
  { id: "alerts", name: "Show Alerts", state: "alerts", loc: "WEST+6,SOUTH:6", click: (ai) => ai.aiAlerts() },
  { id: "announce", name: "Make Vox Announcement", state: "announcement", loc: "WEST+7,SOUTH:6", click: (ai) => world.events.emit("aiVoxAnnouncement", ai) },
  { id: "call_shuttle", name: "Call Emergency Shuttle", state: "call_shuttle", loc: "WEST+8,SOUTH:6", click: (ai) => world.events.emit("aiCallShuttle", ai) },
  { id: "laws", name: "State Laws", state: "state_laws", loc: "WEST+9,SOUTH:6", click: (ai) => ai.checklaws() },
  { id: "pda_msg_send", name: "PDA - Send Message", state: "pda_send", loc: "WEST+10,SOUTH:6", click: (ai) => void cmdSendPdamesg(ai, ai) },
  { id: "pda_msg_show", name: "PDA - Show Message Log", state: "pda_receive", loc: "WEST+11,SOUTH:6", click: (ai) => cmdShowMessageLog(ai, ai) },
  { id: "image_take", name: "Take Image", state: "take_picture", loc: "WEST+12,SOUTH:6", click: (ai) => ai.aicamera?.toggleCameraMode(ai) },
  { id: "image_view", name: "View Images", state: "view_images", loc: "WEST+13,SOUTH:6", click: (ai) => void ai.aicamera?.viewPictures(ai) },
  { id: "sensors", name: "Sensor Augmentation", state: "ai_sensor", loc: "WEST+14,SOUTH:6", click: (ai) => toggleSensors(ai) },
  { id: "multicam", name: "Multicamera Mode", state: "multicam", loc: "WEST+13,SOUTH+1:6", click: (ai) => toggleMulticam(ai) },
  { id: "add_multicam", name: "New Camera", state: "new_cam", loc: "WEST+14,SOUTH+1:6", click: (ai) => void dropNewMulticam(ai) },
];

/** AI_MECH_HACK: the AI taking a mech from its core */
const AI_MECH_HACK = 3;
export class AI extends Silicon implements SpeechComposer {
  override sensorHuds: readonly HudType[] = [HudType.SecurityBasic, HudType.MedicalBasic, HudType.Diagnostic];
  override canBeBuckled(): boolean {
    return false;
  }
  /** update_mobility(): dead or not, nobody goes through it */
  override updateMobility() {
    this.updateHud();
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    this.updateHealth();
    return r;
  }
  /** ai/radio(): nothing while incapacitated or with the transmitter off. It never says how much went over the
   *  radio, so the AI is always heard out loud as well */
  override radioSay(message: string, mode: string | null, spans: string[], language: string | null): number {
    if (this.incapacitated()) return 0;
    // AI cannot speak if radio is disabled (via intellicard) or depowered
    if (!this.radioEnabled) {
      this.toChat("<span class='danger'>Your radio transmitter is offline!</span>");
      return 0;
    }
    super.radioSay(message, mode, spans, language);
    return 0;
  }

  /** compose_track_href(): a link to track whoever it hears */
  composeTrackHref(speaker: Atom, namepart: string): string {
    const M = speaker instanceof Movable ? speaker.getSource() : null;
    if (M) return `<a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${namepart}'>`;
    return "";
  }

  /** compose_job(): the speaker's job over the radio, and the end of the tracking link */
  composeJob(speaker: Atom, _language: string | null, _raw: string, radioFreq: number): string {
    const S = speaker instanceof Movable ? speaker : null;
    return `${radioFreq ? ` (${S?.getJob() ?? ""})` : ""}${S?.getSource() ? "</a>" : ""}`;
  }

  /** flash_act(): no eyes, no flashing */
  override flashAct(): boolean {
    return false;
  }
  /** attack_slime(): immune to slimes */
  override attackSlime(): boolean {
    return false;
  }
  override type = "/mob/living/silicon/ai";
  override radiomod = ";";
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
  /** aiMulti: the multitool it links telecomms machines with */
  aiMulti: Multitool | null = null;
  /** The malf module that lets it seize any exosuit */
  canDominateMechs = false;
  /** The exosuit whose onboard computer it was uploaded to */
  controlledMech: (Atom & { clickAction(target: Atom, user: Mob, params?: Record<string, unknown>): Promise<void> }) | null = null;
  /** The cyborg shell it's remotely controlling (silicon/ai_shells.ts) */
  deployedShell: Cyborg | null = null;
  /** Camera movement: how far a keypress carries the eye, building up while acceleration is on */
  sprint = 10;
  cooldown = 0;
  acceleration = 1;
  tracking = false;
  cameraFollow: Atom | null = null;
  /** multicam_on: looking at the multicamera room and its windows instead of through the eye (silicon/multicam.ts) */
  multicamOn = false;
  /** master_multicam: the highlighted window, which the eye moves */
  masterMulticam: AIPicture | null = null;
  multicamScreens = new Set<AIPicture>();
  allEyes = new Set<AIEye>();
  cameraLightOn = false;
  litCameras = new Set<Camera>();
  /** The cameras networks it can jump between */
  network: string[] = ["ss13"];
  /** The camera it last switched to */
  current: Atom | null = null;
  /** aiRestorePowerRoutine: 0 off, 1 started, 2 searching for an APC, 3 APC found */
  aiRestorePowerRoutine = 0;
  /** requires_power: NONE, POWER_REQ_ALL, or POWER_REQ_CLOCKCULT (a servant's core) */
  requiresPower = POWER_REQ_ALL;
  /** Lets the AI use its own APC while it has no vision */
  apcOverride = false;
  /** alarms: class -> area name -> the alarm */
  aiAlarms: Record<string, Map<string, { area: Area; cameras: unknown; sources: Set<unknown> }>> = { Motion: new Map(), Fire: new Map(), Atmosphere: new Map(), Power: new Map(), Camera: new Map(), Burglar: new Map() };
  viewalerts = false;
  lastPaperSeen: string | null = null;
  /** Explodes when it dies */
  explosive = false;
  waypointMode = false;
  callBotCooldown = 0;
  /** The bot being called by waypoint */
  bot: Mob | null = null;
  camHotkeys: (Atom | null)[] = new Array(9).fill(null);
  camPrev: Atom | null = null;
  /** The doomsday device and the nuke disk hunt (malf) */
  nuking = false;
  doomsdayDevice: Atom | null = null;
  // ---- MALFUNCTION (ai.dm) ----
  /** malf_picker: the module menu, given to traitor AIs */
  malfPicker: { processingTime: number; removeMalfVerbs(ai: AI): void; use(ai: AI): void; topic(ai: AI, action: string, mod: string): void } | null = null;
  /** current_modules: the modules bought */
  currentModules: string[] = [];
  /** malf_cooldown: the world.time until malf modules can be used again */
  malfCooldown = 0;
  /** malfhacking: the timer of an APC hack in progress */
  malfhacking: TimerId | null = null;
  /** malfhack: the APC being hacked */
  malfhack: (Atom & { aidisabled: number }) | null = null;
  /** hack_software: can use hacking actions */
  hackSoftware = false;
  /** see_override: night vision from the camera upgrade */
  seeOverride = false;
  /** malfhacked(): filled in by the malf module */
  malfhacked?(apc: Atom): void;
  /** connected_robots */
  get connectedRobots(): Cyborg[] {
    return [...world.mobs].filter((m): m is Cyborg => m instanceof Cyborg && m.connectedAi === this);
  }
  /** throw_alert()/clear_alert() for the hacking alert */
  override initialize() {
    super.initialize();
    this.icon = this.core.startsWith("llm:") ? "icons/vm/ai_llm" : "icons/mob/ai";
    this.createEye();
    this.aiPDA = world.spawn<Pda>("/obj/item/pda/ai", this);
    this.aiPDA.owner = this.realName;
    this.aiPDA.ownjob = "AI";
    this.aiPDA.name = `${this.realName} (${this.aiPDA.ownjob})`;
    this.aicamera = world.spawn<SiliconCamera>("/obj/item/camera/siliconcam/ai_camera", this);
    this.aiMulti = world.spawn<Multitool>("/obj/item/multitool", this);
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
  // ---- ai_defense.dm ----

  override empAct(severity: number) {
    super.empAct(severity);
    this.disconnectShell();
    if (prob(30)) {
      if (prob(50)) this.viewCore();
      else world.events.emit("aiEmpSurge", this);
    }
  }

  override exAct(severity: number) {
    switch (severity) {
      case 1:
        this.gib();
        break;
      case 2:
        if (this.stat !== Stat.Dead) {
          this.adjustBruteLoss(60);
          this.adjustFireLoss(60);
        }
        break;
      case 3:
        if (this.stat !== Stat.Dead) this.adjustBruteLoss(30);
        break;
    }
  }

  /** blob_act() */
  override blobAct() {
    if (this.stat === Stat.Dead) return false;
    this.adjustBruteLoss(60);
    this.updateHealth();
    return true;
  }

  /** attacked_by(): sparks when it takes real damage */
  override attackedBy(item: Item, user: Mob) {
    if (item.force && item.damtype !== "stamina" && this.stat !== Stat.Dead) doSparks(5, false, this);
    super.attackedBy(item, user);
  }


  // ---- examine.dm ----

  override examine(user: Mob) {
    const l = [`<span class='info'>*---------*\nThis is <em>${escapeHtml(this.name)}</em>!`];
    if (this.stat === Stat.Dead) l.push("<span class='deadsay'>It appears to be powered-down.</span>");
    else {
      if (this.getBruteLoss()) l.push(this.getBruteLoss() < 30 ? "<span class='warning'>It looks slightly dented.</span>" : "<span class='warning'><b>It looks severely dented!</b></span>");
      if (this.getFireLoss()) l.push(this.getFireLoss() < 30 ? "<span class='warning'>It looks slightly charred.</span>" : "<span class='warning'><b>Its casing is melted and heat-warped!</b></span>");
      if (this.deployedShell) l.push("The wireless networking light is blinking.\n");
      else if (!this.shunted && !this.client) l.push(`${escapeHtml(this.name)}Core.exe has stopped responding! NTOS is searching for a solution to the problem...\n`);
    }
    l.push("*---------*</span>", ...super.examine(user));
    return l;
  }

  // ---- say.dm ----

  /** holopad_talk(): speak from the holopad the AI's hologram is on */
  holopadTalk(message: string, language: string) {
    message = message.trim();
    if (!message) return;
    const T = this.current;
    // If there is a hologram and its master is the user
    if (T?.isType("/obj/machinery/holopad") && (T as Atom & { masters?: Map<Mob, unknown> }).masters?.get(this)) {
      const padturf = T.getTurf();
      log(LogCategory.Say, `${this.userkey}/${this.name} (HOLOPAD in ${padturf ? `${padturf.area.name} ${padturf.x},${padturf.y},${padturf.z}` : "(UNKNOWN)"}): ${message}`);
      world.events.emit("holopadSpeech", T, this, message, language);
      this.toChat(`<i><span class='game say'>Holopad transmitted, <span class='name'>${escapeHtml(this.realName || this.name)}</span> <span class='message robot'>"${escapeHtml(message)}"</span></span></i>`);
    } else this.toChat("No holopad connected.");
  }

  /** show_laws(): the AI's laws; its synced cyborgs sync up and see theirs */
  override showLaws(everyone = false) {
    const who = everyone ? [...world.players].map((p) => p.mob).filter((m): m is Mob => !!m) : [this];
    for (const m of who) {
      m.toChat("<b>Obey these laws:</b>");
      for (const law of this.getLawList(true)) m.toChat(law);
    }
    if (!everyone) {
      for (const R of this.connectedRobots) {
        if (R.lawupdate) {
          R.lawsync?.();
          R.showLaws();
          R.lawChangeCounter++;
        }
      }
    }
  }

  /** Stat(): integrity, backup power and the connected cyborgs */
  override statTabs(): { name: string; lines: [string, string][] }[] {
    const lines: [string, string][] = [];
    if (!this.stat) {
      lines.push(["", `System integrity: ${(this.health + 100) / 2}%`]);
      // Only shown while in a core
      if (this.loc?.isTurf()) lines.push(["", `Backup Power: ${this.battery / 2}%`]);
      const robots = this.connectedRobots;
      lines.push(["", `Connected cyborgs: ${robots.length}`]);
      for (const R of robots) {
        let status = "Nominal";
        if (R.shell) status = "AI SHELL";
        else if (R.stat || !R.client) status = "OFFLINE";
        else if (!R.getCell() || R.getCell()!.charge <= 0) status = "DEPOWERED";
        lines.push(["", `${R.name} | S.Integrity: ${R.health}% | Cell: ${R.getCell() ? `${R.getCell()!.charge}/${R.getCell()!.maxcharge}` : "Empty"} | Module: ${R.designation} | Loc: ${R.getTurf()?.area.name ?? "Unknown"} | Status: ${status}`]);
      }
      const shells = [...world.mobs].filter((m) => m instanceof Cyborg && m.shell && !m.deployed && m.stat !== Stat.Dead).length;
      lines.push(["", `AI shell beacons detected: ${shells}`]);
    } else lines.push(["", "Systems nonfunctional"]);
    return [{ name: "Status", lines }];
  }

  /** last_announcement: the last VOX message, offered again next time */
  lastVoxAnnouncement = "";
  /** The core display picked by the player (pick_icon) */
  displayIconOverride: string | null = null;
  /** The core display's icon state, from resolve_ai_icon() */
  coreDisplay = "ai";
  /** set_core_display_icon() */
  /** set_core_display_icon(): the screen asked for, else the client's preferred one, else the plain core */
  setCoreDisplayIcon(input: string | null, C: Player | null = null) {
    C ??= this.client;
    if (!input && !C?.prefs.preferredAiCoreDisplay) this.coreDisplay = "ai";
    else this.coreDisplay = resolveAiIcon(input || C!.prefs.preferredAiCoreDisplay);
    this.updateIcon();
  }
  /** A shunted copy's parent core */
  parent: AI | null = null;
  shunted = false;
  canShunt = true;
  /** linked_core: the empty core left behind when it took a mech */
  linkedCore: Atom | null = null;

  /** Topic(): the mech domination link */
  topic(usr: Mob, hrefList: Record<string, string>) {
    if (usr !== this || this.incapacitated()) return;
    // Mech domination
    if (hrefList.ai_take_control) {
      const M = world.get(Number(hrefList.ai_take_control)) as (Atom & { trackers: Atom[]; transferAi(interaction: number, user: Mob, AI: AI | null, card: null): void }) | undefined;
      if (!M || !M.isType("/obj/mecha") || M.destroyed) return;
      let mechHasControlbeacon = false;
      for (const A of M.trackers) {
        if (!A.isType("/obj/item/mecha_parts/mecha_tracking/ai_control")) continue;
        mechHasControlbeacon = true;
        break;
      }
      if (!this.canDominateMechs && !mechHasControlbeacon) {
        messageAdmins(`Warning: possible href exploit by ${keyName(usr)} - attempted control of a mecha without can_dominate_mechs or a control beacon in the mech.`);
        log(LogCategory.Game, `Warning: possible href exploit by ${keyName(usr)} - attempted control of a mecha without can_dominate_mechs or a control beacon in the mech.`);
        return;
      }
      if (this.controlledMech) {
        this.toChat("<span class='warning'>You are already loaded into an onboard computer!</span>");
        return;
      }
      if (!cameranet.checkCameraVis(M)) {
        this.toChat("<span class='warning'>Exosuit is no longer near active cameras.</span>");
        return;
      }
      if (!this.loc?.isTurf()) {
        this.toChat("<span class='warning'>You aren't in your core!</span>");
        return;
      }
      // Called om the mech itself.
      M.transferAi(AI_MECH_HACK, this, usr as AI, null);
    }
  }
  /** The hologram the AI appears as (ai_hologram_change) */
  holoIcon: { icon: string; state: string; overlays?: import("@vmstation/shared").Overlay[] } = { icon: "icons/mob/ai", state: "default" };

  override updateIconState() {
    const base = this.core.startsWith("llm:") ? this.core.slice(4) : this.core === "ai" ? this.coreDisplay : `ai-${this.core}`;
    const dead = `${base}_dead`;
    this.iconState = this.stat !== Stat.Dead ? base : hasIconState(this.icon, dead) ? dead : "ai_dead";
  }

  /** Moving the eye around instead of the core */
  override relayMove(dir: number) {
    // Uploaded to an exosuit: client/Move() relays to remote_control before AIMove()
    if (this.remoteControl) return super.relayMove(dir);
    this.aiMove(dir);
    this.nextStep = world.time + 0.5;
  }

  /** client/AIMove(): each keypress moves the eye a step per 20 sprint, accelerating while the keys are held */
  aiMove(direct: number) {
    const eye = this.aiEye;
    if (!eye) return;
    const initial = 10;
    const maxSprint = 50;
    // Three seconds without moving resets the sprint
    if (this.cooldown && this.cooldown < world.time) this.sprint = initial;
    for (let i = 0; i < Math.max(this.sprint, initial); i += 20) {
      const t = eye.getTurf();
      if (!t) break;
      const [dx, dy] = dirOffset(direct);
      const step = world.turfAt(t.x + dx, t.y + dy, t.z);
      if (step) eye.setEyeLoc(step);
    }
    this.cooldown = world.time + 5;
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

  /** revive(): the display and the eye come back on */
  override revive(fullHeal = false, adminRevive = false) {
    const revived = super.revive(fullHeal, adminRevive);
    if (revived) {
      this.setCoreDisplayIcon(this.displayIconOverride);
      this.setEyeobjVisible(true);
    }
    return revived;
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
    const pad = this.current as (Atom & { clearHolo?(user: Mob): boolean }) | null;
    if (pad?.isType("/obj/machinery/holopad")) pad.clearHolo?.(this);
    else this.current = null;
    this.cameraFollow = null;
    this.unsetMachine();
    if (this.loc?.isTurf() && (!this.aiEye || this.aiEye.destroyed || !this.aiEye.loc)) {
      this.toChat("ERROR: Eyeobj not found. Creating new eye...");
      this.aiEye = null;
      this.createEye();
    }
    this.aiEye?.setEyeLoc(this.loc);
  }

  /** reset_perspective(): through the eye while in the core. Anything but the multicamera room ends multicamera mode */
  override resetPerspective(A: Atom | null = null) {
    if (this.cameraLightOn) this.lightCameras();
    if (A instanceof Camera) this.current = A;
    if (!this.client) return;
    if (A instanceof Movable) {
      if (A !== multicamRoom()) endMulticam(this);
      this.eye = A;
    } else {
      endMulticam(this);
      this.eye = this.loc?.isTurf() ? this.aiEye : this.loc;
    }
    this.updateSight();
    this.updateRemoteView();
  }

  override forceMove(dest: Atom | null): boolean {
    const moved = super.forceMove(dest);
    if (moved) endMulticam(this);
    return moved;
  }

  /** Logout(): its displays go blank, it stops looking through its eye, and the doomsday device stops */
  onLogout() {
    world.events.emit("aiStatusDisplays", "blank");
    this.setEyeobjVisible(false);
    this.viewCore();
    this.shutOffDoomsdayDevice();
  }

  /** Login(): its displays go neutral, and it looks out from its core */
  onLogin() {
    if (this.stat !== Stat.Dead) world.events.emit("aiStatusDisplays", "emote");
    this.setEyeobjVisible(true);
    endMulticam(this);
    this.viewCore();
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

  /** DblClickOn(): a double click tracks a mob or moves the camera */
  override dblClickOn(A: Atom, _params: ClickParams) {
    if (this.controlDisabled || this.incapacitated()) return;
    if (A instanceof Living) this.aiActualTrack(A);
    else this.moveCameraByClick(A);
  }

  /** ClickOn(): the AI clicks things it can see, with its own shift/ctrl/alt meanings */
  override clickOn(A: Atom, params: ClickParams) {
    const now = world.time;
    if (now <= this.nextClick) return;
    this.nextClick = now + 1;
    if (!this.canInteractWith(A)) return;
    if (this.multicamOn) {
      const T = A.getTurf();
      const P = T && [...this.multicamScreens].find((M) => M.shows(T));
      if (P) P.click();
    }
    if (this.checkClickIntercept(params, A)) return;
    if (this.controlDisabled || this.incapacitated()) return;
    const pixelTurf = A.getTurfPixel();
    if (!pixelTurf) return;
    if (!this.aiCanSee(A)) {
      // Clicking the static clicks the turf under it
      if (A.isTurf()) return;
      const where = `${pixelTurf.x},${pixelTurf.y},${pixelTurf.z}`;
      const message = `${keyName(this)} might be running a modified client! (failed can_see on AI click of ${A.name} (Turf Loc: ${where}))`;
      messageAdmins(message);
      log(LogCategory.Admin, message);
      return;
    }
    if (params.shift && params.ctrl) return this.ctrlShiftClickOn(A);
    if (params.button === "middle") {
      // Piloting a mech: placed here so the modifiers are not overridden
      if (this.controlledMech) void this.controlledMech.clickAction(A, this, params);
      return;
    }
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return this.altClickOn(A);
    if (params.ctrl) return this.ctrlClickOn(A);
    if (now <= this.nextMove) return;
    if (this.aicamera?.inCameraMode) {
      this.aicamera.cameraModeOff(null);
      void this.aicamera.captureImage(pixelTurf, this);
      return;
    }
    if (this.waypointMode) {
      this.waypointMode = false;
      this.setWaypoint(A);
      return;
    }
    A.attackAI(this);
  }

  /** The AI's modified clicks have atom procs of their own */
  override ctrlShiftClickOn(A: Atom) {
    A.aiCtrlShiftClick(this);
  }
  override shiftClickOn(A: Atom) {
    A.aiShiftClick(this);
  }
  override ctrlClickOn(A: Atom) {
    A.aiCtrlClick(this);
  }
  override altClickOn(A: Atom) {
    A.aiAltClick(this);
  }

  /** UnarmedAttack(): only for safety, the AI's ClickOn() goes straight to attack_ai() */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackAI(this);
  }
  /** RangedAttack(): likewise */
  override rangedAttack(A: Atom, _params: ClickParams) {
    A.attackAI(this);
  }

  /** TurfAdjacent(): any tile the cameras see can be listed */
  override turfAdjacent(T: Turf): boolean {
    return cameranet.checkTurfVis(T);
  }

  /** can_interact_with(): anything a camera sees, on the AI's level (or anywhere from the station level); from a card,
   * only within its interaction range */
  canInteractWith(A: Atom) {
    const ai = this.getTurf();
    const target = A.getTurf();
    if (!target || !ai) return false;
    if (!siliconReach.mayWork(this, A)) return false;
    if (ai.z !== target.z && ai.z !== world.stationZ && !siliconReach.oneNetwork(this, A)) return false;
    if (this.loc?.isType("/obj/item/aicard")) return Math.abs(target.x - ai.x) <= this.interactionRange && Math.abs(target.y - ai.y) <= this.interactionRange;
    return cameranet.checkTurfVis(target);
  }

  /** canUseTopic(): with control and able to act, near enough when it must be, and only what it can see */
  override canUseTopic(M: Atom, beClose = false): boolean {
    if (this.controlDisabled || this.incapacitated()) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (beClose && !inRange(M, this, 1)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    return this.aiCanSee(M);
  }

  /** can_see(): from the core, what shows on a camera where it is drawn (or its own APC while depowered); carded or
   *  shunted, within view */
  aiCanSee(A: Atom) {
    if (this.loc?.isTurf()) {
      const T = A.getTurfPixel();
      return (!!T && cameranet.checkTurfVis(T)) || this.apcOverride;
    }
    const a = this.getTurf(), b = A.getTurf();
    if (!a || !b) return false;
    const half = (this.client?.viewRange ?? 7);
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= half;
  }

  /** cancel_camera() */
  cancelCamera() {
    this.viewCore();
  }

  /** switchCamera() */
  switchCamera(C: Atom | null) {
    if (!C || C.destroyed) return false;
    if (!this.tracking) this.cameraFollow = null;
    if (!this.aiEye || this.aiEye.destroyed) {
      this.viewCore();
      return false;
    }
    this.current = C;
    this.aiEye.setEyeLoc(C.getTurf());
    return true;
  }

  // ---- alarms ----

  /** triggerAlarm(): an alarm on our level, announced with a link to its camera */
  override triggerAlarm(cls: string, A: Area, O: unknown, alarmsource: Atom) {
    if (alarmsource.z !== this.z) return false;
    const L = this.aiAlarms[cls];
    if (!L) return false;
    const existing = L.get(A.name);
    if (existing) {
      existing.sources.add(alarmsource);
      return true;
    }
    let C: Camera | null = null;
    let CL: Camera[] | null = null;
    if (Array.isArray(O)) {
      CL = O as Camera[];
      if (CL.length === 1) C = CL[0];
    } else if (O instanceof Camera) C = O;
    L.set(A.name, { area: A, cameras: C ?? O, sources: new Set([alarmsource]) });
    const camLink = (cam: Camera) => `<a href='#' data-action='ui' data-ui='ai' data-act='switchcamera' data-cam='${cam.id}'>${escapeHtml(cam.cTag ?? "camera")}</a>`;
    if (O) {
      if (C && C.canUse()) this.queueAlarm(`--- ${cls} alarm detected in ${escapeHtml(A.name)}! (${camLink(C)})`, cls);
      else if (CL && CL.length) this.queueAlarm(`--- ${cls} alarm detected in ${escapeHtml(A.name)}! (${CL.map(camLink).join(" | ")})`, cls);
      else this.queueAlarm(`--- ${cls} alarm detected in ${escapeHtml(A.name)}! (No Camera)`, cls);
    } else this.queueAlarm(`--- ${cls} alarm detected in ${escapeHtml(A.name)}! (No Camera)`, cls);
    if (this.viewalerts) this.aiAlerts();
    return true;
  }

  override cancelAlarm(cls: string, A: Area, origin: unknown) {
    const L = this.aiAlarms[cls];
    if (!L) return false;
    let cleared = false;
    const alarm = L.get(A.name);
    if (alarm) {
      alarm.sources.delete(origin);
      if (!alarm.sources.size) {
        cleared = true;
        L.delete(A.name);
      }
    }
    if (cleared) {
      this.queueAlarm(`--- ${cls} alarm in ${escapeHtml(A.name)} has been cleared.`, cls, false);
      if (this.viewalerts) this.aiAlerts();
    }
    return !cleared;
  }

  /** ai_alerts(): the Current Station Alerts window */
  aiAlerts() {
    let dat = "";
    for (const [cat, L] of Object.entries(this.aiAlarms)) {
      dat += `<b>${cat}</b><br>\n`;
      if (L.size) {
        for (const alm of L.values()) {
          dat += "<nobr>";
          const C = alm.cameras;
          const link = (cam: Camera) => `<a data-act='switchcamera' data-p='${escapeHtml(JSON.stringify({ cam: cam.id }))}'>${escapeHtml(cam.cTag ?? "camera")}</a>`;
          if (Array.isArray(C)) dat += `-- ${escapeHtml(alm.area.name)} (${(C as Camera[]).filter((c) => c instanceof Camera).map(link).join(" | ") || "No Camera"})`;
          else if (C instanceof Camera) dat += `-- ${escapeHtml(alm.area.name)} (${link(C)})`;
          else dat += `-- ${escapeHtml(alm.area.name)} (No Camera)`;
          if (alm.sources.size > 1) dat += ` - ${alm.sources.size} sources`;
          dat += "</nobr><br>\n";
        }
      } else dat += "-- All Systems Nominal<br>\n";
      dat += "<br>\n";
    }
    this.viewalerts = true;
    this.client?.openWindow({ id: "ai:alerts", kind: "browse", title: "Current Station Alerts", width: 400, height: 500, data: { html: dat } });
  }

  // ---- power (life.dm) ----

  /** lacks_power() */
  lacksPower() {
    const T = this.getTurf();
    const A = T?.area;
    switch (this.requiresPower) {
      case POWER_REQ_NONE:
        return false;
      case POWER_REQ_ALL:
        return !T || !A || ((!A.powerEquip || T.isType("/turf/open/space")) && !this.loc?.isType("/obj/item") && !this.loc?.isType("/obj/mecha"));
      case POWER_REQ_CLOCKCULT: {
        if (T && [...world.turfsInRange(T, SIGIL_ACCESS_RANGE)].some((t) => t.contents.some((c) => c.isType("/obj/effect/clockwork/sigil/transmission")))) return false;
        return !T || !A || (!T.isType("/turf/open/floor/clockwork") && (!A.powerEquip || T.isType("/turf/open/space")) && !this.loc?.isType("/obj/item") && !this.loc?.isType("/obj/mecha"));
      }
    }
    return false;
  }

  override life(seconds: number) {
    if (this.destroyed || this.stat === Stat.Dead) return;
    this.handleStatusEffects(seconds / 2);
    world.events.emit("aiLife", this);
    if (this.loc?.isTurf() && (!this.aiEye || this.aiEye.destroyed || !this.aiEye.loc)) this.viewCore();
    this.machine?.checkEye?.(this);
    // Power damage
    if (this.aiRestorePowerRoutine) {
      if (!this.battery) {
        this.toChat("<span class='warning'>Your backup battery's output drops below usable levels. It takes only a moment longer for your systems to fail, corrupted and unusable.</span>");
        this.adjustOxyLoss(200);
      } else this.battery--;
    } else if (this.battery < 200) this.battery++;
    if (!this.lacksPower()) {
      const home = this.getTurf()?.area;
      if (home?.powered("equip")) home.usePower(1000, "equip");
      if (this.aiRestorePowerRoutine >= POWER_RESTORATION_SEARCH_APC) {
        this.aiRestorePower();
        return;
      }
    } else if (!this.aiRestorePowerRoutine) this.aiLosePower();
  }

  override updateHealth() {
    if (this.hasTrait(Trait.Godmode)) return;
    this.health = this.maxHealth - this.oxyLoss - this.toxLoss - this.getBruteLoss() - this.getFireLoss();
    this.updateStat();
    this.updateHud();
    this.disconnectShell();
  }

  override updateStat() {
    if (this.hasTrait(Trait.Godmode)) return;
    if (this.stat !== Stat.Dead) {
      if (this.health <= HEALTH_THRESHOLD_DEAD) {
        this.death();
        return;
      } else if (this.stat === Stat.Unconscious) {
        this.stat = Stat.Conscious;
        this.adjustBlindness(-1);
      }
    }
  }

  override incapacitated(_ignoreRestraints = false) {
    if (this.aiRestorePowerRoutine) return true;
    return super.incapacitated(_ignoreRestraints);
  }

  /** update_sight(): no scanners while running on the backup battery */
  override updateSight() {
    this.sight = this.aiRestorePowerRoutine ? 0 : 16 | 8 | 4;
  }

  /** start_RestorePowerRoutine(): find the APC and hack its power port to bring the power back */
  async startRestorePowerRoutine() {
    this.toChat("Backup battery online. Scanners, camera, and radio interface offline. Beginning fault-detection.");
    await sleep(50);
    let T = this.getTurf();
    let AIarea = T?.area;
    if (AIarea?.powerEquip && T && !T.isType("/turf/open/space")) return void this.aiRestorePower();
    this.toChat("Fault confirmed: missing external power. Shutting down main control system to save power.");
    await sleep(20);
    this.toChat("Emergency control system online. Verifying connection to power network.");
    await sleep(50);
    T = this.getTurf();
    if (!T || T.isType("/turf/open/space")) {
      this.toChat("Unable to verify! No power connection detected!");
      this.aiRestorePowerRoutine = POWER_RESTORATION_SEARCH_APC;
      return;
    }
    this.toChat("Connection verified. Searching for APC in power network.");
    await sleep(50);
    for (let PRP = 1; PRP <= 4; PRP++) {
      if (this.destroyed || !this.aiRestorePowerRoutine) return;
      T = this.getTurf();
      AIarea = T?.area;
      let theAPC: (Machinery & { uiKind?: string }) | null = null;
      for (const t of AIarea?.turfs ?? []) for (const c of t.contents) if (!theAPC && c.isType("/obj/machinery/power/apc") && !((c as Machinery).stat & 1)) theAPC = c as Machinery;
      if (!theAPC) {
        this.toChat(PRP === 1 ? "Unable to locate APC!" : "Lost connection with the APC!");
        this.aiRestorePowerRoutine = POWER_RESTORATION_SEARCH_APC;
        return;
      }
      if (AIarea?.powerEquip && T && !T.isType("/turf/open/space")) return void this.aiRestorePower();
      switch (PRP) {
        case 1:
          this.toChat("APC located. Optimizing route to APC to avoid needless power waste.");
          break;
        case 2:
          this.toChat("Best route identified. Hacking offline APC power port.");
          break;
        case 3:
          this.toChat("Power port upload access confirmed. Loading control program into APC power port software.");
          break;
        case 4:
          this.toChat("Transfer complete. Forcing APC to execute program.");
          await sleep(50);
          this.toChat("Receiving control information from APC.");
          await sleep(2);
          this.apcOverride = true;
          openUI(this, theAPC as Machinery & UIHost);
          this.apcOverride = false;
          this.aiRestorePowerRoutine = POWER_RESTORATION_APC_FOUND;
          break;
      }
      await sleep(50);
    }
  }

  /** transfer_ai(AI_TRANS_TO_CARD): the AI is downloaded onto an intelliCard, leaving an empty core behind */
  transferAi(interaction: number, user: Mob, _AI: AI | null, card: Item & { AI: AI | null }) {
    // The only possible interaction: an AI mob to a card
    if (interaction !== 1) return;
    if (!this.canBeCarded) {
      user.toChat("<span class='boldwarning'>Transfer failed.</span>");
      return;
    }
    // If the AI is controlling a cyborg, the player goes back to the core first
    this.disconnectShell();
    if (!this.userkey) {
      user.toChat("<span class='warning'>No intelligence patterns detected.</span>");
      return;
    }
    this.shutOffDoomsdayDevice();
    const core = world.spawn<Atom & { circuit: { battery: number } | null }>("/obj/structure/AIcore/deactivated", this.loc);
    if (core.circuit) core.circuit.battery = this.battery;
    // So the AI has power on the card
    this.aiRestorePower();
    // No remote control or built-in radio while stuck in a card
    this.controlDisabled = true;
    this.radioEnabled = false;
    this.forceMove(card);
    card.AI = this;
    this.toChat("You have been downloaded to a mobile storage device. Remote device connection severed.");
    user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${escapeHtml(this.name)} (${rand(1000, 9999)}.exe) removed from host terminal and stored within local memory.`);
  }

  /** ai_restore_power() */
  aiRestorePower() {
    if (!this.aiRestorePowerRoutine) return;
    if (this.aiRestorePowerRoutine === POWER_RESTORATION_APC_FOUND) this.toChat("Alert cancelled. Power has been restored.");
    else this.toChat("Alert cancelled. Power has been restored without our assistance.");
    this.aiRestorePowerRoutine = POWER_RESTORATION_OFF;
    this.setBlindness(0);
    this.updateSight();
  }

  /** ai_lose_power() */
  aiLosePower() {
    this.disconnectShell();
    this.aiRestorePowerRoutine = POWER_RESTORATION_START;
    this.blindEyes(1);
    this.updateSight();
    this.toChat("You've lost power!");
    this.addTimer(() => void this.startRestorePowerRoutine(), 20);
  }

  // ---- tracking (tracking.dm) ----

  /** get_camera_list(): cameras on our networks, sorted by tag */
  getCameraList(): Map<string, Camera> {
    const L = [...cameranet.cameras].filter((c): c is Camera => c instanceof Camera).sort((a, b) => String(a.cTag ?? "").localeCompare(String(b.cTag ?? "")));
    const T = new Map<string, Camera>();
    for (const C of L) if (C.network.some((n) => this.network.includes(n)) && siliconReach.mayLook(this, C.getTurf()!)) T.set(`${C.cTag}${C.canUse() ? "" : " (Deactivated)"}`, C);
    return T;
  }

  /** show_camera_list() */
  async showCameraList() {
    const cams = this.getCameraList();
    const choice = await prompts.choose(this, "Choose which camera you want to view", [...cams.keys()]);
    if (choice) this.switchCamera(cams.get(choice) ?? null);
  }

  /** trackable_mobs(): every living mob a camera can see, by (deduplicated) name */
  trackableMobs(): Map<string, Living> {
    const humans = new Map<string, Living>(), others = new Map<string, Living>();
    const counts = new Map<string, number>();
    if (this.stat === Stat.Dead) return new Map();
    for (const L of world.mobs) {
      if (!(L instanceof Living) || !canTrack(L, this)) continue;
      let name = L.name;
      while (humans.has(name) || others.has(name)) {
        counts.set(L.name, (counts.get(L.name) ?? 1) + 1);
        name = `${L.name} (${counts.get(L.name)})`;
      }
      if (L.isType("/mob/living/carbon/human")) humans.set(name, L);
      else others.set(name, L);
    }
    const sorted = (m: Map<string, Living>) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    return new Map([...sorted(humans), ...sorted(others)]);
  }

  /** The Track With Camera button and verb: choose who to follow */
  async aiCameraTrack() {
    const list = this.trackableMobs();
    const choice = await prompts.choose(this, "Choose who you want to track", [...list.keys()]);
    this.aiCameraTrackNamed(choice);
  }

  /** ai_camera_track(): follow someone by the name they have in trackable_mobs() */
  aiCameraTrackNamed(name: string | null) {
    const target = name ? this.trackableMobs().get(name) : null;
    if (target) this.aiActualTrack(target);
  }

  /** ai_roster(): the crew manifest */
  aiRoster() {
    this.client?.openWindow({ id: "airoster", kind: "browse", title: "Crew Manifest", width: 387, height: 420, data: { html: dataCore.getManifest() } });
  }

  /** ai_actual_track(): follow a mob on camera until it leaves camera view for ten seconds */
  aiActualTrack(target: Living) {
    this.cameraFollow = target;
    this.tracking = true;
    if (!canTrack(target, this)) {
      this.toChat("<span class='warning'>Target is not near any active cameras.</span>");
      this.cameraFollow = null;
      return;
    }
    this.toChat(`<span class='notice'>Now tracking ${escapeHtml(target.name)} on camera.</span>`);
    let cameraticks = 0;
    const step = () => {
      if (this.cameraFollow !== target || this.destroyed) return;
      if (!canTrack(target, this)) {
        this.tracking = true;
        if (!cameraticks) this.toChat("<span class='warning'>Target is not near any active cameras. Attempting to reacquire...</span>");
        cameraticks++;
        if (cameraticks > 9) {
          this.cameraFollow = null;
          this.toChat("<span class='warning'>Unable to reacquire, cancelling track...</span>");
          this.tracking = false;
          return;
        }
        globalProc.addTimer(step, 10);
        return;
      }
      cameraticks = 0;
      this.tracking = false;
      if (this.aiEye && !this.aiEye.destroyed) this.aiEye.setEyeLoc(target.getTurf());
      else {
        this.viewCore();
        this.cameraFollow = null;
        return;
      }
      globalProc.addTimer(step, 10);
    };
    step();
  }

  // ---- AI commands ----

  /** toggle_camera_light() */
  toggleCameraLight() {
    this.cameraLightOn = !this.cameraLightOn;
    if (!this.cameraLightOn) {
      this.toChat("Camera lights deactivated.");
      for (const C of this.litCameras) C.lightRange = 0;
      this.litCameras.clear();
      return;
    }
    this.lightCameras();
    this.toChat("Camera lights activated.");
  }

  /** light_cameras(): the cameras within seven tiles of the eye light up */
  lightCameras() {
    const eye = this.aiEye;
    if (!eye) return;
    const visible = new Set<Camera>();
    for (const CC of eye.visibleCameraChunks) {
      for (const C of CC.cameras) {
        if (!(C instanceof Camera) || !C.canUse() || !C.internalLight) continue;
        const a = C.getTurf(), b = eye.getTurf();
        if (!a || !b || Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > 7) continue;
        visible.add(C);
      }
    }
    for (const C of [...this.litCameras]) {
      if (visible.has(C)) continue;
      // Removed from the list before switching off, so that it doesn't count the AI looking away
      this.litCameras.delete(C);
      C.togglelight(false);
    }
    for (const C of visible) {
      if (this.litCameras.has(C)) continue;
      C.togglelight(true);
      this.litCameras.add(C);
    }
  }

  /** toggle_anchor(): the floor bolts; incapacitated, it costs backup power */
  toggleAnchor() {
    if (!this.loc?.isTurf() || this.stat === Stat.Dead) return;
    if (this.incapacitated()) {
      if (this.battery < 50) return void this.toChat("<span class='warning'>Insufficient backup power!</span>");
      this.battery -= 50;
      this.toChat("<span class='notice'>You route power from your backup battery to move the bolts.</span>");
    }
    const anchored = this.moveResist !== MOVE_FORCE_VERY_STRONG;
    this.moveResist = anchored ? MOVE_FORCE_VERY_STRONG : MOVE_FORCE_NORMAL;
    this.toChat(`<b>You are now ${anchored ? "" : "un"}anchored.</b>`);
  }

  /** ai_network_change(): jump to a camera on another network */
  async aiNetworkChange() {
    this.cameraFollow = null;
    if (this.incapacitated()) return;
    const cameralist = new Set<string>();
    for (const C of cameranet.cameras) {
      if (!(C instanceof Camera)) continue;
      const lvl = world.level(C.z)?.trait;
      if (!(lvl === "station" || lvl === "mining" || C.network.includes("ss13"))) continue;
      if (!C.canUse()) continue;
      const temp = C.network.filter((n) => !["rd", "toxins", "prison"].includes(n));
      if (temp.length) for (const n of C.network) cameralist.add(n);
    }
    const choice = await prompts.choose(this, "Which network would you like to view?", [...cameralist]);
    if (!this.aiEye) return void this.viewCore();
    if (choice) {
      this.network = [choice];
      for (const C of cameranet.cameras) {
        if (!(C instanceof Camera) || !C.canUse()) continue;
        if (C.network.includes(choice)) {
          this.aiEye.setEyeLoc(C.getTurf());
          break;
        }
      }
    }
    this.toChat(`<span class='notice'>Switched to the "${(choice ?? this.network[0] ?? "").toUpperCase()}" camera network.</span>`);
  }

  /** set_waypoint(): the target must be near the core or on camera */
  setWaypoint(A: Atom) {
    const T = A.getTurf();
    const here = this.getTurf();
    if (!T) return;
    if (here && T.z === here.z && Math.max(Math.abs(T.x - here.x), Math.abs(T.y - here.y)) <= 7) this.callBot(T);
    else if (cameranet.checkTurfVis(T)) this.callBot(T);
    else this.toChat("<span class='danger'>Selected location is not visible.</span>");
  }

  /** call_bot() */
  callBot(waypoint: Turf) {
    const B = this.bot as (Mob & { callingAi?: Mob | null; callBot?(ai: Mob, t: Turf): void }) | null;
    if (!B) return;
    if (B.callingAi && B.callingAi !== this) return void this.toChat("<span class='danger'>Interface error. Unit is already in use.</span>");
    this.toChat("<span class='notice'>Sending command to bot...</span>");
    this.callBotCooldown = world.time + CALL_BOT_COOLDOWN;
    B.callBot?.(this, waypoint);
    this.callBotCooldown = 0;
  }

  /** relay_speech(): what the eye hears near a camera, when relaying is on */
  relaySpeech(speaker: Atom, message: string) {
    const job = speaker.isType("/mob/living/carbon") ? (speaker as Mob & { job?: string }).job ?? "" : "Unknown";
    this.toChat(`<i><span class='game say'>Relayed Speech: <span class='name'><a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${escapeHtml(speaker.name)}'>${escapeHtml(speaker.name)} (${escapeHtml(job)})</a> </span><span class='message'>${escapeHtml(message)}</span></span></i>`);
  }

  override canBuckle = false;
  override restrained() {
    return false;
  }

  /** ShutOffDoomsdayDevice() */
  shutOffDoomsdayDevice() {
    world.events.emit("aiShutOffDoomsday", this);
    this.nuking = false;
    this.doomsdayDevice = null;
  }

  /** The brass frame and the eyes of a servant of Ratvar's core (antag/clockcult.ts) */
  clockFrame: Overlay[] = [];
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...this.clockFrame];
  }

  /** datum/hud/ai */
  override hudData(): HudPacket {
    return {
      kind: "silicon",
      screenObjs: AI_HUD_BUTTONS.map((b) => ({ id: b.id, name: b.name, loc: b.loc, icon: b.icon ?? "icons/mob/screen_ai", state: b.state, clickable: true })),
      actions: [...this.extraActions, ...this.actions.map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.state }))],
      alerts: this.thrownAlerts(),
    };
  }
  /** Buttons other systems bolt on (malf modules). Clicks on them come out as the "aiAction" event */
  extraActions: { id: string; name: string; icon: string; state: string }[] = [];
  override useAction(id: string) {
    const button = AI_HUD_BUTTONS.find((b) => b.id === id);
    if (button) {
      // The language menu opens whatever state it is in
      if (id === "language" || !this.incapacitated()) button.click(this);
      return;
    }
    if (this.extraActions.some((a) => a.id === id)) world.events.emit("aiAction", this, id);
    else if (this.actions.some((a) => a.id === id)) super.useAction(id);
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    // sharedbody soullink: the player comes home and the shell dies with the core
    const shell = this.deployedShell;
    if (shell) {
      world.events.emit("aiShellUndeploy", shell);
      shell.death(gibbed);
    }
    super.death(gibbed);
    const old = this.iconState;
    this.updateIcon();
    this.flick(`${old}_death_transition`);
    this.cameraFollow = null;
    // Unbolt the floor bolts
    this.anchored = false;
    this.moveResist = MOVE_FORCE_NORMAL;
    if (this.aiEye) {
      this.aiEye.setEyeLoc(this.getTurf());
      this.setEyeobjVisible(false);
    }
    world.events.emit("aiDied", this);
    this.shutOffDoomsdayDevice();
    if (this.explosive) globalProc.addTimer(() => explosion(this.getTurf(), 3, 6, 12, 15), 10);
    if (this.userkey) world.events.emit("aiStatusDisplays", "bsod");
    const card = this.loc;
    if (card?.isType("/obj/item/aicard/aitater")) card.iconState = "aitater-404";
    else if (card?.isType("/obj/item/aicard/aispook")) card.iconState = "aispook-404";
    else if (card?.isType("/obj/item/aicard")) card.iconState = "aicard-404";
  }

  override destroy() {
    this.aiEye?.qdel();
    super.destroy();
    world.events.emit("aiDestroyed", this);
  }
}

// ---- cyborgs ----

/** The cyborg's vision modes (sight_mode) */
export enum BorgSight {
  Meson = 1 << 0,
  Therm = 1 << 1,
  Xray = 1 << 2,
  Material = 1 << 3,
}
/** ACCESS_ROBOTICS */
const ACCESS_ROBOTICS = 29;
/** MOUSE_OPACITY_OPAQUE */
const MOUSE_OPACITY_OPAQUE = 2;
/** GLOB.blacklisted_borg_hats: hats that don't really work on borgos */
const BLACKLISTED_BORG_HATS = ["/obj/item/clothing/head/helmet/space/santahat", "/obj/item/clothing/head/welding", "/obj/item/clothing/head/mob_holder", "/obj/item/clothing/head/helmet/space/eva"];
export const isBlacklistedBorgHat = (hat: Item) => BLACKLISTED_BORG_HATS.some((p) => hat.isType(p));
/** temporarilyRemoveItemFromInventory(): off the mob without landing anywhere; stuck items stay unless forced */
function temporarilyRemove(user: Mob, I: Item, force = false): boolean {
  if (!force && I.itemFlags & NODROP) return false;
  user.unequip(I, true);
  return true;
}
/** The robot's alarm categories, each listing alarms by area name */
const ROBOT_ALARM_CLASSES = ["Motion", "Fire", "Atmosphere", "Power", "Camera", "Burglar"] as const;
/** The hud buttons of datum/hud/robot */
export enum RobotHudButton {
  Module = "module",
  Inv1 = "inv1",
  Inv2 = "inv2",
  Inv3 = "inv3",
  Radio = "radio",
  Store = "store",
  Lamp = "lamp",
  Thrusters = "thrusters",
  Camera = "camera",
  Album = "album",
  Sensors = "sensors",
}

/** One alarm a cyborg knows of: the area, its camera (or cameras) and the sources raising it */
interface RobotAlarm {
  area: Area;
  cameras: unknown;
  sources: Atom[];
}

export { BorgNotify };

export class Cyborg extends Silicon {
  override type = "/mob/living/silicon/robot";
  designation = "Default";
  customName = "";
  braintype = "Cyborg";
  /** robot_suit: the endoskeleton it was built from, dropped when it is taken apart */
  robotSuit: Item | null = null;
  mmi: Item | null = null;
  shell = false;
  deployed = false;
  mainframe: AI | null = null;
  /** shown_robot_modules: the module menu is on the screen */
  shownRobotModules = false;
  /** module: the robot module; made in Initialize() */
  module!: RobotModule;
  /** module_active: the selected slot's tool */
  moduleActive: Item | null = null;
  /** held_items: the three module slots */
  override held: (Item | null)[] = [null, null, null];
  connectedAi: AI | null = null;
  /** cell: the typetree gives the path of the cell Initialize() makes */
  cell: Cell | null = null;
  opened = false;
  emagged = false;
  emagCooldown = 0;
  wiresexposed = false;
  ident = 0;
  locked = true;
  reqAccess: number[] = [ACCESS_ROBOTICS];
  /** alarms: by category, the alarms by area name */
  alarms: Record<string, Map<string, RobotAlarm>> = {};
  /** magpulse: magboot-like grip; ionpulse: jetpack-like thrusters, ionpulse_on when switched on */
  magpulse = false;
  ionpulse = false;
  ionpulseOn = false;
  /** The ionpulse effect */
  ionTrail: IonTrail | null = null;
  /** low_power_mode: no charge left */
  lowPowerMode = false;
  /** lawupdate: synced with its AI's laws */
  lawupdate = true;
  /** scrambledcodes: hidden from the robotics console */
  scrambledcodes = false;
  /** lockcharge: locked down */
  lockcharge = false;
  toner = 0;
  tonermax = 40;
  /** The headlamp: its brightness (0 off, up to lamp_max), and when a forced switch-off ends */
  lampMax = 10;
  lampIntensity = 0;
  lampCooldown = 0;
  /** sight_mode: what the vision modules in its slots add */
  sightMode = 0;
  upgrades: Item[] = [];
  hasExpanded = false;
  hat: Item | null = null;
  hatOffset = -3;
  /** set_module: the module the /modules subtypes start with */
  setModule: string | null = null;
  /** undeployment_action: the shell's "Disconnect from shell" button */
  undeploymentAction: MobAction = { id: "undeployment", name: "Disconnect from shell", desc: "Stop controlling your shell and resume normal core operations.", icon: "icons/mob/actions/actions_AI", state: "ai_core", use: (m) => (m as Cyborg).undeploy() };
  /** wires: /datum/wires/robot, made by silicon/robot_wires.ts */
  wires: Wires | null = null;
  override get empProtection() {
    return EmpProtect.Wires;
  }
  static makeWires: (R: Cyborg) => Wires | null = () => null;
  /** GLOB.available_ai_shells */
  static availableAiShells = new Set<Cyborg>();
  /** text2ratvar(), set by the clockwork cult */
  static textToRatvar: (text: string) => string = (text) => text;
  /** job */
  job: string | null = null;

  override initialize() {
    this.alarms = Object.fromEntries(ROBOT_ALARM_CLASSES.map((c) => [c, new Map<string, RobotAlarm>()]));
    this.wires = Cyborg.makeWires(this);
    this.ident = rand(1, 999);
    const path = this.cell as Cell | string | null;
    if (typeof path === "string") {
      const C = create<Cell>(path);
      world.register(C);
      C.forceMove(this);
      C.initialize();
      this.cell = C;
    }
    if (this.lawupdate) {
      this.makeLaws();
      if (!this.tryConnectToAi()) this.lawupdate = false;
    }
    if (!this.scrambledcodes && !this.builtInCamera) {
      const C = world.spawn<Camera>("/obj/machinery/camera", this);
      C.cTag = this.realName;
      C.network = ["ss13"];
      C.internalLight = false;
      if (this.wires?.isCut(WIRE_CAMERA)) C.status = false;
      this.builtInCamera = C;
    }
    this.module = world.spawn<RobotModule>(BASE_MODULE, this);
    this.module.rebuildModules();
    this.updateIcon();
    super.initialize();
    // If this body is meant to be a borg controlled by the AI player
    if (this.shell) this.makeShell();
    else if (!this.mmi || !(this.mmi as MMI).brainmob) {
      // MMI stuff. Held togheter by magic. ~Miauw
      const m = world.spawn<MMI>("/obj/item/mmi", this);
      const brain = world.spawn<Item>("/obj/item/organ/brain", m);
      m.brain = brain as MMI["brain"];
      brain.name = `${this.realName}'s brain`;
      m.name = `${String(initial(m.type, "name") ?? "Man-Machine Interface")}: ${this.realName}`;
      const B = world.spawn<NonNullable<MMI["brainmob"]>>("/mob/living/brain", m);
      B.name = this.realName;
      B.realName = this.realName;
      B.container = m;
      m.brainmob = B;
      m.updateIcon();
      this.mmi = m;
    }
    this.updateName();
    this.playSound("sound/voice/liveagain.ogg", 75, true);
    this.aicamera = world.spawn<SiliconCamera>("/obj/item/camera/siliconcam/robot_camera", this);
    this.toner = this.tonermax;
    // /mob/living/silicon/robot/modules
    if (this.setModule) void this.module.transformTo(this.setModule);
  }

  /** get_cell() */
  override getCell(): Cell | null {
    return this.cell;
  }

  /** Destroy(): the MMI (and whoever's in it) comes out, the AI forgets it, and the radio's key drops */
  override destroy() {
    const T = this.getTurf();
    const m = this.mmi as MMI | null;
    // Safety for when a cyborg gets dust()ed. Or there is no MMI inside.
    if (m && this.mind) {
      if (T) m.forceMove(T);
      const B = m.brainmob;
      if (B) {
        if (B.stat === Stat.Dead) B.stat = Stat.Conscious;
        this.mind.transferTo(B);
        m.updateIcon();
      } else {
        this.toChat("<span class='boldannounce'>Oops! Something went very wrong, your MMI was unable to receive your mind. You have been ghosted. Please make a bug report so we can fix this bug.</span>");
        this.ghostize();
      }
      this.mmi = null;
    }
    this.connectedAi = null;
    if (this.shell) Cyborg.availableAiShells.delete(this);
    else if (T && this.radio) {
      const R = this.radio as Radio & { keyslot?: Item | null };
      if (R.keyslot) {
        R.keyslot.forceMove(T);
        R.keyslot = null;
      }
    }
    this.wires = null;
    this.module?.qdel();
    this.cell = null;
    super.destroy();
  }

  /** pick_module(): the module menu for a cyborg without one, unless the module wire is cut */
  async pickModule() {
    if (this.module.type !== BASE_MODULE) return;
    if (this.wires?.isCut(WIRE_RESET_MODULE)) {
      this.toChat("<span class='userdanger'>ERROR: Module installer reply timeout. Please check internal connections.</span>");
      return;
    }
    const modulelist = moduleList(settings.game.disablePeaceborg, settings.game.disableSecborg);
    const inputModule = await prompts.choose(this, "Please, select a module!", Object.keys(modulelist));
    if (!inputModule || this.module.type !== BASE_MODULE) return;
    await this.module.transformTo(modulelist[inputModule]);
  }

  /** updatename(): the custom name, the player's preferred cyborg name, or the standard name */
  updateName(C: Player | null = this.client) {
    if (this.shell) return;
    let changedName = "";
    if (this.customName) changedName = this.customName;
    if (changedName === "" && C && (C.prefs.customNames?.[CustomNameId.Cyborg] ?? DEFAULT_CYBORG_NAME) !== DEFAULT_CYBORG_NAME) {
      // built in camera handled in proc
      if (applyPrefName(this, CustomNameId.Cyborg, C)) return;
    }
    if (!changedName) changedName = this.getStandardName();
    this.realName = changedName;
    this.name = this.realName;
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
  }

  /** get_standard_name(): "[designation ]braintype-ident", such as "Medical Cyborg-123" */
  getStandardName() {
    return `${this.designation ? `${this.designation} ` : ""}${(this.mmi as MMI | null)?.braintype ?? "Cyborg"}-${this.ident}`;
  }

  /** robot_alerts(): the Current Station Alerts window */
  robotAlerts() {
    let dat = "";
    for (const [cat, L] of Object.entries(this.alarms)) {
      dat += `<B>${cat}</B><BR>\n`;
      if (L.size) for (const alm of L.values()) dat += `<NOBR>-- ${escapeHtml(alm.area.name)}</NOBR><BR>\n`;
      else dat += "-- All Systems Nominal<BR>\n";
      dat += "<BR>\n";
    }
    this.client?.openWindow({ id: "robotalerts", kind: "html", title: "Current Station Alerts", width: 400, height: 410, data: { html: dat } });
  }

  /** ionpulse(): a little charge per push while the thrusters are on; an empty cell switches them off */
  ionpulseThrust(): boolean {
    if (!this.ionpulseOn) return false;
    const cell = this.getCell();
    if (!cell || cell.charge <= 10) {
      this.toggleIonpulse();
      return false;
    }
    cell.charge -= 10;
    return true;
  }

  /** toggle_ionpulse(): the trail starts or stops, and the thrusters button shows it */
  toggleIonpulse() {
    if (!this.ionpulse) {
      this.toChat("<span class='notice'>No thrusters are installed!</span>");
      return;
    }
    if (!this.ionTrail) {
      this.ionTrail = new IonTrail();
      this.ionTrail.setUp(this);
    }
    this.ionpulseOn = !this.ionpulseOn;
    this.toChat(`<span class='notice'>You ${this.ionpulseOn ? "" : "de"}activate your ion thrusters.</span>`);
    if (this.ionpulseOn) this.ionTrail.start();
    else this.ionTrail.stop();
    this.updateHud();
  }

  /** Stat(): the charge, the synthesizers and the master AI */
  override statTabs() {
    const t = super.statTabs();
    const lines: [string, string][] = [];
    const cell = this.getCell();
    if (cell) lines.push(["Charge Left:", `${cell.charge}/${cell.maxcharge}`]);
    else lines.push(["", "No Cell Inserted!"]);
    if (this.module) for (const st of this.module.storages) lines.push([`${st.name}:`, `${st.energy}/${st.maxEnergy}`]);
    if (this.connectedAi) lines.push(["Master AI:", this.connectedAi.name]);
    t[0].lines.unshift(...lines);
    return t;
  }

  /** restrained(): never */
  override restrained() {
    return false;
  }

  /** triggerAlarm(): an alarm on its level, queued for the chat */
  override triggerAlarm(cls: string, A: Area, O: unknown, alarmsource: Atom) {
    if (alarmsource.z !== this.z) return false;
    if (this.stat === Stat.Dead) return true;
    const L = this.alarms[cls];
    if (!L) return true;
    const existing = L.get(A.name);
    if (existing) {
      if (!existing.sources.includes(alarmsource)) existing.sources.push(alarmsource);
      return true;
    }
    let C: Camera | null = null;
    if (Array.isArray(O)) {
      if (O.length === 1) C = O[0] as Camera;
    } else if (O instanceof Camera) C = O;
    L.set(A.name, { area: A, cameras: C ?? O, sources: [alarmsource] });
    this.queueAlarm(`--- ${cls} alarm detected in ${escapeHtml(A.name)}!`, cls);
    return true;
  }

  /** cancelAlarm(): cleared once no source still raises it */
  override cancelAlarm(cls: string, A: Area, origin: unknown) {
    const L = this.alarms[cls];
    if (!L) return true;
    let cleared = false;
    const alarm = L.get(A.name);
    if (alarm) {
      const i = alarm.sources.indexOf(origin as Atom);
      if (i >= 0) alarm.sources.splice(i, 1);
      if (!alarm.sources.length) {
        cleared = true;
        L.delete(A.name);
      }
    }
    if (cleared) this.queueAlarm(`--- ${cls} alarm in ${escapeHtml(A.name)} has been cleared.`, cls, false);
    return !cleared;
  }

  /** can_interact_with(): anything within its interaction range, while it has power */
  canInteractWith(A: Atom) {
    if (this.lowPowerMode) return false;
    const T0 = this.getTurf();
    const T1 = A.getTurf();
    if (!T0 || !T1) return false;
    return Math.abs(T1.x - T0.x) <= this.interactionRange && Math.abs(T1.y - T0.y) <= this.interactionRange;
  }

  /** attackby(): hats on help intent, then repairs, maintenance, upgrades and the cover lock */
  override attackBy(W: Item, user: Mob) {
    world.events.emit("cyborgAttackedBy", this, W, user);
    const e = escapeHtml;
    // robot_defense.dm: a hat goes on the head
    if (W.slotFlags & SLOT_HEAD && this.hatOffset !== Infinity && user.intent === Intent.Help && !isBlacklistedBorgHat(W)) {
      user.toChat(`<span class='notice'>You begin to place ${e(W.name)} on ${e(this.name)}'s head...</span>`);
      this.toChat(`<span class='notice'>${e(user.name)} is placing ${e(W.name)} on your head...</span>`);
      void user.doAfter(30, this).then((ok) => {
        if (ok && temporarilyRemove(user, W, true)) this.placeOnHead(W);
      });
      return true;
    }
    // only sparks if real damage is dealt
    if (W.force && W.damtype !== "stamina" && this.stat !== Stat.Dead) doSparks(5, false, this);
    if (W.isTool("welder") && (user.intent !== Intent.Harm || user === this)) {
      user.changeNextMove(8);
      if (!this.getBruteLoss()) {
        user.toChat(`<span class='warning'>${e(this.name)} is already in good condition!</span>`);
        return true;
      }
      // The welder has 1u of fuel consumed by its afterattack, so we don't need to worry about taking any away
      if (!W.toolStartCheck(user, 0)) return true;
      void (async () => {
        if (this === user) {
          user.toChat("<span class='notice'>You start fixing yourself...</span>");
          if (!(await W.useTool(this, user, 50))) return;
        }
        this.adjustBruteLoss(-30);
        this.updateHealth();
        addFingerprint(this, user);
        this.visibleMessage(`<span class='notice'>${e(user.name)} has fixed some of the dents on ${e(this.name)}.</span>`);
      })();
      return true;
    }
    if (W.isType("/obj/item/stack/cable_coil") && this.wiresexposed) {
      user.changeNextMove(8);
      const coil = W as Stack;
      if (this.getFireLoss() > 0 || this.toxLoss > 0) {
        void (async () => {
          if (this === user) {
            user.toChat("<span class='notice'>You start fixing yourself...</span>");
            if (!(await user.doAfter(50, this))) return;
          }
          if (coil.use(1)) {
            this.adjustFireLoss(-30);
            this.adjustToxLoss(-30);
            this.updateHealth();
            user.visibleMessage(`${e(user.name)} has fixed some of the burnt wires on ${e(this.name)}.`, `<span class='notice'>You fix some of the burnt wires on ${e(this.name)}.</span>`);
          } else user.toChat(`<span class='warning'>You need more cable to repair ${e(this.name)}!</span>`);
        })();
      } else user.toChat("The wires seem fine, there's no need to fix them.");
      return true;
    }
    // crowbar means open or close the cover
    if (W.isTool("crowbar")) {
      if (this.opened) {
        user.toChat("<span class='notice'>You close the cover.</span>");
        this.opened = false;
        this.updateIcon();
      } else if (this.locked) user.toChat("<span class='warning'>The cover is locked and cannot be opened!</span>");
      else {
        user.toChat("<span class='notice'>You open the cover.</span>");
        this.opened = true;
        this.updateIcon();
      }
      return true;
    }
    // trying to put a cell inside
    if (W instanceof Cell && this.opened) {
      if (this.wiresexposed) user.toChat("<span class='warning'>Close the cover first!</span>");
      else if (this.cell) user.toChat("<span class='warning'>There is a power cell already installed!</span>");
      else {
        if (!user.transferItemTo(W, this)) return true;
        this.cell = W;
        user.toChat("<span class='notice'>You insert the power cell.</span>");
      }
      this.updateIcon();
      return true;
    }
    if (isWireTool(W)) {
      if (this.wiresexposed) this.wires?.interact(user);
      else user.toChat("<span class='warning'>You can't reach the wiring!</span>");
      return true;
    }
    // haxing
    if (W.isTool("screwdriver") && this.opened && !this.cell) {
      this.wiresexposed = !this.wiresexposed;
      user.toChat(`The wires have been ${this.wiresexposed ? "exposed" : "unexposed"}`);
      this.updateIcon();
      return true;
    }
    // radio
    if (W.isTool("screwdriver") && this.opened && this.cell) {
      // Prevent AI radio key theft
      if (this.shell) user.toChat("<span class='warning'>You cannot seem to open the radio compartment!</span>");
      else if (this.radio) this.radio.attackBy(W, user);
      else user.toChat("<span class='warning'>Unable to locate a radio!</span>");
      this.updateIcon();
      return true;
    }
    // Deconstruction. The flashes break from the fall, to prevent this from being a ghetto reset module.
    if (W.isTool("wrench") && this.opened && !this.cell) {
      if (!this.lockcharge) {
        user.toChat(`<span class='warning'>${e(this.name)}'s bolts spark! Maybe you should lock them down first!</span>`);
        doSparks(5, false, this);
        return true;
      }
      user.toChat(`<span class='notice'>You start to unfasten ${e(this.name)}'s securing bolts...</span>`);
      void W.useTool(this, user, 50, 50).then((ok) => {
        if (!ok || this.cell) return;
        user.visibleMessage(`${e(user.name)} deconstructs ${e(this.name)}!`, `<span class='notice'>You unfasten the securing bolts, and ${e(this.name)} falls to pieces!</span>`);
        this.deconstruct();
      });
      return true;
    }
    if (W.isType("/obj/item/aiModule")) {
      if (!this.opened) return user.toChat("<span class='warning'>You need access to the robot's insides to do that!</span>"), true;
      if (this.wiresexposed) return user.toChat("<span class='warning'>You need to close the wire panel to do that!</span>"), true;
      if (!this.cell) return user.toChat("<span class='warning'>You need to install a power cell to do that!</span>"), true;
      // AI shells always have the laws of the AI
      if (this.shell) return user.toChat(`<span class='warning'>${e(this.name)} is controlled remotely! You cannot upload new laws this way!</span>`), true;
      // Can't be sure which, metagamers
      if (this.emagged || (this.connectedAi && this.lawupdate)) {
        this.emote("buzz", false, e(user.name));
        return true;
      }
      // A player mind is required for law procs to run antag checks
      if (!this.mind) return user.toChat(`<span class='warning'>${e(this.name)} is entirely unresponsive!</span>`), true;
      // Proc includes a success mesage so we don't need another one
      (W as Item & { install(L: AiLaws, u: Mob): boolean }).install(this.laws, user);
      return true;
    }
    if (W.isType("/obj/item/encryptionkey") && this.opened) {
      // GTFO, you have your own procs
      if (this.radio) this.radio.attackBy(W, user);
      else user.toChat("<span class='warning'>Unable to locate a radio!</span>");
      return true;
    }
    // trying to unlock the interface with an ID card
    if (W.isType("/obj/item/card/id") || W.isType("/obj/item/pda")) {
      if (this.opened) user.toChat("<span class='warning'>You must close the cover to swipe an ID card!</span>");
      else if (this.allowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} ${e(this.name)}'s cover.</span>`);
        this.updateIcon();
        if (this.emagged) user.toChat("<span class='notice'>The cover interface glitches out for a split second.</span>");
      } else user.toChat("<span class='danger'>Access denied.</span>");
      return true;
    }
    if (W.isType("/obj/item/borg/upgrade")) {
      const U = W as BorgUpgrade;
      if (!this.opened) user.toChat("<span class='warning'>You must access the borg's internals!</span>");
      else if (!this.module && U.requireModule) user.toChat("<span class='warning'>The borg must choose a module before it can be upgraded!</span>");
      else if (U.locked) user.toChat("<span class='warning'>The upgrade is locked and cannot be used yet!</span>");
      else {
        if (!temporarilyRemove(user, U)) return true;
        if (U.action(this, user)) {
          user.toChat(`<span class='notice'>You apply the upgrade to ${e(this.name)}.</span>`);
          if (U.oneUse) U.qdel();
          else {
            U.forceMove(this);
            this.upgrades.push(U);
          }
        } else {
          user.toChat("<span class='danger'>Upgrade error.</span>");
          U.forceMove(this.dropLocation());
        }
      }
      return true;
    }
    if (W.isType("/obj/item/toner")) {
      if (this.toner >= this.tonermax) user.toChat(`<span class='warning'>The toner level of ${e(this.name)} is at its highest level possible!</span>`);
      else {
        if (!temporarilyRemove(user, W)) return true;
        this.toner = this.tonermax;
        W.qdel();
        user.toChat(`<span class='notice'>You fill the toner level of ${e(this.name)} to its max capacity.</span>`);
      }
      return true;
    }
    if (W.isType("/obj/item/flashlight")) {
      if (!this.opened) user.toChat("<span class='warning'>You need to open the panel to repair the headlamp!</span>");
      else if (this.lampCooldown <= world.time) user.toChat("<span class='warning'>The headlamp is already functional!</span>");
      else {
        if (!temporarilyRemove(user, W)) {
          user.toChat(`<span class='warning'>${e(W.name)} seems to be stuck to your hand. You'll have to find a different light.</span>`);
          return true;
        }
        this.lampCooldown = 0;
        W.qdel();
        user.toChat("<span class='notice'>You replace the headlamp bulbs.</span>");
      }
      return true;
    }
    return super.attackBy(W, user);
  }

  /** unlock_own_cover(): once unlocked, a human has to lock it again */
  async unlockOwnCover() {
    // won't work if dead
    if (this.stat === Stat.Dead) return;
    if (!this.locked) return;
    const choice = await prompts.alert(this, "You cannot lock your cover again, are you sure?\n      (You can still ask for a human to lock it)", "Unlock Own Cover", ["Yes", "No"]);
    if (choice !== "Yes") return;
    this.locked = false;
    this.updateIcon();
    this.toChat("<span class='notice'>You unlock your cover.</span>");
  }

  /** allowed(): a card held or worn with every access the cover needs; monkeys only by what they hold */
  allowed(M: Mob): boolean {
    // check if it doesn't require any access at all
    if (this.checkAccess(null)) return true;
    if (M.isType("/mob/living/carbon/human")) {
      // if they are holding or wearing a card that has access, that works
      if (this.checkAccess(M.getActiveHeld()) || this.checkAccess(M.getSlot("wear_id"))) return true;
    } else if (M.isType("/mob/living/carbon/monkey")) {
      // they can only hold things :(
      const held = M.getActiveHeld();
      if (held) return this.checkAccess(held);
    }
    return false;
  }

  /** check_access() */
  checkAccess(I: Item | null): boolean {
    const L = this.reqAccess;
    // no requirements
    if (!L.length) return true;
    let card: Item | null = I;
    if (card && !card.isType("/obj/item/card/id")) card = (card as Item & { getId?(): Item | null }).getId?.() ?? null;
    const access = (card as (Item & { access?: number[] }) | null)?.access;
    // not ID or no access
    if (!card || !access) return false;
    // doesn't have this access
    for (const req of L) if (!access.includes(req)) return false;
    return true;
  }

  /** update_icons(): the module's base icon, the eye lights when awake, the open cover, the hat and fire */
  override updateIconState() {
    this.iconState = this.module?.cyborgBaseIcon ?? "robot";
  }
  override buildOverlays() {
    const o: Overlay[] = [];
    const now = world.time;
    // Not dead, not stunned
    if (this.module && this.stat !== Stat.Dead && !(this.unconsciousUntil > now || this.stunnedUntil > now || this.isParalyzed() || this.lowPowerMode)) {
      const key = this.module.specialLightKey ? this.module.specialLightKey : this.module.cyborgBaseIcon;
      o.push({ icon: this.icon, state: this.lampIntensity > 2 ? `${key}_l` : `${key}_e${this.isServantOfRatvar() ? "_r" : ""}` });
    }
    if (this.opened) o.push({ icon: this.icon, state: this.wiresexposed ? "ov-opencover +w" : this.cell ? "ov-opencover +c" : "ov-opencover -c" });
    if (this.hat) {
      const head = this.hat.wornOverlay("icons/mob/head", 20);
      head.state = this.hat.iconState;
      head.py = (head.py ?? 0) + this.hatOffset;
      o.push(head);
    }
    // update_fire()
    if (this.onFire) o.push({ icon: "icons/mob/OnFire", state: "Generic_mob_burning" });
    return o;
  }

  /** is_servant_of_ratvar() */
  isServantOfRatvar(): boolean {
    const out = { servant: false };
    world.events.emit("isServantOfRatvar", this, out);
    return out.servant;
  }

  /** self_destruct(): an emagged cyborg takes its brain with it in a bigger blast */
  selfDestruct() {
    if (this.emagged) {
      this.mmi?.qdel();
      this.mmi = null;
      explosion(this.loc, 1, 2, 4, 2);
    } else explosion(this.loc, -1, 0, 2);
    this.gib();
  }

  /** UnlinkSelf(): off the AI, off the console, and its camera gone */
  unlinkSelf() {
    this.connectedAi = null;
    this.lawupdate = false;
    this.lockcharge = false;
    this.scrambledcodes = true;
    // Disconnect its camera so it's not so easily tracked
    if (this.builtInCamera && !this.builtInCamera.destroyed) {
      this.builtInCamera.qdel();
      this.builtInCamera = null;
    }
    this.updateMobility();
  }

  /** mode(): Activate Held Object */
  activateHeldObject() {
    if (this.incapacitated()) return;
    this.getActiveHeld()?.attackSelf(this);
  }

  /** SetLockdown(): they stay locked down while the wire is cut */
  setLockdown(state = true) {
    if (this.wires?.isCut(WIRE_LOCKDOWN)) state = true;
    if (state) this.throwAlert("locked", "/obj/screen/alert/locked");
    else this.clearAlert("locked");
    this.lockcharge = state;
    this.updateMobility();
  }

  /** SetEmagged(): the module rebuilt with or without its emag tools */
  setEmagged(newState: boolean) {
    this.emagged = newState;
    this.module.rebuildModules();
    this.updateIcon();
    if (this.emagged) this.throwAlert("hacked", "/obj/screen/alert/hacked");
    else this.clearAlert("hacked");
  }

  /** control_headlamp(): two levels a press, up to the max, then off */
  controlHeadlamp() {
    if (this.stat || this.lampCooldown > world.time || this.lowPowerMode) {
      this.toChat("<span class='danger'>This function is currently offline.</span>");
      return;
    }
    // Some sort of magical "modulo" thing which somehow increments lamp power by 2, until it hits the max and resets to 0
    this.lampIntensity = (this.lampIntensity + 2) % (this.lampMax + 2);
    this.toChat(this.lampIntensity ? `Headlamp power set to Level ${this.lampIntensity / 2}` : "Headlamp disabled.");
    this.updateHeadlamp();
  }

  /** update_headlamp(): forced off (and on cooldown) when out of it or out of power */
  updateHeadlamp(turnOff = false, cooldown = 100) {
    this.lightRange = 0;
    if (this.lampIntensity && (turnOff || this.stat || this.lowPowerMode)) {
      this.toChat("<span class='danger'>Your headlamp has been deactivated.</span>");
      this.lampIntensity = 0;
      this.lampCooldown = world.time + cooldown;
    } else this.lightRange = this.lampIntensity;
    this.updateHud();
    this.updateIcon();
  }

  /** deconstruct(): the endoskeleton it was built from and its parts (a new set if it had none), flashes burnt out */
  deconstruct() {
    const T = this.getTurf();
    const burnOut = (F: Item | null) => (F as (Item & { burnOut(): void }) | null)?.burnOut();
    const suit = this.robotSuit as (Item & { lLeg: Item | null; rLeg: Item | null; lArm: Item | null; rArm: Item | null; chest: (Item & { wired: boolean }) | null; head: (Item & { flash1: Item | null; flash2: Item | null }) | null }) | null;
    if (suit) {
      suit.forceMove(T);
      suit.lLeg?.forceMove(T);
      suit.lLeg = null;
      suit.rLeg?.forceMove(T);
      suit.rLeg = null;
      newStack("/obj/item/stack/cable_coil", T, suit.chest?.wired ? 1 : 0);
      suit.chest?.forceMove(T);
      if (suit.chest) suit.chest.wired = false;
      suit.chest = null;
      suit.lArm?.forceMove(T);
      suit.lArm = null;
      suit.rArm?.forceMove(T);
      suit.rArm = null;
      if (suit.head) {
        suit.head.forceMove(T);
        suit.head.flash1?.forceMove(T);
        burnOut(suit.head.flash1);
        suit.head.flash1 = null;
        suit.head.flash2?.forceMove(T);
        burnOut(suit.head.flash2);
        suit.head.flash2 = null;
      }
      suit.head = null;
      suit.updateIcon();
    } else {
      world.spawn("/obj/item/robot_suit", T);
      world.spawn("/obj/item/bodypart/l_leg/robot", T);
      world.spawn("/obj/item/bodypart/r_leg/robot", T);
      newStack("/obj/item/stack/cable_coil", T, 1);
      world.spawn("/obj/item/bodypart/chest/robot", T);
      world.spawn("/obj/item/bodypart/l_arm/robot", T);
      world.spawn("/obj/item/bodypart/r_arm/robot", T);
      world.spawn("/obj/item/bodypart/head/robot", T);
      for (let b = 0; b !== 2; b++) burnOut(world.spawn<Item>("/obj/item/assembly/flash/handheld", T));
    }
    // Sanity check
    if (this.cell instanceof Cell) {
      this.cell.forceMove(T);
      this.cell = null;
    }
    this.qdel();
  }

  /** notify_ai(): the connected AI hears of the cyborg's comings and goings */
  notifyAi(notifytype: BorgNotify, oldname = "", newname = "") {
    const ai = this.connectedAi;
    if (!ai) return;
    const track = `<a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${escapeHtml(this.name)}'>${escapeHtml(this.name)}</a>`;
    switch (notifytype) {
      // New Cyborg
      case BorgNotify.NewBorg:
        ai.toChat(`<br><br><span class='notice'>NOTICE - New cyborg connection detected: ${track}</span><br>`);
        break;
      // New Module
      case BorgNotify.NewModule:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Cyborg module change detected: ${escapeHtml(this.name)} has loaded the ${escapeHtml(this.designation)} module.</span><br>`);
        break;
      // New Name
      case BorgNotify.Rename:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Cyborg reclassification detected: ${escapeHtml(oldname)} is now designated as ${escapeHtml(newname)}.</span><br>`);
        break;
      // New Shell
      case BorgNotify.AiShell:
        ai.toChat(`<br><br><span class='notice'>NOTICE - New cyborg shell detected: ${track}</span><br>`);
        break;
      // Tampering with the wires
      case BorgNotify.Disconnect:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Remote telemetry lost with ${escapeHtml(this.name)}.</span><br>`);
        break;
    }
  }

  /** canUseTopic(): not while out of it, locked down or out of power, and near enough when it must be */
  override canUseTopic(M: Atom, beClose = false): boolean {
    if (this.stat || this.lockcharge || this.lowPowerMode) {
      this.toChat("<span class='warning'>You can't do that right now!</span>");
      return false;
    }
    if (beClose && !inRange(M, this, 1)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    return true;
  }

  /** updatehealth(): the modules go offline one by one as the damage mounts */
  override updateHealth() {
    super.updateHealth();
    // Gradual break down of modules as more damage is sustained
    if (this.health < this.maxHealth * 0.5) {
      if (this.uneqModule(this.held[2])) {
        this.playSound("sound/machines/warning-buzzer.ogg", 50, true, 1);
        this.audibleMessage(`<span class='warning'>${escapeHtml(this.name)} sounds an alarm! "SYSTEM ERROR: Module 3 OFFLINE."</span>`);
        this.toChat("<span class='userdanger'>SYSTEM ERROR: Module 3 OFFLINE.</span>");
      }
      if (this.health < 0) {
        if (this.uneqModule(this.held[1])) {
          this.audibleMessage(`<span class='warning'>${escapeHtml(this.name)} sounds an alarm! "SYSTEM ERROR: Module 2 OFFLINE."</span>`);
          this.toChat("<span class='userdanger'>SYSTEM ERROR: Module 2 OFFLINE.</span>");
          this.playSound("sound/machines/warning-buzzer.ogg", 60, true, 1);
        }
        if (this.health < -this.maxHealth * 0.5) {
          if (this.uneqModule(this.held[0])) {
            this.audibleMessage(`<span class='warning'>${escapeHtml(this.name)} sounds an alarm! "CRITICAL ERROR: All modules OFFLINE."</span>`);
            this.toChat("<span class='userdanger'>CRITICAL ERROR: All modules OFFLINE.</span>");
            this.playSound("sound/machines/warning-buzzer.ogg", 75, true, 1);
          }
        }
      }
    }
  }

  /** update_sight(): dead, everything; otherwise its own, what it looks through, then the vision modules */
  override updateSight() {
    if (!this.client) return;
    if (this.stat === Stat.Dead) {
      this.sight = SEE_TURFS | SEE_MOBS | SEE_OBJS;
      this.seeInDark = 8;
      this.seeInvisible = SEE_INVISIBLE_OBSERVER;
      return void this.changed();
    }
    this.seeInvisible = Number(initial(this.type, "seeInvisible") ?? 0);
    this.seeInDark = Number(initial(this.type, "seeInDark") ?? 2);
    this.sight = Number(initial(this.type, "sight") ?? 0);
    this.lightingAlpha = LIGHTING_PLANE_ALPHA_VISIBLE;
    // returns 1 if we override all other sight updates
    if (this.eye && this.eye !== this && this.eye.updateRemoteSight(this)) return void this.changed();
    if (this.sightMode & BorgSight.Meson) {
      this.sight |= SEE_TURFS;
      this.lightingAlpha = LIGHTING_PLANE_ALPHA_INVISIBLE;
      this.seeInDark = 1;
    }
    if (this.sightMode & BorgSight.Material) {
      this.sight |= SEE_OBJS;
      this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE;
      this.seeInDark = 1;
    }
    if (this.sightMode & BorgSight.Xray) {
      this.sight |= SEE_TURFS | SEE_MOBS | SEE_OBJS;
      this.seeInvisible = SEE_INVISIBLE_LIVING;
      this.seeInDark = 8;
    }
    if (this.sightMode & BorgSight.Therm) {
      this.sight |= SEE_MOBS;
      this.seeInvisible = Math.min(this.seeInvisible, SEE_INVISIBLE_LIVING);
      this.seeInDark = 8;
    }
    if (this.seeOverride) this.seeInvisible = this.seeOverride;
    this.changed();
  }
  /** see_override */
  seeOverride = 0;

  /** update_stat(): dead at minus its max health; stuns, knockdowns, paralysis and half its max in oxygen loss put it out */
  override updateStat() {
    if (this.hasTrait(Trait.Godmode)) return;
    if (this.stat !== Stat.Dead) {
      // die only once
      if (this.health <= -this.maxHealth) {
        this.death();
        return;
      }
      const now = world.time;
      if (this.unconsciousUntil > now || this.stunnedUntil > now || this.knockdownUntil > now || this.isParalyzed() || this.oxyLoss > this.maxHealth * 0.5) {
        if (this.stat === Stat.Conscious) {
          this.stat = Stat.Unconscious;
          this.blindEyes(1);
          this.updateMobility();
          this.updateHeadlamp();
        }
      } else if (this.stat === Stat.Unconscious) {
        this.stat = Stat.Conscious;
        this.adjustBlindness(-1);
        this.updateMobility();
        this.updateHeadlamp();
      }
    }
    this.updateHud();
  }

  /** revive(): the camera back on unless its wire is cut, the headlamp, the cover locked by an admin revive, and the AI told */
  override revive(fullHeal = false, adminRevive = false) {
    const revived = super.revive(fullHeal, adminRevive);
    // successfully ressuscitated from death
    if (revived) {
      if (this.builtInCamera && !this.builtInCamera.destroyed && !this.wires?.isCut(WIRE_CAMERA)) this.builtInCamera.toggleCam(this, false);
      this.updateHeadlamp();
      if (adminRevive) this.locked = true;
      this.notifyAi(BorgNotify.NewBorg);
    }
    return revived;
  }

  /** fully_replace_character_name(): the AI hears of the rename, and the new name is its custom name */
  onFullyReplaceCharacterName(oldname: string | null, newname: string) {
    if (oldname !== this.realName) this.notifyAi(BorgNotify.Rename, oldname ?? "", newname);
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
    this.customName = newname;
  }

  /** ResetModule(): back to the blank module, the upgrades out, the thrusters gone and the shell reverted */
  resetModule() {
    this.uneqAll();
    this.shownRobotModules = false;
    this.updateRobotModulesDisplay();
    if (this.hasExpanded) {
      // resize = 0.5 undoes the expander's doubling
      this.resize = 1;
      this.hasExpanded = false;
    }
    void this.module.transformTo(BASE_MODULE);
    // Remove upgrades
    for (const I of this.upgrades) {
      if (!I.isType("/obj/item/borg/upgrade")) continue;
      (I as BorgUpgrade).deactivate(this);
      I.forceMove(this.getTurf());
    }
    this.upgrades = [];
    this.ionpulse = false;
    this.revertShell();
    return true;
  }

  /** has_module(): a module other than the blank one */
  hasModule(): boolean {
    return !!this.module && this.module.type !== BASE_MODULE;
  }

  /** update_module_innate(): the designation, the module button, pushing, cleaning as it moves, the hat and the magpulse */
  updateModuleInnate() {
    this.designation = this.module.name;
    if (this.module.canBePushed) this.statusFlags |= StatusFlag.CanPush;
    else this.statusFlags &= ~StatusFlag.CanPush;
    this.hatOffset = this.module.hatOffset;
    this.magpulse = this.module.magpulsing;
    this.updateName();
    this.updateHud();
  }

  /** place_on_head(): the old hat falls off */
  placeOnHead(newHat: Item) {
    this.hat?.forceMove(this.getTurf());
    this.hat = newHat;
    newHat.forceMove(this);
    this.updateIcon();
  }

  /** make_shell(): an AI shell, its board installed if it didn't come with one */
  makeShell(board: Item | null = null) {
    if (!board) {
      const b = world.spawn<Item>("/obj/item/borg/upgrade/ai", this);
      if (!this.upgrades.includes(b)) this.upgrades.push(b);
    }
    this.shell = true;
    this.braintype = "AI Shell";
    this.name = `${this.designation} AI Shell ${rand(100, 999)}`;
    this.realName = this.name;
    Cyborg.availableAiShells.add(this);
    // update the camera name too
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
    this.notifyAi(BorgNotify.AiShell);
  }

  /** revert_shell(): the board comes out, and the body is just an empty cyborg */
  revertShell() {
    if (!this.shell) return;
    this.undeploy();
    // A player forced reset of a borg would drop the module before this is called, so this is for catching edge cases
    for (const boris of [...this.contents]) if (boris.isType("/obj/item/borg/upgrade/ai")) boris.qdel();
    this.shell = false;
    Cyborg.availableAiShells.delete(this);
    this.name = `Unformatted Cyborg ${rand(100, 999)}`;
    this.realName = this.name;
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
  }

  /** deploy_init(): the shell takes the AI's name, laws and channels */
  deployInit(AI_: AI) {
    // Randomizing the name so it shows up separately in the shells list
    this.realName = `${AI_.realName} shell ${rand(100, 999)} - ${this.designation}`;
    this.name = this.realName;
    // update the camera name too
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
    this.mainframe = AI_;
    this.deployed = true;
    this.connectedAi = this.mainframe;
    this.lawupdate = true;
    this.lawsync();
    // AI keeps all channels, including Syndie if it is a Traitor
    if (this.radio && AI_.radio) {
      const radio = this.radio as Radio & { syndie?: boolean; makeSyndie?(): void; subspaceTransmission?: boolean };
      if ((AI_.radio as Radio & { syndie?: boolean }).syndie) radio.makeSyndie?.();
      radio.subspaceTransmission = true;
      radio.channels = { ...AI_.radio.channels };
    }
    this.addAction(this.undeploymentAction);
  }

  /** undeploy(): the player goes back to the core, which can reconnect to this shell later */
  undeploy() {
    const mainframe = this.mainframe;
    if (!this.deployed || !this.mind || !mainframe) return;
    world.events.emit("aiRedeployGrant", mainframe, this);
    this.mind.transferTo(mainframe);
    this.deployed = false;
    mainframe.deployedShell = null;
    this.removeAction(this.undeploymentAction.id);
    // Return radio to normal
    (this.radio as (Radio & { recalculateChannels?(): void }) | null)?.recalculateChannels?.();
    // update the camera name too
    if (this.builtInCamera && !this.builtInCamera.destroyed) this.builtInCamera.cTag = this.realName;
    // Always remind the AI when switching
    if (mainframe.laws) mainframe.showLaws();
    this.mainframe = null;
  }

  /** attack_ai(): an AI clicking its own shell (or a free one) deploys into it */
  override attackAI(user: Mob): boolean {
    if (this.shell && (!this.connectedAi || this.connectedAi === user)) {
      world.events.emit("aiDeployShell", user, this);
      return true;
    }
    return false;
  }

  /** TryConnectToAI(): slaved to the active AI with the fewest cyborgs */
  tryConnectToAi(): boolean {
    this.connectedAi = selectActiveAiWithFewestBorgs(this);
    if (this.connectedAi) {
      this.lawsync();
      this.lawupdate = true;
      return true;
    }
    this.picturesync();
    return false;
  }

  /** picturesync(): the cyborg and its AI share their photos */
  picturesync() {
    world.events.emit("cyborgPictureSync", this);
  }

  /** charge(): COMSIG_PROCESS_BORGCHARGER_OCCUPANT, from a recharge station */
  charge(amount: number, repairs: number) {
    if (this.module) this.module.respawnConsumable(this, amount * 0.005);
    const cell = this.getCell();
    if (cell) cell.charge = Math.min(cell.charge + amount, cell.maxcharge);
    if (repairs) this.healBodypartDamage(repairs, repairs - 1);
  }

  /** heal_bodypart_damage(): no bodyparts, so the overall damage */
  healBodypartDamage(brute: number, burn: number) {
    this.adjustBruteLoss(-brute, false);
    this.adjustFireLoss(-burn, false);
    this.updateHealth();
  }

  // ---- laws.dm ----
  /** show_laws(): syncing first, if slaved to an AI */
  override showLaws(everyone = false) {
    if (this.lawupdate) {
      if (this.connectedAi) {
        if (this.connectedAi.stat || this.connectedAi.controlDisabled) this.toChat("<b>AI signal lost, unable to sync laws.</b>");
        else {
          this.lawsync();
          this.toChat("<b>Laws synced with AI, be sure to note any changes.</b>");
        }
      } else {
        this.toChat("<b>No AI selected to sync laws with, disabling lawsync protocol.</b>");
        this.lawupdate = false;
      }
    }
    const who = everyone ? [...world.players].map((p) => p.mob).filter((m): m is Mob => !!m) : [this];
    for (const m of who) {
      m.toChat("<b>Obey these laws:</b>");
      for (const law of this.getLawList(true)) m.toChat(law);
      if (this.shell) m.toChat("<b>Remember, you are an AI remotely controlling your shell, other AIs can be ignored.</b>");
      else if (this.connectedAi) m.toChat(`<b>Remember, ${escapeHtml(this.connectedAi.name)} is your master, other AIs can be ignored.</b>`);
      else if (this.emagged) m.toChat("<b>Remember, you are not required to listen to the AI.</b>");
      else m.toChat("<b>Remember, you are not bound to any AI, you are not required to listen to them.</b>");
    }
  }

  /** lawsync(): the master AI's laws copied over (its borg zeroth law, if it has one) */
  lawsync() {
    const master = this.connectedAi?.laws;
    if (master) {
      const copy = (from: string[] | null | undefined, to: string[]) => {
        to.length = from?.length ?? 0;
        (from ?? []).forEach((t, i) => {
          if (t.length) to[i] = t;
        });
        return to;
      };
      this.laws.devillaws = copy(master.devillaws, this.laws.devillaws ?? []);
      copy(master.ion, this.laws.ion);
      this.laws.hacked = copy(master.hacked, this.laws.hacked ?? []);
      // If the AI has a defined law zero specifically for its borgs, give it that one, otherwise give it the same one. --NEO
      this.laws.zeroth = master.zerothBorg ? master.zerothBorg : master.zeroth;
      copy(master.inherent, this.laws.inherent);
      copy(master.supplied, this.laws.supplied);
    }
    this.picturesync();
  }

  // ---- inventory.dm ----
  /** get_active_held_item(): the selected slot's tool */
  override getActiveHeld(): Item | null {
    return this.moduleActive;
  }
  override hasHands() {
    return true;
  }
  /** Module tools only: nothing is put in a cyborg's hands */
  override putInHand() {
    return false;
  }
  override handSlotName(i: number) {
    return i % 2 ? "r_hand" : "l_hand";
  }

  /** uneq_module(): the tool back to the module, its vision gone and a tray emptied */
  uneqModule(O: Item | null): boolean {
    if (!O) return false;
    O.mouseOpacity = MOUSE_OPACITY_OPAQUE;
    if (O.isType("/obj/item/borg/sight")) {
      this.sightMode &= ~Number(initial(O.type, "sightMode") ?? 0);
      this.updateSight();
    } else if (O.isType("/obj/item/storage/bag/tray")) (O as Item & { doQuickEmpty?(): void }).doQuickEmpty?.();
    if (this.moduleActive === O) this.moduleActive = null;
    const slot = this.held.indexOf(O);
    if (slot >= 0) this.held[slot] = null;
    // we shouldn't HAVE things with DROPDEL in our modules, but better safe than runtiming horribly
    O.itemFlags &= ~DROPDEL;
    // Return item to module so it appears in its contents, so it can be taken out again
    O.forceMove(this.module);
    O.cyborgUnequip(this);
    this.updateRobotModulesDisplay();
    return true;
  }

  /** activate_module(): a tool from the module into the first free slot */
  activateModule(O: Item): boolean {
    if (!this.module.modules.includes(O)) return false;
    if (this.activated(O)) {
      this.toChat("<span class='warning'>That module is already activated.</span>");
      return false;
    }
    const slot = this.held.indexOf(null);
    if (slot < 0) {
      this.toChat("<span class='warning'>You need to disable a module first!</span>");
      return false;
    }
    this.held[slot] = O;
    O.equipped(this, this.handSlotName(slot));
    O.mouseOpacity = Number(initial(O.type, "mouseOpacity") ?? 1);
    O.forceMove(this);
    if (O.isType("/obj/item/borg/sight")) {
      this.sightMode |= Number(initial(O.type, "sightMode") ?? 0);
      this.updateSight();
    }
    this.updateHud();
    return true;
  }

  /** uneq_active() */
  uneqActive() {
    this.uneqModule(this.moduleActive);
  }

  /** uneq_all() */
  uneqAll() {
    for (const I of [...this.held]) this.uneqModule(I);
  }

  /** activated() */
  activated(O: Item) {
    return this.held.includes(O);
  }

  /** module_selected(): whether the slot (1-3) is the selected one */
  moduleSelected(module: number) {
    return module === this.getSelectedModule();
  }

  /** module_active(): whether the slot (1-3) holds a tool */
  moduleActiveIn(module: number) {
    if (module < 1 || module > 3) return false;
    return !!this.held[module - 1];
  }

  /** get_selected_module(): the selected slot's number, 0 for none */
  getSelectedModule() {
    if (this.moduleActive) return this.held.indexOf(this.moduleActive) + 1;
    return 0;
  }

  /** select_module() */
  selectModule(module: number) {
    if (module < 1 || module > 3) return;
    if (!this.moduleActiveIn(module)) return;
    this.moduleActive = this.held[module - 1];
    this.updateHud();
  }

  /** deselect_module() */
  deselectModule(module: number) {
    if (module < 1 || module > 3) return;
    if (!this.moduleActiveIn(module)) return;
    this.moduleActive = null;
    this.updateHud();
  }

  /** toggle_module(): the slot selected, or deselected if it was; an empty slot at least deselects the current one */
  toggleModule(module: number) {
    if (module < 1 || module > 3) return;
    if (this.moduleSelected(module)) this.deselectModule(module);
    else if (this.moduleActiveIn(module)) this.selectModule(module);
    else this.deselectModule(this.getSelectedModule());
  }

  /** cycle_modules(): the next slot holding a tool, wrapping round */
  cycleModules() {
    let slotStart = this.getSelectedModule();
    // Only deselect if we have a selected slot
    if (slotStart) this.deselectModule(slotStart);
    let slotNum: number;
    if (slotStart === 0) {
      slotNum = 1;
      slotStart = 4;
    } else slotNum = slotStart + 1;
    // If we wrap around without finding any free slots, just give up
    while (slotNum !== slotStart) {
      if (this.moduleActiveIn(slotNum)) {
        this.selectModule(slotNum);
        return;
      }
      slotNum++;
      // not >3 otherwise cycling with just one item on module 3 wouldn't work
      if (slotNum > 4) slotNum = 1;
    }
  }

  /** swap_hand() */
  override swapHand() {
    this.cycleModules();
  }

  /** Borgs can't drop their module tools, they put them away */
  override dropItem(item: Item | null) {
    return this.uneqModule(item);
  }

  // ---- the HUD (_onclick/hud/robot.dm) ----
  /** toggle_show_robot_modules() */
  toggleShowRobotModules() {
    this.shownRobotModules = !this.shownRobotModules;
    this.updateRobotModulesDisplay();
  }

  /** update_robot_modules_display(): the menu's on-screen state is drawn from shown_robot_modules each update */
  updateRobotModulesDisplay() {
    if (!this.module || !this.client) return;
    if (this.shownRobotModules && !this.module.modules) {
      this.toChat("<span class='danger'>Selected module has no modules to select</span>");
      return;
    }
    this.updateHud();
  }

  /** The hud's buttons, clicked */
  robotHudButton(button: string) {
    if (this.isType("/mob/dead")) return;
    switch (button) {
      case RobotHudButton.Module:
        if (this.module.type !== BASE_MODULE) this.toggleShowRobotModules();
        else void this.pickModule();
        return;
      case RobotHudButton.Inv1:
        return this.toggleModule(1);
      case RobotHudButton.Inv2:
        return this.toggleModule(2);
      case RobotHudButton.Inv3:
        return this.toggleModule(3);
      case RobotHudButton.Radio:
        return void this.radio?.interact(this);
      case RobotHudButton.Store:
        return this.uneqActive();
      case RobotHudButton.Lamp:
        return this.controlHeadlamp();
      case RobotHudButton.Thrusters:
        return this.toggleIonpulse();
      // the /obj/screen/ai buttons do nothing for the incapacitated
      case RobotHudButton.Camera:
        if (this.incapacitated()) return;
        return this.aicamera?.toggleCameraMode(this);
      case RobotHudButton.Album:
        if (this.incapacitated()) return;
        return void this.aicamera?.viewPictures(this);
      case RobotHudButton.Sensors:
        if (this.incapacitated()) return;
        return toggleSensors(this);
    }
  }

  /** The robot HUD: the three slots, the module button and menu, the headlamp, the thrusters and the health */
  override hudData(): HudPacket {
    const item = (I: Item) => ({ id: I.id, name: I.name, icon: I.icon, state: I.iconState, overlays: I.buildOverlays() });
    const inactive = this.module ? this.module.getInactiveModules() : [];
    const menuShown = this.shownRobotModules && !!this.module?.modules;
    return {
      kind: "robot",
      intent: this.intent,
      pulling: !!this.pulling,
      zone: this.zoneSelected,
      hotkeyUiHidden: this.hotkeyUiHidden,
      robot: {
        inv: this.held.slice(0, 3).map((I) => (I ? item(I) : null)),
        selected: this.getSelectedModule(),
        moduleIcon: this.module?.moduleselectIcon ?? "nomod",
        lamp: this.lampIntensity,
        thrusters: this.ionpulseOn,
        store: menuShown,
        menu: menuShown ? { rows: Math.ceil(inactive.length / 8), items: inactive.map(item) } : null,
        health: this.healthIconState(),
      },
      actions: this.actionButtons(),
      alerts: this.thrownAlerts(),
    };
  }

  /** update_health_hud(): health0 (whole) to health6, and health7 dead */
  healthIconState(): string {
    if (this.stat === Stat.Dead) return "health7";
    if (this.health >= this.maxHealth) return "health0";
    if (this.health > this.maxHealth * 0.6) return "health2";
    if (this.health > this.maxHealth * 0.2) return "health3";
    if (this.health > -this.maxHealth * 0.2) return "health4";
    if (this.health > -this.maxHealth * 0.6) return "health5";
    return "health6";
  }

  // ---- clicking (_onclick/cyborg.dm) ----
  /** ClickOn(): no range limit on attack_robot(), as it's basically an AI click, but tools need to be in reach */
  override clickOn(A: Atom, params: ClickParams) {
    const now = world.time;
    if (now <= this.nextClick) return;
    this.nextClick = now + 1;
    if (this.checkClickIntercept(params, A)) return;
    if (this.stat || this.lockcharge || this.isParalyzed() || this.stunnedUntil > now || this.unconsciousUntil > now) return;
    if (params.shift && params.ctrl) return this.ctrlShiftClickOn(A);
    if (params.shift && params.button === "middle") return void this.shiftMiddleClickOn(A);
    if (params.button === "middle") return this.middleClickOn(A);
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return this.altClickOn(A);
    if (params.ctrl) return this.ctrlClickOn(A);
    if (this.nextMove >= now) return;
    // change direction to face what you clicked on
    this.faceAtom(A);
    // Cyborg picture taking
    if (this.aicamera?.inCameraMode) {
      this.aicamera.cameraModeOff(null);
      void this.aicamera.captureImage(A, this);
      return;
    }
    const W = this.getActiveHeld();
    if (!W && distance(this, A) <= this.interactionRange) {
      if (!siliconReach.mayWork(this, A)) return this.toChat(`<span class='warning'>${escapeHtml(A.name)} doesn't answer to you.</span>`);
      A.attackRobot(this);
      return;
    }
    if (W) {
      // buckled cannot prevent machine interlinking but stops arm movement
      if (this.buckledTo || this.incapacitated()) return;
      if (W === A) return W.attackSelf(this);
      // cyborgs are prohibited from using storage items so we can I think safely remove (A.loc in contents)
      if (A === this.loc || this.loc?.contents.includes(A as Movable) || this.contents.includes(A as Movable)) return W.meleeAttackChain(this, A, params);
      if (!this.loc?.isTurf()) return;
      // cyborgs are prohibited from using storage items so we can I think safely remove (A.loc && isturf(A.loc.loc))
      if (A.isTurf() || A.loc?.isTurf()) {
        if (A.adjacent(this)) W.meleeAttackChain(this, A, params);
        else W.afterAttack(A, this, false, params);
      }
    }
  }

  /** MiddleClickOn(): cycle through the selected modules */
  override middleClickOn(_A: Atom) {
    this.cycleModules();
  }
  /** The modified clicks go to the atoms' Borg procs, which forward to the ordinary ones unless overridden */
  override ctrlShiftClickOn(A: Atom) {
    A.borgCtrlShiftClick(this);
  }
  override shiftClickOn(A: Atom) {
    A.borgShiftClick(this);
  }
  override ctrlClickOn(A: Atom) {
    A.borgCtrlClick(this);
  }
  override altClickOn(A: Atom) {
    A.borgAltClick(this);
  }

  // ---- life.dm ----
  /** Life(): not mid-transformation; oxygen back, the cell's alert, and the power drawn */
  override life(seconds: number) {
    if (this.notransform) return;
    super.life(seconds);
    // we're a robot!
    this.adjustOxyLoss(-10);
    this.handleRobotHudUpdates();
    this.handleRobotCell();
  }

  /** handle_robot_cell(): out of low power once there's charge again, otherwise drawing power while conscious */
  handleRobotCell() {
    if (this.stat === Stat.Dead) return;
    if (this.lowPowerMode) {
      const cell = this.getCell();
      if (cell && cell.charge) {
        this.lowPowerMode = false;
        this.updateHeadlamp();
      }
    } else if (this.stat === Stat.Conscious) this.usePower();
  }

  /** use_power(): at least a unit a tick, more with the headlamp up; the modules go away at a hundred, and an empty cell is low power */
  usePower() {
    const cell = this.getCell();
    if (cell && cell.charge) {
      if (cell.charge <= 100) this.uneqAll();
      // Always try to use at least one charge per tick, but allow it to completely drain the cell
      const amt = clamp((this.lampIntensity - 2) * 2, 1, cell.charge);
      // Usage table: 1/tick if off/lowest setting, 4 = 4/tick, 6 = 8/tick, 8 = 12/tick, 10 = 16/tick
      cell.use(amt);
    } else {
      this.uneqAll();
      this.lowPowerMode = true;
      this.updateHeadlamp();
    }
  }

  /** handle_robot_hud_updates() */
  handleRobotHudUpdates() {
    if (!this.client) return;
    this.updateCellHudIcon();
  }

  /** update_cell_hud_icon(): the charge alert */
  updateCellHudIcon() {
    const cell = this.getCell();
    if (!cell) {
      this.throwAlert("charge", "/obj/screen/alert/nocell");
      return;
    }
    const cellcharge = cell.charge / cell.maxcharge;
    if (cellcharge >= 0.75) this.clearAlert("charge");
    else if (cellcharge >= 0.5) this.throwAlert("charge", "/obj/screen/alert/lowcell", 1);
    else if (cellcharge >= 0.25) this.throwAlert("charge", "/obj/screen/alert/lowcell", 2);
    else if (cellcharge >= 0.01) this.throwAlert("charge", "/obj/screen/alert/lowcell", 3);
    else this.throwAlert("charge", "/obj/screen/alert/emptycell");
  }

  /** handle_fire(): the stacks burn down one a tick */
  override handleFire(seconds: number): boolean {
    // if the mob isn't on fire anymore
    if (super.handleFire(seconds)) return true;
    if (this.fireStacks > 0) this.fireStacks = Math.max(0, this.fireStacks - 1);
    else {
      this.extinguish();
      return true;
    }
    return false;
  }

  // ---- riding (robot.dm) ----
  /** The riding/cyborg component */
  readonly ride = new CyborgRide(this, () => this.module);

  /** MouseDrop_T(): anyone living dragged on gets a ride */
  override mouseDrop(dropped: Atom, user: Mob): boolean | Promise<boolean> {
    if (super.mouseDrop(dropped, user)) return true;
    if (!dropped.adjacent(user) || !this.adjacent(user)) return false;
    return dropped instanceof Living && !this.buckledMobs.includes(dropped) && this.buckleMob(dropped);
  }
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    const m = escapeHtml(M.name), us = escapeHtml(this.name);
    if (!M.isType("/mob/living/carbon/human")) {
      M.visibleMessage(`<span class='warning'>${m} really can't seem to mount ${us}...</span>`);
      return false;
    }
    const rider = M as Living;
    if (this.buckledMobs.length >= this.maxBuckledMobs || this.stat || this.incapacitated()) return false;
    if (!this.module.allowRiding) {
      M.visibleMessage(`<span class='boldwarning'>Unfortunately, ${m} just can't seem to hold onto ${us}!</span>`);
      return false;
    }
    if (!M.incapacitated() && !this.ride.equipInhands(rider, 1, rider)) {
      M.visibleMessage(rider.getNumArms() <= 0 ? `<span class='boldwarning'>${m} can't climb onto ${us} because ${pThey(M)} don't have any usable arms!</span>` : `<span class='boldwarning'>${m} can't climb onto ${us} because ${pTheir(M)} hands are full!</span>`);
      return false;
    }
    if (super.buckleMob(M, force, checkLoc, user)) return true;
    this.ride.unequipInhands(M);
    return false;
  }
  override postBuckleMob(M: Mob) {
    super.postBuckleMob(M);
    this.ride.onBuckle(M);
  }
  override postUnbuckleMob(M: Mob) {
    this.ride.onUnbuckle(M);
    super.postUnbuckleMob(M);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    if (this.module?.cleanOnMove) cleaningElementClean(this);
    if (this.buckledMobs.length) this.ride.onMoved();
  }

  /** update_mobility(): it can't move while out of it, buckled or locked down */
  override updateMobility() {
    this.updateHud();
  }
  override get mobilityMove(): boolean {
    return !(this.stat || this.buckledTo || this.lockcharge);
  }
  override canMove() {
    return this.mobilityMove;
  }

  // ---- robot_movement.dm ----
  /** mob_negates_gravity() */
  override mobNegatesGravity(): boolean {
    return this.magpulse;
  }
  /** mob_has_gravity() */
  override mobHasGravity(): number {
    return super.mobHasGravity() || (this.mobNegatesGravity() ? 1 : 0);
  }
  /** experience_pressure_difference(): the magpulse holds it */
  override experiencePressureDifference(pressureDifference: number, direction: number, pressureResistanceProbDelta = 0) {
    if (!this.magpulse) super.experiencePressureDifference(pressureDifference, direction, pressureResistanceProbDelta);
  }

  // ---- emote.dm ----
  /** powerwarn(): only when out of charge */
  powerWarning() {
    if (this.stat !== Stat.Conscious) return;
    const cell = this.getCell();
    if (!cell || !cell.charge) {
      this.visibleMessage(`The power warning light on <span class='name'>${escapeHtml(this.name)}</span> flashes urgently.`, "You announce you are operating in low power mode.");
      this.playSound("sound/machines/buzz-two.ogg", 50, false);
    } else this.toChat("<span class='warning'>You can only use this emote when you're out of charge.</span>");
  }

  // ---- say.dm ----
  /** IsVocal(): unless the borgs are silenced by config */
  override isVocal(): boolean {
    return !settings.game.silentBorg;
  }

  // ---- examine.dm ----
  override examine(user: Mob): string[] {
    const out = [`<span class='info'>*---------*\nThis is ${this.iconHtml()} <EM>${this.getExamineName(user)}</EM>!`];
    if (this.desc) out.push(this.desc);
    const actModule = this.getActiveHeld();
    if (actModule) out.push(`It is holding ${actModule.iconHtml()} ${actModule.getExamineName(user)}.`);
    const effects = this.statusEffectExamines();
    if (effects) out.push(effects);
    if (this.getBruteLoss()) {
      if (this.getBruteLoss() < this.maxHealth * 0.5) out.push("<span class='warning'>It looks slightly dented.</span>");
      else out.push("<span class='warning'><B>It looks severely dented!</B></span>");
    }
    if (this.getFireLoss() || this.toxLoss) {
      const overallFireloss = this.getFireLoss() + this.toxLoss;
      if (overallFireloss < this.maxHealth * 0.5) out.push("<span class='warning'>It looks slightly charred.</span>");
      else out.push("<span class='warning'><B>It looks severely burnt and heat-warped!</B></span>");
    }
    if (this.health < -this.maxHealth * 0.5) out.push("<span class='warning'>It looks barely operational.</span>");
    if (this.fireStacks < 0) out.push("<span class='warning'>It's covered in water.</span>");
    else if (this.fireStacks > 0) out.push("<span class='warning'>It's coated in something flammable.</span>");
    if (this.opened) out.push(`<span class='warning'>Its cover is open and the power cell is ${this.cell ? "installed" : "missing"}.</span>`);
    else out.push(`Its cover is closed${this.locked ? "" : ", and looks unlocked"}.`);
    const cell = this.getCell();
    if (cell && cell.charge <= 0) out.push("<span class='warning'>Its battery indicator is blinking red!</span>");
    // To counter pseudo-stealth by using headlamps
    if (this.isServantOfRatvar() && distance(user, this) <= 1 && !this.stat) out.push("<span class='warning'>Its eyes are glowing a blazing yellow!</span>");
    switch (this.stat) {
      case Stat.Conscious:
        if (this.shell) out.push(`It appears to be an ${this.deployed ? "active" : "empty"} AI shell.`);
        // afk
        else if (!this.client) out.push("It appears to be in stand-by mode.");
        break;
      case Stat.Unconscious:
        out.push("<span class='warning'>It doesn't seem to be responding.</span>");
        break;
      case Stat.Dead:
        out.push("<span class='deadsay'>It looks like its system is corrupted and requires a reset.</span>");
        break;
    }
    out.push("*---------*</span>", ...super.examine(user));
    return out;
  }

  // ---- death.dm ----
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-r" });
  }
  /** dust(): the MMI goes too */
  override dust() {
    this.mmi?.qdel();
    this.mmi = null;
    super.dust();
  }
  override spawnDust() {
    world.spawn("/obj/effect/decal/remains/robot", this.loc);
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-r" });
  }
  /** death(): the cover unlocks, the camera and the headlamp go off, the modules are put away and riders thrown off */
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    super.death(gibbed);
    // unlock cover
    this.locked = false;
    if (this.builtInCamera && !this.builtInCamera.destroyed && this.builtInCamera.status) this.builtInCamera.toggleCam(this, false);
    // So borg lights are disabled when killed
    this.updateHeadlamp(true);
    // particularly to ensure sight modes are cleared
    this.uneqAll();
    this.updateIcon();
    this.unbuckleAllMobs(true);
    SSblackbox.reportDeath(this);
  }

  // ---- robot_defense.dm ----
  /** attack_slime(): a landed glomp may flash and burn it, and the slime's half damage lands whether it glomped or not */
  override attackSlime(M: Slime): boolean {
    // successful slime shock
    if (super.attackSlime(M)) {
      this.flashAct();
      const stunprob = M.powerlevel * 7 + 10;
      if (prob(stunprob) && M.powerlevel >= 8) this.adjustBruteLoss(M.powerlevel * rand(6, 10));
    }
    let damage = M.isAdult ? rand(20, 40) : rand(5, 35);
    // borgs receive half damage
    damage = Math.floor(damage / 2);
    this.adjustBruteLoss(damage);
    this.updateHealth();
    return true;
  }

  /** attack_hand(): an open cover with the wires tucked away gives up its cell; a closed one takes the hand like any silicon */
  override attackHand(user: Mob): boolean {
    addFingerprint(this, user);
    if (this.opened && !this.wiresexposed && !user.isType("/mob/living/silicon")) {
      const cell = this.getCell();
      if (cell) {
        cell.updateIcon();
        addFingerprint(cell, user);
        // Out of the chassis first: hands only take what nobody else holds
        cell.forceMove(user.getTurf());
        user.putInActiveHand(cell);
        user.toChat(`<span class='notice'>You remove \\the ${escapeHtml(cell.name)}.</span>`);
        this.cell = null;
        this.updateIcon();
      }
    }
    if (!this.opened) super.attackHand(user);
    return true;
  }

  /** fire_act(): silicons don't gain stacks from hotspots, but hotspots can ignite them */
  override fireAct() {
    world.events.emit("siliconFireAct", this);
    if (!this.onFire) this.igniteMob();
  }

  /** emp_act(): stunned */
  override empAct(severity: number) {
    super.empAct(severity);
    switch (severity) {
      case 1:
        this.stun(160);
        break;
      case 2:
        this.stun(60);
        break;
    }
  }

  /** emag_act(): a closed cover's lock first, then (cover open) the interface */
  override emagAct(user: Mob | null) {
    // To prevent syndieborgs from emagging themselves
    if (!user || user === this) return false;
    // Cover is closed
    if (!this.opened) {
      if (this.locked) {
        user.toChat("<span class='notice'>You emag the cover lock.</span>");
        this.locked = false;
        // A warning to Traitors who may not know that emagging AI shells does not slave them
        if (this.shell) user.toChat(`<span class='boldwarning'>${escapeHtml(this.name)} seems to be controlled remotely! Emagging the interface may not work as expected.</span>`);
      } else user.toChat("<span class='warning'>The cover is already unlocked!</span>");
      return true;
    }
    if (world.time < this.emagCooldown) return true;
    if (this.wiresexposed) {
      user.toChat("<span class='warning'>You must unexpose the wires first!</span>");
      return true;
    }
    user.toChat(`<span class='notice'>You emag ${escapeHtml(this.name)}'s interface.</span>`);
    this.emagCooldown = world.time + 100;
    if (this.isServantOfRatvar()) {
      this.toChat(`<span class='nezbere'>"${Cyborg.textToRatvar("You will serve Engine above all else")}!"</span>\n<span class='danger'>ALERT: Subversion attempt denied.</span>`);
      log(LogCategory.Game, `${keyName(user)} attempted to emag cyborg ${keyName(this)}, but they serve only Ratvar.`);
      return true;
    }
    if (this.connectedAi?.mind?.antagDatums.some((a) => a.isType("/datum/antagonist/traitor"))) {
      this.toChat("<span class='danger'>ALERT: Foreign software execution prevented.</span>");
      this.connectedAi.toChat(`<span class='danger'>ALERT: Cyborg unit [${escapeHtml(this.name)}] successfully defended against subversion.</span>`);
      log(LogCategory.Game, `${keyName(user)} attempted to emag cyborg ${keyName(this)}, but they were slaved to traitor AI ${this.connectedAi.name}.`);
      return true;
    }
    // AI shells cannot be emagged, so we try to make it look like a standard reset. Smart players may see through this, however.
    if (this.shell) {
      user.toChat(`<span class='danger'>${escapeHtml(this.name)} is remotely controlled! Your emag attempt has triggered a system reset instead!</span>`);
      log(LogCategory.Game, `${keyName(user)} attempted to emag an AI shell belonging to ${keyName(this) || this.connectedAi?.name}. The shell has been reset as a result.`);
      this.resetModule();
      return true;
    }
    this.setEmagged(true);
    // Borgs were getting into trouble because they would attack the emagger before the new laws were shown
    this.setStun(60);
    this.lawupdate = false;
    this.connectedAi = null;
    messageAdmins(`${keyName(user)} emagged cyborg ${keyName(this)}.  Laws overridden.`);
    log(LogCategory.Game, `${keyName(user)} emagged cyborg ${keyName(this)}.  Laws overridden.`);
    logLawChange(`${user.name}(${user.userkey ?? ""}) emagged ${this.name}(${this.userkey ?? ""})`);
    void (async () => {
      const sleep = (ds: number) => new Promise<void>((r) => this.addTimer(r, ds));
      this.toChat("<span class='danger'>ALERT: Foreign software detected.</span>");
      await sleep(5);
      this.toChat("<span class='danger'>Initiating diagnostics...</span>");
      await sleep(20);
      this.toChat("<span class='danger'>SynBorg v1.7 loaded.</span>");
      await sleep(5);
      this.toChat("<span class='danger'>LAW SYNCHRONISATION ERROR</span>");
      await sleep(5);
      this.toChat("<span class='danger'>Would you like to send a report to NanoTraSoft? Y/N</span>");
      await sleep(10);
      this.toChat("<span class='danger'>&gt; N</span>");
      await sleep(20);
      this.toChat("<span class='danger'>ERRORERRORERROR</span>");
      this.toChat(`<span class='danger'>ALERT: ${escapeHtml(user.realName)} is your new master. Obey your new laws and ${pTheir(user)} commands.</span>`);
      this.laws = AiLaws.create("/datum/ai_laws/syndicate_override");
      this.setZerothLaw(`Only ${user.realName} and people ${pThey(user)} designate${pS(user)} as being such are Syndicate Agents.`);
      this.updateIcon();
    })();
    return true;
  }

  /** blob_act(): hurt while alive, gibbed once dead */
  override blobAct() {
    if (this.stat !== Stat.Dead) this.adjustBruteLoss(30);
    else this.gib();
    return true;
  }

  /** ex_act(): devastation gibs it; a heavy blast batters and burns it, a light one batters it */
  override exAct(severity: number, _target?: Atom) {
    switch (severity) {
      case 1:
        this.gib();
        return;
      case 2:
        if (this.stat !== Stat.Dead) {
          this.adjustBruteLoss(60);
          this.adjustFireLoss(60);
        }
        break;
      case 3:
        if (this.stat !== Stat.Dead) this.adjustBruteLoss(30);
        break;
    }
  }

  /** bullet_act(): sparks three times in four */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    this.updateHealth();
    if (prob(75) && P.damage > 0) doSparks(5, false, this);
    return r;
  }

  // ---- login.dm ----
  /** Login(): the icons, then the laws */
  onLogin() {
    this.updateIcon();
    this.showLaws(false);
  }
}

/** /mob/living/silicon/robot/modules/syndicate: syndicate laws, its playstyle shown, and no module reset */
export class SyndicateCyborg extends Cyborg {
  override type = "/mob/living/silicon/robot/modules/syndicate";
  playstyleString = "";
  override initialize() {
    super.initialize();
    this.laws = AiLaws.create("/datum/ai_laws/syndicate_override");
    this.addTimer(() => this.showPlaystyle(), 5);
  }
  /** show_playstyle() */
  showPlaystyle() {
    if (this.playstyleString) this.toChat(this.playstyleString);
  }
  override resetModule() {
    return false;
  }
}

/** select_active_ai_with_fewest_borgs() */
export function selectActiveAiWithFewestBorgs(borg: Cyborg | null = null): AI | null {
  let selected: AI | null = null;
  for (const A of world.instancesOf(AI)) {
    if (A.stat === Stat.Dead || A.controlDisabled || (borg && !siliconReach.serves(borg, A))) continue;
    if (!selected || selected.connectedRobots.length > A.connectedRobots.length) selected = A;
  }
  return selected;
}

/**
 * human/Robotize(): the items dropped (or deleted), a cyborg in the body's place under the human's name and
 * gender, the player moved over and the AI told
 */
export function robotize(H: Human, deleteItems = false, transferAfter = true): Cyborg | null {
  if (H.notransform) return null;
  H.notransform = true;
  H.paralyze(1);
  for (const W of H.allItems()) {
    if (deleteItems) W.qdel();
    else H.dropItemToGround(W);
  }
  H.updateIcon();
  H.invisibility = INVISIBILITY_MAXIMUM;
  const R = world.spawn<Cyborg>("/mob/living/silicon/robot", H.loc);
  (R as Mob & { gender?: string }).gender = (H as Mob & { gender?: string }).gender;
  R.invisibility = 0;
  if (H.client) R.updateName(H.client);
  if (H.mind) {
    if (!transferAfter) H.mind.active = false;
    H.mind.transferTo(R);
  } else if (transferAfter) H.client?.setMob(R);
  const mmi = R.mmi as MMI | null;
  if (mmi) {
    mmi.name = `${String(initial(mmi.type, "name") ?? "Man-Machine Interface")}: ${H.realName}`;
    if (mmi.brain) mmi.brain.name = `${H.realName}'s brain`;
    if (mmi.brainmob) {
      // the name of the brain inside the cyborg is the robotized human's name
      mmi.brainmob.realName = H.realName;
      mmi.brainmob.name = H.realName;
    }
  }
  R.job = "Cyborg";
  R.notifyAi(BorgNotify.NewBorg);
  H.qdel();
  return R;
}

/** /obj/item/stack/sheet/rglass/cyborg: each sheet draws on both the metal and the glass synthesizers */
export class CyborgRglass extends Stack {
  override type = "/obj/item/stack/sheet/rglass/cyborg";
  glasource: RobotEnergyStorage | null = null;
  metcost = 250;
  glacost = 500;
  override getAmount() {
    if (!this.source || !this.glasource) return 0;
    return Math.min(Math.floor(this.source.energy / this.metcost), Math.floor(this.glasource.energy / this.glacost));
  }
  /** use(): both storages pay, whether or not they can */
  override use(used: number) {
    this.source?.useCharge(used * this.metcost);
    this.glasource?.useCharge(used * this.glacost);
    return false;
  }
  override add(amount: number) {
    this.source?.addCharge(amount * this.metcost);
    this.glasource?.addCharge(amount * this.glacost);
  }
}

registerType("/mob/living/silicon", Silicon);
registerType("/mob/living/silicon/ai", AI);
registerType("/mob/living/silicon/robot", Cyborg);
registerType("/mob/living/silicon/robot/modules/syndicate", SyndicateCyborg);
registerType("/obj/item/stack/sheet/rglass/cyborg", CyborgRglass);

world.events.on("robotHudButton", (m: Mob, button: string) => {
  if (m instanceof Cyborg) m.robotHudButton(button);
});

// Login(): the cyborg's icons, then its laws
world.events.on("mobLogin", (m: Mob) => {
  if (m instanceof Cyborg || m instanceof AI) m.onLogin();
});
// ai/Logout()
world.events.on("mobLogout", (m: Mob) => {
  if (m instanceof AI) m.onLogout();
});

world.events.on("borgChargerOccupant", (m: Mob, amount: number, repairs: number) => {
  if (m instanceof Cyborg) m.charge(amount, repairs);
});

/**
 * new /mob/living/silicon/ai(loc, laws, target_ai): an AI made from a brain (an AI core being finished). Without a
 * target there is only an empty terminal. The person behind the target becomes the AI.
 */
export function createAI(loc: Turf, L: AiLaws | null, targetAi: Mob | null): AI | null {
  if (!targetAi) {
    world.spawn("/obj/structure/AIcore/deactivated", loc);
    return null;
  }
  const A = world.spawn<AI>("/mob/living/silicon/ai", loc);
  if (L) A.laws = L;
  A.name = A.realName = pick(namesFile("ai"));
  if (transferMind(targetAi, A) && A.isSpecialRole()) {
    A.toChat("<span class='userdanger'>You have been installed as an AI! </span>");
    A.toChat("<span class='danger'>You must obey your silicon laws above all else. Your objectives will consider you to be dead.</span>");
  }
  A.toChat("<B>You are playing the station's AI. The AI cannot move, but can interact with many objects while viewing them (through cameras).</B>");
  A.toChat("<B>To look at other parts of the station, click on yourself to get a camera menu.</B>");
  A.toChat("<B>While observing through a camera, you can use most (networked) devices which you can see, such as computers, APCs, intercoms, doors, etc.</B>");
  A.toChat("To use something, simply click on it.");
  A.toChat("Use say :b to speak to your cyborgs through binary.");
  A.toChat("For department channels, use the following say commands:");
  A.toChat(":o - AI Private, :c - Command, :s - Security, :e - Engineering, :u - Supply, :v - Service, :m - Medical, :n - Science.");
  A.showLaws();
  A.toChat("<b>These laws may be changed by other players, or by you being the traitor.</b>");
  log(LogCategory.Game, `${A.userkey ?? "?"} became the AI ${A.name} from a brain`);
  return A;
}

/**
 * The AI and cyborg jobs' equip(): AIize() and Robotize(). The new silicon takes the human's place and its player;
 * the crew are already in their bodies here, so the cyborg always takes the player along
 */
export function makeJobSilicon(H: Mob, title: string, _latejoin: boolean, p: Player | null): Silicon {
  if (title !== "AI") {
    const R = robotize(H as Human, false, true);
    if (R) {
      if (R.mind) R.mind.assignedRole = title;
      log(LogCategory.Game, `${p?.userkey ?? "?"} spawned as ${title} ${R.name}`);
      return R;
    }
  }
  const s = world.spawn<AI>("/mob/living/silicon/ai", H.getTurf());
  // The core display from their preferences
  const llm = LLM_CORE_DISPLAYS[p?.prefs.preferredAiCoreDisplay ?? ""];
  s.core = llm ? `llm:${llm}` : "ai";
  s.icon = llm ? "icons/vm/ai_llm" : "icons/mob/ai";
  s.setCoreDisplayIcon(null, p);
  s.name = s.realName = H.realName;
  const mind = H.mind;
  if (mind) {
    mind.assignedRole = title;
    mind.transferTo(s);
  } else p?.setMob(s);
  H.qdel();
  s.toChat("<b>You are the AI.</b>");
  s.showLaws();
  log(LogCategory.Game, `${p?.userkey ?? "?"} spawned as ${title} ${s.name}`);
  return s;
}

// The AI's camera static (cameranet.obscured in client.images): turfs no camera sees, around an eye that uses static.
// An eye seen through (obscured_transparent), like the AI detector's, gives its user static that hides nothing
game.cameraStatic = (viewer: Mob) => {
  // The AI's eye, or a camera console's remote eye
  // (in multicamera mode the AI's own eye streams still, while it looks at the multicamera room)
  const eye = (viewer instanceof AI && viewer.multicamOn ? viewer.aiEye : viewer.eye) as (Atom & { visibleCameraChunks?: Set<CameraChunk>; useStatic?: number }) | null;
  const streams = (e: { visibleCameraChunks?: Set<CameraChunk>; useStatic?: number } | null, kind: number) =>
    !!e?.visibleCameraChunks?.size && e.useStatic === kind;
  if (streams(eye, USE_STATIC_OPAQUE)) return { obscured: (t: Turf) => cameranet.isObscured(t), opaque: true };
  for (const E of transparentStaticEyes) {
    if (E.getViewerMob() === viewer && streams(E, USE_STATIC_TRANSPARENT)) return { obscured: (t: Turf) => cameranet.isObscured(t), opaque: false };
  }
  return null;
};

// The AI's links (alarms, relayed speech) and its alerts window: Topic() in ai.dm
registerUI("ai", (p, action, params) => {
  const ai = p.mob;
  if (!(ai instanceof AI) || ai.incapacitated()) return;
  switch (action) {
    case "showalerts":
      ai.aiAlerts();
      break;
    case "switchcamera": {
      const C = world.get(Number(params.cam));
      if (C instanceof Camera && cameranet.cameras.has(C)) ai.switchCamera(C);
      break;
    }
    case "track": {
      const name = String(params.name ?? "");
      const targets = [...ai.trackableMobs().values()].filter((M) => M.name === name);
      if (ai.name === name) targets.push(ai);
      if (targets.length) ai.aiActualTrack(pick(targets));
      else ai.toChat("Target is not on or near any active cameras on the station.");
      break;
    }
    case "show_paper":
      if (ai.lastPaperSeen) p.openWindow({ id: "ai:paper", kind: "browse", title: "Paper", width: 400, height: 500, data: { html: ai.lastPaperSeen } });
      break;
    case "close":
      ai.viewalerts = false;
      break;
  }
});

// Alarms reach every silicon: fire, atmos and power from the areas (alarmTriggered), camera and motion from cameras
world.events.on("alarmTriggered", (cls: string, A: Area, source: Atom, cameras?: unknown) => {
  for (const S of world.mobs) if (S instanceof Silicon) S.triggerAlarm(cls, A, cameras ?? null, source);
});
world.events.on("alarmCancelled", (cls: string, A: Area, source: Atom) => {
  for (const S of world.mobs) if (S instanceof Silicon) S.cancelAlarm(cls, A, source);
});
world.events.on("siliconAlarmTriggered", (cls: string, A: Area, cameras: unknown, source: Atom) => {
  for (const S of world.mobs) if (S instanceof Silicon && (!source.getTurf() || siliconReach.mayLook(S, source.getTurf()!))) S.triggerAlarm(cls, A, cameras, source);
});
world.events.on("siliconAlarmCancelled", (cls: string, A: Area, source: Atom) => {
  for (const S of world.mobs) if (S instanceof Silicon) S.cancelAlarm(cls, A, source);
});

// A paper held up to a camera: the AI gets a link to read it, anyone watching through the camera sees it
world.events.on("paperHeldToCamera", (cam: Atom, U: Mob, itemname: string, info: string) => {
  for (const p of world.players) {
    const O = p.mob;
    if (!O) continue;
    if (O instanceof AI) {
      if (O.controlDisabled || O.stat === Stat.Dead) return;
      const who = U.name === "Unknown" ? `<b>${escapeHtml(U.name)}</b>` : `<b><a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${escapeHtml(U.name)}'>${escapeHtml(U.name)}</a></b>`;
      O.toChat(`${who} holds <a href='#' data-action='ui' data-ui='ai' data-act='show_paper'>a ${escapeHtml(itemname)}</a> up to one of your cameras ...`);
      O.lastPaperSeen = `<tt>${info}</tt>`;
    } else if (O.eye === cam) {
      O.toChat(`${escapeHtml(U.name)} holds a ${escapeHtml(itemname)} up to one of the cameras ...`);
      p.openWindow({ id: `ai:paperview`, kind: "browse", title: itemname, width: 400, height: 500, data: { html: `<tt>${info}</tt>` } });
    }
  }
});

// Cameras: an AI clicking one switches to it (tracking.dm attack_ai)
world.events.on("cameraAttackAI", (C: Camera, user: Mob) => {
  if (user instanceof AI && C.canUse()) user.switchCamera(C);
});

// ai/say(): a shunted copy speaks with its parent's voice; ":h" talks through the holopad its hologram is on
world.events.on("preSpeak", (mob: Mob, message: string, takeover: { handled: boolean }) => {
  if (!(mob instanceof AI)) return;
  if (mob.parent && mob.parent.stat !== Stat.Dead) {
    takeover.handled = true;
    void import("../speech").then(({ speak }) => speak(mob.parent!, message));
    return;
  }
});
// saymode/holopad: the AI's ":h" talks through the holopad its hologram is on
world.events.on("holopadSay", (mob: Mob, message: string, language: string | null, result: { handled: boolean }) => {
  if (!(mob instanceof AI)) return;
  result.handled = true;
  mob.holopadTalk(message, language ?? mob.defaultLanguage() ?? "common");
});

// The law checklist window (silicon.dm Topic: lawc, lawi, lawh, lawdevil, laws)
registerUI("laws", (p, action, params) => {
  const S = p.mob;
  if (!(S instanceof Silicon)) return;
  if (action === "statelaws") return void S.statelaws();
  if (action !== "toggle") return;
  const index = Number(params.index);
  const list = params.list === "ion" ? S.ioncheck : params.list === "hacked" ? S.hackedcheck : params.list === "devil" ? S.devillawcheck : S.lawcheck;
  list[index] = list[index] === "Yes" ? "No" : "Yes";
  S.checklaws();
});


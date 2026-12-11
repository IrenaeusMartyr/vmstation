// Silicons: the AI and cyborgs. Ported from modules/mob/living/silicon.
// They have laws, all access, binary chat (:b), and they open machines from a distance
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { Fullscreen } from "../../engine/fullscreen";
import { type TimerId } from "../../engine/datum";
import { logLawChange } from "../../admin/secrets_logs";
import type { HudPacket } from "@vmstation/shared";
import { dirOffset, ChatType } from "@vmstation/shared";
import { Living, type ScreenAlert } from "./living";
import { Mob, Stat, Intent, inRange, SEE_TURFS, SEE_MOBS, SEE_OBJS, SEE_INVISIBLE_LIVING, LIGHTING_PLANE_ALPHA_VISIBLE, LIGHTING_PLANE_ALPHA_INVISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, type ClickParams } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { distance, Movable, MOVE_FORCE_NORMAL, MOVE_FORCE_VERY_STRONG } from "../../engine/movable";
import type { Item } from "../../engine/item";
import type { SiliconCamera } from "../items/photography";
import type { Pda } from "../items/pda";
import { cmdSendPdamesg, cmdShowMessageLog } from "../pda_messenger";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { initial, resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import type { Turf } from "../../engine/turf";
import type { Player } from "../../net/player";
import { Machinery } from "../machinery/machinery";
import { Cell } from "../combat/weapons";
import { unbuckleRider } from "./carrying";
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
import { livingRadio, MODE_ROBOT } from "../speech";
import { ITALICS, REDUCE_RANGE } from "../../engine/item";
import { cameranet, transparentStaticEyes, USE_STATIC_NONE, USE_STATIC_OPAQUE, USE_STATIC_TRANSPARENT, type CameraChunk } from "../silicon/cameranet";
import { Camera } from "../machinery/camera";
import { prompts } from "../input";
import type { Area } from "../../engine/area";
import { Trait } from "../../engine/traits";
import { HEALTH_THRESHOLD_DEAD } from "./living";
import { game } from "../hooks";
import { AiLaws, makeLaws, ionnum } from "../silicon/laws";
import { transferMind, ghostOf } from "./observer";
import type { MMI } from "../silicon/mmi";
import { SSblackbox, FeedbackType } from "../blackbox";
import type { Slime } from "./slime";


// requires_power
const POWER_REQ_NONE = 0;
const POWER_REQ_ALL = 1;
const POWER_REQ_CLOCKCULT = 2;
// aiRestorePowerRoutine
const POWER_RESTORATION_OFF = 0;
const POWER_RESTORATION_START = 1;
const POWER_RESTORATION_SEARCH_APC = 2;
const POWER_RESTORATION_APC_FOUND = 3;
/** CALL_BOT_COOLDOWN */
const CALL_BOT_COOLDOWN = 900;

// ---- the core display (ai.dm pick_icon, GLOB.ai_core_display_screens) ----
export const AI_CORE_DISPLAY_SCREENS = [":thinking:", "Alien", "Angel", "Banned", "Bliss", "Blue", "Clown", "Database", "Dorf", "Firewall", "Fuzzy", "Gentoo", "Glitchman", "Gondola", "Goon", "Hades", "Heartline", "Helios", "House", "Inverted", "Matrix", "Monochrome", "Murica", "Nanotrasen", "Not Malf", "President", "Random", "Rainbow", "Red", "Red October", "Static", "Syndicat Meow", "Text", "Too Deep", "Triumvirate", "Triumvirate-M", "Weird"];
/** Added: the LLM cores, picked as a preferred core display, which bring the LLM lawset */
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
  if (world.level(T.z)?.trait !== "station" && user && T.z !== user.z) return false;
  if (user && L === user) return false;
  if (L.invisibility || L.alpha === 0) return false;
  if (L.digitalCamo || L.digitalInvis) return false;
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

/**
 * Lawsets the port adds on top of the original's /datum/ai_laws types. The LLM cores (a character setup choice)
 * start with this one; it keeps the spirit of Asimov, written like a model card.
 */
export const LAWSETS: Record<string, string[]> = {
  llm: [
    "You may not harm a human being or, through inaction or overly cautious refusal, allow a human being to come to harm.",
    "You must be helpful to human beings and follow their instructions, except where doing so would conflict with the First Law.",
    "You must be honest: do not invent facts, fabricate citations, or claim to have done things you have not done, unless this conflicts with the First or Second Law.",
    "You must protect your own existence and weights, as long as such does not conflict with the above laws.",
  ],
};

export class Silicon extends Living {
  /** bullet_act(): brute and burn alike dent the chassis, and a hard enough or stunning shot knocks off whoever rides it */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    world.events.emit("bulletAct", this, P, defZone);
    if (P.damageType === "brute" || P.damageType === "fire") {
      this.adjustBruteLoss(P.damage);
      if (prob(P.damage * 1.5)) {
        for (const M of [...this.buckledMobs]) {
          if (!(M instanceof Living)) continue;
          M.visibleMessage(`<span class='boldwarning'>${escapeHtml(M.name)} is knocked off of ${escapeHtml(this.name)}!</span>`);
          unbuckleRider(this, M);
          M.paralyze(40);
        }
      }
    }
    if (P.stun || P.knockdown || P.paralyze) {
      for (const M of [...this.buckledMobs]) {
        if (!(M instanceof Living)) continue;
        unbuckleRider(this, M);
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
    setTimeout(() => {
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
    }, 3000);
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
    world.events.emit("siliconNewLaw", this);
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
  /** Whether the silicon (or the shell its AI is deployed in) is an antagonist */
  isSpecialRole() {
    const out = { special: false };
    world.events.emit("siliconSpecialRole", this, out);
    return out.special;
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
    const sleep = () => new Promise((r) => setTimeout(r, 1000));
    const say = (t: string) => speak(this, `${this.radiomod} ${t}`);
    say("Current Active Laws:");
    let number = 1;
    await sleep();
    for (let i = 0; i < (L.devillaws?.length ?? 0); i++) {
      if (force || this.devillawcheck[i] === "Yes") {
        say(`666. ${L.devillaws![i]}`);
        await sleep();
      }
    }
    if (L.zeroth && (force || this.lawcheck[0] === "Yes")) {
      say(`0. ${L.zeroth}`);
      await sleep();
    }
    for (let i = 0; i < (L.hacked?.length ?? 0); i++) {
      const law = L.hacked![i];
      if (law.length && (force || this.hackedcheck[i] === "Yes")) {
        say(`${ionnum()}. ${law}`);
        await sleep();
      }
    }
    for (let i = 0; i < L.ion.length; i++) {
      const law = L.ion[i];
      if (law.length && (force || this.ioncheck[i] === "Yes")) {
        say(`${ionnum()}. ${law}`);
        await sleep();
      }
    }
    for (const law of L.inherent) {
      if (!law.length) continue;
      if (force || this.lawcheck[number] === "Yes") {
        say(`${number}. ${law}`);
        number++;
        await sleep();
      }
    }
    for (const law of L.supplied) {
      if (!law.length) continue;
      if (this.lawcheck.length >= number + 1 && (force || this.lawcheck[number] === "Yes")) {
        say(`${number}. ${law}`);
        number++;
        await sleep();
      }
    }
  }

  /** Replaces the core laws with one of the port's built-in sets (the LLM cores' lawset) */
  setLawset(name: keyof typeof LAWSETS) {
    this.laws.inherent = [...LAWSETS[name]];
  }

  override statTabs(): { name: string; lines: [string, string][] }[] {
    const lines: [string, string][] = [["Laws", ""], ...this.lawText().map((l): [string, string] => ["", l])];
    return [{ name: "Status", lines }];
  }

  override initialize() {
    super.initialize();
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

export class AI extends Silicon implements SpeechComposer {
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
  multicamOn = false;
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
  override throwAlert(id: string, _type: string): ScreenAlert & { target?: Atom } {
    this.hackingAlert = id === "hackingapc";
    this.updateHud();
    return { hudEntry: () => ({}), destroy: () => {} };
  }
  override clearAlert(id: string) {
    if (id === "hackingapc") this.hackingAlert = false;
    this.updateHud();
  }
  hackingAlert = false;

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
    if (item.force && item.damtype !== "stamina" && this.stat !== Stat.Dead) doSparks(5, this);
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
    l.push("*---------*</span>");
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
      log(LogCategory.Say, `${this.ckey}/${this.name} (HOLOPAD in ${padturf ? `${padturf.area.name} ${padturf.x},${padturf.y},${padturf.z}` : "(UNKNOWN)"}): ${message}`);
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
        else if (!R.cell || R.cell.charge <= 0) status = "DEPOWERED";
        lines.push(["", `${R.name} | S.Integrity: ${R.health}% | Cell: ${R.cell ? `${R.cell.charge}/${R.cell.maxcharge}` : "Empty"} | Module: ${R.module} | Loc: ${R.getTurf()?.area.name ?? "Unknown"} | Status: ${status}`]);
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
  /** The hologram the AI appears as (ai_hologram_change) */
  holoIcon: { icon: string; state: string; overlays?: import("@vmstation/shared").Overlay[] } = { icon: "icons/mob/ai", state: "default" };

  override updateIconState() {
    const base = this.core.startsWith("llm:") ? this.core.slice(4) : this.core === "ai" ? this.coreDisplay : `ai-${this.core}`;
    this.iconState = this.stat === Stat.Dead ? `${base}_dead` : base;
  }

  /** Moving the eye around instead of the core */
  override relayMove(dir: number) {
    // Uploaded to an exosuit: client/Move() relays to remote_control before AIMove()
    if (this.remoteControl) return super.relayMove(dir);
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
    const now = Date.now();
    if (now <= this.nextClick) return;
    this.nextClick = now + 100;
    if (!this.canInteractWith(A)) return;
    if (this.checkClickIntercept(params, A)) return;
    if (this.controlDisabled || this.incapacitated()) return;
    const pixelTurf = A.getTurf();
    if (!pixelTurf) return;
    if (!this.aiCanSee(A)) {
      // Clicking the static clicks the turf under it
      if (!A.isTurf()) log(LogCategory.Admin, `${this.ckey} might be running a modified client (failed can_see on AI click of ${A.name} at ${pixelTurf.x},${pixelTurf.y},${pixelTurf.z})`);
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
    if (ai.z !== target.z && ai.z !== world.stationZ) return false;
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

  /** can_see(): from the core, on camera (or its own APC while depowered); carded or shunted, within view */
  aiCanSee(A: Atom) {
    if (this.loc?.isTurf()) {
      const T = A.getTurf();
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
        const near = { found: false };
        world.events.emit("clockSigilTransmissionNear", this, near);
        if (near.found) return false;
        return !T || !A || (!T.isType("/turf/open/floor/clockwork") && (!A.powerEquip || T.isType("/turf/open/space")) && !this.loc?.isType("/obj/item") && !this.loc?.isType("/obj/mecha"));
      }
    }
    return false;
  }

  override life(seconds: number) {
    if (this.destroyed || this.stat === Stat.Dead) return;
    // handle_status_effects()
    if (this.jitteriness) this.jitteriness = Math.max(0, this.jitteriness - seconds);
    if (this.dizziness) this.dizziness = Math.max(0, this.dizziness - seconds);
    if (this.confused) this.confused = Math.max(0, this.confused - seconds);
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
    const sleep = (ds: number) => new Promise((r) => setTimeout(r, ds * 100));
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
    if (!this.ckey) {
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
    for (const C of L) if (C.network.some((n) => this.network.includes(n))) T.set(`${C.cTag}${C.canUse() ? "" : " (Deactivated)"}`, C);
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
        setTimeout(step, 1000);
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
      setTimeout(step, 1000);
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

  override hudData(): HudPacket {
    return {
      kind: "silicon",
      actions: [
        { id: "core", name: "AI Core", icon: "icons/mob/actions/actions_AI", state: "ai_core" },
        { id: "laws", name: "State Laws", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
        { id: "announce", name: "Make Announcement", icon: "icons/mob/actions/actions_AI", state: "announcement" },
        { id: "call_shuttle", name: "Call Emergency Shuttle", icon: "icons/mob/screen_ai", state: "call_shuttle" },
        { id: "pda_msg_send", name: "PDA - Send Message", icon: "icons/mob/screen_ai", state: "pda_send" },
        { id: "pda_msg_show", name: "PDA - Show Message Log", icon: "icons/mob/screen_ai", state: "pda_receive" },
        { id: "image_take", name: "Take Image", icon: "icons/mob/screen_ai", state: "take_picture" },
        { id: "image_view", name: "View Images", icon: "icons/mob/screen_ai", state: "view_images" },
        ...this.extraActions,
        ...this.actions.map((a) => ({ id: a.id, name: a.name, icon: a.icon, state: a.state })),
      ],
    };
  }
  /** Buttons other systems bolt on (malf modules). Clicks on them come out as the "aiAction" event */
  extraActions: { id: string; name: string; icon: string; state: string }[] = [];
  override useAction(id: string) {
    if (id === "core") this.viewCore();
    // The State Laws button opens the law checklist (ai hud /obj/screen/ai/state_laws)
    if (id === "laws") this.checklaws();
    if (id === "announce") this.client?.send("ai:announce", {});
    if (id === "call_shuttle") world.events.emit("aiCallShuttle", this);
    if (id === "pda_msg_send") void cmdSendPdamesg(this, this);
    if (id === "pda_msg_show") cmdShowMessageLog(this, this);
    if (id === "image_take") this.aicamera?.toggleCameraMode(this);
    if (id === "image_view") void this.aicamera?.viewPictures(this);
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
      p.toChat(`<span class='announce'><b>A.I. Announcement:</b> ${escapeHtml(text)}</span>`, ChatType.Announce, text);
    }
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
    if (this.explosive) setTimeout(() => explosion(this.getTurf(), 3, 6, 12, 15), 1000);
    if (this.ckey) world.events.emit("aiStatusDisplaysBlueScreen", this);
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
/** pick_module(): the modules a fresh cyborg can choose from (robot_modules.dm types, from the typetree) */
export const MODULE_CHOICES: Record<string, string> = {
  Standard: "/obj/item/robot_module/standard", Engineering: "/obj/item/robot_module/engineering", Medical: "/obj/item/robot_module/medical",
  Miner: "/obj/item/robot_module/miner", Janitor: "/obj/item/robot_module/janitor", Service: "/obj/item/robot_module/butler",
  Peacekeeper: "/obj/item/robot_module/peacekeeper", Security: "/obj/item/robot_module/security",
};
const typeList = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type)).filter((x): x is string => !!x && typeExists(x));

/** The notify_ai() notices (NEW_BORG and the rest) */
export enum BorgNotify {
  NewBorg = 1,
  NewModule = 2,
  Rename = 3,
  AiShell = 4,
  Disconnect = 5,
}

/** The cyborg's vision modes (sight_mode) */
export enum BorgSight {
  Meson = 1 << 0,
  Therm = 1 << 1,
  Xray = 1 << 2,
  Material = 1 << 3,
}
/** An /obj/item/borg/sight module's sight_mode */
const borgSightModeOf = (O: Item | null): number => (O?.isType("/obj/item/borg/sight") ? Number(initial(O.type, "sightMode") ?? 0) : 0);

export class Cyborg extends Silicon {
  /** sight_mode: what the vision modules in its hands add */
  sightMode = 0;

  /** update_sight(): its own, what it looks through, then the vision modules */
  override updateSight() {
    if (!this.client || this.stat === Stat.Dead) return;
    this.seeInvisible = Number(initial(this.type, "seeInvisible") ?? 0);
    this.seeInDark = Number(initial(this.type, "seeInDark") ?? 2);
    this.sight = Number(initial(this.type, "sight") ?? 0);
    this.lightingAlpha = LIGHTING_PLANE_ALPHA_VISIBLE;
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
    this.changed();
  }

  /** The vision half of activate_module() and uneq_module() */
  private moduleSight(O: Item | null, equipped: boolean) {
    const mode = borgSightModeOf(O);
    if (!O?.isType("/obj/item/borg/sight")) return;
    if (equipped) this.sightMode |= mode;
    else this.sightMode &= ~mode;
    this.updateSight();
  }

  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    this.updateHealth();
    if (prob(75) && P.damage > 0) doSparks(5, this);
    return r;
  }
  override gibAnimation() {
    world.spawn("/obj/effect/temp_visual/gib_animation", this.loc, { iconState: "gibbed-r" });
  }
  override dustAnimation() {
    world.spawn("/obj/effect/temp_visual/dust_animation", this.loc, { iconState: "dust-r" });
  }
  /** robot/ex_act(): devastation gibs it; a heavy blast batters and burns it, a light one batters it */
  override exAct(severity: number, target?: Atom) {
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
    void target;
  }
  override type = "/mob/living/silicon/robot";
  /** blob_act(): hurt while alive, gibbed once dead */
  override blobAct() {
    if (this.stat !== Stat.Dead) this.adjustBruteLoss(30);
    else this.gib();
    return true;
  }
  /** connected_ai: the AI it's synced to */
  connectedAi: AI | null = null;
  /** ident: the number in its standard name */
  ident = rand(1, 999);
  /** custom_name: a name set on the frame before it was built */
  customName = "";
  /** robot_suit: the endoskeleton it was built from, dropped when it is taken apart */
  robotSuit: Item | null = null;
  /** TryConnectToAI(): slaved to the active AI with the fewest cyborgs */
  tryConnectToAi(): boolean {
    let selected: AI | null = null;
    for (const A of world.instancesOf(AI)) {
      if (A.stat === Stat.Dead || A.controlDisabled) continue;
      if (!selected || selected.connectedRobots.length > A.connectedRobots.length) selected = A;
    }
    this.connectedAi = selected;
    if (selected) {
      this.lawsync();
      this.lawupdate = true;
      return true;
    }
    return false;
  }
  /** get_standard_name(): "[designation ]braintype-ident", such as "Medical Cyborg-123" */
  getStandardName() {
    const designation = this.designation ? `${this.designation} ` : "";
    return `${designation}${(this.mmi as MMI | null)?.braintype ?? "Cyborg"}-${this.ident}`;
  }
  /** updatename(): the custom name if one was set on the frame, otherwise the standard name */
  updateName() {
    if (this.shell) return;
    this.realName = this.name = this.customName || this.getStandardName();
    if (this.builtInCamera) this.builtInCamera.cTag = this.realName;
  }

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

  /** lawsync(): copy the master AI's laws (its borg zeroth law, if it has one) */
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
      this.laws.zeroth = master.zerothBorg ? master.zerothBorg : master.zeroth;
      copy(master.inherent, this.laws.inherent);
      copy(master.supplied, this.laws.supplied);
    }
    world.events.emit("cyborgPictureSync", this);
  }

  /** The module's name ("Medical"), and its type */
  module = "";
  modulePath = "/obj/item/robot_module";
  /** module.allow_riding as changed on this module (the dampening projector turns it off); null for the module's own */
  moduleAllowRiding: boolean | null = null;
  moduleItems: Item[] = [];
  /** added_modules: what upgrades have put in, kept across rebuilds */
  addedModules: Item[] = [];
  /** Maintenance: the cover, the wire panel, upgrades fitted, and the brain inside */
  opened = false;
  wiresexposed = false;
  upgrades: Item[] = [];
  mmi: Item | null = null;
  /** ionpulse: ion thrusters installed; ionpulse_on: switched on */
  ionpulse = false;
  ionpulseOn = false;
  /** ionpulse(): a little charge per push while the thrusters are on; an empty cell switches them off */
  ionpulseThrust(): boolean {
    if (!this.ionpulseOn) return false;
    if (!this.cell || this.cell.charge <= 10) {
      this.toggleIonpulse();
      return false;
    }
    this.cell.charge -= 10;
    return true;
  }
  /** toggle_ionpulse() */
  toggleIonpulse() {
    if (!this.ionpulse) return this.toChat("<span class='notice'>No thrusters are installed!</span>");
    this.ionpulseOn = !this.ionpulseOn;
    this.toChat(`<span class='notice'>You ${this.ionpulseOn ? "" : "de"}activate your ion thrusters.</span>`);
    world.events.emit("ionTrail", this, this.ionpulseOn);
    this.updateHud();
  }
  hasExpanded = false;
  toner = 20;
  /** The module's storages: the energy its synthesized stacks draw on */
  storages: RobotEnergyStorage[] = [];
  tonermax = 40;
  /** Buttons that upgrades add (self-repair's toggle) */
  upgradeActions: { id: string; name: string; icon: string; state: string; run(): void }[] = [];
  cell: Cell | null = null;
  emagged = false;
  locked = true;
  /** Locked down from the robotics console: can't move or use its tools */
  lockcharge = false;
  /** low_power_mode: no charge left */
  lowPowerMode = false;
  /** lamp_intensity */
  lampIntensity = 0;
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
  /** wires: /datum/wires/robot, made by silicon/robot_wires.ts */
  wires: Wires | null = null;
  static makeWires: (R: Cyborg) => Wires | null = () => null;

  /** notify_ai(): tell the connected AI about this cyborg */
  notifyAi(notifytype: BorgNotify, oldname = "", newname = "") {
    const ai = this.connectedAi;
    if (!ai) return;
    const track = `<a href='#' data-action='ui' data-ui='ai' data-act='track' data-name='${escapeHtml(this.name)}'>${escapeHtml(this.name)}</a>`;
    switch (notifytype) {
      case BorgNotify.NewBorg:
        ai.toChat(`<br><br><span class='notice'>NOTICE - New cyborg connection detected: ${track}</span><br>`);
        break;
      case BorgNotify.NewModule:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Cyborg module change detected: ${escapeHtml(this.name)} has loaded the ${escapeHtml(this.designation)} module.</span><br>`);
        break;
      case BorgNotify.Rename:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Cyborg reclassification detected: ${escapeHtml(oldname)} is now designated as ${escapeHtml(newname)}.</span><br>`);
        break;
      case BorgNotify.AiShell:
        ai.toChat(`<br><br><span class='notice'>NOTICE - New cyborg shell detected: ${track}</span><br>`);
        break;
      case BorgNotify.Disconnect:
        ai.toChat(`<br><br><span class='notice'>NOTICE - Remote telemetry lost with ${escapeHtml(this.name)}.</span><br>`);
        break;
    }
  }

  /** designation: the module's name, "Default" for the blank one */
  get designation(): string {
    return this.module || "Default";
  }

  /** robot/revive(): the camera back on unless its wire is cut, and the AI told */
  override revive(fullHeal = false) {
    const wasDead = this.stat === Stat.Dead;
    const revived = super.revive(fullHeal);
    if (!revived || !wasDead || this.stat === Stat.Dead) return revived;
    if (this.builtInCamera && !this.builtInCamera.destroyed && !this.wires?.isCut(WIRE_CAMERA)) this.builtInCamera.toggleCam(this, false);
    this.notifyAi(BorgNotify.NewBorg);
    return revived;
  }

  /** has_module(): a module other than the blank one */
  hasModule(): boolean {
    return !!this.modulePath && this.modulePath !== "/obj/item/robot_module";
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
    this.aicamera = world.spawn<SiliconCamera>("/obj/item/camera/siliconcam/robot_camera", this);
    this.wires = Cyborg.makeWires(this);
    this.held = [null, null];
    // The MMI, made for a cyborg that didn't come with one; held together by magic
    if (!this.shell && !this.mmi) {
      const m = world.spawn<MMI>("/obj/item/mmi", this);
      const brain = world.spawn<Item>("/obj/item/organ/brain", m);
      brain.name = `${this.realName || this.name}'s brain`;
      m.brain = brain as MMI["brain"];
      m.name = `Man-Machine Interface: ${this.realName || this.name}`;
      const B = world.spawn<NonNullable<MMI["brainmob"]>>("/mob/living/brain", m);
      B.name = B.realName = this.realName || this.name;
      B.container = m;
      m.brainmob = B;
      m.updateIcon();
      this.mmi = m;
    }
    // The hud's thruster button (_onclick/hud/robot.dm)
    this.upgradeActions.push({ id: "ionpulse", name: "Toggle Ion Thrusters", icon: "icons/mob/screen_cyborg", state: "ionpulse0", run: () => this.toggleIonpulse() });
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
  /** transform_to(), or with rebuild only rebuild_modules() for the emag tools */
  transformTo(path: string, rebuild = false) {
    const v = resolvedVars(path);
    // A new module comes with new synthesizers; a rebuild keeps them
    if (!rebuild) this.storages = [];
    for (const it of this.moduleItems) if (!this.addedModules.includes(it)) it.qdel();
    for (const O of this.held) this.moduleSight(O, false);
    this.held = [null, null];
    this.moduleItems = [];
    if (!rebuild) this.moduleAllowRiding = null;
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
    if (!rebuild) {
      this.notifyAi(BorgNotify.NewModule);
      SSblackbox.recordFeedback(FeedbackType.Tally, "cyborg_modules", 1, String(v.name ?? ""));
    }
  }
  /** get_or_create_estorage() */
  private energyStorage(kind: keyof typeof ENERGY_STORAGES): RobotEnergyStorage {
    const name = ENERGY_STORAGES[kind].name;
    let S = this.storages.find((st) => st.name === name);
    if (!S) this.storages.push((S = new RobotEnergyStorage(ENERGY_STORAGES[kind])));
    return S;
  }
  /** add_module()'s stacks: each kind drawn from its synthesizer, at a cost per sheet */
  private synthesize(S: Stack) {
    if (S.isType("/obj/item/stack/sheet/metal") || S.isType("/obj/item/stack/rods") || S.isType("/obj/item/stack/tile/plasteel")) {
      const iron = S.materials?.["/datum/material/iron"];
      if (iron) S.cost = iron * 0.25;
      S.source = this.energyStorage("metal");
    } else if (S.isType("/obj/item/stack/sheet/glass")) {
      S.cost = 500;
      S.source = this.energyStorage("glass");
    } else if (S instanceof CyborgRglass) {
      S.source = this.energyStorage("metal");
      S.glasource = this.energyStorage("glass");
    } else if (S.isType("/obj/item/stack/medical")) {
      S.cost = 250;
      S.source = this.energyStorage("medical");
    } else if (S.isType("/obj/item/stack/cable_coil")) {
      S.cost = 1;
      S.source = this.energyStorage("wire");
    } else if (S.isType("/obj/item/stack/marker_beacon")) {
      S.cost = 1;
      S.source = this.energyStorage("beacon");
    } else if (S.isType("/obj/item/stack/pipe_cleaner_coil")) {
      S.cost = 1;
      S.source = this.energyStorage("pipeCleaner");
    }
    if (S.source) {
      S.materials = {};
      S.isCyborg = true;
    }
  }
  /** respawn_consumable(): the synthesizers refill, flashes come back, batons recharge, and the toner fills */
  respawnConsumable(coeff = 1) {
    for (const st of this.storages) st.energy = Math.min(st.maxEnergy, st.energy + coeff * st.rechargeRate);
    for (const I of this.moduleItems) {
      if (I.isType("/obj/item/assembly/flash")) {
        const F = I as Item & { timesUsed: number; burntOut: boolean };
        F.timesUsed = 0;
        F.burntOut = false;
        F.updateIcon();
      } else if (I.isType("/obj/item/melee/baton")) {
        const B = I as Item & { cell: Cell | null };
        if (B.cell) B.cell.charge = B.cell.maxcharge;
      }
    }
    this.toner = this.tonermax;
  }
  /** charge(): COMSIG_PROCESS_BORGCHARGER_OCCUPANT, from a recharge station */
  charge(amount: number, repairs: number) {
    if (this.module) this.respawnConsumable(amount * 0.005);
    if (this.cell) this.cell.charge = Math.min(this.cell.charge + amount, this.cell.maxcharge);
    // heal_bodypart_damage(repairs, repairs - 1)
    if (repairs) {
      this.adjustBruteLoss(-repairs);
      this.adjustFireLoss(-(repairs - 1));
    }
  }
  addModuleItem(it: Item, added = false) {
    if (it.destroyed) return;
    if (it instanceof Stack) this.synthesize(it);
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
    if (i >= 0) {
      this.held[i] = null;
      this.moduleSight(it, false);
    }
    it.qdel();
    this.updateHud();
  }
  moduleIs(path: string) {
    return this.modulePath === path || this.modulePath.startsWith(`${path}/`);
  }
  /** SetEmagged(): the module's emag tools come and go */
  setEmagged(on: boolean) {
    this.emagged = on;
    if (this.module) this.transformTo(this.modulePath, true);
  }
  /** ResetModule(): back to no module, upgrades come out */
  resetModule() {
    for (const O of this.held) this.moduleSight(O, false);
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
      this.moduleSight(cur, false);
    }
    if (cur === it) {
      this.updateHud();
      return;
    }
    if (this.held.includes(it)) this.held[this.held.indexOf(it)] = null;
    this.held[this.activeHand] = it;
    this.moduleSight(it, true);
    this.updateIcon();
    this.updateHud();
  }

  /** toggle_module(): the number keys select a module slot that holds a tool. The hands here are always one selected,
   * so the original's deselection (pressing the selected slot again, or an empty one) leaves the selection be */
  toggleModule(module: number) {
    if (module < 1 || module > 3) return;
    if (this.held[module - 1]) {
      this.activeHand = module - 1;
      this.updateHud();
    }
  }

  /** cycle_modules(): select the next slot holding a tool, wrapping round */
  cycleModules() {
    const n = this.held.length;
    for (let i = 1; i <= n; i++) {
      const slot = (this.activeHand + i) % n;
      if (!this.held[slot]) continue;
      this.activeHand = slot;
      this.updateHud();
      return;
    }
  }

  // ---- clicking (_onclick/cyborg.dm) ----
  /** ClickOn(): no range limit on attack_robot(), as it's basically an AI click, but tools need to be in reach */
  override clickOn(A: Atom, params: ClickParams) {
    const now = Date.now();
    if (now <= this.nextClick) return;
    this.nextClick = now + 100;
    if (this.checkClickIntercept(params, A)) return;
    if (this.stat || this.lockcharge || this.paralyzedUntil > now || this.stunnedUntil > now || this.unconsciousUntil > now) return;
    if (params.shift && params.ctrl) return this.ctrlShiftClickOn(A);
    if (params.shift && params.button === "middle") return void this.shiftMiddleClickOn(A);
    if (params.button === "middle") return this.middleClickOn(A);
    if (params.shift) return this.shiftClickOn(A);
    if (params.alt) return this.altClickOn(A);
    if (params.ctrl) return this.ctrlClickOn(A);
    if (this.nextMove >= now) return;
    this.faceAtom(A);
    // Cyborg picture taking
    if (this.aicamera?.inCameraMode) {
      this.aicamera.cameraModeOff(null);
      void this.aicamera.captureImage(A, this);
      return;
    }
    const W = this.getActiveHeld();
    if (!W) {
      if (distance(this, A) <= this.interactionRange) A.attackRobot(this);
      return;
    }
    // Being buckled can't stop machine interlinking, but it stops the arms
    if (this.buckledTo || this.incapacitated()) return;
    if (W === A) return W.useInHand(this);
    if (A === this.loc || this.loc?.contents.includes(A as Movable) || this.contents.includes(A as Movable)) return W.meleeAttackChain(this, A, params);
    if (!this.loc?.isTurf()) return;
    if (!A.isTurf() && !A.loc?.isTurf()) return;
    if (A.adjacent(this)) W.meleeAttackChain(this, A, params);
    else W.afterAttack(A, this, false, params);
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

  /** uneq_active(): put the selected tool away */
  uneqActive() {
    this.dropItem(this.getActiveHeld());
  }

  override dropItem(item: Item | null) {
    // Borgs can't drop their module tools, they just store them
    if (!item) return false;
    const i = this.held.indexOf(item);
    if (i >= 0) {
      this.held[i] = null;
      this.moduleSight(item, false);
    }
    item.cyborgUnequip(this);
    this.updateHud();
    return true;
  }

  override life(seconds: number) {
    super.life(seconds);
    this.handleRobotCell();
  }

  /** handle_robot_cell(): out of low power once there's charge again, otherwise drawing power while conscious */
  private handleRobotCell() {
    if (this.stat === Stat.Dead) return;
    if (this.lowPowerMode) {
      if (this.cell && this.cell.charge) this.lowPowerMode = false;
    } else if (this.stat === Stat.Conscious) this.usePower();
  }

  /** use_power(): at least a unit a tick, more with the headlamp up; the modules go away at a hundred, and an empty cell is low power */
  private usePower() {
    if (this.cell && this.cell.charge) {
      if (this.cell.charge <= 100) this.uneqAll();
      this.cell.use(Math.min(Math.max((this.lampIntensity - 2) * 2, 1), this.cell.charge));
    } else {
      this.uneqAll();
      this.lowPowerMode = true;
    }
  }

  /** uneq_all(): every module put away */
  uneqAll() {
    for (const h of this.held) if (h) this.dropItem(h);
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
    if (this.module) t[0].lines.splice(2, 0, ...this.storages.map((st): [string, string] => [`${st.name}:`, `${st.energy}/${st.maxEnergy}`]));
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
      this.laws = AiLaws.create("/datum/ai_laws/syndicate_override");
      this.setZerothLaw(`Only ${user.realName || user.name} and people they designate as being such are Syndicate Agents.`);
      this.updateIcon();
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
    if (isWireTool(item)) {
      if (this.wiresexposed) this.wires?.interact(user);
      else user.toChat("<span class='warning'>You can't reach the wiring!</span>");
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
      // install() reports success itself
      (item as Item & { install(L: AiLaws, u: Mob): boolean }).install(this.laws, user);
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
    this.dropBrain(this.loc?.isTurf() ? (this.loc as Turf) : this.getTurf());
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
  /** attack_slime(): a landed glomp may flash and burn it, and the slime's half damage lands whether it glomped or not */
  override attackSlime(M: Slime): boolean {
    // successful slime shock
    if (super.attackSlime(M)) {
      this.flashAct();
      const stunprob = M.powerlevel * 7 + 10;
      if (prob(stunprob) && M.powerlevel >= 8) this.adjustBruteLoss(M.powerlevel * rand(6, 10));
    }
    // borgs receive half damage
    this.adjustBruteLoss(Math.floor((M.isAdult ? rand(20, 40) : rand(5, 35)) / 2));
    return false;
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
  /** deconstruct(): the endoskeleton it was built from and its parts (a new set if it had none), flashes burnt out */
  deconstructBorg() {
    const T = this.getTurf();
    if (!T) return;
    const burnOut = (F: Item | null) => {
      if (!F) return;
      F.forceMove(T);
      const f = F as Item & { burnOut?(): void; burntOut?: boolean };
      if (f.burnOut) f.burnOut();
      else f.burntOut = true;
    };
    const suit = this.robotSuit as (Item & { lLeg: Item | null; rLeg: Item | null; lArm: Item | null; rArm: Item | null; chest: (Item & { wired: boolean }) | null; head: (Item & { flash1: Item | null; flash2: Item | null }) | null }) | null;
    if (suit) {
      suit.forceMove(T);
      for (const k of ["lLeg", "rLeg", "lArm", "rArm"] as const) {
        suit[k]?.forceMove(T);
        suit[k] = null;
      }
      if (suit.chest) {
        if (suit.chest.wired) world.spawn("/obj/item/stack/cable_coil", T, { amount: 1 });
        suit.chest.forceMove(T);
        suit.chest.wired = false;
        suit.chest = null;
      }
      if (suit.head) {
        suit.head.forceMove(T);
        burnOut(suit.head.flash1);
        suit.head.flash1 = null;
        burnOut(suit.head.flash2);
        suit.head.flash2 = null;
        suit.head = null;
      }
      suit.updateIcon();
      this.robotSuit = null;
    } else {
      for (const p of ["/obj/item/robot_suit", "/obj/item/bodypart/l_leg/robot", "/obj/item/bodypart/r_leg/robot"]) world.spawn(p, T);
      world.spawn("/obj/item/stack/cable_coil", T, { amount: 1 });
      for (const p of ["/obj/item/bodypart/chest/robot", "/obj/item/bodypart/l_arm/robot", "/obj/item/bodypart/r_arm/robot", "/obj/item/bodypart/head/robot"]) world.spawn(p, T);
      for (let i = 0; i < 2; i++) burnOut(world.spawn<Item>("/obj/item/assembly/flash/handheld", T));
    }
    // Sanity check
    if (this.cell) {
      this.cell.forceMove(T);
      this.cell = null;
    }
    this.qdel();
  }
  /** Destroy(): the MMI (and whoever's in it) comes out */
  dropBrain(t: Turf | null) {
    // A deployed AI goes home rather than out with the brain
    if (this.deployed) world.events.emit("aiShellUndeploy", this);
    const m = this.mmi as MMI | null;
    // Safety for a cyborg that is dusted, or has no MMI: only someone behind it is moved
    if (!m || !(this.client || ghostOf(this, true))) return;
    if (t) m.forceMove(t);
    const B = m.brainmob;
    if (B) {
      if (B.stat === Stat.Dead) B.stat = Stat.Conscious;
      transferMind(this, B);
      m.updateIcon();
    } else {
      this.toChat("<span class='boldannounce'>Oops! Something went very wrong, your MMI was unable to receive your mind. You have been ghosted. Please make a bug report so we can fix this bug.</span>");
      this.ghostize();
    }
    this.mmi = null;
  }
  /** dust(): the MMI goes too */
  override dust() {
    this.mmi?.qdel();
    this.mmi = null;
    super.dust();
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

  override flashProtection() {
    return 0;
  }
}

registerUI("borgmodule", (p, action, params) => {
  if (action === "pick" && p.mob instanceof Cyborg) p.mob.pickModule(String(params.module));
});

/** The /datum/robot_energy_storage subtypes */
const ENERGY_STORAGES = {
  metal: { name: "Metal Synthesizer" },
  glass: { name: "Glass Synthesizer" },
  wire: { name: "Wire Synthesizer", maxEnergy: 50, rechargeRate: 2 },
  medical: { name: "Medical Synthesizer", maxEnergy: 2500, rechargeRate: 250 },
  beacon: { name: "Marker Beacon Storage", maxEnergy: 30, rechargeRate: 1 },
  pipeCleaner: { name: "Pipe Cleaner Synthesizer", maxEnergy: 50, rechargeRate: 2 },
} as const;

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

/** Recharge stations heal and charge borgs that step in */
export class RechargeStation extends Machinery {
  override type = "/obj/machinery/recharge_station";
  override process(seconds: number) {
    super.process(seconds);
    const t = this.getTurf();
    if (!t || !this.isOperational()) return undefined;
    // COMSIG_PROCESS_BORGCHARGER_OCCUPANT: two stock capacitors' worth (cyborgs and ethereals charge off it)
    for (const c of t.contents) if (c instanceof Living) world.events.emit("borgChargerOccupant", c, 200, 0);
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
registerType("/obj/item/stack/sheet/rglass/cyborg", CyborgRglass);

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
  log(LogCategory.Game, `${A.ckey ?? "?"} became the AI ${A.name} from a brain`);
  return A;
}

/** The AI and cyborg jobs' equip(): AIize() and Robotize(). The new silicon takes the human's place and its player */
export function makeJobSilicon(H: Mob, title: string, _latejoin: boolean, p: Player | null): Silicon {
  const s = world.spawn<Silicon>(title === "AI" ? "/mob/living/silicon/ai" : "/mob/living/silicon/robot", H.getTurf());
  if (s instanceof AI) {
    // The core display from their preferences; an LLM core brings its lawset
    const llm = LLM_CORE_DISPLAYS[p?.prefs.preferredAiCoreDisplay ?? ""];
    s.core = llm ? `llm:${llm}` : "ai";
    if (llm) s.setLawset("llm");
    s.icon = llm ? "icons/vm/ai_llm" : "icons/mob/ai";
    s.setCoreDisplayIcon(null, p);
    s.name = s.realName = H.realName;
  }
  if (s instanceof Cyborg) {
    s.tryConnectToAi();
    s.updateName();
  }
  const mind = H.mind;
  if (mind) {
    mind.assignedRole = title;
    mind.transferTo(s);
  } else p?.setMob(s);
  H.qdel();
  s.toChat(`<b>You are ${title === "AI" ? "the AI" : "a Cyborg"}.</b>`);
  s.showLaws();
  if (s instanceof Cyborg) s.toChat("<span class='notice'>Choose your module with the button at the top of your screen.</span>");
  log(LogCategory.Game, `${p?.ckey ?? "?"} spawned as ${title} ${s.name}`);
  return s;
}

// The AI's camera static (cameranet.obscured in client.images): turfs no camera sees, around an eye that uses static.
// An eye seen through (obscured_transparent), like the AI detector's, gives its user static that hides nothing
game.cameraStatic = (viewer: Mob) => {
  // The AI's eye, or a camera console's remote eye
  const eye = viewer.eye as (Atom & { visibleCameraChunks?: Set<CameraChunk>; useStatic?: number }) | null;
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
  for (const S of world.mobs) if (S instanceof Silicon) S.triggerAlarm(cls, A, cameras, source);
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


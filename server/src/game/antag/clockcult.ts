// The clockwork cult: servants of Ratvar, the Clockwork Justiciar. Ported from game/gamemodes/clock_cult and
// modules/antagonists/clockcult (2019). This file holds the shared state and helpers (power, Ratvarian, the
// Hierophant Network, who serves), the servant datum, Reebe, the Ark, Ratvar himself and the game mode.
// The slab and its scripture live in clock_slab.ts, the sigils and small items in clock_sigils.ts.
//
// Credit where due (from the original file): VelardAmakar, SkowronX, FuryMcFlurry and PJB3005 from /vg/ for the
// design, assets and the first attempt; Xhuis and ChangelingRain from /tg/ for the mode and its upkeep.
import type { Countdown } from "../effects/countdown";
import { Fullscreen } from "../../engine/fullscreen";
import type { ArmorType, Obj } from "../../engine/obj";
import type { Mecha } from "../mecha/mecha";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import type { Level } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists, defineType } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Living, registerScreenAlert } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon, AI, Cyborg, POWER_REQ_CLOCKCULT, POWER_REQ_ALL } from "../mobs/silicon";
import { AntagDatum, AntagTeam, allAntags, allTeams, registerAntag } from "./antag";
import { SpecialRole } from "./roles";
import { keyName } from "../investigate";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { registerUI } from "../ui";
import { speak } from "../speech";
import { SSshuttle } from "../shuttle/emergency";
import { SSticker } from "../ticker";
import { messageAdminsHtml, priorityAnnounce, setSecurityLevel } from "../announce";
import { equipOutfit, landmarks } from "../jobs";
import { ACCESS } from "../access";
import { Effect, doSparks } from "../effects/effects";
import { explosion } from "../explosion";
import { Paper } from "../items/paperwork";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { flashColor, gibberish, pick, prob, pTheir, rand, timeText } from "../util";
import { Trait } from "../../engine/traits";
import { isCultist } from "./cult";
import { cultNarsie } from "./narsie";
import { mindOf, type Mind } from "../mind";
import { mindswapResistantRoles } from "../spells/wizard_spells";
import { CARDINALS } from "@vmstation/shared";
import { Airlock } from "../machinery/airlock";

const e = escapeHtml;

// ---- __DEFINES/clockcult.dm ----
export const BELLIGERENT_EYE = "belligerent_eye";
export const VANGUARD_COGWHEEL = "vanguard_cogwheel";
export const GEIS_CAPACITOR = "geis_capacitor";
export const REPLICANT_ALLOY = "replicant_alloy";
export const HIEROPHANT_ANSIBLE = "hierophant_ansible";
export const MAX_CLOCKWORK_POWER = 50000;
export const SCRIPT_UNLOCK_THRESHOLD = 25000;
export const APPLICATION_UNLOCK_THRESHOLD = 40000;
export const ABSCOND_ABDUCTION_COST = 95;
export const MIN_CLOCKCULT_POWER = 25;
export const CLOCKCULT_POWER_UNIT = MIN_CLOCKCULT_POWER * 100;
export const POWER_STANDARD = CLOCKCULT_POWER_UNIT * 0.2;
export const POWER_FLOOR = CLOCKCULT_POWER_UNIT * 0.1;
export const POWER_WALL_MINUS_FLOOR = CLOCKCULT_POWER_UNIT * 0.4;
export const POWER_GEAR = CLOCKCULT_POWER_UNIT * 0.3;
export const POWER_WALL_TOTAL = POWER_WALL_MINUS_FLOOR + POWER_FLOOR;
export const POWER_ROD = CLOCKCULT_POWER_UNIT * 0.01;
export const POWER_METAL = CLOCKCULT_POWER_UNIT * 0.02;
export const POWER_PLASTEEL = CLOCKCULT_POWER_UNIT * 0.05;
const GATEWAY_SUMMON_RATE = 1;
const GATEWAY_REEBE_FOUND = 240;
const GATEWAY_RATVAR_COMING = 480;
const GATEWAY_RATVAR_ARRIVAL = 600;
export const CLOCKCULT_OBJECTIVE = "Construct the Ark of the Clockwork Justicar and free Ratvar.";
export const SIGIL_ACCESS_RANGE = 2;
export const OCULAR_WARDEN_EXCLUSION_RANGE = 3;
export const CLOCKWORK_ARMOR_COOLDOWN = 1800;
export const RATVARIAN_SPEAR_COOLDOWN = 300;
const ARK_SCREAM_COOLDOWN = 600;
const ARK_GRACE_PERIOD = 300;
export const SCRIPTURE_DRIVER = "Driver";
export const SCRIPTURE_SCRIPT = "Script";
export const SCRIPTURE_APPLICATION = "Application";

/** The GLOB vars */
export const clockState = {
  power: 0,
  vitality: 0,
  constructionValue: 0,
  servantsActive: false,
  ratvarApproaches: false,
  ratvarAwakens: 0,
  gatewayActivated: false,
  /** The round is a clockwork cult round */
  modeActive: false,
  scriptUnlocked: false,
  applicationUnlocked: false,
  ark: null as Ark | null,
  reebeZ: 0,
  /** GLOB.servant_spawns and GLOB.city_of_cogs_spawns */
  servantSpawns: [] as Turf[],
  cogsSpawns: [] as Turf[],
  /** GLOB.scripture_states, for the unlock chime */
  scriptureStates: { [SCRIPTURE_DRIVER]: true, [SCRIPTURE_SCRIPT]: false, [SCRIPTURE_APPLICATION]: false } as Record<string, boolean>,
  eminence: null as Mob | null,
};
/** GLOB.all_clockwork_objects */
export const clockObjects = new Set<Atom>();

// ---- the component spans and colours (component_helpers.dm) ----
export function componentSpan(id?: string) {
  return ({ [BELLIGERENT_EYE]: "neovgre", [VANGUARD_COGWHEEL]: "inathneq", [GEIS_CAPACITOR]: "sevtug", [REPLICANT_ALLOY]: "nezbere", [HIEROPHANT_ANSIBLE]: "nzcrentr" } as Record<string, string>)[id ?? ""] ?? "brass";
}
export function componentColor(id?: string) {
  return ({ [BELLIGERENT_EYE]: "#6E001A", [VANGUARD_COGWHEEL]: "#1E8CE1", [GEIS_CAPACITOR]: "#AF0AAF", [REPLICANT_ALLOY]: "#42474D", [HIEROPHANT_ANSIBLE]: "#DAAA18" } as Record<string, string>)[id ?? ""] ?? "#BE8700";
}
export function componentColorBright(id?: string) {
  return id === BELLIGERENT_EYE ? "#880020" : id === REPLICANT_ALLOY ? "#5A6068" : componentColor(id);
}

/** DisplayPower(): watts with a sensible unit */
export function displayPower(w: number) {
  if (!Number.isFinite(w)) return "INFINITE W";
  if (w < 1000) return `${Math.round(w * 10) / 10} W`;
  if (w < 1_000_000) return `${Math.round(w / 100) / 10} kW`;
  return `${Math.round(w / 100_000) / 10} MW`;
}

// ---- power (power_helpers.dm) ----
/** get_clockwork_power(): with an amount, whether there's that much */
export function getClockworkPower(amount?: number): number | boolean {
  return amount ? clockState.power >= amount : clockState.power;
}
export function hasClockworkPower(amount: number) {
  return clockState.power >= amount;
}
/** adjust_clockwork_power(): the Herald's Beacon makes everything cost less, and Ratvar makes it infinite */
export function adjustClockworkPower(amount: number) {
  if (clockState.ratvarApproaches) amount *= 0.75;
  clockState.power = clockState.ratvarAwakens ? Infinity : Math.max(0, Math.min(MAX_CLOCKWORK_POWER, clockState.power + amount));
  world.events.emit("clockPowerChanged");
  let unlock = "";
  if (clockState.power >= SCRIPT_UNLOCK_THRESHOLD && !clockState.scriptUnlocked) {
    clockState.scriptUnlocked = true;
    unlock = "<span class='large_brass bold'>The Ark swells as a key power threshold is reached. Script scriptures are now available.</span>";
  }
  if (clockState.power >= APPLICATION_UNLOCK_THRESHOLD && !clockState.applicationUnlocked) {
    clockState.applicationUnlocked = true;
    unlock = "<span class='large_brass bold'>The Ark surges as a key power threshold is reached. Application scriptures are now available.</span>";
  }
  if (unlock && clockState.servantsActive) hierophantMessage(unlock);
  scriptureUnlockAlert();
  return true;
}
/** can_access_clockwork_power(): a sigil of transmission within five tiles */
export function canAccessClockworkPower(from: Atom, amount = 0) {
  if (amount && !hasClockworkPower(amount)) return false;
  if (clockState.ratvarAwakens) return true;
  const t = from.getTurf();
  if (!t) return false;
  for (const turf of world.turfsInRange(t, 5)) if (turf.contents.some((c) => c.isType("/obj/effect/clockwork/sigil/transmission"))) return true;
  return false;
}
/** change_construction_value(): only once the round is going */
export function changeConstructionValue(amount: number) {
  if (SSticker.phase !== "playing") return;
  clockState.constructionValue = Math.max(0, clockState.constructionValue + amount);
}

// ---- scripture tiers (scripture_checks.dm) ----
export function scriptureUnlocked(tier: string) {
  if (tier === SCRIPTURE_DRIVER) return true;
  if (tier === SCRIPTURE_SCRIPT) return clockState.scriptUnlocked;
  if (tier === SCRIPTURE_APPLICATION) return clockState.applicationUnlocked;
  return false;
}
/** scripture_unlock_alert(): a chime for every servant (and ghost) when a tier changes */
export function scriptureUnlockAlert() {
  const states = clockState.scriptureStates;
  let changed = false;
  for (const tier of [SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION]) {
    const now = scriptureUnlocked(tier);
    if (states[tier] !== now) {
      states[tier] = now;
      changed = true;
    }
  }
  if (!changed || !clockState.servantsActive) return;
  world.events.emit("clockScriptureChanged");
  for (const p of world.players) if (p.mob && (isServant(p.mob) || p.mob instanceof Observer)) p.playSoundLocal({ file: "sound/magic/clockwork/scripture_tier_up.ogg", volume: 50 });
}

// ---- the Ratvarian language (ratvarian_language.dm): rot13 with flourishes ----
function rot13(s: string) {
  return s.replace(/[a-z]/gi, (c) => {
    const base = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });
}
function addRatvarianRegex(t: string) {
  return t
    .replace(/(\w)\s([oO][fF])/g, "$1-$2")
    .replace(/([gG][uU])([aA])/g, "$1-$2")
    .replace(/([tT][hH]\w)(\w)/g, "$1`$2")
    .replace(/([tT][iI])(\w)/g, "$1`$2")
    .replace(/(\w)([eE][tT])/g, "$1-$2")
    .replace(/([tT][eE])(\w)/g, "$1-$2")
    .replace(/(\w)\s([aA][nN][dD])(\W)/g, "$1-$2$3")
    .replace(/(\W)([aA][nN][dD])\s(\w)/g, "$1$2-$3")
    .replace(/(\s)([tT][oO])\s(\w)/g, "$1$2-$3")
    .replace(/(\s)([mM][yY])\s(\w)/g, "$1$2-$3");
}
function removeRatvarianRegex(t: string) {
  return t
    .replace(/([gG][uU])-([aA])/g, "$1$2")
    .replace(/(\w)-([aA][nN][dD])/g, "$1 $2")
    .replace(/([aA][nN][dD])-(\w)/g, "$1 $2")
    .replace(/([tTmM][oOyY])-/g, "$1 ")
    .replace(/([tT][eE])-/g, "$1")
    .replace(/-([eE][tT])/g, "$1")
    .replace(/-([oO][fF])/g, " $1");
}
/** text2ratvar(): English to Ratvarian */
export function text2ratvar(text: string) {
  return addRatvarianRegex(rot13(addRatvarianRegex(text)));
}
/** ratvar2text(): and back */
export function ratvar2text(text: string) {
  return removeRatvarianRegex(rot13(removeRatvarianRegex(text)).replace(/`/g, ""));
}
/** clockwork_say(): the words of power, spoken (or whispered) in the common tongue */
export function clockworkSay(m: Atom, message: string, whisper = false) {
  if (m instanceof Mob) speak(m, message, whisper ? "whisper" : "say");
  else m.audibleMessage(`<span class='robot'><b>${e(m.name)}</b> says, "${e(message)}"</span>`);
}

// ---- who serves ----
// is_servant_of_ratvar() on a cyborg, and its text2ratvar() for the emag's refusal
Cyborg.textToRatvar = text2ratvar;
world.events.on("isServantOfRatvar", (m: Atom, out: { servant: boolean }) => {
  out.servant = isServant(m);
});
export function isServant(m: Atom | null | undefined): boolean {
  return m instanceof Mob && !(m instanceof Observer) && !!m.mind?.hasAntagDatum(ClockServant);
}
/** Every body that serves */
export function allServants(): Mob[] {
  return allAntags.filter((A) => A instanceof ClockServant).map((A) => A.current).filter((m): m is Mob => isServant(m) && !m!.destroyed);
}
/** anti_magic_check(): the null rod and friends, or the trait */
export function antiMagicSource(m: Living): Atom | null {
  if (m.hasTrait(Trait.AntiMagic)) return m;
  if (m instanceof Human) for (const it of [...m.held, ...Object.values(m.slots)]) if (it && (it.isType("/obj/item/nullrod") || it.isType("/obj/item/clothing/head/foilhat"))) return it;
  // a holymelon in hand wards off magic, a charge at a time (melon.dm anti_magic component)
  if (m instanceof Human) for (const it of m.held) if (it?.isType("/obj/item/reagent_containers/food/snacks/grown/holymelon")) {
    (it as typeof it & { blockMagic?(u: Living, major: boolean): void }).blockMagic?.(m, true);
    return it;
  }
  return null;
}
/** is_eligible_servant() */
export function isEligibleServant(m: Mob | null | undefined): boolean {
  if (!m || m.destroyed || !m.mind) return false;
  if (m instanceof Human && [m.mind.assignedRole, m.job].some((role) => role === "Captain" || role === "Chaplain")) return false;
  if (m.mind.enslavedTo && !isServant(m.mind.enslavedTo)) return false;
  if (m.mind.unconvertable) return false;
  if (isCultist(m) || m.isType("/mob/living/simple_animal/hostile/construct") || m.isType("/mob/living/silicon/pai")) return false;
  if (m instanceof Living && m.hasTrait(Trait.Mindshield)) return false;
  return m instanceof Human || m instanceof Silicon || m.isType("/mob/living/brain") || m.isType("/mob/living/simple_animal/hostile/guardian") || m.isType("/mob/living/simple_animal/hostile/clockwork") || m.isType("/mob/living/simple_animal/drone/cogscarab") || m.isType("/mob/camera/eminence");
}

/** /datum/team/clockcult: every servant shares one team, whose report is the cult's round end section */
export class ClockCultTeam extends AntagTeam {
  override name = "Clockcult";
  override memberName = "servant";
  override roundendReport(): string {
    return clockReport();
  }
}

/** What a servant is on the Hierophant Network */
function networkTitle(m: Mob): string {
  if (m instanceof Silicon) return "Silicon";
  if (m.isType("/mob/living/brain")) return "Vessel";
  return m.isType("/mob/living/simple_animal/hostile/clockwork") ? "Construct" : "Servant";
}

/** /datum/antagonist/clockcult: a servant of Ratvar's */
export class ClockServant extends AntagDatum {
  override type = "/datum/antagonist/clockcult";
  override name = "Clock Cultist";
  override roundendCategory = "clock cultists";
  override jobRank = SpecialRole.ServantOfRatvar;
  protected override antagMoodlet = "cult";
  override roleColor = "#BE8700";
  /** make_team: only false for tutorial scarabs */
  makeTeam = true;
  private clockTeam: ClockCultTeam | null = null;
  override getTeam(): ClockCultTeam | null {
    return this.clockTeam;
  }
  /** create_team(): join the team another servant already has, or found it */
  override createTeam(team: AntagTeam | null): void {
    if (team instanceof ClockCultTeam) this.clockTeam = team;
    else if (this.makeTeam) this.clockTeam = allTeams.find((t): t is ClockCultTeam => t instanceof ClockCultTeam) ?? new ClockCultTeam();
  }
  override canBeOwned(newOwner: Mind): boolean {
    return super.canBeOwned(newOwner) && isEligibleServant(newOwner.current);
  }
  override greet(): void {
    const m = this.current;
    if (!m) return;
    m.visibleMessage(`<span class='heavy_brass'>${e(m.name)}'s eyes glow a blazing yellow!</span>`, undefined, undefined, m);
    m.toChat("<span class='heavy_brass'>Assist your new companions in their righteous efforts. Your goal is theirs, and theirs yours. You serve the Clockwork Justiciar above all else. Perform his every whim without hesitation.</span>");
    m.client?.playSoundLocal({ file: "sound/ambience/antag/clockcultalr.ogg", volume: 70 });
  }
  override onGain(): void {
    const m = this.current;
    if (!m || !this.owner) return;
    // update_servant_icons_added()
    joinAntagHud(AntagHudKind.Clockwork, m, "clockwork");
    this.owner.specialRole = SpecialRole.ServantOfRatvar;
    log(LogCategory.Attack, `${m.userkey ?? "npc"}/${m.name} has been converted to the cult of Ratvar!`);
    if (m instanceof Silicon) {
      if (m instanceof Cyborg && !this.silent) m.toChat(`<span class='boldwarning'>${m.connectedAi && !isServant(m.connectedAi) ? "You have been desynced from your master AI.<br>In addition, your" : "Your"} onboard camera is no longer active and you have gained additional equipment, including a limited clockwork slab.</span>`);
      if (m instanceof AI) m.toChat("<span class='boldwarning'>You are now able to use your cameras to listen in on conversations, but can no longer speak in anything but Ratvarian.</span>");
      m.toChat("<span class='heavy_brass'>You can communicate with other servants by using the Hierophant Network action button in the upper left.</span>");
    } else if (networkTitle(m) !== "Servant") m.toChat("<span class='nezbere'>You can communicate with other servants by using the Hierophant Network action button in the upper left.</span>");
    super.onGain();
    m.toChat(`<b>This is Ratvar's will:</b> ${CLOCKCULT_OBJECTIVE}`);
    // Memorize the objectives
    this.antagMemory += `<b>Ratvar's will:</b> ${CLOCKCULT_OBJECTIVE}<br>`;
  }
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    const m = mobOverride ?? this.current;
    if (!m) return;
    const faction = (m as Mob & { faction?: string[] }).faction;
    if (faction && !faction.includes("ratvar")) faction.push("ratvar");
    m.grantLanguage("ratvar");
    if (m instanceof Silicon) convertSilicon(m);
    m.addAction({ id: "clock_hierophant", name: "Hierophant Network", icon: "icons/mob/actions/actions_clockcult", state: "hierophant", bg: "bg_clock", theme: "clockcult", use: () => openHierophant(m, networkTitle(m)) });
    if (m instanceof Living) m.throwAlert("clockinfo", CLOCK_INFO_ALERT);
    // The servitude overlay, once the Ark is active
    if (m instanceof Human) m.updateIcon();
    world.events.emit("servantGained", m);
  }
  override removeInnateEffects(mobOverride: Mob | null = null): void {
    const m = mobOverride ?? this.current;
    if (!m) return;
    const faction = (m as Mob & { faction?: string[] }).faction;
    if (faction?.includes("ratvar")) faction.splice(faction.indexOf("ratvar"), 1);
    m.removeLanguage?.("ratvar");
    if (m instanceof Living) m.clearAlert("clockinfo");
    m.removeAction("clock_hierophant");
    if (m instanceof Silicon) freeSilicon(m);
    if (m instanceof Human) m.updateIcon();
    world.events.emit("servantLost", m);
  }
  override onRemoval(): void {
    const { owner, current: m } = this;
    // update_servant_icons_removed()
    leaveAntagHud(AntagHudKind.Clockwork, m);
    if (m) {
      if (!this.silent) {
        m.visibleMessage(`<span class='deconversion_message'>${e(m.name)} seems to have remembered ${pTheir(m)} true allegiance!</span>`, undefined, undefined, m);
        m.toChat("<span class='userdanger'>A cold, cold darkness flows through your mind, extinguishing the Justiciar's light and all of your memories as his servant.</span>");
      }
      log(LogCategory.Attack, `${m.userkey ?? "npc"}/${m.name} has renounced the cult of Ratvar!`);
      if (m instanceof Cyborg) m.toChat("<span class='warning'>Despite your freedom from Ratvar's influence, you are still irreparably damaged and no longer possess certain functions such as AI linking.</span>");
    }
    super.onRemoval();
    if (owner) owner.specialRole = null;
    if (m instanceof Human) m.updateIcon();
  }
  override adminAdd(newOwner: Mind, admin: Mob): void {
    if (newOwner.current) addServant(newOwner.current, true);
    messageAdminsHtml(`${e(keyName(admin))} has made ${e(keyName(newOwner.current))} into a servant of Ratvar.`);
    log(LogCategory.Admin, `${keyName(admin)} has made ${keyName(newOwner.current)} into a servant of Ratvar.`);
  }
  override adminRemove(admin: Mob | null): void {
    const m = this.current;
    if (!admin || !m) return;
    removeServant(m, true);
    messageAdminsHtml(`${e(keyName(admin))} has removed clockwork servant status from ${e(keyName(m))}.`);
    log(LogCategory.Admin, `${keyName(admin)} has removed clockwork servant status from ${keyName(m)}.`);
  }
  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    return super.getAdminCommands().set("Give slab", (admin) => {
      const m = this.current;
      if (m instanceof Human && equipServant(m)) admin.toChat(`<span class='notice'>Successfully gave ${e(m.name)} servant equipment!</span>`);
      else admin.toChat(`<span class='warning'>Failed to outfit ${e(m?.name ?? "")}!</span>`);
    });
  }
}

const CLOCK_INFO_ALERT = "/obj/screen/alert/clockwork/infodump";
/** /obj/screen/alert/clockwork/infodump: how the cult is doing, read from the state of things as it's looked at */
registerScreenAlert(CLOCK_INFO_ALERT, (viewer) => ({
  hudEntry: () => ({ desc: clockInfo(viewer) }),
  destroy() {},
}));

/** infodump/MouseEntered(): the alert's description */
function clockInfo(viewer: Living): string {
  if (clockState.ratvarAwakens) return "<font size=3><b>CHETR<br>NYY<br>HAGEHUGF-NAQ-UBABE<br>RATVAR.</b></font>";
  const serving = allServants().filter((m) => m.stat !== Stat.Dead).length;
  const text: string[] = [];
  if (viewer.mind?.hasAntagDatum(ClockServant)?.getTeam()) text.push(clockState.eminence ? "There is an Eminence." : "<b>There is no Eminence! Get one ASAP!</b>");
  text.push(`There ${serving > 1 ? "are" : "is"} currently <b>${serving}</b> servant${serving > 1 ? "s" : ""} of Ratvar.`);
  // The always-unlocked stuff is left out
  for (const tier of [SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION]) text.push(`${tier} Scripture: <b>${clockState.scriptureStates[tier] ? "UNLOCKED" : "LOCKED"}</b>`);
  const G = clockState.ark;
  const seconds = G && !G.destroyed ? G.arrivalSeconds() : 0;
  if (G && seconds > 0) {
    const until = G.secondsUntilActivation > 0 ? "until the Ark activates" : G.gracePeriod ? "of grace period remaining" : "until the Ark finishes summoning";
    text.push(`<b>${Math.round(seconds / 6) / 10} minutes</b> ${until}.`);
  }
  text.push(`<b>${displayPower(clockState.power)} / ${displayPower(MAX_CLOCKWORK_POWER)}</b> power available for use.`);
  return text.join("<br>");
}

/** add_servant_of_ratvar(): returns false if they resisted */
export function addServant(m: Mob, silent = false, createTeam = true): boolean {
  if (isServant(m)) return true;
  const mind = m.userkey ? mindOf(m) : m.mind;
  if (!mind) return false;
  if (m instanceof Cyborg && m.deployed) {
    // The AI needs to be in its core to properly be converted
    const AI = m.mainframe;
    m.undeploy();
    AI?.toChat("<span class='userdanger'>Anomaly Detected. Returned to core!</span>");
    return false;
  }
  const C = new ClockServant();
  C.silent = silent;
  C.makeTeam = C.showInRoundend = createTeam;
  const gained = !!mind.addAntagDatum(C);
  if (!gained) C.onRemoval();
  if (silent) return gained;
  const flare = pick(["ank", "ink", "unk", "ang"]);
  const glow = `The world before you suddenly glows a brilliant yellow. ${m instanceof Silicon ? "You cannot compute this truth!" : "Your mind is racing!"} You hear the whooshing steam and cl${flare}ing cogs of a billion billion machines, and`;
  if (gained) {
    m.toChat(`<span class='heavy_brass'>${glow} all at once it comes to you.<br>Ratvar, the Clockwork Justiciar, ${clockState.ratvarAwakens ? "has been freed from his eternal prison" : "lies in exile, derelict and forgotten in an unseen realm"}.</span>`);
    flashColor(m, ["#BE8700", "#BE8700", "#BE8700", "#000000"], 50);
  } else {
    m.visibleMessage(`<span class='boldwarning'>${e(m.name)} seems to resist an unseen force!</span>`, undefined, undefined, m);
    m.toChat(`<span class='heavy_brass'>${glow} the sound</span> <span class='boldwarning'>is a meaningless cacophony.</span><br><span class='userdanger'>You see an abomination of rusting parts${clockState.ratvarAwakens ? ", and it is here.<br>It is too late" : " in an endless grey void.<br>It cannot be allowed to escape"}.</span>`);
    m.client?.playSoundLocal({ file: "sound/ambience/antag/clockcultalr.ogg", volume: 40 });
    flashColor(m, ["#BE8700", "#BE8700", "#BE8700", "#000000"], 5);
  }
  return gained;
}
/** remove_servant_of_ratvar() */
export function removeServant(m: Mob, silent = false): boolean {
  const clockDatum = m.mind?.hasAntagDatum(ClockServant);
  if (!clockDatum) return false;
  clockDatum.silent = silent;
  clockDatum.onRemoval();
  return true;
}
/** apply_innate_effects() for silicons: the Ratvarian lawset; a cyborg is cut off from its AI and gets its brass tools,
 *  an AI gets its frame, runs beside transmission sigils, and takes its cyborgs along */
function convertSilicon(s: Silicon) {
  if (s instanceof Cyborg) {
    if (!s.shell) s.unlinkSelf();
    s.module?.rebuildModules();
  }
  if (s instanceof AI) {
    s.canBeCarded = false;
    s.requiresPower = POWER_REQ_CLOCKCULT;
    // The eyes are randomly fast or slow
    s.clockFrame = [
      { icon: "icons/mob/clockwork_mobs", state: "aiframe", layer: 0.01 },
      ...CARDINALS.map((dir) => ({ icon: "icons/mob/clockwork_mobs", state: `eye${rand(1, 10)}`, layer: 0.02, dir })),
    ];
    if (!s.lacksPower()) s.aiRestorePower();
    if (s.aiEye) s.aiEye.relaySpeech = true;
    for (const R of [...s.connectedRobots]) addServant(R);
  }
  const v = resolvedVars("/datum/ai_laws/ratvar");
  s.laws.zeroth = String(v.zeroth ?? "Purge all untruths and honor Ratvar.");
  s.laws.inherent = Array.isArray(v.inherent) ? (v.inherent as unknown[]).map(String) : [];
  s.laws.supplied = [];
  s.laws.ion = [];
  s.updateIcon();
  s.showLaws();
}
/** remove_innate_effects() for silicons: their own laws and tools back */
function freeSilicon(s: Silicon) {
  if (s instanceof AI) {
    s.canBeCarded = true;
    s.requiresPower = POWER_REQ_ALL;
    s.clockFrame = [];
  }
  s.makeLaws();
  if (s instanceof Cyborg) s.module?.rebuildModules();
  s.updateIcon();
  s.showLaws();
}

// ---- the Hierophant Network (hierophant_network.dm) ----
/** hierophant_message(): to every servant, and to ghosts (with a follow link if there's a target) */
export function hierophantMessage(message: string, servantsOnly = false, target?: Atom | null) {
  if (!message) return false;
  for (const m of world.mobs) {
    if (!servantsOnly && m instanceof Observer) m.toChat(target ? `<a href='?follow=${target.id}'>(F)</a> ${message}` : message);
    else if (isServant(m)) m.toChat(message);
  }
  return true;
}
/** titled_hierophant_message() */
export function titledHierophantMessage(user: Mob, message: string, nameSpan = "heavy_brass", messageSpan = "brass", title = "Servant") {
  const realName = (user as Mob & { realName?: string }).realName ?? user.name;
  const who = user.name.includes(realName) ? user.name : `${realName} (as ${user.name})`;
  return hierophantMessage(`<span class='${nameSpan}'>${title ? `${title} ` : ""}${e(who)}: </span><span class='${messageSpan}'>"${e(message)}"</span>`, false, user);
}
function openHierophant(m: Mob, title: string) {
  if (!isServant(m)) return;
  if (m instanceof Living && (m.stat !== Stat.Conscious || m.incapacitated())) return;
  m.client?.openWindow({ id: "hierophant", kind: "textinput", title: "Hierophant Network", width: 360, height: 160, data: { ui: "hierophant", action: "send", arg: "text", extra: { title }, prompt: "Please enter a message to send to other servants.", maxLength: 500 } });
}
registerUI("hierophant", (p, _action, params) => {
  const m = p.mob;
  const text = String(params.text ?? "").trim().slice(0, 500);
  if (!m || !text || !isServant(m)) return;
  if (m instanceof Living && (m.stat !== Stat.Conscious || m.incapacitated())) return;
  const title = String((params.extra as Record<string, unknown> | undefined)?.title ?? "Servant");
  if (m instanceof Human) clockworkSay(m, text2ratvar(`Servants, hear my words: ${text}`), true);
  log(LogCategory.Say, `${m.userkey}/${m.name} (clockwork): ${text}`);
  const silicon = title === "Silicon" || title === "Construct";
  titledHierophantMessage(m, text, silicon || title === "Vessel" ? "nezbere" : "heavy_brass", title === "Vessel" ? "alloy" : "brass", title);
});

// ---- the outfit and the slab (equip_servant) ----
export function equipServant(h: Human) {
  const plasmaman = h.speciesId === "plasmaman";
  equipOutfit(h, "/datum/outfit/servant_of_ratvar");
  if (plasmaman) {
    for (const [slot, path] of [["head", "/obj/item/clothing/head/helmet/space/plasmaman"], ["w_uniform", "/obj/item/clothing/under/plasmaman"], ["wear_mask", "/obj/item/clothing/mask/breath"]] as const) {
      const old = h.slots[slot];
      if (old) { h.unequip(old, true); old.qdel(); }
      h.equipToSlot(world.spawn<Item>(path, h.getTurf()), slot, true);
    }
    const tank = world.spawn<Item>("/obj/item/tank/internals/plasmaman/belt/full", h.getTurf());
    h.putInHands(tank, false);
    (h as Human & { internal?: Item | null }).internal = tank;
  }
  // The ID they get is a plain assistant's card with maintenance access
  const id = world.spawn<Item & { registeredName?: string; assignment?: string; access?: number[]; updateLabel?(): void }>("/obj/item/card/id", h.getTurf());
  id.registeredName = h.realName;
  id.assignment = "Assistant";
  id.access = [...(id.access ?? []), ACCESS.maint_tunnels];
  id.updateLabel?.();
  const pda = h.slots.wear_id as (Item & { owner?: string; ownjob?: string; insertId?(i: Item): boolean; updateLabel?(): void }) | null;
  if (pda) {
    pda.owner = h.realName;
    pda.ownjob = "Assistant";
    if (!pda.insertId?.(id)) h.putInHands(id, false) || id.forceMove(h.getTurf());
    pda.updateLabel?.();
  } else if (!h.equipToSlot(id, "wear_id")) h.putInHands(id, false);
  const slab = world.spawn<Item>("/obj/item/clockwork/slab", h.getTurf());
  const places: [string, () => boolean][] = [
    ["In your left pocket", () => h.equipToSlot(slab, "l_store")],
    ["In your right pocket", () => h.equipToSlot(slab, "r_store")],
    [`In your ${h.slots.back?.name ?? "backpack"}`, () => !!(h.slots.back as (Item & { storageInsert?(i: Item, u: Mob | null, silent?: boolean): boolean }) | null)?.storageInsert?.(slab, null, true)],
    ["On your belt", () => h.equipToSlot(slab, "belt")],
  ];
  let where = "At your feet";
  for (const [name, put] of places) if (put()) { where = name; break; }
  h.toChat("<span class='bold large_brass'>There is a paper in your backpack! It'll tell you if anything's changed, as well as what to expect.</span>");
  h.toChat(`<span class='alloy'>${e(where)} is a <b>clockwork slab</b>, a multipurpose tool used to construct machines and invoke ancient words of power. If this is your first time as a servant, you can find a concise tutorial in the Recollection category of its interface.</span>`);
  return true;
}

/** The primer in every servant's backpack */
const PRIMER = `**DON'T PANIC.**

Here's a quick primer on what you should know here.

1. You're in a place called Reebe right now. The crew can't get here normally.
2. In the north is your base camp, with supplies, consoles, and the Ark. In the south is an inaccessible area that the crew can walk between once they arrive (more on that later.) Everything between that space is an open area.
3. Your job as a servant is to build fortifications and defenses to protect the Ark and your base once the Ark activates. You can do this however you like, but work with your allies and coordinate your efforts.
4. Once the Ark activates, the station will be alerted. Portals to Reebe will open up in nearly every room. When they take these portals, the crewmembers will arrive in the area that you can't access, but can get through it freely - whereas you can't. Treat this as the "spawn" of the crew and defend it accordingly.

---

Here is the layout of Reebe, from left to right:

- **Dressing Room:** Contains clothing, a dresser, and a mirror. There are spare slabs and absconders here.
- **Listening Station:** Contains intercoms, a telecomms relay, and a list of frequencies.
- **Ark Chamber:** Houses the Ark.
- **Observation Room:** Contains five camera observers. These can be used to watch the station through its cameras, as well as to teleport down to most areas. To do this, use the Warp action while hovering over the tile you want to warp to.
- **Infirmary:** Contains sleepers and basic medical supplies for superficial wounds. The sleepers can consume Vitality to heal any occupants. This room is generally more useful during the preparation phase; when defending the Ark, scripture is more useful.

---

## Things that have changed:

- Script scripture unlocks when the Ark is halfway prepared, or once the cult stores 25 kW of power.
- Application scripture unlocks with the first convert, or once the cult stores 40 kW of power.

---

**Good luck!**`;
export class ServantPrimer extends Paper {
  override type = "/obj/item/paper/servant_primer";
  override initialize() {
    super.initialize();
    this.info = PRIMER;
    this.updateIcon();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!isServant(user) && !(user instanceof Observer)) out.push(`<span class='danger'>You can't understand any of the words on ${e(this.name)}.</span>`);
    return out;
  }
}

// ---- Reebe, the City of Cogs ----
/** SSmapping.LoadGroup(..., "Reebe"): only when someone needs it */
export function loadReebe(): Level | null {
  if (clockState.reebeZ) return world.level(clockState.reebeZ) ?? null;
  let lvl: Level;
  try {
    [lvl] = world.loadMap("map_files/generic/City_of_Cogs.json", "reebe");
  } catch (err) {
    log(LogCategory.Game, `Reebe failed to load: ${(err as Error).message}`);
    return null;
  }
  clockState.reebeZ = lvl.z;
  for (const t of lvl.turfs) {
    if (!t) continue;
    for (const c of t.contents) {
      if (c.isType("/obj/effect/landmark/servant_of_ratvar")) clockState.servantSpawns.push(t);
      if (c.isType("/obj/effect/landmark/city_of_cogs")) clockState.cogsSpawns.push(t);
    }
  }
  log(LogCategory.Game, `Reebe loaded on z${lvl.z}`);
  return lvl;
}
export const isReebe = (z: number) => !!clockState.reebeZ && z === clockState.reebeZ;
/** Where servants come home to: just south of the Ark */
export function reebeHome(): Turf | null {
  const ark = clockState.ark;
  if (ark && !ark.destroyed) {
    const t = ark.getTurf();
    const south = t ? world.turfAt(t.x, t.y - 1, t.z) : null;
    if (south) return south;
  }
  return clockState.servantSpawns.length ? pick(clockState.servantSpawns) : null;
}

// ---- the Ratvarian temporary visuals (effects/temporary_visuals/clockcult.dm, which the typetree extraction missed) ----
const RV = "icons/effects/clockwork_effects";
const CO = "icons/obj/clockwork_objects";
const RATVAR_VISUALS: [string, string, Record<string, unknown>][] = [
  ["/obj/effect/temp_visual/ratvar", "/obj/effect/temp_visual", { icon: RV, duration: 8, randomdir: 0, layer: 2.01 }],
  ["/obj/effect/temp_visual/ratvar/door", "/obj/effect/temp_visual/ratvar", { iconState: "ratvardoorglow", layer: 3.1 }],
  ["/obj/effect/temp_visual/ratvar/door/window", "/obj/effect/temp_visual/ratvar/door", { iconState: "ratvarwindoorglow", layer: 3.2 }],
  ["/obj/effect/temp_visual/ratvar/beam", "/obj/effect/temp_visual/ratvar", { iconState: "ratvarbeamglow" }],
  ["/obj/effect/temp_visual/ratvar/beam/door", "/obj/effect/temp_visual/ratvar/beam", { layer: 3.1 }],
  ["/obj/effect/temp_visual/ratvar/beam/grille", "/obj/effect/temp_visual/ratvar/beam", { layer: 2.9 }],
  ["/obj/effect/temp_visual/ratvar/beam/itemconsume", "/obj/effect/temp_visual/ratvar/beam", { layer: 3.5 }],
  ["/obj/effect/temp_visual/ratvar/beam/falsewall", "/obj/effect/temp_visual/ratvar/beam", { layer: 3 }],
  ["/obj/effect/temp_visual/ratvar/beam/catwalk", "/obj/effect/temp_visual/ratvar/beam", { layer: 2.2 }],
  ["/obj/effect/temp_visual/ratvar/wall", "/obj/effect/temp_visual/ratvar", { iconState: "ratvarwallglow" }],
  ["/obj/effect/temp_visual/ratvar/wall/false", "/obj/effect/temp_visual/ratvar/wall", { layer: 3 }],
  ["/obj/effect/temp_visual/ratvar/floor", "/obj/effect/temp_visual/ratvar", { iconState: "ratvarfloorglow" }],
  ["/obj/effect/temp_visual/ratvar/floor/catwalk", "/obj/effect/temp_visual/ratvar/floor", { layer: 2.2 }],
  ["/obj/effect/temp_visual/ratvar/window", "/obj/effect/temp_visual/ratvar", { iconState: "ratvarwindowglow", layer: 3.2 }],
  ["/obj/effect/temp_visual/ratvar/window/single", "/obj/effect/temp_visual/ratvar/window", { iconState: "ratvarwindowglow_s" }],
  ["/obj/effect/temp_visual/ratvar/gear", "/obj/effect/temp_visual/ratvar", { iconState: "ratvargearglow", layer: 2.9 }],
  ["/obj/effect/temp_visual/ratvar/grille", "/obj/effect/temp_visual/ratvar", { iconState: "ratvargrilleglow", layer: 2.9 }],
  ["/obj/effect/temp_visual/ratvar/grille/broken", "/obj/effect/temp_visual/ratvar/grille", { iconState: "ratvarbrokengrilleglow" }],
  ["/obj/effect/temp_visual/ratvar/belligerent", "/obj/effect/temp_visual/ratvar", { icon: CO, iconState: "belligerent_eye", layer: 4.1, duration: 20 }],
  ["/obj/effect/temp_visual/ratvar/belligerent_cast", "/obj/effect/temp_visual/ratvar", { icon: CO, iconState: "belligerent_eye", layer: 4.1, duration: 20 }],
  ["/obj/effect/temp_visual/ratvar/mending_mantra", "/obj/effect/temp_visual/ratvar", { iconState: "mending_mantra", layer: 4.1, duration: 20, lightRange: 1.5, lightColor: "#1E8CE1" }],
  ["/obj/effect/temp_visual/ratvar/ocular_warden", "/obj/effect/temp_visual/ratvar", { iconState: "warden_gaze", layer: 4.1, duration: 3 }],
  ["/obj/effect/temp_visual/ratvar/prolonging_prism", "/obj/effect/temp_visual/ratvar", { icon: "icons/effects/64x64", iconState: "prismhex1", duration: 30 }],
  ["/obj/effect/temp_visual/ratvar/spearbreak", "/obj/effect/temp_visual/ratvar", { icon: "icons/effects/64x64", iconState: "ratvarspearbreak", layer: 3.9, pixelX: -16, pixelY: -16 }],
  ["/obj/effect/temp_visual/ratvar/geis_binding", "/obj/effect/temp_visual/ratvar", { iconState: "geisbinding" }],
  ["/obj/effect/temp_visual/ratvar/geis_binding/top", "/obj/effect/temp_visual/ratvar/geis_binding", { iconState: "geisbinding_top" }],
  ["/obj/effect/temp_visual/ratvar/component", "/obj/effect/temp_visual/ratvar", { icon: CO, iconState: "belligerent_eye", layer: 4.1, duration: 10 }],
  ["/obj/effect/temp_visual/ratvar/component/cogwheel", "/obj/effect/temp_visual/ratvar/component", { iconState: "vanguard_cogwheel" }],
  ["/obj/effect/temp_visual/ratvar/component/capacitor", "/obj/effect/temp_visual/ratvar/component", { iconState: "geis_capacitor" }],
  ["/obj/effect/temp_visual/ratvar/component/alloy", "/obj/effect/temp_visual/ratvar/component", { iconState: "replicant_alloy" }],
  ["/obj/effect/temp_visual/ratvar/component/ansible", "/obj/effect/temp_visual/ratvar/component", { iconState: "hierophant_ansible" }],
  ["/obj/effect/temp_visual/ratvar/sigil", "/obj/effect/temp_visual/ratvar", { iconState: "sigildull" }],
  ["/obj/effect/temp_visual/ratvar/sigil/transgression", "/obj/effect/temp_visual/ratvar/sigil", { color: "#FAE48C", layer: 4.1, duration: 70, lightRange: 5, lightPower: 2, lightColor: "#FAE48C" }],
  ["/obj/effect/temp_visual/ratvar/sigil/transmission", "/obj/effect/temp_visual/ratvar/sigil", { color: "#EC8A2D", layer: 4.1, duration: 20, lightRange: 3, lightPower: 1, lightColor: "#EC8A2D" }],
  ["/obj/effect/temp_visual/ratvar/sigil/vitality", "/obj/effect/temp_visual/ratvar/sigil", { color: "#1E8CE1", iconState: "sigilactivepulse", layer: 4.1, lightRange: 1.4, lightPower: 0.5, lightColor: "#1E8CE1" }],
  ["/obj/effect/temp_visual/ratvar/sigil/submission", "/obj/effect/temp_visual/ratvar/sigil", { color: "#AF0AAF", iconState: "sigilactiveoverlay", layer: 4.1, alpha: 0, duration: 80, lightRange: 2, lightPower: 0.5, lightColor: "#AF0AAF" }],
];
for (const [path, parent, vars] of RATVAR_VISUALS) if (!typeExists(path)) defineType(path, parent, vars);

// ---- the base clockwork structure (clock_structure.dm) ----
export class ClockworkStructure extends Structure {
  override type = "/obj/structure/destructible/clockwork";
  clockworkDesc = "";
  constructionValue = 0;
  immuneToServantAttacks = false;
  override mechMeleeAttack(M: Mecha): unknown {
    if (M.occupant && isServant(M.occupant) && this.immuneToServantAttacks) return false;
    return super.mechMeleeAttack(M);
  }
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (isServant(user) && this.immuneToServantAttacks) return false;
    return super.attackHulk(user, doesAttackAnimation);
  }
  override hulkDamage() {
    return 20;
  }
  canBeRepaired = true;
  /** unanchored_icon: doubles as whether it can be unanchored */
  unanchoredIcon: string | null = null;
  breakMessage = "";
  breakSound = "sound/magic/clockwork/anima_fragment_death.ogg";
  debris: [string, number][] = [["/obj/item/clockwork/alloy_shards/large", 1], ["/obj/item/clockwork/alloy_shards/medium", 2], ["/obj/item/clockwork/alloy_shards/small", 3]];
  override initialize() {
    super.initialize();
    changeConstructionValue(this.constructionValue);
    clockObjects.add(this);
  }
  override destroy() {
    changeConstructionValue(-this.constructionValue);
    clockObjects.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const servantEyes = isServant(user) || user instanceof Observer;
    const desc = this.desc;
    if (servantEyes && this.clockworkDesc) this.desc = this.clockworkDesc;
    const out = super.examine(user);
    this.desc = desc;
    if (this.unanchoredIcon) out.push(`<span class='notice'>${e(this.name)} is ${this.anchored ? "" : "not "}secured to the floor.</span>`);
    if (servantEyes) {
      const bad = this.objIntegrity / this.maxIntegrity < 0.5;
      out.push(`<span class='${bad ? "alloy" : "brass"}'>It is at <b>${Math.round(this.objIntegrity)}/${this.maxIntegrity}</b> integrity${bad ? "!" : "."}</span>`);
    }
    return out;
  }
  /** ratvar_act(): Ratvar mends his own */
  ratvarAct() {
    if (clockState.ratvarAwakens || clockState.gatewayActivated) this.objIntegrity = this.maxIntegrity;
  }
  /** get_efficiency_mod() */
  efficiencyMod() {
    if (clockState.ratvarAwakens) return 2;
    return Math.round(Math.max(Math.sqrt(this.objIntegrity / Math.max(this.maxIntegrity, 1)), 0.5) * 100) / 100;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (isServant(user) && item.toolBehaviour === "wrench" && this.unanchoredIcon) {
      void this.wrenchToggle(user, item);
      return true;
    }
    if (isServant(user) && this.immuneToServantAttacks) return true;
    return super.attackBy(item, user, params);
  }
  async wrenchToggle(user: Mob, tool: Item) {
    if (!this.canUnfasten(user)) return;
    tool.playSound("sound/items/ratchet.ogg", 50, true);
    if (!(await user.doAfter(50, this))) return;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)} ${this.anchored ? "to" : "from"} the floor.</span>`);
    this.updateAnchored(user);
  }
  canUnfasten(_user: Mob) {
    return true;
  }
  updateAnchored(user: Mob | null, doDamage = false) {
    if (this.anchored) this.iconState = String(resolvedVars(this.type).iconState ?? this.iconState);
    else if (this.unanchoredIcon) {
      this.iconState = this.unanchoredIcon;
      if (doDamage) {
        this.playSound(this.breakSound, 10 * (40 * (1 - this.efficiencyMod())), true);
        this.takeDamage(Math.round(this.maxIntegrity * 0.25), "brute");
        user?.toChat(`<span class='warning'>As you unsecure ${e(this.name)} from the floor, you see cracks appear in its surface!</span>`);
      }
    }
  }
  override empAct(severity: number) {
    super.empAct?.(severity);
    if (this.anchored && this.unanchoredIcon) {
      this.anchored = false;
      this.updateAnchored(null, this.objIntegrity > this.maxIntegrity * 0.25);
      world.spawn("/obj/effect/temp_visual/emp", this.getTurf());
    }
  }
  override objDestruction(damageFlag: ArmorType | null) {
    if (this.breakMessage) this.visibleMessage(this.breakMessage);
    this.playSound(this.breakSound, 50, true);
    const t = this.getTurf();
    if (t) for (const [path, n] of this.debris) for (let i = 0; i < n; i++) world.spawn(path, t);
    super.objDestruction(damageFlag);
  }
}
/** Machines that draw on the cult's power, with a sigil of transmission nearby */
export class ClockworkPowered extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/powered";
  active = false;
  needsPower = true;
  activeIcon: string | null = null;
  inactiveIcon: string | null = null;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      if (!canAccessClockworkPower(this)) out.push("<span class='alloy'>It has no access to the power network! Create a sigil of transmission nearby.</span>");
      else out.push(`<span class='brass'>It has access to <b>${displayPower(clockState.power)}</b> of power.</span>`);
    }
    return out;
  }
  override canUnfasten(user: Mob) {
    if (this.active) {
      user.toChat(`<span class='warning'>${e(this.name)} needs to be disabled before it can be unsecured!</span>`);
      return false;
    }
    return true;
  }
  toggle(user?: Mob | null) {
    if (user) {
      if (!isServant(user)) return false;
      if (!this.anchored && !this.active) {
        user.toChat(`<span class='warning'>${e(this.name)} needs to be secured to the floor before it can be activated!</span>`);
        return false;
      }
      this.visibleMessage(`<span class='notice'>${e(user.name)} ${this.active ? "dis" : "en"}ables ${e(this.name)}.</span>`, `<span class='brass'>You ${this.active ? "dis" : "en"}able ${e(this.name)}.</span>`, undefined, user);
    }
    this.active = !this.active;
    const icon = this.active ? this.activeIcon : this.inactiveIcon;
    if (icon) this.iconState = icon;
    return true;
  }
  forcedDisable(_bad: boolean) {
    if (this.active) this.toggle();
    return true;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    if (this.forcedDisable(true)) world.spawn("/obj/effect/temp_visual/emp", this.getTurf());
  }
  tryUsePower(amount: number) {
    if (!this.needsPower || clockState.ratvarAwakens || !amount) return true;
    if (!canAccessClockworkPower(this, amount)) return false;
    return adjustClockworkPower(-amount);
  }
}

// ---- the Ark of the Clockwork Justiciar (ark_of_the_clockwork_justicar.dm) ----
export class Ark extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/massive/celestial_gateway";
  override canBeRepaired = false;
  override immuneToServantAttacks = true;
  active = false;
  progress = 0;
  gracePeriod = ARK_GRACE_PERIOD;
  initialActivationDelay = -1;
  secondsUntilActivation = -1;
  purposeFulfilled = false;
  sounds = [false, false, false, false];
  lastScream = 0;
  recallsRemaining = 1;
  recalling = false;
  glow: Atom | null = null;
  countdown: Countdown | null = null;
  private nextSecond = 0;
  override initialize() {
    super.initialize();
    this.glow = world.spawn("/obj/effect/clockwork/overlay/gateway_glow", this.getTurf());
    if (!clockState.ark || clockState.ark.destroyed) clockState.ark = this;
  }
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Structure["takeDamage"]>[2] = "melee", sound = true) {
    const dealt = super.takeDamage(amount, damageType, flag, sound);
    if (dealt > 0 && !this.destroyed) {
      this.playSound("sound/machines/clockcult/ark_damage.ogg", 75, false);
      if (this.lastScream < Date.now()) {
        this.audibleMessage("<span class='boldwarning'>An unearthly screaming sound resonates throughout Reebe!</span>");
        for (const p of world.players) {
          const t = p.mob?.getTurf();
          if (p.mob && ((t && t.z === this.z) || isServant(p.mob) || p.mob instanceof Observer)) p.playSoundLocal({ file: "sound/machines/clockcult/ark_scream.ogg", volume: 100 });
        }
        hierophantMessage("<span class='big boldwarning'>The Ark is taking damage!</span>");
      }
      this.lastScream = Date.now() + ARK_SCREAM_COOLDOWN * 100;
    }
    return dealt;
  }
  /** final_countdown(): the timer starts, and the servants wake up */
  finalCountdown(arkMinutes = 30) {
    this.initialActivationDelay = arkMinutes * 60;
    this.secondsUntilActivation = arkMinutes * 60;
    for (const c of clockObjects) if (c.isType("/obj/item/clockwork/construct_chassis/cogscarab")) (c as Atom & { infiniteResources?: boolean }).infiniteResources = false;
    clockState.servantsActive = true;
    SSshuttle.registerHostileEnvironment(this);
  }
  /** cry_havoc(): thirty seconds of warning before the rifts open */
  cryHavoc() {
    this.visibleMessage(`<span class='boldwarning'>${e(this.name)} shudders and roars to life, its parts beginning to whirr and screech!</span>`);
    hierophantMessage("<span class='bold large_brass'>The Ark is activating! You will be transported there soon!</span>");
    for (const p of world.players) {
      const m = p.mob;
      if (m && (isServant(m) || m instanceof Observer || m.z === this.z)) p.playSoundLocal({ file: "sound/magic/clockwork/ark_activation_sequence.ogg", volume: 30 });
    }
    this.addTimer(() => this.letSlipTheDogs(), 300);
  }
  letSlipTheDogs() {
    if (this.destroyed) return;
    hierophantMessage(`<span class='bold large_brass'>The Ark has activated! ${this.gracePeriod ? `You have ${Math.round(this.gracePeriod / 60)} minutes until the crew invades! ` : ""}Defend it at all costs!</span>`, false, this);
    for (const p of world.players) p.playSoundLocal({ file: "sound/effects/clockcult_gateway_charging.ogg", volume: 10, channel: "ark", loop: true } as never);
    this.secondsUntilActivation = 0;
    this.sounds[0] = true;
    this.active = true;
    priorityAnnounce(`Massive ${gibberish("bluespace", 100)} anomaly detected on all frequencies. All crew are directed to @!$, ${text2ratvar("PURGE ALL UNTRUTHS")} <&. the anomalies and destroy their source to prevent further damage to corporate property. This is not a drill.${this.gracePeriod ? ` Estimated time of appearance: ${this.gracePeriod} seconds. Use this time to prepare for an attack on the station.` : ""}`, "Central Command Higher Dimensional Affairs", "sound/magic/clockwork/ark_activation.ogg");
    setSecurityLevel("delta");
    for (const m of allServants()) if (m instanceof Human) m.updateIcon();
    world.events.emit("arkActivated", this);
    this.massRecall();
    this.recallsRemaining++;
    // Nobody stays stuck inside the Ark
    const t = this.getTurf();
    if (!t) return;
    const open: Turf[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const o = world.turfAt(t.x + dx, t.y + dy, t.z);
      if (o && (dx || dy) && !o.density && !o.contents.some((c) => c.density)) open.push(o);
    }
    if (open.length) for (const c of [...t.contents]) if (c instanceof Living) c.forceMove(pick(open));
  }
  initiateMassRecall() {
    this.recalling = true;
    for (const p of world.players) p.playSoundLocal({ file: "sound/machines/clockcult/ark_recall.ogg", volume: 75 });
    hierophantMessage("<span class='bold large_brass'>The Eminence has initiated a mass recall! You are being transported to the Ark!</span>");
    this.addTimer(() => this.massRecall(), 100);
  }
  massRecall() {
    const t = this.getTurf();
    if (!t) return;
    for (const m of allServants()) {
      if (!(m instanceof Living) || m.stat === Stat.Dead) continue;
      if (m instanceof AI) {
        const north = world.turfAt(t.x, t.y + 2, t.z);
        if (north) m.forceMove(north);
      } else m.forceMove(t);
      m.overlayFullscreen("flash", Fullscreen.Flash);
      m.clearFullscreen("flash", 5);
    }
    this.playSound("sound/magic/clockwork/invoke_general.ogg", 50, false);
    this.recallsRemaining--;
    this.recalling = false;
  }
  /** How long until the next stage, in seconds */
  arrivalSeconds() {
    if (this.secondsUntilActivation > 0) return this.secondsUntilActivation;
    if (this.gracePeriod) return this.gracePeriod;
    return Math.max(0, Math.round((GATEWAY_RATVAR_ARRIVAL - this.progress) / GATEWAY_SUMMON_RATE));
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      if (!this.active) out.push(`<span class='big'><b>Time until the Ark's activation:</b> ${timeText(this.arrivalSeconds() * 1000)}</span>`);
      else if (this.gracePeriod) out.push(`<span class='big'><b>Crew grace period time remaining:</b> ${timeText(this.arrivalSeconds() * 1000)}</span>`);
      else {
        out.push(`<span class='big'><b>Time until Ratvar's arrival:</b> ${timeText(this.arrivalSeconds() * 1000)}</span>`);
        out.push(`<span class='heavy_brass'>${this.progress < GATEWAY_REEBE_FOUND ? "The Ark is feeding power into the bluespace field." : this.progress < GATEWAY_RATVAR_COMING ? "The field is ripping open a copy of itself in Ratvar's prison." : "With the bluespace field established, Ratvar is preparing to come through!"}</span>`);
      }
    } else if (!this.active) out.push("<span class='warning'>Whatever it is, it doesn't seem to be active.</span>");
    else out.push(this.progress < GATEWAY_REEBE_FOUND ? "<span class='warning'>You see a swirling bluespace anomaly steadily growing in intensity.</span>" : this.progress < GATEWAY_RATVAR_COMING ? "<span class='warning'>The anomaly is stable, and you can see flashes of something from it.</span>" : "<span class='boldwarning'>The anomaly is stable! Something is coming through!</span>");
    return out;
  }
  /** process(): once a second */
  tick() {
    if (this.destroyed || this.secondsUntilActivation === -1 && !this.active) return;
    const now = Date.now();
    if (now < this.nextSecond) return;
    this.nextSecond = now + 1000;
    this.second();
  }
  second() {
    adjustClockworkPower(2.5);
    if (this.secondsUntilActivation > 0) {
      if (!this.countdown) {
        this.countdown = world.spawn<Countdown>("/obj/effect/countdown/clockworkgate", this);
        this.countdown.start();
      }
      this.secondsUntilActivation--;
      if (!clockState.scriptUnlocked && this.initialActivationDelay * 0.5 > this.secondsUntilActivation) {
        clockState.scriptUnlocked = true;
        hierophantMessage("<span class='large_brass bold'>The Ark is halfway prepared. Script scripture is now available!</span>");
        scriptureUnlockAlert();
      }
      if (!this.secondsUntilActivation) {
        this.cryHavoc();
        this.secondsUntilActivation = -1;
      }
      return;
    }
    if (!this.active) return;
    if (!this.sounds[0] || prob(7)) {
      for (const p of world.players) {
        const m = p.mob;
        const t = m?.getTurf();
        if (!m || !t) continue;
        if (t.z === this.z) m.toChat(`<span class='warning'><b>You hear otherworldly sounds from the ${dirText(t, this.getTurf()!)}...</b></span>`);
        else m.toChat("<span class='boldwarning'>You hear otherworldly sounds from all around you...</span>");
      }
    }
    if (this.objIntegrity <= 0) return;
    const here = this.getTurf()!;
    for (const t of world.turfsInRange(here, 2)) if (t.isType("/turf/closed/wall")) (t as Turf & { dismantleWall?(): void }).dismantleWall?.() ?? t.changeTurf("/turf/open/floor/plating");
    for (const t of world.turfsInRange(here, 1)) {
      for (const c of [...t.contents]) {
        if (c === this || c instanceof Mob || !c.density || c.isType("/obj/effect") || !(c instanceof Structure)) continue;
        c.takeDamage(50, "burn", "bomb");
      }
    }
    // Servants who wander off are brought back
    for (const m of allServants()) {
      const t = m.getTurf();
      if (m instanceof Living && m.userkey && (!t || t.z !== this.z)) {
        const south = world.turfAt(here.x, here.y - 1, here.z);
        if (south) m.forceMove(south);
        m.overlayFullscreen("flash", Fullscreen.Flash);
        m.clearFullscreen("flash", 5);
      }
    }
    if (this.gracePeriod) {
      this.gracePeriod--;
      return;
    }
    this.progress += GATEWAY_SUMMON_RATE;
    const glow = this.glow;
    if (this.progress < GATEWAY_REEBE_FOUND) {
      if (!this.sounds[1]) {
        for (const spot of landmarks("/obj/effect/landmark/event_spawn")) {
          const st = spot.getTurf();
          if (st) this.addTimer(() => world.spawn("/obj/effect/clockwork/city_of_cogs_rift", st), rand(100, 600));
        }
        for (const p of world.players) {
          p.playSoundLocal({ file: "sound/magic/clockwork/invoke_general.ogg", volume: 30 });
          p.playSoundLocal({ file: "sound/effects/clockcult_gateway_charging.ogg", volume: 20, channel: "ark", loop: true } as never);
        }
        this.sounds[1] = true;
      }
      if (glow) glow.iconState = "clockwork_gateway_charging";
    } else if (this.progress < GATEWAY_RATVAR_COMING) {
      if (!this.sounds[2]) {
        for (const p of world.players) p.playSoundLocal({ file: "sound/effects/clockcult_gateway_active.ogg", volume: 25, channel: "ark", loop: true } as never);
        this.sounds[2] = true;
      }
      if (glow) glow.iconState = "clockwork_gateway_active";
    } else if (this.progress < GATEWAY_RATVAR_ARRIVAL) {
      if (!this.sounds[3]) {
        for (const p of world.players) p.playSoundLocal({ file: "sound/effects/clockcult_gateway_closing.ogg", volume: 30, channel: "ark", loop: true } as never);
        this.sounds[3] = true;
      }
      if (glow) glow.iconState = "clockwork_gateway_closing";
    } else if (!this.purposeFulfilled) this.fulfil();
  }
  /** Ratvar comes through */
  fulfil() {
    this.countdown?.stop();
    this.purposeFulfilled = true;
    for (const p of world.players) p.playSoundLocal({ file: "sound/effects/ratvar_rises.ogg", volume: 100, channel: "ark" } as never);
    this.addTimer(() => {
      clockState.gatewayActivated = true;
      const center = world.turfAt(Math.round((world.level(world.stationZ)?.width ?? 255) / 2), Math.round((world.level(world.stationZ)?.height ?? 255) / 2), world.stationZ);
      this.qdel();
      if (center) world.spawn("/obj/structure/destructible/clockwork/massive/ratvar", center);
      world.events.emit("clockGatewayActivated");
      if (center) for (const t of world.turfsInRange(center, 100)) ratvarAct(t, true, false, 100);
      setTimeout(() => SSticker.phase === "playing" && SSticker.endRound("Ratvar has been freed from his eternal prison. The clockwork cult wins!"), process.env.VMSTATION_ENV === "testing" ? 10 : 30_000);
    }, 128);
  }
  override qdel() {
    if (this.destroyed) return;
    SSshuttle.clearHostileEnvironment(this);
    this.glow?.qdel();
    this.glow = null;
    this.countdown?.qdel();
    this.countdown = null;
    for (const c of [...clockObjects]) if (c.isType("/obj/effect/clockwork/city_of_cogs_rift")) c.qdel();
    if (!this.purposeFulfilled && clockState.modeActive) {
      hierophantMessage("<span class='bold large_brass'>The Ark has fallen!</span>");
      for (const p of world.players) p.playSoundLocal({ file: null, channel: "ark" } as never);
    }
    // Everyone on Reebe is thrown back to the station
    const spots = landmarks("/obj/effect/landmark/event_spawn").map((l) => l.getTurf()).filter((t): t is Turf => !!t);
    for (const p of world.players) {
      const m = p.mob;
      if (!m || m.z !== this.z || !spots.length) continue;
      const mover = (m.loc && !m.loc.isTurf() ? m.loc : m) as Movable;
      mover.forceMove(pick(spots));
      m.overlayFullscreen("flash", Fullscreen.FlashStatic);
      m.clearFullscreen("flash", 30);
      if (m instanceof Living) m.stun(50);
    }
    if (clockState.ark === this) clockState.ark = null;
    super.qdel();
  }
  /** deconstruct(FALSE): a parting explosion */
  override objDestruction(_damageFlag: ArmorType | null) {
    if (this.purposeFulfilled) return void this.qdel();
    this.countdown?.stop();
    this.visibleMessage(`<span class='userdanger'>${e(this.name)} begins to pulse uncontrollably... you might want to run!</span>`);
    for (const p of world.players) {
      const m = p.mob;
      p.playSoundLocal({ file: "sound/effects/clockcult_gateway_disrupted.ogg", volume: 50, channel: "ark" } as never);
      if (m && (m.z === this.z || isServant(m))) p.playSoundLocal({ file: "sound/machines/clockcult/ark_deathrattle.ogg", volume: 100 });
    }
    if (this.glow) this.glow.iconState = "clockwork_gateway_disrupted";
    this.objIntegrity = 1;
    this.addTimer(() => {
      const t = this.getTurf();
      if (t) explosion(t, 1, 3, 8, 8);
      for (const p of world.players) p.playSoundLocal({ file: "sound/effects/explosion_distant.ogg", volume: 50 });
      this.qdel();
    }, 27);
  }
  override exAct(severity: number) {
    this.takeDamage(Math.max((this.objIntegrity * 0.7) / severity, 100), "brute", "bomb", false);
  }
  /** An admin ghost can start the countdown by hand */
  override attackGhost(user: Mob) {
    if (!(user instanceof Observer) || !user.client?.isAdmin?.()) return false;
    if (clockState.servantsActive) return user.toChat("<span class='danger'>The Ark is already counting down.</span>"), true;
    user.client.openWindow({ id: "picker:arkstart", kind: "picker", title: "REALLY activate the Ark's countdown? This cannot be undone.", width: 340, height: 180, data: { ui: "clockark", action: "start", arg: "choice", options: [{ id: "yes", name: "Yes - Activate the Ark" }, { id: "no", name: "No" }] } });
    return true;
  }
}
registerUI("clockark", (p, _action, params) => {
  const ark = clockState.ark;
  if (params.choice !== "yes" || !ark || clockState.servantsActive || !p.isAdmin) return;
  log(LogCategory.Admin, `Admin ${p.userkey} started the Ark's countdown on a non-clockcult mode!`);
  p.mob?.toChat("<span class='userdanger'>The gamemode is now being treated as clockwork cult, and the Ark is counting down from 35 minutes. You will need to create servant players yourself.</span>");
  ark.finalCountdown(35);
});
function dirText(from: Turf, to: Turf) {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  const ns = dy > 0 ? "north" : dy < 0 ? "south" : "";
  const ew = dx > 0 ? "east" : dx < 0 ? "west" : "";
  return ns + ew || "everywhere";
}

// ---- ratvar_act() ----
/** What Ratvar's light does: floors and walls turn to brass, the unenlightened burn */
/** cult/ratvar_act(): if we haven't changed type, a flash of gold */
function ratvarGoldFlash(t: Turf) {
  const previouscolor = t.color;
  t.color = "#FAE48C";
  t.addTimer(() => {
    t.color = previouscolor;
    t.updateAtomColour();
  }, 8);
}

export function ratvarAct(a: Atom, force = false, ignoreMobs = false, probability = 40): boolean {
  if (a.destroyed) return false;
  if (a.isTurf()) {
    const t = a as Turf;
    const hit = force || prob(probability);
    for (const c of [...t.contents]) {
      if (ignoreMobs && c instanceof Mob) continue;
      if (c instanceof Mob || hit) ratvarAct(c);
    }
    // the blood cult's engraved floor and runed wall, still theirs, flash gold
    if (!hit) {
      if (t.isType("/turf/closed/wall/mineral/cult") || t.isType("/turf/open/floor/engine/cult")) ratvarGoldFlash(t);
      return false;
    }
    if (t.isType("/turf/open/floor/clockwork") || t.isType("/turf/closed/wall/clockwork")) return true;
    if (t.isType("/turf/open/floor")) t.changeTurf("/turf/open/floor/clockwork");
    else if (t.isType("/turf/closed/wall")) t.changeTurf("/turf/closed/wall/clockwork");
    return true;
  }
  if (a instanceof Observer) {
    const old = a.color;
    a.color = "#FAE48C";
    a.addTimer(() => (a.color = old), 10);
    return true;
  }
  if (a instanceof Living) {
    // Drones have a ratvar_act() of their own: rebuilt as cogscarabs, or healed if they already are one
    const drone = a as Living & { ratvarAct?(): void };
    if (a.isType("/mob/living/simple_animal/drone") && drone.ratvarAct) {
      drone.ratvarAct();
      return false;
    }
    if (a.hasTrait(Trait.Godmode) || isServant(a) || a.stat === Stat.Dead) return false;
    if (a.isType("/mob/living/simple_animal/hostile/clockwork")) return false;
    a.toChat("<span class='userdanger'>A blinding light boils you alive! <i>Run!</i></span>");
    a.adjustFireStacks(20);
    a.igniteMob();
    return false;
  }
  if (a instanceof ClockworkStructure) return a.ratvarAct(), true;
  const t = a.getTurf();
  if (!t) return false;
  const own = a as Atom & { ratvarAct?(awakened: boolean): void };
  if (own.ratvarAct && !a.isType("/obj/mecha")) return own.ratvarAct(clockState.ratvarAwakens > 0), true;
  if (a.isType("/obj/item/stack/sheet/metal") || a.isType("/obj/item/stack/sheet/runed_metal")) {
    const n = (a as Item & { amount?: number }).amount ?? 1;
    a.qdel();
    world.spawn("/obj/item/stack/tile/brass", t, { amount: n });
    return true;
  }
  // chairs become brass ones facing the same way
  if (a.isType("/obj/structure/chair")) {
    if (a.isType("/obj/structure/chair/brass")) return false;
    world.spawn("/obj/structure/chair/brass", t, { dir: a.dir });
    a.qdel();
    return true;
  }
  // windoors: brass windoors mend once Ratvar is here, the rest become brass ones of the same name
  if (a.isType("/obj/machinery/door/window/clockwork")) {
    const W = a as Obj;
    if (clockState.ratvarAwakens) W.objIntegrity = W.maxIntegrity;
    return false;
  }
  if (a.isType("/obj/machinery/door/window")) {
    const C = world.spawn("/obj/machinery/door/window/clockwork", a.loc, { dir: a.dir });
    C.name = a.name;
    a.qdel();
    return true;
  }
  // airlocks become pinion airlocks that only allow servants
  if (a instanceof Airlock) {
    if (a.isType("/obj/machinery/door/airlock/clockwork")) return false;
    const A = world.spawn(a.glass ? "/obj/machinery/door/airlock/clockwork/brass" : "/obj/machinery/door/airlock/clockwork", t);
    A.name = a.name;
    a.qdel();
    return true;
  }
  if (a.isType("/obj/mecha")) return (a as Mecha).ratvarAct(clockState.ratvarAwakens > 0 || clockState.gatewayActivated, isServant, (L) => void ratvarAct(L)), false;
  return false;
}

// ---- Ratvar, the Clockwork Justiciar (ratvar_the_clockwork_justicar.dm) ----
export class Ratvar extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/massive/ratvar";
  override density = false;
  prey: Atom | null = null;
  clashing = false;
  convertRange = 10;
  private nextStep = 0;
  override initialize() {
    super.initialize();
    clockState.ratvarAwakens++;
    clockState.power = Infinity;
    for (const o of clockObjects) if (o instanceof ClockworkStructure) o.ratvarAct();
    world.events.emit("ratvarAwakens", this);
    for (const p of world.players) {
      p.mob?.toChat(`<span class='ratvar'>${text2ratvar("ONCE AGAIN MY LIGHT SHINES AMONG THESE PATHETIC STARS")}</span>`);
      p.playSoundLocal({ file: "sound/effects/ratvar_reveal.ogg", volume: 100 });
      if (p.mob instanceof Observer) p.mob.toChat(`<span class='ghostalert'>The Justiciar's light calls to you! Reach out to Ratvar in ${e(this.getTurf()?.area.name ?? "the station")} to be granted a shell to spread his glory!</span>`);
    }
    // The shuttle comes, for all the good it'll do
    SSshuttle.request(null, "", false, 0);
  }
  override destroy() {
    clockState.ratvarAwakens = Math.max(0, clockState.ratvarAwakens - 1);
    if (!clockState.ratvarAwakens) clockState.power = MAX_CLOCKWORK_POWER;
    super.destroy();
  }
  override takeDamage() {
    return 0;
  }
  override exAct() {}
  /** A ghost reaches out and becomes a cogscarab */
  override attackGhost(user: Mob) {
    if (!(user instanceof Observer) || !user.client) return false;
    const t = this.getTurf();
    if (!t) return true;
    const scarab = world.spawn<Mob>("/mob/living/simple_animal/drone/cogscarab/ratvar", t);
    scarab.visibleMessage(`<span class='heavy_brass'>${e(scarab.name)} forms, and its eyes blink open, glowing bright red!</span>`);
    const player = [...world.players].find((p) => p.mob === user);
    player?.setMob(scarab);
    user.qdel();
    addServant(scarab, true);
    return true;
  }
  tick() {
    if (this.clashing || this.destroyed) return;
    const now = Date.now();
    if (now < this.nextStep) return;
    this.nextStep = now + 1000;
    const here = this.getTurf();
    if (!here) return;
    for (const t of world.turfsInRange(here, this.convertRange)) ratvarAct(t);
    for (const t of world.turfsInRange(here, Math.round(this.convertRange / 2))) ratvarAct(t, true);
    const narsie = cultNarsie;
    if (narsie && !narsie.destroyed && narsie.z === this.z) {
      this.prey = narsie;
      if (Math.max(Math.abs(narsie.x - this.x), Math.abs(narsie.y - this.y)) <= 10) return void this.clash();
    }
    const meals = [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== Stat.Dead && m.z === this.z && !isServant(m) && !!m.userkey);
    let dir = pick([1, 2, 4, 8]);
    if (!this.prey && meals.length) {
      this.prey = pick(meals);
      (this.prey as Mob).toChat("<span class='heavy_brass'><font size=5>\"You will do, heretic.\"</font></span><br><span class='userdanger'>You feel something massive turn its crushing focus to you...</span>");
      (this.prey as Mob).client?.playSoundLocal({ file: "sound/effects/ratvar_reveal.ogg", volume: 100 });
    } else if (this.prey) {
      const prey = this.prey;
      if ((prey !== cultNarsie && prob(10) && meals.length > 1) || prey.z !== this.z || (prey instanceof Mob && !meals.includes(prey as Living))) {
        if (prey instanceof Mob) prey.toChat(isServant(prey) ? "<span class='heavy_brass'><font size=5>\"Serve me well.\"</font></span><br><span class='big_brass'>You feel great joy as your god turns His eye to another heretic...</span>" : "<span class='heavy_brass'><font size=5>\"No matter. I will find you later, heretic.\"</font></span><br><span class='userdanger'>You feel tremendous relief as the crushing focus relents...</span>");
        this.prey = null;
      } else {
        const dx = Math.sign(prey.x - this.x);
        const dy = Math.sign(prey.y - this.y);
        dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || dir;
      }
    }
    const dx = dir & 4 ? 1 : dir & 8 ? -1 : 0;
    const dy = dir & 1 ? 1 : dir & 2 ? -1 : 0;
    const next = world.turfAt(this.x + dx, this.y + dy, this.z);
    if (next) this.forceMove(next);
  }
  /** clash_of_the_titans(): the two gods fight until one breaks */
  clash() {
    const narsie = cultNarsie;
    if (this.clashing || !narsie) return;
    this.clashing = true;
    narsie.clashing = true;
    for (const p of world.players) {
      p.mob?.toChat("<span class='bold brass'><font size=5>\"YOU.\"</font></span>");
      p.mob?.toChat("<span class='bold cult'><font size=5>\"Ratvar?!\"</font></span>");
    }
    let base = 1;
    const round = () => {
      if (this.destroyed || narsie.destroyed) return;
      for (const p of world.players) p.playSoundLocal({ file: "sound/magic/clockwork/ratvar_attack.ogg", volume: 100 });
      const ratvarChance = rand(base, Math.max(base, Math.min(allServants().length, 50)));
      const narsieChance = rand(base, Math.max(base, Math.min([...world.mobs].filter((m) => isCultist(m)).length, 50)));
      if (ratvarChance > narsieChance) return this.clashResult("Ratvar", narsie);
      setTimeout(() => {
        for (const p of world.players) p.playSoundLocal({ file: "sound/magic/clockwork/narsie_attack.ogg", volume: 100 });
        if (narsieChance > ratvarChance) return this.clashResult("Nar'Sie", narsie);
        base *= 2;
        setTimeout(round, 500);
      }, 700);
    };
    round();
  }
  clashResult(winner: string, narsie: { clashing: boolean; qdel(): void }) {
    if (winner === "Ratvar") {
      for (const p of world.players) {
        p.mob?.toChat(`<span class='heavy_brass'><font size=5>"${pick(["DIE.", "ROT."])}"</font></span><br><span class='cult'><font size=5>"<b>${pick(["Nooooo...", "Not die. To y-", "Die. Ratv-", "Sas tyen re-"])}"</b></font></span>`);
        p.playSoundLocal({ file: "sound/magic/clockwork/anima_fragment_attack.ogg", volume: 100 });
        p.playSoundLocal({ file: "sound/magic/demon_dies.ogg", volume: 50 });
      }
      this.clashing = false;
      narsie.qdel();
    } else {
      for (const p of world.players) {
        p.mob?.toChat(`<span class='cult'><font size=5>"<b>${pick(["Ha.", "Ra'sha fonn dest.", "You fool. To come here."])}</b>"</font></span>`);
        p.playSoundLocal({ file: "sound/magic/demon_attack1.ogg", volume: 100 });
        p.playSoundLocal({ file: "sound/magic/clockwork/anima_fragment_death.ogg", volume: 62 });
      }
      narsie.clashing = false;
      this.qdel();
    }
  }
}

// ---- the celestial rifts and the servant blockers ----
export class CogsRift extends Effect {
  override type = "/obj/effect/clockwork/city_of_cogs_rift";
  override density = true;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
    this.visibleMessage(`<span class='warning'>The air above ${e(this.getTurf()?.name ?? "the floor")} shimmers and pops as a ${e(this.name)} forms there!</span>`);
    for (const p of world.players) {
      const m = p.mob;
      if (m && m.z === this.z) p.playSoundLocal({ file: "sound/magic/blink.ogg", volume: Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y)) >= 7 ? 10 : 50 });
    }
  }
  override destroy() {
    this.visibleMessage(`<span class='warning'>${e(this.name)} cracks as it destabilizes and breaks apart!</span>`);
    clockObjects.delete(this);
    super.destroy();
  }
  override takeDamage() {
    return 0;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/nullrod")) return user.toChat(`<span class='warning'>Your ${e(item.name)} seems to have no effect on ${e(this.name)}!</span>`), true;
    return true;
  }
  override attackHand(user: Mob) {
    this.beckon(user);
    return true;
  }
  override bumpedBy(a: Movable) {
    void this.climbThrough(a);
  }
  async climbThrough(a: Movable) {
    if (a.destroyed) return;
    if (a instanceof Living && a.client && !a.incapacitated()) {
      a.visibleMessage(`<span class='notice'>${e(a.name)} starts climbing through ${e(this.name)}...</span>`, `<span class='notice'>You begin climbing through ${e(this.name)}...</span>`, undefined, a);
      if (!(await a.doAfter(30, a, { needHands: false }))) return;
    }
    if (!a.isType("/obj/effect")) this.beckon(a);
  }
  beckon(a: Movable) {
    const carriesServant = (x: Atom): boolean => (x instanceof Living && isServant(x) && x.stat !== Stat.Dead) || x.contents.some(carriesServant);
    const dest = carriesServant(a) ? reebeHome() : clockState.cogsSpawns.length ? pick(clockState.cogsSpawns) : reebeHome();
    if (!dest) return;
    a.visibleMessage(`<span class='danger'>${e(a.name)} passes through ${e(this.name)}!</span>`);
    a.forceMove(dest);
    a.visibleMessage(`<span class='danger'>${e(a.name)} materializes from the air!</span>`, `<span class='boldannounce'>You pass through ${e(this.name)} and appear ${isServant(a) ? "back at the City of Cogs" : "somewhere unfamiliar. Looks like it was a one-way trip.."}.</span>`, undefined, a instanceof Mob ? a : null);
    doSparks(5, true, this);
    doSparks(5, true, a);
    if (a instanceof Living) {
      a.overlayFullscreen("flash", Fullscreen.FlashStatic);
      a.clearFullscreen("flash", 5);
      const hasBomb = (x: Atom): boolean => x.contents.some((c) => c.isType("/obj/item/transfer_valve") || hasBomb(c));
      if (hasBomb(a)) a.toChat("<span class='userdanger'>The air resonates with the Ark's presence; your explosives will be significantly dampened here!</span>");
    }
  }
}
/** "No man's land": servants can't cross these arrows, except going the way they point */
export class ServantBlocker extends Effect {
  override type = "/obj/effect/clockwork/servant_blocker";
  override density = true;
  override initialize() {
    super.initialize();
    this.mouseOpacity = 0;
  }
  override canPass(mover: Atom) {
    const carried = (x: Atom): Living[] => [...(x instanceof Living ? [x] : []), ...x.contents.flatMap(carried)];
    for (const l of carried(mover)) {
      if (isServant(l) && l.stat !== Stat.Dead && dirTo(mover, this) !== this.dir) {
        l.toChat("<span class='warning'>The space beyond here can't be accessed by you or other servants!</span>");
        return false;
      }
    }
    const thrower = (mover as Atom & { thrownBy?: Atom | null }).thrownBy;
    if (mover instanceof Item && thrower && isServant(thrower)) return false;
    return true;
  }
  /** CanAtmosPass = ATMOS_PASS_NO */
  canAtmosPass = 0;
  override takeDamage() {
    return 0;
  }
  override exAct() {}
  override qdel() {
    // Only an admin's force delete removes these
    if (!(this as ServantBlocker & { forceDelete?: boolean }).forceDelete) return;
    super.qdel();
  }
}
function dirTo(from: Atom, to: Atom) {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
}

// ---- processing: the Ark and Ratvar tick with the world ----
class ClockSubsystem extends Subsystem {
  override name = "clockwork";
  override wait = 5;
  override priority = 60;
  override fire() {
    const ark = clockState.ark;
    if (ark && !ark.destroyed) ark.tick();
    for (const o of [...clockObjects]) if (o instanceof Ratvar) o.tick();
    world.events.emit("clockProcess");
  }
}
Master.add(new ClockSubsystem());

// ---- the game mode's state (clock_cult.dm); the mode itself lives in gamemodes/clock_cult.ts ----
/** The clockwork cult mode is running (istype(SSticker.mode, /datum/game_mode/clockwork_cult)) */
export function clockModeActive(): boolean {
  return clockState.modeActive;
}

/** The team's round end report */
export function clockReport() {
  const all = allServants();
  if (!all.length && !clockState.modeActive) return "";
  const parts = [clockState.gatewayActivated ? "<span class='greentext big'>Ratvar's servants defended the Ark until its activation!</span>" : "<span class='redtext big'>The Ark was destroyed! Ratvar will rust away for all eternity!</span>", " "];
  parts.push(`<b>The servants' objective was:</b> ${CLOCKCULT_OBJECTIVE}.`);
  parts.push(`<b>Construction Value(CV)</b> was: <b>${clockState.constructionValue}</b>`);
  for (const tier of [SCRIPTURE_SCRIPT, SCRIPTURE_APPLICATION]) parts.push(`<b>${tier} scripture</b> was: <b>${scriptureUnlocked(tier) ? "UN" : ""}LOCKED</b>`);
  const em = clockState.eminence;
  if (em) parts.push(`<span class='header'>The Eminence was:</span> <b>${e(em.userkey ?? em.name)}</b>`);
  const members = all.filter((m) => m !== em);
  if (members.length) parts.push("<span class='header'>Ratvar's servants were:</span>", members.map((m) => `<b>${e((m as Mob & { realName?: string }).realName ?? m.name)}</b> (${e(m.userkey ?? "?")})${m.stat === Stat.Dead ? " <span class='redtext'>died</span>" : ""}`).join("<br>"));
  return `<div class='panel clockborder'>${parts.join("<br>")}</div>`;
}

registerType("/obj/structure/destructible/clockwork", ClockworkStructure);
registerType("/obj/structure/destructible/clockwork/powered", ClockworkPowered);
registerType("/obj/structure/destructible/clockwork/massive/celestial_gateway", Ark);
registerType("/obj/structure/destructible/clockwork/massive/ratvar", Ratvar);
registerType("/obj/effect/clockwork/city_of_cogs_rift", CogsRift);
registerType("/obj/effect/clockwork/servant_blocker", ServantBlocker);
registerType("/obj/item/paper/servant_primer", ServantPrimer);

// mind_transfer: a servant of Ratvar's mind resists the swap
mindswapResistantRoles.push(ClockServant);
registerAntag(ClockServant);

// enslave_mind_to_creator(): a servant's creation serves Ratvar
world.events.on("mindEnslaved", (mind: Mind, creator: Mob) => {
  if (mind.current && isServant(creator)) addServant(mind.current);
});

// remove_servant_of_ratvar(): a brain borged under any laws but Ratvar's is freed
world.events.on("removeServantOfRatvar", (m: Mob, silent: boolean) => {
  if (isServant(m)) removeServant(m, silent);
});

// SSevents and the random events of modules/events. Each event control's weight, earliest start, minimum players,
// maximum occurrences, holiday and alert settings come from its /datum/round_event_control type.
import { here, onStage, playersHere, stage, type Stage } from "./stage";
import { frontierGame, isFrontier } from "../frontier/mode";
import { debrisLocs } from "../gamemodes/meteors";
import { spawnRod } from "../effects/immovable_rod";
import { stationName } from "../station_name";
import { hasStatus } from "../status_effects";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Stat } from "../../engine/mob";
import { Subsystem, Master } from "../../controllers/master";
import { sleep } from "../../engine/datum";
import { SSticker } from "../ticker";
import { priorityAnnounce, messageAdmins, messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { addVerb } from "../verbs";
import { deadchatBroadcast } from "../speech";
import { Space } from "../turfs/turfs";
import { Apc } from "../power/apc";
import { Telecomms } from "../machinery/telecomms";
import { Vending } from "../machinery/vending";
import { CopyMimic } from "../combat/magic";
import { powerFail } from "../power/power_failure";
import { ionStorm } from "./ion_storm";
import { Carbon, Human } from "../mobs/human";
import { canHeartattack, undergoingCardiacArrest } from "../medical/internal_organs/heart";
import { diseasesOf, forceContractDisease, makeDisease } from "../disease/disease";
import { halSounds, halWeirdSounds, halStationMessage, hallucinate } from "../hallucination";
import { findSafeTurf } from "../effects/teleport";
import { explosion } from "../explosion";
import { ALL_JOBS, landmarks, setOverflowRole } from "../jobs";
import { isStationLevel } from "../levels";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, shuffle } from "../util";
import { ChatType } from "@vmstation/shared";
import { prompts } from "../input";
import { R_FUN } from "../../admin/rights";
import type { Player } from "../../net/player";
import { ShuttleLoan } from "./shuttle_loan";
import { RoundEvent, getActivePlayerCount, runningEvents, processRunningEvents } from "./round_event";
import { gameOptions } from "../gamemodes/game_options";
import { SSblackbox, FeedbackType } from "../blackbox";

/** /datum/round_event_control */
export interface EventControl {
  id: string;
  name: string;
  /** The control's typepath, for its weight, earliest start, minimum players and maximum occurrences */
  path: string;
  /** typepath: the event made each time the control runs */
  event: new () => RoundEvent;
  /** Weight for controls the typetree has no weight for */
  fallbackWeight: number;
  minPlayers?: number;
  /** Minutes into the round, for controls the typetree has no earliest_start for */
  earliest?: number;
  maxOccurrences?: number;
  /** /datum/round_event_control/wizard: only runs once Summon Events has replaced the normal pool */
  wizard?: boolean;
  /** holidayID: only happens on that holiday (game/holidays.ts) */
  holiday?: string;
  /** canSpawnEvent(): extra conditions */
  canSpawn?(): boolean;
  /** preRunEvent(): false is EVENT_CANT_RUN, and the control never runs again */
  preRun?(): boolean;
  /** admin_setup(): what an admin forcing the event is asked first */
  adminSetup?(admin: Player): Promise<void>;
}
/** The original's name for a control */
export type RoundEventDef = EventControl;

/** game/holidays.ts tells us what's being celebrated */
export const eventHooks = { holidayActive: (_name: string) => false, getHoliday: () => {} };

/** E.weight *= mod: things that change an event's odds for the rest of the round (emagged meteor satellites) */
export const eventWeightMods = new Map<string, number>();
/** E.weight = N: a control's weight changed outright for the rest of the round, keyed by its typepath */
const eventWeightSets = new Map<string, number>();

/** Other modules add their own events (alien infestation etc) */
export function registerEvent(e: EventControl) {
  EVENTS.push(e);
}

/** alert_observers */
function alertsObservers(e: EventControl) {
  const v = typeExists(e.path) ? resolvedVars(e.path).alertObservers : undefined;
  return v === undefined ? true : !!v;
}

// ---- carp migration ----
class CarpMigration extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/carp_migration";
  private hasAnnounced = false;
  override setup() {
    this.startWhen = rand(40, 60);
  }
  override announce() {
    priorityAnnounce(`Unknown biological entities have been detected near ${stationName()}, please stand-by.`, "Lifesign Alert", "sound/ai/attention");
  }
  override start() {
    let fish = null;
    for (const C of landmarks("/obj/effect/landmark/carpspawn")) {
      if (prob(95)) fish = world.spawn("/mob/living/simple_animal/hostile/carp", C.loc);
      else {
        fish = world.spawn("/mob/living/simple_animal/hostile/carp/megacarp", C.loc);
        // Prefer to announce the megacarps over the regular fishies
        this.fishannounce(fish);
      }
    }
    this.fishannounce(fish);
  }
  /** Only the first fish is announced */
  private fishannounce(fish: import("../../engine/atom").Atom | null) {
    if (this.hasAnnounced) return;
    this.announceToGhosts(fish);
    this.hasAnnounced = true;
  }
}

// ---- communications blackout ----
class CommunicationsBlackout extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/communications_blackout";
  override announce(fake: boolean) {
    const alert = pick(["Ionospheric anomalies detected. Temporary telecommunication failure imminent. Please contact you*%fj00)`5vc-BZZT", "Ionospheric anomalies detected. Temporary telecommunication failu*3mga;b4;'1v¬-BZZZT", "Ionospheric anomalies detected. Temporary telec#MCi46:5.;@63-BZZZZT", "Ionospheric anomalies dete'fZ\\kg5_0-BZZZZZT", "Ionospheri:%£ MCayj^j<.3-BZZZZZZT", "#4nd%;f4y6,>£%-BZZZZZZZT"]);
    // AIs are always aware of communication blackouts
    for (const A of here(world.mobs)) if (A.isType("/mob/living/silicon/ai")) A.toChat(`<br><span class='warning'><b>${escapeHtml(alert)}</b></span><br>`);
    // Most of the time there's no announcement, so AIs can fake blackouts
    if (prob(30) || fake) priorityAnnounce(alert, "", "sound/ai/attention");
  }
  override start() {
    for (const T of here(world.instancesOf(Telecomms))) T.empAct(1);
  }
}

// ---- electrical storm ----
class ElectricalStorm extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/electrical_storm";
  lightsoutAmount = 1;
  lightsoutRange = 25;
  override announce() {
    priorityAnnounce("An electrical storm has been detected in your area, please repair potential electronic overloads.", "Electrical Storm Alert", "sound/ai/attention");
  }
  override start() {
    const epicentreList = [];
    for (let i = 1; i <= this.lightsoutAmount; i++) {
      const T = findSafeTurf();
      if (T) epicentreList.push(T);
    }
    for (const centre of epicentreList) {
      for (const A of here(world.instancesOf(Apc))) {
        const T = A.getTurf();
        if (T && T.z === centre.z && Math.max(Math.abs(T.x - centre.x), Math.abs(T.y - centre.y)) <= this.lightsoutRange) A.overloadLighting();
      }
    }
  }
}

// ---- grid check ----
class GridCheck extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/grid_check";
  override announce() {
    priorityAnnounce(`Abnormal activity detected in ${stationName()}'s powernet. As a precautionary measure, the station's power will be shut off for an indeterminate duration.`, "Critical Power Failure", "sound/ai/poweroff");
  }
  override start() {
    powerFail(30, 120);
  }
}

// ---- ion storm ----
class IonStorm extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/ion_storm";
  override start() {
    ionStorm();
  }
}

// ---- brand intelligence ----
const RAMPANT_SPEECHES = ["Try our aggressive new marketing strategies!", "You should buy products to feed your lifestyle obsession!", "Consume!", "Your money can buy happiness!", "Engage direct marketing!", "Advertising is legalized lying! But don't let that put you off our great deals!", "You don't want to buy anything? Yeah, well, I didn't want to buy your mom either."];
class BrandIntelligence extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/brand_intelligence";
  vendingMachines: Vending[] = [];
  infectedMachines: Vending[] = [];
  originMachine: Vending | null = null;
  override announce(fake: boolean) {
    let source = "unknown machine";
    if (fake) source = String(resolvedVars("/obj/machinery/vending/cola").name ?? source);
    else if (this.originMachine) source = this.originMachine.name;
    priorityAnnounce(`Rampant brand intelligence has been detected aboard ${stationName()}. Please stand by. The origin is believed to be ${/^[aeiou]/i.test(source) ? "an" : "a"} ${source}.`, "Machine Learning Alert", "sound/ai/attention");
  }
  override start() {
    this.vendingMachines = stage() ? here(world.instancesOf(Vending)) : [...world.instancesOf(Vending)].filter((V) => isStationLevel(V.z));
    if (!this.vendingMachines.length) {
      this.kill();
      return;
    }
    this.originMachine = pick(this.vendingMachines);
    this.vendingMachines.splice(this.vendingMachines.indexOf(this.originMachine), 1);
    this.originMachine.shutUp = false;
    this.originMachine.shootInventory = true;
    this.announceToGhosts(this.originMachine);
  }
  override tick() {
    const origin = this.originMachine;
    // The original vending machine is gone, or its voice switch was flipped
    if (!origin || origin.destroyed || origin.shutUp) {
      for (const saved of this.infectedMachines) saved.shootInventory = false;
      if (origin) {
        origin.speak("I am... vanquished. My people will remem...ber...meeee.");
        origin.visibleMessage(`${escapeHtml(origin.name)} beeps and seems lifeless.`);
      }
      this.kill();
      return;
    }
    this.vendingMachines = this.vendingMachines.filter((V) => !V.destroyed);
    // Every machine is infected
    if (!this.vendingMachines.length) {
      for (const upriser of this.infectedMachines) {
        if (upriser.destroyed) continue;
        if (prob(70)) {
          const M = world.spawn<CopyMimic>("/mob/living/simple_animal/hostile/mimic/copy", upriser.loc);
          // It deletes the upriser and overrides any machine checks
          M.copyObject(upriser, null, true);
          M.faction = ["profit"];
          M.speak = [...RAMPANT_SPEECHES];
          M.speakChance = 7;
        } else {
          explosion(upriser.getTurf(), -1, 1, 2, 4, false);
          upriser.qdel();
        }
      }
      this.kill();
      return;
    }
    if (this.activeFor % 4 === 0) {
      const rebel = pick(this.vendingMachines);
      this.vendingMachines.splice(this.vendingMachines.indexOf(rebel), 1);
      this.infectedMachines.push(rebel);
      rebel.shutUp = false;
      rebel.shootInventory = true;
      if (this.activeFor % 8 === 0) origin.speak(pick(RAMPANT_SPEECHES));
    }
  }
}

// ---- false alarm ----
class FalseAlarm extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/falsealarm";
  override announce(fake: boolean) {
    // What are you doing
    if (fake) return;
    const eventsList = gatherFalseEvents(getActivePlayerCount(true, true, true), SSticker.mode?.configTag ?? "");
    const control = falseAlarmState.forcedType ?? (eventsList.length ? pick(eventsList) : null);
    falseAlarmState.forcedType = null;
    if (!control?.event) return;
    const E = new control.event();
    E.control = { name: control.name, alertObservers: alertsObservers(control) };
    messageAdmins(`False Alarm: ${control.name}`);
    // Not processed: no starts, no ticks, no ends; just announced like it's happening
    E.setup();
    E.announce(true);
  }
}
/** The falsealarm control's forced_type: the scare an admin picked */
export const falseAlarmState: { forcedType: EventControl | null } = { forcedType: null };
/** gather_false_events(): every event that could happen now and can be faked */
function gatherFalseEvents(playersAmt: number, gamemode: string): EventControl[] {
  return EVENTS.filter((E) => E.id !== "falsealarm" && SSevents.canSpawnEvent(E, playersAmt, gamemode) && new E.event().fakeable);
}

// ---- random heart attack ----
class HeartAttack extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/heart_attack";
  override start() {
    const contestants = new Map<Human, number>();
    for (const p of shuffle(playersHere(world.players))) {
      const H = p.mob;
      if (!(H instanceof Human) || !H.client || H.stat === Stat.Dead) continue;
      if (H.inCritical() || !canHeartattack(H) || hasStatus(H, "exercised") || diseasesOf(H).some((D) => D.path === "/datum/disease/heart_failure") || undergoingCardiacArrest(H)) continue;
      // Multiple junk food items recently
      contestants.set(H, H.satiety <= -60 ? 3 : 1);
    }
    if (!contestants.size) return;
    let r = Math.random() * [...contestants.values()].reduce((a, b) => a + b, 0);
    let winner = [...contestants.keys()][0];
    for (const [H, w] of contestants) {
      r -= w;
      if (r <= 0) {
        winner = H;
        break;
      }
    }
    forceContractDisease(winner, makeDisease("/datum/disease/heart_failure"), false);
    this.announceToGhosts(winner);
  }
}

// ---- immovable rod ----
/** The immovablerod control's special_target: where an admin aimed it */
export const immovableRodState: { specialTarget: import("../../engine/atom").Atom | null } = { specialTarget: null };
class ImmovableRodEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/immovable_rod";
  override announce() {
    priorityAnnounce("What the fuck was that?!", "General Alert", "sound/ai/attention");
  }
  override start() {
    const startside = pick([1, 2, 4, 8]);
    const z = pick(world.levelsWithTrait("station")).z;
    const [startT, endT] = debrisLocs(startside, z);
    if (!startT) return;
    const rod = spawnRod("/obj/effect/immovablerod", startT, endT, immovableRodState.specialTarget);
    this.announceToGhosts(rod);
  }
}

// ---- mass hallucination ----
class MassHallucination extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/mass_hallucination";
  override start() {
    const targets = here(world.mobs).filter((C): C is Carbon => C instanceof Carbon && C.stat !== Stat.Dead);
    switch (rand(1, 4)) {
      case 1: {
        // The same sound for everyone
        const sound = pick(["airlock", "airlock_pry", "console", "explosion", "far_explosion", "mech", "glass", "alarm", "beepsky", "mech", "wall_decon", "door_hack", "tesla"]);
        for (const C of targets) void halSounds(C, sound);
        break;
      }
      case 2: {
        const weirdsound = pick(["phone", "hallelujah", "highlander", "hyperspace", "game_over", "creepy", "tesla"]);
        for (const C of targets) void halWeirdSounds(C, weirdsound);
        break;
      }
      case 3: {
        const stationmessage = pick(["ratvar", "shuttle_dock", "blob_alert", "malf_ai", "meteors", "supermatter"]);
        for (const C of targets) void halStationMessage(C, stationmessage);
        break;
      }
      default: {
        const picked = pick(["bolts", "chat", "message", "bolts", "fake_flood", "battle", "fire", "self_delusion", "death", "delusion", "oh_yeah"]);
        for (const C of targets) hallucinate(C, picked);
        break;
      }
    }
  }
}

// ---- bureaucratic error ----
class BureaucraticError extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/bureaucratic_error";
  override announce() {
    priorityAnnounce("A recent bureaucratic error in the Organic Resources Department may result in personnel shortages in some departments and redundant staffing in others.", "Paperwork Mishap Alert", "sound/ai/attention");
  }
  override start() {
    setOverflowRole(pick(ALL_JOBS));
  }
}

// ---- aurora caelus ----
const AURORA_COLORS = ["#A2FF80", "#A2FF8B", "#A2FF96", "#A2FFA5", "#A2FFB6", "#A2FFC7", "#A2FFDE", "#A2FFEE"];
/** DYNAMIC_LIGHTING_IFSTARLIGHT: areas lit by starlight */
const DYNAMIC_LIGHTING_IFSTARLIGHT = 3;
function starlitSpace(): Space[] {
  const out: Space[] = [];
  for (const A of world.areas.values()) {
    if (resolvedVars(A.type).dynamicLighting !== DYNAMIC_LIGHTING_IFSTARLIGHT) continue;
    for (const S of A.turfs) if (S instanceof Space) out.push(S);
  }
  return out;
}
class AuroraCaelus extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/aurora_caelus";
  /** Cycles from 1 to 8, slowly changing colours from gentle green to gentle blue */
  auroraProgress = 0;
  override announce() {
    priorityAnnounce(`${stationName()}: A harmless cloud of ions is approaching your station, and will exhaust their energy battering the hull. Nanotrasen has approved a short break for all employees to relax and observe this very rare event. During this time, starlight will be bright but gentle, shifting between quiet green and blue colors. Any staff who would like to view these lights for themselves may proceed to the area nearest to them with viewing ports to open space. We hope you enjoy the lights.`, "", "sound/misc/notice2", null, "Nanotrasen Meteorology Division");
    for (const p of world.players) if (p.mob && isStationLevel(p.mob.z) && p.prefs.hearMidis) p.playSoundLocal({ file: "sound/ambience/aurora_caelus", volume: 20 });
  }
  override start() {
    for (const S of starlitSpace()) {
      S.lightRange *= 3;
      S.lightPower *= 0.5;
    }
  }
  override tick() {
    if (this.activeFor % 5 !== 0) return;
    this.auroraProgress++;
    const color = AURORA_COLORS[this.auroraProgress - 1];
    if (!color) return;
    for (const S of starlitSpace()) S.lightColor = color;
  }
  override end() {
    for (const S of starlitSpace()) this.fadeToBlack(S);
    priorityAnnounce(`The aurora caelus event is now ending. Starlight conditions will slowly return to normal. When this has concluded, please return to your workplace and continue work as normal. Have a pleasant shift, ${stationName()}, and thank you for watching with us.`, "", "sound/misc/notice2", null, "Nanotrasen Meteorology Division");
  }
  private fadeToBlack(S: Space) {
    const v = resolvedVars(S.type);
    const newLight = Number(v.lightRange ?? 0);
    const step = () => {
      if (S.destroyed) return;
      if (S.lightRange > newLight) {
        S.lightRange = Math.max(newLight, S.lightRange - 0.2);
        S.addTimer(step, 30);
        return;
      }
      S.lightRange = newLight;
      S.lightPower = Number(v.lightPower ?? 1);
      S.lightColor = typeof v.lightColor === "string" ? v.lightColor : "";
    };
    step();
  }
}

const EVENTS: EventControl[] = [
  { id: "carp_migration", name: "Carp Migration", path: "/datum/round_event_control/carp_migration", fallbackWeight: 15, event: CarpMigration },
  { id: "comms_blackout", name: "Communications Blackout", path: "/datum/round_event_control/communications_blackout", fallbackWeight: 30, event: CommunicationsBlackout },
  { id: "electrical_storm", name: "Electrical Storm", path: "/datum/round_event_control/electrical_storm", fallbackWeight: 20, event: ElectricalStorm },
  { id: "grid_check", name: "Grid Check", path: "/datum/round_event_control/grid_check", fallbackWeight: 10, event: GridCheck },
  { id: "ion_storm", name: "Ion Storm", path: "/datum/round_event_control/ion_storm", fallbackWeight: 15, event: IonStorm },
  { id: "brand_intelligence", name: "Brand Intelligence", path: "/datum/round_event_control/brand_intelligence", fallbackWeight: 5, event: BrandIntelligence },
  { id: "falsealarm", name: "False Alarm", path: "/datum/round_event_control/falsealarm", fallbackWeight: 20, event: FalseAlarm,
    adminSetup: async (admin) => {
      if (!admin.checkRights(R_FUN) || !admin.mob) return;
      const possible = EVENTS.filter((E) => new E.event().fakeable);
      const picked = await prompts.choose(admin.mob, "Select the scare.", possible.map((E) => E.name));
      falseAlarmState.forcedType = possible.find((E) => E.name === picked) ?? null;
    },
    canSpawn: () => gatherFalseEvents(getActivePlayerCount(true, true, true), SSticker.mode?.configTag ?? "").length > 0 },
  { id: "heart_attack", name: "Random Heart Attack", path: "/datum/round_event_control/heart_attack", fallbackWeight: 20, event: HeartAttack },
  { id: "immovable_rod", name: "Immovable Rod", path: "/datum/round_event_control/immovable_rod", fallbackWeight: 10, event: ImmovableRodEvent,
    adminSetup: async (admin) => {
      if (!admin.checkRights(R_FUN) || !admin.mob) return;
      const aimed = await prompts.alert(admin.mob, "Aimed at current location?", "Sniperod", ["Yes", "No"]);
      if (aimed === "Yes") immovableRodState.specialTarget = admin.mob.getTurf();
    } },
  { id: "mass_hallucination", name: "Mass Hallucination", path: "/datum/round_event_control/mass_hallucination", fallbackWeight: 10, event: MassHallucination },
  { id: "shuttle_loan", name: "Shuttle Loan", path: "/datum/round_event_control/shuttle_loan", fallbackWeight: 10, event: ShuttleLoan },
  { id: "bureaucratic_error", name: "Bureaucratic Error", path: "/datum/round_event_control/bureaucratic_error", fallbackWeight: 5, event: BureaucraticError },
  // Needs the STARLIGHT config flag, which the original's game_options leaves off
  { id: "aurora_caelus", name: "Aurora Caelus", path: "/datum/round_event_control/aurora_caelus", fallbackWeight: 1, event: AuroraCaelus, canSpawn: () => false },
];

/** What preRunEvent() decided */
export enum EventResult {
  CantRun,
  Ready,
  Cancelled,
  Interrupted,
}

/** The deciseconds between random events, before Summon Events speeds them up: 3 to 10 minutes */
const DEFAULT_FREQUENCY_LOWER = 1800;
const DEFAULT_FREQUENCY_UPPER = 6000;
/** The admins' ten seconds to cancel a random event */
const CANCEL_WINDOW = 100;

class EventSubsystem extends Subsystem {
  override name = "events";
  /** The default wait: two seconds */
  override wait = 20;
  override priority = 95;
  /** scheduled: the world.time a random event can next be picked */
  nextEvent = 0;
  /** Each control's occurrences */
  counts = new Map<string, number>();
  /** Controls an admin can still cancel (triggering) */
  triggering = new Set<string>();
  /** Controls whose max_occurrences an EVENT_CANT_RUN set to 0 */
  cantRun = new Set<string>();
  /** Summon Events: wizard events only, between these many deciseconds apart */
  wizardMode = false;
  frequencyLower = DEFAULT_FREQUENCY_LOWER;
  frequencyUpper = DEFAULT_FREQUENCY_UPPER;

  /** Initialize(): today's holidays are worked out and celebrated */
  override init(): void {
    eventHooks.getHoliday();
  }

  /** toggleWizardmode() */
  toggleWizardmode(): void {
    this.wizardMode = !this.wizardMode;
    const state = this.wizardMode ? `enabled, events will occur every ${this.frequencyLower / 600} to ${this.frequencyUpper / 600} minutes` : "disabled";
    messageAdmins(`Summon Events has been ${state}!`);
    log(LogCategory.Game, `Summon Events was ${state}!`);
  }

  /** resetFrequency() */
  resetFrequency(): void {
    this.frequencyLower = DEFAULT_FREQUENCY_LOWER;
    this.frequencyUpper = DEFAULT_FREQUENCY_UPPER;
  }
  /** summonevents(): the first casting turns wizard mode on, every later one makes events come faster */
  summonEvents() {
    if (!this.wizardMode) {
      // 1 to 5 minutes
      this.frequencyLower = 600;
      this.frequencyUpper = 3000;
      this.toggleWizardmode();
    } else {
      // The upper bound falls a minute each time, making the average time between events lessen
      this.frequencyUpper -= 600;
      if (this.frequencyUpper < this.frequencyLower) this.frequencyUpper = this.frequencyLower;
      this.reschedule();
      messageAdmins(`Summon Events intensifies, events will now occur every ${this.frequencyLower / 600} to ${this.frequencyUpper / 600} minutes.`);
      log(LogCategory.Game, "Summon Events was increased!");
      return;
    }
    this.reschedule();
  }

  /** reschedule(): the world.time to pick the next random event at */
  reschedule() {
    this.nextEvent = world.time + rand(this.frequencyLower, Math.max(this.frequencyLower, this.frequencyUpper));
  }

  /** fire(): a random event when it's time, then every running event's tick */
  override fire() {
    if (SSticker.phase !== "playing") return;
    // The station's events happen to a station: on the frontier only while somebody is there to have them
    if ((!isFrontier() || frontierGame.onStation().length) && this.nextEvent <= world.time) {
      void this.runRandom();
      this.reschedule();
    }
    processRunningEvents();
  }


  /** canSpawnEvent(): occurrences, earliest start, wizard mode, players, game mode lists, holiday and its own checks */
  canSpawnEvent(e: EventControl, playersAmt: number, gamemode: string) {
    const v = typeExists(e.path) ? resolvedVars(e.path) : {};
    const maxOccurrences = this.cantRun.has(e.id) ? 0 : Number(v.maxOccurrences ?? e.maxOccurrences ?? 20);
    if ((this.counts.get(e.id) ?? 0) >= maxOccurrences) return false;
    const earliestDs = Math.ceil((v.earliestStart !== undefined ? Number(v.earliestStart) : (e.earliest ?? 0) * 600) * gameOptions.eventsMinTimeMul);
    if (earliestDs >= (world.time - SSticker.roundStartTime)) return false;
    if (!!(v.wizardevent ?? e.wizard) !== this.wizardMode) return false;
    if (playersAmt < Math.ceil(Number(v.minPlayers ?? e.minPlayers ?? 0) * gameOptions.eventsMinPlayersMul)) return false;
    const black = Array.isArray(v.gamemodeBlacklist) ? (v.gamemodeBlacklist as unknown[]).map(String) : [];
    const white = Array.isArray(v.gamemodeWhitelist) ? (v.gamemodeWhitelist as unknown[]).map(String) : [];
    if (black.length && black.includes(gamemode)) return false;
    if (white.length && !white.includes(gamemode)) return false;
    const holiday = String(v.holidayID ?? e.holiday ?? "");
    if (holiday && !eventHooks.holidayActive(holiday)) return false;
    if (e.canSpawn && !e.canSpawn()) return false;
    return true;
  }

  /** The control's weight: the typetree's, or the fallback for controls it doesn't give one, times any round modifier */
  private weightOf(e: EventControl): number {
    return eventWeight(e.path) * (eventWeightMods.get(e.path) ?? 1);
  }

  /** spawnEvent(): controls with a negative weight are forced; otherwise a weighted pick from what can happen now */
  async runRandom() {
    const gamemode = SSticker.mode?.configTag ?? "";
    // Only alive, non-AFK human players count towards this
    const playersAmt = getActivePlayerCount(true, true, true);
    let sumOfWeights = 0;
    for (const E of EVENTS) {
      if (!this.canSpawnEvent(E, playersAmt, gamemode)) continue;
      const weight = this.weightOf(E);
      // Round-start events and the like
      if (weight < 0) {
        const res = await this.triggerEvent(E);
        // Like it never happened
        if (res === EventResult.Interrupted) continue;
        if (res === EventResult.CantRun) return;
      }
      sumOfWeights += weight;
    }
    // Now the weight we want to select
    sumOfWeights = rand(0, Math.floor(sumOfWeights));
    for (const E of EVENTS) {
      if (!this.canSpawnEvent(E, playersAmt, gamemode)) continue;
      sumOfWeights -= this.weightOf(E);
      // We've hit our goal
      if (sumOfWeights <= 0 && (await this.triggerEvent(E))) return;
    }
  }

  /** TriggerEvent(): an event that can't run never runs again */
  private async triggerEvent(E: EventControl): Promise<EventResult> {
    const res = await this.preRunEvent(E);
    if (res === EventResult.CantRun) this.cantRun.add(E.id);
    else if (res === EventResult.Ready) this.trigger(E.id, true);
    return res;
  }

  /** preRunEvent(): admins get ten seconds to cancel, then the conditions are checked again */
  async preRunEvent(e: EventControl): Promise<EventResult> {
    if (e.preRun && !e.preRun()) {
      this.cantRun.add(e.id);
      return EventResult.CantRun;
    }
    this.triggering.add(e.id);
    if (alertsObservers(e)) {
      const link = `<a href='#' data-action='ui' data-ui='eventcontrol' data-act='cancel' data-id='${escapeHtml(e.id)}'>CANCEL</a>`;
      log(LogCategory.Admin, `Random Event triggering in 10 seconds: ${e.name}`);
      for (const p of world.clients()) if (p.isAdmin()) p.toChat(`<span class='admin'><span class='prefix'>ADMIN LOG:</span> <span class='message'>Random Event triggering in 10 seconds: ${escapeHtml(e.name)} (${link})</span></span>`, ChatType.Admin);
      await sleep(CANCEL_WINDOW);
      if (!this.canSpawnEvent(e, getActivePlayerCount(true, true, true), SSticker.mode?.configTag ?? "")) {
        messageAdmins(`Second pre-condition check for ${e.name} failed, skipping...`);
        return EventResult.Interrupted;
      }
    }
    // An admin cancelled it
    if (!this.triggering.has(e.id)) return EventResult.Cancelled;
    this.triggering.delete(e.id);
    return EventResult.Ready;
  }

  /** runEvent(): a new event from the control */
  trigger(id: string, random = false): boolean {
    const e = EVENTS.find((x) => x.id === id);
    if (!e) return false;
    void this.runEvent(e, random);
    return true;
  }

  /**
   * topic.dm forceevent: the control's admin setup, then the event, held while the admin is asked whether the crew
   * gets its announcement. Cancelling kills it
   */
  async forceEvent(admin: Player, id: string): Promise<boolean> {
    const e = EVENTS.find((x) => x.id === id);
    if (!e) return false;
    await e.adminSetup?.(admin);
    const where = isFrontier() ? await frontierGame.pickStage(admin) : null;
    if (isFrontier() && !where) return false;
    await this.runEvent(e, false, async (E) => {
      if (E.announceWhen <= 0) return;
      E.processing = false;
      const prompt = admin.mob ? await prompts.alert(admin.mob, "Would you like to alert the crew?", "Alert", ["Yes", "No", "Cancel"]) : null;
      if (prompt === "Cancel") {
        E.kill();
        return;
      }
      if (prompt === "No") E.announceWhen = -1;
      E.processing = true;
    }, where);
    return true;
  }

  /** runEvent(): the control's event made and set going; `hold` runs before its first tick */
  private async runEvent(e: EventControl, random: boolean, hold?: (E: RoundEvent) => Promise<void>, at: Stage | null = null): Promise<void> {
    this.counts.set(e.id, (this.counts.get(e.id) ?? 0) + 1);
    if (random) log(LogCategory.Game, `Random Event triggering: ${e.name} (${e.path})`);
    const alert = alertsObservers(e);
    if (alert) deadchatBroadcast(` has just been${random ? " randomly" : ""} triggered!`, `<b>${escapeHtml(e.name)}</b>`);
    let E: RoundEvent;
    // The frontier's events are somewhere in particular: the old station's, unless it is said otherwise
    const where: Stage | null = at ?? stage() ?? (isFrontier() ? frontierGame.station : null);
    try {
      E = onStage(where, () => new e.event());
      E.currentPlayers = onStage(where, () => getActivePlayerCount(true, true, true));
      E.control = { name: e.name, alertObservers: alert, refund: () => this.counts.set(e.id, Math.max(0, (this.counts.get(e.id) ?? 0) - 1)) };
      SSblackbox.recordFeedback(FeedbackType.Tally, "event_ran", 1, E.typePath());
      onStage(where, () => E.run());
    } catch (err) {
      console.warn(`event ${e.id} failed`, err);
      return;
    }
    // SSevents processes it from its next fire
    if (hold) await hold(E);
  }
}

export const SSevents = Master.add(new EventSubsystem());
// Every round starts with fresh controls, as the original's world reboot gives it
world.events.on("roundStart", () => {
  SSevents.counts.clear();
  SSevents.cantRun.clear();
  SSevents.triggering.clear();
  SSevents.wizardMode = false;
  SSevents.resetFrequency();
  SSevents.reschedule();
  eventWeightSets.clear();
});

/** A control's weight (E.weight): set this round, the typetree's, or the fallback for controls it gives none */
export function eventWeight(path: string): number {
  const set = eventWeightSets.get(path);
  if (set !== undefined) return set;
  const w = typeExists(path) ? resolvedVars(path).weight : undefined;
  return typeof w === "number" ? w : (EVENTS.find((e) => e.path === path)?.fallbackWeight ?? 0);
}
/** E.weight = weight */
export function setEventWeight(path: string, weight: number) {
  eventWeightSets.set(path, weight);
}
export const eventList = () => EVENTS.map((e) => ({ id: e.id, name: e.name }));
/** The events running right now */
export const eventsRunning = () => [...runningEvents];

registerUI("eventcontrol", (p, action, params) => {
  if (action !== "cancel" || !p.isAdmin()) return;
  const e = EVENTS.find((x) => x.id === String(params.id));
  if (!e) return;
  if (!SSevents.triggering.has(e.id)) {
    p.toChat("<span class='admin'>You are too late to cancel that event</span>", ChatType.Admin);
    return;
  }
  SSevents.triggering.delete(e.id);
  messageAdmins(`${p.userkey} cancelled event ${e.name}.`);
  SSblackbox.recordFeedback(FeedbackType.Tally, "event_admin_cancelled", 1, (resolvedVars(e.path).typepath as { $type?: string } | null)?.$type);
});

/** The forceevent Topic: the event run for an admin, then the admins told */
export async function adminForceEvent(p: Player, id: string): Promise<void> {
  if (!p.checkRights(R_FUN)) return;
  const E = EVENTS.find((x) => x.id === id);
  if (!E || !(await SSevents.forceEvent(p, id))) return;
  const who = keyName(p.mob ?? p.userkey);
  messageAdminsHtml(`${escapeHtml(who)} has triggered an event. (${escapeHtml(E.name)})`);
  log(LogCategory.Admin, `${who} has triggered an event. (${E.name})`);
}

/**
 * Trigger Event (forceEvent()): every event, the normal ones, then the wizard's, then the holidays'. A departure in
 * the layout only: each group has a heading, where the original's window runs them together with a blank line between
 */
function openForceEvent(p: Player) {
  const link = (E: EventControl) => `<a href='#' data-act='force' data-p='${escapeHtml(JSON.stringify({ event: E.id }))}'>${escapeHtml(E.name)}</a><BR>`;
  const groups = { station: "", wizard: "", holiday: "" };
  for (const E of EVENTS) {
    const v = typeExists(E.path) ? resolvedVars(E.path) : {};
    if (v.holidayID ?? E.holiday) groups.holiday += link(E);
    else if (v.wizardevent ?? E.wizard) groups.wizard += link(E);
    else groups.station += link(E);
  }
  const group = (heading: string, links: string) => (links ? `<h3>${heading}</h3>${links}` : "");
  const html = group("Station events", groups.station) + group("Wizard events", groups.wizard) + group("Holiday events", groups.holiday);
  p.openWindow({ id: "forceevent", kind: "browse", title: "Force Random Event", width: 300, height: 750, data: { html } });
}
registerUI("forceevent", (p, _action, params) => adminForceEvent(p, String(params.event)));
addVerb({ name: "forceEvent", label: "Trigger Event", category: "Fun", rights: R_FUN, run: (p) => openForceEvent(p) });

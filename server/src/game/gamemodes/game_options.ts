// The game mode settings from the original's config/game_options.txt (controllers/configuration/entries/game_options.dm).
//
// The file is read as the original wrote it: a bare KEY switches a flag on, KEY VALUE sets a number, and the
// keyed lists (PROBABILITY, CONTINUOUS, MIDROUND_ANTAG, MIN_POP, MAX_POP) take a mode's config tag before the value.
// A missing file leaves every option at the original's default.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../../config";
import { log, LogCategory } from "../../log";

const OPTIONS_FILE = path.join(ROOT, "server/data/original-config/game_options.txt");
const ANTAG_REP_FILE = path.join(ROOT, "server/data/original-config/antag_rep.txt");

/** The parts of game_options.txt that the game modes read */
export interface GameModeOptions {
  /** PROBABILITY: each mode's weight when secret picks one */
  probabilities: Map<string, number>;
  /** CONTINUOUS: modes that carry on after their antagonists are dead */
  continuous: Set<string>;
  /** MIDROUND_ANTAG: continuous modes that make new antagonists when theirs die */
  midroundAntag: Set<string>;
  /** MIN_POP / MAX_POP: the population a mode needs, and the most it allows (-1 for no limit) */
  minPop: Map<string, number>;
  maxPop: Map<string, number>;
  traitorScalingCoeff: number;
  brotherScalingCoeff: number;
  changelingScalingCoeff: number;
  securityScalingCoeff: number;
  traitorObjectivesAmount: number;
  brotherObjectivesAmount: number;
  protectRolesFromAntagonist: boolean;
  protectAssistantFromAntagonist: boolean;
  allowLatejoinAntagonists: boolean;
  /** NO_INTERCEPT_REPORT: Central Command doesn't send its status summary */
  noInterceptReport: boolean;
  /** MIDROUND_ANTAG_TIME_CHECK, in minutes */
  midroundAntagTimeCheck: number;
  /** MIDROUND_ANTAG_LIFE_CHECK: the share of the crew that must be alive for midround antagonists */
  midroundAntagLifeCheck: number;
  useAntagRep: boolean;
  /** NO_SUMMON_GUNS / NO_SUMMON_MAGIC: the wizard events never summon guns or magic */
  noSummonGuns: boolean;
  noSummonMagic: boolean;
  antagRepMaximum: number;
  defaultAntagTickets: number;
  maxTicketsPerRoll: number;
  /** REPEATED_MODE_ADJUST: percent off a mode's weight for each of the last three rounds it was played */
  repeatedModeAdjust: number[];
  /** ANTAG_REP (antag_rep.txt): job title, lowercased, to the reputation a round in it banks */
  antagRep: Map<string, number>;
  /** SHOW_GAME_TYPE_ODDS: list each mode's odds in the secret announcement */
  showGameTypeOdds: boolean;
  /** OOC_DURING_ROUND: OOC stays on while the round is played */
  oocDuringRound: boolean;
  /** EMOJIS: :name: in OOC, admin chat and deadchat becomes the emoji */
  emojis: boolean;
  /** DAMAGE_MULTIPLIER: scales healing over time, such as a cloning pod's */
  damageMultiplier: number;
  /** RUN_DELAY and WALK_DELAY: every mob's movement delay before its own modifiers, in milliseconds (the file has
   *  the original's deciseconds) */
  runDelay: number;
  walkDelay: number;
  /** MULTIPLICATIVE_MOVESPEED: a type (with its subtypes) to the milliseconds added to its movement delay; later entries win */
  multiplicativeMovespeed: [string, number][];
  /** REVIVAL_CLONING: cloning consoles can bring back the dead, not only grow empty bodies */
  revivalCloning: boolean;
  /** MONKEYCAP: the most monkeys monkey cubes may have out at once */
  monkeycap: number;
  /** STARLIGHT: space next to anything else lights it */
  starlight: boolean;
  /** ALLOW_AI_MULTICAM: the AI's multicamera mode */
  allowAiMulticam: boolean;
  /** NO_SUMMON_EVENTS: the wizard's spellbook doesn't offer Summon Events */
  noSummonEvents: boolean;
  /** EVENTS_MIN_TIME_MUL / EVENTS_MIN_PLAYERS_MUL: scale how long into the round, and how many players, events wait for */
  eventsMinTimeMul: number;
  eventsMinPlayersMul: number;
  /** RANDOMIZE_SHIFT_TIME / SHIFT_TIME_REALTIME: the hour the shift starts at, noon otherwise */
  randomizeShiftTime: boolean;
  shiftTimeRealtime: boolean;
  /** REOPEN_ROUNDSTART_SUICIDE_ROLES: the jobs of those who kill themselves as the round begins open again, after a
   *  delay in seconds, command's as well or not, with a report listing them or not */
  reopenRoundstartSuicideRoles: boolean;
  reopenRoundstartSuicideRolesCommandPositions: boolean;
  reopenRoundstartSuicideRolesDelay: number;
  reopenRoundstartSuicideRolesCommandReport: boolean;
}

function defaults(): GameModeOptions {
  return {
    probabilities: new Map(),
    continuous: new Set(),
    midroundAntag: new Set(),
    minPop: new Map(),
    maxPop: new Map(),
    traitorScalingCoeff: 6,
    brotherScalingCoeff: 6,
    changelingScalingCoeff: 6,
    securityScalingCoeff: 8,
    traitorObjectivesAmount: 2,
    brotherObjectivesAmount: 2,
    protectRolesFromAntagonist: false,
    protectAssistantFromAntagonist: false,
    allowLatejoinAntagonists: false,
    noInterceptReport: false,
    noSummonGuns: false,
    noSummonMagic: false,
    midroundAntagTimeCheck: 60,
    midroundAntagLifeCheck: 0.7,
    useAntagRep: false,
    antagRepMaximum: 200,
    defaultAntagTickets: 100,
    maxTicketsPerRoll: 100,
    antagRep: new Map(),
    repeatedModeAdjust: [],
    showGameTypeOdds: false,
    oocDuringRound: false,
    emojis: false,
    damageMultiplier: 1,
    runDelay: 0,
    walkDelay: 0,
    multiplicativeMovespeed: [],
    revivalCloning: false,
    monkeycap: 64,
    starlight: false,
    allowAiMulticam: false,
    noSummonEvents: false,
    eventsMinTimeMul: 1,
    eventsMinPlayersMul: 1,
    randomizeShiftTime: false,
    shiftTimeRealtime: false,
    reopenRoundstartSuicideRoles: false,
    reopenRoundstartSuicideRolesCommandPositions: false,
    // 4 minutes if the delay isn't defined
    reopenRoundstartSuicideRolesDelay: 240,
    reopenRoundstartSuicideRolesCommandReport: false,
  };
}

/** Parses the text of a game_options.txt */
/** game_options.txt is the original's, its times in deciseconds; the port keeps milliseconds */
const DS_TO_MS = 100;
const DECISECOND_KEYS = new Set(["RUN_DELAY", "WALK_DELAY"]);

export function parseGameOptions(text: string): GameModeOptions {
  const options = defaults();
  const numbers: Partial<Record<string, keyof GameModeOptions>> = {
    TRAITOR_SCALING_COEFF: "traitorScalingCoeff",
    BROTHER_SCALING_COEFF: "brotherScalingCoeff",
    CHANGELING_SCALING_COEFF: "changelingScalingCoeff",
    SECURITY_SCALING_COEFF: "securityScalingCoeff",
    TRAITOR_OBJECTIVES_AMOUNT: "traitorObjectivesAmount",
    BROTHER_OBJECTIVES_AMOUNT: "brotherObjectivesAmount",
    MIDROUND_ANTAG_TIME_CHECK: "midroundAntagTimeCheck",
    MIDROUND_ANTAG_LIFE_CHECK: "midroundAntagLifeCheck",
    ANTAG_REP_MAXIMUM: "antagRepMaximum",
    DEFAULT_ANTAG_TICKETS: "defaultAntagTickets",
    MAX_TICKETS_PER_ROLL: "maxTicketsPerRoll",
    DAMAGE_MULTIPLIER: "damageMultiplier",
    RUN_DELAY: "runDelay",
    WALK_DELAY: "walkDelay",
    MONKEYCAP: "monkeycap",
    EVENTS_MIN_TIME_MUL: "eventsMinTimeMul",
    EVENTS_MIN_PLAYERS_MUL: "eventsMinPlayersMul",
    REOPEN_ROUNDSTART_SUICIDE_ROLES_DELAY: "reopenRoundstartSuicideRolesDelay",
  };
  const flags: Partial<Record<string, keyof GameModeOptions>> = {
    PROTECT_ROLES_FROM_ANTAGONIST: "protectRolesFromAntagonist",
    PROTECT_ASSISTANT_FROM_ANTAGONIST: "protectAssistantFromAntagonist",
    ALLOW_LATEJOIN_ANTAGONISTS: "allowLatejoinAntagonists",
    NO_INTERCEPT_REPORT: "noInterceptReport",
    NO_SUMMON_GUNS: "noSummonGuns",
    NO_SUMMON_MAGIC: "noSummonMagic",
    USE_ANTAG_REP: "useAntagRep",
    SHOW_GAME_TYPE_ODDS: "showGameTypeOdds",
    OOC_DURING_ROUND: "oocDuringRound",
    EMOJIS: "emojis",
    REVIVAL_CLONING: "revivalCloning",
    STARLIGHT: "starlight",
    ALLOW_AI_MULTICAM: "allowAiMulticam",
    NO_SUMMON_EVENTS: "noSummonEvents",
    RANDOMIZE_SHIFT_TIME: "randomizeShiftTime",
    SHIFT_TIME_REALTIME: "shiftTimeRealtime",
    REOPEN_ROUNDSTART_SUICIDE_ROLES: "reopenRoundstartSuicideRoles",
    REOPEN_ROUNDSTART_SUICIDE_ROLES_COMMAND_POSITIONS: "reopenRoundstartSuicideRolesCommandPositions",
    REOPEN_ROUNDSTART_SUICIDE_ROLES_COMMAND_REPORT: "reopenRoundstartSuicideRolesCommandReport",
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const [key, ...rest] = line.split(/\s+/);
    const upper = key.toUpperCase();
    const tag = rest[0]?.toLowerCase();
    switch (upper) {
      case "PROBABILITY":
        if (tag) options.probabilities.set(tag, Number(rest[1]) || 0);
        continue;
      case "CONTINUOUS":
        if (tag) options.continuous.add(tag);
        continue;
      case "MIDROUND_ANTAG":
        if (tag) options.midroundAntag.add(tag);
        continue;
      case "MULTIPLICATIVE_MOVESPEED":
        if (tag) options.multiplicativeMovespeed.push([tag, (Number(rest[1]) || 0) * DS_TO_MS]);
        continue;
      case "MIN_POP":
        if (tag) options.minPop.set(tag, Number(rest[1]) || 0);
        continue;
      case "MAX_POP":
        if (tag) options.maxPop.set(tag, Number(rest[1]) || -1);
        continue;
      case "REPEATED_MODE_ADJUST":
        options.repeatedModeAdjust = rest.map(Number).filter((n) => Number.isFinite(n));
        continue;
      case "ANTAG_REP": {
        // A keyed list split at the first space, so a title with spaces in it never reads as a number
        const value = Number(rest.slice(1).join(" "));
        if (tag && rest.length === 2 && Number.isFinite(value)) options.antagRep.set(tag, value);
        continue;
      }
    }
    const numberKey = numbers[upper];
    if (numberKey && rest.length) {
      const value = Number(rest[0]);
      if (Number.isFinite(value)) (options[numberKey] as number) = DECISECOND_KEYS.has(upper) ? value * DS_TO_MS : value;
      continue;
    }
    const flagKey = flags[upper];
    if (flagKey) (options[flagKey] as boolean) = true;
  }
  return options;
}

function load(): GameModeOptions {
  try {
    // config.txt includes antag_rep.txt, whose ANTAG_REP entries are read along with the game options
    let antagRep = "";
    try {
      antagRep = fs.readFileSync(ANTAG_REP_FILE, "utf8");
    } catch {
      antagRep = "";
    }
    return parseGameOptions(`${fs.readFileSync(OPTIONS_FILE, "utf8")}\n${antagRep}`);
  } catch (err) {
    log(LogCategory.Game, `game_options.txt could not be read (${(err as Error).message}); using the defaults`);
    return defaults();
  }
}

/** The loaded options. Admins can change the keyed lists during a round (continuous, midround antagonists) */
export const gameOptions: GameModeOptions = load();

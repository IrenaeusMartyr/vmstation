// communications.dm, __DEFINES/radio.dm, __HELPERS/radio.dm and the radio half of say.dm: the frequencies, the named
// channels, the registry of radios tuned to each frequency, and how a frequency is named and coloured
import type { Atom } from "../engine/atom";

export const RADIO_CHANNEL_COMMON = "Common";
export const RADIO_CHANNEL_SECURITY = "Security";
export const RADIO_CHANNEL_ENGINEERING = "Engineering";
export const RADIO_CHANNEL_COMMAND = "Command";
export const RADIO_CHANNEL_SCIENCE = "Science";
export const RADIO_CHANNEL_MEDICAL = "Medical";
export const RADIO_CHANNEL_SUPPLY = "Supply";
export const RADIO_CHANNEL_SERVICE = "Service";
export const RADIO_CHANNEL_AI_PRIVATE = "AI Private";
export const RADIO_CHANNEL_SYNDICATE = "Syndicate";
export const RADIO_CHANNEL_CENTCOM = "CentCom";
export const RADIO_CHANNEL_CTF_RED = "Red Team";
export const RADIO_CHANNEL_CTF_BLUE = "Blue Team";

/** Not in the original: the frontier's crews, a channel to a faction (game/frontier/factions.ts) */
export const RADIO_CHANNEL_SURVEY = "Survey";
export const RADIO_CHANNEL_EMPIRE = "Empire";
export const RADIO_CHANNEL_LEDGER = "Ledger";
export const RADIO_CHANNEL_COLONIES = "Colonies";
/** And three more to each: its officers, whoever is ashore, and whoever keeps the engines. In that order */
export const CREW_CHANNELS = {
  [RADIO_CHANNEL_SURVEY]: ["Survey Board", "Survey Field", "Survey Plant"],
  [RADIO_CHANNEL_EMPIRE]: ["Empire Court", "Empire Hunt", "Empire Forge"],
  [RADIO_CHANNEL_LEDGER]: ["Ledger Partners", "Ledger Errands", "Ledger Boilers"],
  [RADIO_CHANNEL_COLONIES]: ["Colonies Council", "Colonies Ground", "Colonies Root"],
} as const;
const CREW_TOKENS = [":c", ":s", ":e"];
/** Each with its frequency, from 1231 up in twos */
const CREW_FREQS: [name: string, freq: number, token: string, span: string][] = Object.entries(CREW_CHANNELS).flatMap(([crew, names], i) => names.map((n, j): [string, number, string, string] => [n, 1231 + (i * 3 + j) * 2, CREW_TOKENS[j], `${crew.toLowerCase()}radio fr-ch${j}`]));

export const RADIO_KEY_COMMON = ";";
export const MODE_TOKEN_BINARY = ":b";
export const MODE_TOKEN_DEPARTMENT = ":h";

/** The ends of the full spectrum (freerange radios) */
export const MIN_FREE_FREQ = 1201;
export const MAX_FREE_FREQ = 1599;
/** The ends of the band ordinary radios can tune */
export const MIN_FREQ = 1441;
export const MAX_FREQ = 1489;

export const FREQ_SYNDICATE = 1213;
export const FREQ_CTF_RED = 1215;
export const FREQ_CTF_BLUE = 1217;
export const FREQ_SURVEY = 1221;
export const FREQ_EMPIRE = 1223;
export const FREQ_LEDGER = 1225;
export const FREQ_COLONIES = 1227;
export const FREQ_CENTCOM = 1337;
export const FREQ_SUPPLY = 1347;
export const FREQ_SERVICE = 1349;
export const FREQ_SCIENCE = 1351;
export const FREQ_COMMAND = 1353;
export const FREQ_MEDICAL = 1355;
export const FREQ_ENGINEERING = 1357;
export const FREQ_SECURITY = 1359;
export const FREQ_STATUS_DISPLAYS = 1435;
export const FREQ_ATMOS_ALARMS = 1437;
export const FREQ_ATMOS_CONTROL = 1439;
export const FREQ_ATMOS_STORAGE = 1441;
export const FREQ_NAV_BEACON = 1445;
export const FREQ_AI_PRIVATE = 1447;
export const FREQ_PRESSURE_PLATE = 1447;
export const FREQ_AIRLOCK_CONTROL = 1449;
export const FREQ_ELECTROPACK = 1449;
export const FREQ_MAGNETS = 1449;
export const FREQ_LOCATOR_IMPLANT = 1451;
export const FREQ_SIGNALER = 1457;
export const FREQ_COMMON = 1459;

/** TRANSMISSION_*: how a signal travels */
export enum Transmission {
  /** some sort of wired connection, not used */
  Wire = 0,
  /** electromagnetic radiation (the default) */
  Radio = 1,
  /** subspace transmission (headsets only) */
  Subspace = 2,
  /** reaches independent (CentCom) radios only */
  Superspace = 3,
}

/** GLOB.radiochannels: channel name to frequency, in the original's order */
export const RADIO_CHANNELS: Readonly<Record<string, number>> = {
  [RADIO_CHANNEL_COMMON]: FREQ_COMMON,
  [RADIO_CHANNEL_SCIENCE]: FREQ_SCIENCE,
  [RADIO_CHANNEL_COMMAND]: FREQ_COMMAND,
  [RADIO_CHANNEL_MEDICAL]: FREQ_MEDICAL,
  [RADIO_CHANNEL_ENGINEERING]: FREQ_ENGINEERING,
  [RADIO_CHANNEL_SECURITY]: FREQ_SECURITY,
  [RADIO_CHANNEL_CENTCOM]: FREQ_CENTCOM,
  [RADIO_CHANNEL_SYNDICATE]: FREQ_SYNDICATE,
  [RADIO_CHANNEL_SUPPLY]: FREQ_SUPPLY,
  [RADIO_CHANNEL_SERVICE]: FREQ_SERVICE,
  [RADIO_CHANNEL_AI_PRIVATE]: FREQ_AI_PRIVATE,
  [RADIO_CHANNEL_CTF_RED]: FREQ_CTF_RED,
  [RADIO_CHANNEL_CTF_BLUE]: FREQ_CTF_BLUE,
  [RADIO_CHANNEL_SURVEY]: FREQ_SURVEY,
  [RADIO_CHANNEL_EMPIRE]: FREQ_EMPIRE,
  [RADIO_CHANNEL_LEDGER]: FREQ_LEDGER,
  [RADIO_CHANNEL_COLONIES]: FREQ_COLONIES,
  ...Object.fromEntries(CREW_FREQS.map(([n, f]) => [n, f])),
};

/** GLOB.reverseradiochannels: frequency to channel name */
export const REVERSE_RADIO_CHANNELS: ReadonlyMap<number, string> = new Map(Object.entries(RADIO_CHANNELS).map(([name, freq]) => [freq, name]));

/** GLOB.channel_tokens: what a headset or key shows for each channel on examine */
export const CHANNEL_TOKENS: Readonly<Record<string, string>> = {
  [RADIO_CHANNEL_COMMON]: RADIO_KEY_COMMON,
  [RADIO_CHANNEL_SCIENCE]: ":n",
  [RADIO_CHANNEL_COMMAND]: ":c",
  [RADIO_CHANNEL_MEDICAL]: ":m",
  [RADIO_CHANNEL_ENGINEERING]: ":e",
  [RADIO_CHANNEL_SECURITY]: ":s",
  [RADIO_CHANNEL_CENTCOM]: ":y",
  [RADIO_CHANNEL_SYNDICATE]: ":t",
  [RADIO_CHANNEL_SUPPLY]: ":u",
  [RADIO_CHANNEL_SERVICE]: ":v",
  binary: MODE_TOKEN_BINARY,
  [RADIO_CHANNEL_AI_PRIVATE]: ":o",
  // The frontier's crews: their own ship's answers to :h
  [RADIO_CHANNEL_SURVEY]: MODE_TOKEN_DEPARTMENT,
  [RADIO_CHANNEL_EMPIRE]: MODE_TOKEN_DEPARTMENT,
  [RADIO_CHANNEL_LEDGER]: MODE_TOKEN_DEPARTMENT,
  [RADIO_CHANNEL_COLONIES]: MODE_TOKEN_DEPARTMENT,
  ...Object.fromEntries(CREW_FREQS.map(([n, , t]) => [n, t])),
};

/** GLOB.freqtospan: the chat colour of each department frequency */
const FREQ_TO_SPAN: ReadonlyMap<number, string> = new Map([
  [FREQ_SCIENCE, "sciradio"],
  [FREQ_MEDICAL, "medradio"],
  [FREQ_ENGINEERING, "engradio"],
  [FREQ_SUPPLY, "suppradio"],
  [FREQ_SERVICE, "servradio"],
  [FREQ_SECURITY, "secradio"],
  [FREQ_COMMAND, "comradio"],
  [FREQ_AI_PRIVATE, "aiprivradio"],
  [FREQ_SYNDICATE, "syndradio"],
  [FREQ_CENTCOM, "centcomradio"],
  [FREQ_CTF_RED, "redteamradio"],
  [FREQ_CTF_BLUE, "blueteamradio"],
  [FREQ_SURVEY, "surveyradio"],
  [FREQ_EMPIRE, "empireradio"],
  [FREQ_LEDGER, "ledgerradio"],
  [FREQ_COLONIES, "coloniesradio"],
  ...CREW_FREQS.map(([, f, , span]): [number, string] => [f, span]),
]);

/** get_radio_span() */
export function getRadioSpan(freq: number): string {
  return FREQ_TO_SPAN.get(freq) ?? "radio";
}

/** get_radio_name(): the channel's name, or the frequency with its decimal point */
export function getRadioName(freq: number): string {
  const name = REVERSE_RADIO_CHANNELS.get(freq);
  if (name) return name;
  const s = String(freq);
  return `${s.slice(0, 3)}.${s.slice(3, 4)}`;
}

/** sanitize_frequency(): within the band (or the full spectrum), always odd. The rounding is lost to the clamp */
export function sanitizeFrequency(frequency: number, free = false): number {
  let f = free ? Math.min(Math.max(frequency, MIN_FREE_FREQ), MAX_FREE_FREQ) : Math.min(Math.max(frequency, MIN_FREQ), MAX_FREQ);
  if (!(f % 2)) f += 1;
  return f;
}

/** format_frequency(): 1459 is "145.9" */
export function formatFrequency(frequency: number): string {
  return `${Math.floor(frequency / 10)}.${frequency % 10}`;
}

/** GLOB.all_radios: the radios tuned to each frequency, with their channels' frequencies */
const allRadios = new Map<number, Set<Atom>>();

/** add_radio() */
export function addRadio(radio: Atom, freq: number | null | undefined): number | undefined {
  if (!freq || !radio) return undefined;
  let set = allRadios.get(freq);
  if (!set) allRadios.set(freq, (set = new Set()));
  set.add(radio);
  return freq;
}

/** remove_radio() */
export function removeRadio(radio: Atom, freq: number | null | undefined): void {
  if (!freq || !radio) return;
  allRadios.get(freq)?.delete(radio);
}

/** remove_radio_all() */
export function removeRadioAll(radio: Atom): void {
  for (const set of allRadios.values()) set.delete(radio);
}

/** GLOB.all_radios["[freq]"] */
export function radiosOn<T extends Atom>(freq: number): T[] {
  return [...(allRadios.get(freq) ?? [])] as T[];
}

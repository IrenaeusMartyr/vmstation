// The syndicate code phrase and response, ported from generate_code_phrase() (__HELPERS/names.dm) and the ticker's
// Initialize(). Traitors are told both and hear them highlighted in conversation.
import { escapeHtml } from "../../engine/atom";
import { datacore } from "../machinery/consoles";
import { teleportLocs } from "../../engine/area";
import { jsonStrings, namesFile } from "../strings";
import { pick, pickWeight, prob, rand } from "../util";

/** ION_FILE's lists the phrases draw on */
function ionList(key: string): string[] {
  return jsonStrings<Record<string, string[]>>("ion_laws.json")[key] ?? [];
}

/** lizard_name() */
function lizardName(male: boolean): string {
  const names = namesFile(male ? "lizard_male" : "lizard_female");
  return `${pick(names)}-${pick(names)}`;
}

/** get_all_jobs() */
const ALL_JOBS = [
  "Assistant", "Captain", "Head of Personnel", "Bartender", "Cook", "Botanist", "Quartermaster", "Cargo Technician", "Shaft Miner", "Clown", "Mime",
  "Janitor", "Curator", "Lawyer", "Chaplain", "Chief Engineer", "Station Engineer", "Atmospheric Technician", "Chief Medical Officer", "Medical Doctor",
  "Chemist", "Geneticist", "Virologist", "Research Director", "Scientist", "Roboticist", "Head of Security", "Warden", "Detective", "Security Officer",
];

/** Which kind of word comes next: a name or job, a food, drink or place, or an abstract word */
enum WordKind {
  NameOrJob = 1,
  Consumable = 2,
  Abstract = 3,
}

/** generate_code_phrase(return_list = TRUE) */
export function generateCodePhrase(): string[] {
  // Three words is the most likely
  let words = Number(pickWeight({ "2": 50, "3": 200, "4": 50, "5": 25 }));
  // Names and consumables can each only be picked once
  let safety = [WordKind.NameOrJob, WordKind.Consumable, WordKind.Abstract];
  const nouns = ionList("ionabstract");
  const objects = ionList("ionobjects");
  const adjectives = ionList("ionadjectives");
  const threats = ionList("ionthreats");
  const foods = ionList("ionfood");
  const drinks = ionList("iondrinks");
  const areas = [...teleportLocs().keys()];
  const locations = areas.length ? areas : drinks;
  const names = datacore.map((record) => record.name);
  const maxWords = words;
  const out: string[] = [];
  for (; words > 0; words--) {
    if (words === 1 && safety.includes(WordKind.NameOrJob) && safety.includes(WordKind.Consumable)) safety = [pick([WordKind.NameOrJob, WordKind.Consumable])];
    else if (words === 1 && maxWords === 2) safety = [WordKind.Abstract];
    switch (pick(safety)) {
      case WordKind.NameOrJob:
        if (rand(1, 2) === 1) {
          if (names.length && prob(70)) out.push(pick(names));
          else if (prob(10)) out.push(lizardName(prob(50)));
          else out.push(`${pick(namesFile(pick(["first_male", "first_female"])))} ${pick(namesFile("last"))}`);
        } else out.push(pick(ALL_JOBS));
        safety = safety.filter((kind) => kind !== WordKind.NameOrJob);
        break;
      case WordKind.Consumable:
        switch (rand(1, 3)) {
          case 1:
            out.push(pick(drinks).toLowerCase());
            break;
          case 2:
            out.push(pick(foods).toLowerCase());
            break;
          default:
            out.push(pick(locations).toLowerCase());
        }
        safety = safety.filter((kind) => kind !== WordKind.Consumable);
        break;
      case WordKind.Abstract:
        out.push(pick(pick([nouns, objects, adjectives, threats])).toLowerCase());
        break;
    }
  }
  return out;
}

/** GLOB.syndicate_code_phrase and GLOB.syndicate_code_response, with the regexes that find them */
interface Codewords {
  phrase: string[];
  response: string[];
  phraseRegex: RegExp | null;
  responseRegex: RegExp | null;
}
const codewords: Codewords = { phrase: [], response: [], phraseRegex: null, responseRegex: null };

/** A case-insensitive match of any of the words, in the already escaped text it will run on */
function codewordRegex(words: string[]): RegExp | null {
  const alternatives = words.map((word) => escapeHtml(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
  return alternatives.length ? new RegExp(`(${alternatives.join("|")})`, "gi") : null;
}

/** The ticker's Initialize(): the phrase and response for the round, made once */
export function rollSyndicateCodewords(): void {
  if (!codewords.phrase.length) {
    codewords.phrase = generateCodePhrase();
    codewords.phraseRegex = codewordRegex(codewords.phrase);
  }
  if (!codewords.response.length) {
    codewords.response = generateCodePhrase();
    codewords.responseRegex = codewordRegex(codewords.response);
  }
}

/** The code phrase, joined the way traitors are told it */
export function syndicateCodePhrase(): string {
  return codewords.phrase.join(", ");
}

/** The code response, joined the way traitors are told it */
export function syndicateCodeResponse(): string {
  return codewords.response.join(", ");
}

/** handle_hearing(): the phrase in blue and the response in red */
export function highlightCodewords(escapedMessage: string): string {
  let message = escapedMessage;
  if (codewords.phraseRegex) message = message.replace(codewords.phraseRegex, "<span class='blue'>$1</span>");
  if (codewords.responseRegex) message = message.replace(codewords.responseRegex, "<span class='red'>$1</span>");
  return message;
}

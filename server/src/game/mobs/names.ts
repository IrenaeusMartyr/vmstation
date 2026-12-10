// The species' name generators: __HELPERS/names.dm, the random_*() procs of __HELPERS/mobs.dm and findname()
import { world } from "../../engine/world";
import { namesFile } from "../strings";
import { spriteAccessoryLists } from "./appearance_data";
import { ETHEREAL_COLOR_LIST } from "./ethereal_charge";
import { capitalize, pick, pickWeight, prob, rand } from "../util";

/** The attempts random_unique_*_name() make at a name nobody has */
const ATTEMPTS_TO_FIND_UNIQUE_NAME = 10;

/** \Roman[n] */
export function roman(n: number): string {
  const map: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of map) {
    while (n >= v) {
      out += s;
      n -= v;
    }
  }
  return out;
}

/** random_capital_letter() */
function randomCapitalLetter(): string {
  return String.fromCharCode(65 + rand(0, 25));
}

/** findname(): a mob with that real name */
export function findname(msg: string) {
  for (const M of world.mobs) if (M.realName === msg) return M;
  return null;
}

/** Up to ten tries for a name no mob has, the last try kept regardless */
function unique(make: () => string): string {
  let name = "";
  for (let i = 0; i < ATTEMPTS_TO_FIND_UNIQUE_NAME; i++) {
    name = make();
    if (!findname(name)) break;
  }
  return name;
}

/** random_unique_name() */
export function randomUniqueName(gender: string): string {
  return unique(() => `${capitalize(pick(namesFile(gender === "female" ? "first_female" : "first_male")))} ${capitalize(pick(namesFile("last")))}`);
}

/** lizard_name() */
export function lizardName(gender: string): string {
  const names = namesFile(gender === "male" ? "lizard_male" : "lizard_female");
  return `${pick(names)}-${pick(names)}`;
}
/** random_unique_lizard_name() */
export function randomUniqueLizardName(gender: string): string {
  return unique(() => capitalize(lizardName(gender)));
}

/** ethereal_name() */
export function etherealName(): string {
  let tempname = `${pick(namesFile("ethereal"))} ${randomCapitalLetter()}`;
  if (prob(65)) tempname += randomCapitalLetter();
  return tempname;
}
/** random_unique_ethereal_name() */
export function randomUniqueEtherealName(): string {
  return unique(() => capitalize(etherealName()));
}

/** plasmaman_name() */
export function plasmamanName(): string {
  return `${pick(namesFile("plasmaman"))} ${roman(rand(1, 99))}`;
}
/** random_unique_plasmaman_name() */
export function randomUniquePlasmamanName(): string {
  return unique(() => capitalize(plasmamanName()));
}

/** moth_name() */
export function mothName(): string {
  return `${pick(namesFile("moth_first"))} ${pick(namesFile("moth_last"))}`;
}
/** random_unique_moth_name() */
export function randomUniqueMothName(): string {
  return unique(() => `${capitalize(pick(namesFile("moth_first")))} ${capitalize(pick(namesFile("moth_last")))}`);
}

/** squid_name() */
export function squidName(gender: string): string {
  const names = namesFile(gender === "male" ? "squid_male" : "squid_female");
  return `${pick(names)}-${pick(names)}`;
}
/** random_unique_squid_name() */
export function randomUniqueSquidName(gender: string): string {
  return unique(() => capitalize(squidName(gender)));
}

/** random_blood_type() */
export function randomBloodType(): string {
  return pickWeight({ "O-": 4, "O+": 36, "A-": 3, "A+": 28, "B-": 1, "B+": 20, "AB-": 1, "AB+": 5 })!;
}

/** random_features(): the mutant colour and every mutant part, picked at random; tail_human, wings and ears are always none */
export function randomFeatures(): Record<string, string> {
  const any = (kind: string) => pick(spriteAccessoryLists(kind).all as string[]);
  return {
    mcolor: pick(["FFFFFF", "7F7F7F", "7FFF7F", "7F7FFF", "FF7F7F", "7FFFFF", "FF7FFF", "FFFF7F"]),
    ethcolor: ETHEREAL_COLOR_LIST[pick(Object.keys(ETHEREAL_COLOR_LIST))],
    tail_lizard: any("tails/lizard"), tail_human: "None", wings: "None", snout: any("snouts"), horns: any("horns"), ears: "None",
    frills: any("frills"), spines: any("spines"), body_markings: any("body_markings"), legs: "Normal Legs", caps: any("caps"),
    moth_wings: any("moth_wings"), moth_markings: any("moth_markings"),
  };
}

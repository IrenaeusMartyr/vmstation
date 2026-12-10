// Guardian names and looks (guardian/guardiannaming.dm). The themes' colours and icons are the typetree's
// /datum/guardianname subtypes; each New() picks the prefix.
import { resolvedVars, subtypesOf } from "../../../engine/typetree";
import { namesFile } from "../../strings";
import { pick } from "../../util";

export enum GuardianTheme {
  Magic = "magic",
  Tech = "tech",
  Carp = "carp",
}

const MAGIC_PREFIXES = ["Aries", "Leo", "Sagittarius", "Taurus", "Virgo", "Capricorn", "Gemini", "Libra", "Aquarius", "Cancer", "Scorpio", "Pisces", "Ophiuchus"];
const TECH_PREFIXES = ["Gallium", "Indium", "Thallium", "Bismuth", "Aluminium", "Mercury", "Iron", "Silver", "Zinc", "Titanium", "Chromium", "Nickel", "Platinum", "Tellurium", "Palladium", "Rhodium", "Cobalt", "Osmium", "Tungsten", "Iridium"];

/** /datum/guardianname */
export class GuardianName {
  /** the prefix the guardian uses for its name */
  prefixname = "Default";
  /** the suffix the guardian uses for its name */
  suffixcolour = "Name";
  /** the icon of the guardian */
  parasiteicon = "techbase";
  /** the speechbubble icon of the guardian */
  bubbleicon = "holo";
  /** what the actual theme of the guardian is */
  theme = "tech";
  /** what color the guardian's name is in chat and what color is used for effects from the guardian */
  colour = "#C3C3C3";
  /** whether to use the color var to literally dye ourself our chosen colour, for lazy spriting */
  stainself = false;

  constructor(readonly type = "/datum/guardianname") {
    const v = resolvedVars(type);
    for (const k of ["prefixname", "suffixcolour", "parasiteicon", "bubbleicon", "theme", "colour"] as const) if (typeof v[k] === "string") this[k] = v[k] as string;
    this.stainself = !!v.stainself;
    // New()
    if (type.startsWith("/datum/guardianname/carp")) this.prefixname = pick(namesFile("carp"));
    else if (type.startsWith("/datum/guardianname/magic")) this.prefixname = pick(MAGIC_PREFIXES);
    else if (type.startsWith("/datum/guardianname/tech")) this.prefixname = pick(TECH_PREFIXES);
  }
}

/** setthemename()'s list: a new datum of every name of the theme but the one it has */
export function possibleNames(theme: string, current: GuardianName): GuardianName[] {
  return subtypesOf(`/datum/guardianname/${theme}`)
    .filter((t) => t !== current.type)
    .map((t) => new GuardianName(t));
}

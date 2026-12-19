// Access numbers and modules/jobs/access.dm's tables. Same numbers as the original (ACCESS_SECURITY = 1 etc) so map
// req_access_txt still works
import { define } from "../engine/typetree";

/** ACCESS.security, ACCESS.brig ... built from the original #defines */
export const ACCESS: Record<string, number> = new Proxy({} as Record<string, number>, {
  get(_t, name: string) {
    return define<number>(`ACCESS_${name.toUpperCase()}`);
  },
});

/** get_all_accesses() */
const ALL_ACCESSES: readonly number[] = [1, 63, 2, 3, 4, 42, 5, 9, 6, 30, 7, 8, 33, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 23, 22, 24, 28, 25, 26, 27, 29, 31, 32, 35, 37, 38, 39, 40, 41, 45, 46, 47, 48, 50, 66, 300, 304, 303, 302, 301, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 64, 65, 67, 68];

/** get_all_accesses(): every station access */
export function allStationAccess(): number[] {
  return [...ALL_ACCESSES];
}

/** get_all_centcom_access() */
const ALL_CENTCOM_ACCESS: readonly number[] = [101, 102, 103, 104, 105, 106, 107, 109];

/** get_all_centcom_access() */
export function allCentcomAccess(): number[] {
  return [...ALL_CENTCOM_ACCESS];
}

/** get_ert_access() */
const ERT_ACCESS = {
  commander: ALL_CENTCOM_ACCESS,
  sec: [101, 103, 105],
  eng: [101, 103, 105, 106],
  med: [101, 103, 104, 105],
} as const;

/** get_centcom_access(): what a CentCom job's card opens */
const CENTCOM_JOB_ACCESS: Record<string, readonly number[]> = {
  "VIP Guest": [101],
  "Custodian": [101, 105, 106],
  "Thunderdome Overseer": [101, 102],
  "CentCom Official": [101, 105],
  "Medical Officer": [101, 105, 104],
  "Death Commando": [101, 103, 105, 106],
  "Research Officer": [101, 103, 104, 107, 106],
  "Special Ops Officer": [101, 102, 103, 105, 106],
  "Admiral": ALL_CENTCOM_ACCESS,
  "CentCom Commander": ALL_CENTCOM_ACCESS,
  "Emergency Response Team Commander": ERT_ACCESS.commander,
  "Security Response Officer": ERT_ACCESS.sec,
  "Engineer Response Officer": ERT_ACCESS.eng,
  "Medical Response Officer": ERT_ACCESS.med,
  "CentCom Bartender": [101, 105, 110],
  // vmstation: the newer /tg/station's interns (id_trim/centcom.dm), who also carry ACCESS_WEAPONS
  "CentCom Intern": [101, 105],
  "CentCom Head Intern": [101, 105],
};

/** get_centcom_access() */
export function centcomAccess(job: string): number[] | null {
  const access = CENTCOM_JOB_ACCESS[job];
  return access ? [...access] : null;
}

/** get_access_desc(): the name the ID console gives an access */
export const ACCESS_NAMES: Readonly<Record<number, string>> = {
  31: "Cargo Bay",
  1: "Security",
  2: "Holding Cells",
  42: "Courtroom",
  4: "Forensics",
  5: "Medical",
  9: "Genetics Lab",
  6: "Morgue",
  7: "R&D Lab",
  8: "Toxins Lab",
  33: "Chemistry Lab",
  30: "RD Office",
  25: "Bar",
  26: "Custodial Closet",
  10: "Engineering",
  11: "Power and Engineering Equipment",
  12: "Maintenance",
  13: "External Airlocks",
  15: "ID Console",
  16: "AI Chambers",
  17: "Teleporter",
  18: "EVA",
  19: "Bridge",
  20: "Captain",
  21: "Personal Lockers",
  22: "Chapel Office",
  23: "Technical Storage",
  24: "Atmospherics",
  27: "Crematorium",
  3: "Armory",
  32: "Construction",
  28: "Kitchen",
  35: "Hydroponics",
  37: "Library",
  38: "Law Office",
  29: "Robotics",
  39: "Virology",
  40: "CMO Office",
  41: "Quartermaster",
  45: "Surgery",
  46: "Theatre",
  47: "Science",
  48: "Mining",
  50: "Cargo Office",
  53: "Main Vault",
  54: "Mining EVA",
  55: "Xenobiology Lab",
  57: "HoP Office",
  58: "HoS Office",
  56: "CE Office",
  59: "RC Announcements",
  60: "Keycode Auth.",
  61: "Telecommunications",
  62: "Gateway",
  63: "Brig",
  64: "Mineral Storage",
  65: "AI Satellite",
  66: "Weapon Permit",
  67: "Network Access",
  68: "Cloning Room",
  300: "Mining Mech Access",
  301: "Medical Mech Access",
  302: "Security Mech Access",
  303: "Science Mech Access",
  304: "Engineering Mech Access",
};

/** get_centcom_access_desc() */
const CENTCOM_ACCESS_NAMES: Readonly<Record<number, string>> = {
  101: "Code Grey",
  102: "Code Yellow",
  106: "Code Orange",
  105: "Code Green",
  104: "Code White",
  107: "Code Blue",
  103: "Code Black",
  109: "Code Gold",
  110: "Code Scotch",
};

/** get_centcom_access_desc() */
export function centcomAccessDesc(A: number): string {
  return CENTCOM_ACCESS_NAMES[A] ?? "";
}

/** get_region_accesses(1 to 7): general, security, medbay, research, engineering, supply, command */
const REGION_ACCESSES: readonly (readonly number[])[] = [
  [28, 25, 35, 26, 22, 27, 37, 46, 38],
  [63, 66, 1, 2, 3, 4, 42, 302, 58],
  [5, 9, 68, 6, 33, 39, 45, 301, 40],
  [47, 7, 8, 9, 29, 55, 303, 65, 30, 67],
  [32, 12, 10, 11, 13, 23, 24, 304, 61, 65, 56],
  [50, 48, 54, 300, 64, 31, 41, 53],
  [19, 59, 60, 15, 16, 17, 18, 62, 21, 57, 20, 53],
];

/** get_region_accesses(): 0 is every access */
export function regionAccesses(code: number): number[] {
  if (code === 0) return allStationAccess();
  return [...(REGION_ACCESSES[code - 1] ?? [])];
}

/** get_region_accesses_name() */
const REGION_NAMES = ["All", "General", "Security", "Medbay", "Research", "Engineering", "Supply", "Command"];

/** get_region_accesses_name() */
export function regionAccessesName(code: number): string {
  return REGION_NAMES[code] ?? "";
}

/** get_all_jobs() */
export const ALL_JOBS: readonly string[] = ["Assistant", "Captain", "Head of Personnel", "Bartender", "Cook", "Botanist", "Quartermaster", "Cargo Technician", "Shaft Miner", "Clown", "Mime", "Janitor", "Curator", "Lawyer", "Chaplain", "Chief Engineer", "Station Engineer", "Atmospheric Technician", "Chief Medical Officer", "Medical Doctor", "Chemist", "Geneticist", "Virologist", "Research Director", "Scientist", "Roboticist", "Head of Security", "Warden", "Detective", "Security Officer"];

/** get_all_centcom_jobs() */
export const ALL_CENTCOM_JOBS: readonly string[] = ["VIP Guest", "Custodian", "Thunderdome Overseer", "CentCom Official", "Medical Officer", "Death Commando", "Research Officer", "Special Ops Officer", "Admiral", "CentCom Commander", "Emergency Response Team Commander", "Security Response Officer", "Engineer Response Officer", "Medical Response Officer", "CentCom Bartender", "CentCom Intern", "CentCom Head Intern"];

/** get_all_syndicate_access(): ACCESS_SYNDICATE and ACCESS_SYNDICATE_LEADER */
export function allSyndicateAccess(): number[] {
  return [150, 151];
}

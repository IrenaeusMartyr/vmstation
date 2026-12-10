// Access numbers. Same numbers as the original (ACCESS_SECURITY = 1 etc) so map req_access_txt still works
import { define } from "../engine/typetree";

/** ACCESS.security, ACCESS.brig ... built from the original #defines */
export const ACCESS: Record<string, number> = new Proxy({} as Record<string, number>, {
  get(_t, name: string) {
    return define<number>(`ACCESS_${name.toUpperCase()}`);
  },
});

let all: number[] | null = null;
/** get_all_accesses(): every station access (centcom and syndie stuff starts at 100) */
export function allStationAccess(): number[] {
  if (!all) {
    all = [];
    for (let i = 1; i < 100; i++) all.push(i);
  }
  return [...all];
}

/** get_all_centcom_access() */
export function allCentcomAccess(): number[] {
  return ["cent_general", "cent_thunder", "cent_specops", "cent_medical", "cent_living", "cent_storage", "cent_teleporter", "cent_captain"].map((n) => ACCESS[n]);
}

/** Human readable names for the id card computer */
export const ACCESS_NAMES: Record<number, string> = {
  1: "Security", 2: "Holding Cells", 3: "Armory", 4: "Forensics", 5: "Medical", 6: "Morgue", 7: "R&D Lab", 8: "Toxins Storage",
  9: "Genetics Lab", 10: "Engineering", 11: "Power Equipment", 12: "Maintenance", 13: "External Airlocks", 15: "ID Console",
  16: "AI Chambers", 17: "Teleporter", 18: "EVA", 19: "Bridge", 20: "Captain", 21: "Personal Lockers", 22: "Chapel Office",
  23: "Technical Storage", 24: "Atmospherics", 25: "Bar", 26: "Custodial Closet", 27: "Crematorium", 28: "Kitchen",
  29: "Robotics", 30: "RD Office", 31: "Cargo Bay", 32: "Construction", 33: "Chemistry Lab", 35: "Hydroponics", 37: "Library",
  38: "Law Office", 39: "Virology", 40: "CMO Office", 41: "Quartermaster", 42: "Court", 45: "Surgery", 46: "Theatre",
  47: "Science", 48: "Mining", 50: "Cargo Office", 53: "Main Vault", 54: "Mining EVA", 55: "Xenobiology Lab", 56: "CE Office",
  57: "HoP Office", 58: "HoS Office", 59: "RC Announcements", 60: "Keycode Auth.", 61: "Telecommunications", 62: "Gateway",
  63: "Brig", 64: "Mineral Storage", 65: "AI Satellite", 66: "Weapon Permit", 67: "Network Access", 68: "Cloning Room",
};

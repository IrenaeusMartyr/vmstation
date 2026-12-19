// Blood types and blood data (mob/living/blood.dm): which types a body can safely take in, and what a sample of
// blood remembers of whoever it came from

// blood_volume levels (__DEFINES/mobs.dm)
export const BLOOD_VOLUME_MAXIMUM = 2000;
export const BLOOD_VOLUME_NORMAL = 560;
export const BLOOD_VOLUME_SAFE = 475;
export const BLOOD_VOLUME_OKAY = 336;
export const BLOOD_VOLUME_BAD = 224;
export const BLOOD_VOLUME_SURVIVE = 122;

/** get_safe_blood(): the blood types a body of this type can safely receive */
const BLOODTYPES_SAFE: Record<string, string[]> = {
  "A-": ["A-", "O-"],
  "A+": ["A-", "A+", "O-", "O+"],
  "B-": ["B-", "O-"],
  "B+": ["B-", "B+", "O-", "O+"],
  "AB-": ["A-", "B-", "O-", "AB-"],
  "AB+": ["A-", "A+", "B-", "B+", "O-", "O+", "AB-", "AB+"],
  "O-": ["O-"],
  "O+": ["O-", "O+"],
  L: ["L"],
  U: ["A-", "A+", "B-", "B+", "O-", "O+", "AB-", "AB+", "L", "U"],
};
export function getSafeBlood(bloodtype: string | null | undefined): string[] {
  if (!bloodtype) return [];
  return BLOODTYPES_SAFE[bloodtype] ?? [];
}

/** /datum/reagent/blood's data: get_blood_data() of the donor */
export interface BloodData {
  donor?: unknown;
  viruses?: unknown[] | null;
  bloodDNA?: string | null;
  bloodType?: string | null;
  resistances?: string[] | null;
  traceChem?: string | null;
  mind?: unknown;
  userkey?: string | null;
  gender?: string | null;
  realName?: string | null;
  cloneable?: boolean | number | null;
  features?: Record<string, string> | null;
  factions?: string[] | null;
  quirks?: string[] | null;
}

// Special roles, ported from __DEFINES/role_preferences.dm.
//
// A special role is both a "Be ..." preference in character setup and the name role bans are issued
// under. Game modes pick their antagonists from the players who have the mode's role switched on.

/** ROLE_*: the special role preferences and role ban names */
export enum SpecialRole {
  Syndicate = "Syndicate",
  Traitor = "Traitor",
  Operative = "Operative",
  Changeling = "Changeling",
  Wizard = "Wizard",
  Malf = "Malf AI",
  Rev = "Revolutionary",
  RevHead = "Head Revolutionary",
  Alien = "Xenomorph",
  PAI = "pAI",
  Cultist = "Cultist",
  Blob = "Blob",
  Ninja = "Space Ninja",
  Monkey = "Monkey",
  Abductor = "Abductor",
  Revenant = "Revenant",
  Devil = "Devil",
  ServantOfRatvar = "Servant of Ratvar",
  Brother = "Blood Brother",
  Brainwashed = "Brainwashed Victim",
  Obsessed = "Obsessed",
  Sentience = "Sentience Potion Spawn",
  MindTransfer = "Mind Transfer Potion",
  Posibrain = "Posibrain",
  Drone = "Drone",
  Deathsquad = "Deathsquad",
  Lavaland = "Lavaland",
  InternalAffairs = "Internal Affairs Agent",
  /** Role removed, left here for safety */
  Overthrow = "Syndicate Mutineer",
  /** Role removed, left here for safety */
  Hive = "Hivemind Host",
  /** Added: gang war is not in the original */
  Gangster = "Gangster",
}

/** GLOB.special_roles: the roles listed in character setup, in the original's order */
export const SPECIAL_ROLE_PREFERENCES: readonly SpecialRole[] = [
  SpecialRole.Traitor,
  SpecialRole.Brother,
  SpecialRole.Operative,
  SpecialRole.Changeling,
  SpecialRole.Wizard,
  SpecialRole.Malf,
  SpecialRole.Rev,
  SpecialRole.Alien,
  SpecialRole.PAI,
  SpecialRole.Cultist,
  SpecialRole.Blob,
  SpecialRole.Ninja,
  SpecialRole.Obsessed,
  SpecialRole.Monkey,
  SpecialRole.Revenant,
  SpecialRole.Abductor,
  SpecialRole.Devil,
  SpecialRole.ServantOfRatvar,
  SpecialRole.InternalAffairs,
  SpecialRole.Sentience,
  SpecialRole.Gangster,
];

/** enemy_minimum_age: the days since a player's first connection that each game mode's antagonist asks for */
export const ENEMY_MINIMUM_AGE: Partial<Record<SpecialRole, number>> = {
  [SpecialRole.Traitor]: 0,
  [SpecialRole.Brother]: 0,
  [SpecialRole.Operative]: 14,
  [SpecialRole.Changeling]: 7,
  [SpecialRole.Wizard]: 14,
  [SpecialRole.Rev]: 14,
  [SpecialRole.Cultist]: 14,
  [SpecialRole.Monkey]: 7,
  [SpecialRole.Devil]: 0,
  [SpecialRole.ServantOfRatvar]: 14,
  [SpecialRole.InternalAffairs]: 0,
};

/** The ids saved preferences used before the special roles were ported, mapped to the role they meant */
const LEGACY_PREFERENCE_IDS: Readonly<Record<string, SpecialRole>> = {
  traitor: SpecialRole.Traitor,
  brother: SpecialRole.Brother,
  changeling: SpecialRole.Changeling,
  wizard: SpecialRole.Wizard,
  cultist: SpecialRole.Cultist,
  "servant of Ratvar": SpecialRole.ServantOfRatvar,
  revolutionary: SpecialRole.Rev,
  operative: SpecialRole.Operative,
  gangster: SpecialRole.Gangster,
  blob: SpecialRole.Blob,
  abductor: SpecialRole.Abductor,
  alien: SpecialRole.Alien,
  monkey: SpecialRole.Monkey,
  devil: SpecialRole.Devil,
  obsessed: SpecialRole.Obsessed,
};

const ROLE_VALUES = new Set<string>(Object.values(SpecialRole));

/** Reads a saved list of special role preferences, upgrading the old ids and dropping anything unknown */
export function parseSpecialRoles(saved: readonly unknown[]): SpecialRole[] {
  const out = new Set<SpecialRole>();
  for (const value of saved) {
    if (typeof value !== "string") continue;
    if (ROLE_VALUES.has(value)) out.add(value as SpecialRole);
    else if (value in LEGACY_PREFERENCE_IDS) out.add(LEGACY_PREFERENCE_IDS[value]);
  }
  return [...out];
}

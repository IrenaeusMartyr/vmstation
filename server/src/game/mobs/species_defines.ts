// The species defines of __DEFINES/DNA.dm and __DEFINES/mobs.dm that more than the species read

/** species_traits */
export enum SpeciesTrait {
  Mutcolors = 1,
  Hair = 2,
  Facehair = 3,
  Eyecolor = 4,
  Lips = 5,
  Noblood = 6,
  Notranssting = 7,
  /** Used if we want the mutant colour to be only used by mutant bodyparts. Don't combine this with MUTCOLORS, or it will be useless */
  MutcolorsPartsonly = 8,
  Nozombie = 9,
  Digitigrade = 10,
  NoUnderwear = 11,
  Nostomach = 12,
  NoDnaCopy = 13,
  Drinksblood = 14,
  Noflash = 15,
  /** Use this if you want to change the race's colour without the player being able to pick their own colour */
  Dyncolors = 16,
  Agender = 17,
  /** Do not draw eyes or eyeless overlay */
  Noeyesprites = 18,
}

/** changesource_flags: the in-game ways that may select a species */
export const enum ChangeSource {
  MirrorBadmin = 1 << 0,
  MirrorMagic = 1 << 1,
  MirrorPride = 1 << 2,
  RaceSwap = 1 << 3,
  ErtSpawn = 1 << 4,
  SlimeExtract = 1 << 5,
  Wabbajack = 1 << 6,
}

/** MOVESPEED_ID_SPECIES */
export const MOVESPEED_ID_SPECIES = "SPECIES_SPEED_MOD";

/** bullet_act() results (__DEFINES/combat.dm) */
export const enum BulletAct {
  /** It's a successful hit, whatever that means in the context of the thing it's hitting */
  Hit = "HIT",
  /** It's a blocked hit, whatever that means in the context of the thing it's hitting */
  Block = "BLOCK",
  /** It pierces through the object regardless of the bullet being piercing by default */
  ForcePierce = "PIERCE",
  /** It hit us but it should hit something on the same turf too. Usually used for turfs */
  Turf = "TURF",
}

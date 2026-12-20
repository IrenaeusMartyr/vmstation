// The species defines of __DEFINES/DNA.dm and __DEFINES/mobs.dm that more than the species read

/** The normal body temperature (__DEFINES/atmospherics.dm) */
export const BODYTEMP_NORMAL = 310.15;

/** The nutrition levels (__DEFINES/mobs.dm) */
export const NUTRITION_LEVEL_FAT = 600;
export const NUTRITION_LEVEL_FULL = 550;
export const NUTRITION_LEVEL_ALMOST_FULL = 535;
export const NUTRITION_LEVEL_WELL_FED = 450;
export const NUTRITION_LEVEL_FED = 350;
export const NUTRITION_LEVEL_HUNGRY = 250;
export const NUTRITION_LEVEL_STARVING = 150;
/** Everyone starts between these */
export const NUTRITION_LEVEL_START_MIN = 250;
export const NUTRITION_LEVEL_START_MAX = 400;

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

export { BulletAct } from "../../engine/atom";

// Radiation (__DEFINES/radiation.dm)
export const RAD_MOB_KNOCKDOWN = 2000;
export const RAD_MOB_KNOCKDOWN_PROB = 1;
export const RAD_MOB_KNOCKDOWN_AMOUNT = 300;
export const RAD_MOB_VOMIT = 2000;
export const RAD_MOB_VOMIT_PROB = 1;
export const RAD_MOB_MUTATE = 1250;
export const RAD_MOB_HAIRLOSS = 800;

/** The plasmaman's envirosuit, and the only thing its suit storage holds */
export const ENVIROSUIT = "/obj/item/clothing/under/plasmaman";
export const PLASMAMAN_TANK = "/obj/item/tank/internals/plasmaman";

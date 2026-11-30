// mob traits. the original had TRAIT_* defines, these are those (the ones we actually use).
// the string values are what shows up in VV and logs
export enum Trait {
  // damage and survival
  Godmode = "godmode",
  NoBreath = "nobreath",
  NoHunger = "nohunger",
  NoDeath = "nodeath",
  NoCritDamage = "nocritdamage",
  NoSoftCrit = "nosoftcrit",
  DeathComa = "deathcoma",
  Fasting = "fasting",
  // resistances
  ResistHeat = "resistheat",
  ResistCold = "resistcold",
  ResistHighPressure = "resisthighpressure",
  ResistLowPressure = "resistlowpressure",
  RadImmune = "radimmune",
  VirusImmune = "virusimmune",
  PiercImmune = "piercimmune",
  StunImmune = "stunimmune",
  ShockImmune = "shockimmune",
  SleepImmune = "sleepimmune",
  PushImmune = "pushimmune",
  Lavaproof = "lavaproof",
  NoSlip = "noslip",
  /** Original TRAIT_NOSLIPWATER: water puddles don't trip you (squidpeople) */
  NoSlipWater = "noslipwater",
  NegatesGravity = "negatesgravity",
  // conditions
  Blind = "blind",
  Mute = "mute",
  Clumsy = "clumsy",
  Dumb = "dumb",
  Pacifism = "pacifism",
  Hulk = "hulk",
  Dwarf = "dwarf",
  AlcoholTolerance = "alcohol_tolerance",
  // antag / admin stuff
  Mindshield = "mindshield",
  Jaunting = "jaunting",
  Cluwne = "cluwne",
}

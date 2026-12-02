// Mob traits. The original had TRAIT_* defines, these are those (the ones we actually use).
// The string values are what shows up in VV and logs
export enum Trait {
  // Damage and survival
  Godmode = "godmode",
  NoBreath = "nobreath",
  NoHunger = "nohunger",
  NoDeath = "nodeath",
  NoCritDamage = "nocritdamage",
  NoSoftCrit = "nosoftcrit",
  DeathComa = "deathcoma",
  Fasting = "fasting",
  // Resistances
  ResistHeat = "resistheat",
  /** TRAIT_RESISTHEATHANDS: hot things (lit light fixtures) don't burn the hands */
  ResistHeatHands = "resist_heat_handsonly",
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
  // Conditions
  Blind = "blind",
  Mute = "mute",
  Clumsy = "clumsy",
  Dumb = "dumb",
  Pacifism = "pacifism",
  Hulk = "hulk",
  Dwarf = "dwarf",
  AlcoholTolerance = "alcohol_tolerance",
  // Antag / admin stuff
  Mindshield = "mindshield",
  Jaunting = "jaunting",
  Cluwne = "cluwne",
  /** Original TRAIT_ANTIMAGIC: spells and magic projectiles don't take */
  AntiMagic = "anti_magic",
  /** TRAIT_NOFIRE: can't be set alight */
  NoFire = "nofire",
  /** TRAIT_CHUNKYFINGERS: too big for most trigger guards */
  ChunkyFingers = "chunkyfingers",
  /** TRAIT_HOLY: blessed, like a chaplain */
  Holy = "holy",
  /** TRAIT_NOMOBSWAP: nobody swaps places with you */
  NoMobSwap = "nomobswap",
  /** TRAIT_FAKEDEATH: looks dead (changeling stasis, zombie powder) */
  FakeDeath = "fakedeath",
  /** TRAIT_FAT: from overeating */
  Fat = "fat",
  /** TRAIT_DISFIGURED: a botched plastic surgery (or acid) leaves you unrecognisable */
  Disfigured = "disfigured",
  /** TRAIT_SURGEON: knows every surgery without instructions (abductor scientists) */
  Surgeon = "surgeon",
  /** TRAIT_LIMBATTACHMENT: limbs go back on without surgery (ligament hook) */
  LimbAttachment = "limbattachment",
  /** TRAIT_EASYDISMEMBER */
  EasyDismember = "easydismember",
  /** TRAIT_NODISMEMBER (reinforced ligaments) */
  NoDismember = "nodismember",
  /** TRAIT_EASYLIMBDISABLE (reinforced ligaments) */
  EasyLimbDisable = "easy_limb_disable",
  /** TRAIT_STABLEHEART: blood keeps moving without a heart (vein muscle membrane) */
  StableHeart = "stableheart",
}

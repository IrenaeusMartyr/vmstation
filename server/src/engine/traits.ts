// Mob traits. The original had TRAIT_* defines, these are those (the ones we actually use).
// The string values are what shows up in VV and logs
export enum Trait {
  // Damage and survival
  Godmode = "godmode",
  NoBreath = "no_breath",
  NoHunger = "no_hunger",
  NoDeath = "nodeath",
  NoCritDamage = "no_crit",
  NoSoftCrit = "nosoftcrit",
  /** TRAIT_NOHARDCRIT: stays awake past full crit */
  NoHardCrit = "nohardcrit",
  DeathComa = "deathcoma",
  Fasting = "fasting",
  /** TRAIT_AGEUSIA: tastes nothing */
  Ageusia = "ageusia",
  /** TRAIT_TOXINLOVER: toxins heal, and healing them hurts */
  ToxinLover = "toxinlover",
  // Resistances
  ResistHeat = "resist_heat",
  /** TRAIT_RESISTHEATHANDS: hot things (lit light fixtures) don't burn the hands */
  ResistHeatHands = "resist_heat_handsonly",
  ResistCold = "resist_cold",
  ResistHighPressure = "resist_high_pressure",
  ResistLowPressure = "resist_low_pressure",
  RadImmune = "rad_immunity",
  /** TRAIT_GENELESS, from the newer /tg/station: species no sect will bind (plasmamen, skeletons, androids, golems) */
  Geneless = "geneless",
  VirusImmune = "virus_immunity",
  PiercImmune = "pierce_immunity",
  StunImmune = "stun_immunity",
  ShockImmune = "shock_immunity",
  SleepImmune = "sleep_immunity",
  PushImmune = "push_immunity",
  Lavaproof = "lavaproof",
  NoSlip = "noslip",
  /** Original TRAIT_NOSLIPWATER: water puddles don't trip you (squidpeople) */
  NoSlipWater = "noslip_water",
  NegatesGravity = "negatesgravity",
  // Conditions
  Blind = "blind",
  Nearsight = "nearsighted",
  Deaf = "deaf",
  /** The Spiritual quirk: prayers are marked out to the admins */
  Spiritual = "spiritual",
  /** The Photographer quirk: a camera ready again in half the time */
  Photographer = "photographer",
  Mute = "mute",
  Clumsy = "clumsy",
  Dumb = "dumb",
  Pacifism = "pacifism",
  /** TRAIT_JOLLY: the Jolly quirk's trait, also given by the gonbola */
  Jolly = "jolly",
  /** TRAIT_MUSICIAN: the Musician quirk's; their playing soothes everyone who hears it */
  Musician = "musician",
  /** TRAIT_MAGIC_CHOKE: can't draw breath (the durathread strand) */
  MagicChoke = "magic_choke",
  /** TRAIT_NOGUNS: can't fire a gun (highlanders, the sleeping carp) */
  NoGuns = "no_guns",
  GrabWeakness = "grab_weakness",
  /** TRAIT_STRONG_GRABBER: every grab starts aggressive */
  StrongGrabber = "strong_grabber",
  /** TRAIT_SELF_AWARE: knows exactly how hurt they are */
  SelfAware = "self_aware",
  Friendly = "friendly",
  Hulk = "hulk",
  Dwarf = "dwarf",
  AlcoholTolerance = "alcohol_tolerance",
  /** Ignores the slowdown from items, damage and hunger */
  IgnoreSlowdown = "ignoreslow",
  /** Hurt, it still moves at full speed */
  IgnoreDamageSlowdown = "ignoredamageslowdown",
  // Antag / admin stuff
  Mindshield = "mindshield",
  /** CULT_EYES: a risen cult's red eyes */
  CultEyes = "cult_eyes",
  /** TRAIT_DISK_VERIFIER: a mind that can tell the real nuclear disk from a fake */
  DiskVerifier = "disk-verifier",
  /** Security and lawyers: donuts taste great, sprinkles heal and the security drinks work for them (a mind trait) */
  LawEnforcementMetabolism = "law-enforcement-metabolism",
  /** Just splashed with boiling oil, so it doesn't sizzle again for a moment */
  OilFried = "oil_fried",
  /** Brain-based paralysis of a limb: replacing the limb won't fix it */
  ParalysisLArm = "para-l-arm",
  ParalysisRArm = "para-r-arm",
  ParalysisLLeg = "para-l-leg",
  ParalysisRLeg = "para-r-leg",
  Cluwne = "cluwne",
  /** Original TRAIT_ANTIMAGIC: spells and magic projectiles don't take */
  AntiMagic = "anti_magic",
  /** TRAIT_NOFIRE: can't be set alight */
  NoFire = "nonflammable",
  /** TRAIT_MONKEYLIKE: not an advanced tool user (IsAdvancedToolUser()) */
  MonkeyLike = "monkeylike",
  /** TRAIT_CHUNKYFINGERS: too big for most trigger guards */
  ChunkyFingers = "chunkyfingers",
  /** TRAIT_PRIMITIVE: unable to use mechs. Given to Ash Walkers */
  Primitive = "primitive",
  /** TRAIT_HOLY: blessed, like a chaplain */
  Holy = "holy",
  /** vmstation: a cook who has made one of the master recipes, and fries anything (a mind trait, like the holy) */
  MasterChef = "master_chef",
  /** TRAIT_NOMOBSWAP: nobody swaps places with you */
  NoMobSwap = "no-mob-swap",
  /** TRAIT_NO_TELEPORT: you just can't */
  NoTeleport = "no-teleport",
  /** TRAIT_FAKEDEATH: looks dead (changeling stasis, zombie powder) */
  FakeDeath = "fakedeath",
  /** TRAIT_BADDNA: DNA ruined beyond use by changelings and cloners (a changeling's drained husks) */
  BadDna = "baddna",
  /** TRAIT_XENO_HOST: carrying an embryo or egg */
  XenoHost = "xeno_host",
  /** CHANGELING_HIVEMIND_MUTE: BZ in the blood cuts a changeling off from the hivemind */
  ChangelingHivemindMute = "ling_mute",
  /** TRAIT_FAT: from overeating */
  Fat = "fat",
  /** TRAIT_DISFIGURED: a botched plastic surgery (or acid) leaves you unrecognisable */
  Disfigured = "disfigured",
  /** TRAIT_SURGEON: knows every surgery without instructions (abductor scientists) */
  Surgeon = "surgeon",
  /** TRAIT_LIMBATTACHMENT: limbs go back on without surgery (ligament hook) */
  LimbAttachment = "limb_attach",
  /** TRAIT_EASYDISMEMBER */
  EasyDismember = "easy_dismember",
  /** TRAIT_NODISMEMBER (reinforced ligaments) */
  NoDismember = "dismember_immunity",
  /** TRAIT_EASYLIMBDISABLE (reinforced ligaments) */
  EasyLimbDisable = "easy_limb_disable",
  /** TRAIT_STABLEHEART: blood keeps moving without a heart (vein muscle membrane) */
  StableHeart = "stable_heart",
  /** Toxins are handled without a working liver */
  StableLiver = "stable_liver",
  /** No emotes */
  EmoteMute = "emotemute",
  /** TRAIT_CANNOT_OPEN_PRESENTS: Santa's. Given to the mind, so the mob checks never see it */
  CannotOpenPresents = "cannot-open-presents",
  /** TRAIT_PRESENT_VISION: seeing what a present holds. Santa's, on the mind like the one above */
  PresentVision = "present-vision",
  /** TRAIT_TAGGER: half the paint for graffiti, and it's art */
  Tagger = "tagger",
  /** TRAIT_HUSK */
  Husk = "husk",
  /** TRAIT_NOMETABOLISM */
  NoMetabolism = "no_metabolism",
  /** TRAIT_TOXIMMUNE */
  ToxImmune = "toxin_immune",
  /** TRAIT_NOLIMBDISABLE */
  NoLimbDisable = "no_limb_disable",
  /** TRAIT_DEPRESSION */
  Depression = "depression",
  /** TRAIT_NOSLIPALL */
  NoSlipAll = "noslip_all",
  /** TRAIT_DISSECTED */
  Dissected = "dissected",
  /** TRAIT_SIXTHSENSE */
  SixthSense = "sixth_sense",
  /** TRAIT_FEARLESS */
  Fearless = "fearless",
  /** TRAIT_XRAY_VISION */
  XrayVision = "xray_vision",
  /** TRAIT_THERMAL_VISION */
  ThermalVision = "thermal_vision",
  /** TRAIT_ABDUCTOR_TRAINING */
  AbductorTraining = "abductor-training",
  /** TRAIT_ABDUCTOR_SCIENTIST_TRAINING */
  AbductorScientistTraining = "abductor-scientist-training",
  /** TRAIT_SOOTHED_THROAT */
  SoothedThroat = "soothed-throat",
  /** TRAIT_ALWAYS_CLEAN */
  AlwaysClean = "always-clean",
  /** TRAIT_BOOZE_SLIDER */
  BoozeSlider = "booze-slider",
  /** TRAIT_UNINTELLIGIBLE_SPEECH */
  UnintelligibleSpeech = "unintelligible-speech",
  /** TRAIT_UNSTABLE */
  Unstable = "unstable",
  /** TRAIT_MEDICAL_HUD */
  MedicalHud = "med_hud",
  /** TRAIT_SECURITY_HUD */
  SecurityHud = "sec_hud",
  /** TRAIT_PARALYSIS */
  Paralysis = "paralysis",
  /** TRAIT_NODROP */
  NoDrop = "nodrop",
  /** TRAIT_T_RAY_VISIBLE */
  TRayVisible = "t-ray-visible",
  /** TRAIT_HEAVY_SLEEPER */
  HeavySleeper = "heavy_sleeper",
  /** TRAIT_NIGHT_VISION */
  NightVision = "night_vision",
  /** TRAIT_LIGHT_STEP */
  LightStep = "light_step",
  /** TRAIT_VORACIOUS */
  Voracious = "voracious",
  /** TRAIT_FREERUNNING */
  Freerunning = "freerunning",
  /** TRAIT_SKITTISH */
  Skittish = "skittish",
  /** TRAIT_POOR_AIM */
  PoorAim = "poor_aim",
  /** TRAIT_PROSOPAGNOSIA */
  Prosopagnosia = "prosopagnosia",
  /** TRAIT_DRUNK_HEALING */
  DrunkHealing = "drunk_healing",
  /** TRAIT_LIGHT_DRINKER */
  LightDrinker = "light_drinker",
  /** TRAIT_EMPATH */
  Empath = "empath",
  /** TRAIT_SANTA */
  Santa = "santa",
}

/** The source for traits given without one */
export const GENERIC_TRAIT = "generic";
/** Traits a species gives */
export const SPECIES_TRAIT = "species";
/** Traits an organ gives */
export const ORGAN_TRAIT = "organ";
/** GLASSES_TRAIT */
export const GLASSES_TRAIT = "glasses";
/** EYES_COVERED: blinded by what covers the eyes */
export const EYES_COVERED = "eyes_covered";
/** Traits from roundstart (quirks): cannot be removed without admin intervention */
export const ROUNDSTART_TRAIT = "roundstart";
/** Where traits come from, per trait (kept outside the Set so Set's constructor can call add() safely) */
const traitSources = new WeakMap<TraitSet, Map<Trait, Set<string>>>();
/**
 * A mob's traits with their sources (ADD_TRAIT / REMOVE_TRAIT / HAS_TRAIT_FROM). A trait stays while any source still
 * gives it. add() without a source uses GENERIC_TRAIT; delete() without a source removes every source, like
 * REMOVE_TRAIT with no source list.
 */
export class TraitSet extends Set<Trait> {
  private map(): Map<Trait, Set<string>> {
    let m = traitSources.get(this);
    if (!m) traitSources.set(this, (m = new Map()));
    return m;
  }
  override add(t: Trait, source: string = GENERIC_TRAIT): this {
    const m = this.map();
    let s = m.get(t);
    if (!s) m.set(t, (s = new Set()));
    s.add(source);
    return super.add(t);
  }
  override delete(t: Trait, source?: string): boolean {
    const m = this.map();
    if (source === undefined) {
      m.delete(t);
      return super.delete(t);
    }
    const s = m.get(t);
    if (!s || !s.delete(source)) return false;
    if (s.size) return false;
    m.delete(t);
    return super.delete(t);
  }
  override clear() {
    this.map().clear();
    super.clear();
  }
  /** REMOVE_TRAITS_NOT_IN(): keeps only what these sources give */
  removeAllExcept(sources: readonly string[]): void {
    for (const [t, from] of [...this.map()]) {
      for (const source of [...from]) if (!sources.includes(source)) from.delete(source);
      if (!from.size) {
        this.map().delete(t);
        super.delete(t);
      }
    }
  }
  /** The sources giving a trait */
  sourcesOf(t: Trait): string[] {
    return [...(this.map().get(t) ?? [])];
  }
  /** HAS_TRAIT_FROM() */
  hasFrom(t: Trait, source: string): boolean {
    return !!this.map().get(t)?.has(source);
  }
}

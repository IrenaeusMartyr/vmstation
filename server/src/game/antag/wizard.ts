// The Space Wizard (modules/antagonists/wizard/wizard.dm, game/gamemodes/wizard, spells/spell_types/rightandwrong.dm and
// curse.dm). The wizard is stripped, made human, dressed in the wizard outfit with a spellbook and a teleport scroll, and
// sent to the Federation's lair; their objectives are a kill, a theft, both, or a hijack. Apprentices are bound to a
// master and taught one school of magic; imposters copy the wizard's look; academy teachers defend the Wizard Academy.
// Summon Guns and Summon Magic arm everyone on the station, some of whom decide to collect more; the Curse of Madness
// shatters every mind on the station that isn't protected.
import { playSoundLocal } from "../../engine/sound";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Human } from "../mobs/human";
import { AntagDatum, AntagTeam, printPlayerList, registerAntag, registerAntagPrototype, printPlayer } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { AssassinateObjective, CustomObjective, EscapeObjective, HijackObjective, Objective, ProtectObjective, StealObjective, SurviveObjective, getAllContents } from "./objective";
import { messageAdminsHtml } from "../announce";
import { unlockGun } from "../combat/pins";
import { antiMagicCheck } from "../combat/anti_magic";
import { equipOutfit, landmarks, sendToLateJoin } from "../jobs";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { typeExists } from "../../engine/typetree";
import { gainTraumaType } from "../medical/traumas";
import { namesFile } from "../strings";
import { Stat } from "../../engine/mob";
import { createSpell, mindAddSpell, mindRemoveAllSpells, spellsOf, hasSpell } from "../spells/spell";
import { timestopHooks } from "../effects/timestop";
import { mindOf, type Mind } from "../mind";
import { SpellGranter } from "../spells/granters";
import { Living } from "../mobs/living";
import { mindswapResistantRoles } from "../spells/wizard_spells";
import { deadchatBroadcast } from "../speech";

const SPELL = "/obj/effect/proc_holder/spell";
/** WIZARD_AGE_MIN and APPRENTICE_AGE_MIN: wizards by nature cannot be too young */
const WIZARD_AGE_MIN = 30;
const APPRENTICE_AGE_MIN = 29;
export const APPRENTICE_DESTRUCTION = "destruction";
export const APPRENTICE_BLUESPACE = "bluespace";
export const APPRENTICE_ROBELESS = "robeless";
export const APPRENTICE_HEALING = "healing";

/** GLOB.wizardstart: the lair's spawn points */
export function wizardStart() {
  return [...landmarks("/obj/effect/landmark/start/wizard"), ...landmarks("/obj/effect/landmark/wizard")].map((l) => l.getTurf()).filter((t): t is NonNullable<typeof t> => !!t);
}

/** /datum/antagonist/wizard */
export class Wizard extends AntagDatum {
  override type = "/datum/antagonist/wizard";
  override name = "Space Wizard";
  override roleColor = "#7b2cbf";
  giveObjectives = true;
  /** Strip before equipping */
  strip = true;
  allowRename = true;
  hudVersion = "wizard";
  moveToLair = true;
  outfitType = "/datum/outfit/wizard";
  wizAge = WIZARD_AGE_MIN;
  /** wiz_team: only made once the wizard summons an apprentice */
  wizTeam: WizardTeam | null = null;

  override onGain() {
    this.register();
    this.equipWizard();
    if (this.giveObjectives) this.createObjectives();
    if (this.moveToLair) this.sendToLair();
    if (this.allowRename) void this.renameWizard();
    super.onGain();
  }
  register() {
    if (this.owner) wizards.add(this.owner);
  }
  /** unregister(): takes the datum out of a list of minds, so the mind stays a wizard there */
  unregister() {}
  /** send_to_lair(): with no lair, a hot insertion at the arrivals */
  sendToLair() {
    const M = this.body;
    if (!M) return;
    const starts = wizardStart();
    if (!starts.length) {
      sendToLateJoin(M);
      M.toChat("HOT INSERTION, GO GO GO");
      return;
    }
    M.forceMove(pick(starts));
  }
  /** create_objectives() */
  createObjectives() {
    const has = (type: abstract new (...args: never[]) => Objective) => this.objectives.some((O) => O instanceof type);
    const add = <T extends Objective>(O: T, findTarget = false): T => {
      if (findTarget) O.findTarget();
      this.objectives.push(O);
      return O;
    };
    const r = rand(1, 100);
    if (r <= 30) {
      add(new AssassinateObjective(this.owner), true);
      if (!has(EscapeObjective)) add(new EscapeObjective(this.owner));
    } else if (r <= 60) {
      add(new StealObjective(this.owner), true);
      if (!has(EscapeObjective)) add(new EscapeObjective(this.owner));
    } else if (r <= 85) {
      add(new AssassinateObjective(this.owner), true);
      add(new StealObjective(this.owner), true);
      if (!has(SurviveObjective)) add(new SurviveObjective(this.owner));
    } else if (!has(HijackObjective)) add(new HijackObjective(this.owner));
  }
  /** on_removal(): every spell goes with it */
  override onRemoval() {
    this.unregister();
    if (this.body) mindRemoveAllSpells(this.body);
    super.onRemoval();
  }
  /** equip_wizard(): stripped, human, and old enough */
  equipWizard() {
    const H = this.body;
    if (!(H instanceof Human)) return;
    if (this.strip) H.deleteEquipment();
    // Wizards are human by default; the mirror is for anything else
    H.setSpecies("human");
    if (H.age < this.wizAge) H.age = this.wizAge;
    equipOutfit(H, this.outfitType);
  }
  override greet() {
    const b = this.body;
    if (!b) return;
    b.toChat("<span class='boldannounce'>You are the Space Wizard!</span>");
    b.toChat("<B>The Space Wizards Federation has given you the following tasks:</B>");
    this.objectives.forEach((o, i) => b.toChat(`<B>Objective #${i + 1}</B>: ${escapeHtml(o.explanationText)}`));
    b.toChat("You will find a list of available spells in your spell book. Choose your magic arsenal carefully.");
    b.toChat("The spellbook is bound to you, and others cannot use it.");
    b.toChat("In your pockets you will find a teleport scroll. Use it as needed.");
    b.toChat("<B>Remember:</B> do not forget to prepare your spells.");
  }
  override farewell() {
    this.body?.toChat("<span class='userdanger'>You have been brainwashed! You are no longer a wizard!</span>");
  }
  /** rename_wizard(): a wizardly name, or one of their own */
  async renameWizard() {
    const randomname = `${pick(namesFile("wizardfirst"))} ${pick(namesFile("wizardsecond"))}`;
    const M = this.body;
    if (!M) return;
    const newname = (await prompts.text(M, "Name change", `You are the ${this.name}. Would you like to change your name to something else?`, 42))?.replace(/[<>]/g, "").trim();
    const name = newname || randomname;
    if (M instanceof Human) M.realName = name;
    M.name = name;
  }
  /** create_team(): only a team handed over is kept */
  override createTeam(team: AntagTeam | null): void {
    if (!team) return;
    this.wizTeam = team as WizardTeam;
  }
  override getTeam(): AntagTeam | null {
    return this.wizTeam;
  }
  /** create_wiz_team(): the wizard's own team, for the apprentices they summon */
  createWizTeam(): void {
    const owner = this.owner!;
    this.wizTeam = new WizardTeam([owner]);
    this.wizTeam.name = `${owner.current?.realName} team`;
    this.wizTeam.masterWizard = this;
    joinAntagHud(AntagHudKind.Wiz, owner.current, this.hudVersion);
  }
  /** apply_innate_effects(): the wizard HUD, solo or not, and the wizard faction */
  override applyInnateEffects(mobOverride: Mob | null = null) {
    const M = mobOverride ?? this.body;
    joinAntagHud(AntagHudKind.Wiz, M, this.hudVersion);
    const f = (M as (Human & { faction?: string[] }) | null)?.faction;
    if (f && !f.includes("wizard")) f.push("wizard");
  }
  override removeInnateEffects(mobOverride: Mob | null = null) {
    const M = mobOverride ?? this.body;
    leaveAntagHud(AntagHudKind.Wiz, M);
    const f = (M as (Human & { faction?: string[] }) | null)?.faction;
    if (f?.includes("wizard")) f.splice(f.indexOf("wizard"), 1);
  }
  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    return super.getAdminCommands().set("Send to Lair", () => this.adminSendToLair());
  }
  /** admin_send_to_lair() */
  private adminSendToLair() {
    const starts = wizardStart();
    if (starts.length) this.body?.forceMove(pick(starts));
  }
  /** roundend_report(): with the spells they used */
  override roundendReport(): string {
    const parts = [printPlayer(this.owner)];
    let won = true;
    this.objectives.forEach((objective, i) => {
      const complete = objective.checkCompletion();
      if (!complete) won = false;
      parts.push(`<B>Objective #${i + 1}</B>: ${objective.explanationText} ${complete ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`);
    });
    parts.push(won ? "<span class='greentext'>The wizard was successful!</span>" : "<span class='redtext'>The wizard has failed!</span>");
    const b = this.body;
    const spells = b ? spellsOf(b).mind : [];
    if (spells.length) parts.push(`<B>${escapeHtml(this.owner?.name ?? "")} used the following spells: </B>`, spells.map((S) => escapeHtml(S.name)).join(", "));
    return parts.join("<br>");
  }
}
/** /datum/team/wizard */
export class WizardTeam extends AntagTeam {
  override type = "/datum/team/wizard";
  override name = "wizard team";
  masterWizard: Wizard | null = null;

  /** roundend_report(): the master's own report, then their apprentices */
  override roundendReport(): string {
    const master = this.masterWizard!;
    const ownerName = escapeHtml(master.owner?.name ?? "");
    const parts = [
      `<span class='header'>Wizards/witches of ${ownerName} team were:</span>`,
      master.roundendReport(),
      " ",
      `<span class='header'>${ownerName} apprentices were:</span>`,
      printPlayerList(this.members.filter((m) => m !== master.owner)),
    ];
    return `<div class='panel redborder'>${parts.join("<br>")}</div>`;
  }
}
/** SSticker.mode.wizards: the minds that became wizards this round */
export const wizards = new Set<Mind>();
world.events.on("roundStart", () => {
  wizards.clear();
  apprentices.clear();
});
/** iswizard() */
export const isWizard = (m: Mob): boolean => !!m.mind?.hasAntagDatum(Wizard);

/** /datum/antagonist/wizard/apprentice */
export class Apprentice extends Wizard {
  override type = "/datum/antagonist/wizard/apprentice";
  override name = "Wizard Apprentice";
  override hudVersion = "apprentice";
  override outfitType = "/datum/outfit/wizard/apprentice";
  override wizAge = APPRENTICE_AGE_MIN;
  constructor(readonly master: Human, public school = APPRENTICE_DESTRUCTION) {
    super();
  }
  override greet() {
    this.body?.toChat(`<B>You are ${escapeHtml(this.master.realName)}'s apprentice! You are bound by magic contract to follow their orders and help them in accomplishing their goals.`);
    this.objectives.forEach((o, i) => this.body?.toChat(`<B>Objective #${i + 1}</B>: ${escapeHtml(o.explanationText)}`));
  }
  override register() {
    if (this.owner) apprentices.add(this.owner);
  }
  override unregister() {
    if (this.owner) apprentices.delete(this.owner);
  }
  override equipWizard() {
    super.equipWizard();
    const H = this.body;
    if (!(H instanceof Human)) return;
    const add = (path: string) => mindAddSpell(H, createSpell(`${SPELL}/${path}`));
    const master = escapeHtml(this.master.realName);
    switch (this.school) {
      case APPRENTICE_DESTRUCTION:
        add("targeted/projectile/magic_missile");
        add("aimed/fireball");
        H.toChat(`<B>Your service has not gone unrewarded, however. Studying under ${master}, you have learned powerful, destructive spells. You are able to cast magic missile and fireball.`);
        break;
      case APPRENTICE_BLUESPACE:
        add("targeted/area_teleport/teleport");
        add("targeted/ethereal_jaunt");
        H.toChat(`<B>Your service has not gone unrewarded, however. Studying under ${master}, you have learned reality-bending mobility spells. You are able to cast teleport and ethereal jaunt.`);
        break;
      case APPRENTICE_HEALING:
        add("targeted/charge");
        add("targeted/forcewall");
        H.putInHands(world.spawn<Item>("/obj/item/gun/magic/staff/healing", H));
        H.toChat(`<B>Your service has not gone unrewarded, however. Studying under ${master}, you have learned life-saving survival spells. You are able to cast charge and forcewall.`);
        break;
      case APPRENTICE_ROBELESS:
        add("aoe_turf/knock");
        add("targeted/mind_transfer");
        H.toChat(`<B>Your service has not gone unrewarded, however. Studying under ${master}, you have learned stealthy, robeless spells. You are able to cast knock and mindswap.`);
        break;
    }
  }
  override createObjectives() {
    const protect = new ProtectObjective(this.owner);
    protect.target = this.master.mind;
    protect.explanationText = `Protect ${this.master.realName}, the wizard.`;
    this.objectives.push(protect);
  }
}
/** SSticker.mode.apprentices */
export const apprentices = new Set<Mind>();

/** /datum/antagonist/wizard/apprentice/imposter: the random event's double */
export class Imposter extends Apprentice {
  override type = "/datum/antagonist/wizard/apprentice/imposter";
  override name = "Wizard Imposter";
  override allowRename = false;
  override moveToLair = false;
  override greet() {
    this.body?.toChat("<B>You are an imposter! Trick and confuse the crew to misdirect malice from your handsome original!</B>");
    this.objectives.forEach((o, i) => this.body?.toChat(`<B>Objective #${i + 1}</B>: ${escapeHtml(o.explanationText)}`));
  }
  override equipWizard() {
    const masterMob = this.master;
    const H = this.body;
    if (!(masterMob instanceof Human) || !(H instanceof Human)) return;
    for (const slot of ["ears", "w_uniform", "shoes", "wear_suit", "head", "back"] as const) {
      const it = masterMob.slots[slot];
      if (!it) continue;
      const copy = world.spawn<Item>(it.type, H);
      if (!H.equipToSlot(copy, slot, true)) copy.qdel();
    }
    // Operation: fly off and scare people
    mindAddSpell(H, createSpell(`${SPELL}/targeted/area_teleport/teleport`));
    mindAddSpell(H, createSpell(`${SPELL}/targeted/turf_teleport/blink`));
    mindAddSpell(H, createSpell(`${SPELL}/targeted/ethereal_jaunt`));
  }
}

/** /datum/antagonist/wizard/academy: a teacher defending the Wizard Academy */
export class AcademyTeacher extends Wizard {
  override type = "/datum/antagonist/wizard/academy";
  override name = "Academy Teacher";
  override outfitType = "/datum/outfit/wizard/academy";
  override equipWizard() {
    super.equipWizard();
    const M = this.body;
    if (!M) return;
    mindAddSpell(M, createSpell(`${SPELL}/targeted/ethereal_jaunt`));
    mindAddSpell(M, createSpell(`${SPELL}/targeted/projectile/magic_missile`));
    mindAddSpell(M, createSpell(`${SPELL}/aimed/fireball`));
    const Implant = world.spawn<Item & { implant?(m: Human): boolean }>("/obj/item/implant/exile", M);
    Implant.implant?.(M);
  }
  override createObjectives() {
    this.objectives.push(new CustomObjective(this.owner, "Protect Wizard Academy from the intruders"));
  }
}

// Whoever knows Stop Time is immune to timestops
timestopHooks.knowsTimestop = (m: Mob) => hasSpell(m, `${SPELL}/aoe_turf/conjure/timestop`);

// GLOB.summoned_guns, summoned_magic, summoned_special_magic and summoned_magic_objectives (rightandwrong.dm)
const SUMMONED_GUNS = ["/obj/item/gun/energy/disabler", "/obj/item/gun/energy/e_gun", "/obj/item/gun/energy/e_gun/advtaser", "/obj/item/gun/energy/laser", "/obj/item/gun/ballistic/revolver", "/obj/item/gun/ballistic/revolver/detective", "/obj/item/gun/ballistic/automatic/pistol/deagle/camo", "/obj/item/gun/ballistic/automatic/gyropistol", "/obj/item/gun/energy/pulse", "/obj/item/gun/ballistic/automatic/pistol/suppressed", "/obj/item/gun/ballistic/shotgun/doublebarrel", "/obj/item/gun/ballistic/shotgun", "/obj/item/gun/ballistic/shotgun/automatic/combat", "/obj/item/gun/ballistic/automatic/ar", "/obj/item/gun/ballistic/revolver/mateba", "/obj/item/gun/ballistic/rifle/boltaction", "/obj/item/pneumatic_cannon/speargun", "/obj/item/gun/ballistic/automatic/mini_uzi", "/obj/item/gun/energy/lasercannon", "/obj/item/gun/energy/kinetic_accelerator/crossbow/large", "/obj/item/gun/energy/e_gun/nuclear", "/obj/item/gun/ballistic/automatic/proto", "/obj/item/gun/ballistic/automatic/c20r", "/obj/item/gun/ballistic/automatic/l6_saw", "/obj/item/gun/ballistic/automatic/m90", "/obj/item/gun/energy/alien", "/obj/item/gun/energy/e_gun/dragnet", "/obj/item/gun/energy/e_gun/turret", "/obj/item/gun/energy/pulse/carbine", "/obj/item/gun/energy/decloner", "/obj/item/gun/energy/mindflayer", "/obj/item/gun/energy/kinetic_accelerator", "/obj/item/gun/energy/plasmacutter/adv", "/obj/item/gun/energy/wormhole_projector", "/obj/item/gun/ballistic/automatic/wt550", "/obj/item/gun/ballistic/shotgun/bulldog", "/obj/item/gun/ballistic/revolver/grenadelauncher", "/obj/item/gun/ballistic/revolver/golden", "/obj/item/gun/ballistic/automatic/sniper_rifle", "/obj/item/gun/ballistic/rocketlauncher", "/obj/item/gun/medbeam", "/obj/item/gun/energy/laser/scatter", "/obj/item/gun/energy/gravity_gun"];
const SUMMONED_MAGIC = ["/obj/item/book/granter/spell/fireball", "/obj/item/book/granter/spell/smoke", "/obj/item/book/granter/spell/blind", "/obj/item/book/granter/spell/mindswap", "/obj/item/book/granter/spell/forcewall", "/obj/item/book/granter/spell/knock", "/obj/item/book/granter/spell/barnyard", "/obj/item/book/granter/spell/charge", "/obj/item/book/granter/spell/summonitem", "/obj/item/gun/magic/wand", "/obj/item/gun/magic/wand/death", "/obj/item/gun/magic/wand/resurrection", "/obj/item/gun/magic/wand/polymorph", "/obj/item/gun/magic/wand/teleport", "/obj/item/gun/magic/wand/door", "/obj/item/gun/magic/wand/fireball", "/obj/item/gun/magic/staff/healing", "/obj/item/gun/magic/staff/door", "/obj/item/scrying", "/obj/item/voodoo", "/obj/item/warpwhistle", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", "/obj/item/immortality_talisman", "/obj/item/melee/ghost_sword"];
const SUMMONED_SPECIAL_MAGIC = ["/obj/item/gun/magic/staff/change", "/obj/item/gun/magic/staff/animate", "/obj/item/storage/belt/wands/full", "/obj/item/antag_spawner/contract", "/obj/item/gun/magic/staff/chaos", "/obj/item/necromantic_stone", "/obj/item/blood_contract"];
export const SUMMONED_MAGIC_OBJECTIVES = ["/obj/item/antag_spawner/contract", "/obj/item/blood_contract", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", "/obj/item/gun/magic", "/obj/item/immortality_talisman", "/obj/item/melee/ghost_sword", "/obj/item/necromantic_stone", "/obj/item/scrying", "/obj/item/spellbook", "/obj/item/storage/belt/wands/full", "/obj/item/voodoo", "/obj/item/warpwhistle"];
/** SPECIALIST_MAGIC_PROB */
const SPECIALIST_MAGIC_PROB = 2;
/** GLOB.summon_guns_triggered / summon_magic_triggered: the chance each recipient turns survivalist */
const survivorChance = { guns: 0, magic: 0 };

/** /datum/objective/steal_five_of_type/summon_guns and summon_magic: five guns, or five magical artefacts */
class StealFiveOfTypeObjective extends Objective {
  constructor(owner: Mind | null, private readonly kind: "guns" | "magic") {
    super(owner);
    this.name = kind === "guns" ? "steal guns" : "steal magic";
    this.explanationText = kind === "guns" ? "Steal at least five guns!" : "Steal at least five magical artefacts!";
  }
  override checkCompletion(): boolean {
    let stolenCount = 0;
    for (const M of this.getOwners()) {
      if (!(M.current instanceof Living)) continue;
      for (const I of getAllContents(M.current)) {
        if (!I.isType("/obj")) continue;
        if (this.kind === "guns") {
          if (I.isType("/obj/item/gun")) stolenCount++;
        } else if (I instanceof SpellGranter) {
          // A spellbook still counts while it has powers
          if (!I.used || !I.oneuse) stolenCount++;
        } else if (SUMMONED_MAGIC_OBJECTIVES.some((t) => I.isType(t))) stolenCount++;
      }
    }
    return stolenCount >= 5;
  }
}
/** /datum/antagonist/survivalist/guns and /magic (the Amateur Magician) */
export class Survivalist extends AntagDatum {
  override type = "/datum/antagonist/survivalist";
  override showNameInCheckAntagonists = true;
  override name = "Survivalist";
  constructor(public kind: "guns" | "magic") {
    super();
    if (kind === "magic") this.name = "Amateur Magician";
  }
  override onGain() {
    if (this.owner) this.owner.specialRole = "survivalist";
    this.objectives.push(new StealFiveOfTypeObjective(this.owner, this.kind), new SurviveObjective(this.owner));
    super.onGain();
  }
  override greet() {
    const b = this.owner?.current;
    if (!b) return;
    b.toChat(`<B>You are the survivalist!${this.kind === "guns" ? "Your own safety matters above all else, and the only way to ensure your safety is to stockpile weapons! Grab as many guns as possible, by any means necessary. Kill anyone who gets in your way." : "Grow your newfound talent! Grab as many magical artefacts as possible, by any means necessary. Kill anyone who gets in your way."}</B>`);
    this.owner!.announceObjectives();
    if (this.kind === "magic") b.toChat("<span class='notice'>As a wonderful magician, you should remember that spellbooks don't mean anything if they are used up.</span>");
  }
}

/** give_guns() and give_magic(): a gun or a bit of magic for one living crewmember, unless they're a wizard or already
 * survive by it; some decide the only way to be safe is to collect more */
function giveSummoned(kind: "guns" | "magic", h: Human) {
  if (h.stat === Stat.Dead || !h.client) return;
  if (h.mind && (isWizard(h) || h.mind.hasAntagDatum(Survivalist)?.kind === kind)) return;
  if (prob(survivorChance[kind]) && !h.mind?.antagDatums.length) {
    mindOf(h).addAntagDatum(new Survivalist(kind));
    log(LogCategory.Attack, `${h.userkey} was made into a survivalist, and trusts no one!`);
  }
  let path = kind === "guns" ? pick(SUMMONED_GUNS) : pick(SUMMONED_MAGIC);
  let lucky = false;
  if (kind === "magic" && prob(SPECIALIST_MAGIC_PROB)) {
    path = pick(SUMMONED_SPECIAL_MAGIC);
    lucky = true;
  }
  if (!typeExists(path)) return;
  const it = world.spawn<Item>(path, h.getTurf());
  if (kind === "guns" && it.isType("/obj/item/gun")) unlockGun(it);
  h.playSound(kind === "guns" ? "sound/magic/summon_guns.ogg" : "sound/magic/summon_magic.ogg", 50, true);
  const inHand = h.putInHands(it);
  h.toChat(`<span class='warning'>A ${escapeHtml(it.name)} appears ${inHand ? "in your hand" : "at your feet"}!</span>`);
  if (lucky) h.toChat("<span class='notice'>You feel incredibly lucky.</span>");
}

/** rightandwrong(): summon guns or magic for every player off the away levels */
export function rightAndWrong(kind: "guns" | "magic", user: Mob | null, survivorProbability = 10) {
  if (user) {
    user.toChat(`<span class='warning'>You summoned ${kind}!</span>`);
    messageAdminsHtml(`${escapeHtml(user.userkey ?? user.name)} summoned ${escapeHtml(kind)}!`);
  }
  log(LogCategory.Game, `${user?.userkey ?? "?"} summoned ${kind}`);
  survivorChance[kind] = survivorProbability;
  for (const p of world.players) {
    const h = p.mob;
    if (!(h instanceof Human)) continue;
    if (world.levelsWithTrait("away").some((l) => l.z === h.z)) continue;
    giveSummoned(kind, h);
  }
}

// AttemptLateSpawn(): once summoned (with a survivor chance above nothing), latejoiners get theirs too
world.events.on("latejoin", (H: Human) => {
  if (survivorChance.guns) giveSummoned("guns", H);
  if (survivorChance.magic) giveSummoned("magic", H);
});

/** curse_of_madness(): everyone on the station hears the secret, and their minds shatter */
export function curseOfMadness(user: Mob | null, message: string) {
  if (user) {
    // Someone holding a spellbook, or an admin
    user.toChat(`<span class='warning'>You sent a curse of madness with the message "${escapeHtml(message)}"!</span>`);
    messageAdminsHtml(`${escapeHtml(user.userkey ?? user.name)} sent a curse of madness with the message "${escapeHtml(message)}"!`);
    log(LogCategory.Game, `${user.userkey} sent a curse of madness with the message "${message}"!`);
  }
  // So latejoiners are afflicted too
  curseOfMadnessTriggered = message;
  deadchatBroadcast(`A <span class='name'>Curse of Madness</span> has stricken the station, shattering their minds with the awful secret: "<span class='big hypnophrase'>${escapeHtml(message)}</span>"`);
  for (const p of world.players) {
    const H = p.mob;
    if (!(H instanceof Human) || H.stat === Stat.Dead) continue;
    const T = H.getTurf();
    if (T && !world.levelsWithTrait("station").some((l) => l.z === T.z)) continue;
    if (antiMagicCheck(H, true, false, true)) {
      H.toChat("<span class='notice'>You have a strange feeling for a moment, but then it passes.</span>");
      continue;
    }
    giveMadness(H, message);
  }
}
/** GLOB.curse_of_madness_triggered: the message latejoiners are given too */
export let curseOfMadnessTriggered: string | false = false;
/** give_madness() */
export function giveMadness(H: Human, message: string) {
  playSoundLocal(H, null, "sound/magic/curse.ogg", 40, true);
  H.toChat(`<span class='reallybig hypnophrase'>${escapeHtml(message)}</span>`);
  H.toChat("<span class='warning'>Your mind shatters!</span>");
  const r = rand(1, 10);
  if (r <= 3) {
    gainTraumaType(H, "/datum/brain_trauma/mild", 3);
    gainTraumaType(H, "/datum/brain_trauma/mild", 3);
  } else if (r <= 6) gainTraumaType(H, "/datum/brain_trauma/severe", 3);
  else if (r <= 8) gainTraumaType(H, "/datum/brain_trauma/magic", 3);
  else gainTraumaType(H, "/datum/brain_trauma/special", 3);
}
world.events.on("latejoin", (H: Human) => {
  if (curseOfMadnessTriggered) giveMadness(H, curseOfMadnessTriggered);
});
/** summonevents(): wizard events only, and more often each time */
export function summonEvents() {
  world.events.emit("summonEvents");
}


/** mind.make_Wizard(): the wizard role, off to the lair */
export function makeWizard(h: Human) {
  if (isWizard(h)) return null;
  return mindOf(h).addAntagDatum(new Wizard());
}
// The Die of Fate's 20
world.events.on("makeWizard", (h: Human) => void makeWizard(h));

// mind_transfer: a wizard's mind resists the swap
mindswapResistantRoles.push(Wizard);
registerAntag(Wizard, AcademyTeacher);
// The traitor panel's prototypes: DM makes them with a bare new, so without the constructors' arguments
registerAntagPrototype(() => new Apprentice(null as never));
registerAntagPrototype(() => new Imposter(null as never));
registerAntagPrototype(() => new Survivalist(null as never));

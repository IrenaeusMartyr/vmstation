// modules/antagonists/cult/cult.dm and the cult procs of gamemodes/cult/cult.dm: the cultist and master datums, the
// cult team with its sacrifice and summoning objectives, and the red eyes and halos of a cult too large to hide.
import { MobLayer, overlayLayer } from "../mobs/mob_layers";
import { type TimerId } from "../../engine/datum";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import type { Area } from "../../engine/area";
import { BLOODCULT_EYE, Carbon, Human, INITIAL_EYE_COLOR } from "../mobs/human";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { Bot } from "../mobs/bots/bot";
import { Storage, equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { AntagDatum, AntagTeam, allAntags, printPlayerList, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud, setAntagHud } from "./antag_hud";
import { Objective } from "./objective";
import { SpecialRole } from "./roles";
import { cultHooks } from "./constructs";
import { isServant } from "./clockcult";
import { BloodMagic } from "./cult_magic";
import { CultComm, MasterVote, FinalReckoning, MasterCultMark, MasterPulse } from "./cult_comms";
import { addImage, removeImage, type ViewerImage } from "../hallucination";
import { flatHumanIcon, type FlatLayer } from "../preferences";
import { JOBS } from "../jobs";
import { mindswapResistantRoles } from "../spells/wizard_spells";
import { messageAdmins, messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { englishList, pick, pTheir, pTheyve } from "../util";
import { isStationLevel } from "../levels";
import { SSticker } from "../ticker";
import { DNA_EYE_COLOR_BLOCK, getDNA, hasDNA } from "../genetics/dna";
import { applyStatus, removeStatus } from "../status_effects";
import { mindOf, type Mind } from "../mind";

/** SUMMON_POSSIBILITIES: how many places the summoning can happen */
const SUMMON_POSSIBILITIES = 3;
/** CULT_RISEN: the share of the living a cult needs before its eyes glow */
const CULT_RISEN = 0.2;
/** CULT_ASCENDENT: the share before its halos show */
const CULT_ASCENDENT = 0.4;
const CLOWN_MUTATION = "/datum/mutation/human/clumsy";
const e = escapeHtml;

/** A living mob's faction list, on the mobs that have one */
type Factioned = Living & { faction?: string[] };

/** iscultist() */
export function isCultist(M: Mob | null | undefined): boolean {
  return M instanceof Living && !!M.mind?.hasAntagDatum(Cultist);
}

/** The cult team a cultist's datum belongs to */
export function cultTeamOf(M: Mob | null | undefined): CultTeam | null {
  return M?.mind?.hasAntagDatum(Cultist)?.cultTeam ?? null;
}

/** is_convertable_to_cult() */
export function isConvertableToCult(M: Mob | null | undefined, specificCult: CultTeam | null = null): boolean {
  if (!(M instanceof Living)) return false;
  if (!M.mind) return false;
  if (M instanceof Human && M.mind.isHoly) return false;
  if (specificCult?.isSacrificeTarget(M.mind)) return false;
  if (M.mind.enslavedTo && !isCultist(M.mind.enslavedTo)) return false;
  if (M.mind.unconvertable) return false;
  // Machines, the mindshielded, the braindead and Ratvar's servants
  return !(M.hasTrait(Trait.Mindshield) || M instanceof Silicon || M instanceof Bot || M.isType("/mob/living/simple_animal/drone") || isServant(M) || !M.client);
}

/** SSticker.mode.add_cultist(): a cultist datum, optionally knocking the convert out */
export function addCultist(cultMind: Mind | null, stun = false, equip = false, cultTeam: CultTeam | null = null): boolean {
  if (!cultMind) return false;
  const newCultist = new Cultist();
  newCultist.giveEquipment = equip;
  if (!cultMind.addAntagDatum(newCultist, cultTeam)) return false;
  if (stun && cultMind.current instanceof Living) cultMind.current.unconscious(10000);
  return true;
}

/** SSticker.mode.remove_cultist() */
export function removeCultist(cultMind: Mind | null, silent = false, stun = false): boolean {
  if (!cultMind?.current) return false;
  const cultDatum = cultMind.hasAntagDatum(Cultist);
  if (!cultDatum) return false;
  cultDatum.silent = silent;
  cultDatum.onRemoval();
  if (stun && cultMind.current instanceof Living) cultMind.current.unconscious(10000);
  return true;
}

/** /datum/objective/sacrifice */
export class SacrificeObjective extends Objective {
  override name = "sacrifice";
  sacced = false;
  /** The target in their job's outfit, for the blood sense */
  sacImage: FlatLayer[] | null = null;

  override checkCompletion(): boolean {
    return this.sacced || this.completed;
  }

  override updateExplanationText(): void {
    // The target is a mind, so its pronoun is the datum's "it"
    if (this.target) this.explanationText = `Sacrifice ${this.target.name}, the ${this.target.assignedRole} via invoking a Sacrifice rune with it on it and three acolytes around it.`;
    else this.explanationText = "The veil has already been weakened here, proceed to the final objective.";
  }
}

/** /datum/objective/eldergod */
export class EldergodObjective extends Objective {
  override name = "eldergod";
  summoned = false;
  /** Where the veil is weak enough for the summoning */
  readonly summonSpots: Area[] = [];

  constructor() {
    super();
    const areas = [...world.areas.values()];
    let sanity = 0;
    while (this.summonSpots.length < SUMMON_POSSIBILITIES && sanity < 100) {
      const candidates = areas.filter((A) => !this.summonSpots.includes(A));
      const summon = candidates.length ? pick(candidates) : null;
      const z = summon?.turfs[0]?.z ?? 0;
      if (summon && isStationLevel(z) && summon.validTerritory) this.summonSpots.push(summon);
      sanity++;
    }
    this.updateExplanationText();
  }

  override updateExplanationText(): void {
    this.explanationText = `Summon Nar'Sie by invoking the rune 'Summon Nar'Sie'. <b>The summoning can only be accomplished in ${englishList(this.summonSpots.map((A) => A.name))} - where the veil is weak enough for the ritual to begin.</b>`;
  }

  override checkCompletion(): boolean {
    return this.summoned || this.completed;
  }
}

/** The halo an ascendent cultist wears (overlays_standing[HALO_LAYER]) */
const halos = new WeakMap<Human, string>();

/** Back to the starting eyes, and no halo: what leaving the cult or its mastery does to a human */
function clearCultLook(current: Mob): void {
  if (!(current instanceof Human)) return;
  current.eyeColor = INITIAL_EYE_COLOR;
  if (hasDNA(current)) getDNA(current).updateUiBlock(DNA_EYE_COLOR_BLOCK);
  current.traits.delete(Trait.CultEyes);
  halos.delete(current);
  current.updateIcon();
}

/** /datum/team/cult */
export class CultTeam extends AntagTeam {
  override type = "/datum/team/cult";
  override name = "Cult";
  bloodTarget: Atom | null = null;
  bloodTargetImage: ViewerImage | null = null;
  bloodTargetResetTimer: TimerId | null = null;
  cultVoteCalled = false;
  cultMaster: Living | null = null;
  reckoningComplete = false;
  cultRisen = false;
  cultAscendent = false;

  /** is_sacrifice_target() */
  isSacrificeTarget(mind: Mind): boolean {
    return this.objectives.some((O) => O instanceof SacrificeObjective && O.target === mind);
  }

  /** check_size(): eyes glow at a fifth of the living, halos at two fifths */
  checkSize(): void {
    if (this.cultAscendent) return;
    let alive = 0;
    let cultplayers = 0;
    for (const p of world.players) {
      const M = p.mob;
      if (!M || M.stat === Stat.Dead) continue;
      if (isCultist(M)) ++cultplayers;
      else ++alive;
    }
    // Division by zero runtimes here in the original
    if (!alive) return;
    const ratio = cultplayers / alive;
    if (ratio > CULT_RISEN && !this.cultRisen) {
      for (const B of this.members) {
        const current = B.current;
        if (!current) continue;
        current.client?.sendSound({ file: "sound/hallucinations/i_see_you2.ogg", volume: 100 });
        current.toChat("<span class='cultlarge'>The veil weakens as your cult grows, your eyes begin to glow...</span>");
        this.addTimer(() => this.rise(current), 20000);
      }
      this.cultRisen = true;
    }
    if (ratio > CULT_ASCENDENT && !this.cultAscendent) {
      for (const B of this.members) {
        const current = B.current;
        if (!current) continue;
        current.client?.sendSound({ file: "sound/hallucinations/im_here1.ogg", volume: 100 });
        current.toChat("<span class='cultlarge'>Your cult is ascendent and the red harvest approaches - you cannot hide your true nature for much longer!!");
        this.addTimer(() => this.ascend(current), 20000);
      }
      this.cultAscendent = true;
    }
  }

  /** rise(): the red eyes */
  rise(cultist: Mob): void {
    if (!(cultist instanceof Human)) return;
    cultist.eyeColor = BLOODCULT_EYE;
    if (hasDNA(cultist)) getDNA(cultist).updateUiBlock(DNA_EYE_COLOR_BLOCK);
    cultist.traits.add(Trait.CultEyes);
    cultist.updateIcon();
  }

  /** ascend(): the halo */
  ascend(cultist: Mob): void {
    if (!(cultist instanceof Human)) return;
    const T = cultist.getTurf();
    if (T) world.spawn("/obj/effect/temp_visual/cult/sparks", T, { dir: cultist.dir });
    halos.set(cultist, pick(["halo1", "halo2", "halo3", "halo4", "halo5", "halo6"]));
    cultist.updateIcon();
  }

  /** setup_objectives(): a sacrifice nobody can convert if there is one, anybody if not, then the summoning */
  setupObjectives(): void {
    const sacObjective = new SacrificeObjective();
    sacObjective.team = this;
    const humans = [...world.players].map((p) => p.mob).filter((m): m is Human => m instanceof Human);
    let targetCandidates = humans.filter((player) => player.mind && !player.mind.hasAntagDatum(Cultist) && !isConvertableToCult(player) && player.stat !== Stat.Dead).map((p) => p.mind!);
    if (!targetCandidates.length) {
      messageAdmins("Cult Sacrifice: Could not find unconvertible target, checking for convertible target.");
      targetCandidates = humans.filter((player) => player.mind && !player.mind.hasAntagDatum(Cultist) && player.stat !== Stat.Dead).map((p) => p.mind!);
    }
    if (targetCandidates.length) {
      sacObjective.target = pick(targetCandidates);
      sacObjective.updateExplanationText();
      const sacjob = JOBS.get(sacObjective.target.assignedRole ?? "") ?? null;
      const sacface = sacObjective.target.current?.client?.prefs ?? null;
      sacObjective.sacImage = flatHumanIcon(sacjob, sacface);
      this.objectives.push(sacObjective);
    } else messageAdmins("Cult Sacrifice: Could not find unconvertible or convertible target. WELP!");
    const summonObjective = new EldergodObjective();
    summonObjective.team = this;
    this.objectives.push(summonObjective);
  }

  /** check_cult_victory() */
  checkCultVictory(): boolean {
    return this.objectives.every((O) => O.checkCompletion());
  }

  override roundendReport(): string {
    const parts: string[] = [];
    if (this.checkCultVictory()) parts.push("<span class='greentext big'>The cult has succeeded! Nar'Sie has snuffed out another torch in the void!</span>");
    else parts.push("<span class='redtext big'>The staff managed to stop the cult! Dark words and heresy are no match for Nanotrasen's finest!</span>");
    if (this.objectives.length) {
      parts.push("<b>The cultists' objectives were:</b>");
      this.objectives.forEach((objective, i) => {
        parts.push(`<b>Objective #${i + 1}</b>: ${objective.explanationText} ${objective.checkCompletion() ? "<span class='greentext'>Success!</span>" : "<span class='redtext'>Fail.</span>"}`);
      });
    }
    if (this.members.length) {
      parts.push("<span class='header'>The cultists were:</span>");
      parts.push(printPlayerList(this.members));
    }
    return `<div class='panel redborder'>${parts.join("<br>")}</div>`;
  }

  override isGamemodeHero(): boolean {
    return SSticker.mode?.name === "cult";
  }

  /** The team's sacrifice objective, if it has one */
  sacrificeObjective(): SacrificeObjective | null {
    return this.objectives.find((O): O is SacrificeObjective => O instanceof SacrificeObjective) ?? null;
  }

  /** The team's summoning objective */
  summonObjective(): EldergodObjective | null {
    return this.objectives.find((O): O is EldergodObjective => O instanceof EldergodObjective) ?? null;
  }
}

/** /datum/antagonist/cult */
export class Cultist extends AntagDatum {
  override type = "/datum/antagonist/cult";
  override name = "Cultist";
  override roundendCategory = "cultists";
  override jobRank = SpecialRole.Cultist;
  override roleColor = "#960000";
  protected override antagMoodlet = "cult";
  protected readonly communion = new CultComm();
  protected readonly vote = new MasterVote();
  protected readonly magic = new BloodMagic();
  /** Joins whether or not the mind could be converted */
  ignoreImplant = false;
  giveEquipment = false;
  cultTeam: CultTeam | null = null;

  override getTeam(): CultTeam | null {
    return this.cultTeam;
  }

  /** create_team(): the one cult there is, or a new one with its objectives */
  override createTeam(newTeam: AntagTeam | null): void {
    if (!newTeam) {
      // Admin buttons can only make the one cult
      for (const H of allAntags) {
        if (!(H instanceof Cultist) || !H.owner) continue;
        if (H.cultTeam) {
          this.cultTeam = H.cultTeam;
          return;
        }
      }
      this.cultTeam = new CultTeam();
      this.cultTeam.setupObjectives();
      return;
    }
    this.cultTeam = newTeam as CultTeam;
  }

  /** add_objectives() */
  addObjectives(): void {
    for (const O of this.cultTeam?.objectives ?? []) if (!this.objectives.includes(O)) this.objectives.push(O);
  }

  override canBeOwned(newOwner: Mind): boolean {
    if (!super.canBeOwned(newOwner)) return false;
    return this.ignoreImplant || isConvertableToCult(newOwner.current, this.cultTeam);
  }

  override greet(): void {
    const current = this.owner?.current;
    current?.toChat("<span class='userdanger'>You are a member of the cult!</span>");
    current?.client?.playSoundLocal({ file: "sound/ambience/antag/bloodcult.ogg", volume: 100 });
    this.owner?.announceObjectives();
  }

  override onGain(): void {
    super.onGain();
    const owner = this.owner!;
    const current = owner.current!;
    this.addObjectives();
    if (this.giveEquipment) this.equipCultist(true);
    SSticker.mode?.cult.push(owner);
    joinAntagHud(AntagHudKind.Cult, current, "cult");
    log(LogCategory.Attack, `${keyName(current)} has been converted to the cult of Nar'Sie!`);
    const team = this.cultTeam!;
    if (team.bloodTarget && team.bloodTargetImage && current.client) addImage(current, team.bloodTargetImage);
  }

  /** equip_cultist(): the dagger, and ten sheets of runed metal; how many were handed over */
  equipCultist(metal = true): number {
    const owner = this.owner!;
    const H = owner.current;
    if (!(H instanceof Carbon)) return 0;
    if (owner.assignedRole === "Clown") {
      H.toChat("Your training has allowed you to overcome your clownish nature, allowing you to wield weapons without harming yourself.");
      if (hasDNA(H)) getDNA(H).removeMutation(CLOWN_MUTATION);
    }
    let given = this.cultGiveItem("/obj/item/melee/cultblade/dagger", H);
    if (metal) given += this.cultGiveItem("/obj/item/stack/sheet/runed_metal/ten", H);
    H.toChat("These will help you start the cult on this station. Use them well, and remember - you are not the only one.</span>");
    return given;
  }

  /** cult_give_item(): into the backpack or a pocket, or lost */
  private cultGiveItem(itemPath: string, mob: Carbon): number {
    const T = world.spawn<Item>(itemPath, mob);
    const itemName = T.name;
    const where = mob instanceof Human ? equipInOneOfSlots(mob, T, [["backpack", SLOT_IN_BACKPACK], ["left pocket", "l_store"], ["right pocket", "r_store"]]) : null;
    if (!where) {
      if (!T.destroyed) T.qdel();
      mob.toChat(`<span class='userdanger'>Unfortunately, you weren't able to get a ${e(itemName)}. This is very bad and you should adminhelp immediately (press F1).</span>`);
      return 0;
    }
    mob.toChat(`<span class='danger'>You have a ${e(itemName)} in your ${where}.</span>`);
    if (where === "backpack" && mob instanceof Human && mob.slots.back instanceof Storage) mob.slots.back.openStorage(mob);
    return 1;
  }

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    const current = (mobOverride ?? this.owner?.current) as Factioned | null;
    if (!current) return;
    if (current.faction && !current.faction.includes("cult")) current.faction.push("cult");
    current.grantLanguage("narsie");
    const team = this.cultTeam!;
    if (!team.cultMaster) this.vote.grant(current);
    this.communion.grant(current);
    if (current instanceof Human) this.magic.grant(current);
    current.throwAlert("bloodsense", "/obj/screen/alert/bloodsense");
    if (team.cultRisen) {
      team.rise(current);
      if (team.cultAscendent) team.ascend(current);
    }
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    const current = (mobOverride ?? this.owner?.current) as Factioned | null;
    if (!current) return;
    if (current.faction?.includes("cult")) current.faction.splice(current.faction.indexOf("cult"), 1);
    current.removeLanguage("narsie");
    this.vote.remove(current);
    this.communion.remove(current);
    this.magic.remove(current);
    current.clearAlert("bloodsense");
    clearCultLook(current);
  }

  override onRemoval(): void {
    const owner = this.owner!;
    const current = owner.current!;
    const cult = SSticker.mode?.cult;
    if (cult?.includes(owner)) cult.splice(cult.indexOf(owner), 1);
    leaveAntagHud(AntagHudKind.Cult, current);
    if (!this.silent) {
      current.visibleMessage(`<span class='deconversion_message'>${e(current.name)} looks like ${pTheyve(current)} just reverted to ${pTheir(current)} old faith!</span>`, undefined, undefined, current);
      current.toChat("<span class='userdanger'>An unfamiliar white light flashes through your mind, cleansing the taint of the Geometer and all your memories as her servant.</span>");
      log(LogCategory.Attack, `${keyName(current)} has renounced the cult of Nar'Sie!`);
    }
    const team = this.cultTeam;
    if (team?.bloodTarget && team.bloodTargetImage && current.client) removeImage(current, team.bloodTargetImage);
    super.onRemoval();
  }

  override adminAdd(newOwner: Mind, admin: Mob): void {
    this.giveEquipment = false;
    newOwner.addAntagDatum(this);
    messageAdminsHtml(`${e(keyName(admin))} has cult'ed ${e(keyName(newOwner.current))}.`);
    log(LogCategory.Admin, `${keyName(admin)} has cult'ed ${keyName(newOwner.current)}.`);
  }

  override adminRemove(user: Mob | null): void {
    messageAdminsHtml(`${e(keyName(user))} has decult'ed ${e(keyName(this.owner?.current))}.`);
    log(LogCategory.Admin, `${keyName(user)} has decult'ed ${keyName(this.owner?.current)}.`);
    removeCultist(this.owner, true);
  }

  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    commands.set("Dagger", (admin) => this.adminGiveDagger(admin));
    commands.set("Dagger and Metal", (admin) => this.adminGiveMetal(admin));
    commands.set("Remove Dagger and Metal", () => this.adminTakeAll());
    return commands;
  }

  private adminGiveDagger(admin: Mob): void {
    if (!this.equipCultist(false)) admin.toChat("<span class='danger'>Spawning dagger failed!</span>");
  }

  private adminGiveMetal(admin: Mob): void {
    if (!this.equipCultist(true)) admin.toChat("<span class='danger'>Spawning runed metal failed!</span>");
  }

  private adminTakeAll(): void {
    const current = this.owner?.current;
    if (!current) return;
    for (const o of current.getAllContents()) if (o.isType("/obj/item/melee/cultblade/dagger") || o.isType("/obj/item/stack/sheet/runed_metal")) o.qdel();
  }

  override destroy(): void {
    this.communion.destroy();
    this.vote.destroy();
    super.destroy();
  }
}

/** /datum/antagonist/cult/master */
export class CultMaster extends Cultist {
  override type = "/datum/antagonist/cult/master";
  override ignoreImplant = true;
  private readonly reckoning = new FinalReckoning();
  private readonly bloodmark = new MasterCultMark();
  private readonly throwing = new MasterPulse();

  override onGain(): void {
    super.onGain();
    setAntagHud(this.owner!.current, "cultmaster");
  }

  override greet(): void {
    const current = this.owner?.current;
    current?.toChat("<span class='cultlarge'>You are the cult's Master</span>. As the cult's Master, you have a unique title and loud voice when communicating, are capable of marking targets, such as a location or a noncultist, to direct the cult to them, and, finally, you are capable of summoning the entire living cult to your location <b><i>once</i></b>.");
    current?.toChat("Use these abilities to direct the cult to victory at any cost.");
  }

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    super.applyInnateEffects(mobOverride);
    const current = mobOverride ?? this.owner?.current;
    if (!(current instanceof Living)) return;
    const team = this.cultTeam!;
    if (!team.reckoningComplete) this.reckoning.grant(current);
    this.bloodmark.grant(current);
    this.throwing.grant(current);
    current.updateHud();
    applyStatus(current, "cult_master");
    if (team.cultRisen) {
      team.rise(current);
      if (team.cultAscendent) team.ascend(current);
    }
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    super.removeInnateEffects(mobOverride);
    const current = mobOverride ?? this.owner?.current;
    if (!(current instanceof Living)) return;
    this.reckoning.remove(current);
    this.bloodmark.remove(current);
    this.throwing.remove(current);
    current.updateHud();
    removeStatus(current, "cult_master");
    clearCultLook(current);
  }

  override destroy(): void {
    this.reckoning.destroy();
    this.bloodmark.destroy();
    this.throwing.destroy();
    super.destroy();
  }
}

/** mind.make_Cultist(): the admins' cultist, equipped and told what it saw */
export function mindMakeCultist(mind: Mind): void {
  if (mind.hasAntagDatum(Cultist)) return;
  addCultist(mind, false, true);
  mind.specialRole = SpecialRole.Cultist;
  mind.current?.toChat("<font color=\"purple\"><b><i>You catch a glimpse of the Realm of Nar'Sie, The Geometer of Blood. You now see how flimsy your world is, you see that it should be open to the knowledge of Nar'Sie.</b></i></font>");
  mind.current?.toChat("<font color=\"purple\"><b><i>Assist your new brethren in their dark dealings. Their goal is yours, and yours is theirs. You serve the Dark One above all else. Bring It back.</b></i></font>");
}

/** The cult's way in for anything that isn't a rune: the convert's mind joins whichever cult there is */
export function makeCultist(L: Living): boolean {
  return addCultist(mindOf(L));
}

// The halo, in place of overlays_standing[HALO_LAYER]
world.events.on("humanOverlays", (h: Human, out: Overlay[]) => {
  const halo = halos.get(h);
  if (halo) out.push({ icon: "icons/effects/32x64", state: halo, layer: overlayLayer(MobLayer.Halo) });
});

// Soulstones and constructs ask through these, as they come before the cult in the load order
cultHooks.isCultist = isCultist;
cultHooks.makeCultist = (m) => void makeCultist(m);
cultHooks.isSacrificeTarget = (victim, user) => !!victim.mind && !!cultTeamOf(user)?.isSacrificeTarget(victim.mind);
cultHooks.narsieSummoned = (m) => !!cultTeamOf(m)?.summonObjective()?.checkCompletion();
cultHooks.bloodTarget = (m) => cultTeamOf(m)?.bloodTarget ?? null;

// mind_transfer: a cultist's mind resists the swap
mindswapResistantRoles.push(Cultist);
registerAntag(Cultist, CultMaster);

// enslave_mind_to_creator(): a cultist's creation is of the cult
world.events.on("mindEnslaved", (mind: Mind, creator: Mob) => {
  if (isCultist(creator)) addCultist(mind);
});

// remove_antag_for_borging() (game_mode.dm): the brain going into a cyborg leaves the cult first
world.events.on("removeAntagForBorging", (mob: Mob) => {
  if (mob.mind) removeCultist(mob.mind, false, false);
});

/** /mob/living/silicon/Login(): a cultist who becomes a silicon is purged of it */
world.events.on("mobLogin", (mob: Mob) => {
  if (mob instanceof Silicon) removeCultist(mob.mind, false, false);
});

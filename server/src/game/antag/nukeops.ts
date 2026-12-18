// Nuclear operatives + the nuke. Ported from modules/antagonists/nukeop + game/machinery/nuclearbomb.dm
// ops spawn at the syndicate base with the infiltrator shuttle, the station has the disk. You know the drill
import { world } from "../../engine/world";
import { paperFromHtml } from "../items/paperwork";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Human, randomName } from "../mobs/human";
import { Living } from "../mobs/living";
import { fullyReplaceCharacterName } from "../mobs/naming";
import { AntagDatum, AntagTeam, HijackStance, adminListingLink, allAntags, allTeams, printPlayerList, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { NuclearObjective } from "./objective";
import { SpecialRole } from "./roles";
import { equipOutfit, landmarks, registerPostEquip } from "../jobs";
import { findSyndicateUplink, spawnUplinkDevice } from "../uplink/uplink";
import { purchaseLogOf } from "../uplink/purchase_log";
import { setNuclearTeamSource, type DiscountTeam, type UplinkCategory } from "../uplink/uplink_items";
import { SSshuttle, ShuttleMode } from "../shuttle/emergency";
import { SSticker } from "../ticker";
import { joinedPlayerCount } from "../gamemodes/game_mode";
import { isCentcomLevel, isStationLevel, onSyndieBase } from "../levels";
import { onCentCom } from "../shuttle/emergency";
import { messageAdmins, security, setSecurityLevel, type SecLevel } from "../announce";
import { Radio } from "../radio";
import { FREQ_SYNDICATE } from "../communications";
import { Implant } from "../items/implants";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { getDNA, hasDNA } from "../genetics/dna";
import { prompts } from "../input";
import { stationName, syndicateName } from "../station_name";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { capitalize, pick, prob, pTheyre, rand } from "../util";
import { rejectBadName } from "../mobs/naming";
import type { Player } from "../../net/player";
import { Cyborg } from "../mobs/silicon";
import { MMI } from "../silicon/mmi";
import { pollGhostCandidates } from "../ghost_poll";
import { playCinematic } from "../cinematic";
import { applyPrefsToHuman } from "../preferences";
import { doSparks } from "../effects/effects";
import { namesFile } from "../strings";
import type { Mind } from "../mind";
import { SSobj } from "../../controllers/subsystems";
import type { Countdown } from "../effects/countdown";
import { FoamSpread } from "../effects/foam";
import { explosion } from "../explosion";
import { TESLA_MACHINE_EXPLOSIVE } from "../../engine/obj";
import { ReagentDispenserTank } from "../reagents/machines";
import { Reagents } from "../reagents/holder";
import { SSevents, eventWeight, setEventWeight } from "../events/events";
import { addStationLoving, stationLovingOf } from "../components/stationloving";
import { NukePinpointerMode, nukePinpointerHooks, switchNukePinpointers } from "../items/gear";
import { NukeCore, NukeCoreContainer } from "../items/theft_tools";
import { Observer } from "../mobs/observer";
import { addFingerprint } from "../forensics";
import type { Overlay } from "@vmstation/shared";
import { playSoundLocal, soundToPlayingPlayers } from "../../engine/sound";

/** What the station's state report needs from the last detonation */
export const nukeState = { detonated: false, onStation: false };

/** The nuclear mode's team (SSticker.mode.nuke_team), when the round is a nuclear one */
export const nuclearRound: { team: NuclearTeam | null } = { team: null };

/** The r_code a bomb starts with, before a team or an admin gives it a real one */
export const NUKE_CODE_UNSET = "ADMIN";

/** Where a detonation was, relative to the station (NUKE_NEAR_MISS and the rest); 0 is on the station */
export enum NukeOffStation {
  OnStation = 0,
  NearMiss = 1,
  MissStation = 2,
  SyndicateBase = 3,
}

/** The outcome of a nuclear round, decided by get_result() */
export enum NukeResult {
  Fluke = "fluke",
  NukeWin = "nuke_win",
  NoSurvivors = "no_survivors",
  WrongStation = "wrong_station",
  WrongStationDead = "wrong_station_dead",
  CrewWinSyndiesDead = "crew_win_syndies_dead",
  CrewWin = "crew_win",
  DiskLost = "disk_lost",
  DiskStolen = "disk_stolen",
}

/** random_nukecode() */
export function randomNukecode(): string {
  return String(rand(0, 99999)).padStart(5, "0");
}

/** The assigned and special roles operatives are given */
export enum OperativeRole {
  Nuclear = "Nuclear Operative",
  Clown = "Clown Operative",
  Lone = "Lone Operative",
}

/** GLOB.nukeop_start */
export function nukeopStart(): Turf[] {
  return landmarks("/obj/effect/landmark/start/nukeop").flatMap((l) => l.getTurf() ?? []);
}

/** GLOB.nukeop_leader_start */
function nukeopLeaderStart(): Turf[] {
  return landmarks("/obj/effect/landmark/start/nukeop_leader").flatMap((l) => l.getTurf() ?? []);
}

/** /datum/antagonist/nukeop */
export class NukeOp extends AntagDatum {
  override type = "/datum/antagonist/nukeop";
  override name = "Nuclear Operative";
  override roundendCategory = "syndicate operatives";
  override jobRank = SpecialRole.Operative;
  protected override antagMoodlet = "focused";
  override canHijack = HijackStance.Hijacker;
  nukeTeam: NuclearTeam | null = null;
  /** If not given a team, join an existing one unless this is set */
  protected alwaysNewTeam = false;
  /** Whether the operative is moved to the base's spawn points */
  sendToSpawnpoint = true;
  nukeopOutfit: string | null = "/datum/outfit/syndicate";

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Ops, mobOverride ?? this.owner?.current ?? null, "synd");
    if (this.owner) this.owner.traits.add(Trait.DiskVerifier);
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Ops, mobOverride ?? this.owner?.current ?? null);
    if (this.owner) this.owner.traits.delete(Trait.DiskVerifier);
  }

  /** equip_op(): human, in the team's gear */
  equipOp(): boolean {
    const H = this.current;
    if (!(H instanceof Human)) return false;
    // None when the datum comes from enslaving a mind, as with golems
    if (!this.nukeopOutfit) return false;
    // Plasmamen burn up otherwise, and lizards are vulnerable to asimov AIs
    H.setSpecies("human");
    equipOutfit(H, this.nukeopOutfit);
    return true;
  }

  override greet(): void {
    if (this.current) playSoundLocal(this.current, this.current.getTurf(), "sound/ambience/antag/ops.ogg", 100);
    this.current?.toChat(`<span class='notice'>You are a ${escapeHtml(this.nukeTeam?.syndicateName ?? "syndicate")} agent!</span>`);
    this.owner?.announceObjectives();
  }

  override onGain(): void {
    this.giveAlias();
    this.forgeObjectives();
    super.onGain();
    this.equipOp();
    this.memorizeCode();
    if (this.sendToSpawnpoint) {
      this.moveToSpawnpoint();
      // Extra telecrystals for those who start in the base, unlike the lone operative
      const extraTc = Math.ceil(joinedPlayerCount() / 5 / 5) * 5;
      const U = this.owner ? findSyndicateUplink(this.owner) : null;
      if (U) U.telecrystals += extraTc;
    }
  }

  override getTeam(): NuclearTeam | null {
    return this.nukeTeam;
  }

  /** assign_nuke(): the team takes the syndicate bomb's code, or gives it one */
  protected assignNuke(): void {
    const team = this.nukeTeam;
    if (!team || team.trackedNuke) return;
    team.memorizedCode = randomNukecode();
    const nuke = [...world.instancesOf(Nuke)].find((N) => N.isType("/obj/machinery/nuclearbomb/syndicate"));
    if (!nuke) {
      log(LogCategory.Game, "Syndicate nuke not found during nuke team creation.");
      team.memorizedCode = null;
      return;
    }
    team.trackedNuke = nuke;
    // Already set by admins or something else otherwise
    if (nuke.rCode === NUKE_CODE_UNSET) nuke.rCode = team.memorizedCode;
    else team.memorizedCode = nuke.rCode;
    for (const beernuke of world.instancesOf(Nuke)) if (beernuke.isType("/obj/machinery/nuclearbomb/beer")) beernuke.rCode = team.memorizedCode;
  }

  /** give_alias(): a name in the family */
  protected giveAlias(): void {
    const team = this.nukeTeam;
    const current = this.current;
    if (!team?.syndicateName || !current) return;
    // Reinforcements get a real name
    if (current instanceof Human) fullyReplaceCharacterName(current, current.realName, randomName(current.gender, team.syndicateName));
    else current.realName = `${team.syndicateName} Operative #${team.members.indexOf(this.owner!) + 1}`;
  }

  /** memorize_code() */
  protected memorizeCode(): void {
    const team = this.nukeTeam;
    if (team?.trackedNuke && team.memorizedCode) {
      this.antagMemory += `<B>${escapeHtml(team.trackedNuke.name)} Code</B>: ${team.memorizedCode}<br>`;
      this.current?.toChat(`The nuclear authorization code is: <B>${team.memorizedCode}</B>`);
    } else this.current?.toChat("Unfortunately the syndicate was unable to provide you with nuclear authorization code.");
  }

  /** forge_objectives() */
  private forgeObjectives(): void {
    for (const O of this.nukeTeam?.objectives ?? []) if (!this.objectives.includes(O)) this.objectives.push(O);
  }

  /** move_to_spawnpoint() */
  protected moveToSpawnpoint(): void {
    const starts = nukeopStart();
    const current = this.current;
    if (!current || !starts.length) return;
    const teamNumber = this.nukeTeam && this.owner ? this.nukeTeam.members.indexOf(this.owner) + 1 : 1;
    current.forceMove(starts[(teamNumber - 1) % starts.length]);
  }

  override createTeam(team: AntagTeam | null): void {
    if (team instanceof NuclearTeam) {
      this.nukeTeam = team;
      return;
    }
    if (!this.alwaysNewTeam) {
      for (const N of allAntags) {
        if (N instanceof NukeOp && N.owner && N.nukeTeam) {
          this.nukeTeam = N.nukeTeam;
          return;
        }
      }
    }
    this.nukeTeam = new NuclearTeam();
    this.nukeTeam.updateObjectives();
    this.assignNuke();
  }

  override adminAdd(newOwner: Mind, admin: Mob): void {
    newOwner.assignedRole = SpecialRole.Syndicate;
    newOwner.addAntagDatum(this);
    messageAdmins(`${admin.userkey} has nuke op'ed ${newOwner.userkey}.`);
    log(LogCategory.Admin, `${admin.userkey} has nuke op'ed ${newOwner.userkey}.`);
  }

  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    commands.set("Send to base", () => this.adminSendToBase());
    commands.set("Tell code", (admin) => this.adminTellCode(admin));
    return commands;
  }

  /** admin_send_to_base() */
  private adminSendToBase(): void {
    const starts = nukeopStart();
    if (starts.length) this.current?.forceMove(pick(starts));
  }

  /** admin_tell_code() */
  private adminTellCode(admin: Mob): void {
    const bomb = [...world.instancesOf(Nuke)].find((N) => N.rCode.length <= 5 && N.rCode !== NUKE_CODE_UNSET);
    if (!bomb) return void admin.toChat("<span class='danger'>No valid nuke found!</span>");
    this.antagMemory += `<B>Syndicate Nuclear Bomb Code</B>: ${bomb.rCode}<br>`;
    this.current?.toChat(`The nuclear authorization code is: <B>${bomb.rCode}</B>`);
  }
}

/** /datum/antagonist/nukeop/leader */
export class NukeOpLeader extends NukeOp {
  override type = "/datum/antagonist/nukeop/leader";
  override name = "Nuclear Operative Leader";
  override nukeopOutfit = "/datum/outfit/syndicate/leader";
  protected override alwaysNewTeam = true;
  protected title = "";

  protected override memorizeCode(): void {
    super.memorizeCode();
    const code = this.nukeTeam?.memorizedCode;
    if (!code) return;
    const H = this.current;
    const P = world.spawn<Item>("/obj/item/paper", H?.getTurf() ?? null);
    (P as Item & { info: string }).info = paperFromHtml(`The nuclear authorization code is: <b>${code}</b>`);
    P.name = "nuclear bomb code";
    if (H instanceof Human) {
      H.putInHands(P);
      H.updateIcon();
    }
  }

  protected override moveToSpawnpoint(): void {
    const starts = nukeopLeaderStart();
    if (starts.length) this.current?.forceMove(pick(starts));
  }

  protected override giveAlias(): void {
    this.title = pick(["Czar", "Boss", "Commander", "Chief", "Kingpin", "Director", "Overlord"]);
    this.applyTitle();
  }

  /** The real name give_alias() sets from the title */
  protected applyTitle(): void {
    const current = this.current;
    if (!current) return;
    current.realName = this.nukeTeam?.syndicateName ? `${this.nukeTeam.syndicateName} ${this.title}` : `Syndicate ${this.title}`;
  }

  override greet(): void {
    const current = this.current;
    if (current) playSoundLocal(current, current.getTurf(), "sound/ambience/antag/ops.ogg", 100);
    current?.toChat(`<B>You are the Syndicate ${escapeHtml(this.title)} for this mission. You are responsible for the distribution of telecrystals and your ID is the only one who can open the launch bay doors.</B>`);
    current?.toChat("<B>If you feel you are not up to this task, give your ID to another operative.</B>");
    current?.toChat("<B>In your hand you will find a special item capable of triggering a greater challenge for your team. Examine it carefully and consult with your fellow operatives before activating it.</B>");
    this.owner?.announceObjectives();
    this.addTimer(() => void this.nuketeamNameAssign(), 1);
  }

  /** nuketeam_name_assign() */
  private async nuketeamNameAssign(): Promise<void> {
    if (!this.nukeTeam) return;
    this.nukeTeam.renameTeam(await this.askName());
  }

  /** ask_name(): the family name the team goes by */
  private async askName(): Promise<string> {
    const randomname = pick(namesFile("last"));
    const current = this.current;
    const entered = current ? await prompts.text(current, "Name change", `You are the nuke operative ${this.title}. Please choose a last name for your family.`, 42) : null;
    return capitalize(rejectBadName(entered) ?? randomname);
  }
}

/** /datum/antagonist/nukeop/lone: one operative with the full kit, after the station's self-destruct */
export class LoneOperative extends NukeOp {
  override type = "/datum/antagonist/nukeop/lone";
  override name = "Lone Operative";
  protected override alwaysNewTeam = true;
  // The event puts them in place
  override sendToSpawnpoint = false;
  override nukeopOutfit = "/datum/outfit/syndicate/full";

  protected override assignNuke(): void {
    const team = this.nukeTeam;
    if (!team || team.trackedNuke) return;
    team.memorizedCode = randomNukecode();
    const nuke = [...world.instancesOf(Nuke)].find((N) => N.isType("/obj/machinery/nuclearbomb/selfdestruct"));
    if (!nuke) {
      log(LogCategory.Game, "Station self destruct not found during lone op team creation.");
      team.memorizedCode = null;
      return;
    }
    team.trackedNuke = nuke;
    if (nuke.rCode === NUKE_CODE_UNSET) nuke.rCode = team.memorizedCode;
    else team.memorizedCode = nuke.rCode;
  }
}

/** /datum/antagonist/nukeop/reinforcement */
export class NukeOpReinforcement extends NukeOp {
  override type = "/datum/antagonist/nukeop/reinforcement";
  override sendToSpawnpoint = false;
  override nukeopOutfit = "/datum/outfit/syndicate/no_crystals";
}

/** /datum/antagonist/nukeop/clownop */
export class ClownOperative extends NukeOp {
  override type = "/datum/antagonist/nukeop/clownop";
  override name = "Clown Operative";
  override roundendCategory = "clown operatives";
  override nukeopOutfit = "/datum/outfit/syndicate/clownop";

  override adminAdd(newOwner: Mind, admin: Mob): void {
    newOwner.assignedRole = OperativeRole.Clown;
    newOwner.addAntagDatum(this);
    messageAdmins(`${admin.userkey} has clown op'ed ${newOwner.userkey}.`);
    log(LogCategory.Admin, `${admin.userkey} has clown op'ed ${newOwner.userkey}.`);
  }
}

/** /datum/antagonist/nukeop/leader/clownop */
export class ClownOperativeLeader extends NukeOpLeader {
  override type = "/datum/antagonist/nukeop/leader/clownop";
  override name = "Clown Operative Leader";
  override roundendCategory = "clown operatives";
  override nukeopOutfit = "/datum/outfit/syndicate/clownop/leader";

  protected override giveAlias(): void {
    this.title = pick(["Head Honker", "Slipmaster", "Clown King", "Honkbearer"]);
    this.applyTitle();
  }
}

/** /datum/team/nuclear */
/** The team the nuclear uplinks share their discounts with */
setNuclearTeamSource(() => allTeams.find((T): T is NuclearTeam => T instanceof NuclearTeam) ?? null);

export class NuclearTeam extends AntagTeam implements DiscountTeam {
  /** team_discounts: every operative's uplink shows the same sale */
  teamDiscounts: Map<string, UplinkCategory> | null = null;
  syndicateName = syndicateName();
  trackedNuke: Nuke | null = null;
  memorizedCode: string | null = null;

  override antagListingName(): string {
    return this.syndicateName ? `${escapeHtml(this.syndicateName)} Syndicates` : "Syndicates";
  }

  /** The team, then where every nuclear disk is and who is carrying it */
  override antagListingEntry(): string {
    let diskReport = "<b>Nuclear Disk(s)</b><br><table cellspacing=5>";
    for (const N of world.atoms.values()) {
      if (!N.isType("/obj/item/disk/nuclear") || N.destroyed) continue;
      diskReport += `<tr><td>${escapeHtml(N.name)}, `;
      let diskLoc = N.loc;
      while (diskLoc && !diskLoc.isType("/turf")) {
        if (diskLoc instanceof Mob) diskReport += `carried by ${adminListingLink("pp", diskLoc.id, diskLoc.realName)} `;
        else if (diskLoc.isType("/obj")) diskReport += `in ${/^[aeiou]/i.test(diskLoc.name) ? "an" : "a"} ${escapeHtml(diskLoc.name)} `;
        diskLoc = diskLoc.loc;
      }
      const T = diskLoc as Turf | null;
      if (T) diskReport += `in ${escapeHtml(T.area?.name ?? "")} at (${T.x}, ${T.y}, ${T.z})`;
      diskReport += `</td><td>${adminListingLink("follow", N.id, "FLW")}</td></tr>`;
    }
    return `${super.antagListingEntry()}${diskReport}</table>`;
  }

  override isGamemodeHero(): boolean {
    return SSticker.mode?.name === "nuclear emergency";
  }

  /** update_objectives(): the core objective, destroying the station */
  updateObjectives(): void {
    const O = new NuclearObjective();
    O.team = this;
    this.objectives.push(O);
  }

  /** rename_team() */
  renameTeam(newName: string): void {
    this.syndicateName = newName;
    this.name = `${this.syndicateName} Team`;
    for (const syndMind of this.members) {
      const H = syndMind.current;
      if (H instanceof Human) fullyReplaceCharacterName(H, H.realName, randomName(H.gender, this.syndicateName));
    }
  }

  /** disk_rescued(): every disk where the crew can keep it */
  private diskRescued(): boolean {
    for (const D of world.instancesOf(Item)) {
      if (!D.isType("/obj/item/disk/nuclear") || D.isType("/obj/item/disk/nuclear/fake")) continue;
      const T = D.getTurf();
      // While the emergency shuttle is in transit the disk is only safe on it
      if (SSshuttle.mode === ShuttleMode.Escape) {
        if (!T || !SSshuttle.emergency?.turfs().includes(T)) return false;
      } else if (SSshuttle.mode === ShuttleMode.Endgame) {
        // Once it has escaped, the disk has to be at CentCom
        if (!T || !onCentCom(T)) return false;
      } else if (!T || !isStationLevel(T.z)) return false;
    }
    return true;
  }

  /** operatives_dead() */
  operativesDead(): boolean {
    return this.members.every((M) => !(M.current instanceof Human) || M.current.stat === Stat.Dead);
  }

  /** syndies_escaped(): the infiltrator is at CentCom or in transit */
  syndiesEscaped(): boolean {
    const S = SSshuttle.shuttles.get("syndicate");
    return !!S && (isCentcomLevel(S.z) || S.z === SSshuttle.transitZ);
  }

  /** get_result() */
  getResult(): NukeResult | null {
    const mode = SSticker.mode;
    const evacuation = SSshuttle.mode === ShuttleMode.Escape || SSshuttle.mode === ShuttleMode.Endgame;
    const diskRescued = this.diskRescued();
    const syndiesDidntEscape = !this.syndiesEscaped();
    const stationWasNuked = mode?.stationWasNuked ?? false;
    const nukeOffStation = mode?.nukeOffStation ?? 0;
    if (nukeOffStation === NukeOffStation.SyndicateBase) return NukeResult.Fluke;
    if (stationWasNuked && !syndiesDidntEscape) return NukeResult.NukeWin;
    if (stationWasNuked && syndiesDidntEscape) return NukeResult.NoSurvivors;
    if (!diskRescued && !stationWasNuked && nukeOffStation && !syndiesDidntEscape) return NukeResult.WrongStation;
    if (!diskRescued && !stationWasNuked && nukeOffStation && syndiesDidntEscape) return NukeResult.WrongStationDead;
    if (diskRescued && evacuation && this.operativesDead()) return NukeResult.CrewWinSyndiesDead;
    if (diskRescued) return NukeResult.CrewWin;
    if (!diskRescued && this.operativesDead()) return NukeResult.DiskLost;
    if (!diskRescued && evacuation) return NukeResult.DiskStolen;
    // Undefined result
    return null;
  }

  override roundendReport(): string {
    const name = escapeHtml(this.syndicateName);
    const station = escapeHtml(stationName());
    const parts = [`<span class='header'>${name} Operatives:</span>`];
    switch (this.getResult()) {
      case NukeResult.Fluke:
        parts.push("<span class='redtext big'>Humiliating Syndicate Defeat</span>", `<B>The crew of ${station} gave ${name} operatives back their bomb! The syndicate base was destroyed!</B> Next time, don't lose the nuke!`);
        break;
      case NukeResult.NukeWin:
        parts.push("<span class='greentext big'>Syndicate Major Victory!</span>", `<B>${name} operatives have destroyed ${station}!</B>`);
        break;
      case NukeResult.NoSurvivors:
        parts.push("<span class='neutraltext big'>Total Annihilation</span>", `<B>${name} operatives destroyed ${station} but did not leave the area in time and got caught in the explosion.</B> Next time, don't lose the disk!`);
        break;
      case NukeResult.WrongStation:
        parts.push("<span class='redtext big'>Crew Minor Victory</span>", `<B>${name} operatives secured the authentication disk but blew up something that wasn't ${station}.</B> Next time, don't do that!`);
        break;
      case NukeResult.WrongStationDead:
        parts.push(`<span class='redtext big'>${name} operatives have earned Darwin Award!</span>`, `<B>${name} operatives blew up something that wasn't ${station} and got caught in the explosion.</B> Next time, don't do that!`);
        break;
      case NukeResult.CrewWinSyndiesDead:
        parts.push("<span class='redtext big'>Crew Major Victory!</span>", `<B>The Research Staff has saved the disk and killed the ${name} Operatives</B>`);
        break;
      case NukeResult.CrewWin:
        parts.push("<span class='redtext big'>Crew Major Victory</span>", `<B>The Research Staff has saved the disk and stopped the ${name} Operatives!</B>`);
        break;
      case NukeResult.DiskLost:
        parts.push("<span class='neutraltext big'>Neutral Victory!</span>", `<B>The Research Staff failed to secure the authentication disk but did manage to kill most of the ${name} Operatives!</B>`);
        break;
      case NukeResult.DiskStolen:
        parts.push("<span class='greentext big'>Syndicate Minor Victory!</span>", `<B>${name} operatives survived the assault but did not achieve the destruction of ${station}.</B> Next time, don't lose the disk!`);
        break;
      default:
        parts.push("<span class='neutraltext big'>Neutral Victory</span>", "<B>Mission aborted!</B>");
    }
    let tcUses = 0;
    let purchases = "";
    for (const syndicate of this.members) {
      const H = purchaseLogOf(syndicate.userkey);
      if (!H) continue;
      tcUses += H.totalSpent;
      purchases += H.generateRender(false);
    }
    let text = `<br><span class='header'>The syndicate operatives were:</span>${printPlayerList(this.members)}<br>(Syndicates used ${tcUses} TC) ${purchases}`;
    if (tcUses === 0 && SSticker.mode?.stationWasNuked && !this.operativesDead()) text += "<BIG>(badass)</BIG>";
    parts.push(text);
    return `<div class='panel redborder'>${parts.join("<br>")}</div>`;
  }
}

/** /datum/outfit/syndicate/post_equip(): the locked syndicate radio, the uplink and the implants */
function postEquipSyndicate(H: Human, visualsOnly: boolean, outfit: string): void {
  if (visualsOnly) return;
  const vars = resolvedVars(outfit);
  const R = H.slots.ears;
  if (R instanceof Radio) {
    R.setFrequency(FREQ_SYNDICATE);
    R.freqlock = true;
    if (vars.commandRadio) R.command = true;
  }
  const tc = Number(vars.tc ?? 25);
  const uplinkType = String((vars.uplinkType as { $type?: string } | undefined)?.$type ?? vars.uplinkType ?? "/obj/item/uplink/nuclear");
  // /obj/item/uplink/nuclear understands 0 telecrystals
  if (uplinkType.startsWith("/obj/item/uplink/nuclear") || tc) {
    const U = spawnUplinkDevice(uplinkType, H, H.mind?.userkey ?? H.userkey, tc);
    equipInOneOfSlots(H, U, [["backpack", SLOT_IN_BACKPACK]]);
  }
  for (const path of ["/obj/item/implant/weapons_auth", "/obj/item/implant/explosive"]) world.spawn<Implant>(path, H).implant(H, null, true);
  if (!H.faction.includes(SpecialRole.Syndicate)) H.faction.push(SpecialRole.Syndicate);
  H.updateIcon();
}
registerPostEquip("/datum/outfit/syndicate", postEquipSyndicate);

/** /datum/outfit/syndicate/clownop/post_equip(): the clown mutation as well */
registerPostEquip("/datum/outfit/syndicate/clownop", (H, visualsOnly, outfit) => {
  postEquipSyndicate(H, visualsOnly, outfit);
  if (visualsOnly) return;
  if (hasDNA(H)) getDNA(H).addMutation("/datum/mutation/human/clumsy");
});

/** NUKESTATE_*: how far a thief has got into the self-destruct terminal for its plutonium core */
export enum NukeDeconstruction {
  CoreRemoved = 0,
  CoreExposed = 1,
  Welded = 2,
  PanelRemoved = 3,
  Unscrewed = 4,
  Intact = 5,
}

/** NUKE_OFF_LOCKED and the rest: what the lights show */
enum NukeStatus {
  OffLocked = 0,
  OffUnlocked = 1,
  OnTiming = 2,
  OnExploding = 3,
}

/** The nuclear fission explosive, from modules/antagonists/nukeop/equipment/nuclearbomb.dm */
export class Nuke extends Machinery implements UIHost {
  override type = "/obj/machinery/nuclearbomb";
  /** tesla_act(): like the singulo, tesla deletes it. stops it from exploding over and over */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (teslaFlags & TESLA_MACHINE_EXPLOSIVE) this.qdel();
  }
  timerSet = 90;
  protected readonly defaultTimerSet = 90;
  protected readonly minimumTimerSet = 90;
  protected readonly maximumTimerSet = 3600;
  /** numeric_input: what's been typed on the keypad */
  private numericInput = "";
  timing = false;
  exploding = false;
  /** exploded: a decommissioned bomb that's already had its go */
  protected exploded = false;
  /** detonation_timer: the world.time it goes off at, while timing */
  protected detonationTimer: number | null = null;
  /** r_code: the authorization code, until something assigns one */
  rCode = NUKE_CODE_UNSET;
  /** yes_code: the right code has been entered */
  private yesCode = false;
  safety = true;
  /** auth: the inserted disk */
  auth: NukeDisk | null = null;
  /** previous_level: the security level to go back to if it's disarmed */
  protected previousLevel: SecLevel = "green";
  /** core: the plutonium core a thief can take out of it */
  core: NukeCore | null = null;
  deconstructionState = NukeDeconstruction.Intact;
  /** proper_bomb: a real bomb rather than the beer keg */
  properBomb = true;
  protected countdown: Countdown | null = null;
  /** The icon state family: nuclearbomb, or the bananium bomb's */
  protected iconBase = "nuclearbomb";
  uiKind = "nuke";
  uiSize: [number, number] = [500, 600];
  uiWorksUnpowered = true;

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.countdown = world.spawn<Countdown>("/obj/effect/countdown/nuclearbomb", this);
    this.core = world.spawn<NukeCore>("/obj/item/nuke_core", this);
    SSobj.processing.delete(this.core);
    this.updateIcon();
    this.previousLevel = security.level;
  }
  override destroy() {
    this.safety = false;
    // If we're not exploding, set the alert level back to normal
    if (!this.exploding) this.setSafety();
    this.countdown?.qdel();
    this.countdown = null;
    this.core?.qdel();
    this.core = null;
    super.destroy();
  }
  override powerChange() {}
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.exploding) l.push("It is in the process of exploding. Perhaps reviewing your affairs is in order.");
    if (this.timing) l.push(`There are ${this.getTimeLeft()} seconds until detonation.`);
    return l;
  }

  /** disk_check(): fakes are refused */
  protected diskCheck(D: NukeDisk): boolean {
    if (D.fake) {
      this.say("Authentication failure; disk not recognised.");
      return false;
    }
    return true;
  }

  override attackBy(I: Item, user: Mob): boolean | Promise<boolean> {
    if (I instanceof NukeDisk) {
      if (!this.diskCheck(I)) return true;
      if (!user.transferItemTo(I, this)) return true;
      this.auth = I;
      addFingerprint(this, user);
      return true;
    }
    switch (this.deconstructionState) {
      case NukeDeconstruction.Intact:
        if (I.isType("/obj/item/screwdriver/nuke")) return this.unscrew(I, user);
        break;
      case NukeDeconstruction.PanelRemoved:
        if (I.isTool("welder")) return this.cutPlate(I, user);
        break;
      case NukeDeconstruction.CoreExposed:
        if (I instanceof NukeCoreContainer) return this.removeCore(I, user);
        if (I.isType("/obj/item/stack/sheet/metal")) return this.repairPlate(I, user);
        break;
    }
    return super.attackBy(I, user);
  }
  private async unscrew(I: Item, user: Mob) {
    user.toChat(`<span class='notice'>You start removing ${escapeHtml(this.name)}'s front panel's screws...</span>`);
    if (await I.useTool(this, user, 60, 100)) {
      this.deconstructionState = NukeDeconstruction.Unscrewed;
      user.toChat(`<span class='notice'>You remove the screws from ${escapeHtml(this.name)}'s front panel.</span>`);
      this.updateIcon();
    }
    return true;
  }
  private async cutPlate(I: Item, user: Mob) {
    if (!I.toolStartCheck(user, 1)) return true;
    user.toChat(`<span class='notice'>You start cutting ${escapeHtml(this.name)}'s inner plate...</span>`);
    if (await I.useTool(this, user, 80, 100, 1)) {
      user.toChat(`<span class='notice'>You cut ${escapeHtml(this.name)}'s inner plate.</span>`);
      this.deconstructionState = NukeDeconstruction.Welded;
      this.updateIcon();
    }
    return true;
  }
  private async removeCore(coreBox: NukeCoreContainer, user: Mob) {
    user.toChat(`<span class='notice'>You start loading the plutonium core into ${escapeHtml(coreBox.name)}...</span>`);
    if (await user.doAfter(50, this)) {
      if (this.core && coreBox.load(this.core, user)) {
        user.toChat(`<span class='notice'>You load the plutonium core into ${escapeHtml(coreBox.name)}.</span>`);
        this.deconstructionState = NukeDeconstruction.CoreRemoved;
        this.updateIcon();
        this.core = null;
      } else user.toChat(`<span class='warning'>You fail to load the plutonium core into ${escapeHtml(coreBox.name)}. ${escapeHtml(coreBox.name)} has already been used!</span>`);
    }
    return true;
  }
  private async repairPlate(I: Item, user: Mob) {
    if (!I.toolStartCheck(user, 20)) return true;
    user.toChat(`<span class='notice'>You begin repairing ${escapeHtml(this.name)}'s inner metal plate...</span>`);
    if (await I.useTool(this, user, 100, 0, 20)) {
      user.toChat(`<span class='notice'>You repair ${escapeHtml(this.name)}'s inner metal plate. The radiation is contained.</span>`);
      this.deconstructionState = NukeDeconstruction.PanelRemoved;
      if (this.core) SSobj.processing.delete(this.core);
      this.updateIcon();
    }
    return true;
  }

  /** crowbar_act(): the front panel off, then the welded inner plate */
  override crowbarAct(user: Mob, tool: Item): boolean | Promise<boolean> {
    switch (this.deconstructionState) {
      case NukeDeconstruction.Unscrewed:
        return (async () => {
          user.toChat(`<span class='notice'>You start removing ${escapeHtml(this.name)}'s front panel...</span>`);
          if (await tool.useTool(this, user, 30, 100)) {
            user.toChat(`<span class='notice'>You remove ${escapeHtml(this.name)}'s front panel.</span>`);
            this.deconstructionState = NukeDeconstruction.PanelRemoved;
            this.updateIcon();
          }
          return true;
        })();
      case NukeDeconstruction.Welded:
        return (async () => {
          user.toChat(`<span class='notice'>You start prying off ${escapeHtml(this.name)}'s inner plate...</span>`);
          if (await tool.useTool(this, user, 30, 100)) {
            user.toChat(`<span class='notice'>You pry off ${escapeHtml(this.name)}'s inner plate. You can see the core's green glow!</span>`);
            this.deconstructionState = NukeDeconstruction.CoreExposed;
            this.updateIcon();
            if (this.core) SSobj.processing.add(this.core);
          }
          return true;
        })();
    }
    return false;
  }

  /** get_nuke_state() */
  private getNukeState(): NukeStatus {
    if (this.exploding) return NukeStatus.OnExploding;
    if (this.timing) return NukeStatus.OnTiming;
    return this.safety ? NukeStatus.OffLocked : NukeStatus.OffUnlocked;
  }
  override updateIconState() {
    const state = this.getNukeState();
    if (this.deconstructionState === NukeDeconstruction.Intact && state === NukeStatus.OnTiming) this.iconState = `${this.iconBase}_timing`;
    else if (this.deconstructionState === NukeDeconstruction.Intact && state === NukeStatus.OnExploding) this.iconState = `${this.iconBase}_exploding`;
    else this.iconState = `${this.iconBase}_base`;
  }
  /** update_icon_interior() and update_icon_lights(): only while it's not counting down, or once it's been opened up */
  override buildOverlays(): Overlay[] {
    const state = this.getNukeState();
    if (this.deconstructionState === NukeDeconstruction.Intact && state >= NukeStatus.OnTiming) return [];
    const out: Overlay[] = [];
    const interior = {
      [NukeDeconstruction.Unscrewed]: "panel-unscrewed",
      [NukeDeconstruction.PanelRemoved]: "panel-removed",
      [NukeDeconstruction.Welded]: "plate-welded",
      [NukeDeconstruction.CoreExposed]: "plate-removed",
      [NukeDeconstruction.CoreRemoved]: "core-removed",
      [NukeDeconstruction.Intact]: "",
    }[this.deconstructionState];
    if (interior) out.push({ icon: this.icon, state: interior });
    const lights = { [NukeStatus.OffLocked]: "", [NukeStatus.OffUnlocked]: "lights-safety", [NukeStatus.OnTiming]: "lights-timing", [NukeStatus.OnExploding]: "lights-exploding" }[state];
    if (lights) out.push({ icon: this.icon, state: lights });
    return out;
  }

  override process() {
    if (this.timing && !this.exploding) {
      if ((this.detonationTimer ?? 0) < world.time) this.explode();
      else this.playSound("sound/items/timer.ogg", this.getTimeLeft() <= 20 ? 30 : 5, false);
    }
    return undefined;
  }

  uiData() {
    let firstStatus: string;
    if (this.auth) firstStatus = this.yesCode ? (this.timing ? "Func/Set" : "Functional") : "Auth S2.";
    else firstStatus = this.timing ? "Set" : "Auth S1.";
    const secondStatus = this.exploded ? "Warhead triggered, thanks for flying Nanotrasen" : this.safety ? "Safe" : "Engaged";
    let message = "AUTH";
    if (this.auth) message = this.yesCode ? "*****" : this.numericInput;
    return {
      diskPresent: !!this.auth,
      codeApproved: this.yesCode,
      status1: firstStatus,
      status2: secondStatus,
      anchored: this.anchored,
      safety: this.safety,
      timing: this.timing,
      timeLeft: this.getTimeLeft(),
      timerSet: this.timerSet,
      timerIsNotDefault: this.timerSet !== this.defaultTimerSet,
      timerIsNotMin: this.timerSet !== this.minimumTimerSet,
      timerIsNotMax: this.timerSet !== this.maximumTimerSet,
      message,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean> {
    switch (action) {
      case "eject_disk":
        if (this.auth && this.auth.loc === this) {
          this.auth.forceMove(this.getTurf());
          this.auth = null;
          return true;
        }
        return false;
      case "insert_disk": {
        if (this.auth) return false;
        const I = user.held.find((h): h is NukeDisk => h instanceof NukeDisk);
        if (I && this.diskCheck(I) && user.transferItemTo(I, this)) {
          this.auth = I;
          return true;
        }
        return false;
      }
      case "keypad":
        return this.keypad(String(params.digit ?? ""));
      case "timer":
        if (!this.auth || !this.yesCode) return false;
        switch (params.change) {
          case "reset":
            this.timerSet = this.defaultTimerSet;
            return true;
          case "decrease":
            this.timerSet = Math.max(this.minimumTimerSet, this.timerSet - 10);
            return true;
          case "increase":
            this.timerSet = Math.min(this.maximumTimerSet, this.timerSet + 10);
            return true;
          case "input":
            return (async () => {
              const N = await prompts.num(user, this.name, "Set time to detonation.");
              if (!N) return false;
              this.timerSet = Math.max(this.minimumTimerSet, Math.min(this.maximumTimerSet, N));
              return true;
            })();
        }
        return false;
      case "safety":
        if (this.auth && this.yesCode && !this.exploded) this.setSafety();
        return true;
      case "anchor":
        if (this.auth && this.yesCode) this.setAnchor(user);
        return true;
      case "toggle_timer":
        if (this.auth && this.yesCode && !this.safety && !this.exploded) this.setActive(user);
        return true;
    }
    return false;
  }
  /** The keypad: R clears, E checks the code, digits up to five */
  private keypad(digit: string): boolean {
    if (!this.auth) return false;
    if (digit === "R") {
      this.numericInput = "";
      this.yesCode = false;
      return true;
    }
    if (digit === "E") {
      if (this.numericInput === this.rCode) {
        this.numericInput = "";
        this.yesCode = true;
        return true;
      }
      this.numericInput = "ERROR";
      return false;
    }
    if (/^\d$/.test(digit)) {
      if (this.numericInput === "ERROR") return false;
      this.numericInput += digit;
      if (this.numericInput.length > 5) this.numericInput = "ERROR";
      return true;
    }
    return false;
  }

  /** set_anchor(): nothing to anchor to in space */
  protected setAnchor(user: Mob | null): void {
    if (this.getTurf()?.isType("/turf/open/space") && !this.anchored) user?.toChat("<span class='warning'>There is nothing to anchor to!</span>");
    else this.anchored = !this.anchored;
  }
  /** The server's closing time armed it (server_schedule.ts): nothing stops the countdown */
  private lockedArmed = false;
  /** Armed by the server's closing time: the safety off and counting down, and it can't be turned off or stopped */
  armLocked(seconds: number): void {
    if (this.safety) this.setSafety();
    this.timerSet = seconds;
    if (!this.timing) this.setActive(null);
    else this.detonationTimer = Math.min(this.detonationTimer ?? Infinity, world.time + seconds * 10);
    this.lockedArmed = true;
  }

  /** set_safety(): turning the safety on stops the countdown */
  setSafety(): void {
    if (this.lockedArmed && !this.safety) return;
    this.safety = !this.safety;
    if (this.safety) {
      if (this.timing) {
        setSecurityLevel(this.previousLevel);
        switchNukePinpointers(NukePinpointerMode.NukeDisk, true, true);
      }
      this.timing = false;
      this.detonationTimer = null;
      this.countdown?.stop();
    }
    this.updateIcon();
  }
  /** set_active(): start or stop the countdown */
  setActive(user: Mob | null = null): void {
    if (this.lockedArmed && this.timing) return;
    if (this.safety) {
      user?.toChat("<span class='danger'>The safety is still on.</span>");
      return;
    }
    this.timing = !this.timing;
    if (this.timing) {
      this.previousLevel = security.level;
      this.detonationTimer = world.time + this.timerSet * 10;
      switchNukePinpointers(NukePinpointerMode.Infiltrator, false, true);
      this.countdown?.start();
      setSecurityLevel("delta");
    } else {
      this.detonationTimer = null;
      setSecurityLevel(this.previousLevel);
      switchNukePinpointers(NukePinpointerMode.NukeDisk, true, true);
      this.countdown?.stop();
    }
    this.updateIcon();
  }
  /** get_time_left(): seconds */
  getTimeLeft(): number {
    if (this.timing) return Math.round(Math.max(0, (this.detonationTimer ?? 0) - world.time) / 10);
    return this.timerSet;
  }

  /** blob_act(): eaten, unless it's already going off */
  override blobAct() {
    if (this.exploding) return undefined;
    this.qdel();
    return undefined;
  }

  /** explode(): the alarm, and ten seconds to say your goodbyes */
  explode(): void {
    if (this.safety) {
      this.timing = false;
      return;
    }
    this.exploding = true;
    this.yesCode = false;
    this.safety = true;
    this.updateIcon();
    soundToPlayingPlayers("sound/machines/alarm.ogg");
    if (SSticker.mode) SSticker.roundendCheckPaused = true;
    this.addTimer(() => this.actuallyExplode(), 100);
  }

  /** actually_explode(): how far from the station it went off decides what the round makes of it */
  actuallyExplode(): void {
    if (!this.core) {
      void playCinematic("no_core", "world");
      SSticker.roundendCheckPaused = false;
      return;
    }
    SSticker.enterAllowed = false;
    let offStation = NukeOffStation.OnStation;
    const bombLocation = this.getTurf();
    if (bombLocation && isStationLevel(bombLocation.z)) {
      if (bombLocation.area.isType("/area/space")) offStation = NukeOffStation.NearMiss;
      if (bombLocation.x < 128 - NUKERANGE || bombLocation.x > 128 + NUKERANGE || bombLocation.y < 128 - NUKERANGE || bombLocation.y > 128 + NUKERANGE) offStation = NukeOffStation.NearMiss;
    } else if (bombLocation && onSyndieBase(bombLocation)) offStation = NukeOffStation.SyndicateBase;
    else offStation = NukeOffStation.MissStation;
    nukeState.detonated = true;
    nukeState.onStation = offStation < NukeOffStation.MissStation;
    log(LogCategory.Game, `${this.name} detonated at ${bombLocation ? `${bombLocation.x},${bombLocation.y},${bombLocation.z}` : "nullspace"} (off station: ${offStation})`);
    if (offStation < NukeOffStation.MissStation) {
      SSshuttle.registerHostileEnvironment(this);
      SSshuttle.lockdown = true;
    }
    // Cinematic
    SSticker.mode?.onNukeExplosion(offStation);
    this.reallyActuallyExplode(offStation);
    SSticker.roundendCheckPaused = false;
  }

  /** really_actually_explode(): the cinematic, then the blast, and everyone on its level dead */
  protected reallyActuallyExplode(offStation: NukeOffStation): void {
    const z = this.z;
    void playCinematic(this.getCinematicType(offStation), "world", () => stationExplosionDetonation(this));
    killEveryoneOnZLevel(z);
  }

  /** get_cinematic_type() */
  protected getCinematicType(offStation: NukeOffStation): string {
    return offStation < NukeOffStation.MissStation ? "selfdestruct" : "selfdestruct_miss";
  }
}

/** SSticker.station_explosion_detonation(): BOOM */
function stationExplosionDetonation(bomb: Atom) {
  const epi = bomb.loc;
  bomb.qdel();
  if (epi) explosion(epi, 0, 256, 512, 0, true, true, 0, true);
}

/** /obj/machinery/nuclearbomb/selfdestruct: the station's own; it can't be unanchored, and the floor around it turns red while it counts down */
export class SelfDestructTerminal extends Nuke {
  override type = "/obj/machinery/nuclearbomb/selfdestruct";
  protected override setAnchor(): void {}
  override setActive(user: Mob | null = null): void {
    super.setActive(user);
    world.events.emit("nukeThreat", this, this.timing);
  }
  override setSafety(): void {
    super.setSafety();
    world.events.emit("nukeThreat", this, this.timing);
  }
}

/** /obj/machinery/nuclearbomb/syndicate: the operatives' stolen bomb */
export class SyndicateNuke extends Nuke {
  override type = "/obj/machinery/nuclearbomb/syndicate";
  protected override getCinematicType(offStation: NukeOffStation): string {
    switch (offStation) {
      case NukeOffStation.OnStation:
        // A nuclear round's team that didn't get away goes up with the station
        return nuclearRound.team && !nuclearRound.team.syndiesEscaped() ? "annihilation" : "nuke_win";
      case NukeOffStation.NearMiss:
        return "nuke_miss";
      default:
        return "nuke_far";
    }
  }
}

/** /obj/machinery/nuclearbomb/beer: decommissioned and full of beer. It still counts down, then foams */
export class BeerNuke extends Nuke {
  override type = "/obj/machinery/nuclearbomb/beer";
  override properBomb = false;
  private keg: ReagentDispenserTank | null = null;
  override initialize() {
    super.initialize();
    this.keg = world.spawn<ReagentDispenserTank>("/obj/structure/reagent_dispensers/beerkeg", this);
    this.core?.qdel();
    this.core = null;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.keg?.reagents.total) l.push(`<span class='notice'>It has ${this.keg.reagents.total} unit${this.keg.reagents.total === 1 ? "" : "s"} left.</span>`);
    else l.push("<span class='danger'>It's empty.</span>");
    return l;
  }
  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (this.keg && W.isRefillable()) {
      // Redirect refillable containers to the keg, allowing them to be filled; pretend we handled the attack, too
      W.afterAttack(this.keg, user, true, {});
      return true;
    }
    if (W instanceof NukeCoreContainer) {
      user.toChat(`<span class='notice'>${escapeHtml(this.name)} has had its plutonium core removed as a part of being decommissioned.</span>`);
      return true;
    }
    return super.attackBy(W, user);
  }
  override actuallyExplode(): void {
    // Unblock roundend, we're not actually exploding
    SSticker.roundendCheckPaused = false;
    const bombLocation = this.getTurf();
    if (!bombLocation) {
      this.disarm();
      return;
    }
    if (isStationLevel(bombLocation.z)) {
      SSevents.trigger("vent_clog_beer");
      this.addTimer(() => this.disarm(), 110);
    } else {
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} fizzes ominously.</span>`);
      this.addTimer(() => this.fizzbuzz(), 110);
    }
  }
  /** disarm(): it's had its fun */
  private disarm() {
    this.detonationTimer = null;
    this.exploding = false;
    this.exploded = true;
    setSecurityLevel(this.previousLevel);
    switchNukePinpointers(NukePinpointerMode.NukeDisk, true, true);
    this.countdown?.stop();
    this.updateIcon();
  }
  /** fizzbuzz(): beer foam all over */
  private fizzbuzz() {
    const R = new Reagents(1000, this);
    R.add("/datum/reagent/consumable/ethanol/beer", 100);
    new FoamSpread().setUp(200, this.getTurf(), R).start();
    this.disarm();
  }
  protected override reallyActuallyExplode(): void {
    this.disarm();
  }
}

/** NUKERANGE: how far from the middle of the station level a bomb still counts as on the station */
const NUKERANGE = 127;

/** KillEveryoneOnZLevel() */
function killEveryoneOnZLevel(z: number): void {
  if (!z) return;
  for (const M of [...world.mobs]) if (M.stat !== Stat.Dead && M.z === z && M instanceof Living) M.gib();
}

registerType("/obj/machinery/nuclearbomb", Nuke);
registerType("/obj/machinery/nuclearbomb/selfdestruct", SelfDestructTerminal);
registerType("/obj/machinery/nuclearbomb/syndicate", SyndicateNuke);
registerType("/obj/machinery/nuclearbomb/beer", BeerNuke);


// speedy_revolution: timer_set = 200, safety off, active
world.events.on("speedyRevolutionNukes", () => {
  for (const N of [...world.instancesOf(Nuke)]) {
    if (N.timing) continue;
    N.timerSet = 200;
    N.safety = false;
    N.setActive();
  }
});

// The operatives' pinpointers: the infiltrator once the bomb is armed, and who counts as an operative
nukePinpointerHooks.infiltrator = () => {
  const sh = SSshuttle.shuttles.get("syndicate") ?? [...SSshuttle.shuttles.values()].find((s) => s.id === "syndicate");
  return sh ? world.turfAt(sh.x, sh.y, sh.z) : null;
};
nukePinpointerHooks.isOperative = (mind: Mind) => mind.antagDatums.some((A) => A instanceof NukeOp);

// ---- the nuclear authentication disk ----
/** /obj/item/disk/nuclear: it never leaves the station, and the longer it sits still the likelier a lone operative */
export class NukeDisk extends Item {
  override type = "/obj/item/disk/nuclear";
  fake = false;
  private lastLocation: Turf | null = null;
  private lastDiskMove = 0;
  override initialize() {
    super.initialize();
    if (!this.fake) {
      this.lastDiskMove = world.time;
      SSobj.processing.add(this);
    }
    addStationLoving(this, !this.fake);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  /** Destroy(force): the stationloving component relocates it instead, unless it's forced */
  override qdel(force = false) {
    if (stationLovingOf(this)?.checkDeletion(force)) return;
    super.qdel();
  }
  process() {
    const newturf = this.getTurf();
    const loneop = "/datum/round_event_control/operative";
    if (newturf && this.lastLocation === newturf) {
      if (this.lastDiskMove < world.time - 5000 && prob((world.time - 5000 - this.lastDiskMove) * 0.0001)) {
        const weight = eventWeight(loneop) + 1;
        setEventWeight(loneop, weight);
        if (weight % 5 === 0) messageAdmins(`${this.name} is stationary in ${locName(newturf)}. The weight of Lone Operative is now ${weight}.`);
        log(LogCategory.Game, `${this.name} is stationary for too long in ${locName(newturf)}, and has increased the weight of the Lone Operative event to ${weight}.`);
      }
    } else {
      this.lastLocation = newturf;
      this.lastDiskMove = world.time;
      if (prob(eventWeight(loneop))) {
        const weight = Math.max(eventWeight(loneop) - 1, 0);
        setEventWeight(loneop, weight);
        if (weight % 5 === 0) messageAdmins(`${this.name} is on the move (currently in ${locName(newturf)}). The weight of Lone Operative is now ${weight}.`);
        log(LogCategory.Game, `${this.name} being on the move has reduced the weight of the Lone Operative event to ${weight}.`);
      }
    }
    return undefined;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.fake && (user instanceof Observer || user.mind?.traits.has(Trait.DiskVerifier))) l.push(`<span class='warning'>The serial numbers on ${escapeHtml(this.name)} are incorrect.</span>`);
    return l;
  }
  /** suicide_act(): going delta */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} is going delta! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound("sound/machines/alarm.ogg", 50, true, 1);
    for (let i = 1; i <= 100; i++) user.addTimer(() => (user.color = i % 2 ? "#00FF00" : "#FF0000"), i);
    this.addTimer(() => {
      user.color = null;
      user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} was destroyed by the nuclear blast!</span>`);
      if (user instanceof Living) {
        user.adjustOxyLoss(200);
        user.death(false);
      }
    }, 101);
    return SuicideDamage.Manual;
  }
}
/** /obj/item/disk/nuclear/fake */
export class FakeNukeDisk extends NukeDisk {
  override type = "/obj/item/disk/nuclear/fake";
  override fake = true;
}
const locName = (T: Turf | null) => (T ? `${T.area.name} (${T.x}, ${T.y}, ${T.z})` : "nullspace");
registerType("/obj/item/disk/nuclear", NukeDisk);
registerType("/obj/item/disk/nuclear/fake", FakeNukeDisk);


// ---- reinforcements (antag_spawner.dm): single-use teleporters, bought from the uplink, that only work at base ----
export class OperativeTeleporter extends Item {
  override type = "/obj/item/antag_spawner/nuke_ops";
  used = false;
  polling = false;
  /** Assault, Medical or Saboteur for the cyborg teleporters */
  borgToSpawn: string | null = null;
  clown = false;
  checkUsability(user: Mob) {
    if (this.used) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of power!</span>`), false;
    if (!(user instanceof Human) || !user.mind?.hasAntagDatum(NukeOp)) return user.toChat("<span class='danger'>AUTHENTICATION FAILURE. ACCESS DENIED.</span>"), false;
    const area = user.getTurf()?.area;
    if (!area || !(area.isType("/area/syndicate_mothership") || area.isType("/area/shuttle/syndicate"))) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of range! It can only be used at your base!</span>`), false;
    return true;
  }
  override async attackSelf(user: Mob) {
    if (this.polling || !this.checkUsability(user)) return;
    user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)} and wait for confirmation.</span>`);
    this.polling = true;
    const what = this.borgToSpawn ? `${this.borgToSpawn.toLowerCase()} cyborg` : this.clown ? "clown operative" : "operative";
    const candidates = await pollGhostCandidates(`Do you want to play as a syndicate ${what}?`, SpecialRole.Operative, { beSpecialFlag: SpecialRole.Operative, seconds: 15, ignoreCategory: "syndicate" });
    this.polling = false;
    if (this.destroyed || !this.checkUsability(user)) return;
    const p = candidates.length ? pick(candidates) : null;
    if (!p) return user.toChat("<span class='warning'>Unable to connect to Syndicate command. Please wait and try again later or use the teleporter on your uplink to get your points refunded.</span>");
    this.used = true;
    this.spawnReinforcement(p, this.getTurf()!, user);
    doSparks(4, true, this);
    this.qdel();
  }
  /** spawn_antag(): an operative in the caller's team, in their prefs, without telecrystals */
  protected spawnReinforcement(p: Player, T: Turf, user: Mob): void {
    const creatorOp = user.mind?.hasAntagDatum(NukeOp, false);
    const M = world.spawn<Human>("/mob/living/carbon/human", T);
    applyPrefsToHuman(M, p);
    p.setMob(M);
    const newOp = this.newOperative();
    newOp.sendToSpawnpoint = false;
    if (creatorOp && M.mind) {
      M.mind.addAntagDatum(newOp, creatorOp.nukeTeam);
      M.mind.specialRole = OperativeRole.Nuclear;
    }
    log(LogCategory.Game, `${user.userkey} called in ${M.userkey} as a nuclear operative reinforcement`);
  }

  /** The operative datum this teleporter's reinforcement gets */
  protected newOperative(): NukeOp {
    const op = new NukeOp();
    op.nukeopOutfit = "/datum/outfit/syndicate/no_crystals";
    return op;
  }
}
export class ClownOperativeTeleporter extends OperativeTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/clown";
  override clown = true;

  protected override spawnReinforcement(p: Player, T: Turf, user: Mob): void {
    const creatorOp = user.mind?.hasAntagDatum(ClownOperative, false);
    const M = world.spawn<Human>("/mob/living/carbon/human", T);
    applyPrefsToHuman(M, p);
    p.setMob(M);
    const newOp = this.newOperative();
    newOp.sendToSpawnpoint = false;
    if (creatorOp && M.mind) {
      M.mind.addAntagDatum(newOp, creatorOp.nukeTeam);
      M.mind.specialRole = OperativeRole.Clown;
    }
    log(LogCategory.Game, `${user.userkey} called in ${M.userkey} as a clown operative reinforcement`);
  }

  protected override newOperative(): NukeOp {
    const op = new ClownOperative();
    op.nukeopOutfit = "/datum/outfit/syndicate/clownop/no_crystals";
    return op;
  }
}
export class CyborgTeleporter extends OperativeTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele";
  override borgToSpawn: string | null = "Assault";

  /** spawn_antag(): a syndicate cyborg whose brain shares the team's family name */
  protected override spawnReinforcement(p: Player, T: Turf, user: Mob): void {
    const creatorOp = user.mind?.hasAntagDatum(NukeOp, false);
    if (!creatorOp) return;
    let path = "/mob/living/silicon/robot/modules/syndicate";
    if (this.borgToSpawn === "Medical") path = "/mob/living/silicon/robot/modules/syndicate/medical";
    else if (this.borgToSpawn === "Saboteur") path = "/mob/living/silicon/robot/modules/syndicate/saboteur";
    const R = world.spawn<Cyborg>(path, T);
    const brainfirstname = pick(prob(50) ? namesFile("first_female") : namesFile("first_male"));
    // The brain inside has the same last name as the other operatives
    const brainopslastname = creatorOp.nukeTeam?.syndicateName ?? pick(namesFile("last"));
    const brainopsname = `${brainfirstname} ${brainopslastname}`;
    const mmi = R.mmi instanceof MMI ? R.mmi : null;
    if (mmi) {
      mmi.name = `${resolvedVars(mmi.type).name ?? "Man-Machine Interface"}: ${brainopsname}`;
      if (mmi.brain) mmi.brain.name = `${brainopsname}'s brain`;
      if (mmi.brainmob) mmi.brainmob.realName = mmi.brainmob.name = brainopsname;
    }
    R.realName = R.name;
    p.setMob(R);
    const newBorg = new NukeOp();
    newBorg.sendToSpawnpoint = false;
    if (R.mind) {
      R.mind.addAntagDatum(newBorg, creatorOp.nukeTeam);
      R.mind.specialRole = "Syndicate Cyborg";
    }
    log(LogCategory.Game, `${user.userkey} called in ${R.userkey} as a syndicate ${this.borgToSpawn} cyborg`);
  }
}
export class AssaultCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/assault";
}
export class MedicalCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/medical";
  override borgToSpawn: string | null = "Medical";
}
export class SaboteurCyborgTeleporter extends CyborgTeleporter {
  override type = "/obj/item/antag_spawner/nuke_ops/borg_tele/saboteur";
  override borgToSpawn: string | null = "Saboteur";
}
registerType("/obj/item/antag_spawner/nuke_ops", OperativeTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/clown", ClownOperativeTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele", CyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/assault", AssaultCyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/medical", MedicalCyborgTeleporter);
registerType("/obj/item/antag_spawner/nuke_ops/borg_tele/saboteur", SaboteurCyborgTeleporter);
registerAntag(NukeOp, NukeOpLeader, LoneOperative, NukeOpReinforcement, ClownOperative, ClownOperativeLeader);

// enslave_mind_to_creator(): an operative's creation joins the team as it is
world.events.on("mindEnslaved", (mind: Mind, creator: Mob) => {
  const converter = creator.mind?.hasAntagDatum(NukeOp);
  if (!converter) return;
  const op = new NukeOp();
  op.sendToSpawnpoint = false;
  op.nukeopOutfit = null;
  mind.addAntagDatum(op, converter.nukeTeam);
});

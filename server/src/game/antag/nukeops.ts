// Nuclear operatives + the nuke. Ported from modules/antagonists/nukeop + game/machinery/nuclearbomb.dm
// ops spawn at the syndicate base with the infiltrator shuttle, the station has the disk. You know the drill
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Human, randomName } from "../mobs/human";
import { Living } from "../mobs/living";
import { fullyReplaceCharacterName } from "../mobs/naming";
import { AntagDatum, AntagTeam, HijackStance, adminListingLink, allAntags, allTeams, printPlayerList } from "./antag";
import { NuclearObjective } from "./objective";
import { SpecialRole } from "./roles";
import { equipOutfit, landmarks, registerPostEquip } from "../jobs";
import { findSyndicateUplink, spawnUplinkDevice } from "../uplink/uplink";
import { purchaseLogOf } from "../uplink/purchase_log";
import { setNuclearTeamSource, type DiscountTeam, type UplinkCategory } from "../uplink/uplink_items";
import { SSshuttle } from "../shuttle/emergency";
import { SSticker } from "../ticker";
import { joinedPlayerCount } from "../gamemodes/game_mode";
import { isCentcomLevel, isStationLevel, onCentCom, onSyndieBase } from "../levels";
import { messageAdmins, priorityAnnounce, setSecurityLevel } from "../announce";
import { Radio, FREQS } from "../radio";
import { Implant } from "../items/implants";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { getDNA, hasDNA } from "../genetics/dna";
import { prompts } from "../input";
import { stationName, syndicateName } from "../station_name";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { capitalize, pick, prob, rand, rejectBadName } from "../util";
import type { Player } from "../../net/player";
import { Cyborg } from "../mobs/silicon";
import { MMI } from "../silicon/mmi";
import { pollGhosts } from "../ghost_poll";
import { playCinematic } from "../cinematic";
import { applyPrefsToHuman } from "../preferences";
import { doSparks } from "../effects/effects";
import { namesFile } from "../strings";
import type { Mind } from "../mind";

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
  nukeopOutfit = "/datum/outfit/syndicate";

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    super.applyInnateEffects(mobOverride);
    if (this.owner) this.owner.traits.add(Trait.DiskVerifier);
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    super.removeInnateEffects(mobOverride);
    if (this.owner) this.owner.traits.delete(Trait.DiskVerifier);
  }

  /** equip_op(): human, in the team's gear */
  protected equipOp(): boolean {
    const H = this.current;
    if (!(H instanceof Human)) return false;
    // Plasmamen burn up otherwise, and lizards are vulnerable to asimov AIs
    H.setSpecies("human");
    equipOutfit(H, this.nukeopOutfit);
    return true;
  }

  override greet(): void {
    this.current?.client?.sendSound({ file: "sound/ambience/antag/ops", volume: 100 });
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
    messageAdmins(`${admin.ckey} has nuke op'ed ${newOwner.key}.`);
    log(LogCategory.Admin, `${admin.ckey} has nuke op'ed ${newOwner.key}.`);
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
    (P as Item & { info: string }).info = `The nuclear authorization code is: <b>${code}</b>`;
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
    current?.client?.sendSound({ file: "sound/ambience/antag/ops", volume: 100 });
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
  override sendToSpawnpoint = false;
  override nukeopOutfit = "/datum/outfit/syndicate/no_crystals";
}

/** /datum/antagonist/nukeop/clownop */
export class ClownOperative extends NukeOp {
  override name = "Clown Operative";
  override roundendCategory = "clown operatives";
  override nukeopOutfit = "/datum/outfit/syndicate/clownop";

  override adminAdd(newOwner: Mind, admin: Mob): void {
    newOwner.assignedRole = OperativeRole.Clown;
    newOwner.addAntagDatum(this);
    messageAdmins(`${admin.ckey} has clown op'ed ${newOwner.key}.`);
    log(LogCategory.Admin, `${admin.ckey} has clown op'ed ${newOwner.key}.`);
  }
}

/** /datum/antagonist/nukeop/leader/clownop */
export class ClownOperativeLeader extends NukeOpLeader {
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
      if (SSshuttle.mode === "escape") {
        if (!T || !SSshuttle.emergency?.turfs().includes(T)) return false;
      } else if (SSshuttle.mode === "endgame") {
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
    const evacuation = SSshuttle.mode === "escape" || SSshuttle.mode === "endgame";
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
      const H = purchaseLogOf(syndicate.key);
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
    R.frequency = FREQS.Syndicate;
    R.freqlock = true;
    if (vars.commandRadio) R.command = true;
  }
  const tc = Number(vars.tc ?? 25);
  const uplinkType = String((vars.uplinkType as { $type?: string } | undefined)?.$type ?? vars.uplinkType ?? "/obj/item/uplink/nuclear");
  // /obj/item/uplink/nuclear understands 0 telecrystals
  if (uplinkType.startsWith("/obj/item/uplink/nuclear") || tc) {
    const U = spawnUplinkDevice(uplinkType, H, H.mind?.key ?? H.ckey, tc);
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

/** The nuke itself */
export class Nuke extends Machinery implements UIHost {
  override type = "/obj/machinery/nuclearbomb";
  /** blob_act(): eaten, unless it's already going off */
  override blobAct() {
    if (nukeState.detonated) return undefined;
    this.qdel();
    return undefined;
  }
  timerSet = 90;
  /** r_code: the authorization code, until something assigns one */
  rCode = NUKE_CODE_UNSET;
  /** proper_bomb: a real bomb rather than the beer keg */
  properBomb = true;
  exploding = false;
  timing = false;
  safety = true;
  disk: Item | null = null;
  typedCode = "";
  authorized = false;
  detonateAt = 0;
  uiKind = "nuke";
  uiSize: [number, number] = [300, 420];
  uiWorksUnpowered = true;

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.updateIcon();
  }
  override powerChange() {}
  override updateIconState() {
    this.iconState = this.timing ? "nuclearbomb_timing" : this.safety ? "nuclearbomb_base" : "nuclearbomb_exploding";
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/disk/nuclear") && !item.isType("/obj/item/disk/nuclear/fake")) {
      if (this.disk) return true;
      if (!user.transferItemTo(item, this)) return true;
      this.disk = item;
      this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData() {
    return {
      disk: !!this.disk,
      authorized: this.authorized,
      entered: this.authorized ? "OK" : "*".repeat(this.typedCode.length),
      timing: this.timing,
      timeLeft: this.timing ? Math.max(0, Math.round((this.detonateAt - Date.now()) / 1000)) : this.timerSet,
      safety: this.safety,
      anchored: this.anchored,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "key": {
        const k = String(params.key);
        if (k === "C") {
          this.typedCode = "";
          this.authorized = false;
        } else if (k === "E") {
          this.authorized = !!this.disk && this.typedCode === this.rCode;
          this.typedCode = "";
        } else if (/^\d$/.test(k) && this.typedCode.length < 5) this.typedCode += k;
        return true;
      }
      case "eject":
        if (this.disk && !this.timing) {
          const d = this.disk;
          this.disk = null;
          this.authorized = false;
          d.forceMove(this.getTurf());
          user.putInHands(d);
        }
        return true;
    }
    if (!this.authorized) return false;
    switch (action) {
      case "safety":
        this.safety = !this.safety;
        if (this.safety && this.timing) this.disarm(user);
        break;
      case "anchor":
        this.anchored = !this.anchored;
        break;
      case "timer":
        this.timerSet = Math.max(90, Math.min(3600, Number(params.value) || 90));
        break;
      case "toggle":
        if (this.timing) this.disarm(user);
        else if (!this.safety) this.arm(user);
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
  arm(user: Mob) {
    this.timing = true;
    this.detonateAt = Date.now() + this.timerSet * 1000;
    log(LogCategory.Game, `${user.ckey} ARMED the nuke at ${this.getTurf()?.area.name}`);
    setSecurityLevel("delta");
    for (const p of world.players) p.sendSound({ file: "sound/machines/alarm", volume: 70 });
    this.addTimer(() => this.tick(), 10);
  }
  disarm(user: Mob) {
    this.timing = false;
    log(LogCategory.Game, `${user.ckey} disarmed the nuke`);
    priorityAnnounce("The nuclear device has been disarmed.", "Nuclear Detonation Averted", null);
  }
  tick() {
    if (!this.timing || this.destroyed) return;
    if (Date.now() >= this.detonateAt) {
      this.detonate();
      return;
    }
    this.addTimer(() => this.tick(), 10);
  }
  /** actually_explode(): how far from the station it went off decides what the round makes of it */
  detonate() {
    this.timing = false;
    this.exploding = true;
    const bombLocation = this.getTurf();
    let offStation = NukeOffStation.OnStation;
    if (bombLocation && isStationLevel(bombLocation.z)) {
      if (bombLocation.area.isType("/area/space")) offStation = NukeOffStation.NearMiss;
      if (bombLocation.x < 128 - NUKERANGE || bombLocation.x > 128 + NUKERANGE || bombLocation.y < 128 - NUKERANGE || bombLocation.y > 128 + NUKERANGE) offStation = NukeOffStation.NearMiss;
    } else if (bombLocation && onSyndieBase(bombLocation)) offStation = NukeOffStation.SyndicateBase;
    else offStation = NukeOffStation.MissStation;
    nukeState.detonated = true;
    nukeState.onStation = offStation < NukeOffStation.MissStation;
    log(LogCategory.Game, `NUKE DETONATED at z${this.z} (off station: ${offStation})`);
    if (offStation < NukeOffStation.MissStation) {
      SSshuttle.hostileEnvironments.add(this);
      SSshuttle.lockdown = true;
    }
    SSticker.mode?.onNukeExplosion(offStation);
    this.reallyActuallyExplode(offStation);
  }

  /** really_actually_explode(): the cinematic, the bomb gone, and everyone on its level dead */
  protected reallyActuallyExplode(offStation: NukeOffStation): void {
    const z = this.z;
    void playCinematic(this.getCinematicType(offStation), "world", () => this.qdel());
    killEveryoneOnZLevel(z);
  }

  /** get_cinematic_type() */
  protected getCinematicType(offStation: NukeOffStation): string {
    if (this.isType("/obj/machinery/nuclearbomb/syndicate")) {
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
    return offStation < NukeOffStation.MissStation ? "selfdestruct" : "selfdestruct_miss";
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

// speedy_revolution: timer_set = 200, safety off, active
world.events.on("speedyRevolutionNukes", () => {
  for (const n of [...world.instancesOf(Nuke)]) {
    if (n.timing) continue;
    n.timerSet = 200;
    n.safety = false;
    n.timing = true;
    n.detonateAt = Date.now() + n.timerSet * 1000;
    n.updateIcon();
    n.tick();
  }
});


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
    const candidates = await pollGhosts(`Do you want to play as a syndicate ${what}?`, 15);
    this.polling = false;
    if (this.destroyed || !this.checkUsability(user)) return;
    const p = candidates.length ? pick(candidates) : null;
    if (!p) return user.toChat("<span class='warning'>Unable to connect to Syndicate command. Please wait and try again later or use the teleporter on your uplink to get your points refunded.</span>");
    this.used = true;
    this.spawnReinforcement(p, this.getTurf()!, user);
    doSparks(4, this);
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
    log(LogCategory.Game, `${user.ckey} called in ${M.ckey} as a nuclear operative reinforcement`);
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
    log(LogCategory.Game, `${user.ckey} called in ${M.ckey} as a clown operative reinforcement`);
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
    log(LogCategory.Game, `${user.ckey} called in ${R.ckey} as a syndicate ${this.borgToSpawn} cyborg`);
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

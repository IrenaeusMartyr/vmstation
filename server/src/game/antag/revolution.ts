// The revolution, ported from modules/antagonists/revolution/revolution.dm. Head revolutionaries flash the crew
// into the revolution; mindshields, blunt trauma to the head and borging bring them back. The revolution wins
// when every head of staff is dead or off the station.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { Human, Carbon } from "../mobs/human";
import { speciesHooks } from "../mobs/species";
import { Living } from "../mobs/living";
import { Monkey } from "../mobs/monkey";
import { Silicon } from "../mobs/silicon";
import { Organ } from "../medical/organs";
import { getDNA, hasDNA } from "../genetics/dna";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "../items/storage";
import { AntagDatum, AntagTeam, adminListingLink, allAntags, printPlayer, printPlayerList, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { toUserkey } from "../../auth/session";
import { SSticker } from "../ticker";
import { MutinyObjective, getAllContents } from "./objective";
import { SpecialRole } from "./roles";
import { COMMAND_POSITIONS, getAllHeads, getAllSec, getLivingHeads } from "../jobs";
import { roundInProgress } from "../gamemodes/game_mode";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import type { Mind } from "../mind";
import { mindswapResistantRoles } from "../spells/wizard_spells";

/** How often, in milliseconds, the team looks for new heads to target and revolutionaries to promote */
const HEAD_UPDATE_PERIOD = 30000;

/** /datum/antagonist/rev */
export class Revolutionary extends AntagDatum {
  override type = "/datum/antagonist/rev";
  override name = "Revolutionary";
  override roundendCategory = "revolutionaries";
  override jobRank = SpecialRole.Rev;
  protected override antagMoodlet = "revolution";
  override roleColor = "#c00";
  protected revTeam: RevolutionTeam | null = null;
  /** hud_type: the icon over the revolutionary */
  protected hudType = "rev";

  /** can_be_owned(): not the heads, the unconvertable or the mindshielded */
  override canBeOwned(newOwner: Mind): boolean {
    if (!super.canBeOwned(newOwner)) return false;
    if (COMMAND_POSITIONS.includes(newOwner.assignedRole ?? "")) return false;
    if (newOwner.unconvertable) return false;
    const current = newOwner.current;
    return !(current instanceof Living && current.hasTrait(Trait.Mindshield));
  }

  /** update_rev_icons_added() */
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Rev, mobOverride ?? this.owner?.current ?? null, this.hudType);
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Rev, mobOverride ?? this.owner?.current ?? null);
  }

  /** equip_rev(): only the leadership gets equipment */
  protected equipRev(): void {}

  override onGain(): void {
    this.createObjectives();
    this.equipRev();
    log(LogCategory.Attack, `${this.userkey} has been converted to the revolution!`);
    super.onGain();
  }

  override onRemoval(): void {
    this.removeObjectives();
    super.onRemoval();
  }

  override greet(): void {
    this.current?.toChat("<span class='userdanger'>You are now a revolutionary! Help your cause. Do not harm your fellow freedom fighters. You can identify your comrades by the red \"R\" icons, and your leaders by the blue \"R\" icons. Help them kill the heads to win the revolution!</span>");
    this.owner?.announceObjectives();
  }

  /** create_team(): only one revolution at a time, so join the one a head revolutionary leads */
  override createTeam(team: AntagTeam | null): void {
    if (team instanceof RevolutionTeam) {
      this.revTeam = team;
      return;
    }
    for (const A of allAntags) {
      if (A instanceof HeadRevolutionary && A.owner && A.revTeam) {
        this.revTeam = A.revTeam;
        return;
      }
    }
    this.revTeam = new RevolutionTeam();
    this.revTeam.updateObjectives();
    this.revTeam.updateHeads();
  }

  override getTeam(): RevolutionTeam | null {
    return this.revTeam;
  }

  /** create_objectives() */
  private createObjectives(): void {
    for (const O of this.revTeam?.objectives ?? []) if (!this.objectives.includes(O)) this.objectives.push(O);
  }

  /** remove_objectives() */
  private removeObjectives(): void {
    const teamObjectives = this.revTeam?.objectives ?? [];
    this.objectives = this.objectives.filter((O) => !teamObjectives.includes(O));
  }

  /** promote(): bump up to head revolutionary */
  promote(): void {
    const oldTeam = this.revTeam;
    const oldOwner = this.owner;
    if (!oldOwner) return;
    this.silent = true;
    oldOwner.removeAntagDatum(Revolutionary);
    const newRevhead = new HeadRevolutionary();
    newRevhead.silent = true;
    oldOwner.addAntagDatum(newRevhead, oldTeam);
    newRevhead.silent = false;
    oldOwner.current?.toChat("<span class='userdanger'>You have proved your devotion to revolution! You are a head revolutionary now!</span>");
  }

  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    commands.set("Promote", (admin) => this.adminPromote(admin));
    return commands;
  }

  /** admin_promote() */
  private adminPromote(admin: Mob): void {
    const O = this.owner;
    this.promote();
    messageAdmins(`${admin.userkey} has head-rev'ed ${O?.userkey}.`);
    log(LogCategory.Admin, `${admin.userkey} has head-rev'ed ${O?.userkey}.`);
  }

  /** can_be_converted(): a carbon whose mind could hold the role */
  protected canBeConverted(candidate: Mob | null): boolean {
    if (!candidate?.mind || !this.canBeOwned(candidate.mind)) return false;
    // Simple animals can't be converted
    return candidate instanceof Carbon;
  }

  /** add_revolutionary(): a head's flash brings someone into the revolution */
  addRevolutionary(revMind: Mind, stun = true): boolean {
    const current = revMind.current;
    if (!this.canBeConverted(current)) return false;
    if (stun && current instanceof Living) {
      if (current instanceof Carbon) {
        current.silent = Math.max(current.silent, 5);
        current.flashAct(1, true);
      }
      current.stun(10000);
    }
    revMind.addAntagDatum(new Revolutionary(), this.revTeam);
    revMind.specialRole = SpecialRole.Rev;
    return true;
  }

  /** farewell() */
  override farewell(): void {
    const current = this.current;
    if (current instanceof Human || current instanceof Monkey) {
      current.visibleMessage(`<span class='deconversion_message'>${escapeHtml(current.name)} looks like they just remembered their real allegiance!</span>`);
      current.toChat("<span class ='deconversion_message bold'>You are no longer a brainwashed revolutionary! Your memory is hazy from the time you were a rebel...the only thing you remember is the name of the one who brainwashed you....</span>");
    } else if (current instanceof Silicon) {
      current.visibleMessage("<span class='deconversion_message'>The frame beeps contentedly, purging the hostile memory engram from the MMI before initalizing it.</span>");
      current.toChat("<span class='userdanger'>The frame's firmware detects and deletes your neural reprogramming! You remember nothing but the name of the one who flashed you.</span>");
    }
  }

  /** remove_revolutionary(): mindshields, blunt trauma and borging call this */
  removeRevolutionary(borged: boolean, deconverter: Mob | null = null): void {
    const owner = this.owner;
    if (!owner) return;
    log(LogCategory.Attack, `${this.userkey} has been deconverted from the revolution by ${deconverter?.userkey ?? "nobody"}!`);
    if (borged) messageAdmins(`${this.userkey} has been borged while being a ${this.name}`);
    owner.specialRole = null;
    if (owner.current instanceof Carbon) owner.current.unconscious(10000);
    owner.removeAntagDatum(this.constructor as typeof Revolutionary);
  }
}

/** /datum/antagonist/rev/head */
export class HeadRevolutionary extends Revolutionary {
  override type = "/datum/antagonist/rev/head";
  override name = "Head Revolutionary";
  protected override hudType = "rev_head";

  override antagListingName(): string {
    return `${super.antagListingName()}(Leader)`;
  }
  removeClumsy = false;
  giveFlash = false;
  giveHud = true;

  override adminAdd(newOwner: Mind, admin: Mob): void {
    this.giveFlash = true;
    this.giveHud = true;
    this.removeClumsy = true;
    newOwner.addAntagDatum(this);
    messageAdmins(`${admin.userkey} has head-rev'ed ${newOwner.userkey}.`);
    log(LogCategory.Admin, `${admin.userkey} has head-rev'ed ${newOwner.userkey}.`);
    newOwner.current?.toChat("<span class='userdanger'>You are a member of the revolutionaries' leadership now!</span>");
  }

  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    const commands = super.getAdminCommands();
    commands.delete("Promote");
    commands.set("Take flash", (admin) => this.adminTakeFlash(admin));
    commands.set("Give flash", () => this.adminGiveFlash());
    commands.set("Repair flash", (admin) => this.adminRepairFlash(admin));
    commands.set("Demote", (admin) => this.adminDemote(admin));
    return commands;
  }

  /** The first flash the owner is carrying */
  private findFlash(): (Item & { burntOut: boolean; updateIcon(): void }) | null {
    const current = this.current;
    if (!current) return null;
    for (const I of getAllContents(current)) if (I.isType("/obj/item/assembly/flash")) return I as Item & { burntOut: boolean; updateIcon(): void };
    return null;
  }

  /** admin_take_flash() */
  private adminTakeFlash(admin: Mob): void {
    const flash = this.findFlash();
    if (!flash) return void admin.toChat("<span class='danger'>Deleting flash failed!</span>");
    flash.qdel();
  }

  /** admin_give_flash(): just the flash, whatever this head was set up with */
  private adminGiveFlash(): void {
    const old = [this.giveFlash, this.giveHud, this.removeClumsy] as const;
    this.giveFlash = true;
    this.giveHud = false;
    this.removeClumsy = false;
    this.equipRev();
    [this.giveFlash, this.giveHud, this.removeClumsy] = old;
  }

  /** admin_repair_flash() */
  private adminRepairFlash(admin: Mob): void {
    const flash = this.findFlash();
    if (!flash) return void admin.toChat("<span class='danger'>Repairing flash failed!</span>");
    flash.burntOut = false;
    flash.updateIcon();
  }

  /** admin_demote() */
  private adminDemote(admin: Mob): void {
    messageAdmins(`${admin.userkey} has demoted ${this.userkey} from head revolutionary.`);
    log(LogCategory.Admin, `${admin.userkey} has demoted ${this.userkey} from head revolutionary.`);
    this.demote();
  }

  /** demote(): back to the rank and file */
  demote(): void {
    const oldOwner = this.owner;
    if (!oldOwner) return;
    const oldTeam = this.revTeam;
    this.silent = true;
    oldOwner.removeAntagDatum(HeadRevolutionary);
    const newRev = new Revolutionary();
    newRev.silent = true;
    oldOwner.addAntagDatum(newRev, oldTeam);
    newRev.silent = false;
    oldOwner.current?.toChat("<span class='userdanger'>Revolution has been disappointed of your leader traits! You are a regular revolutionary now!</span>");
  }

  /** The leadership only loses the role to borging */
  override removeRevolutionary(borged: boolean, deconverter: Mob | null = null): void {
    if (borged) super.removeRevolutionary(borged, deconverter);
  }

  protected override equipRev(): void {
    const H = this.current;
    if (!(H instanceof Human) && !(H instanceof Monkey)) return;
    if (this.removeClumsy && this.owner?.assignedRole === "Clown") {
      H.toChat("Your training has allowed you to overcome your clownish nature, allowing you to wield weapons without harming yourself.");
      if (hasDNA(H)) getDNA(H).removeMutation("/datum/mutation/human/clumsy");
    }
    if (this.giveFlash && H instanceof Human) {
      const T = world.spawn<Item>("/obj/item/assembly/flash/handheld", H.getTurf());
      const where = equipInOneOfSlots(H, T, [["backpack", SLOT_IN_BACKPACK], ["left pocket", "l_store"], ["right pocket", "r_store"]]);
      if (!where) H.toChat("The Syndicate were unfortunately unable to get you a flash.");
      else H.toChat(`The flash in your ${where} will help you to persuade the crew to join your cause.`);
    }
    if (this.giveHud) {
      const S = world.spawn<Organ>("/obj/item/organ/cyberimp/eyes/hud/security/syndicate", null);
      S.insert(H, false, false);
      H.toChat("Your eyes have been implanted with a cybernetic security HUD which will help you keep track of who is mindshield-implanted, and therefore unable to be recruited.");
    }
  }
}

/** /datum/team/revolution */
export class RevolutionTeam extends AntagTeam {
  override name = "Revolution";
  private readonly maxHeadrevs = 3;

  /** The leaders first, then the rest, followed by where every living head of staff is */
  override antagListingEntry(): string {
    const heads = this.getTeamAntags(HeadRevolutionary, true);
    const all = [...new Set([...heads, ...this.getTeamAntags()])];
    const common = `<b>${this.antagListingName()}</b><br><table cellspacing=5>${all.map((A) => A.antagListingEntry()).join("")}</table>${this.antagListingFooter()}`;
    let headsReport = "<b>Heads of Staff</b><br><table cellspacing=5>";
    for (const N of getLivingHeads()) {
      const M = N.current;
      if (M) {
        headsReport += `<tr><td>${adminListingLink("pp", M.id, M.realName)}${M.client ? "" : " <i>(No Client)</i>"}${M.stat === Stat.Dead ? " <b><font color=red>(DEAD)</font></b>" : ""}</td>`;
        headsReport += `<td>${adminListingLink("pm", M.userkey ?? "", "PM", "userkey")}</td>`;
        headsReport += `<td>${adminListingLink("follow", M.id, "FLW")}</td>`;
        headsReport += `<td>${escapeHtml(M.getTurf()?.area?.name ?? "")}</td></tr>`;
      } else {
        headsReport += `<tr><td>${escapeHtml(`${N.name ?? "?"}(${N.userkey ?? "?"})`)}<i>Head body destroyed!</i></td>`;
        headsReport += `<td>${adminListingLink("pm", toUserkey(N.userkey ?? ""), "PM", "userkey")}</td></tr>`;
      }
    }
    return `${common}${headsReport}</table>`;
  }

  override isGamemodeHero(): boolean {
    return SSticker.mode?.name === "revolution";
  }

  /** update_objectives(): a mutiny objective for every head of staff not already targeted */
  updateObjectives(): void {
    const tracked = new Set(this.objectives.map((O) => (O instanceof MutinyObjective ? O.target : null)));
    for (const M of getAllHeads()) {
      if (tracked.has(M)) continue;
      const newTarget = new MutinyObjective();
      newTarget.team = this;
      newTarget.target = M;
      newTarget.updateExplanationText();
      this.objectives.push(newTarget);
    }
    for (const M of this.members) {
      const R = M.hasAntagDatum(Revolutionary);
      if (!R) continue;
      for (const O of this.objectives) if (!R.objectives.includes(O)) R.objectives.push(O);
    }
    this.addTimer(() => this.updateObjectives(), HEAD_UPDATE_PERIOD);
  }

  /** head_revolutionaries() */
  headRevolutionaries(): Mind[] {
    return this.members.filter((M) => M.hasAntagDatum(HeadRevolutionary));
  }

  /** update_heads(): promote someone when the leadership runs thin */
  updateHeads(): void {
    if (roundInProgress()) {
      const headRevolutionaries = this.headRevolutionaries();
      const heads = getAllHeads();
      const sec = getAllSec();
      if (headRevolutionaries.length < this.maxHeadrevs && headRevolutionaries.length < Math.floor(heads.length - (8 - sec.length) / 3)) {
        let promotable: Mind[] = [];
        const nonhumanPromotable: Mind[] = [];
        for (const khrushchev of this.members) {
          if (headRevolutionaries.includes(khrushchev)) continue;
          const current = khrushchev.current;
          if (!current || current.incapacitated() || current.restrained() || !current.client || current.stat === Stat.Dead) continue;
          if (!current.client.prefs.beSpecial.includes(SpecialRole.Rev)) continue;
          if (current instanceof Human) promotable.push(khrushchev);
          else nonhumanPromotable.push(khrushchev);
        }
        // If only nonhuman revolutionaries remain, one of them leads
        if (!promotable.length && nonhumanPromotable.length) promotable = nonhumanPromotable;
        if (promotable.length) pick(promotable).hasAntagDatum(Revolutionary)?.promote();
      }
    }
    this.addTimer(() => this.updateHeads(), HEAD_UPDATE_PERIOD);
  }

  override roundendReport(): string {
    if (!this.members.length) return "";
    const result: string[] = ["<div class='panel redborder'>"];
    let numRevs = 0;
    let numSurvivors = 0;
    for (const survivor of world.instancesOf(Carbon)) {
      if (survivor.stat === Stat.Dead || !survivor.userkey) continue;
      numSurvivors++;
      if (survivor.mind && isRevolutionary(survivor)) numRevs++;
    }
    if (numSurvivors) result.push(`Command's Approval Rating: <B>${100 - Math.round((numRevs / numSurvivors) * 1000) / 10}%</B><br>`);
    const headrevs = antagMinds(HeadRevolutionary, false);
    const revs = antagMinds(Revolutionary, true);
    if (headrevs.length) result.push(["<span class='header'>The head revolutionaries were:</span>", printPlayerList(headrevs, true)].join("<br>"));
    if (revs.length) result.push(["<span class='header'>The revolutionaries were:</span>", printPlayerList(revs, true)].join("<br>"));
    const heads = getAllHeads();
    if (heads.length) {
      let headText = "<span class='header'>The heads of staff were:</span><ul class='playerlist'>";
      for (const head of heads) headText += `<li>${printPlayer(head)}</li>`;
      result.push(`${headText}</ul><br>`);
    }
    result.push("</div>");
    return result.join("");
  }
}

/** get_antag_minds(): the owners of this role, of exactly this type when specific */
function antagMinds(type: typeof Revolutionary, specific: boolean): Mind[] {
  const found: Mind[] = [];
  for (const A of allAntags) {
    if (!A.owner || found.includes(A.owner)) continue;
    if (specific ? A.constructor === type : A instanceof type) found.push(A.owner);
  }
  return found;
}

/** is_revolutionary() */
export function isRevolutionary(M: Mob | null | undefined): boolean {
  return !!M?.mind?.hasAntagDatum(Revolutionary);
}

/** is_head_revolutionary() */
export function isHeadRevolutionary(M: Mob | null | undefined): boolean {
  return !!M?.mind?.hasAntagDatum(HeadRevolutionary);
}

/** /mob/living/silicon/Login(): a revolutionary who becomes a silicon is purged of it */
world.events.on("mobLogin", (mob: Mob) => {
  if (mob instanceof Silicon) mob.mind?.hasAntagDatum(Revolutionary)?.removeRevolutionary(true);
});

// mind_transfer: a revolutionary's mind resists the swap
mindswapResistantRoles.push(Revolutionary);
registerAntag(Revolutionary, HeadRevolutionary);

speciesHooks.deconvertRevolutionary = (H, user) => H.mind?.hasAntagDatum(Revolutionary)?.removeRevolutionary(false, user);

// enslave_mind_to_creator(): a revolutionary's creation joins the revolution
world.events.on("mindEnslaved", (mind: Mind, creator: Mob) => {
  creator.mind?.hasAntagDatum(Revolutionary)?.addRevolutionary(mind, false);
});

// remove_antag_for_borging() (game_mode.dm): the brain going into a cyborg leaves the revolution (and the cult, in cult.ts)
world.events.on("removeAntagForBorging", (mob: Mob) => {
  mob.mind?.hasAntagDatum(Revolutionary)?.removeRevolutionary(true);
});

// antagonists/ert/ert.dm, antagonists/official/official.dm and datums/ert.dm: emergency response teams, the
// deathsquad and CentCom officials, and the templates the admins send them from
import { escapeHtml as e } from "../../engine/atom";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import type { Mob } from "../../engine/mob";
import { settings } from "../../config";
import { AntagDatum, AntagTeam, HijackStance, registerAntag } from "./antag";
import { HolyRole } from "../mind";
import { CustomObjective, type Objective } from "./objective";
import { Human } from "../mobs/human";
import { equipOutfit } from "../jobs";
import { fullyReplaceCharacterName } from "../mobs/naming";
import { namesFile } from "../strings";
import { stationName } from "../station_name";
import { pick } from "../util";

/** /datum/team/ert: the team, and its main mission */
export class ErtTeam extends AntagTeam {
  override type = "/datum/team/ert";
  override name = "Emergency Response Team";
  mission: Objective | null = null;
}

/** /datum/antagonist/ert: Emergency Response Officer, by default a security officer */
export class Ert extends AntagDatum {
  override type = "/datum/antagonist/ert";
  override name = "Emergency Response Officer";
  ertTeam: ErtTeam | null = null;
  leader = false;
  outfit = "/datum/outfit/ert/security";
  role = "Security Officer";
  protected override antagMoodlet = "focused";
  override canHijack = HijackStance.Prevent;

  /** name_source: where the surname on the rank comes from */
  protected nameSource(): string[] {
    return namesFile("last");
  }

  override onGain(): void {
    this.updateName();
    this.forgeObjectives();
    this.equipErt();
    super.onGain();
  }

  override getTeam(): AntagTeam | null {
    return this.ertTeam;
  }

  override createTeam(newTeam: AntagTeam | null): void {
    if (newTeam instanceof ErtTeam) this.ertTeam = newTeam;
  }

  /** update_name(): "<rank> <surname>" */
  private updateName(): void {
    const current = this.owner?.current;
    if (current) fullyReplaceCharacterName(current, current.realName, `${this.role} ${pick(this.nameSource())}`);
  }

  /** forge_objectives(): the team's */
  private forgeObjectives(): void {
    if (!this.ertTeam) return;
    for (const O of this.ertTeam.objectives) if (!this.objectives.includes(O)) this.objectives.push(O);
  }

  /** equipERT() */
  private equipErt(): void {
    const H = this.owner?.current;
    if (H instanceof Human) equipOutfit(H, this.outfit);
  }

  override greet(): void {
    if (!this.ertTeam || !this.owner) return;
    this.owner.current?.toChat(`<B><font size=3 color=red>You are the ${e(this.name)}.</font></B>`);
    let missiondesc = `Your squad is being sent on a mission to ${e(stationName())} by Nanotrasen's Security Division.`;
    if (this.leader) missiondesc += " Lead your squad to ensure the completion of the mission. Board the shuttle when your team is ready.";
    else {
      missiondesc += " Follow orders given to you by your squad leader.";
      missiondesc += this.civilianCasualtiesLine();
    }
    missiondesc += `<BR><B>Your Mission</B> : ${e(this.ertTeam.mission?.explanationText ?? "")}`;
    this.owner.current?.toChat(missiondesc);
  }

  /** The squad's reminder to its followers; the deathsquad's greet() leaves it out */
  protected civilianCasualtiesLine(): string {
    return "Avoid civilian casualties when possible.";
  }
}

// The base template is the security officer, as in the original

export class ErtSecurity extends Ert {
  override type = "/datum/antagonist/ert/security";
}
export class ErtSecurityRed extends ErtSecurity {
  override type = "/datum/antagonist/ert/security/red";
  override outfit = "/datum/outfit/ert/security/alert";
}
export class ErtSecurityInquisitor extends ErtSecurity {
  override type = "/datum/antagonist/ert/security/inquisitor";
  override outfit = "/datum/outfit/ert/security/inquisitor";
}
export class ErtEngineer extends Ert {
  override type = "/datum/antagonist/ert/engineer";
  override role = "Engineer";
  override outfit = "/datum/outfit/ert/engineer";
}
export class ErtEngineerRed extends ErtEngineer {
  override type = "/datum/antagonist/ert/engineer/red";
  override outfit = "/datum/outfit/ert/engineer/alert";
}
export class ErtMedic extends Ert {
  override type = "/datum/antagonist/ert/medic";
  override role = "Medical Officer";
  override outfit = "/datum/outfit/ert/medic";
}
export class ErtMedicRed extends ErtMedic {
  override type = "/datum/antagonist/ert/medic/red";
  override outfit = "/datum/outfit/ert/medic/alert";
}
export class ErtMedicInquisitor extends ErtMedic {
  override type = "/datum/antagonist/ert/medic/inquisitor";
  override outfit = "/datum/outfit/ert/medic/inquisitor";
}
export class ErtCommander extends Ert {
  override type = "/datum/antagonist/ert/commander";
  override role = "Commander";
  override outfit = "/datum/outfit/ert/commander";
}
export class ErtCommanderRed extends ErtCommander {
  override type = "/datum/antagonist/ert/commander/red";
  override outfit = "/datum/outfit/ert/commander/alert";
}
export class ErtCommanderInquisitor extends ErtCommander {
  override type = "/datum/antagonist/ert/commander/inquisitor";
  override outfit = "/datum/outfit/ert/commander/inquisitor";
  override onGain(): void {
    super.onGain();
    if (this.owner) this.owner.holyRole = HolyRole.Priest;
  }
}
export class ErtChaplain extends Ert {
  override type = "/datum/antagonist/ert/chaplain";
  override role = "Chaplain";
  override outfit = "/datum/outfit/ert/chaplain";
  override onGain(): void {
    super.onGain();
    if (this.owner) this.owner.holyRole = HolyRole.Priest;
  }
}
export class ErtChaplainInquisitor extends ErtChaplain {
  override type = "/datum/antagonist/ert/chaplain/inquisitor";
  override outfit = "/datum/outfit/ert/chaplain/inquisitor";
}
export class ErtJanitor extends Ert {
  override type = "/datum/antagonist/ert/janitor";
  override role = "Janitor";
  override outfit = "/datum/outfit/ert/janitor";
}
export class ErtJanitorHeavy extends ErtJanitor {
  override type = "/datum/antagonist/ert/janitor/heavy";
  override role = "Heavy Duty Janitor";
  override outfit = "/datum/outfit/ert/janitor/heavy";
}

/** /datum/antagonist/ert/deathsquad: named from the commando list, and able to tell a fake disk */
export class Deathsquad extends Ert {
  override type = "/datum/antagonist/ert/deathsquad";
  override name = "Deathsquad Trooper";
  override outfit = "/datum/outfit/death_commando";
  override role = "Trooper";
  protected override nameSource(): string[] {
    return namesFile("death_commando");
  }
  override applyInnateEffects(_mobOverride: Mob | null = null): void {
    this.owner?.traits.add(Trait.DiskVerifier);
  }
  override removeInnateEffects(_mobOverride: Mob | null = null): void {
    this.owner?.traits.delete(Trait.DiskVerifier);
  }
  protected override civilianCasualtiesLine(): string {
    return "";
  }
}
export class DeathsquadLeader extends Deathsquad {
  override type = "/datum/antagonist/ert/deathsquad/leader";
  override name = "Deathsquad Officer";
  override role = "Officer";
}

/** /datum/antagonist/official: a CentCom Official, on a performance review unless a team gives the task */
export class CentcomOfficial extends AntagDatum {
  override type = "/datum/antagonist/official";
  override name = "CentCom Official";
  override showNameInCheckAntagonists = true;
  mission: Objective | null = null;
  ertTeam: ErtTeam | null = null;
  override canHijack = HijackStance.Prevent;

  override greet(): void {
    if (!this.owner) return;
    this.owner.current?.toChat("<B><font size=3 color=red>You are a CentCom Official.</font></B>");
    const task = this.ertTeam ? this.ertTeam.mission?.explanationText : this.mission?.explanationText;
    this.owner.current?.toChat(`Central Command is sending you to ${e(stationName())} with the task: ${e(task ?? "")}`);
  }

  /** equip_official() */
  private equipOfficial(): void {
    const H = this.owner?.current;
    if (!(H instanceof Human)) return;
    equipOutfit(H, "/datum/outfit/centcom_official");
    if (settings.game.enforceHumanAuthority) H.setSpecies("human");
  }

  /** create_team() keeps the team without overriding get_team(), so an official is never one of its members */
  override createTeam(newTeam: AntagTeam | null): void {
    if (newTeam instanceof ErtTeam) this.ertTeam = newTeam;
  }

  /** forge_objectives(): the team's, or a review of the station and its Captain */
  private forgeObjectives(): void {
    if (this.ertTeam) {
      for (const O of this.ertTeam.objectives) if (!this.objectives.includes(O)) this.objectives.push(O);
    } else if (!this.mission) {
      const missionobj = new CustomObjective(this.owner, `Conduct a routine performance review of ${stationName()} and its Captain.`);
      missionobj.completed = true;
      this.mission = missionobj;
      this.objectives.push(missionobj);
    }
  }

  override onGain(): void {
    this.forgeObjectives();
    super.onGain();
    this.equipOfficial();
  }
}

/** The member of a team a template can hand out */
type ErtRoleClass = new () => Ert | CentcomOfficial;

const ROLE_CLASSES = new Map<string, ErtRoleClass>(
  [ErtSecurity, ErtSecurityRed, ErtSecurityInquisitor, ErtEngineer, ErtEngineerRed, ErtMedic, ErtMedicRed, ErtMedicInquisitor, ErtCommander, ErtCommanderRed, ErtCommanderInquisitor, ErtChaplain, ErtChaplainInquisitor, ErtJanitor, ErtJanitorHeavy, Deathsquad, DeathsquadLeader, CentcomOfficial].map((C) => [new C().type, C]),
);

/** /datum/ert: a response team template, from the original's types */
export interface ErtTemplate {
  type: string;
  opendoors: boolean;
  leaderRole: ErtRoleClass;
  enforceHuman: boolean;
  roles: ErtRoleClass[];
  renameTeam: string | null;
  code: string | null;
  mission: string;
  teamsize: number;
  polldesc: string;
}

const typeOf = (v: unknown): string => String((v as { $type?: string } | null)?.$type ?? v ?? "");

/** new /datum/ert/X: the template's vars, with /datum/ert/New() filling in the poll description */
export function makeErtTemplate(type: string): ErtTemplate | null {
  if (!ertTemplateTypes().includes(type)) return null;
  const v = resolvedVars(type);
  const code = v.code ? String(v.code) : null;
  const template: ErtTemplate = {
    type,
    opendoors: v.opendoors !== false,
    leaderRole: ROLE_CLASSES.get(typeOf(v.leaderRole)) ?? ErtCommander,
    enforceHuman: v.enforceHuman !== false,
    roles: (Array.isArray(v.roles) ? v.roles : []).map((r) => ROLE_CLASSES.get(typeOf(r))).filter((C): C is ErtRoleClass => !!C),
    renameTeam: v.renameTeam ? String(v.renameTeam) : null,
    code,
    mission: String(v.mission ?? "Assist the station."),
    teamsize: Number(v.teamsize ?? 5),
    polldesc: v.polldesc ? String(v.polldesc) : `a Code ${code} Nanotrasen Emergency Response Team`,
  };
  // /datum/ert/centcom_official/New()
  if (type === "/datum/ert/centcom_official") template.mission = `Conduct a routine performance review of ${stationName()} and its Captain.`;
  return template;
}

/** subtypesof(/datum/ert) */
export function ertTemplateTypes(): string[] {
  return subtypesOf("/datum/ert").filter((t) => t !== "/datum/ert");
}
registerAntag(Ert, ErtSecurity, ErtSecurityRed, ErtSecurityInquisitor, ErtEngineer, ErtEngineerRed, ErtMedic, ErtMedicRed, ErtMedicInquisitor, ErtCommander, ErtCommanderRed, ErtCommanderInquisitor, ErtChaplain, ErtChaplainInquisitor, ErtJanitor, ErtJanitorHeavy, Deathsquad, DeathsquadLeader, CentcomOfficial);

// changelings. Ported from modules/antagonists/changeling. The important powers:
// Absorb, transform, regenerative stasis, armblade, fleshmend, adrenaline, stings, the hivemind.
// Chemicals regenerate over time, genetic points buy more powers from the evolution menu
import { removeAllEmbedded } from "../mobs/embedding";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob, MobAction } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Item as BaseItem } from "../../engine/item";
import { Human } from "../mobs/human";
import { Living, GRAB_NECK } from "../mobs/living";
import { AntagDatum, allAntags } from "./antag";
import { AssassinateObjective, DestroyObjective, DownloadObjective, EscapeObjective, EscapeWithIdentityObjective, MaroonObjective, Objective, StealObjective, activeAIs } from "./objective";
import { SpecialRole } from "./roles";
import { joinedPlayerCount, roundInProgress, roundSettingUp } from "../gamemodes/game_mode";
import { registerUI } from "../ui";
import { Subsystem, Master } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Stat } from "../../engine/mob";
import { ChatType } from "@vmstation/shared";
import { mindOf, minds, type Mind } from "../mind";
import { COMMAND_POSITIONS, JOBS, getLivingHeads } from "../jobs";
import { onCentCom } from "../levels";
import { mindswapResistantRoles } from "../spells/wizard_spells";

export interface Dna {
  name: string;
  ue: string;
  species: string;
  gender: Human["gender"];
  look: Record<string, unknown>;
}

export function dnaOf(h: Human): Dna {
  return { name: h.realName, ue: h.dnaUE, species: h.speciesId, gender: h.gender, look: { skinTone: h.skinTone, hairStyle: h.hairStyle, hairColor: h.hairColor, facialHairStyle: h.facialHairStyle, facialHairColor: h.facialHairColor, eyeColor: h.eyeColor } };
}

export function applyDna(h: Human, d: Dna) {
  h.realName = d.name;
  h.dnaUE = d.ue;
  h.gender = d.gender;
  Object.assign(h, d.look);
  h.setSpecies(d.species);
  h.updateName();
  h.updateIcon();
}

interface Power {
  id: string;
  name: string;
  icon: string;
  cost: number; // Genetic points
  chem: number; // Chemical cost to use
  desc: string;
  innate?: boolean;
  use(c: Changeling, h: Human): void | Promise<void>;
}

/** initial(geneticpoints): what a new changeling has to spend */
const STARTING_GENETIC_POINTS = 10;

export class Changeling extends AntagDatum {
  protected override greetSound = "sound/ambience/antag/ling_aler";
  override name = "Changeling";
  override roleColor = "#800080";
  chems = 20;
  chemsMax = 75;
  geneticPoints = STARTING_GENETIC_POINTS;
  /** In a changeling round: no backstabbing the other changelings */
  teamMode = false;
  /** Another changeling exists, so the objectives may pit them against each other */
  private competitiveObjectives = false;
  absorbed: Dna[] = [];
  absorbedCount = 0;
  powers = new Set<string>();
  hiveName: string;
  inStasis = false;
  stingPower: string | null = null;
  blade: BaseItem | null = null;

  constructor() {
    super();
    this.competitiveObjectives = allAntags.some((C) => C !== this && C instanceof Changeling && !!C.owner);
    this.hiveName = `${pick(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda", "Mu", "Nu", "Xi", "Omicron", "Pi", "Rho", "Sigma", "Tau", "Upsilon", "Phi", "Chi", "Psi", "Omega"])}`;
  }

  override onGain() {
    const h = this.body!;
    this.absorbed.push(dnaOf(h));
    h.grantLanguage("changeling");
    for (const p of POWERS.filter((x) => x.innate)) this.addPower(p);
    if (this.teamMode) this.forgeTeamObjectives();
    this.forgeObjectives();
    lings.add(this);
    super.onGain();
  }

  /**
   * forge_objectives(): absorbing, maybe theft, a target, and escaping. There's no escaping alone:
   * changelings aren't suited for it
   */
  /** forge_team_objectives() */
  private forgeTeamObjectives(): void {
    const type = changelingRound.teamObjectiveType;
    if (!type) return;
    const teamObjective = new type(this.owner);
    if (teamObjective.prepare()) this.objectives.push(teamObjective);
  }

  private forgeObjectives(): void {
    // A team objective may rule out escaping
    let escapeObjectivePossible = !this.objectives.some((O) => O instanceof ChangelingTeamObjective && !O.escapeObjectiveCompatible);
    switch (this.competitiveObjectives ? (this.teamMode ? rand(1, 2) : rand(1, 3)) : 1) {
      case 1: {
        const absorb = new AbsorbObjective(this.owner);
        absorb.genAmountGoal(6, 8);
        this.objectives.push(absorb);
        break;
      }
      case 2:
        this.objectives.push(new AbsorbMostObjective(this.owner));
        break;
      case 3:
        // Only outside a team: kill the other changelings
        this.objectives.push(new AbsorbChangelingObjective(this.owner));
        break;
    }
    if (prob(60)) {
      if (prob(85)) {
        const steal = new StealObjective(this.owner);
        steal.findTarget();
        this.objectives.push(steal);
      } else {
        const download = new DownloadObjective(this.owner);
        download.genAmountGoal();
        this.objectives.push(download);
      }
    }
    // A team doesn't target its own
    const pickTarget = (O: Objective) => (this.teamMode ? O.findTargetByRole(SpecialRole.Changeling, true, true) : O.findTarget());
    if (activeAIs().length && prob(100 / Math.max(1, joinedPlayerCount()))) {
      const destroy = new DestroyObjective(this.owner);
      destroy.findTarget();
      this.objectives.push(destroy);
    } else if (prob(70)) {
      const kill = new AssassinateObjective(this.owner);
      pickTarget(kill);
      this.objectives.push(kill);
    } else {
      const maroon = new MaroonObjective(this.owner);
      pickTarget(maroon);
      this.objectives.push(maroon);
      if (escapeObjectivePossible && !this.objectives.some((O) => O instanceof EscapeObjective)) {
        const identityTheft = new EscapeWithIdentityObjective(this.owner);
        identityTheft.target = maroon.target;
        identityTheft.updateExplanationText();
        this.objectives.push(identityTheft);
        escapeObjectivePossible = false;
      }
    }
    if (escapeObjectivePossible && !this.objectives.some((O) => O instanceof EscapeObjective)) {
      if (prob(50)) this.objectives.push(new EscapeObjective(this.owner));
      else {
        const identityTheft = new EscapeWithIdentityObjective(this.owner);
        pickTarget(identityTheft);
        this.objectives.push(identityTheft);
      }
    }
  }

  override greet() {
    this.announceRole();
    this.body?.toChat(`<span class='boldannounce'>We are ${escapeHtml(this.body!.realName)}. We can absorb people (grab them by the neck and use Absorb DNA) to take their identity. Our hivemind is :g. Use the Evolution Menu to gain new powers.</span>`);
  }

  addPower(p: Power) {
    this.powers.add(p.id);
    this.body?.addAction({ id: `ling_${p.id}`, name: p.name, icon: "icons/mob/actions/actions_changeling", state: p.icon, use: () => this.usePower(p) } as MobAction);
  }

  async usePower(p: Power) {
    const h = this.body;
    if (!h || h.destroyed) return;
    if (this.inStasis && p.id !== "revive") {
      h.toChat("<span class='warning'>We are regenerating!</span>");
      return;
    }
    if (h.stat === Stat.Dead && p.id !== "fakedeath" && p.id !== "revive") return;
    if (this.chems < p.chem) {
      h.toChat(`<span class='warning'>We require at least ${p.chem} units of chemicals to do that!</span>`);
      return;
    }
    this.chems -= p.chem;
    h.changeNextMove(5);
    await p.use(this, h);
    h.updateHud();
  }

  override roundendReport() {
    return super.roundendReport() + `<br>Absorbed ${this.absorbedCount} genomes.`;
  }
}

/** /datum/objective/absorb: extract a number of genomes */
class AbsorbObjective extends Objective {
  override name = "absorb";

  /** gen_amount_goal(): never more than the people there are to absorb */
  genAmountGoal(lowbound = 4, highbound = 6): number {
    this.targetAmount = rand(lowbound, highbound);
    const owners = this.getOwners();
    // Counting yourself: an automatic win when nobody else is around
    let possible = 1;
    if (roundSettingUp()) {
      for (const P of world.players) if (P.connected && P.inLobby && P.ready && !(P.mind && owners.includes(P.mind))) possible++;
    } else if (roundInProgress()) {
      for (const P of world.players) {
        const H = P.mob;
        if (H instanceof Human && H.mind && !H.mind.hasAntagDatum(Changeling) && !owners.includes(H.mind)) possible++;
      }
    }
    this.targetAmount = Math.min(this.targetAmount, possible);
    this.updateExplanationText();
    return this.targetAmount;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = `Extract ${this.targetAmount} compatible genome${this.targetAmount === 1 ? "" : "s"}.`;
  }

  override checkCompletion(): boolean {
    let absorbed = 0;
    for (const M of this.getOwners()) absorbed += M.hasAntagDatum(Changeling)?.absorbedCount ?? 0;
    return absorbed >= this.targetAmount;
  }
}

/** /datum/objective/absorb_most */
class AbsorbMostObjective extends Objective {
  override name = "absorb most";
  override explanationText = "Extract more compatible genomes than any other Changeling.";

  override checkCompletion(): boolean {
    let absorbed = 0;
    for (const M of this.getOwners()) absorbed += M.hasAntagDatum(Changeling)?.absorbedCount ?? 0;
    for (const other of allAntags) {
      if (!(other instanceof Changeling) || !other.owner || other.owner === this.owner || other.absorbedCount < absorbed) continue;
      return false;
    }
    return true;
  }
}

/** /datum/objective/absorb_changeling: gaining another changeling's genetic points shows it was absorbed */
class AbsorbChangelingObjective extends Objective {
  override name = "absorb changeling";
  override explanationText = "Absorb another Changeling.";

  override checkCompletion(): boolean {
    for (const M of this.getOwners()) {
      const changeling = M.hasAntagDatum(Changeling);
      if (!changeling) continue;
      let total = changeling.geneticPoints;
      for (const id of changeling.powers) total += POWERS.find((p) => p.id === id && !p.innate)?.cost ?? 0;
      if (total > STARTING_GENETIC_POINTS) return true;
    }
    return false;
  }
}

/** Minds holding a changeling datum (get_antag_minds(/datum/antagonist/changeling, TRUE)) */
function changelingMinds(): Mind[] {
  return allAntags.filter((A): A is Changeling => A instanceof Changeling).map((A) => A.owner).filter((M): M is Mind => !!M);
}

/** The heads of the departments a job answers to (get_department_heads()) */
function departmentHeads(title: string | null): readonly string[] {
  return title ? JOBS.get(title)?.departmentHead ?? [] : [];
}

/** /datum/objective/changeling_team_objective: shared by every changeling of a changeling round */
abstract class ChangelingTeamObjective extends Objective {
  // Suicide is not teamwork!
  override martyrCompatible = false;
  override explanationText = "Changeling Friendship!";
  /** The fewest changelings that can take this objective on */
  static readonly minLings: number = 3;
  readonly escapeObjectiveCompatible: boolean = false;

  /** prepare(): false when the objective can't be set up, and should be dropped */
  abstract prepare(): boolean;
}

/** The department heads impersonate_department picks from, with the department each one leads */
const IMPERSONATED_DEPARTMENTS: Readonly<Record<string, string>> = {
  "Head of Security": "security",
  "Research Director": "science",
  "Chief Engineer": "engineering",
  "Chief Medical Officer": "medical",
};

/**
 * /datum/objective/changeling_team_objective/impersonate_department: as many members of one department as there
 * are changelings must be killed, and replaced by changelings wearing their faces on the escape shuttle
 */
class ImpersonateDepartmentObjective extends ChangelingTeamObjective {
  override explanationText = "Ensure X department are killed, impersonated, and replaced by Changelings";
  /** Picks the heads of staff instead of one department */
  protected readonly commandStaffOnly: boolean = false;
  private departmentMinds: Mind[] = [];
  private departmentRealNames: string[] = [];
  private departmentString = "";

  override prepare(): boolean {
    const result = this.commandStaffOnly ? this.getHeads() : this.getDepartmentStaff();
    if (!result) return false;
    this.updateExplanationText();
    return true;
  }

  private getDepartmentStaff(): boolean {
    this.departmentMinds = [];
    this.departmentRealNames = [];
    const departmentHead = pick(Object.keys(IMPERSONATED_DEPARTMENTS));
    this.departmentString = IMPERSONATED_DEPARTMENTS[departmentHead];
    const changelings = changelingMinds();
    let lingCount = changelings.length;
    for (const M of minds) {
      if (changelings.includes(M)) continue;
      if (!departmentHeads(M.assignedRole).includes(departmentHead)) continue;
      if (!lingCount) break;
      lingCount--;
      this.departmentMinds.push(M);
      this.departmentRealNames.push(M.current instanceof Human ? M.current.realName : M.name ?? "");
    }
    if (this.departmentMinds.length) return true;
    log(LogCategory.Game, `${this.constructor.name} has failed to find department staff, and has removed itself. the round will continue normally`);
    return false;
  }

  /** Between minLings and every command position, but never more heads than there are changelings to fill them */
  private getHeads(): boolean {
    this.departmentMinds = [];
    this.departmentRealNames = [];
    const changelings = changelingMinds();
    let neededHeads = Math.min(changelings.length, rand(ChangelingTeamObjective.minLings, COMMAND_POSITIONS.length));
    for (const head of getLivingHeads()) {
      // Looking at you, HoP
      if (changelings.includes(head)) continue;
      if (!neededHeads) break;
      this.departmentMinds.push(head);
      this.departmentRealNames.push(head.current instanceof Human ? head.current.realName : head.name ?? "");
      neededHeads--;
    }
    if (this.departmentMinds.length) return true;
    log(LogCategory.Game, `${this.constructor.name} has failed to find department heads, and has removed itself. the round will continue normally`);
    return false;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    if (!this.departmentRealNames.length || !this.departmentMinds.length) {
      // Something went wrong: give them a win
      this.explanationText = "Free Objective";
      return;
    }
    const people = this.departmentMinds.map((M) => `${M.name} the ${M.assignedRole}`).join(", ");
    this.explanationText = this.commandStaffOnly
      ? `Ensure changelings impersonate and escape as the following heads of staff: ${people}, while the real heads are dead. This is a team objective.`
      : `Ensure changelings impersonate and escape as the following members of the ${this.departmentString} department: ${people}, while the real members are dead. This is a team objective.`;
  }

  override checkCompletion(): boolean {
    // Something went wrong: give them a win
    if (!this.departmentRealNames.length || !this.departmentMinds.length) return true;
    // Any of the real staff who made it to Central Command alive fails it
    for (const M of this.departmentMinds) {
      if (M.hasAntagDatum(Changeling)) continue;
      if (M.current && M.current.stat !== Stat.Dead && onCentCom(M.current)) return false;
    }
    // Each living changeling at Central Command wearing one of their faces accounts for one of them
    const checkNames = [...this.departmentRealNames];
    let success = 0;
    for (const changeling of changelingMinds()) {
      if (success >= this.departmentMinds.length) return true;
      const H = changeling.current;
      if (!(H instanceof Human) || H.stat === Stat.Dead || !onCentCom(H)) continue;
      const i = checkNames.indexOf(H.realName);
      if (i < 0) continue;
      checkNames.splice(i, 1);
      success++;
    }
    return success >= this.departmentMinds.length;
  }
}

/** /datum/objective/changeling_team_objective/impersonate_department/impersonate_heads */
class ImpersonateHeadsObjective extends ImpersonateDepartmentObjective {
  override explanationText = "Have X or more heads of staff escape on the shuttle disguised as heads, while the real heads are dead";
  protected override readonly commandStaffOnly = true;
}

type ChangelingTeamObjectiveType = (new (owner: Mind | null) => ChangelingTeamObjective) & { readonly minLings: number };

/** subtypesof(/datum/objective/changeling_team_objective) */
export const CHANGELING_TEAM_OBJECTIVES: readonly ChangelingTeamObjectiveType[] = [ImpersonateDepartmentObjective, ImpersonateHeadsObjective];

/** GLOB.changeling_team_objective_type: when set, every changeling is handed this objective */
export const changelingRound = { teamObjectiveType: null as ChangelingTeamObjectiveType | null };

const lings = new Set<Changeling>();
export function lingOf(m: Mob | null | undefined): Changeling | null {
  return m?.mind?.hasAntagDatum(Changeling) ?? null;
}

// ---- the powers ----
const POWERS: Power[] = [
  {
    id: "absorb", name: "Absorb DNA", icon: "absorb_dna", cost: 0, chem: 0, innate: true,
    desc: "Absorb the DNA of our victim. Requires a neck grab.",
    async use(c, h) {
      const target = h.pulling;
      if (!(target instanceof Human) || h.grabState < GRAB_NECK) {
        h.toChat("<span class='warning'>We must be tightly grabbing a creature by the neck to absorb them!</span>");
        return;
      }
      if (target.mind?.hasAntagDatum(Changeling)) {
        h.toChat("<span class='warning'>We can't absorb another changeling... yet.</span>");
        return;
      }
      for (const stage of [1, 2, 3]) {
        if (stage === 1) h.toChat("<span class='notice'>This creature is compatible. We must hold still...</span>");
        if (stage === 2) h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} extends a proboscis!</span>`, "<span class='notice'>We extend a proboscis.</span>", undefined, h);
        if (stage === 3) {
          h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} stabs ${escapeHtml(target.name)} with the proboscis!</span>`, `<span class='notice'>We stab ${escapeHtml(target.name)} with the proboscis.</span>`, undefined, h);
          target.toChat("<span class='userdanger'>You feel a sharp stabbing pain!</span>");
          target.adjustBruteLoss(60);
        }
        if (!(await h.doAfter(150, target, { needHands: false })) || h.pulling !== target) {
          h.toChat("<span class='warning'>Our absorption of the creature has been interrupted!</span>");
          return;
        }
      }
      h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} sucks the fluids from ${escapeHtml(target.name)}!</span>`, `<span class='notice'>We have absorbed ${escapeHtml(target.name)}.</span>`, undefined, h);
      c.absorbed.push(dnaOf(target));
      c.absorbedCount++;
      c.geneticPoints += 2;
      c.chems = Math.min(c.chemsMax, c.chems + 10);
      target.death();
      target.husked = true;
      target.updateIcon();
      log(LogCategory.Attack, `${h.ckey}/${h.name} absorbed ${target.ckey ?? "npc"}/${target.realName}`);
    },
  },
  {
    id: "transform", name: "Transform", icon: "transform", cost: 0, chem: 5, innate: true,
    desc: "We take on the appearance and voice of one we have absorbed.",
    use(c, h) {
      if (c.absorbed.length < 2) {
        h.toChat("<span class='warning'>We have no other DNA to become!</span>");
        c.chems += 5;
        return;
      }
      h.client?.openWindow({ id: "picker:lingtransform", kind: "picker", title: "Transform", width: 280, height: 360, data: { ui: "lingpick", action: "transform", arg: "i", options: c.absorbed.map((d, i) => ({ id: String(i), name: d.name })) } });
    },
  },
  {
    id: "fakedeath", name: "Reviving Stasis", icon: "fake_death", cost: 0, chem: 15, innate: true,
    desc: "We fall into a stasis, allowing us to regenerate and trick our enemies.",
    use(c, h) {
      c.inStasis = true;
      if (h.stat !== Stat.Dead) {
        h.death();
        h.toChat("<span class='notice'>We begin our stasis, preparing energy to arise once more.</span>");
      }
      h.addTimer(() => {
        c.inStasis = false;
        if (h.destroyed) return;
        h.toChat("<span class='notice'>We are ready to revive.</span>");
        h.addAction({ id: "ling_revive", name: "Revive", icon: "icons/mob/actions/actions_changeling", state: "revive", use: () => {
          h.fullyHeal(true);
          h.revive(true);
          removeAllEmbedded(h);
          h.removeAction("ling_revive");
          h.toChat("<span class='notice'>We have regenerated.</span>");
          h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} appears to wake from the dead, having healed all wounds!</span>`);
        } });
      }, 400);
    },
  },
  {
    id: "hivemind", name: "Hivemind", icon: "hivemind_channel", cost: 0, chem: 0, innate: true,
    desc: "Talk to other changelings with :g",
    use(c, h) {
      h.toChat("<span class='changeling'>Prefix your message with :g to speak to the hivemind.</span>");
    },
  },
  {
    id: "evolution", name: "Evolution Menu", icon: "panacea", cost: 0, chem: 0, innate: true,
    desc: "Buy new powers with genetic points.",
    use(c, h) {
      openEvolution(c, h);
    },
  },
  {
    id: "armblade", name: "Arm Blade", icon: "armblade", cost: 2, chem: 20,
    desc: "We reform one of our arms into a deadly blade.",
    use(c, h) {
      if (c.blade && !c.blade.destroyed) {
        h.visibleMessage(`<span class='warning'>With a sickening crunch, ${escapeHtml(h.name)} reforms their blade into an arm!</span>`);
        c.blade.qdel();
        c.blade = null;
        c.chems += 20;
        return;
      }
      if (h.getActiveHeld()) {
        h.toChat("<span class='warning'>Our active hand must be empty!</span>");
        c.chems += 20;
        return;
      }
      const blade = world.spawn<BaseItem>("/obj/item/melee/arm_blade", h.getTurf());
      blade.itemFlags |= 2; // NODROP
      h.putInActiveHand(blade);
      c.blade = blade;
      h.visibleMessage(`<span class='warning'>A grotesque blade forms around ${escapeHtml(h.name)}'s arm!</span>`);
      h.playSound("sound/effects/blobattack.ogg", 30, true);
    },
  },
  {
    id: "fleshmend", name: "Fleshmend", icon: "fleshmend", cost: 2, chem: 20,
    desc: "Our flesh rapidly regenerates, healing our burns, bruises and shortness of breath.",
    use(c, h) {
      h.toChat("<span class='notice'>We begin to heal rapidly.</span>");
      let n = 0;
      const tick = () => {
        if (h.destroyed || n++ >= 10) return;
        h.adjustBruteLoss(-10);
        h.adjustFireLoss(-5);
        h.adjustOxyLoss(-10);
        h.addTimer(tick, 10);
      };
      tick();
    },
  },
  {
    id: "adrenaline", name: "Adrenaline Sacs", icon: "adrenaline", cost: 2, chem: 30,
    desc: "We evolve additional sacs of adrenaline throughout our body, allowing us to get up instantly.",
    use(c, h) {
      h.toChat("<span class='notice'>Energy rushes through us.</span>");
      h.stunnedUntil = h.knockdownUntil = h.paralyzedUntil = h.unconsciousUntil = 0;
      h.adjustStaminaLoss(-100);
      if (h.resting) h.setResting(false, true);
      h.updateMobility();
    },
  },
  {
    id: "shriek", name: "Resonant Shriek", icon: "resonant_shriek", cost: 1, chem: 20,
    desc: "Our lungs and vocal cords shift, allowing us to briefly emit a noise that deafens and confuses the weak-minded.",
    use(c, h) {
      for (const m of world.mobsInView(h, 4)) {
        if (!(m instanceof Living) || m === h || lingOf(m)) continue;
        m.earDeaf = Math.max(m.earDeaf, 30);
        m.confused = Math.max(m.confused, 20);
        m.jitteriness += 50;
        m.toChat("<span class='userdanger'>You hear a ear piercing shriek and your senses dull!</span>");
      }
      for (const t of world.turfsInRange(h, 4)) for (const l of t.contents) if ((l as any).breakLightTube && prob(70)) (l as any).breakLightTube();
      h.playSound("sound/effects/screech.ogg", 100, true);
    },
  },
  {
    id: "sting_extract", name: "Extract DNA Sting", icon: "sting_extract", cost: 0, chem: 0, innate: true,
    desc: "We stealthily sting a target and extract their DNA (middle click a target with the sting ready).",
    use(c, h) {
      c.stingPower = c.stingPower === "extract" ? null : "extract";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare to extract DNA. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
  {
    id: "sting_blind", name: "Blind Sting", icon: "sting_blind", cost: 1, chem: 0,
    desc: "We temporarily blind our victim.",
    use(c, h) {
      c.stingPower = c.stingPower === "blind" ? null : "blind";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare our blind sting. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
  {
    id: "sting_mute", name: "Mute Sting", icon: "sting_mute", cost: 2, chem: 0,
    desc: "We silently sting our victim, completely silencing them for a short time.",
    use(c, h) {
      c.stingPower = c.stingPower === "mute" ? null : "mute";
      h.toChat(`<span class='notice'>${c.stingPower ? "We prepare our mute sting. Middle click a target." : "We retract our sting."}</span>`);
    },
  },
];

/** Stinging: middle click (the original MiddleClickOn for carbons) */
world.events.on("middleClick", (user: Mob, target: Mob) => {
  if (user instanceof Human) sting(user, target);
});
function sting(self: Human, target: Mob) {
  const c = lingOf(self);
  if (!c?.stingPower || !(target instanceof Human) || target === self) return;
  if (Math.max(Math.abs(target.x - self.x), Math.abs(target.y - self.y)) > 2) return;
  const costs: Record<string, number> = { extract: 25, blind: 20, mute: 20 };
  if (c.chems < costs[c.stingPower]) {
    self.toChat("<span class='warning'>Not enough chemicals!</span>");
    return;
  }
  c.chems -= costs[c.stingPower];
  self.changeNextMove(5);
  log(LogCategory.Attack, `${self.ckey} used ${c.stingPower} sting on ${target.ckey ?? "npc"}/${target.name}`);
  switch (c.stingPower) {
    case "extract":
      c.absorbed.push(dnaOf(target));
      self.toChat(`<span class='notice'>We extract the DNA of ${escapeHtml(target.realName)}.</span>`);
      break;
    case "blind":
      target.eyeBlind = Math.max(target.eyeBlind, 20);
      target.eyeBlurry = Math.max(target.eyeBlurry, 40);
      target.toChat("<span class='danger'>Your eyes burn horrifically!</span>");
      break;
    case "mute":
      target.silent = Math.max(target.silent, 30);
      break;
  }
  target.toChat("<span class='warning'>You feel a tiny prick.</span>");
  c.stingPower = null;
}

function openEvolution(c: Changeling, h: Human) {
  h.client?.openWindow({
    id: "lingevo",
    kind: "lingevo",
    title: "Changeling Evolution Menu",
    width: 420,
    height: 480,
    data: { points: c.geneticPoints, powers: POWERS.filter((p) => !p.innate).map((p) => ({ id: p.id, name: p.name, desc: p.desc, cost: p.cost, owned: c.powers.has(p.id) })) },
  });
}

registerUI("lingevo", (p, action, params) => {
  const h = p.mob as Human;
  const c = lingOf(h);
  if (!c || action !== "buy") return;
  const pw = POWERS.find((x) => x.id === params.id);
  if (!pw || pw.innate || c.powers.has(pw.id) || c.geneticPoints < pw.cost) return;
  c.geneticPoints -= pw.cost;
  c.addPower(pw);
  h.toChat(`<span class='notice'>We have evolved ${escapeHtml(pw.name)}.</span>`);
  openEvolution(c, h);
});
registerUI("lingpick", (p, action, params) => {
  const h = p.mob as Human;
  const c = lingOf(h);
  const d = c?.absorbed[Number(params.i)];
  if (!c || !d || action !== "transform") return;
  applyDna(h, d);
  h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} transforms!</span>`);
  h.toChat(`<span class='notice'>We transform into ${escapeHtml(d.name)}.</span>`);
});

/** chem regen: 1 per second like the original */
class ChangelingSubsystem extends Subsystem {
  override name = "changelings";
  override wait = 10;
  override priority = 85;
  override fire() {
    for (const c of lings) {
      if (!c.body || c.body.destroyed) continue;
      c.chems = Math.min(c.chemsMax, c.chems + (c.body.stat === Stat.Dead ? 0.5 : 1));
      (c.body as any).extraStatus = [["Chemical Storage", `${Math.round(c.chems)}/${c.chemsMax}`], ["Absorbed DNA", String(c.absorbed.length)]];
    }
  }
}
Master.add(new ChangelingSubsystem());

world.events.on("hivemindSay", (m: Mob, text: string, result: { handled: boolean }, channel?: string) => {
  if (channel && channel !== "changeling") return;
  if (m instanceof Human && hivemindSay(m, text)) result.handled = true;
});

/** Hivemind chat (:g) */
export function hivemindSay(h: Human, text: string) {
  const c = lingOf(h);
  if (!c) return false;
  for (const l of lings) l.body?.toChat(`<span class='changeling'><b>${escapeHtml(c.hiveName)}:</b> ${escapeHtml(text)}</span>`, ChatType.Say);
  for (const p of world.players) if (p.mob?.isType("/mob/dead")) p.toChat(`<span class='changeling'><b>${escapeHtml(c.hiveName)} (${escapeHtml(h.realName)}):</b> ${escapeHtml(text)}</span>`, ChatType.Deadchat);
  log(LogCategory.Say, `HIVEMIND ${h.ckey}/${c.hiveName}: ${text}`);
  return true;
}

export function makeChangeling(h: Human) {
  return mindOf(h).addAntagDatum(new Changeling());
}

/** The armblade item */
export class ArmBlade extends BaseItem {
  override type = "/obj/item/melee/arm_blade";
  override initialize() {
    super.initialize();
    this.force = 25;
    this.sharpness = 1;
    this.toolBehaviour = "crowbar"; // Armblades pry open airlocks in the original (with a delay, but whatever)
    (this as any).forceOpenDoors = true;
  }
}
registerType("/obj/item/melee/arm_blade", ArmBlade);


// mind_transfer: a changeling's mind resists the swap
mindswapResistantRoles.push(Changeling);

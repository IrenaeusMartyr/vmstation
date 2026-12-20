// Internal affairs agents, ported from modules/antagonists/traitor/IAA/internal_affairs.dm. Each agent hunts the
// next one along a ring; killing a target hands the agent that target's own targets, and the last agent standing
// is told to go out in a blaze of glory. An integrated pinpointer points at the current target.
import { registerAntag } from "./antag";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { dirTo } from "@vmstation/shared";
import { SSprocessing } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { defineStatus, applyStatus, removeStatus, type StatusEffect } from "../status_effects";
import { SSticker } from "../ticker";
import type { Mind } from "../mind";
import { EscapeObjective, InternalAssassinateObjective, InternalDestroyObjective, SurviveObjective, type Objective } from "./objective";
import { Traitor, TraitorKind } from "./traitor";
import { pick, prob, rand } from "../util";

const e = escapeHtml;

/** PINPOINTER_MINIMUM_RANGE */
const PINPOINTER_MINIMUM_RANGE = 15;
/** PINPOINTER_EXTRA_RANDOM_RANGE */
const PINPOINTER_EXTRA_RANDOM_RANGE = 10;
/** PINPOINTER_PING_TIME */
const PINPOINTER_PING_TIME = 4000;
/** The pinpointer's range bands */
const PINPOINTER_RANGE_MID = 8;
const PINPOINTER_RANGE_FAR = 16;
/** PROB_ACTUAL_TRAITOR: the chance an agent is secretly working for the Syndicate */
const PROB_ACTUAL_TRAITOR = 20;
/** TRAITOR_AGENT_ROLE */
const TRAITOR_AGENT_ROLE = "Syndicate External Affairs Agent";
const AGENT_PINPOINTER = "agent_pinpointer";

/** The crimes an agent's target is suspected of, or framed for */
const CRIMES = [
  "distribution of contraband", "unauthorized erotic action on duty", "embezzlement", "piloting under the influence", "dereliction of duty",
  "syndicate collaboration", "mutiny", "multiple homicides", "corporate espionage", "receiving bribes", "malpractice", "worship of prohibited life forms",
  "possession of profane texts", "murder", "arson", "insulting their manager", "grand theft", "conspiracy", "attempting to unionize", "vandalism",
  "gross incompetence",
];

type InternalObjective = InternalAssassinateObjective | InternalDestroyObjective;

/** is_internal_objective() */
export function isInternalObjective(O: Objective): O is InternalObjective {
  return O instanceof InternalAssassinateObjective || O instanceof InternalDestroyObjective;
}

// ---- the agent pinpointer ----

/** What the pinpointer alert shows, kept in the status effect's data */
interface PinpointerReading {
  state: string;
  dir: number;
}

/** /datum/status_effect/agent_pinpointer/scan_for_target(): the first internal target still alive */
function scanForTarget(owner: Living): Living | null {
  for (const O of owner.mind?.getAllObjectives() ?? []) {
    if (!isInternalObjective(O)) continue;
    const current = O.target?.current;
    return current instanceof Living && current.stat !== Stat.Dead ? current : null;
  }
  return null;
}

/** /datum/status_effect/agent_pinpointer/point_to_target() */
function pointToTarget(owner: Living, scanTarget: Living | null): PinpointerReading {
  const here = owner.getTurf();
  const there = scanTarget?.getTurf();
  if (!here || !there || here.z !== there.z) return { state: "pinonnull", dir: 2 };
  if (Math.hypot(there.x - here.x, there.y - here.y) <= PINPOINTER_MINIMUM_RANGE + rand(0, PINPOINTER_EXTRA_RANDOM_RANGE)) return { state: "pinondirect", dir: 2 };
  const dir = dirTo(here.x, here.y, there.x, there.y);
  const dist = Math.max(Math.abs(there.x - here.x), Math.abs(there.y - here.y));
  return { state: dist <= PINPOINTER_RANGE_MID ? "pinonclose" : dist <= PINPOINTER_RANGE_FAR ? "pinonmedium" : "pinonfar", dir };
}

const reading = (s: StatusEffect) => s.data.reading as PinpointerReading | undefined;
defineStatus({
  id: AGENT_PINPOINTER,
  duration: -1,
  tickInterval: PINPOINTER_PING_TIME,
  alert: AGENT_PINPOINTER,
  alertState: (s) => reading(s)?.state ?? "pinonnull",
  alertDir: (s) => reading(s)?.dir ?? 2,
  tick: (s) => {
    s.data.reading = pointToTarget(s.owner, scanForTarget(s.owner));
    s.owner.updateHud();
  },
});

// ---- the agent ----

/** /datum/antagonist/traitor/internal_affairs */
export class InternalAffairsAgent extends Traitor {
  override type = "/datum/antagonist/traitor/internal_affairs";
  override name = "Internal Affairs Agent";
  override employer = "Nanotrasen";
  override specialRole = "internal affairs agent";
  /** Secretly working for the Syndicate */
  syndicate = false;
  /** Every other agent is dead */
  lastManStanding = false;
  /** The targets taken over from eliminated agents */
  private readonly targetsStolen: Mind[] = [];

  override onGain(): void {
    SSprocessing.processing.add(this);
    super.onGain();
  }

  override onRemoval(): void {
    SSprocessing.processing.delete(this);
    super.onRemoval();
  }

  override applyInnateEffects(mobOverride: Mob | null = null): void {
    super.applyInnateEffects(mobOverride);
    const current = mobOverride ?? this.owner?.current;
    if (current instanceof Living) applyStatus(current, AGENT_PINPOINTER);
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    super.removeInnateEffects(mobOverride);
    const current = mobOverride ?? this.owner?.current;
    if (current instanceof Living) removeStatus(current, AGENT_PINPOINTER);
  }

  /** process(): iaa_process() */
  process(): unknown {
    if (this.destroyed || !this.owner) return PROCESS_KILL;
    this.iaaProcess();
    return undefined;
  }

  /** reinstate_escape_objective(): the escape objective comes back once martyrdom is off */
  protected override reinstateEscapeObjective(): void {
    super.reinstateEscapeObjective();
    this.objectives.push(this.newEscapeObjective());
  }

  private newEscapeObjective(): Objective {
    return this.traitorKind === TraitorKind.Human ? new EscapeObjective(this.owner) : new SurviveObjective(this.owner);
  }

  /** steal_targets(): an eliminated agent's targets become this one's */
  private stealTargets(victim: Mind): void {
    const current = this.owner?.current;
    if (!current || current.stat === Stat.Dead) return;
    current.toChat(`<span class='userdanger'> Target eliminated: ${e(victim.name ?? "")}</span>`);
    for (const O of victim.getAllObjectives()) {
      if (!isInternalObjective(O) || !O.target || O.target === this.owner || this.targetsStolen.includes(O.target)) continue;
      const stolen = O instanceof InternalAssassinateObjective ? new InternalAssassinateObjective(this.owner) : new InternalDestroyObjective(this.owner);
      stolen.target = O.target;
      stolen.updateExplanationText();
      this.objectives.push(stolen);
      this.targetsStolen.push(O.target);
      const statusText = O.checkCompletion() ? "neutralised" : "active";
      current.toChat(`<span class='userdanger'> New target added to database: ${e(O.target.name ?? "")} (${statusText}) </span>`);
    }
    this.lastManStanding = this.objectives.filter(isInternalObjective).every((O) => O.checkCompletion());
    if (!this.lastManStanding) return;
    if (this.syndicate) current.toChat("<span class='userdanger'> All the loyalist agents are dead, and no more is required of you. Die a glorious death, agent. </span>");
    else current.toChat("<span class='userdanger'> All the other agents are dead, and you're the last loose end. Stage a Syndicate terrorist attack to cover up for today's events. You no longer have any limits on collateral damage.</span>");
    this.replaceEscapeObjective();
  }

  /** iaa_process(): eliminated targets hand over their own, and survivors take them back */
  private iaaProcess(): void {
    const current = this.owner?.current;
    if (!current || current.stat === Stat.Dead) return;
    for (const O of this.objectives.filter(isInternalObjective)) {
      if (!O.target) continue;
      if (O.checkCompletion()) {
        if (O.stolen) continue;
        this.stealTargets(O.target);
        O.stolen = true;
      } else if (O.stolen) {
        let failMsg = `<span class='userdanger'>Your sensors tell you that ${e(O.target.current?.realName ?? O.target.name ?? "")}, one of the targets you were meant to have killed, pulled one over on you, and is still alive - do the job properly this time! </span>`;
        if (this.lastManStanding) {
          if (this.syndicate) failMsg += "<span class='userdanger'> You no longer have permission to die. </span>";
          else failMsg += "<span class='userdanger'> The truth could still slip out!<B><font size=5 color=red> Cease any terrorist actions as soon as possible, unneeded property damage or loss of employee life will lead to your contract being terminated.</font></B></span>";
          this.reinstateEscapeObjective();
          this.lastManStanding = false;
        }
        current.toChat(failMsg);
        O.stolen = false;
      }
    }
  }

  /** forge_iaa_objectives(): the target from the mode's ring, and sometimes a Syndicate objective on top */
  private forgeIaaObjectives(): void {
    const targetMind = this.owner ? SSticker.mode?.targetList.get(this.owner) : undefined;
    if (!targetMind) return;
    const kill = targetMind.current instanceof Silicon ? new InternalDestroyObjective(this.owner) : new InternalAssassinateObjective(this.owner);
    kill.target = targetMind;
    kill.updateExplanationText();
    this.objectives.push(kill);
    // Optional traitor objective
    if (prob(PROB_ACTUAL_TRAITOR)) {
      this.employer = "The Syndicate";
      if (this.owner) this.owner.specialRole = TRAITOR_AGENT_ROLE;
      this.specialRole = TRAITOR_AGENT_ROLE;
      this.syndicate = true;
      this.forgeSingleObjective();
    }
  }

  protected override forgeTraitorObjectives(): void {
    this.forgeIaaObjectives();
    this.objectives.push(this.newEscapeObjective());
  }

  /** greet_iaa() */
  override greet(): void {
    const current = this.owner?.current;
    if (!current) return;
    const crime = pick(CRIMES);
    current.toChat(`<span class='userdanger'>You are the ${e(this.specialRole)}.</span>`);
    if (this.syndicate) {
      current.toChat(`<span class='userdanger'>Your target has been framed for ${crime}, and you have been tasked with eliminating them to prevent them defending themselves in court.</span>`);
      current.toChat("<B><font size=5 color=red>Any damage you cause will be a further embarrassment to Nanotrasen, so you have no limits on collateral damage.</font></B>");
      current.toChat("<span class='userdanger'> You have been provided with a standard uplink to accomplish your task. </span>");
    } else {
      current.toChat(`<span class='userdanger'>Your target is suspected of ${crime}, and you have been tasked with eliminating them by any means necessary to avoid a costly and embarrassing public trial.</span>`);
      current.toChat("<B><font size=5 color=red>While you have a license to kill, unneeded property damage or loss of employee life will lead to your contract being terminated.</font></B>");
      current.toChat("<span class='userdanger'>For the sake of plausible deniability, you have been equipped with an array of captured Syndicate weaponry available via uplink.</span>");
    }
    current.toChat("<span class='userdanger'>Finally, watch your back. Your target has friends in high places, and intel suggests someone may have taken out a contract of their own to protect them.</span>");
    this.owner?.announceObjectives();
  }
}
registerAntag(InternalAffairsAgent);

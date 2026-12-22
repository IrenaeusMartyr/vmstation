// Objectives, ported from gamemodes/objective.dm and gamemodes/objective_items.dm.
//
// An objective belongs to a mind (owner), a team, or both, and may be about another mind (target). Objectives
// specific to one antagonist (absorbing genomes, summoning a god) live with that antagonist.
import { frontierGame, isFrontier } from "../frontier/mode";
import { dataCore } from "../datacore";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Area } from "../../engine/area";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AI } from "../mobs/silicon";
import { SSshuttle, ShuttleMode } from "../shuttle/emergency";
import { onSyndieBase, isStationLevel } from "../levels";
import { onCentCom } from "../shuttle/emergency";
import { minds, type Mind } from "../mind";
import type { AntagDatum, AntagTeam } from "./antag";
import { Tank } from "../items/tanks";
import { Photo } from "../items/camera";
import { Stack } from "../items/items";
import { Storage } from "../items/storage";
import { SlimeExtract } from "../research/xenobiology";
import { Intellicard } from "../silicon/aicore";
import { mainSupermatterEngine } from "../power/supermatter";
import { pick, rand } from "../util";
import { prompts } from "../input";
import { MAX_MESSAGE_LEN } from "../speech";
import { subtypesOf } from "../../engine/typetree";
import { Techweb } from "../research/techweb";
import { currentRoundState } from "../gamemodes/round_state";

/** Where is_unique_objective() looks for duplicates: minds, antagonist datums or teams */
export type DupeSearchRange = readonly (Mind | AntagDatum | AntagTeam)[];

/** /datum/objective */
export abstract class Objective {
  /** For admin prompts */
  name = "generic objective";
  /** What the owner is supposed to do */
  explanationText = "Nothing";
  /** The text used instead when the objective has several owners */
  protected teamExplanationText: string | null = null;
  /** The primary owner. Team objectives use `team` */
  owner: Mind | null;
  team: AntagTeam | null = null;
  /** The person this objective is about */
  target: Mind | null = null;
  /** For objectives about a number of things */
  targetAmount = 0;
  /** Set by admins on custom objectives */
  completed = false;
  /** Can still be done after dying, so it goes with a martyr objective */
  martyrCompatible = false;

  constructor(owner: Mind | null = null) {
    this.owner = owner;
  }

  /** get_owners(): the owner and the team's members */
  getOwners(): Mind[] {
    const owners = this.team ? [...this.team.members] : [];
    if (this.owner && !owners.includes(this.owner)) owners.push(this.owner);
    return owners;
  }

  /** check_completion() */
  checkCompletion(): boolean {
    return this.completed;
  }

  /** admin_edit(): what the traitor panel lets an admin set, once the objective is picked */
  async adminEdit(_admin: Mob): Promise<void> {}

  /** admin_simple_target_pick(): a human crewmember, a random one, or nobody */
  protected async adminSimpleTargetPick(admin: Mob): Promise<void> {
    const byName = new Map<string, Mob>();
    // The original compares each mind with the objective itself, so no mind is left out
    for (const M of minds) if (M.current instanceof Human) byName.set(M.current.name, M.current);
    const newTarget = await prompts.choose(admin, "Select target:", ["Free objective", "Random", ...byName.keys()]);
    if (!newTarget) return;
    if (newTarget === "Free objective") this.target = null;
    else if (newTarget === "Random") this.findTarget();
    else this.target = byName.get(newTarget)?.mind ?? null;
    this.updateExplanationText();
  }

  /** get_target(): what makes this objective a duplicate of another of its type */
  getTarget(): unknown {
    return this.target;
  }

  /** is_unique_objective(): nobody in the search range has this type of objective about this target */
  protected isUniqueObjective(possibleTarget: unknown, dupeSearchRange: DupeSearchRange): boolean {
    for (const A of dupeSearchRange) {
      const toCompare: readonly Objective[] = "getAllObjectives" in A ? A.getAllObjectives() : A.objectives;
      const type = this.constructor as abstract new () => Objective;
      for (const O of toCompare) if (O instanceof type && O.getTarget() === possibleTarget) return false;
    }
    return true;
  }

  /** find_target(): a random living crewmember who isn't an owner and isn't anyone else's target of this type */
  findTarget(dupeSearchRange: DupeSearchRange | null = null, blacklist: readonly Mind[] = []): Mind | null {
    const owners = this.getOwners();
    const range = dupeSearchRange ?? owners;
    // On the frontier it is somebody of the crew they are among
    const among = (M: Mind) => !isFrontier() || frontierGame.crewOf(M) === frontierGame.crewOf(owners[0] ?? null);
    let possibleTargets = getCrewmemberMinds().filter((M) => among(M) && !owners.includes(M) && M.current instanceof Human && M.current.stat !== Stat.Dead && this.isUniqueObjective(M, range) && !blacklist.includes(M));
    // Latejoining owners prefer latejoining targets
    if (owners.some((O) => O.lateJoiner)) {
      const lateJoiners = possibleTargets.filter((M) => M.lateJoiner);
      if (lateJoiners.length) possibleTargets = lateJoiners;
    }
    if (possibleTargets.length) this.target = pick(possibleTargets);
    this.updateExplanationText();
    return this.target;
  }

  /**
   * find_target_by_role(): a crewmember with the job (or special role, with roleType) given, or without it
   * when inverted. As in the original, only the first match is considered
   */
  findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    const owners = this.getOwners();
    const possibleTargets: Mind[] = [];
    for (const M of getCrewmemberMinds()) {
      if (owners.includes(M) || !(M.current instanceof Human)) continue;
      const isRole = roleType ? M.specialRole === role : M.assignedRole === role;
      if (isRole === invert) continue;
      possibleTargets.push(M);
      break;
    }
    if (possibleTargets.length) this.target = pick(possibleTargets);
    this.updateExplanationText();
    return this.target;
  }

  /** update_explanation_text() */
  updateExplanationText(): void {
    if (this.teamExplanationText && this.getOwners().length > 1) this.explanationText = this.teamExplanationText;
  }

  /** give_special_equipment(): one owner gets the tools the objective needs, in their backpack */
  protected giveSpecialEquipment(specialEquipment: readonly string[]): void {
    const owners = this.getOwners();
    const receiver = owners.length ? pick(owners) : null;
    const H = receiver?.current;
    if (!(H instanceof Human)) return;
    for (const path of specialEquipment) {
      const O = world.spawn<Item>(path, H.getTurf());
      // equip_in_one_of_slots(): the backpack or nowhere
      const back = H.slots.back;
      if (!(back instanceof Storage && back.storageInsert(O, null, true))) O.qdel();
    }
  }
}

/** get_crewmember_minds(): the minds in the locked records */
function getCrewmemberMinds(): Mind[] {
  const out: Mind[] = [];
  for (const R of dataCore.locked) if (R.fields.mindref) out.push(R.fields.mindref);
  return out;
}

/** considered_alive(): alive, and (by default) not a silicon, a brain or a zombie */
export function consideredAlive(M: Mind | null, enforceHuman = true): boolean {
  const current = M?.current;
  if (!current) return false;
  if (enforceHuman) {
    if (current.stat === Stat.Dead || current.isType("/mob/living/silicon") || current.isType("/mob/living/brain")) return false;
    return !(current instanceof Human && current.speciesId === "memezombies");
  }
  return current instanceof Living && current.stat !== Stat.Dead;
}

/**
 * considered_exiled(): the original meant to check for an exile implant on an away mission, but its check
 * can never match, so nobody counts as exiled
 */
export function consideredExiled(_M: Mind | null): boolean {
  return false;
}

/** considered_afk() */
export function consideredAfk(M: Mind | null): boolean {
  const client = M?.current?.client;
  return !client || client.isAfk();
}

/** considered_escaped(): alive and away at Central Command or the Syndicate base when the round ends */
export function consideredEscaped(M: Mind): boolean {
  if (!consideredAlive(M) || consideredExiled(M)) return false;
  if (M.forceEscaped) return true;
  if (isFrontier()) return !(M.current instanceof Human && (M.current.restrained() || M.current.getTurf()?.area.name.match(/\b(brig|cells?)\b/i)));
  // SSticker.force_ending, or the station nuked: everyone counts as escaped
  const round = currentRoundState();
  if (round.forceEnding() || round.stationWasNuked()) return true;
  if (SSshuttle.mode !== ShuttleMode.Endgame) return false;
  const location = M.current?.getTurf();
  // Anyone in the shuttle brig doesn't count
  if (!location || location.isType("/turf/open/floor/plasteel/shuttle/red") || location.isType("/turf/open/floor/mineral/plastitanium/red/brig")) return false;
  return onCentCom(location) || onSyndieBase(location);
}

/** The target's job, or their special role for objectives found by special role */
function targetRole(target: Mind, byRole: boolean): string {
  return (byRole ? target.specialRole : target.assignedRole) ?? "";
}

/** /datum/objective/assassinate */
export class AssassinateObjective extends Objective {
  override name = "assasinate";
  override martyrCompatible = true;
  protected targetRoleType = false;

  override adminEdit(admin: Mob): Promise<void> {
    return this.adminSimpleTargetPick(admin);
  }

  override findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    if (!invert) this.targetRoleType = roleType;
    return super.findTargetByRole(role, roleType, invert);
  }

  override checkCompletion(): boolean {
    return this.completed || !consideredAlive(this.target) || consideredAfk(this.target) || consideredExiled(this.target);
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Assassinate ${this.target.name}, the ${targetRole(this.target, this.targetRoleType)}.` : "Free Objective";
  }
}

/** /datum/objective/assassinate/internal: internal affairs targets */
export class InternalAssassinateObjective extends AssassinateObjective {
  /** Already eliminated */
  stolen = false;

  override updateExplanationText(): void {
    super.updateExplanationText();
    if (this.target && !this.target.current) this.explanationText = `Assassinate ${this.target.name}, who was obliterated`;
  }
}

/** /datum/objective/mutiny: a head of staff, for the revolution */
export class MutinyObjective extends Objective {
  override name = "mutiny";
  override martyrCompatible = true;
  private targetRoleType = false;

  override findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    if (!invert) this.targetRoleType = roleType;
    return super.findTargetByRole(role, roleType, invert);
  }

  override checkCompletion(): boolean {
    if (!this.target || !consideredAlive(this.target) || consideredAfk(this.target) || consideredExiled(this.target)) return true;
    const T = this.target.current?.getTurf();
    return !T || !isStationLevel(T.z);
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Assassinate or exile ${this.target.name}, the ${targetRole(this.target, this.targetRoleType)}.` : "Free Objective";
  }
}

/** /datum/objective/maroon */
export class MaroonObjective extends Objective {
  override name = "maroon";
  override martyrCompatible = true;
  private targetRoleType = false;

  override adminEdit(admin: Mob): Promise<void> {
    return this.adminSimpleTargetPick(admin);
  }

  override findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    if (!invert) this.targetRoleType = roleType;
    return super.findTargetByRole(role, roleType, invert);
  }

  override checkCompletion(): boolean {
    const current = this.target?.current;
    return !this.target || !consideredAlive(this.target) || (!!current && !onCentCom(current) && !onSyndieBase(current));
  }

  override updateExplanationText(): void {
    this.explanationText = this.target?.current ? `Prevent ${this.target.name}, the ${targetRole(this.target, this.targetRoleType)}, from escaping alive.` : "Free Objective";
  }
}

/** /datum/objective/debrain: bring back the target's brain */
export class DebrainObjective extends Objective {
  override name = "debrain";
  private targetRoleType = false;

  override adminEdit(admin: Mob): Promise<void> {
    return this.adminSimpleTargetPick(admin);
  }

  override findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    if (!invert) this.targetRoleType = roleType;
    return super.findTargetByRole(role, roleType, invert);
  }

  override checkCompletion(): boolean {
    if (!this.target) return true;
    const brain = this.target.current;
    if (!brain || !brain.isType("/mob/living/brain")) return false;
    const owners = this.getOwners();
    // The brain has to be on one of the owners, however deep
    let A: Atom = brain;
    while (A.loc) {
      A = A.loc;
      for (const M of owners) if (M.current && M.current.stat !== Stat.Dead && A === M.current) return true;
    }
    return false;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Steal the brain of ${this.target.name}, the ${targetRole(this.target, this.targetRoleType)}.` : "Free Objective";
  }
}

/** /datum/objective/protect: the opposite of killing a dude */
export class ProtectObjective extends Objective {
  override name = "protect";
  override martyrCompatible = true;
  private targetRoleType = false;
  protected humanCheck = true;

  override adminEdit(admin: Mob): Promise<void> {
    return this.adminSimpleTargetPick(admin);
  }

  override findTargetByRole(role: string, roleType = false, invert = false): Mind | null {
    if (!invert) this.targetRoleType = roleType;
    return super.findTargetByRole(role, roleType, invert);
  }

  override checkCompletion(): boolean {
    return !this.target || consideredAlive(this.target, this.humanCheck);
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Protect ${this.target.name}, the ${targetRole(this.target, this.targetRoleType)}.` : "Free Objective";
  }
}

/** /datum/objective/protect/nonhuman */
export class ProtectNonhumanObjective extends ProtectObjective {
  override name = "protect nonhuman";
  protected override humanCheck = false;
}

/** /datum/objective/hijack */
export class HijackObjective extends Objective {
  override name = "hijack";
  override explanationText = "Hijack the shuttle to ensure no loyalist Nanotrasen crew escape alive and out of custody.";
  protected override teamExplanationText = "Hijack the shuttle to ensure no loyalist Nanotrasen crew escape alive and out of custody. Leave no team member behind.";

  /** Every owner has to be aboard */
  override checkCompletion(): boolean {
    const shuttle = SSshuttle.emergency;
    if (SSshuttle.mode !== ShuttleMode.Endgame || !shuttle) return false;
    const aboard = new Set(shuttle.turfs());
    for (const M of this.getOwners()) {
      const T = M.current?.getTurf();
      if (!consideredAlive(M) || !T || !aboard.has(T)) return false;
    }
    return SSshuttle.isHijacked();
  }
}

/** Living players aboard the emergency shuttle after it has left */
function playersAboardShuttle(): Living[] {
  const shuttle = SSshuttle.emergency;
  if (!shuttle) return [];
  const aboard = new Set(shuttle.turfs());
  const out: Living[] = [];
  for (const p of world.players) {
    const M = p.mob;
    const T = M?.getTurf();
    if (M instanceof Living && T && aboard.has(T) && M.mind && M.stat !== Stat.Dead) out.push(M);
  }
  return out;
}

/** /datum/objective/block: no organics on the shuttle */
export class BlockObjective extends Objective {
  override name = "no organics on shuttle";
  override explanationText = "Do not allow any organic lifeforms to escape on the shuttle alive.";
  override martyrCompatible = true;

  override checkCompletion(): boolean {
    if (SSshuttle.mode !== ShuttleMode.Endgame) return true;
    return !playersAboardShuttle().some((M) => !M.isType("/mob/living/silicon"));
  }
}

/** /datum/objective/purge: no mutants on the shuttle */
export class PurgeObjective extends Objective {
  override name = "no mutants on shuttle";
  override explanationText = "Ensure no mutant humanoid species are present aboard the escape shuttle.";
  override martyrCompatible = true;

  override checkCompletion(): boolean {
    if (SSshuttle.mode !== ShuttleMode.Endgame) return true;
    return !playersAboardShuttle().some((M) => M instanceof Human && M.speciesId !== "human");
  }
}

/** /datum/objective/robot_army */
export class RobotArmyObjective extends Objective {
  override name = "robot army";
  override explanationText = "Have at least eight active cyborgs synced to you.";

  override checkCompletion(): boolean {
    let counter = 0;
    for (const M of this.getOwners()) {
      if (!(M.current instanceof AI)) continue;
      for (const R of M.current.connectedRobots) if (R.stat !== Stat.Dead) counter++;
    }
    return counter >= 8;
  }
}

/** /datum/objective/escape */
export class EscapeObjective extends Objective {
  override name = "escape";
  // Nobody is coming for anybody out on the frontier
  override explanationText = isFrontier() ? "Be alive when the survey closes, and not in custody." : "Escape on the shuttle or an escape pod alive and without being in custody.";
  protected override teamExplanationText = isFrontier() ? "Have all members of your team alive when the survey closes, and none in custody." : "Have all members of your team escape on a shuttle or pod alive, without being in custody.";

  /** Every owner has to escape */
  override checkCompletion(): boolean {
    return this.getOwners().every((M) => consideredEscaped(M));
  }
}

/** /datum/objective/escape/escape_with_identity: a changeling leaving as someone else */
export class EscapeWithIdentityObjective extends EscapeObjective {
  override name = "escape with identity";
  /** Stored because the target's real name can change during the round */
  private targetRealName: string | null = null;
  private targetMissingId = false;

  override adminEdit(admin: Mob): Promise<void> {
    return this.adminSimpleTargetPick(admin);
  }

  override updateExplanationText(): void {
    const current = this.target?.current;
    if (!this.target || !current) {
      this.explanationText = "Free Objective.";
      return;
    }
    this.targetRealName = current.realName;
    this.explanationText = `${isFrontier() ? "Be alive when the survey closes" : "Escape on the shuttle or an escape pod"} with the identity of ${this.targetRealName}, the ${this.target.assignedRole ?? ""}`;
    if (current instanceof Human && current.getIdName() !== this.targetRealName) this.targetMissingId = true;
    else this.explanationText += " while wearing their identification card";
    this.explanationText += ".";
  }

  override checkCompletion(): boolean {
    if (!this.target || !this.targetRealName) return true;
    for (const M of this.getOwners()) {
      const H = M.current;
      if (!(H instanceof Human) || !consideredEscaped(M)) continue;
      if (H.realName === this.targetRealName && (H.getIdName() === this.targetRealName || this.targetMissingId)) return true;
    }
    return false;
  }
}

/** /datum/objective/survive */
export class SurviveObjective extends Objective {
  override name = "survive";
  override explanationText = "Stay alive until the end.";
  /** Whether silicons, brains and zombies count as dead */
  protected enforceHuman = true;

  override checkCompletion(): boolean {
    return this.getOwners().every((M) => consideredAlive(M, this.enforceHuman));
  }
}

/** /datum/objective/survive/exist: survive, for silicons, zombies and the like */
export class ExistObjective extends SurviveObjective {
  override name = "survive nonhuman";
  protected override enforceHuman = false;
}

/** /datum/objective/martyr */
export class MartyrObjective extends Objective {
  override name = "martyr";
  override explanationText = "Die a glorious death.";

  override checkCompletion(): boolean {
    for (const M of this.getOwners()) {
      if (consideredAlive(M)) return false;
      // Killing yourself isn't glorious
      if (M.current instanceof Living && M.current.suiciding) return false;
    }
    return true;
  }
}

/** /datum/objective/nuclear */
export class NuclearObjective extends Objective {
  override name = "nuclear";
  override explanationText = "Destroy the station with a nuclear device.";
  override martyrCompatible = true;

  override checkCompletion(): boolean {
    return currentRoundState().stationWasNuked();
  }
}

/** /datum/objective_item: something worth stealing */
interface ObjectiveItem {
  name: string;
  /** The typepath that counts */
  targetItem: string;
  /** Vaguely how hard it is */
  difficulty: number;
  /** Jobs that don't get it (no captain stealing his own medal) */
  excludeFromJob?: readonly string[];
  /** Types that count instead (darn you blueprints) */
  altItems?: readonly string[];
  /** Given to the thief */
  specialEquipment?: readonly string[];
  /** Extra conditions on the item found (is the slime extract unused?) */
  checkSpecialCompletion?(I: Atom): boolean;
  /** Only offered when this is true at the time */
  targetExists?(): boolean;
}

/** The amount at the start of the item's name ("28 moles of plasma") */
const amountInName = (item: ObjectiveItem) => parseFloat(item.name) || 0;

/** /datum/objective_item/steal */
const STEAL_ITEMS: readonly ObjectiveItem[] = [
  { name: "the captain's antique laser gun.", targetItem: "/obj/item/gun/energy/laser/captain", difficulty: 5, excludeFromJob: ["Captain"] },
  // The original's job name is misspelled, so the head of security can be given this
  { name: "the head of security's personal laser gun.", targetItem: "/obj/item/gun/energy/e_gun/hos", difficulty: 10, excludeFromJob: ["Head Of Security"] },
  { name: "a hand teleporter.", targetItem: "/obj/item/hand_tele", difficulty: 5, excludeFromJob: ["Captain", "Research Director"] },
  { name: "the Captain's jetpack.", targetItem: "/obj/item/tank/jetpack/oxygen/captain", difficulty: 5, excludeFromJob: ["Captain"] },
  { name: "the chief engineer's advanced magnetic boots.", targetItem: "/obj/item/clothing/shoes/magboots/advance", difficulty: 5, excludeFromJob: ["Chief Engineer"] },
  { name: "the medal of captaincy.", targetItem: "/obj/item/clothing/accessory/medal/gold/captain", difficulty: 5, excludeFromJob: ["Captain"] },
  { name: "the hypospray.", targetItem: "/obj/item/reagent_containers/hypospray/CMO", difficulty: 5, excludeFromJob: ["Chief Medical Officer"] },
  { name: "the nuclear authentication disk.", targetItem: "/obj/item/disk/nuclear", difficulty: 5, excludeFromJob: ["Captain"], checkSpecialCompletion: (N) => !N.isType("/obj/item/disk/nuclear/fake") },
  { name: "a reflector vest.", targetItem: "/obj/item/clothing/suit/armor/laserproof", difficulty: 3, excludeFromJob: ["Head of Security", "Warden"] },
  { name: "the reactive teleport armor.", targetItem: "/obj/item/clothing/suit/armor/reactive/teleport", difficulty: 5, excludeFromJob: ["Research Director"] },
  // Any set of secret documents: they don't have to be Nanotrasen's
  { name: "any set of secret documents of any organization.", targetItem: "/obj/item/documents", difficulty: 5 },
  { name: "the heavily radioactive plutonium core from the onboard self-destruct. Take care to wear the proper safety equipment when extracting the core!", targetItem: "/obj/item/nuke_core", difficulty: 15, specialEquipment: ["/obj/item/storage/box/syndie_kit/nuke"] },
  { name: "a sliver of a supermatter crystal. Be sure to use the proper safety equipment when extracting the sliver!", targetItem: "/obj/item/nuke_core/supermatter_sliver", difficulty: 15, specialEquipment: ["/obj/item/storage/box/syndie_kit/supermatter"], targetExists: () => !!mainSupermatterEngine },
  {
    name: "28 moles of plasma (full tank).", targetItem: "/obj/item/tank", difficulty: 3, excludeFromJob: ["Chief Engineer", "Research Director", "Station Engineer", "Scientist", "Atmospheric Technician"],
    checkSpecialCompletion(T) {
      return T instanceof Tank && T.air.get("plasma") >= amountInName(this);
    },
  },
  {
    // Beyond the impossible
    name: "a functional AI.", targetItem: "/obj/item/aicard", difficulty: 20,
    checkSpecialCompletion: (C) => C instanceof Intellicard && C.contents.some((A) => A instanceof AI && A.stat !== Stat.Dead),
  },
  {
    name: "the station blueprints.", targetItem: "/obj/item/areaeditor/blueprints", difficulty: 10, excludeFromJob: ["Chief Engineer"], altItems: ["/obj/item/photo"],
    checkSpecialCompletion: (I) => I.isType("/obj/item/areaeditor/blueprints") || (I instanceof Photo && !!I.picture?.hasBlueprints),
  },
  {
    name: "an unused sample of slime extract.", targetItem: "/obj/item/slime_extract", difficulty: 3, excludeFromJob: ["Research Director", "Scientist"],
    checkSpecialCompletion: (E) => E instanceof SlimeExtract && E.uses > 0,
  },
];

/** A stack objective: the stack has to hold the amount in the name */
const stackItem = (name: string, targetItem: string, difficulty: number): ObjectiveItem => ({
  name, targetItem, difficulty,
  checkSpecialCompletion(S) {
    return S instanceof Stack && S.isType(targetItem) && S.amount >= amountInName(this);
  },
});

/** /datum/objective_item/special and /datum/objective_item/stack: the ninja's theft targets */
const SPECIAL_ITEMS: readonly ObjectiveItem[] = [
  { name: "the captain's pinpointer.", targetItem: "/obj/item/pinpointer", difficulty: 10 },
  { name: "an advanced energy gun.", targetItem: "/obj/item/gun/energy/e_gun/nuclear", difficulty: 10 },
  { name: "a diamond drill.", targetItem: "/obj/item/pickaxe/drill/diamonddrill", difficulty: 10 },
  { name: "a bag of holding.", targetItem: "/obj/item/storage/backpack/holding", difficulty: 10 },
  { name: "a hyper-capacity power cell.", targetItem: "/obj/item/stock_parts/cell/hyper", difficulty: 5 },
  { name: "a laser pointer.", targetItem: "/obj/item/laser_pointer", difficulty: 5 },
  { name: "a piece of corgi meat.", targetItem: "/obj/item/reagent_containers/food/snacks/meat/slab/corgi", difficulty: 5 },
  stackItem("5 cardboard.", "/obj/item/stack/sheet/cardboard", 9001),
  stackItem("10 diamonds.", "/obj/item/stack/sheet/mineral/diamond", 10),
  stackItem("50 gold bars.", "/obj/item/stack/sheet/mineral/gold", 15),
  stackItem("25 refined uranium bars.", "/obj/item/stack/sheet/mineral/uranium", 10),
];

let possibleItems: ObjectiveItem[] | null = null;
/** GLOB.possible_items: filled the first time it's needed, with the items whose target exists then */
function getPossibleItems(): ObjectiveItem[] {
  possibleItems ??= STEAL_ITEMS.filter((item) => item.targetExists?.() ?? true);
  return possibleItems;
}

/** GetAllContents(): the atom and everything inside it, however deep */
export function getAllContents(A: Atom): Atom[] {
  const out: Atom[] = [A];
  for (let i = 0; i < out.length; i++) out.push(...out[i].contents);
  return out;
}

/** /datum/objective/steal */
export class StealObjective extends Objective {
  override name = "steal";
  /** The objective item picked */
  protected targetInfo: ObjectiveItem | null = null;
  /** The typepath that counts; admins can set one without an objective item */
  stealTarget: string | null = null;

  override getTarget(): unknown {
    return this.stealTarget;
  }

  override findTarget(dupeSearchRange: DupeSearchRange | null = null): Mind | null {
    const owners = this.getOwners();
    const range = dupeSearchRange ?? owners;
    const approved = getPossibleItems().filter((item) => this.isUniqueObjective(item.targetItem, range) && !owners.some((M) => item.excludeFromJob?.includes(M.assignedRole ?? "")));
    this.setTarget(approved.length ? pick(approved) : null);
    return null;
  }

  override async adminEdit(admin: Mob): Promise<void> {
    const items = getPossibleItems();
    const newTarget = await prompts.choose(admin, "Select target:", [...items.map((item) => item.name), "custom"]);
    if (!newTarget) return;
    if (newTarget !== "custom") {
      this.setTarget(items.find((item) => item.name === newTarget) ?? null);
      return;
    }
    // Can set custom items
    const customPath = await prompts.text(admin, "Type", "Search for target item type:", 200);
    if (!customPath) return;
    const customTarget = await pickClosestPath(admin, customPath, subtypesOf("/obj/item"));
    if (!customTarget) return;
    const customName = await prompts.text(admin, "Objective target", "Enter target name:", 200);
    if (!customName) return;
    this.stealTarget = customTarget;
    this.explanationText = `Steal ${customName}.`;
  }

  /** set_target() with one of the original objective items, by its target type */
  setTargetItem(targetItem: string): void {
    this.setTarget(STEAL_ITEMS.find((item) => item.targetItem === targetItem) ?? null);
  }

  /** set_target() */
  protected setTarget(item: ObjectiveItem | null): void {
    if (!item) {
      this.explanationText = "Free objective";
      return;
    }
    this.targetInfo = item;
    this.stealTarget = item.targetItem;
    this.explanationText = `Steal ${item.name}`;
    this.giveSpecialEquipment(item.specialEquipment ?? []);
  }

  override checkCompletion(): boolean {
    if (!this.stealTarget) return true;
    const info = this.targetInfo;
    for (const M of this.getOwners()) {
      if (!(M.current instanceof Living)) continue;
      for (const I of getAllContents(M.current)) {
        if (!I.isType("/obj")) continue;
        if (I.isType(this.stealTarget)) {
          // A custom objective has no objective item: having the type is enough
          if (!info || (info.checkSpecialCompletion?.(I) ?? true)) return true;
        }
        // An alternative counts too, if it passes the item's checks
        if (info?.altItems?.includes(I.type) && (info.checkSpecialCompletion?.(I) ?? true)) return true;
      }
    }
    return false;
  }
}

/** /datum/objective/steal/special: the ninja's own theft targets */
export class StealSpecialObjective extends StealObjective {
  override name = "steal special";

  override findTarget(): Mind | null {
    this.setTarget(pick(SPECIAL_ITEMS));
    return null;
  }
}

/** The two syndicate groups trading secret documents in the exchange */
export enum ExchangeFaction {
  Red = "red",
  Blue = "blue",
}

/** /datum/objective_item/unique/docs_red and docs_blue */
const EXCHANGE_DOCUMENTS: Readonly<Record<ExchangeFaction, ObjectiveItem>> = {
  [ExchangeFaction.Red]: { name: 'the "Red" secret documents.', targetItem: "/obj/item/documents/syndicate/red", difficulty: 10 },
  [ExchangeFaction.Blue]: { name: 'the "Blue" secret documents.', targetItem: "/obj/item/documents/syndicate/blue", difficulty: 10 },
};

/** /datum/objective/steal/exchange: get the other group's documents from their agent */
export class ExchangeObjective extends StealObjective {
  override name = "exchange";
  override martyrCompatible = false;

  override async adminEdit(): Promise<void> {}

  /** set_faction(): the documents of the other side, held by the other agent */
  setFaction(faction: ExchangeFaction, otherAgent: Mind | null): void {
    this.target = otherAgent;
    this.targetInfo = EXCHANGE_DOCUMENTS[faction === ExchangeFaction.Red ? ExchangeFaction.Blue : ExchangeFaction.Red];
    this.stealTarget = this.targetInfo.targetItem;
    this.explanationText = `Acquire ${this.targetInfo.name} held by ${otherAgent?.current?.realName ?? "?"}, the ${otherAgent?.assignedRole ?? "?"} and syndicate agent`;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    if (this.target?.current && this.targetInfo) this.explanationText = `Acquire ${this.targetInfo.name} held by ${this.target.name}, the ${this.target.assignedRole ?? "?"} and syndicate agent`;
    else this.explanationText = "Free Objective";
  }
}

/** /datum/objective/steal/exchange/backstab: keep your own documents */
export class BackstabObjective extends ExchangeObjective {
  override name = "prevent exchange";

  override setFaction(faction: ExchangeFaction): void {
    this.targetInfo = EXCHANGE_DOCUMENTS[faction];
    this.stealTarget = this.targetInfo.targetItem;
    this.explanationText = `Do not give up or lose ${this.targetInfo.name}.`;
  }
}

/** /datum/objective/protect_object */
export class ProtectObjectObjective extends Objective {
  override name = "protect object";
  private protectTarget: Atom | null = null;

  /** set_target() */
  setTarget(O: Atom): void {
    this.protectTarget = O;
    this.updateExplanationText();
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.protectTarget ? `Protect the ${this.protectTarget.name} at all costs.` : "Free objective.";
  }

  override checkCompletion(): boolean {
    return !!this.protectTarget && !this.protectTarget.destroyed;
  }
}

/** active_ais(): working AIs, optionally only those with a mind */
export function activeAIs(checkMind = false): AI[] {
  return [...world.instancesOf(AI)].filter((A) => A.stat !== Stat.Dead && !A.controlDisabled && (!checkMind || !!A.mind));
}

/** /datum/objective/destroy: kill the AI */
export class DestroyObjective extends Objective {
  override name = "destroy AI";
  override martyrCompatible = true;

  override async adminEdit(admin: Mob): Promise<void> {
    const possibleTargets = activeAIs(true);
    if (possibleTargets.length) {
      const byName = new Map(possibleTargets.map((A) => [A.name, A]));
      const newTarget = await prompts.choose(admin, "Select target:", [...byName.keys()]);
      // The original reads the mind of a cancelled choice too, and runtimes there
      if (!newTarget) return;
      this.target = byName.get(newTarget)!.mind;
    } else admin.toChat("No active AIs with minds");
    this.updateExplanationText();
  }

  override findTarget(): Mind | null {
    const possibleTargets = activeAIs(true);
    this.target = possibleTargets.length ? pick(possibleTargets).mind : null;
    this.updateExplanationText();
    return this.target;
  }

  /** Cyborgs, brains and carded AIs count as dead for traitor objectives */
  override checkCompletion(): boolean {
    const current = this.target?.current;
    if (!current) return true;
    return current.stat === Stat.Dead || current.z > 6 || !current.userkey;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = this.target?.current ? `Destroy ${this.target.name}, the experimental AI.` : "Free Objective";
  }
}

/** /datum/objective/destroy/internal: internal affairs targets that are AIs */
export class InternalDestroyObjective extends DestroyObjective {
  /** Already eliminated */
  stolen = false;
}

/** /datum/objective/contract: a contractor's kidnapping target, and where to bring them */
export class ContractObjective extends Objective {
  /** Paid whatever state the target arrives in */
  payout = 0;
  /** Paid on top when the target arrives alive */
  payoutBonus = 0;
  dropoff: Area | null = null;

  /** generate_dropoff(): a random station area that counts as territory */
  generateDropoff(): void {
    const candidates = [...world.areas.values()].filter((A) => A.validTerritory && A.turfs.length && isStationLevel(A.turfs[0].z));
    this.dropoff = candidates.length ? pick(candidates) : null;
  }

  /** dropoff_check(): both the contractor and the target are at the dropoff */
  dropoffCheck(user: Mob, target: Mob | null): boolean {
    const dropoff = this.dropoff;
    if (!dropoff || !target) return false;
    const userArea = user.getTurf()?.area;
    const targetArea = target.getTurf()?.area;
    return !!userArea?.isType(dropoff.type) && !!targetArea?.isType(dropoff.type);
  }
}

/** The space ninja's suit, which keeps the research nodes it downloads */
const NINJA_SUIT = "/obj/item/clothing/suit/space/space_ninja";

/** Anything holding downloaded research: the suit and tech disks */
interface ResearchStore {
  readonly storedResearch: Techweb;
}

/** /datum/objective/download: research nodes, copied into the ninja suit (or onto tech disks) */
export class DownloadObjective extends Objective {
  override name = "download";

  override async adminEdit(admin: Mob): Promise<void> {
    const count = await prompts.num(admin, "Nodes", "How many nodes ?");
    if (count) this.targetAmount = count;
    this.updateExplanationText();
  }

  /** gen_amount_goal() */
  genAmountGoal(): number {
    this.targetAmount = rand(20, 40);
    this.updateExplanationText();
    return this.targetAmount;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = `Download ${this.targetAmount} research node${this.targetAmount === 1 ? "" : "s"}.`;
  }

  override checkCompletion(): boolean {
    const checking = new Techweb();
    for (const owner of this.getOwners()) {
      const M = owner.current;
      if (!M) continue;
      // Yeah if you get morphed and you eat a quantum tech disk with the RD's latest backup good on you soldier.
      if (M instanceof Human && M.stat !== Stat.Dead) {
        const suit = M.slots.wear_suit;
        if (suit?.isType(NINJA_SUIT)) (suit as Item & ResearchStore).storedResearch.copyResearchTo(checking);
      }
      for (const TD of M.getAllContents()) if (TD.isType("/obj/item/disk/tech_disk")) (TD as Atom & ResearchStore).storedResearch.copyResearchTo(checking);
    }
    const done = checking.researchedNodes.size >= this.targetAmount;
    checking.destroy();
    return done;
  }
}

/** /datum/objective itself: words and nothing to check (the imp's promotion) */
export class GenericObjective extends Objective {}

/** /datum/objective/custom: an admin's own words */
export class CustomObjective extends Objective {
  override name = "custom";

  constructor(owner: Mind | null = null, text = "Nothing") {
    super(owner);
    this.explanationText = text;
  }

  override async adminEdit(admin: Mob): Promise<void> {
    const expl = await prompts.text(admin, "Objective", "Custom objective:", MAX_MESSAGE_LEN);
    if (expl) this.explanationText = expl;
  }
}

/** pick_closest_path(): the types whose path contains the text, one of them chosen if there are several */
async function pickClosestPath(admin: Mob, value: string, matches: string[]): Promise<string | null> {
  const found = matches.filter((path) => path.toLowerCase().includes(value.toLowerCase()));
  if (!found.length) return null;
  if (found.length === 1) return found[0];
  return prompts.choose(admin, "Select a type", found);
}

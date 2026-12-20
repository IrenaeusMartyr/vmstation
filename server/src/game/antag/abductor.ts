// Abductors (modules/antagonists/abductor). Teams of two grey aliens, an agent and a scientist, on a mothership on
// the CentCom level. From the Human Observation Console the scientist beams the agent down; the agent hunts with the
// advanced baton (stun, sleep, restrain, probe) and the stealth vest, the scientist marks the specimen with the
// science tool and beams it up. On the alien operating table the specimen's heart is swapped for an experimental
// gland, and the experimentation machine sends it home with a new purpose. Each success earns the team a data point
// and a supply credit to spend at the console. The glands, the machinery and the gear are in abductor_glands.ts and
// abductor_machines.ts.
import { Handcuffs } from "../items/restraints";
import { Clothing } from "../items/items";
import { HIT_APPENDS } from "../mobs/species";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { AntagDatum, AntagTeam, allTeams, printPlayer, printObjectives, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { Objective } from "./objective";
import type { Mind } from "../mind";
import { mindOf } from "../mind";
import { equipOutfit } from "../jobs";
import { gainTraumaType, TRAUMA_RESILIENCE_LOBOTOMY } from "../medical/traumas";
import { getOrgan } from "../medical/organs";
import { Implant } from "../items/implants";
import { antiMagicCheck } from "../combat/anti_magic";
import { doSparks, Landmark } from "../effects/effects";
import { registerUI } from "../ui";
import { Headset } from "../radio";
import { log, LogCategory } from "../../log";
import { messageAdminsHtml } from "../announce";
import { stringsFile } from "../strings";
import { pick, prob, displayTimeText } from "../util";
import { Changeling } from "./changeling";
import { prompts } from "../input";
import { keyName } from "../investigate";

/** ABDUCTOR_MAX_TEAMS */
export const ABDUCTOR_MAX_TEAMS = 4;
export const ABDUCTOR_TRAINING = Trait.AbductorTraining;
export const ABDUCTOR_SCIENTIST_TRAINING = Trait.AbductorScientistTraining;
const ABDUCTOR_ANTAGONIST = "abductor_antagonist";
const ABDUCTOR_VEST_TRAIT = "abductor_vest";

/** GLOB.possible_changeling_IDs */
const CHANGELING_IDS = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta", "Iota", "Kappa", "Lambda", "Mu", "Nu", "Xi", "Omicron", "Pi", "Rho", "Sigma", "Tau", "Upsilon", "Phi", "Chi", "Psi", "Omega"];

// ---- the team (abductor.dm) ----

/** The console, experiment machine and pad of a team, found by team number (abductor_machines.ts) */
export interface AbductorConsoleLike extends Atom {
  teamNumber: number;
  pad: (Atom & { retrieve(target: Living, ignoreBuckle?: boolean): void }) | null;
  experiment: (Atom & { points: number; credits: number }) | null;
  addVest(V: AbductorVest): boolean;
  addGizmo(G: AbductorGizmo): boolean;
  addSnapshot(target: Human): void;
  gizmo: AbductorGizmo | null;
  vest: AbductorVest | null;
}
export const abductorConsoles = new Set<AbductorConsoleLike>();
/** get_abductor_console() */
export function getAbductorConsole(teamNumber: number): AbductorConsoleLike | null {
  for (const C of abductorConsoles) if (!C.destroyed && C.teamNumber === teamNumber) return C;
  return null;
}

let teamCount = 1;
/** /datum/team/abductor_team */
export class AbductorTeam extends AntagTeam {
  override memberName = "abductor";
  readonly teamNumber: number;
  /** The minds they experimented on */
  readonly abductees: Mind[] = [];
  constructor() {
    super();
    this.teamNumber = teamCount++;
    this.name = `Mothership ${pick(CHANGELING_IDS)}`;
    this.addObjective(new ExperimentObjective());
  }
  override isSolo(): boolean {
    return false;
  }
  /** add_objective() */
  addObjective(O: Objective): void {
    O.team = this;
    this.objectives.push(O);
  }
  override roundendReport(): string {
    const won = this.objectives.every((o) => o.checkCompletion());
    const result = [
      won ? `<span class='greentext big'>${e(this.name)} team fulfilled its mission!</span>` : `<span class='redtext big'>${e(this.name)} team failed its mission.</span>`,
      `<span class='header'>The abductors of ${e(this.name)} were:</span>`,
      ...this.members.map((m) => printPlayer(m)),
      printObjectives(this.objectives),
    ];
    return `<div class='panel redborder'>${result.join("<br>")}</div>`;
  }
}
/** get_all_teams(/datum/team/abductor_team) */
export function abductorTeams(): AbductorTeam[] {
  return allTeams.filter((T): T is AbductorTeam => T instanceof AbductorTeam);
}

/** /datum/objective/experiment */
export class ExperimentObjective extends Objective {
  override targetAmount = 6;
  override explanationText = `Experiment on ${this.targetAmount} humans.`;
  override checkCompletion(): boolean {
    if (!(this.team instanceof AbductorTeam)) return false;
    const E = getAbductorConsole(this.team.teamNumber)?.experiment;
    return !!E && E.points >= this.targetAmount;
  }
}

/** /datum/antagonist/abductor */
export abstract class AbductorAntag extends AntagDatum {
  override type = "/datum/antagonist/abductor";
  override name = "Abductor";
  override roundendCategory = "abductors";
  override jobRank = "abductor";
  protected abstract readonly subRole: string;
  protected abstract readonly outfit: string;
  protected abstract readonly landmarkType: string;
  protected abstract readonly greetText: string;
  private team: AbductorTeam | null = null;

  override createTeam(team: AntagTeam | null) {
    if (team instanceof AbductorTeam) this.team = team;
  }
  override getTeam(): AbductorTeam | null {
    return this.team;
  }
  /** admin_add(): onto a mothership's team, or a new one */
  override async adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    const current = new Map(allTeams.filter((T): T is AbductorTeam => T instanceof AbductorTeam).map((T) => [T.name, T]));
    const choice = await prompts.choose(admin, "Add to which team ?", [...current.keys(), "new team"]);
    if (!choice) return;
    newOwner.addAntagDatum(this, current.get(choice) ?? new AbductorTeam());
    log(LogCategory.Admin, `${keyName(admin)} made ${keyName(newOwner.current)} ${this.name} on ${choice}!`);
    messageAdminsHtml(`${e(keyName(admin))} made ${e(keyName(newOwner.current))} ${e(this.name)} on ${e(choice)} !`);
  }
  override getAdminCommands(): Map<string, (admin: Mob) => void> {
    return super.getAdminCommands().set("Equip", (admin) => void this.adminEquip(admin));
  }
  private async adminEquip(admin: Mob): Promise<void> {
    const H = this.body;
    if (!H) return admin.toChat("<span class='warning'>This only works on humans!</span>");
    const gear = await prompts.alert(admin, "Agent or Scientist Gear", "Gear", ["Agent", "Scientist"]);
    if (gear) equipAbductorOutfit(H, `/datum/outfit/abductor/${gear.toLowerCase()}`, this.team?.teamNumber);
  }
  override onGain() {
    if (this.owner) {
      this.owner.specialRole = `${this.name} ${this.subRole}`;
      this.owner.assignedRole = `${this.name} ${this.subRole}`;
    }
    if (this.team) this.objectives.push(...this.team.objectives);
    this.finalizeAbductor();
    this.body?.traits.add(ABDUCTOR_TRAINING, ABDUCTOR_ANTAGONIST);
    super.onGain();
  }
  override onRemoval() {
    const H = this.body;
    H?.toChat(`<span class='userdanger'>You are no longer the ${e(this.owner?.specialRole ?? this.name)}!</span>`);
    if (this.owner) this.owner.specialRole = null;
    H?.traits.delete(ABDUCTOR_TRAINING, ABDUCTOR_ANTAGONIST);
    super.onRemoval();
  }
  override greet() {
    const H = this.body;
    if (!H) return;
    H.toChat(`<span class='notice'>You are the ${e(this.owner?.specialRole ?? this.name)}!</span>`);
    H.toChat("<span class='notice'>With the help of your teammate, kidnap and experiment on station crew members!</span>");
    H.toChat(`<span class='notice'>${e(this.greetText)}</span>`);
    this.owner?.announceObjectives();
  }
  /** finalize_abductor(): the species, the tongue attuned to the mothership, the gear, and the trip to the ship */
  private finalizeAbductor() {
    const H = this.body;
    const team = this.team;
    if (!H || !team) return;
    H.setSpecies("abductor");
    const T = getOrgan(H, "tongue") as (Atom & { mothership?: string | null }) | null;
    if (T && T.isType("/obj/item/organ/tongue/abductor")) T.mothership = team.name;
    H.realName = H.name = `${team.name} ${this.subRole}`;
    equipAbductorOutfit(H, this.outfit, team.teamNumber);
    for (const LM of world.atoms.values()) {
      if (LM.isType(this.landmarkType) && (LM as Atom & { teamNumber?: number }).teamNumber === team.teamNumber && LM.loc) {
        H.forceMove(LM.getTurf());
        break;
      }
    }
    // update_abductor_icons_added(): the hidden HUD, which an abductor never leaves
    joinAntagHud(AntagHudKind.Abductor, this.owner?.current ?? null, "abductor");
  }
}

export class AbductorAgent extends AbductorAntag {
  override type = "/datum/antagonist/abductor/agent";
  override name = "Abductor Agent";
  protected readonly subRole = "Agent";
  protected readonly outfit = "/datum/outfit/abductor/agent";
  protected readonly landmarkType = "/obj/effect/landmark/abductor/agent";
  protected readonly greetText = "Use your stealth technology and equipment to incapacitate humans for your scientist to retrieve.";
}

export class AbductorScientist extends AbductorAntag {
  override type = "/datum/antagonist/abductor/scientist";
  override name = "Abductor Scientist";
  protected readonly subRole = "Scientist";
  protected readonly outfit = "/datum/outfit/abductor/scientist";
  protected readonly landmarkType = "/obj/effect/landmark/abductor/scientist";
  protected readonly greetText = "Use your stealth technology and equipment to incapacitate humans for your scientist to retrieve.";
  override onGain() {
    this.body?.traits.add(ABDUCTOR_SCIENTIST_TRAINING, ABDUCTOR_ANTAGONIST);
    this.body?.traits.add(Trait.Surgeon, ABDUCTOR_ANTAGONIST);
    super.onGain();
  }
  override onRemoval() {
    this.body?.traits.delete(ABDUCTOR_SCIENTIST_TRAINING, ABDUCTOR_ANTAGONIST);
    this.body?.traits.delete(Trait.Surgeon, ABDUCTOR_ANTAGONIST);
    super.onRemoval();
  }
}

// ---- the abductees (abductee_objectives.dm) ----

/** /datum/objective/abductee: completed from the start */
class AbducteeObjective extends Objective {
  override explanationText = "";
  constructor(owner: Mind | null, kind: string) {
    super(owner);
    this.completed = true;
    switch (kind) {
      case "steal":
        this.explanationText = `Steal all ${pick(["pets", "lights", "monkeys", "fruits", "shoes", "bars of soap", "weapons", "computers", "organs"])}.`;
        break;
      case "paint":
        this.explanationText = `The station is hideous. You must color it all ${pick(["red", "blue", "green", "yellow", "orange", "purple", "black", "in rainbows", "in blood"])}!`;
        break;
      case "speech":
        this.explanationText = `Your brain is broken... you can only communicate in ${pick(["pantomime", "rhyme", "haiku", "extended metaphors", "riddles", "extremely literal terms", "sound effects", "military jargon", "three word sentences"])}.`;
        break;
      case "capture": {
        const jobs = [...new Set([...world.mobs].map((m) => (m as Mob & { job?: string | null }).job).filter((j): j is string => !!j))];
        this.explanationText = `Capture${jobs.length ? ` a ${pick(jobs)}.` : " someone."}`;
        break;
      }
      case "calling": {
        const dead = [...world.mobs].filter((m) => m.isType("/mob/dead"));
        const D = dead.length ? pick(dead) : null;
        if (D) this.explanationText = `You know that ${D.name} has perished. Hold a seance to call ${pronounThem(D)} from the spirit realm.`;
        break;
      }
      case "forbiddennumber":
        this.explanationText = `Ignore anything in a set of ${Math.floor(Math.random() * 9) + 2}, they don't exist.`;
        break;
      default:
        this.explanationText = pick(stringsFile("abductee_objectives.txt"));
    }
  }
  override checkCompletion(): boolean {
    return true;
  }
}
const pronounThem = (A: Atom) => {
  const g = (A as Atom & { gender?: string }).gender;
  return g === "male" ? "him" : g === "female" ? "her" : g === "neuter" ? "it" : "them";
};

export class AbducteeAntag extends AntagDatum {
  override type = "/datum/antagonist/abductee";
  override name = "Abductee";
  override roundendCategory = "abductees";
  /** apply_innate_effects(): the hidden abductor HUD, through the given body's mind */
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    const mind = mobOverride ? mobOverride.mind : this.owner;
    joinAntagHud(AntagHudKind.Abductor, mind?.current ?? null, "abductee");
  }
  override removeInnateEffects(mobOverride: Mob | null = null): void {
    const mind = mobOverride ? mobOverride.mind : this.owner;
    leaveAntagHud(AntagHudKind.Abductor, mind?.current ?? null);
  }
  override onGain() {
    // give_objective(): a mild trauma, and usually a random objective
    if (this.body) gainTraumaType(this.body, "/datum/brain_trauma/mild", TRAUMA_RESILIENCE_LOBOTOMY);
    const kind = prob(75) ? "random" : pick(["steal", "paint", "speech", "capture", "calling", "forbiddennumber"]);
    this.objectives.push(new AbducteeObjective(this.owner, kind));
    super.onGain();
  }
  override greet() {
    const H = this.body;
    if (!H) return;
    H.toChat("<span class='warning'><b>Your mind snaps!</b></span>");
    H.toChat("<big><span class='warning'><b>You can't remember how you got here...</b></span></big>");
    this.objectives.forEach((o, i) => H.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
}

// ---- outfits (abduction_outfits.dm) ----

/** equipOutfit(), then post_equip(): link the vest and science tool to the team's console; scientists get the recall implant */
export function equipAbductorOutfit(H: Human, outfit: string, teamNumber = 0) {
  equipOutfit(H, outfit);
  linkToConsole(H, teamNumber);
  if (outfit === "/datum/outfit/abductor/scientist") world.spawn<RecallImplant>("/obj/item/implant/abductor", null).implant(H, null);
}
function linkToConsole(H: Human, teamNumber: number) {
  if (!teamNumber) {
    teamNumber = H.mind?.hasAntagDatum(AbductorAntag)?.getTeam()?.teamNumber ?? 1;
  }
  const console = getAbductorConsole(teamNumber);
  if (!console) return;
  const V = H.slots.wear_suit;
  if (V instanceof AbductorVest) {
    console.addVest(V);
    V.lockedBy.add(ABDUCTOR_VEST_TRAIT);
  }
  const B = H.slots.back;
  if (B) for (const G of B.contents) if (G instanceof AbductorGizmo) console.addGizmo(G);
}

// ---- the gear (abduction_gear.dm) ----

const VEST_STEALTH = 1, VEST_COMBAT = 2;
const GIZMO_SCAN = 1, GIZMO_MARK = 2;
const MIND_DEVICE_MESSAGE = 1, MIND_DEVICE_CONTROL = 2;

/** /datum/icon_snapshot: how someone looked when scanned */
export interface IconSnapshot {
  name: string;
  overlays: import("@vmstation/shared").Overlay[];
}

/** The agent vest: stealth mode disguises its wearer as a scanned specimen, combat mode armours them and recovers them from stuns */
export class AbductorVest extends Clothing {
  override type = "/obj/item/clothing/suit/armor/abductor/vest";
  mode = VEST_STEALTH;
  stealthActive = false;
  combatCooldown = 10;
  disguise: IconSnapshot | null = null;
  stealthArmor = { melee: 15, bullet: 15, laser: 15, energy: 15, bomb: 15, bio: 15, rad: 15, fire: 70, acid: 70 };
  combatArmor = { melee: 50, bullet: 50, laser: 50, energy: 50, bomb: 50, bio: 50, rad: 50, fire: 90, acid: 90 };
  /** TRAIT_NODROP sources */
  lockedBy = new Set<string>();
  get nodrop() {
    return this.lockedBy.size > 0;
  }
  toggleNodrop() {
    if (this.lockedBy.has(ABDUCTOR_VEST_TRAIT)) this.lockedBy.delete(ABDUCTOR_VEST_TRAIT);
    else this.lockedBy.add(ABDUCTOR_VEST_TRAIT);
    if (this.loc instanceof Living) this.loc.toChat(`<span class='notice'>Your vest is now ${this.lockedBy.has(ABDUCTOR_VEST_TRAIT) ? "locked" : "unlocked"}.</span>`);
  }
  flipMode() {
    if (this.mode === VEST_STEALTH) {
      this.mode = VEST_COMBAT;
      this.deactivateStealth();
      this.armor = { ...this.combatArmor };
      this.iconState = "vest_combat";
    } else {
      this.mode = VEST_STEALTH;
      this.armor = { ...this.stealthArmor };
      this.iconState = "vest_stealth";
    }
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
  /** item_action_slot_check(): the button only while worn as a suit */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_suit") user.addAction({ id: `vest_${this.id}`, name: "Activate", icon: this.icon, state: this.iconState, use: () => this.uiActionClick() });
    else user.removeAction(`vest_${this.id}`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`vest_${this.id}`);
    this.deactivateStealth(user);
  }
  setDisguise(entry: IconSnapshot) {
    this.disguise = entry;
  }
  activateStealth() {
    if (!this.disguise) return;
    this.stealthActive = true;
    const M = this.loc;
    if (M instanceof Human) {
      world.spawn("/obj/effect/temp_visual/dir_setting/ninja/cloak", M.getTurf(), { dir: M.dir });
      M.nameOverride = this.disguise.name;
      M.disguiseOverlays = this.disguise.overlays;
      M.updateName();
      M.updateIcon();
    }
  }
  deactivateStealth(wearer: Atom | null = this.loc) {
    if (!this.stealthActive) return;
    this.stealthActive = false;
    if (wearer instanceof Human) {
      world.spawn("/obj/effect/temp_visual/dir_setting/ninja", wearer.getTurf(), { dir: wearer.dir });
      wearer.nameOverride = null;
      wearer.disguiseOverlays = null;
      wearer.updateName();
      wearer.updateIcon();
    }
  }
  /** hit_reaction() and IsReflect(): getting hit breaks the disguise */
  override hitReaction(): boolean {
    this.deactivateStealth();
    return false;
  }
  override isReflect(): boolean {
    this.deactivateStealth();
    return false;
  }
  uiActionClick() {
    if (this.mode === VEST_COMBAT) this.adrenaline();
    else if (this.stealthActive) this.deactivateStealth();
    else this.activateStealth();
  }
  adrenaline() {
    const M = this.loc;
    if (!(M instanceof Human)) return;
    if (this.combatCooldown !== 10) {
      M.toChat("<span class='warning'>Combat injection is still recharging.</span>");
      return;
    }
    M.adjustStaminaLoss(-75);
    M.unconsciousUntil = 0;
    M.stunnedUntil = 0;
    M.knockdownUntil = 0;
    M.immobilizedUntil = 0;
    M.paralyzedUntil = 0;
    M.updateMobility();
    this.combatCooldown = 0;
    // process(): one step a tick (SSobj, two seconds) until it is ready again
    const tick = () => {
      if (this.destroyed) return;
      this.combatCooldown++;
      if (this.combatCooldown < 10) this.addTimer(tick, 2000);
    };
    this.addTimer(tick, 2000);
  }
  override destroy() {
    for (const C of abductorConsoles) if (C.vest === this) C.vest = null;
    super.destroy();
  }
}

/** /obj/item/abductor: their tools only work for those trained to use them */
export class AbductorItem extends Item {
  override type = "/obj/item/abductor";
  abductorCheck(user: Mob) {
    if ((user as Living).hasTrait?.(ABDUCTOR_TRAINING)) return true;
    user.toChat("<span class='warning'>You can't figure how this works!</span>");
    return false;
  }
  scientistCheck(user: Mob) {
    const training = !!(user as Living).hasTrait?.(ABDUCTOR_TRAINING);
    const sciTraining = !!(user as Living).hasTrait?.(ABDUCTOR_SCIENTIST_TRAINING);
    if (training && !sciTraining) {
      user.toChat("<span class='warning'>You're not trained to use this!</span>");
      return false;
    }
    if (!training && !sciTraining) {
      user.toChat("<span class='warning'>You can't figure how this works!</span>");
      return false;
    }
    return true;
  }
}

/** The science tool: scans appearances for the vest, and marks specimens for retrieval */
export class AbductorGizmo extends AbductorItem {
  override type = "/obj/item/abductor/gizmo";
  mode = GIZMO_SCAN;
  marked: Living | null = null;
  console: AbductorConsoleLike | null = null;
  override attackSelf(user: Mob) {
    if (!this.scientistCheck(user)) return;
    if (!this.console) return void user.toChat("<span class='warning'>The device is not linked to console!</span>");
    this.mode = this.mode === GIZMO_SCAN ? GIZMO_MARK : GIZMO_SCAN;
    this.iconState = this.mode === GIZMO_SCAN ? "gizmo_scan" : "gizmo_mark";
    user.toChat(`<span class='notice'>You switch the device to ${this.mode === GIZMO_SCAN ? "SCAN" : "MARK"} MODE</span>`);
  }
  override attack(M: Mob, user: Mob) {
    if (!this.scientistCheck(user)) return;
    if (!this.console) return void user.toChat("<span class='warning'>The device is not linked to console!</span>");
    if (this.mode === GIZMO_SCAN) this.scan(M, user);
    else void this.mark(M, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity) return;
    if (!this.scientistCheck(user)) return;
    if (!this.console) return void user.toChat("<span class='warning'>The device is not linked to console!</span>");
    if (this.mode === GIZMO_SCAN) this.scan(target, user);
    else void this.mark(target, user);
  }
  scan(target: Atom, user: Mob) {
    if (!(target instanceof Human)) return;
    this.console!.addSnapshot(target);
    user.toChat(`<span class='notice'>You scan ${e(target.name)} and add ${pronounThem(target)} to the database.</span>`);
  }
  async mark(target: Atom, user: Mob) {
    if (this.marked === target) return void user.toChat("<span class='warning'>This specimen is already marked!</span>");
    if (target instanceof Living && ((target instanceof Human && target.speciesId === "abductor") || target.isType("/mob/living/simple_animal/cow"))) {
      this.marked = target;
      user.toChat(`<span class='notice'>You mark ${e(target.name)} for future retrieval.</span>`);
    } else await this.prepare(target, user);
  }
  async prepare(target: Atom, user: Mob) {
    if (Math.max(Math.abs(target.x - user.x), Math.abs(target.y - user.y)) > 1 || target.z !== user.z) return void user.toChat("<span class='warning'>You need to be next to the specimen to prepare it for transport!</span>");
    user.toChat(`<span class='notice'>You begin preparing ${e(target.name)} for transport...</span>`);
    if (await user.doAfter(10000, target)) {
      this.marked = target instanceof Living ? target : null;
      user.toChat(`<span class='notice'>You finish preparing ${e(target.name)} for transport.</span>`);
    }
  }
  override destroy() {
    if (this.console) this.console.gizmo = null;
    super.destroy();
  }
}

/** The silencer: shuts down the radios of everyone near what it is pointed at */
export class AbductorSilencer extends AbductorItem {
  override type = "/obj/item/abductor/silencer";
  override attack(M: Mob, user: Mob) {
    if (!this.abductorCheck(user)) return;
    this.radioOff(M, user);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity) return;
    if (!this.abductorCheck(user)) return;
    this.radioOff(target, user);
  }
  radioOff(target: Atom, user: Mob) {
    if (!world.mobsInView(target, 7).includes(user)) return;
    const T = target.getTurf();
    if (!T) return;
    for (const M of world.mobsInView(T, 2)) {
      if (!(M instanceof Human) || M === user) continue;
      user.toChat(`<span class='notice'>You silence ${e(M.name)}'s radio devices.</span>`);
      radioOffMob(M);
    }
  }
}
function radioOffMob(M: Human) {
  const all: Atom[] = [];
  const walk = (A: Atom) => {
    for (const c of A.contents) {
      all.push(c);
      walk(c);
    }
  };
  walk(M);
  for (const I of all) {
    if (!I.isType("/obj/item/radio")) continue;
    const r = I as Atom & { listening: boolean; broadcasting: boolean };
    r.listening = false;
    // Headsets keep their microphones
    if (!I.isType("/obj/item/radio/headset")) r.broadcasting = false;
  }
}

/** The mental interface device: messages straight into a brain, or a command through a charged gland */
export class AbductorMindDevice extends AbductorItem {
  override type = "/obj/item/abductor/mind_device";
  mode = MIND_DEVICE_MESSAGE;
  /** Who was asked for their text and about whom: the answer is taken only from them, for that target */
  asked: { user: Mob; target: Atom; action: string } | null = null;
  override attackSelf(user: Mob) {
    if (!this.scientistCheck(user)) return;
    this.mode = this.mode === MIND_DEVICE_MESSAGE ? MIND_DEVICE_CONTROL : MIND_DEVICE_MESSAGE;
    this.iconState = this.mode === MIND_DEVICE_MESSAGE ? "mind_device_message" : "mind_device_control";
    user.toChat(`<span class='notice'>You switch the device to ${this.mode === MIND_DEVICE_MESSAGE ? "TRANSMISSION" : "COMMAND"} MODE</span>`);
  }
  override afterAttack(target: Atom, user: Mob) {
    if (!this.scientistCheck(user)) return;
    if (this.mode === MIND_DEVICE_CONTROL) this.mindControl(target, user);
    else this.mindMessage(target, user);
  }
  mindControl(target: Atom, user: Mob) {
    if (!(target instanceof Carbon)) return;
    const G = getOrgan(target, "heart") as (Atom & { mindControlUses: number; mindControlDuration: number; activeMindControl: boolean; isGland?: boolean }) | null;
    if (!G?.isGland) return void user.toChat("<span class='warning'>Your target does not have an experimental gland!</span>");
    if (!G.mindControlUses) return void user.toChat("<span class='warning'>Your target's gland is spent!</span>");
    if (G.activeMindControl) return void user.toChat("<span class='warning'>Your target is already under a mind-controlling influence!</span>");
    this.asked = { user, target, action: "control" };
    user.client?.openWindow({ id: `textinput:mindcontrol${this.id}`, kind: "textinput", title: "Enter command", width: 360, height: 200, data: { ui: "abductor_device", action: "control", arg: "text", extra: { device: this.id, target: target.id }, prompt: `Enter the command for your target to follow.Uses Left: ${G.mindControlUses}, Duration: ${displayTimeText(G.mindControlDuration)}`, maxLength: 1024 } });
  }
  mindMessage(target: Atom, user: Mob) {
    if (!(target instanceof Living)) return;
    if (target.stat === Stat.Dead) return void user.toChat("<span class='warning'>Your target is dead!</span>");
    this.asked = { user, target, action: "message" };
    user.client?.openWindow({ id: `textinput:mindmessage${this.id}`, kind: "textinput", title: "Enter message", width: 360, height: 200, data: { ui: "abductor_device", action: "message", arg: "text", extra: { device: this.id, target: target.id }, prompt: "Write a message to send to your target's brain.", maxLength: 1024 } });
  }
}
registerUI("abductor_device", (p, action, params) => {
  const D = world.get(Number(params.device));
  const user = p.mob;
  const target = world.get(Number(params.target));
  const text = String(params.text ?? "").replace(/[<>]/g, "").trim();
  if (!(D instanceof AbductorMindDevice) || !(user instanceof Living) || !text || !target) return;
  const asked = D.asked;
  if (!asked || asked.user !== user || asked.target !== target || asked.action !== action) return;
  D.asked = null;
  if (action === "control") {
    if (user.destroyed || user.getActiveHeld() !== D || D.loc !== user || !(target instanceof Carbon)) return;
    const G = getOrgan(target, "heart") as (Atom & { mindControl(command: string, user: Mob): boolean; isGland?: boolean }) | null;
    if (!G?.isGland || G.destroyed) return;
    if (antiMagicCheck(target, false, false, true, 0)) return void user.toChat("<span class='warning'>Your target seems to have some sort of tinfoil protection on, blocking the message from being sent!</span>");
    G.mindControl(text, user);
    user.toChat("<span class='notice'>You send the command to your target.</span>");
  } else if (action === "message") {
    if (!(target instanceof Living) || target.destroyed || target.stat === Stat.Dead) return;
    target.toChat(`<span class='italics'>You hear a voice in your head saying: </span><span class='abductor'>${e(text)}</span>`);
    user.toChat("<span class='notice'>You send the message to your target.</span>");
    log(LogCategory.Say, `${user.userkey}/${user.name} (abductor whisper) to ${target.userkey ?? "npc"}/${target.name}: ${text}`);
  }
});

const BATON_STUN = 0, BATON_SLEEP = 1, BATON_CUFF = 2, BATON_PROBE = 3, BATON_MODES = 4;
const BATON_STATES = ["wonderprodStun", "wonderprodSleep", "wonderprodCuff", "wonderprodProbe"];
const BATON_NAMES = ["stunning", "sleep inducement", "restraining", "probing"];
const BATON_EXAMINE = ["stun", "sleep inducement", "restraining", "probing"];

/** The advanced baton: stun, sleep (on the stunned), restrain, and probe */
export class AbductorBaton extends AbductorItem {
  override type = "/obj/item/abductor/baton";
  mode = BATON_STUN;
  override initialize() {
    super.initialize();
    this.updateIconState();
  }
  toggle(user: Mob) {
    this.mode = (this.mode + 1) % BATON_MODES;
    user.toChat(`<span class='notice'>You switch the baton to ${BATON_NAMES[this.mode]} mode.</span>`);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = BATON_STATES[this.mode];
    this.itemState = BATON_STATES[this.mode];
  }
  /** The toggle_mode action */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    user.addAction({ id: `baton_${this.id}`, name: "Toggle Mode", icon: this.icon, state: this.iconState, use: () => this.toggle(user) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`baton_${this.id}`);
  }
  override attack(target: Mob, user: Mob) {
    if (!this.abductorCheck(user)) return;
    if (target.isType("/mob/living/silicon/robot")) return void super.attack(target, user);
    if (!(target instanceof Living)) return;
    user.doAttackAnimation?.(target);
    if (target instanceof Human && target.checkShields(this, 0, `${e(user.name)}'s ${e(this.name)}`, "melee")) {
      target.playSound("sound/weapons/genhit.ogg", 50, true);
      return;
    }
    switch (this.mode) {
      case BATON_STUN: return this.stunAttack(target, user);
      case BATON_SLEEP: return this.sleepAttack(target, user);
      case BATON_CUFF: return void this.cuffAttack(target, user);
      case BATON_PROBE: return this.probeAttack(target, user);
    }
  }
  override attackSelf(user: Mob) {
    this.toggle(user);
  }
  stunAttack(L: Living, user: Mob) {
    (L as Living & { lastattacker?: string; lastattackeruserkey?: string | null }).lastattacker = (user as Living).realName;
    (L as Living & { lastattackeruserkey?: string | null }).lastattackeruserkey = user.userkey;
    L.paralyze(14000);
    L.stuttering = Math.max(L.stuttering, 7);
    world.events.emit("minorShock", L);
    L.visibleMessage(`<span class='danger'>${e(user.name)} has stunned ${e(L.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} has stunned you with ${e(this.name)}!</span>`);
    this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
    if (L instanceof Human) void L.forcesay(HIT_APPENDS);
    log(LogCategory.Attack, `${user.userkey}/${user.name} stunned ${L.userkey ?? "npc"}/${L.name} with an advanced baton`);
  }
  sleepAttack(L: Living, user: Mob) {
    if (L.incapacitated(true)) {
      if (antiMagicCheck(L, false, false, true)) {
        user.toChat("<span class='warning'>The specimen's tinfoil protection is interfering with the sleep inducement!</span>");
        L.visibleMessage(`<span class='danger'>${e(user.name)} tried to induced sleep in ${e(L.name)} with ${e(this.name)}, but ${pronounTheir(L)} tinfoil protection ${pronounThem(L)}!</span>`, "<span class='userdanger'>You feel a strange wave of heavy drowsiness wash over you, but your tinfoil protection deflects most of it!</span>");
        L.drowsyness += 2;
        return;
      }
      L.visibleMessage(`<span class='danger'>${e(user.name)} has induced sleep in ${e(L.name)} with ${e(this.name)}!</span>`, "<span class='userdanger'>You suddenly feel very drowsy!</span>");
      this.playSound("sound/weapons/egloves.ogg", 50, true, -1);
      L.sleeping(120000);
      log(LogCategory.Attack, `${user.userkey}/${user.name} put ${L.userkey ?? "npc"}/${L.name} to sleep with an advanced baton`);
    } else {
      if (antiMagicCheck(L, false, false, true, 0)) {
        user.toChat("<span class='warning'>The specimen's tinfoil protection is completely blocking our sleep inducement methods!</span>");
        L.visibleMessage(`<span class='danger'>${e(user.name)} tried to induce sleep in ${e(L.name)} with ${e(this.name)}, but ${pronounTheir(L)} tinfoil protection completely protected ${pronounThem(L)}!</span>`, "<span class='userdanger'>Any sense of drowsiness is quickly diminished as your tinfoil protection deflects the effects!</span>");
        return;
      }
      L.drowsyness += 1;
      user.toChat("<span class='warning'>Sleep inducement works fully only on stunned specimens! </span>");
      L.visibleMessage(`<span class='danger'>${e(user.name)} tried to induce sleep in ${e(L.name)} with ${e(this.name)}!</span>`, "<span class='userdanger'>You suddenly feel drowsy!</span>");
    }
  }
  async cuffAttack(L: Living, user: Mob) {
    if (!(L instanceof Carbon)) return;
    const C = L;
    if (C.handcuffed) return;
    if (C.getNumArms(false) >= 2 || C.getArmIgnore()) {
      this.playSound("sound/weapons/cablecuff.ogg", 30, true, -2);
      C.visibleMessage(`<span class='danger'>${e(user.name)} begins restraining ${e(C.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} begins shaping an energy field around your hands!</span>`);
      if ((await user.doMob(C, 3000)) && (C.getNumArms(false) >= 2 || C.getArmIgnore())) {
        if (!C.handcuffed) {
          const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/energy/used", null);
          C.cuffHands(cuffs);
          user.toChat(`<span class='notice'>You restrain ${e(C.name)}.</span>`);
          log(LogCategory.Attack, `${user.userkey}/${user.name} handcuffed ${C.userkey ?? "npc"}/${C.name} with an advanced baton`);
        }
      } else user.toChat(`<span class='warning'>You fail to restrain ${e(C.name)}.</span>`);
    } else user.toChat(`<span class='warning'>${e(C.name)} doesn't have two hands...</span>`);
  }
  probeAttack(L: Living, user: Mob) {
    L.visibleMessage(`<span class='danger'>${e(user.name)} probes ${e(L.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} probes you!</span>`);
    let species = "<span class='warning'>Unknown species</span>";
    let helptext = "<span class='warning'>Species unsuitable for experiments.</span>";
    if (L instanceof Human) {
      species = `<span class='notice'>${e(L.species.name)}</span>`;
      if (L.mind?.hasAntagDatum(Changeling)) species = "<span class='warning'>Changeling lifeform</span>";
      const heart = getOrgan(L, "heart") as (Atom & { isGland?: boolean }) | null;
      if (L.contents.some((c) => (c as Atom & { isGland?: boolean }).isGland)) helptext = "<span class='warning'>Experimental gland detected!</span>";
      else if (heart) helptext = "<span class='notice'>Subject suitable for experiments.</span>";
      else helptext = "<span class='warning'>Subject unsuitable for experiments.</span>";
    }
    user.toChat(`<span class='notice'>Probing result:</span>${species}`);
    user.toChat(helptext);
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(`<span class='warning'>The baton is in ${BATON_EXAMINE[this.mode]} mode.</span>`);
    return out;
  }
}
const pronounTheir = (A: Atom) => {
  const g = (A as Atom & { gender?: string }).gender;
  return g === "male" ? "his" : g === "female" ? "her" : g === "neuter" ? "its" : "their";
};

/** The hard-light restraints the baton makes: they break in a burst of energy when removed */
export class UsedEnergyCuffs extends Handcuffs {
  override type = "/obj/item/restraints/handcuffs/energy/used";
  override dropped(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)}'s ${e(this.name)} breaks in a discharge of energy!</span>`, `<span class='userdanger'>${e(user.name)}'s ${e(this.name)} breaks in a discharge of energy!</span>`);
    const T = user.getTurf();
    if (T) doSparks(4, true, T);
    super.dropped(user);
    // DROPDEL
    this.qdel();
  }
}

/** The alien headset: a captain's key and a syndicate one, and it can't be taken apart */
export class AbductorHeadset extends Headset {
  override type = "/obj/item/radio/headset/abductor";
  override initialize() {
    super.initialize();
    this.makeSyndie();
  }
  override screwdriverAct(_user: Mob, _tool: Item) {
    // Stops humans from disassembling abductor headsets
    return true;
  }
}

/** The machine beacon: tele-constructs abductor machinery where it is dropped */
export class AbductorMachineBeacon extends Item {
  override type = "/obj/item/abductor_machine_beacon";
  spawnedMachine: string | null = null;
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} places down ${e(this.name)} and activates it.</span>`, `<span class='notice'>You place down ${e(this.name)} and activate it.</span>`);
    user.dropItem(this);
    this.playSound("sound/machines/terminal_alert.ogg", 50);
    this.addTimer(() => this.trySpawnMachine(), 3000);
  }
  trySpawnMachine() {
    const T = this.loc;
    let viable = false;
    if (T?.isTurf() && T.isType("/turf/open/floor")) {
      viable = true;
      for (const thing of T.contents) if (thing.isType("/obj") && (thing.density || thing.isType("/obj/machinery") || thing.isType("/obj/structure"))) viable = false;
    }
    const path = typeof this.spawnedMachine === "string" ? this.spawnedMachine : (this.spawnedMachine as { $type?: string } | null)?.$type ?? null;
    if (viable && path && T) {
      this.playSound("sound/effects/phasein.ogg", 50, true);
      const M = world.spawn(path, T);
      this.visibleMessage(`<span class='notice'>${e(M.name)} warps on top of the beacon!`);
      this.qdel();
    } else this.playSound("sound/machines/buzz-two.ogg", 50);
  }
}

/** The recall implant: returns its host to their team's pad, every thirty seconds */
export class RecallImplant extends Implant {
  override type = "/obj/item/implant/abductor";
  home: (Atom & { retrieve(target: Living, ignoreBuckle?: boolean): void }) | null = null;
  cooldown = 30;
  override activate(cause?: unknown) {
    super.activate(cause);
    if (this.cooldown === 30) {
      if (this.impIn) this.home?.retrieve(this.impIn, true);
      this.cooldown = 0;
      SSobj.processing.add(this);
    } else this.impIn?.toChat(`<span class='warning'>You must wait ${30 - this.cooldown} seconds to use ${e(this.name)} again!</span>`);
  }
  /** process(): a tick of SSobj towards the next recall */
  process() {
    if (this.cooldown < 30) {
      this.cooldown++;
      if (this.cooldown === 30) SSobj.processing.delete(this);
    }
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override implant(target: Living, user: Mob | null = null, silent = false, force = false): boolean {
    if (!super.implant(target, user, silent, force)) return false;
    const team = target instanceof Human ? target.mind?.hasAntagDatum(AbductorAntag)?.getTeam() : null;
    if (team) this.home = getAbductorConsole(team.teamNumber)?.pad ?? null;
    if (!this.home) {
      const consoles = [...abductorConsoles].filter((c) => !c.destroyed);
      if (consoles.length) this.home = pick(consoles).pad;
    }
    return true;
  }
}

// ---- the round event (modules/events/abductor.dm) ----

/** spawn_role(): two volunteers become a new team's agent and scientist */
export function makeAbductorTeam(agent: Human, scientist: Human): AbductorTeam | null {
  const T = new AbductorTeam();
  if (T.teamNumber > ABDUCTOR_MAX_TEAMS) {
    allTeams.splice(allTeams.indexOf(T), 1);
    return null;
  }
  log(LogCategory.Game, `${scientist.userkey} has been selected as ${T.name} abductor scientist.`);
  log(LogCategory.Game, `${agent.userkey} has been selected as ${T.name} abductor agent.`);
  mindOf(scientist).addAntagDatum(new AbductorScientist(), T);
  mindOf(agent).addAntagDatum(new AbductorAgent(), T);
  return T;
}

/** add_antag_datum(/datum/antagonist/abductee) */
export function makeAbductee(H: Human): AbducteeAntag | null {
  return mindOf(H).addAntagDatum(new AbducteeAntag());
}

/** /obj/effect/landmark/abductor: where each team's agent and scientist arrive */
export class AbductorLandmark extends Landmark {
  teamNumber = 1;
}
registerType("/obj/effect/landmark/abductor", AbductorLandmark);
registerType("/obj/item/clothing/suit/armor/abductor/vest", AbductorVest);
registerType("/obj/item/abductor", AbductorItem);
registerType("/obj/item/abductor/gizmo", AbductorGizmo);
registerType("/obj/item/abductor/silencer", AbductorSilencer);
registerType("/obj/item/abductor/mind_device", AbductorMindDevice);
registerType("/obj/item/abductor/baton", AbductorBaton);
registerType("/obj/item/restraints/handcuffs/energy/used", UsedEnergyCuffs);
registerType("/obj/item/radio/headset/abductor", AbductorHeadset);
registerType("/obj/item/abductor_machine_beacon", AbductorMachineBeacon);
registerType("/obj/item/implant/abductor", RecallImplant);

void (null as Turf | null);
registerAntag(AbductorAgent, AbductorScientist, AbducteeAntag);

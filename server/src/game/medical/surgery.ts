// Surgery. Ported from modules/surgery: surgery.dm, surgery_step.dm, helpers.dm, organic_steps.dm,
// mechanic_steps.dm and every procedure file (advanced/ and advanced/bioware/ included).
// The procedures themselves (names, step lists, possible zones, target types, tech requirements and what replaces
// what) come straight from the original /datum/surgery and /datum/surgery_step typetree data; what each step does
// is written out below, one block per original step type.
//
// How it works, like the original: drapes (or a bedsheet) on a body part start a procedure picked from a list.
// The procedure is remembered on the patient. Hitting the patient with the right tool on help or disarm intent
// (disarm means "fail on purpose") performs the next step; the operating table, the operating computer's
// advanced procedures and the surgeon all come into it. Drapes again cancel before the first cut, or with a
// cautery (screwdriver for robotic parts) in the other hand after it.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Human, Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, pick, rand, capitalize } from "../util";
import { Organ, organs, getOrgan, insertOrgan, removeOrgan, setOrganLoss, adjustOrganLoss, getOrganLoss } from "./organs";
import { researchedDesignIds, station as researchStation } from "../research/research";
import { Slime } from "../mobs/slime";
import { dismember } from "../mobs/limbs";
import { diseasesOf } from "../disease/disease";
import { findGhost, Paddles } from "./medical";
import { messageAdmins } from "../announce";
import { StunBaton, EnergyGun } from "../combat/weapons";
import { Bodypart, attachLimb } from "../mobs/limbs";
import { embeddedIn, removeEmbeddedFromLimb } from "../mobs/embedding";
import { zombieInfect } from "../mobs/zombies";
import { gainTrauma, gainTraumaType, cureAllTraumas } from "./traumas";
import { brainwash } from "../machinery/implantchair";
import { Implant, implantsOf } from "../items/implants";
import { REAGENTS, reagentName } from "../reagents/holder";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// ---- zones ----
const ZONE_NAMES: Record<string, string> = { r_arm: "right arm", l_arm: "left arm", l_leg: "left leg", r_leg: "right leg", head: "head", chest: "chest", groin: "groin", eyes: "eyes", mouth: "mouth", l_hand: "left hand", r_hand: "right hand", l_foot: "left foot", r_foot: "right foot" };
/** parse_zone() */
export const parseZone = (z: string) => ZONE_NAMES[z] ?? z;
/** check_zone(): precise zones belong to a body part */
export function checkZone(z: string): string {
  switch (z) {
    case "eyes": case "mouth": return "head";
    case "groin": return "chest";
    case "l_hand": return "l_arm";
    case "r_hand": return "r_arm";
    case "l_foot": return "l_leg";
    case "r_foot": return "r_leg";
    default: return z;
  }
}

// BODYPART_ORGANIC / BODYPART_ROBOTIC
const BODYPART_ORGANIC = 1;
const BODYPART_ROBOTIC = 2;
/** The body part at a zone: whether there is one, its status and whether it's a pseudopart */
interface PartInfo { zone: string; status: number; pseudo: boolean }
function getBodypart(m: Living, zone: string): PartInfo | null {
  const z = checkZone(zone);
  if (!(m instanceof Carbon)) return null;
  if (!(m instanceof Human)) return { zone: z, status: BODYPART_ORGANIC, pseudo: false };
  if (z !== "chest" && m.missingLimbs.has(z)) return null;
  const pseudo = !!pseudoLimbs.get(m)?.has(z);
  return { zone: z, status: m.roboticLimbs.has(z) ? BODYPART_ROBOTIC : BODYPART_ORGANIC, pseudo };
}
/** is_pseudopart: limbs that are really a mounted chainsaw or arm blade */
const pseudoLimbs = new WeakMap<Human, Set<string>>();

// get_location_accessible(): clothing over the zone gets in the way
const HEAD = 1 << 0, CHEST = 1 << 1, GROIN = 1 << 2, LEG_LEFT = 1 << 3, LEG_RIGHT = 1 << 4, FOOT_LEFT = 1 << 5, FOOT_RIGHT = 1 << 6;
const ARM_LEFT = 1 << 7, ARM_RIGHT = 1 << 8, HAND_LEFT = 1 << 9, HAND_RIGHT = 1 << 10;
const HIDEEYES = 1 << 6, HIDEFACE = 1 << 7;
const GLASSESCOVERSEYES = 1 << 0, MASKCOVERSMOUTH = 1 << 3, HEADCOVERSMOUTH = 1 << 4;
export function locationAccessible(m: Mob, location: string): boolean {
  let covered = 0, face = 0, cover = 0;
  if (m instanceof Human) {
    for (const slot of ["back", "wear_mask", "head", "wear_suit", "w_uniform", "shoes", "belt", "gloves", "glasses", "ears"] as const) {
      const i = m.slots[slot];
      if (!i) continue;
      // the first three only count if they're clothing, like the original's typed loop
      if ((slot === "back" || slot === "wear_mask" || slot === "head") && !i.isType("/obj/item/clothing")) continue;
      covered |= i.bodyPartsCovered;
      face |= i.flagsInv;
      cover |= i.flagsCover;
    }
  }
  switch (location) {
    case "head": return !(covered & HEAD);
    case "eyes": return !(covered & HEAD || face & HIDEEYES || cover & GLASSESCOVERSEYES);
    case "mouth": return !(covered & HEAD || face & HIDEFACE || cover & MASKCOVERSMOUTH || cover & HEADCOVERSMOUTH);
    case "chest": return !(covered & CHEST);
    case "groin": return !(covered & GROIN);
    case "l_arm": return !(covered & ARM_LEFT);
    case "r_arm": return !(covered & ARM_RIGHT);
    case "l_leg": return !(covered & LEG_LEFT);
    case "r_leg": return !(covered & LEG_RIGHT);
    case "l_hand": return !(covered & HAND_LEFT);
    case "r_hand": return !(covered & HAND_RIGHT);
    case "l_foot": return !(covered & FOOT_LEFT);
    case "r_foot": return !(covered & FOOT_RIGHT);
  }
  return true;
}

// ---- the procedure and step definitions, from the typetree ----
export interface SurgeryDef {
  path: string;
  name: string;
  desc: string;
  steps: string[];
  targetMobtypes: string[];
  possibleLocs: string[];
  requiresBodypartType: number;
  ignoreClothes: boolean;
  requiresBodypart: boolean;
  successMultiplier: number;
  requiresRealBodypart: boolean;
  lyingRequired: boolean;
  selfOperable: boolean;
  requiresTech: boolean;
  canCancel: boolean;
  replacedBy: string | null;
  vars: Record<string, unknown>;
}
export interface StepDef {
  path: string;
  name: string;
  implements: [string, number][];
  acceptHand: boolean;
  acceptAnyItem: boolean;
  time: number;
  repeatable: boolean;
  chemsNeeded: string[];
  requireAllChems: boolean;
  siliconsObeyProb: boolean;
  vars: Record<string, unknown>;
}
const surgeryDefs = new Map<string, SurgeryDef>();
const stepDefs = new Map<string, StepDef>();
function surgeryDef(path: string): SurgeryDef {
  let d = surgeryDefs.get(path);
  if (d) return d;
  const v = resolvedVars(path);
  let steps = ((v.steps as unknown[]) ?? []).map(pathOf).filter((x): x is string => !!x);
  // healing.dm New(): a healing procedure with its own step type is incise (carefully), that step, close
  const healStep = pathOf(v.healingStepType);
  if (path.startsWith("/datum/surgery/healing") && healStep) steps = ["/datum/surgery_step/incise/nobleed", healStep, "/datum/surgery_step/close"];
  d = {
    path,
    name: String(v.name ?? "surgery"),
    desc: String(v.desc ?? ""),
    steps,
    targetMobtypes: ((v.targetMobtypes as unknown[]) ?? []).map(pathOf).filter((x): x is string => !!x),
    possibleLocs: ((v.possibleLocs as unknown[]) ?? []).map(String),
    requiresBodypartType: Number(v.requiresBodypartType ?? BODYPART_ORGANIC),
    ignoreClothes: !!v.ignoreClothes,
    requiresBodypart: v.requiresBodypart === undefined ? true : !!v.requiresBodypart,
    successMultiplier: Number(v.successMultiplier ?? 0),
    requiresRealBodypart: !!v.requiresRealBodypart,
    lyingRequired: v.lyingRequired === undefined ? true : !!v.lyingRequired,
    selfOperable: !!v.selfOperable,
    requiresTech: !!v.requiresTech,
    canCancel: v.canCancel === undefined ? true : !!v.canCancel,
    replacedBy: pathOf(v.replacedBy),
    vars: v,
  };
  surgeryDefs.set(path, d);
  return d;
}
function stepDef(path: string): StepDef {
  let d = stepDefs.get(path);
  if (d) return d;
  const v = resolvedVars(path);
  const impl = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x as Record<string, unknown>).map(([k, n]) => [k, Number(n)] as [string, number]) : []);
  const implementsList = impl(v.implements);
  // manipulate_organs/New(): implements + implements_extract
  if (v.implementsExtract) implementsList.push(...impl(v.implementsExtract));
  d = {
    path,
    name: String(v.name ?? ""),
    implements: implementsList,
    acceptHand: !!v.acceptHand,
    acceptAnyItem: !!v.acceptAnyItem,
    time: Number(v.time ?? 10),
    repeatable: !!v.repeatable,
    chemsNeeded: ((v.chemsNeeded as unknown[]) ?? []).map(pathOf).filter((x): x is string => !!x),
    requireAllChems: v.requireAllChems === undefined ? true : !!v.requireAllChems,
    siliconsObeyProb: !!v.siliconsObeyProb,
    vars: v,
  };
  stepDefs.set(path, d);
  return d;
}
/** GLOB.surgeries_list: one of every procedure type */
let allSurgeries: SurgeryDef[] | null = null;
function surgeriesList(): SurgeryDef[] {
  allSurgeries ??= subtypesOf("/datum/surgery").map(surgeryDef);
  return allSurgeries;
}

// ---- a procedure in progress on someone ----
export class Surgery {
  def: SurgeryDef;
  target: Living;
  location: string;
  /** 1-based, like the original */
  status = 1;
  stepInProgress = false;
  operatedBodypart: PartInfo | null;
  /** state the procedure keeps between steps (healing's antispam) */
  data: Record<string, unknown> = {};
  constructor(def: SurgeryDef, target: Living, location: string, part: PartInfo | null) {
    this.def = def;
    this.target = target;
    this.location = location;
    this.operatedBodypart = part;
    surgeriesOf(target).push(this);
  }
  get name() {
    return this.def.name;
  }
  /** next_step(): try the current step with whatever the surgeon is holding */
  async nextStep(user: Mob, intent: Intent): Promise<boolean> {
    if (this.stepInProgress) return true;
    const tryToFail = intent === Intent.Disarm;
    const step = this.getStep();
    if (step) {
      const tool = user.getActiveHeld();
      if (await step.tryOp(user, this.target, user.zoneSelected, tool, this, tryToFail)) return true;
      if (tool && tool.itemFlags & SURGICAL_TOOL) {
        user.toChat("<span class='warning'>This step requires a different tool!</span>");
        return true;
      }
    }
    return false;
  }
  getStep(): SurgeryStep | null {
    const p = this.def.steps[this.status - 1];
    return p ? new SurgeryStep(stepDef(p)) : null;
  }
  getNextStep(): SurgeryStep | null {
    const p = this.def.steps[this.status];
    return p ? new SurgeryStep(stepDef(p)) : null;
  }
  complete() {
    this.remove();
  }
  remove() {
    const list = surgeriesOf(this.target);
    const i = list.indexOf(this);
    if (i >= 0) list.splice(i, 1);
  }
  /** get_propability_multiplier(): the surface the patient is on */
  probabilityMultiplier() {
    const t = this.target.getTurf();
    let p = 0.5;
    const has = (path: string) => !!t?.contents.some((c) => c.isType(path));
    if (has("/obj/structure/table/optable")) p = 1;
    else if (has("/obj/machinery/stasis")) p = 0.9;
    else if (has("/obj/structure/table")) p = 0.8;
    else if (has("/obj/structure/bed")) p = 0.7;
    return p + this.def.successMultiplier;
  }
}
const SURGICAL_TOOL = 1 << 10;
const surgeriesMap = new WeakMap<Living, Surgery[]>();
/** mob/living/surgeries */
export function surgeriesOf(m: Living): Surgery[] {
  let l = surgeriesMap.get(m);
  if (!l) surgeriesMap.set(m, (l = []));
  return l;
}

// ---- what each step type does ----
interface StepImpl {
  preop?(s: SurgeryStep, user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): Promise<number | void> | number | void;
  success?(s: SurgeryStep, user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): Promise<boolean> | boolean;
  failure?(s: SurgeryStep, user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): boolean;
  toolCheck?(s: SurgeryStep, user: Mob, tool: Item): boolean;
}
const STEP_IMPLS = new Map<string, StepImpl>();
/** Other modules (abductors) add their own steps */
export function registerStep(path: string, impl: StepImpl) {
  STEP_IMPLS.set(path, impl);
}
/** The step's behaviour: its own, or the nearest parent type's, for each hook */
function implFor(path: string, hook: keyof StepImpl): StepImpl | null {
  for (let p = path; p.startsWith("/datum/surgery_step"); p = p.slice(0, p.lastIndexOf("/"))) {
    const i = STEP_IMPLS.get(p);
    if (i?.[hook]) return i;
    if (p === "/datum/surgery_step") break;
  }
  return null;
}

export class SurgeryStep {
  def: StepDef;
  implementType: string | null = null;
  repeatable: boolean;
  /** step-local state (the organ picked, the gender chosen, the objective typed in) */
  data: Record<string, unknown> = {};
  constructor(def: StepDef) {
    this.def = def;
    this.repeatable = def.repeatable;
  }
  get name() {
    return this.def.name;
  }
  get path() {
    return this.def.path;
  }
  is(path: string) {
    return this.def.path === path || this.def.path.startsWith(path + "/");
  }
  toolCheck(user: Mob, tool: Item) {
    return implFor(this.path, "toolCheck")?.toolCheck!(this, user, tool) ?? true;
  }
  async tryOp(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery, tryToFail = false): Promise<boolean> {
    let success = false;
    if (this.def.acceptHand) {
      if (!tool) success = true;
      if (user instanceof Silicon) success = true;
    }
    if (this.def.acceptAnyItem) {
      if (tool && this.toolCheck(user, tool)) success = true;
    } else if (tool) {
      for (const [key, _chance] of this.def.implements) {
        const match = key.startsWith("/") ? tool.isType(key) : tool.toolBehaviour === key;
        if (!match) continue;
        this.implementType = key;
        if (this.toolCheck(user, tool)) {
          success = true;
          break;
        }
      }
    }
    if (success) {
      if (zone === surgery.location) {
        if (locationAccessible(target, zone) || surgery.def.ignoreClothes) await this.initiate(user, target, zone, tool, surgery, tryToFail);
        else user.toChat(`<span class='warning'>You need to expose ${e(target.name)}'s ${parseZone(zone)} to perform surgery on it!</span>`);
      }
      return true;
    }
    if (this.repeatable) {
      const next = surgery.getNextStep();
      if (next) {
        surgery.status++;
        if (await next.tryOp(user, target, user.zoneSelected, user.getActiveHeld(), surgery)) return true;
        surgery.status--;
      }
    }
    return false;
  }
  async initiate(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery, tryToFail = false): Promise<boolean> {
    // heal/initiate(): keep patching while there's damage of the right kind
    if (this.is("/datum/surgery_step/heal")) {
      const brute = Number(this.def.vars.brutehealing ?? 0), burn = Number(this.def.vars.burnhealing ?? 0);
      if (!(await this.initiateOnce(user, target, zone, tool, surgery, tryToFail))) return false;
      while ((brute && target.bruteLoss) || (burn && target.fireLoss)) if (!(await this.initiateOnce(user, target, zone, tool, surgery, tryToFail))) break;
      return true;
    }
    return this.initiateOnce(user, target, zone, tool, surgery, tryToFail);
  }
  async initiateOnce(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery, tryToFail: boolean): Promise<boolean> {
    surgery.stepInProgress = true;
    let advance = false;
    if ((await this.preop(user, target, zone, tool, surgery)) === -1) {
      surgery.stepInProgress = false;
      return false;
    }
    const speedMod = tool ? tool.toolspeed : 1;
    if (await user.doAfter(this.def.time * speedMod, target)) {
      let chance = 100;
      if (this.implementType) chance = this.def.implements.find(([k]) => k === this.implementType)?.[1] ?? 0;
      chance *= surgery.probabilityMultiplier();
      if ((prob(chance) || (user instanceof Silicon && !this.def.siliconsObeyProb)) && this.chemCheck(target) && !tryToFail) {
        if (await this.success(user, target, zone, tool, surgery)) advance = true;
      } else if (this.failure(user, target, zone, tool, surgery)) advance = true;
      if (advance && !this.repeatable) {
        surgery.status++;
        if (surgery.status > surgery.def.steps.length) surgery.complete();
      }
    }
    surgery.stepInProgress = false;
    return advance;
  }
  async preop(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): Promise<number | void> {
    const i = implFor(this.path, "preop");
    if (i) return i.preop!(this, user, target, zone, tool, surgery);
    displayResults(user, target, `<span class='notice'>You begin to perform surgery on ${e(target.name)}...</span>`, `${e(user.name)} begins to perform surgery on ${e(target.name)}.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}.`);
  }
  async success(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): Promise<boolean> {
    const i = implFor(this.path, "success");
    if (i) return i.success!(this, user, target, zone, tool, surgery);
    return stepSucceeds(user, target);
  }
  failure(user: Mob, target: Living, zone: string, tool: Item | null, surgery: Surgery): boolean {
    const i = implFor(this.path, "failure");
    if (i) return i.failure!(this, user, target, zone, tool, surgery);
    displayResults(user, target, "<span class='warning'>You screw up!</span>", `<span class='warning'>${e(user.name)} screws up!</span>`, `${e(user.name)} finishes.`, true);
    return false;
  }
  chemCheck(target: Living) {
    const chems = this.def.chemsNeeded;
    if (!chems.length) return true;
    const has = (r: string) => !!(target as Living & { reagents?: { has(p: string): boolean } }).reagents?.has(r);
    return this.def.requireAllChems ? chems.every(has) : chems.some(has);
  }
  /** get_chem_list() */
  chemList(): string {
    const names = this.def.chemsNeeded.filter((r) => REAGENTS.has(r)).map((r) => reagentName(r));
    if (!names.length) return "";
    if (names.length === 1) return names[0];
    return `${names.slice(0, -1).join(", ")}${this.def.requireAllChems ? " and " : " or "}${names[names.length - 1]}`;
  }
}
/** The default surgery_step/success() */
function stepSucceeds(user: Mob, target: Living) {
  displayResults(user, target, "<span class='notice'>You succeed.</span>", `${e(user.name)} succeeds!`, `${e(user.name)} finishes.`);
  return true;
}

/** display_results(): only the surgeon and whoever's looking over their shoulder see clearly what's going on */
export function displayResults(user: Mob, target: Atom, selfMessage: string, detailed: string, vague: string, targetDetailed = false) {
  const t = user.getTurf();
  if (!t) return;
  for (const m of world.mobsInView(user, 7)) {
    if (m === user) {
      m.toChat(selfMessage);
      continue;
    }
    const near = Math.max(Math.abs(m.x - user.x), Math.abs(m.y - user.y)) <= 1 && m.z === user.z;
    if (near && (targetDetailed || m !== target)) m.toChat(detailed);
    else if (vague) m.toChat(vague);
  }
}

const zoneOf = (z: string) => parseZone(z);
const isHot = (i: Item) => i.heat > 0;
const isSharp = (i: Item) => i.sharpness > 0;
const bleedMore = (t: Living, n: number) => {
  if (t instanceof Human) t.bleedRate += n;
};
const bleedLess = (t: Living, n: number) => {
  if (t instanceof Human) t.bleedRate = Math.max(t.bleedRate - n, 0);
};
const healBodypart = (t: Living, brute: number, burn: number) => {
  if (brute) t.adjustBruteLoss(-brute);
  if (burn) t.adjustFireLoss(-burn);
};
const sawInSteps = (s: Surgery) => s.def.steps.includes("/datum/surgery_step/saw");
const isAbductor = (m: Mob) => m instanceof Human && m.speciesId === "abductor";
const hasBrain = (t: Living) => !!getOrgan(t as Human, "brain");
/** p_they()/p_do() */
const genderOf = (m: Mob) => (m as Mob & { gender?: string }).gender ?? "plural";
const they = (m: Mob) => (genderOf(m) === "female" ? "she" : genderOf(m) === "male" ? "he" : "they");

// organic_steps.dm
registerStep("/datum/surgery_step/incise", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to make an incision in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to make an incision in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to make an incision in ${e(target.name)}'s ${zoneOf(zone)}.`),
  toolCheck: (s, _user, tool) => !(s.implementType === "/obj/item" && !isSharp(tool)),
  success: (_s, user, target, zone) => {
    if (target instanceof Human && !target.noBlood()) {
      displayResults(user, target, `<span class='notice'>Blood pools around the incision in ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `Blood pools around the incision in ${e(target.name)}'s ${zoneOf(zone)}.`, "");
      target.bleedRate += 3;
    }
    return true;
  },
});
registerStep("/datum/surgery_step/incise/nobleed", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to <i>carefully</i> make an incision in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to <i>carefully</i> make an incision in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to <i>carefully</i> make an incision in ${e(target.name)}'s ${zoneOf(zone)}.`),
  success: () => true,
});
registerStep("/datum/surgery_step/clamp_bleeders", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to clamp bleeders in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to clamp bleeders in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to clamp bleeders in ${e(target.name)}'s ${zoneOf(zone)}.`),
  success: (_s, user, target, _zone, _tool, surgery) => {
    if (sawInSteps(surgery)) healBodypart(target, 20, 0);
    bleedLess(target, 3);
    return stepSucceeds(user, target);
  },
});
registerStep("/datum/surgery_step/retract_skin", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to retract the skin in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to retract the skin in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to retract the skin in ${e(target.name)}'s ${zoneOf(zone)}.`),
});
registerStep("/datum/surgery_step/close", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to mend the incision in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to mend the incision in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to mend the incision in ${e(target.name)}'s ${zoneOf(zone)}.`),
  toolCheck: (s, _user, tool) => (s.implementType === "welder" || s.implementType === "/obj/item" ? isHot(tool) : true),
  success: (_s, user, target, _zone, _tool, surgery) => {
    if (sawInSteps(surgery)) healBodypart(target, 45, 0);
    bleedLess(target, 3);
    return stepSucceeds(user, target);
  },
});
registerStep("/datum/surgery_step/saw", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to saw through the bone in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to saw through the bone in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to saw through the bone in ${e(target.name)}'s ${zoneOf(zone)}.`),
  success: (_s, user, target, zone) => {
    target.applyDamage(50, "brute", zone);
    displayResults(user, target, `<span class='notice'>You saw ${e(target.name)}'s ${zoneOf(zone)} open.</span>`, `${e(user.name)} saws ${e(target.name)}'s ${zoneOf(zone)} open!`, `${e(user.name)} saws ${e(target.name)}'s ${zoneOf(zone)} open!`);
    return true;
  },
});
registerStep("/datum/surgery_step/drill", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to drill into the bone in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to drill into the bone in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to drill into the bone in ${e(target.name)}'s ${zoneOf(zone)}.`),
  success: (_s, user, target, zone) => {
    displayResults(user, target, `<span class='notice'>You drill into ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} drills into ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} drills into ${e(target.name)}'s ${zoneOf(zone)}!`);
    return true;
  },
});

// mechanic_steps.dm. The original's sharp-item check for opening the shell was typed onto a step that doesn't
// exist (mechanic_incise), so opening a shell takes any item at 10%
const mechPreop = (verb: string) => (_s: SurgeryStep, user: Mob, target: Living, zone: string) => displayResults(user, target, `<span class='notice'>You begin to ${verb} ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to ${verb} ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to ${verb} ${e(target.name)}'s ${zoneOf(zone)}.`);
registerStep("/datum/surgery_step/mechanic_open", { preop: mechPreop("unscrew the shell of") });
registerStep("/datum/surgery_step/mechanic_close", { preop: mechPreop("screw the shell of"), toolCheck: (s, _user, tool) => !(s.implementType === "/obj/item" && !isSharp(tool)) });
registerStep("/datum/surgery_step/prepare_electronics", { preop: mechPreop("prepare electronics in") });
registerStep("/datum/surgery_step/mechanic_unwrench", { preop: mechPreop("unwrench some bolts in") });
registerStep("/datum/surgery_step/mechanic_wrench", { preop: mechPreop("wrench some bolts in") });
registerStep("/datum/surgery_step/open_hatch", { preop: mechPreop("open the hatch holders in") });

// amputation.dm
registerStep("/datum/surgery_step/sever_limb", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to sever ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to sever ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} begins to sever ${e(target.name)}'s ${zoneOf(zone)}!`),
  success: (_s, user, target, zone, _tool, surgery) => {
    displayResults(user, target, `<span class='notice'>You sever ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} severs ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} severs ${e(target.name)}'s ${zoneOf(zone)}!`);
    if (surgery.operatedBodypart && target instanceof Human) dismember(target, surgery.operatedBodypart.zone, "surgically removed");
    return true;
  },
});

// brain_surgery.dm
registerStep("/datum/surgery_step/fix_brain", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to fix ${e(target.name)}'s brain...</span>`, `${e(user.name)} begins to fix ${e(target.name)}'s brain.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s brain.`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You succeed in fixing ${e(target.name)}'s brain.</span>`, `${e(user.name)} successfully fixes ${e(target.name)}'s brain!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    removeBrainwashing(target);
    setOrganLoss(target as Human, "brain", getOrganLoss(target as Human, "brain") - 60);
    if (target instanceof Human) cureAllTraumas(target, TRAUMA_RESILIENCE_SURGERY);
    return true;
  },
  failure: (_s, user, target) => {
    if (hasBrain(target)) {
      displayResults(user, target, "<span class='warning'>You screw up, causing more damage!</span>", `<span class='warning'>${e(user.name)} screws up, causing brain damage!</span>`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
      adjustOrganLoss(target as Human, "brain", 60);
      if (target instanceof Human) gainTraumaType(target, "/datum/brain_trauma/severe", TRAUMA_RESILIENCE_LOBOTOMY);
    } else user.visibleMessage(`<span class='warning'>${e(user.name)} suddenly notices that the brain ${they(user)} ${genderOf(user) === "plural" ? "were" : "was"} working on is not there anymore.`, "<span class='warning'>You suddenly notice that the brain you were working on is not there anymore.</span>");
    return false;
  },
});
const TRAUMA_RESILIENCE_SURGERY = 2;
const TRAUMA_RESILIENCE_LOBOTOMY = 3;
const TRAUMA_RESILIENCE_MAGIC = 4;
/** mind.remove_antag_datum(/datum/antagonist/brainwashed): the imprinted directive goes */
function removeBrainwashing(t: Living) {
  const tt = t as Living & { cloneDirective?: string };
  if (tt.cloneDirective) t.toChat("<span class='notice'>The words burned into your mind fade away. You are free.</span>");
  tt.cloneDirective = undefined;
}

// cavity_implant.dm
const cavity = (t: Living) => t as Living & { cavityItem?: Item | null };
registerStep("/datum/surgery_step/handle_cavity", {
  toolCheck: (_s, _user, tool) => !(tool.isType("/obj/item/cautery") || tool.isType("/obj/item/gun/energy/laser")) && !isHot(tool),
  preop: (s, user, target, zone, tool) => {
    s.data.IC = cavity(target).cavityItem ?? null;
    if (tool) displayResults(user, target, `<span class='notice'>You begin to insert ${e(tool.name)} into ${e(target.name)}'s ${zone}...</span>`, `${e(user.name)} begins to insert ${e(tool.name)} into ${e(target.name)}'s ${zone}.`, `${e(user.name)} begins to insert ${tool.wClass > 2 ? e(tool.name) : "something"} into ${e(target.name)}'s ${zone}.`);
    else displayResults(user, target, `<span class='notice'>You check for items in ${e(target.name)}'s ${zone}...</span>`, `${e(user.name)} checks for items in ${e(target.name)}'s ${zone}.`, `${e(user.name)} looks for something in ${e(target.name)}'s ${zone}.`);
  },
  success: (s, user, target, zone, tool) => {
    const IC = s.data.IC as Item | null;
    if (tool) {
      if (IC || tool.wClass > 3 || tool.itemFlags & NODROP_FLAG || tool.isType("/obj/item/organ")) {
        user.toChat(`<span class='warning'>You can't seem to fit ${e(tool.name)} in ${e(target.name)}'s ${zone}!</span>`);
        return false;
      }
      displayResults(user, target, `<span class='notice'>You stuff ${e(tool.name)} into ${e(target.name)}'s ${zone}.</span>`, `${e(user.name)} stuffs ${e(tool.name)} into ${e(target.name)}'s ${zone}!`, `${e(user.name)} stuffs ${tool.wClass > 2 ? e(tool.name) : "something"} into ${e(target.name)}'s ${zone}.`);
      user.unequip(tool, true);
      tool.forceMove(target);
      cavity(target).cavityItem = tool;
      return true;
    }
    if (IC) {
      displayResults(user, target, `<span class='notice'>You pull ${e(IC.name)} out of ${e(target.name)}'s ${zone}.</span>`, `${e(user.name)} pulls ${e(IC.name)} out of ${e(target.name)}'s ${zone}!`, `${e(user.name)} pulls ${IC.wClass > 2 ? e(IC.name) : "something"} out of ${e(target.name)}'s ${zone}.`);
      if (!user.putInHands(IC)) IC.forceMove(user.getTurf());
      cavity(target).cavityItem = null;
      return true;
    }
    user.toChat(`<span class='warning'>You don't find anything in ${e(target.name)}'s ${zone}.</span>`);
    return false;
  },
});
const NODROP_FLAG = 1 << 1;

// core_removal.dm
registerStep("/datum/surgery_step/extract_core", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to extract a core from ${e(target.name)}...</span>`, `${e(user.name)} begins to extract a core from ${e(target.name)}.`, `${e(user.name)} begins to extract a core from ${e(target.name)}.`),
  success: (_s, user, target) => {
    const slime = target as Slime;
    if (slime.cores > 0) {
      slime.cores--;
      displayResults(user, target, `<span class='notice'>You successfully extract a core from ${e(target.name)}. ${slime.cores} core${slime.cores === 1 ? "" : "s"} remaining.</span>`, `${e(user.name)} successfully extracts a core from ${e(target.name)}!`, `${e(user.name)} successfully extracts a core from ${e(target.name)}!`);
      world.spawn(slime.coretype, slime.loc);
      if (slime.cores <= 0) {
        slime.iconState = `${slime.colour} baby slime dead-nocore`;
        slime.changed();
        return true;
      }
      return false;
    }
    user.toChat(`<span class='warning'>There aren't any cores left in ${e(target.name)}!</span>`);
    return true;
  },
});

// coronary_bypass.dm
registerStep("/datum/surgery_step/incise_heart", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to make an incision in ${e(target.name)}'s heart...</span>`, `${e(user.name)} begins to make an incision in ${e(target.name)}'s heart.`, `${e(user.name)} begins to make an incision in ${e(target.name)}'s heart.`),
  success: (_s, user, target) => {
    if (target instanceof Human && !target.noBlood()) {
      displayResults(user, target, `<span class='notice'>Blood pools around the incision in ${e(target.name)}'s heart.</span>`, `Blood pools around the incision in ${e(target.name)}'s heart.`, "");
      target.bleedRate += 10;
      target.adjustBruteLoss(10);
    }
    return true;
  },
  failure: (_s, user, target) => {
    if (target instanceof Human) {
      displayResults(user, target, "<span class='warning'>You screw up, cutting too deeply into the heart!</span>", `<span class='warning'>${e(user.name)} screws up, causing blood to spurt out of ${e(target.name)}'s chest!</span>`, `<span class='warning'>${e(user.name)} screws up, causing blood to spurt out of ${e(target.name)}'s chest!</span>`);
      target.bleedRate += 20;
      adjustOrganLoss(target, "heart", 10);
      target.adjustBruteLoss(10);
    }
    return false;
  },
});
registerStep("/datum/surgery_step/coronary_bypass", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to graft a bypass onto ${e(target.name)}'s heart...</span>`, `${e(user.name)} begins to graft something onto ${e(target.name)}'s heart!`, `${e(user.name)} begins to graft something onto ${e(target.name)}'s heart!`),
  success: (_s, user, target) => {
    setOrganLoss(target as Human, "heart", 60);
    const heart = getOrgan(target as Human, "heart");
    if (heart) heart.operated = true;
    displayResults(user, target, `<span class='notice'>You successfully graft a bypass onto ${e(target.name)}'s heart.</span>`, `${e(user.name)} finishes grafting something onto ${e(target.name)}'s heart.`, `${e(user.name)} finishes grafting something onto ${e(target.name)}'s heart.`);
    return true;
  },
  failure: (_s, user, target) => {
    if (target instanceof Human) {
      displayResults(user, target, "<span class='warning'>You screw up in attaching the graft, and it tears off, tearing part of the heart!</span>", `<span class='warning'>${e(user.name)} screws up, causing blood to spurt out of ${e(target.name)}'s chest profusely!</span>`, `<span class='warning'>${e(user.name)} screws up, causing blood to spurt out of ${e(target.name)}'s chest profusely!</span>`);
      adjustOrganLoss(target, "heart", 20);
      target.bleedRate += 30;
    }
    return false;
  },
});

// dental_implant.dm
registerStep("/datum/surgery_step/insert_pill", {
  preop: (_s, user, target, zone, tool) => displayResults(user, target, `<span class='notice'>You begin to wedge ${e(tool?.name ?? "")} in ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to wedge the ${e(tool?.name ?? "")} in ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to wedge something in ${e(target.name)}'s ${zoneOf(zone)}.`),
  success: (_s, user, target, zone, tool) => {
    if (!tool?.isType("/obj/item/reagent_containers/pill")) return false;
    user.unequip(tool, true);
    tool.forceMove(target);
    const id = `pill_${tool.id}`;
    target.addAction({ id, name: `Activate ${tool.name}`, icon: tool.icon, state: tool.iconState, use: (m) => {
      if (tool.loc !== m) return;
      m.toChat(`<span class='caution'>You grit your teeth and burst the implanted ${e(tool.name)}!</span>`);
      log(LogCategory.Attack, `${m.ckey}/${m.name} swallowed an implanted pill`);
      const r = (tool as Item & { reagents?: { total: number; transferTo(dest: unknown, amount: number, mult?: number, method?: number): void } }).reagents;
      if (r?.total && (m as Carbon).reagents) r.transferTo((m as Carbon).reagents, r.total, 1, 1);
      tool.qdel();
      m.removeAction(id);
    } });
    displayResults(user, target, `<span class='notice'>You wedge ${e(tool.name)} into ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} wedges the ${e(tool.name)} into ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} wedges something into ${e(target.name)}'s ${zoneOf(zone)}!`);
    return true;
  },
});

// experimental_dissection.dm
const BASE_HUMAN_REWARD = 500;
const dissected = new WeakMap<Living, Set<string>>();
function dissectionValue(target: Living, surgery: Surgery) {
  let cost = BASE_HUMAN_REWARD;
  if (target.isType("/mob/living/carbon/alien/humanoid/royal")) cost = BASE_HUMAN_REWARD * 10;
  else if (target.isType("/mob/living/carbon/alien/humanoid")) cost = BASE_HUMAN_REWARD * 5;
  else if (target.isType("/mob/living/carbon/monkey")) cost = BASE_HUMAN_REWARD * 0.5;
  else if (target instanceof Human) {
    const sp = target.speciesId;
    if (sp === "abductor") cost = BASE_HUMAN_REWARD * 4;
    else if (sp.includes("golem") || sp === "zombie" || sp === "memezombies") cost = BASE_HUMAN_REWARD * 3;
    else if (["jelly", "slime", "lum", "stargazer", "pod"].includes(sp)) cost = BASE_HUMAN_REWARD * 2;
  } else cost = BASE_HUMAN_REWARD * 0.6;
  // no double dipping
  let adjust = 0;
  for (const p of ["/datum/surgery/advanced/experimental_dissection", ...subtypesOf("/datum/surgery/advanced/experimental_dissection")]) {
    const d = surgeryDef(p);
    if (dissected.get(target)?.has(d.name)) adjust = Math.max(adjust, Number(d.vars.valueMultiplier ?? 1)) - 1;
  }
  adjust *= cost;
  cost *= Number(surgery.def.vars.valueMultiplier ?? 1);
  return cost - adjust;
}
registerStep("/datum/surgery_step/dissection", {
  preop: (_s, user, target) => user.visibleMessage(`${e(user.name)} starts dissecting ${e(target.name)}.`, `<span class='notice'>You start dissecting ${e(target.name)}.</span>`),
  success: (s, user, target, _zone, _tool, surgery) => {
    const points = dissectionValue(target, surgery);
    user.visibleMessage(`${e(user.name)} dissects ${e(target.name)}, discovering ${points} point${points === 1 ? "" : "s"} of data!`, `<span class='notice'>You dissect ${e(target.name)}, and add your ${points} point${points === 1 ? "" : "s"} worth of discoveries to the research database!</span>`);
    researchStation.points += points;
    target.applyDamage(80, "brute", "chest");
    let set = dissected.get(target);
    if (!set) dissected.set(target, (set = new Set()));
    set.add(surgery.name);
    s.repeatable = false;
    return true;
  },
  failure: (_s, user, target, _zone, _tool, surgery) => {
    user.visibleMessage(`${e(user.name)} dissects ${e(target.name)}!`, `<span class='notice'>You dissect ${e(target.name)}, but do not find anything particularly interesting.</span>`);
    researchStation.points += Math.round(dissectionValue(target, surgery) * 0.01);
    target.applyDamage(80, "brute", "chest");
    return true;
  },
});

// eye_surgery.dm
registerStep("/datum/surgery_step/fix_eyes", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to fix ${e(target.name)}'s eyes...</span>`, `${e(user.name)} begins to fix ${e(target.name)}'s eyes.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s eyes.`),
  success: (_s, user, target) => {
    user.visibleMessage(`${e(user.name)} successfully fixes ${e(target.name)}'s eyes!`, `<span class='notice'>You succeed in fixing ${e(target.name)}'s eyes.</span>`);
    displayResults(user, target, `<span class='notice'>You succeed in fixing ${e(target.name)}'s eyes.</span>`, `${e(user.name)} successfully fixes ${e(target.name)}'s eyes!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s eyes.`);
    world.events.emit("eyesFixed", target);
    target.eyeBlind = 0;
    target.eyeBlurry = Math.max(target.eyeBlurry, 35);
    setOrganLoss(target as Human, "eye_sight", 0);
    return true;
  },
  failure: (_s, user, target) => {
    if (hasBrain(target)) {
      displayResults(user, target, `<span class='warning'>You accidentally stab ${e(target.name)} right in the brain!</span>`, `<span class='warning'>${e(user.name)} accidentally stabs ${e(target.name)} right in the brain!</span>`, `<span class='warning'>${e(user.name)} accidentally stabs ${e(target.name)} right in the brain!</span>`);
      adjustOrganLoss(target as Human, "brain", 70);
    } else displayResults(user, target, `<span class='warning'>You accidentally stab ${e(target.name)} right in the brain! Or would have, if ${e(target.name)} had a brain.</span>`, `<span class='warning'>${e(user.name)} accidentally stabs ${e(target.name)} right in the brain! Or would have, if ${e(target.name)} had a brain.</span>`, `<span class='warning'>${e(user.name)} accidentally stabs ${e(target.name)} right in the brain!</span>`);
    return false;
  },
});

// gender_reassignment.dm
registerStep("/datum/surgery_step/reshape_genitals", {
  preop: async (s, user, target) => {
    const chosen = await choose(user, "Which gender?", ["Male", "Female", "Plural"]);
    s.data.chosen = chosen;
    if (!chosen) return;
    if (chosen === "Male") displayResults(user, target, `<span class='notice'>${e(user.name)} begins to reshape ${e(target.name)}'s genitals to look more masculine.</span>`, `${e(user.name)} begins to reshape ${e(target.name)}'s genitals to look more masculine.`, `You begin to reshape ${e(target.name)}'s genitals to look more masculine...`);
    else if (chosen === "Female") displayResults(user, target, `<span class='notice'>${e(user.name)} begins to reshape ${e(target.name)}'s genitals to look more feminine.</span>`, `${e(user.name)} begins to reshape ${e(target.name)}'s genitals to look more feminine.`, `You begin to reshape ${e(target.name)}'s genitals to look more feminine...`);
    else displayResults(user, target, `<span class='notice'>${e(user.name)} begins to remove ${e(target.name)}'s genitals.</span>`, `${e(user.name)} begins to remove ${e(target.name)}'s genitals.`, `You begin to remove ${e(target.name)}'s genitals...`);
  },
  success: (s, user, target) => {
    // a cancelled prompt leaves no choice, which the original treats as "remove them"
    if (s.data.chosen === "Male") {
      user.visibleMessage(`${e(user.name)} has made a man of ${e(target.name)}!`, `<span class='notice'>You made ${e(target.name)} a man.</span>`);
      (target as Human).gender = "male";
    } else if (s.data.chosen === "Female") {
      user.visibleMessage(`${e(user.name)} has made a woman of ${e(target.name)}!`, `<span class='notice'>You made ${e(target.name)} a woman.</span>`);
      (target as Human).gender = "female";
    } else {
      user.visibleMessage(`${e(user.name)} has removed ${e(target.name)}'s genitals!`, `<span class='notice'>You removed ${e(target.name)}'s genitals.</span>`);
      (target as Human).gender = "plural";
    }
    return true;
  },
  failure: (_s, user, target) => {
    user.visibleMessage(`<span class='warning'>${e(user.name)} accidentally mutilates ${e(target.name)}'s genitals beyond the point of recognition!</span>`, `<span class='warning'>You accidentally mutilate ${e(target.name)}'s genitals beyond the point of recognition!</span>`);
    (target as Human).gender = "plural";
    target.updateIcon();
    return true;
  },
});

// healing.dm
registerStep("/datum/surgery_step/heal", {
  preop: (s, user, target, _zone, _tool, surgery) => {
    const brute = Number(s.def.vars.brutehealing ?? 0), burn = Number(s.def.vars.burnhealing ?? 0);
    const woundtype = brute && burn ? "wounds" : brute ? "bruises" : "burns";
    if (surgery.def.path.startsWith("/datum/surgery/healing") && !surgery.data.antispam) displayResults(user, target, `<span class='notice'>You attempt to patch some of ${e(target.name)}'s ${woundtype}.</span>`, `${e(user.name)} attempts to patch some of ${e(target.name)}'s ${woundtype}.`, `${e(user.name)} attempts to patch some of ${e(target.name)}'s ${woundtype}.`);
  },
  success: (s, user, target, _zone, _tool, surgery) => {
    displayResults(user, target, `<span class='notice'>You succeed in fixing some of ${e(target.name)}'s wounds.</span>`, `${e(user.name)} fixes some of ${e(target.name)}'s wounds.`, `${e(user.name)} fixes some of ${e(target.name)}'s wounds.`);
    healBodypart(target, Number(s.def.vars.brutehealing ?? 0), Number(s.def.vars.burnhealing ?? 0));
    if (surgery.def.path.startsWith("/datum/surgery/healing")) surgery.data.antispam = true;
    return true;
  },
  failure: (_s, user, target) => {
    user.visibleMessage(`${e(user.name)} screws up!`, "<span class='warning'>You screwed up!</span>");
    displayResults(user, target, "<span class='warning'>You screwed up!</span>", `${e(user.name)} screws up!`, `${e(user.name)} fixes some of ${e(target.name)}'s wounds.`, true);
    target.applyDamage(5, "brute", pick(["head", "chest", "l_arm", "r_arm", "l_leg", "r_leg"]));
    return false;
  },
});

// implant_removal.dm
registerStep("/datum/surgery_step/extract_implant", {
  preop: (s, user, target, zone) => {
    const I = target instanceof Human ? implantsOf(target)[0] ?? null : null;
    s.data.I = I;
    if (I) displayResults(user, target, `<span class='notice'>You begin to extract ${e(I.name)} from ${e(target.name)}'s ${zone}...</span>`, `${e(user.name)} begins to extract ${e(I.name)} from ${e(target.name)}'s ${zone}.`, `${e(user.name)} begins to extract something from ${e(target.name)}'s ${zone}.`);
    else displayResults(user, target, `<span class='notice'>You look for an implant in ${e(target.name)}'s ${zone}...</span>`, `${e(user.name)} looks for an implant in ${e(target.name)}'s ${zone}.`, `${e(user.name)} looks for something in ${e(target.name)}'s ${zone}.`);
  },
  success: (s, user, target, zone) => {
    const I = s.data.I as Implant | null;
    if (I && I.loc === target) {
      displayResults(user, target, `<span class='notice'>You successfully remove ${e(I.name)} from ${e(target.name)}'s ${zone}.</span>`, `${e(user.name)} successfully removes ${e(I.name)} from ${e(target.name)}'s ${zone}!`, `${e(user.name)} successfully removes something from ${e(target.name)}'s ${zone}!`);
      I.removed(target as Human);
      const isCase = (c: unknown): c is Item & { implantInside(): Implant | null } => c instanceof Item && c.isType("/obj/item/implantcase");
      let box = user.held.find(isCase) ?? null;
      if (!box) box = (target.getTurf()?.contents.find(isCase) as (Item & { implantInside(): Implant | null }) | undefined) ?? null;
      if (box && !box.implantInside()) {
        I.forceMove(box);
        box.updateIcon();
        displayResults(user, target, `<span class='notice'>You place ${e(I.name)} into ${e(box.name)}.</span>`, `${e(user.name)} places ${e(I.name)} into ${e(box.name)}!`, `${e(user.name)} places it into ${e(box.name)}!`);
      } else I.qdel();
    } else user.toChat(`<span class='warning'>You can't find anything in ${e(target.name)}'s ${zone}!</span>`);
    return true;
  },
});

// limb_augmentation.dm
registerStep("/datum/surgery_step/replace", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to sever the muscles on ${e(target.name)}'s ${zoneOf(user.zoneSelected)}...</span>`, `${e(user.name)} begins to sever the muscles on ${e(target.name)}'s ${zoneOf(user.zoneSelected)}.`, `${e(user.name)} begins an incision on ${e(target.name)}'s ${zoneOf(user.zoneSelected)}.`),
});
/** organ_storage: a cyborg's bag holding the part */
const unbag = (tool: Item | null): Item | null => (tool?.isType("/obj/item/organ_storage") ? ((tool.contents[0] as Item | undefined) ?? null) : tool);
registerStep("/datum/surgery_step/replace_limb", {
  preop: (s, user, target, zone, tool, surgery) => {
    const aug = unbag(tool);
    if (!(aug instanceof Bodypart) || !aug.robotic) {
      user.toChat("<span class='warning'>That's not an augment, silly!</span>");
      return -1;
    }
    if (aug.limb !== zone && !(zone === "chest" && aug.isType("/obj/item/bodypart/chest"))) {
      user.toChat(`<span class='warning'>${e(aug.name)} isn't the right type for ${zoneOf(zone)}.</span>`);
      return -1;
    }
    s.data.L = surgery.operatedBodypart;
    if (s.data.L) displayResults(user, target, `<span class='notice'>You begin to augment ${e(target.name)}'s ${zoneOf(user.zoneSelected)}...</span>`, `${e(user.name)} begins to augment ${e(target.name)}'s ${zoneOf(user.zoneSelected)} with ${e(aug.name)}.`, `${e(user.name)} begins to augment ${e(target.name)}'s ${zoneOf(user.zoneSelected)}.`);
    else user.visibleMessage(`${e(user.name)} looks for ${e(target.name)}'s ${zoneOf(user.zoneSelected)}.`, `<span class='notice'>You look for ${e(target.name)}'s ${zoneOf(user.zoneSelected)}...</span>`);
  },
  success: (s, user, target, zone, tool) => {
    if (s.data.L && target instanceof Human) {
      const part = unbag(tool);
      if (tool?.isType("/obj/item/organ_storage")) resetOrganStorage(tool);
      if (part instanceof Bodypart) {
        user.unequip(part, true);
        replaceLimb(target, part, zone);
      }
      displayResults(user, target, `<span class='notice'>You successfully augment ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} successfully augments ${e(target.name)}'s ${zoneOf(zone)} with ${e(part?.name ?? "")}!`, `${e(user.name)} successfully augments ${e(target.name)}'s ${zoneOf(zone)}!`);
      log(LogCategory.Attack, `${user.ckey}/${user.name} augmented ${target.ckey ?? "npc"}/${target.realName} by giving them a new ${zoneOf(zone)}`);
    } else user.toChat(`<span class='warning'>${e(target.name)} has no organic ${zoneOf(zone)} there!</span>`);
    return true;
  },
});
/** bodypart/replace_limb(special): the old one comes off, the augment goes on */
function replaceLimb(h: Human, part: Bodypart, zone: string) {
  const z = checkZone(zone);
  if (z === "chest" || z === "head") {
    // The core parts swap in place, organs and all
    const old = world.spawn<Bodypart>(`/obj/item/bodypart/${z}`, h.getTurf());
    old.name = `${h.realName}'s ${zoneOf(z)}`;
    old.ownerName = h.realName;
    h.roboticLimbs.add(z);
    if (part.augIcon) h.augIcons.set(z, part.augIcon);
    part.qdel();
    h.updateIcon();
    return;
  }
  if (!h.missingLimbs.has(z)) {
    h.missingLimbs.add(z);
    const old = world.spawn<Bodypart>(`/obj/item/bodypart/${z}${h.roboticLimbs.has(z) ? "/robot" : ""}`, h.getTurf());
    old.name = `${h.realName}'s ${zoneOf(z)}`;
    old.ownerName = h.realName;
    h.roboticLimbs.delete(z);
  }
  attachLimb(h, part, null);
}
function resetOrganStorage(bag: Item) {
  const v = resolvedVars(bag.type);
  bag.iconState = String(v.iconState ?? "evidenceobj");
  bag.desc = String(v.desc ?? "");
  bag.updateIcon();
}

// lipoplasty.dm
registerStep("/datum/surgery_step/cut_fat", {
  preop: (_s, user, target, zone, tool) => {
    user.visibleMessage(`${e(user.name)} begins to cut away ${e(target.name)}'s excess fat.`, `<span class='notice'>You begin to cut away ${e(target.name)}'s excess fat...</span>`);
    displayResults(user, target, `<span class='notice'>You begin to cut away ${e(target.name)}'s excess fat...</span>`, `${e(user.name)} begins to cut away ${e(target.name)}'s excess fat.`, `${e(user.name)} begins to cut ${e(target.name)}'s ${zone} with ${e(tool?.name ?? "")}.`);
  },
  success: (_s, user, target, zone) => {
    displayResults(user, target, `<span class='notice'>You cut ${e(target.name)}'s excess fat loose.</span>`, `${e(user.name)} cuts ${e(target.name)}'s excess fat loose!`, `${e(user.name)} finishes the cut on ${e(target.name)}'s ${zone}.`);
    return true;
  },
});
registerStep("/datum/surgery_step/remove_fat", {
  preop: (_s, user, target, zone) => displayResults(user, target, `<span class='notice'>You begin to extract ${e(target.name)}'s loose fat...</span>`, `${e(user.name)} begins to extract ${e(target.name)}'s loose fat!`, `${e(user.name)} begins to extract something from ${e(target.name)}'s ${zone}.`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You extract ${e(target.name)}'s fat.</span>`, `${e(user.name)} extracts ${e(target.name)}'s fat!`, `${e(user.name)} extracts ${e(target.name)}'s fat!`);
    if (!(target instanceof Human)) return true;
    target.overeatduration = 0;
    let removed = target.nutrition;
    target.nutrition = NUTRITION_LEVEL_WELL_FED;
    removed -= 450;
    const meatType = (target.species as { meat?: string }).meat ?? "/obj/item/reagent_containers/food/snacks/meat/slab/human";
    const meat = world.spawn<Item & { subjectname?: string; subjectjob?: string; reagents?: { add(p: string, n: number): void } }>(typeExists(meatType) ? meatType : "/obj/item/reagent_containers/food/snacks/meat/slab/human", target.loc);
    meat.name = "fatty meat";
    meat.desc = "Extremely fatty tissue taken from a patient.";
    meat.subjectname = target.realName;
    meat.subjectjob = target.job ?? undefined;
    meat.reagents?.add("/datum/reagent/consumable/nutriment", removed / 15);
    return true;
  },
});
const NUTRITION_LEVEL_WELL_FED = 450;

// lobectomy.dm
registerStep("/datum/surgery_step/lobectomy", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to make an incision in ${e(target.name)}'s lungs...</span>`, `${e(user.name)} begins to make an incision in ${e(target.name)}.`, `${e(user.name)} begins to make an incision in ${e(target.name)}.`),
  success: (_s, user, target) => {
    if (target instanceof Human) {
      const lungs = getOrgan(target, "lungs");
      if (lungs) lungs.operated = true;
      setOrganLoss(target, "lungs", 60);
      displayResults(user, target, `<span class='notice'>You successfully excise ${e(target.name)}'s most damaged lobe.</span>`, `Successfully removes a piece of ${e(target.name)}'s lungs.`, "");
    }
    return true;
  },
  failure: (_s, user, target) => {
    if (target instanceof Human) {
      displayResults(user, target, `<span class='warning'>You screw up, failing to excise ${e(target.name)}'s damaged lobe!</span>`, `<span class='warning'>${e(user.name)} screws up!</span>`, `<span class='warning'>${e(user.name)} screws up!</span>`);
      target.losebreath += 4;
      adjustOrganLoss(target, "lungs", 10);
    }
    return false;
  },
});

// organ_manipulation.dm
/** getorganszone(): the organs in a zone (eyes and mouth are precise zones of their own) */
function organsInZone(t: Living, zone: string): Organ[] {
  return organs(t as Human).filter((o) => o.zone === zone);
}
const EXTRACT_TOOLS = ["/obj/item/hemostat", "crowbar"];
registerStep("/datum/surgery_step/manipulate_organs", {
  preop: async (s, user, target, zone, tool) => {
    s.data.I = null;
    let t = tool;
    if (t?.isType("/obj/item/organ_storage")) {
      const inside = t.contents[0];
      if (!inside) {
        user.toChat(`<span class='warning'>There is nothing inside ${e(t.name)}!</span>`);
        return -1;
      }
      if (!(inside instanceof Organ)) {
        user.toChat(`<span class='warning'>You cannot put ${e(inside.name)} into ${e(target.name)}'s ${zoneOf(zone)}!</span>`);
        return -1;
      }
      t = inside;
    }
    if (t instanceof Organ) {
      s.data.current = "insert";
      s.data.I = t;
      if (zone !== t.zone || getOrgan(target as Human, t.slot)) {
        user.toChat(`<span class='warning'>There is no room for ${e(t.name)} in ${e(target.name)}'s ${zoneOf(zone)}!</span>`);
        return -1;
      }
      displayResults(user, target, `<span class='notice'>You begin to insert ${e(t.name)} into ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to insert ${e(t.name)} into ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to insert something into ${e(target.name)}'s ${zoneOf(zone)}.`);
    } else if (s.implementType && EXTRACT_TOOLS.includes(s.implementType)) {
      s.data.current = "extract";
      const list = organsInZone(target, zone);
      if (!list.length) {
        user.toChat(`<span class='warning'>There are no removable organs in ${e(target.name)}'s ${zoneOf(zone)}!</span>`);
        return -1;
      }
      for (const o of list) (o as Organ & { onFind?(u: Mob): void }).onFind?.(user);
      const names = list.map((o) => o.name);
      const picked = await choose(user, "Remove which organ?", names);
      const I = picked ? list[names.indexOf(picked)] : null;
      if (!I || !user.adjacent(target) || user.getActiveHeld() !== tool) return -1;
      s.data.I = I;
      displayResults(user, target, `<span class='notice'>You begin to extract ${e(I.name)} from ${e(target.name)}'s ${zoneOf(zone)}...</span>`, `${e(user.name)} begins to extract ${e(I.name)} from ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to extract something from ${e(target.name)}'s ${zoneOf(zone)}.`);
    } else if (t?.isType("/obj/item/reagent_containers/food/snacks/organ")) {
      user.toChat(`<span class='warning'>${e(t.name)} was bitten by someone! It's too damaged to use!</span>`);
      return -1;
    }
  },
  success: (s, user, target, zone, tool) => {
    const I = s.data.I as Organ | null;
    if (s.data.current === "insert" && I) {
      if (tool?.isType("/obj/item/organ_storage")) resetOrganStorage(tool);
      user.unequip(I, true);
      insertOrgan(target as Human, I, user);
      displayResults(user, target, `<span class='notice'>You insert ${e(I.name)} into ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} inserts ${e(I.name)} into ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} inserts something into ${e(target.name)}'s ${zoneOf(zone)}!`);
    } else if (s.data.current === "extract") {
      if (I && I.loc === target) {
        displayResults(user, target, `<span class='notice'>You successfully extract ${e(I.name)} from ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} successfully extracts ${e(I.name)} from ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} successfully extracts something from ${e(target.name)}'s ${zoneOf(zone)}!`);
        log(LogCategory.Attack, `${user.ckey}/${user.name} surgically removed ${I.name} from ${target.ckey ?? "npc"}/${target.name} INTENT: ${String(user.intent).toUpperCase()}`);
        removeOrgan(target as Human, I, user);
        I.forceMove(target.getTurf());
      } else displayResults(user, target, `<span class='warning'>You can't extract anything from ${e(target.name)}'s ${zoneOf(zone)}!</span>`, `${e(user.name)} can't seem to extract anything from ${e(target.name)}'s ${zoneOf(zone)}!`, `${e(user.name)} can't seem to extract anything from ${e(target.name)}'s ${zoneOf(zone)}!`);
    }
    return false;
  },
});

// plastic_surgery.dm
registerStep("/datum/surgery_step/reshape_face", {
  preop: (_s, user, target) => {
    user.visibleMessage(`${e(user.name)} begins to alter ${e(target.name)}'s appearance.`, `<span class='notice'>You begin to alter ${e(target.name)}'s appearance...</span>`);
    displayResults(user, target, `<span class='notice'>You begin to alter ${e(target.name)}'s appearance...</span>`, `${e(user.name)} begins to alter ${e(target.name)}'s appearance.`, `${e(user.name)} begins to make an incision in ${e(target.name)}'s face.`);
  },
  success: async (_s, user, target) => {
    if (target.hasTrait(Trait.Disfigured)) {
      target.traits.delete(Trait.Disfigured);
      displayResults(user, target, `<span class='notice'>You successfully restore ${e(target.name)}'s appearance.</span>`, `${e(user.name)} successfully restores ${e(target.name)}'s appearance!`, `${e(user.name)} finishes the operation on ${e(target.name)}'s face.`);
    } else if (target instanceof Human) {
      const rand_name = () => target.species.randomName?.(target.gender) ?? randomHumanName(target.gender);
      const names: string[] = [];
      if (!isAbductor(user)) for (let i = 0; i < 10; i++) names.push(rand_name());
      else {
        for (let i = 0; i < 9; i++) names.push(`Subject ${target.gender === "male" ? "i" : "o"}-${pick(["a", "b", "c", "d", "e"])}-${rand(10000, 99999)}`);
        names.push(rand_name());
      }
      const chosen = await choose(user, "Choose a new name to assign.", names);
      if (!chosen) return false;
      const oldname = target.realName;
      target.realName = chosen;
      target.updateName();
      displayResults(user, target, `<span class='notice'>You alter ${e(oldname)}'s appearance completely, ${they(target)} is now ${e(chosen)}.</span>`, `${e(user.name)} alters ${e(oldname)}'s appearance completely, ${they(target)} is now ${e(chosen)}!`, `${e(user.name)} finishes the operation on ${e(target.name)}'s face.`);
    }
    return true;
  },
  failure: (_s, user, target) => {
    displayResults(user, target, `<span class='warning'>You screw up, leaving ${e(target.name)}'s appearance disfigured!</span>`, `${e(user.name)} screws up, disfiguring ${e(target.name)}'s appearance!`, `${e(user.name)} finishes the operation on ${e(target.name)}'s face.`);
    target.traits.add(Trait.Disfigured);
    return false;
  },
});
let randomHumanName: (g: string) => string = (g) => g;
void import("../mobs/human").then((m) => (randomHumanName = m.randomName));

// prosthetic_replacement.dm
registerStep("/datum/surgery_step/add_prosthetic", {
  preop: (s, user, target, zone, tool) => {
    let t = tool;
    if (t?.isType("/obj/item/organ_storage")) {
      const inside = t.contents[0] as Item | undefined;
      if (!inside) {
        user.toChat(`<span class='warning'>There is nothing inside ${e(t.name)}!</span>`);
        return -1;
      }
      if (!(inside instanceof Bodypart)) {
        user.toChat(`<span class='warning'>${e(inside.name)} cannot be attached!</span>`);
        return -1;
      }
      t = inside;
    }
    s.data.rejection = 0;
    if (t instanceof Bodypart) {
      const monkeyPart = t.isType("/obj/item/bodypart") && t.type.includes("/monkey");
      if (target.isType("/mob/living/carbon/monkey") && (t.robotic || !monkeyPart)) {
        user.toChat(`<span class='warning'>${e(t.name)} doesn't match the patient's morphology.</span>`);
        return -1;
      }
      if (!t.robotic) {
        s.data.rejection = 10;
        if (target instanceof Human) {
          if (monkeyPart || t.type.includes("/alien")) {
            user.toChat(`<span class='warning'>${e(t.name)} doesn't match the patient's morphology.</span>`);
            return -1;
          }
          const partSpecies = (t as Bodypart & { speciesId?: string }).speciesId ?? "human";
          if (target.speciesId !== partSpecies) s.data.rejection = 30;
        }
      }
      if (t.limb === zone) displayResults(user, target, `<span class='notice'>You begin to replace ${e(target.name)}'s ${zoneOf(zone)} with ${e(t.name)}...</span>`, `${e(user.name)} begins to replace ${e(target.name)}'s ${zoneOf(zone)} with ${e(t.name)}.`, `${e(user.name)} begins to replace ${e(target.name)}'s ${zoneOf(zone)}.`);
      else {
        user.toChat(`<span class='warning'>${e(t.name)} isn't the right type for ${zoneOf(zone)}.</span>`);
        return -1;
      }
    } else if (zone === "l_arm" || zone === "r_arm") displayResults(user, target, `<span class='notice'>You begin to attach ${e(tool?.name ?? "")} onto ${e(target.name)}...</span>`, `${e(user.name)} begins to attach ${e(tool?.name ?? "")} onto ${e(target.name)}'s ${zoneOf(zone)}.`, `${e(user.name)} begins to attach something onto ${e(target.name)}'s ${zoneOf(zone)}.`);
    else {
      user.toChat(`<span class='warning'>${e(tool?.name ?? "")} must be installed onto an arm.</span>`);
      return -1;
    }
  },
  success: (s, user, target, zone, tool) => {
    if (!(target instanceof Human) || !tool) return false;
    let t: Item = tool;
    if (tool.isType("/obj/item/organ_storage")) {
      resetOrganStorage(tool);
      t = (tool.contents[0] as Item | undefined) ?? tool;
    }
    if (t instanceof Bodypart) {
      user.unequip(t, true);
      attachLimb(target, t, null);
      if (s.data.rejection) target.adjustToxLoss(Number(s.data.rejection));
      displayResults(user, target, `<span class='notice'>You succeed in replacing ${e(target.name)}'s ${zoneOf(zone)}.</span>`, `${e(user.name)} successfully replaces ${e(target.name)}'s ${zoneOf(zone)} with ${e(t.name)}!`, `${e(user.name)} successfully replaces ${e(target.name)}'s ${zoneOf(zone)}!`);
      return true;
    }
    // A chainsaw or synthetic arm blade becomes the arm: a pseudopart holding it
    target.missingLimbs.delete(zone);
    let set = pseudoLimbs.get(target);
    if (!set) pseudoLimbs.set(target, (set = new Set()));
    set.add(zone);
    target.updateIcon();
    user.visibleMessage(`${e(user.name)} finishes attaching ${e(t.name)}!`, `<span class='notice'>You attach ${e(t.name)}.</span>`);
    displayResults(user, target, `<span class='notice'>You attach ${e(t.name)}.</span>`, `${e(user.name)} finishes attaching ${e(t.name)}!`, `${e(user.name)} finishes the attachment procedure!`);
    const chainsaw = t.isType("/obj/item/twohanded/required/chainsaw");
    const blade = t.isType("/obj/item/melee/synthetic_arm_blade");
    user.unequip(t, true);
    t.qdel();
    const hand = zone === "r_arm" ? 1 : 0;
    if (chainsaw) target.putInHand(world.spawn<Item>("/obj/item/mounted_chainsaw", target), hand);
    else if (blade) target.putInHand(world.spawn<Item>("/obj/item/melee/arm_blade", target), hand);
    return true;
  },
});

// remove_embedded_object.dm
registerStep("/datum/surgery_step/remove_object", {
  preop: (s, user, target, _zone, _tool, surgery) => {
    s.data.L = surgery.operatedBodypart;
    const where = zoneOf(user.zoneSelected);
    if (s.data.L) {
      user.visibleMessage(`${e(user.name)} looks for objects embedded in ${e(target.name)}'s ${where}.`, `<span class='notice'>You look for objects embedded in ${e(target.name)}'s ${where}...</span>`);
      displayResults(user, target, `<span class='notice'>You look for objects embedded in ${e(target.name)}'s ${where}...</span>`, `${e(user.name)} looks for objects embedded in ${e(target.name)}'s ${where}.`, `${e(user.name)} looks for something in ${e(target.name)}'s ${where}.`);
    } else user.visibleMessage(`${e(user.name)} looks for ${e(target.name)}'s ${where}.`, `<span class='notice'>You look for ${e(target.name)}'s ${where}...</span>`);
  },
  success: (s, user, target) => {
    const L = s.data.L as PartInfo | null;
    if (L) {
      if (target instanceof Human) {
        const partName = zoneOf(L.zone);
        const objects = embeddedIn(target).filter((x) => x.limb === L.zone).length;
        removeEmbeddedFromLimb(target, L.zone);
        if (objects > 0) displayResults(user, target, `<span class='notice'>You successfully remove ${objects} objects from ${e(target.name)}'s ${partName}.</span>`, `${e(user.name)} successfully removes ${objects} objects from ${e(target.name)}'s ${partName}!`, `${e(user.name)} successfully removes ${objects} objects from ${e(target.name)}'s ${partName}!`);
        else user.toChat(`<span class='warning'>You find no objects embedded in ${e(target.name)}'s ${partName}!</span>`);
      }
    } else user.toChat(`<span class='warning'>You can't find ${e(target.name)}'s ${zoneOf(user.zoneSelected)}, let alone any objects embedded in it!</span>`);
    return true;
  },
});

// advanced/brainwashing.dm
registerStep("/datum/surgery_step/brainwash", {
  preop: async (s, user, target) => {
    const objective = (await askText(user, "Brainwashing", "Choose the objective to imprint on your victim's brain.", 1024))?.replace(/[<>]/g, "").trim();
    if (!objective) return -1;
    s.data.objective = objective;
    displayResults(user, target, `<span class='notice'>You begin to brainwash ${e(target.name)}...</span>`, `${e(user.name)} begins to fix ${e(target.name)}'s brain.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s brain.`);
  },
  success: (s, user, target) => {
    if (!target.ckey && !(target as Living & { mindKey?: string }).mindKey) {
      user.toChat(`<span class='warning'>${e(target.name)} doesn't respond to the brainwashing, as if ${they(target)} lacked a mind...</span>`);
      return false;
    }
    if (target.hasTrait(Trait.Mindshield)) {
      user.toChat(`<span class='warning'>You hear a faint buzzing from a device inside ${e(target.name)}'s brain, and the brainwashing is erased.</span>`);
      return false;
    }
    displayResults(user, target, `<span class='notice'>You succeed in brainwashing ${e(target.name)}.</span>`, `${e(user.name)} successfully fixes ${e(target.name)}'s brain!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    const objective = String(s.data.objective);
    brainwash(target, objective);
    messageAdmins(`${user.ckey} surgically brainwashed ${target.ckey} with the objective '${e(objective)}'.`);
    log(LogCategory.Game, `${user.ckey}/${user.name} surgically brainwashed ${target.ckey}/${target.name} with the objective '${objective}'.`);
    return true;
  },
  failure: (_s, user, target) => {
    if (hasBrain(target)) {
      displayResults(user, target, "<span class='warning'>You screw up, bruising the brain tissue!</span>", `<span class='warning'>${e(user.name)} screws up, causing brain damage!</span>`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
      adjustOrganLoss(target as Human, "brain", 40);
    } else user.visibleMessage(`<span class='warning'>${e(user.name)} suddenly notices that the brain ${they(user)} ${genderOf(user) === "plural" ? "were" : "was"} working on is not there anymore.`, "<span class='warning'>You suddenly notice that the brain you were working on is not there anymore.</span>");
    return false;
  },
});

// advanced/lobotomy.dm
const lobotomyTrauma = (t: Living, roll: number) => {
  if (!(t instanceof Human)) return;
  const base = ["/datum/brain_trauma/mild", "/datum/brain_trauma/severe", "/datum/brain_trauma/special"][roll - 1];
  if (base) gainTraumaType(t, base, TRAUMA_RESILIENCE_MAGIC);
};
registerStep("/datum/surgery_step/lobotomize", {
  toolCheck: (s, _user, tool) => !(s.implementType === "/obj/item" && !isSharp(tool)),
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to perform a lobotomy on ${e(target.name)}'s brain...</span>`, `${e(user.name)} begins to perform a lobotomy on ${e(target.name)}'s brain.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s brain.`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You succeed in lobotomizing ${e(target.name)}.</span>`, `${e(user.name)} successfully lobotomizes ${e(target.name)}!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    if (target instanceof Human) cureAllTraumas(target, TRAUMA_RESILIENCE_LOBOTOMY);
    removeBrainwashing(target);
    lobotomyTrauma(target, rand(1, 4));
    return true;
  },
  failure: (_s, user, target) => {
    const B = getOrgan(target as Human, "brain");
    if (B) {
      displayResults(user, target, "<span class='warning'>You remove the wrong part, causing more damage!</span>", `${e(user.name)} successfully lobotomizes ${e(target.name)}!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
      adjustOrganLoss(target as Human, "brain", 80);
      lobotomyTrauma(target, rand(1, 3));
    } else user.visibleMessage(`<span class='warning'>${e(user.name)} suddenly notices that the brain ${they(user)} ${genderOf(user) === "plural" ? "were" : "was"} working on is not there anymore.`, "<span class='warning'>You suddenly notice that the brain you were working on is not there anymore.</span>");
    return false;
  },
});

// advanced/necrotic_revival.dm
registerStep("/datum/surgery_step/bionecrosis", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to grow a romerol tumor on ${e(target.name)}'s brain...</span>`, `${e(user.name)} begins to tinker with ${e(target.name)}'s brain...`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s brain.`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You succeed in growing a romerol tumor on ${e(target.name)}'s brain.</span>`, `${e(user.name)} successfully grows a romerol tumor on ${e(target.name)}'s brain!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    if (target instanceof Human && !getOrgan(target, "zombie_infection")) zombieInfect(target);
    return true;
  },
});

// advanced/pacification.dm
registerStep("/datum/surgery_step/pacify", {
  preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>You begin to pacify ${e(target.name)}...</span>`, `${e(user.name)} begins to fix ${e(target.name)}'s brain.`, `${e(user.name)} begins to perform surgery on ${e(target.name)}'s brain.`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You succeed in neurologically pacifying ${e(target.name)}.</span>`, `${e(user.name)} successfully fixes ${e(target.name)}'s brain!`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    if (target instanceof Human) gainTrauma(target, "/datum/brain_trauma/severe/pacifism", TRAUMA_RESILIENCE_LOBOTOMY);
    return true;
  },
  failure: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>You screw up, rewiring ${e(target.name)}'s brain the wrong way around...</span>`, `<span class='warning'>${e(user.name)} screws up, causing brain damage!</span>`, `${e(user.name)} completes the surgery on ${e(target.name)}'s brain.`);
    if (target instanceof Human) gainTraumaType(target, "/datum/brain_trauma/severe", TRAUMA_RESILIENCE_LOBOTOMY);
    return false;
  },
});

// advanced/revival.dm
registerStep("/datum/surgery_step/revive", {
  toolCheck: (_s, user, tool) => {
    if (tool instanceof Paddles) {
      const unit = tool.unit;
      const wielded = (tool as Paddles & { wielded?: boolean }).wielded ?? true;
      if (!unit?.cell || unit.cell.charge < 1000 || !wielded || Date.now() < unit.cooldown || tool.busy) {
        user.toChat(`<span class='warning'>You need to wield both paddles, and ${e(unit?.name ?? "the defibrillator")} must be powered!</span>`);
        return false;
      }
    }
    if (tool instanceof StunBaton && !tool.status) {
      user.toChat(`<span class='warning'>${e(tool.name)} needs to be active!</span>`);
      return false;
    }
    if (tool instanceof EnergyGun) {
      if ((tool.current() ?? "").startsWith("/obj/item/ammo_casing/energy/electrode")) return true;
      user.toChat("<span class='warning'>You need an electrode for this!</span>");
      return false;
    }
    return true;
  },
  preop: (_s, user, target, _zone, tool) => {
    displayResults(user, target, `<span class='notice'>You prepare to give ${e(target.name)}'s brain the spark of life with ${e(tool?.name ?? "")}.</span>`, `${e(user.name)} prepares to shock ${e(target.name)}'s brain with ${e(tool?.name ?? "")}.`, `${e(user.name)} prepares to shock ${e(target.name)}'s brain with ${e(tool?.name ?? "")}.`);
    if (target instanceof Human) {
      const ghost = findGhost(target);
      if (ghost) {
        ghost.toChat("<span class='ghostalert'>Someone is trying to zap your brain. Re-enter your corpse if you want to be revived!</span>");
        ghost.notify("Revival", "Someone is trying to zap your brain. Re-enter your corpse if you want to be revived!");
      }
    }
  },
  success: (_s, user, target, _zone, tool) => {
    displayResults(user, target, `<span class='notice'>You successfully shock ${e(target.name)}'s brain with ${e(tool?.name ?? "")}...</span>`, `${e(user.name)} send a powerful shock to ${e(target.name)}'s brain with ${e(tool?.name ?? "")}...`, `${e(user.name)} send a powerful shock to ${e(target.name)}'s brain with ${e(tool?.name ?? "")}...`);
    target.getTurf()?.playSound("sound/magic/lightningbolt.ogg", 50, true);
    target.adjustOxyLoss(-50);
    target.updateHealth();
    if (target.revive()) {
      target.visibleMessage(`...${e(target.name)} wakes up, alive and aware!`);
      target.emote("gasp");
      adjustOrganLoss(target as Human, "brain", 50, 199);
      return true;
    }
    target.visibleMessage(`...${they(target)} convulses, then lies still.`);
    return false;
  },
  failure: (_s, user, target, _zone, tool) => {
    displayResults(user, target, `<span class='notice'>You shock ${e(target.name)}'s brain with ${e(tool?.name ?? "")}, but ${they(target)} doesn't react.</span>`, `${e(user.name)} send a powerful shock to ${e(target.name)}'s brain with ${e(tool?.name ?? "")}, but ${they(target)} doesn't react.`, `${e(user.name)} send a powerful shock to ${e(target.name)}'s brain with ${e(tool?.name ?? "")}, but ${they(target)} doesn't react.`);
    target.getTurf()?.playSound("sound/magic/lightningbolt.ogg", 50, true);
    adjustOrganLoss(target as Human, "brain", 15, 180);
    return false;
  },
});

// advanced/viral_bonding.dm
registerStep("/datum/surgery_step/viral_bond", {
  toolCheck: (s, _user, tool) => (s.implementType === "welder" || s.implementType === "/obj/item" ? isHot(tool) : true),
  preop: (_s, user, target, _zone, tool) => displayResults(user, target, `<span class='notice'>You start heating ${e(target.name)}'s bone marrow with ${e(tool?.name ?? "")}...</span>`, `${e(user.name)} starts heating ${e(target.name)}'s bone marrow with ${e(tool?.name ?? "")}...`, `${e(user.name)} starts heating something in ${e(target.name)}'s chest with ${e(tool?.name ?? "")}...`),
  success: (_s, user, target) => {
    displayResults(user, target, `<span class='notice'>${e(target.name)}'s bone marrow begins pulsing slowly. The viral bonding is complete.</span>`, `${e(target.name)}'s bone marrow begins pulsing slowly.`, `${e(user.name)} finishes the operation.`);
    for (const inf of diseasesOf(target)) inf.carrier = true;
    return true;
  },
});

// advanced/bioware/*: body modifications. One of each kind (mod_type) at a time
interface BiowareDef { name: string; desc: string; modType: string; onGain(h: Human): void; onLose(h: Human): void }
const BIOWARE: Record<string, BiowareDef> = {
  "/datum/bioware/hooked_ligaments": { name: "Hooked Ligaments", desc: "The ligaments and nerve endings that connect the torso to the limbs are formed into a hook-like shape, so limbs can be attached without requiring surgery, but are easier to sever.", modType: "ligaments",
    onGain: (h) => { h.traits.add(Trait.LimbAttachment); h.traits.add(Trait.EasyDismember); }, onLose: (h) => { h.traits.delete(Trait.LimbAttachment); h.traits.delete(Trait.EasyDismember); } },
  "/datum/bioware/reinforced_ligaments": { name: "Reinforced Ligaments", desc: "The ligaments and nerve endings that connect the torso to the limbs are protected by a mix of bone and tissues, and are much harder to separate from the body, but are also easier to disable.", modType: "ligaments",
    onGain: (h) => { h.traits.add(Trait.NoDismember); h.traits.add(Trait.EasyLimbDisable); }, onLose: (h) => { h.traits.delete(Trait.NoDismember); h.traits.delete(Trait.EasyLimbDisable); } },
  "/datum/bioware/muscled_veins": { name: "Threaded Veins", desc: "The circulatory system is woven into a mesh, severely reducing the amount of blood lost from wounds.", modType: "circulation",
    onGain: (h) => void h.traits.add(Trait.StableHeart), onLose: (h) => void h.traits.delete(Trait.StableHeart) },
  "/datum/bioware/threaded_veins": { name: "Threaded Veins", desc: "The circulatory system is woven into a mesh, severely reducing the amount of blood lost from wounds.", modType: "circulation",
    onGain: (h) => void (h.bleedMod *= 0.25), onLose: (h) => void (h.bleedMod *= 4) },
  "/datum/bioware/grounded_nerves": { name: "Grounded Nerves", desc: "Nerves form a safe path for electricity to traverse, protecting the body from electric shocks.", modType: "nerves",
    onGain: (h) => void h.traits.add(Trait.ShockImmune), onLose: (h) => void h.traits.delete(Trait.ShockImmune) },
  "/datum/bioware/spliced_nerves": { name: "Spliced Nerves", desc: "Nerves are connected to each other multiple times, greatly reducing the impact of stunning effects.", modType: "nerves",
    onGain: (h) => void (h.stunMod *= 0.5), onLose: (h) => void (h.stunMod *= 2) },
};
const biowareMap = new WeakMap<Human, string[]>();
/** human/bioware */
export function biowareOf(h: Human): BiowareDef[] {
  return (biowareMap.get(h) ?? []).map((p) => BIOWARE[p]);
}
/** new /datum/bioware(owner): refused if the body already has that kind */
export function addBioware(h: Human, path: string) {
  const b = BIOWARE[path];
  if (!b || biowareOf(h).some((x) => x.modType === b.modType)) return false;
  biowareMap.set(h, [...(biowareMap.get(h) ?? []), path]);
  b.onGain(h);
  return true;
}
const biowareStep = (path: string, start: string, startDetail: string, startVague: string, done: string, doneDetail: string, doneVague: string, bioware: string) =>
  registerStep(path, {
    preop: (_s, user, target) => displayResults(user, target, `<span class='notice'>${start.replace("%T", e(target.name))}</span>`, `${e(user.name)} ${startDetail.replace("%T", e(target.name))}`, `${e(user.name)} ${startVague.replace("%T", e(target.name))}`),
    success: (_s, user, target) => {
      displayResults(user, target, `<span class='notice'>${done.replace("%T", e(target.name))}</span>`, `${e(user.name)} ${doneDetail.replace("%T", e(target.name))}`, `${e(user.name)} ${doneVague.replace("%T", e(target.name))}`);
      if (target instanceof Human) addBioware(target, bioware);
      return true;
    },
  });
biowareStep("/datum/surgery_step/reshape_ligaments", "You start reshaping %T's ligaments into a hook-like shape.", "starts reshaping %T's ligaments into a hook-like shape.", "starts manipulating %T's ligaments.", "You reshape %T's ligaments into a connective hook!", "reshapes %T's ligaments into a connective hook!", "finishes manipulating %T's ligaments.", "/datum/bioware/hooked_ligaments");
biowareStep("/datum/surgery_step/reinforce_ligaments", "You start reinforcing %T's ligaments.", "starts reinforce %T's ligaments.", "starts manipulating %T's ligaments.", "You reinforce %T's ligaments!", "reinforces %T's ligaments!", "finishes manipulating %T's ligaments.", "/datum/bioware/reinforced_ligaments");
biowareStep("/datum/surgery_step/muscled_veins", "You start wrapping muscles around %T's circulatory system.", "starts wrapping muscles around %T's circulatory system.", "starts manipulating %T's circulatory system.", "You reshape %T's circulatory system, adding a muscled membrane!", "reshapes %T's circulatory system, adding a muscled membrane!", "finishes manipulating %T's circulatory system.", "/datum/bioware/muscled_veins");
biowareStep("/datum/surgery_step/thread_veins", "You start weaving %T's circulatory system.", "starts weaving %T's circulatory system.", "starts manipulating %T's circulatory system.", "You weave %T's circulatory system into a resistant mesh!", "weaves %T's circulatory system into a resistant mesh!", "finishes manipulating %T's circulatory system.", "/datum/bioware/threaded_veins");
biowareStep("/datum/surgery_step/ground_nerves", "You start rerouting %T's nerves.", "starts rerouting %T's nerves.", "starts manipulating %T's nervous system.", "You successfully reroute %T's nervous system!", "successfully reroutes %T's nervous system!", "finishes manipulating %T's nervous system.", "/datum/bioware/grounded_nerves");
biowareStep("/datum/surgery_step/splice_nerves", "You start splicing together %T's nerves.", "starts splicing together %T's nerves.", "starts manipulating %T's nervous system.", "You successfully splice %T's nervous system!", "successfully splices %T's nervous system!", "finishes manipulating %T's nervous system.", "/datum/bioware/spliced_nerves");

// ---- can_start: the procedure's own checks, after the shared ones ----
type CanStart = (user: Mob, target: Living, base: () => boolean) => boolean;
const CAN_START = new Map<string, CanStart>();
/** Other modules (abductors) add their procedures' checks */
export function registerCanStart(path: string, fn: CanStart) {
  CAN_START.set(path, fn);
}
const brainCheck: CanStart = (_u, t, base) => base() && hasBrain(t);
CAN_START.set("/datum/surgery/brain_surgery", (_u, t) => hasBrain(t));
CAN_START.set("/datum/surgery/core_removal", (_u, t) => t.stat === Stat.Dead);
CAN_START.set("/datum/surgery/coronary_bypass", (_u, t) => {
  const heart = getOrgan(t as Human, "heart");
  return !!heart && heart.damage > 60 && !heart.operated;
});
CAN_START.set("/datum/surgery/lobectomy", (_u, t) => {
  const lungs = getOrgan(t as Human, "lungs");
  return !!lungs && lungs.damage > 60 && !lungs.operated;
});
CAN_START.set("/datum/surgery/eye_surgery", (u, t) => {
  if (getOrgan(t as Human, "eye_sight")) return true;
  u.toChat(`It's hard to do surgery on someone's eyes when ${they(t)} ${genderOf(t) === "plural" ? "don't" : "doesn't"} have any.`);
  return false;
});
CAN_START.set("/datum/surgery/lipoplasty", (_u, t) => t.hasTrait(Trait.Fat));
CAN_START.set("/datum/surgery/prosthetic_replacement", (u, t) => t instanceof Carbon && !getBodypart(t, u.zoneSelected));
CAN_START.set("/datum/surgery/advanced/experimental_dissection", (_u, t, base) => {
  const ok = base();
  if (dissected.get(t)?.has(surgeryDefFor(t)?.name ?? "")) return false;
  return ok && t.stat === Stat.Dead;
});
CAN_START.set("/datum/surgery/advanced/brainwashing", brainCheck);
CAN_START.set("/datum/surgery/advanced/lobotomy", brainCheck);
// pacification's can_start returns the shared result unless there's no brain
CAN_START.set("/datum/surgery/advanced/pacify", (_u, t, base) => (hasBrain(t) ? base() : false));
CAN_START.set("/datum/surgery/advanced/necrotic_revival", (_u, t, base) => (getOrgan(t as Human, "zombie_infection") ? false : base()));
CAN_START.set("/datum/surgery/advanced/revival", (_u, t, base) => base() && t.stat === Stat.Dead && !(t as Human).suiciding && !(t as Human & { hellbound?: boolean }).hellbound && !(t as Human).husked && hasBrain(t));
CAN_START.set("/datum/surgery/advanced/viral_bonding", (_u, t, base) => base() && diseasesOf(t).length > 0);
CAN_START.set("/datum/surgery/advanced/bioware", (_u, t, base) => {
  if (!base() || !(t instanceof Human)) return false;
  const want = String(surgeryDefFor(t)?.vars.biowareTarget ?? "");
  return !biowareOf(t).some((b) => b.modType === want);
});
// abductor/equipment/abduction_surgery.dm: only abductors (or someone with their recall implant) know it
CAN_START.set("/datum/surgery/organ_extraction", (u) => u instanceof Human && (u.speciesId === "abductor" || implantsOf(u).some((i) => i.isType("/obj/item/implant/abductor"))));
registerStep("/datum/surgery_step/extract_organ", {
  preop: (s, user, target) => {
    const types = ["/obj/item/organ/heart"];
    s.data.IC = organs(target as Human).find((o) => types.includes(o.type)) ?? null;
    user.visibleMessage(`${e(user.name)} starts to remove ${e(target.name)}'s organs.`, `<span class='notice'>You start to remove ${e(target.name)}'s organs...</span>`);
  },
  success: (s, user, target, zone) => {
    const IC = s.data.IC as Organ | null;
    if (IC && IC.loc === target) {
      user.visibleMessage(`${e(user.name)} pulls ${e(IC.name)} out of ${e(target.name)}'s ${zone}!`, `<span class='notice'>You pull ${e(IC.name)} out of ${e(target.name)}'s ${zone}.</span>`);
      removeOrgan(target as Human, IC, user);
      if (!user.putInHands(IC)) IC.forceMove(user.getTurf());
    } else user.toChat(`<span class='warning'>You don't find anything in ${e(target.name)}'s ${zone}!</span>`);
    return true;
  },
});

/** the procedure being checked (dissection and bioware need their own vars in the check) */
let checking: SurgeryDef | null = null;
const surgeryDefFor = (_t: Living) => checking;

/** surgery/can_start(): techweb procedures need an operating computer (or a cyborg's processor) that knows them */
function baseCanStart(def: SurgeryDef, user: Mob, patient: Living): boolean {
  let result = true;
  if (def.replacedBy === "/datum/surgery") return false;
  // True surgeons (like abductor scientists) need no instructions
  if ((user as Living).hasTrait?.(Trait.Surgeon)) return !def.replacedBy;
  if (!def.requiresTech && !def.replacedBy) return true;
  if (def.requiresTech) result = false;
  if (user.isType("/mob/living/silicon/robot")) {
    const sp = (user as Mob & { moduleItems?: Item[] }).moduleItems?.find((i) => i.isType("/obj/item/surgical_processor")) as SurgicalProcessor | undefined;
    if (!sp || (def.replacedBy && sp.advancedSurgeries.has(def.replacedBy))) return result;
    if (sp.advancedSurgeries.has(def.path)) return true;
  }
  const table = patient.getTurf()?.contents.find((c) => c.isType("/obj/structure/table/optable"));
  if (table) {
    const computer = operatingComputerFor(table);
    if (!computer) return result;
    if (computer.stat & 3 || (def.replacedBy && computer.advancedSurgeries.has(def.replacedBy))) return result;
    if (computer.advancedSurgeries.has(def.path)) return true;
  }
  return result;
}
function canStart(def: SurgeryDef, user: Mob, patient: Living): boolean {
  const base = () => baseCanStart(def, user, patient);
  // the nearest ancestor with its own can_start
  for (let p = def.path; p.startsWith("/datum/surgery/") || p === "/datum/surgery"; p = p.slice(0, p.lastIndexOf("/"))) {
    const fn = CAN_START.get(p);
    if (fn) {
      checking = def;
      try {
        return fn(user, patient, base);
      } finally {
        checking = null;
      }
    }
    if (p === "/datum/surgery") break;
  }
  return base();
}

// ---- operating computers and table links ----
export interface OperatingComputerLike extends Atom {
  stat: number;
  advancedSurgeries: Set<string>;
  table(): Atom | null;
}
let operatingComputers: () => OperatingComputerLike[] = () => [];
export function setOperatingComputerSource(fn: () => OperatingComputerLike[]) {
  operatingComputers = fn;
}
/** optable.computer: the operating computer next to the table that found it */
export function operatingComputerFor(table: Atom): OperatingComputerLike | null {
  return operatingComputers().find((c) => !c.destroyed && c.table() === table) ?? null;
}
export interface SurgicalProcessor extends Item {
  advancedSurgeries: Set<string>;
}

// ---- prompts (the original's input() calls) ----
const pendingChoices = new Map<Mob, (v: string | null) => void>();
/** input() as anything in list */
export const prompts = {
  choose: (user: Mob, title: string, options: string[]): Promise<string | null> => {
    const p = user.client;
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      pendingChoices.set(user, resolve);
      p.openWindow({ id: "picker:surgeryprompt", kind: "picker", title, width: 320, height: 300, data: { ui: "surgeryprompt", action: "pick", arg: "v", options: options.map((o) => ({ id: o, name: o })) } });
    });
  },
  text: (user: Mob, title: string, prompt: string, max: number): Promise<string | null> => {
    const p = user.client;
    if (!p) return Promise.resolve(null);
    pendingChoices.get(user)?.(null);
    return new Promise((resolve) => {
      pendingChoices.set(user, resolve);
      p.openWindow({ id: "textinput:surgeryprompt", kind: "textinput", title, width: 360, height: 200, data: { ui: "surgeryprompt", action: "text", arg: "v", prompt, maxLength: max } });
    });
  },
};
const choose = (user: Mob, title: string, options: string[]) => prompts.choose(user, title, options);
const askText = (user: Mob, title: string, prompt: string, max: number) => prompts.text(user, title, prompt, max);
registerUI("surgeryprompt", (p, _action, params) => {
  if (!p.mob) return;
  const r = pendingChoices.get(p.mob);
  pendingChoices.delete(p.mob);
  r?.(params.v === undefined || params.v === null ? null : String(params.v));
});

// ---- helpers.dm: starting and cancelling ----
/** Surgeries whose patients can be operated on: carbons, and the target types listed on the procedures */
function canHaveSurgery(m: Atom): m is Living {
  return m instanceof Living;
}
/** attempt_initiate_surgery(): drapes or a bedsheet on a body part */
export async function attemptInitiateSurgery(item: Item, m: Living, user: Mob): Promise<boolean> {
  if (!canHaveSurgery(m)) return false;
  const zone = user.zoneSelected;
  const affecting = m instanceof Carbon ? getBodypart(m, zone) : null;
  const current = surgeriesOf(m).find((s) => s.location === zone);
  if (!current) {
    const available = new Map<string, SurgeryDef>();
    const standing = !m.isLying();
    for (const s of surgeriesList()) {
      if (!s.possibleLocs.includes(zone)) continue;
      if (affecting) {
        if (!s.requiresBodypart) continue;
        if (s.requiresBodypartType && affecting.status !== s.requiresBodypartType) continue;
        if (s.requiresRealBodypart && affecting.pseudo) continue;
      } else if (m instanceof Carbon && s.requiresBodypart) continue;
      if (s.lyingRequired && standing) continue;
      if (!canStart(s, user, m)) continue;
      if (s.targetMobtypes.some((t) => m.isType(t))) available.set(s.name, s);
    }
    if (!available.size) return false;
    const picked = await choose(user, "Begin which procedure?", [...available.keys()]);
    const S = picked ? available.get(picked) : undefined;
    if (!S || !user.adjacent(m) || !user.holds(item)) return true;
    if (surgeriesOf(m).some((o) => o.location === zone)) return true;
    // still doable after the wait?
    const part = m instanceof Carbon ? getBodypart(m, zone) : null;
    if (part) {
      if (!S.requiresBodypart) return true;
      if (S.requiresBodypartType && part.status !== S.requiresBodypartType) return true;
    } else if (m instanceof Carbon && S.requiresBodypart) return true;
    if (S.lyingRequired && !m.isLying()) return true;
    if (!canStart(S, user, m)) return true;
    if (S.ignoreClothes || locationAccessible(m, zone)) {
      const procedure = new Surgery(S, m, zone, part);
      user.visibleMessage(`${e(user.name)} drapes ${e(item.name)} over ${e(m.name)}'s ${zoneOf(zone)} to prepare for surgery.`, `<span class='notice'>You drape ${e(item.name)} over ${e(m.name)}'s ${zoneOf(zone)} to prepare for ${/^[aeiou]/i.test(procedure.name) ? "an" : "a"} ${e(procedure.name)}.</span>`);
      log(LogCategory.Attack, `${user.ckey}/${user.name} operated on ${m.ckey ?? "npc"}/${m.name} (OPERATION TYPE: ${procedure.name}) (TARGET AREA: ${zone})`);
    } else user.toChat(`<span class='warning'>You need to expose ${e(m.name)}'s ${zoneOf(zone)} first!</span>`);
  } else if (!current.stepInProgress) attemptCancelSurgery(current, item, m, user);
  return true;
}
/** attempt_cancel_surgery() */
function attemptCancelSurgery(S: Surgery, item: Item, m: Living, user: Mob) {
  const zone = user.zoneSelected;
  if (S.status === 1) {
    S.remove();
    user.visibleMessage(`${e(user.name)} removes ${e(item.name)} from ${e(m.name)}'s ${zoneOf(zone)}.`, `<span class='notice'>You remove ${e(item.name)} from ${e(m.name)}'s ${zoneOf(zone)}.</span>`);
    return;
  }
  if (!S.def.canCancel) return;
  const robotic = S.def.requiresBodypartType === BODYPART_ROBOTIC;
  const closeTool = user.getInactiveHeld();
  if (closeTool?.isType(robotic ? "/obj/item/screwdriver" : "/obj/item/cautery") || user.isType("/mob/living/silicon/robot")) {
    bleedLess(m, 3);
    S.remove();
    user.visibleMessage(`${e(user.name)} closes ${e(m.name)}'s ${zoneOf(zone)} with ${e(closeTool?.name ?? "")} and removes ${e(item.name)}.`, `<span class='notice'>You close ${e(m.name)}'s ${zoneOf(zone)} with ${e(closeTool?.name ?? "")} and remove ${e(item.name)}.</span>`);
  } else user.toChat(`<span class='warning'>You need to hold a ${robotic ? "screwdriver" : "cautery"} in your inactive hand to stop ${e(m.name)}'s surgery!</span>`);
}

/** carbon/attackby and attack_hand, slime/attackby: a procedure in progress takes the hit */
async function surgeryStepClick(user: Mob, target: Living): Promise<boolean> {
  const list = surgeriesOf(target);
  if (!list.length) return false;
  if (target instanceof Slime && target.stat !== Stat.Dead) return false;
  for (const S of [...list]) {
    if (target.isLying() || !S.def.lyingRequired) {
      if ((S.def.selfOperable || user !== target) && (user.intent === Intent.Help || user.intent === Intent.Disarm)) {
        if (await S.nextStep(user, user.intent)) return true;
      }
    }
  }
  return false;
}
/** Is this click going to be a surgery step? (synchronous, so the click can be claimed before the step runs) */
function wouldStep(user: Mob, target: Living): boolean {
  const list = surgeriesOf(target);
  if (!list.length) return false;
  if (target instanceof Slime && target.stat !== Stat.Dead) return false;
  if (user.intent !== Intent.Help && user.intent !== Intent.Disarm) return false;
  const tool = user.getActiveHeld();
  for (const S of list) {
    if (!(target.isLying() || !S.def.lyingRequired) || (!S.def.selfOperable && user === target)) continue;
    if (S.stepInProgress) return true;
    if (tool && tool.itemFlags & SURGICAL_TOOL) return true;
    // walk the current step (and the next ones, through repeatable steps) for a tool that fits
    for (let i = S.status - 1; i < S.def.steps.length; i++) {
      const st = new SurgeryStep(stepDef(S.def.steps[i]));
      if (st.def.acceptHand && (!tool || user.isType("/mob/living/silicon/robot"))) return true;
      if (tool && st.def.acceptAnyItem && st.toolCheck(user, tool)) return true;
      if (tool && !st.def.acceptAnyItem) {
        for (const [k] of st.def.implements) {
          if (!(k.startsWith("/") ? tool.isType(k) : tool.toolBehaviour === k)) continue;
          st.implementType = k;
          if (st.toolCheck(user, tool)) return true;
        }
      }
      if (!st.repeatable) break;
    }
  }
  return false;
}

// Clicking a patient: steps first (attackby/attack_hand), then drapes and bedsheets start or cancel a procedure
world.events.on("preClick", (user: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(target instanceof Living) || !user.adjacent(target)) return;
  const item = user.getActiveHeld();
  const drapes = !!item && (item.isType("/obj/item/surgical_drapes") || item.isType("/obj/item/bedsheet"));
  const initiate = () => {
    if (!item || !drapes) return;
    void attemptInitiateSurgery(item, target, user).then((started) => {
      // nothing to start: the drapes (or sheet) hit them like any other item
      if (!started && !item.destroyed && user.holds(item)) item.attack(target, user);
    });
  };
  if (wouldStep(user, target)) {
    pre.handled = true;
    void surgeryStepClick(user, target).then((done) => done || initiate());
    return;
  }
  if (drapes) {
    pre.handled = true;
    initiate();
  }
});

/** What the operating computer shows for a patient's procedures */
export function activeOperations(t: Living) {
  return surgeriesOf(t).map((procedure) => {
    const step = procedure.getStep();
    let alternative: string | undefined;
    let altChems = "";
    if (step?.repeatable) {
      const next = procedure.getNextStep();
      if (next) {
        alternative = capitalize(next.name);
        altChems = next.chemList();
      } else alternative = "Finish operation";
    }
    return { name: capitalize(procedure.name), nextStep: capitalize(step?.name ?? ""), chemsNeeded: step?.chemList() ?? "", alternativeStep: alternative, altChemsNeeded: altChems };
  });
}
/** The name and description of a procedure type, for the operating computer's list */
export function surgeryInfo(path: string) {
  const d = surgeryDef(path);
  return { name: d.name, desc: d.desc };
}
/** Every /datum/surgery that needs tech (the debug surgery disk) */
export function techSurgeries(): string[] {
  return surgeriesList().filter((s) => s.requiresTech).map((s) => s.path);
}
/** The procedures researched designs unlock (operating computer sync_surgeries) */
export function researchedSurgeries(): string[] {
  const out: string[] = [];
  for (const id of researchedDesignIds()) {
    const p = designSurgery(id);
    if (p) out.push(p);
  }
  return out;
}
let designMap: Map<string, string> | null = null;
function designSurgery(id: string): string | null {
  if (!designMap) {
    designMap = new Map();
    for (const p of subtypesOf("/datum/design/surgery")) {
      const v = resolvedVars(p);
      const s = pathOf(v.surgery);
      if (v.id && s) designMap.set(String(v.id), s);
    }
  }
  return designMap.get(id) ?? null;
}

world.events.on("roundStart", () => {
  for (const r of pendingChoices.values()) r(null);
  pendingChoices.clear();
});

export type { PartInfo };

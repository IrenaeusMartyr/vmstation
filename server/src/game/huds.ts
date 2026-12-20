// Medical and security huds. Wear the glasses and you see health bars / job icons / wanted status over
// peoples heads, like the original data huds. Only the wearer gets the icons (sent per player, see Player.buildFrame)
import { world } from "../engine/world";
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Trait } from "../engine/traits";
import { game } from "./hooks";
import { Human, Carbon } from "./mobs/human";
import { Living, DEFIB_TIME_LIMIT } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { securityRecordOf } from "./datacore";
import {
  checkVirus, DISEASE_SEVERITY_POSITIVE, DISEASE_SEVERITY_NONTHREAT, DISEASE_SEVERITY_MINOR,
  DISEASE_SEVERITY_MEDIUM, DISEASE_SEVERITY_HARMFUL, DISEASE_SEVERITY_DANGEROUS, DISEASE_SEVERITY_BIOHAZARD,
} from "./disease/disease";
import { Silicon, Cyborg } from "./mobs/silicon";
import { Bot, botsList, BotMode } from "./mobs/bots/bot";
import { Mecha } from "./mecha/mecha";
import { antagHudOverlay } from "./antag/antag_hud";
import { monitored, naniteOf } from "./research/nanites";

/** The original hud_type values */
export enum HudType {
  /** Only what their ID says */
  SecurityBasic = 1,
  Security = 2,
  /** Only those whose suit sensors track them */
  MedicalBasic = 3,
  Medical = 4,
  DiagnosticBasic = 5,
  Diagnostic = 6,
}
const KNOWN_HUDS = [HudType.SecurityBasic, HudType.Security, HudType.MedicalBasic, HudType.Medical, HudType.DiagnosticBasic, HudType.Diagnostic];

const ICON = "icons/mob/hud";
const SENSOR_VITALS = 2;
const HEALTH_STEPS = [100, 93.75, 87.5, 81.25, 75, 68.75, 62.5, 56.25, 50, 43.75, 37.5, 31.25, 25, 18.75, 12.5, 6.25, 0];
const CRIMINAL: Record<string, string> = { "*Arrest*": "hudwanted", Incarcerated: "hudincarcerated", Paroled: "hudparolled", Discharged: "huddischarged" };

/** sensors_on: silicons with their sensor overlay switched on */
export const sensorsOn = new WeakSet<Mob>();
/** toggle_sensors() */
export function toggleSensors(m: Mob) {
  if (m.incapacitated()) return;
  if (sensorsOn.has(m)) {
    sensorsOn.delete(m);
    m.toChat("Sensor overlay deactivated.");
  } else {
    sensorsOn.add(m);
    m.toChat("Sensor overlay activated.");
  }
}

/** hud_to_check.hudusers[user]: does this mob see that data HUD */
export function seesHud(viewer: Mob, type: HudType): boolean {
  return hudsOf(viewer).includes(type);
}

/** Admins with the combo HUD on: the advanced security, medical and diagnostic HUDs */
const comboDataHudUsers = new WeakSet<Mob>();
/** toggle_combo_hud()'s add_hud_to() and remove_hud_from() of the three advanced data HUDs */
export function setComboDataHuds(M: Mob, on: boolean): void {
  if (on) comboDataHudUsers.add(M);
  else comboDataHudUsers.delete(M);
}

/** Viewers taken out of a data HUD by remove_hud_from() until add_hud_to() puts them back */
const removedFrom = new Map<HudType, WeakSet<Mob>>();
/** remove_hud_from() for a data HUD */
export function removeDataHudFrom(M: Mob, type: HudType): void {
  let set = removedFrom.get(type);
  if (!set) removedFrom.set(type, (set = new WeakSet()));
  set.add(M);
}
/** add_hud_to() for a data HUD */
export function addDataHudTo(M: Mob, type: HudType): void {
  removedFrom.get(type)?.delete(M);
}

function hudsOf(viewer: Mob): HudType[] {
  const own = ownHudsOf(viewer).filter((t) => !removedFrom.get(t)?.has(viewer));
  if (!comboDataHudUsers.has(viewer)) return own;
  return [...new Set([...own, HudType.Security, HudType.Medical, HudType.Diagnostic])];
}

function ownHudsOf(viewer: Mob): HudType[] {
  // Ghosts see the advanced data huds until they toggle them off (show_data_huds)
  if (viewer instanceof Observer) return viewer.dataHudsOn ? [HudType.Security, HudType.Medical, HudType.Diagnostic] : [];
  // A pAI switches its security and medical HUD packages on one at a time
  const own = (viewer as Mob & { dataHuds?(): HudType[] }).dataHuds?.();
  if (own) return own;
  // What silicons have built into their sensors, switched on with Sensor Augmentation
  if (viewer instanceof Silicon) return sensorsOn.has(viewer) ? [...viewer.sensorHuds] : [];
  // The sentient disease has the advanced medical HUD (mind_initialize's medsensor)
  if ((viewer as Mob & { diseaseHudFor?: unknown }).diseaseHudFor) return [HudType.Medical];
  // The Odysseus adds the advanced medical HUD to the human (moved_inside) or brain (mmi_moved_inside) piloting it
  const inOdysseus = viewer.loc?.isType("/obj/mecha/medical/odysseus") && (viewer.loc as Atom & { occupant?: Mob }).occupant === viewer;
  if (inOdysseus && viewer.isType("/mob/living/brain")) return [HudType.Medical];
  if (!(viewer instanceof Human)) return [];
  const out: HudType[] = [];
  if (inOdysseus) out.push(HudType.Medical);
  const g = viewer.slots.glasses;
  const t = g ? ((g as { hudType?: number | null }).hudType ?? undefined) : undefined;
  if (t !== undefined && KNOWN_HUDS.includes(t)) out.push(t);
  // HUD implants
  for (const o of viewer.contents) {
    const t2 = (o as { implantHudType?(): number }).implantHudType?.();
    if (t2 !== undefined && KNOWN_HUDS.includes(t2) && !out.includes(t2)) out.push(t2);
  }
  // Helmets with a built-in data HUD (the flight helmet) add theirs
  for (const h of (viewer.slots.head as { datahuds?: HudType[] } | null)?.datahuds ?? []) if (!out.includes(h)) out.push(h);
  return out;
}

function healthState(m: Living) {
  if (m.stat === Stat.Dead) return "hudhealth-100";
  const pct = (m.health / m.maxHealth) * 100;
  if (pct <= -50) return "hudhealth-85";
  if (pct < 0) return "hudhealth-50";
  return `hudhealth${HEALTH_STEPS.find((s) => pct >= s) ?? 0}`;
}

/** RoundDiagBar() */
export function roundDiagBar(v: number) {
  const p = v * 100;
  if (p >= 95) return "max";
  if (p >= 80) return "good";
  if (p >= 60) return "high";
  if (p >= 40) return "med";
  if (p >= 20) return "low";
  if (p >= 1) return "crit";
  return "dead";
}
const battState = (cell: { charge: number; maxcharge: number } | null | undefined) => (cell ? `hudbatt${roundDiagBar(cell.charge / Math.max(1, cell.maxcharge))}` : "hudnobatt");
/** What the bot is up to: diag_hud_set_botmode() */
function botModeState(b: Bot) {
  if (b.client) return "hudsentient";
  switch (b.mode) {
    case BotMode.Summon: case BotMode.Responding: return "hudcalled";
    case BotMode.Cleaning: case BotMode.Repairing: case BotMode.Healing: return "hudworking";
    case BotMode.Patrol: case BotMode.StartPatrol: return "hudpatrol";
    case BotMode.PrepArrest: case BotMode.Arrest: case BotMode.Hunt: return "hudalert";
    // Moving to work for most bots, delivering or going home for MULEs
    case BotMode.MoveToWork: case BotMode.Deliver: case BotMode.GoHome: case BotMode.Nav: return "hudmove";
    default: return "";
  }
}
/** The diagnostic hud: silicons, bots, mechs and electrified airlocks */
function diagOverlays(target: Atom): Overlay[] {
  const out: Overlay[] = [];
  const add = (state: string, layer: number) => state && out.push({ icon: ICON, state, layer });
  if (target instanceof Silicon) {
    add(target.stat === Stat.Dead ? "huddiagdead" : `huddiag${roundDiagBar(target.health / target.maxHealth)}`, 40);
    add(target.stat === Stat.Conscious ? "hudstat" : target.stat === Stat.Unconscious ? "hudoffline" : "huddead2", 40.1);
    if (target instanceof Cyborg) add(battState(target.cell), 40.2);
  } else if (target instanceof Living && target.isType("/mob/living/simple_animal/drone")) {
    // drone/med_hud_set_health() and med_hud_set_status()
    add(`huddiag${roundDiagBar(target.health / target.maxHealth)}`, 40);
    add(target.stat === Stat.Dead ? "huddead2" : target.incapacitated() ? "hudoffline" : "hudstat", 40.1);
  } else if (target.isType("/mob/living/simple_animal/hostile/swarmer")) {
    const swarmer = target as Living;
    add(`huddiag${roundDiagBar(swarmer.health / swarmer.maxHealth)}`, 40);
    add("hudstat", 40.1);
  } else if (target instanceof Bot) {
    add(`huddiag${roundDiagBar(target.health / target.maxHealth)}`, 40);
    add(target.on ? "hudstat" : target.stat ? "hudoffline" : "huddead2", 40.1);
    add(botModeState(target), 40.2);
  } else if (target instanceof Mecha) {
    add(`huddiag${roundDiagBar(target.objIntegrity / target.maxIntegrity)}`, 40);
    add(battState(target.cell), 40.1);
    if (target.internalDamage) add("hudwarn", 40.2);
    add(target.diagTrackHud ?? "", 40.3);
  } else if (target.isType("/obj/machinery/launchpad")) {
    const mark = (target as Atom & { diagIndicator(): Overlay | null }).diagIndicator();
    if (mark) out.push(mark);
  } else if (target.isType("/obj/machinery/door/airlock") && (target as Atom & { secondsElectrified?: number }).secondsElectrified) {
    add("electrified", 40);
  }
  return out;
}

/** Other data HUDs that belong to their own modules (DATA_HUD_ABDUCTOR's glands) */
export const extraHudOverlays: ((viewer: Mob, target: Atom) => Overlay | null)[] = [antagHudOverlay];

game.hudOverlays = (viewer: Mob, target: Atom): Overlay[] | null => {
  const extra = extraHudOverlays.map((f) => f(viewer, target)).filter((o): o is Overlay => !!o);
  const result = hudOverlaysFor(viewer, target);
  if (!extra.length) return result;
  return [...(result ?? []), ...extra];
};
/** The route a bot is following, on the advanced diagnostic HUD and to the bot itself */
game.hudImages = (viewer: Mob): Map<Atom, Overlay[]> | null => {
  const all = hudsOf(viewer).includes(HudType.Diagnostic);
  if (!all && !(viewer instanceof Bot)) return null;
  const out = new Map<Atom, Overlay[]>();
  for (const B of all ? botsList : [viewer as Bot]) for (const [T, image] of B.pathHud()) out.set(T, [...(out.get(T) ?? []), image]);
  return out;
};

/** medical/basic/check_sensors() */
function checkSensors(target: Living): boolean {
  const under = target instanceof Human ? (target.slots.w_uniform as { sensorMode?: number } | null) : null;
  return (under?.sensorMode ?? 0) > SENSOR_VITALS;
}

/** The status icon for the worst disease a scanner can find (check_virus()) */
const ILLNESS: Readonly<Record<string, string>> = {
  [DISEASE_SEVERITY_POSITIVE]: "hudbuff",
  [DISEASE_SEVERITY_NONTHREAT]: "hudill0",
  [DISEASE_SEVERITY_MINOR]: "hudill1",
  [DISEASE_SEVERITY_MEDIUM]: "hudill2",
  [DISEASE_SEVERITY_HARMFUL]: "hudill3",
  [DISEASE_SEVERITY_DANGEROUS]: "hudill4",
  [DISEASE_SEVERITY_BIOHAZARD]: "hudill5",
};

/** med_hud_set_status(): dead or alive; for a carbon also a larva inside it, whether it can still be defibrillated, and
 *  how bad what it has caught is */
export function statusState(M: Living): string {
  const dead = M.stat === Stat.Dead || M.hasTrait(Trait.FakeDeath);
  if (!(M instanceof Carbon)) return dead ? "huddead" : "hudhealthy";
  if (M.hasTrait(Trait.XenoHost)) return "hudxeno";
  if (dead) return M.tod && world.time - M.timeOfDeath < DEFIB_TIME_LIMIT * 1000 ? "huddefib" : "huddead";
  return ILLNESS[checkVirus(M) ?? ""] ?? "hudhealthy";
}

function hudOverlaysFor(viewer: Mob, target: Atom): Overlay[] | null {
  const types = hudsOf(viewer);
  if (!types.length || target === viewer) return null;
  const diag = types.includes(HudType.Diagnostic) || types.includes(HudType.DiagnosticBasic);
  if (!(target instanceof Living)) return diag ? diagOverlays(target) : null;
  const out: Overlay[] = diag ? diagOverlays(target) : [];
  // DIAG_NANITE_FULL_HUD: how full of nanites they are
  const naniteBar = diag ? naniteOf(target)?.naniteBar() : null;
  if (naniteBar) out.push({ icon: ICON, state: naniteBar, layer: 40.3 });
  // hud_set_nanite_indicator(): nanites reporting to the suit sensor network
  if (monitored.has(target) && (types.includes(HudType.Medical) || types.includes(HudType.Security))) out.push({ icon: ICON, state: "nanite_ping", layer: 40.3 });
  if (types.includes(HudType.Medical) || (types.includes(HudType.MedicalBasic) && checkSensors(target))) {
    if (target.isType("/mob/living/simple_animal/hostile/guardian")) {
      // guardian/med_hud_set_health() and med_hud_set_status(): its summoner's, and nothing without one
      const summoner = (target as Living & { summoner: Living | null }).summoner;
      if (summoner) {
        out.push({ icon: ICON, state: healthState(summoner), layer: 40 });
        out.push({ icon: ICON, state: summoner.stat === Stat.Dead ? "huddead" : "hudhealthy", layer: 40.1 });
      }
    } else {
      out.push({ icon: ICON, state: healthState(target), layer: 40 });
      out.push({ icon: ICON, state: statusState(target), layer: 40.1 });
    }
  }
  // DATA_HUD_SENTIENT_DISEASE: the sentient disease sees which people are its hosts
  const diseaseMark = (viewer as Mob & { diseaseHudFor?(t: Atom): Overlay | null }).diseaseHudFor?.(target);
  if (diseaseMark) out.push(diseaseMark);
  const security = types.includes(HudType.Security);
  if ((security || types.includes(HudType.SecurityBasic)) && target instanceof Human) {
    const card = target.getIdCard();
    const job = card?.assignment ? `hud${card.assignment.toLowerCase().replace(/[^a-z]/g, "")}` : card ? "hudunknown" : "hudno_id";
    out.push({ icon: ICON, state: job, layer: 40 });
    if (!security) return out;
    // sec_hud_set_implants()
    if (target.implants.some((I) => I.isType("/obj/item/implant/tracking"))) out.push({ icon: ICON, state: "hud_imp_tracking", layer: 40.1 });
    if (target.hasTrait(Trait.Mindshield)) out.push({ icon: ICON, state: "hud_imp_loyal", layer: 40.1 });
    if (target.implants.some((I) => I.isType("/obj/item/implant/chem"))) out.push({ icon: ICON, state: "hud_imp_chem", layer: 40.1 });
    const criminal = securityRecordOf(target.name)?.fields.criminal;
    if (criminal && CRIMINAL[criminal]) out.push({ icon: ICON, state: CRIMINAL[criminal], layer: 40.2 });
  }
  return out;
}

/** GLOB.huds: the data HUD datums, by their hud_type, with whoever sees each */
export const HUDS: Readonly<Record<number, { type: string; hudType: HudType; readonly hudusers: Mob[] }>> = Object.fromEntries(
  ([
    [HudType.SecurityBasic, "/datum/atom_hud/data/human/security/basic"],
    [HudType.Security, "/datum/atom_hud/data/human/security/advanced"],
    [HudType.MedicalBasic, "/datum/atom_hud/data/human/medical/basic"],
    [HudType.Medical, "/datum/atom_hud/data/human/medical/advanced"],
    [HudType.DiagnosticBasic, "/datum/atom_hud/data/diagnostic/basic"],
    [HudType.Diagnostic, "/datum/atom_hud/data/diagnostic/advanced"],
  ] as const).map(([hudType, type]) => {
    const hud = { type, hudType } as { type: string; hudType: HudType; readonly hudusers: Mob[] };
    Object.defineProperty(hud, "hudusers", { enumerable: true, get: () => [...world.mobs].filter((m) => seesHud(m, hudType)) });
    return [hudType, hud];
  }),
);

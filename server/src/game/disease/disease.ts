// diseases. A small, honest version of modules/diseases: a disease has stages, symptoms per stage, a way
// to spread and a cure. No advanced virology symptom mixing yet (see PORT-LEDGER), but the culture bottles
// in the virus crate actually make people sick now, and the cure reagents actually cure them
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { defineType, resolvedVars, typeExists } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { GlassContainer } from "../reagents/containers";
import { PACK_EXTRAS } from "../cargo/cargo";
import { log, LogCategory } from "../../log";
import { prob, pick } from "../util";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";

type Spread = "airborne" | "contact" | "blood";

export interface Symptom {
  /** chance per disease tick (every 2 seconds) */
  chance: number;
  msg?: string;
  emote?: string;
  effect?(m: Living): void;
}

export interface DiseaseDef {
  id: string;
  name: string;
  agent: string;
  desc: string;
  severity: string;
  cureText: string;
  cures: string[];
  maxStages: number;
  /** chance per tick to go up a stage */
  stageProb: number;
  spread: Spread;
  /** chance per tick a cured-reagent-free body beats it on its own at stage 1 */
  selfCure: number;
  /** symptoms by stage (index 0 = stage 1). Each stage also gets everything from the stages below */
  symptoms: Symptom[][];
  /** Stealthy advanced diseases don't show up on health analyzers */
  hidden?: boolean;
  /** Advanced (virology) diseases: the original symptom paths it's made of */
  symptomPaths?: string[];
}

/** Virology makes new diseases at runtime (disease/virology.ts) */
export function registerDisease(d: DiseaseDef) {
  DEFS.set(d.id, d);
}
export function diseaseDef(id: string) {
  return DEFS.get(id) ?? null;
}
/** The random_virus culture bottle hook: virology swaps in a random advanced disease */
export const bottleHooks = { randomVirus: null as null | (() => string) };

const DEFS = new Map<string, DiseaseDef>();

function def(d: Partial<DiseaseDef> & { id: string; symptoms: Symptom[][] }) {
  // The original vars (name, cures, stages) come from the typetree when there's a matching datum
  const v = typeExists(`/datum/disease/${d.id}`) ? resolvedVars(`/datum/disease/${d.id}`) : {};
  const cures = Array.isArray(v.cures) ? (v.cures as any[]).map((c) => c?.$type ?? c).filter((c) => typeof c === "string") : [];
  DEFS.set(d.id, {
    name: String(v.name ?? d.id),
    agent: String(v.agent ?? "unknown"),
    desc: String(v.desc ?? ""),
    severity: String(v.severity ?? "Minor"),
    cureText: String(v.cureText ?? "Unknown"),
    cures,
    maxStages: Number(v.maxStages ?? d.symptoms.length),
    stageProb: Number(v.stageProb ?? 4),
    spread: "airborne",
    selfCure: 0,
    ...d,
  });
}

const cough: Symptom = { chance: 6, emote: "cough" };
const sneeze: Symptom = { chance: 6, emote: "sneeze" };

def({
  id: "cold",
  selfCure: 1,
  symptoms: [
    [sneeze, { chance: 3, msg: "Your throat feels sore." }],
    [cough, { chance: 3, msg: "Mucous runs down the back of your throat." }],
    [{ chance: 2, msg: "Your muscles ache.", effect: (m) => m.adjustBruteLoss(1) }],
  ],
});
def({
  id: "flu",
  symptoms: [
    [cough, { chance: 3, msg: "Your muscles ache." }],
    [sneeze, { chance: 3, msg: "Your stomach hurts.", effect: (m) => m.adjustToxLoss(1) }],
    [{ chance: 4, msg: "You feel incredibly weak.", effect: (m) => m.adjustToxLoss(1) }],
  ],
});
def({
  id: "fluspanish",
  symptoms: [
    [sneeze, { chance: 3, msg: "You feel hot.", effect: (m) => (m.bodytemperature += 5) }],
    [cough, { chance: 5, msg: "You're burning in your own skin!", effect: (m) => m.adjustFireLoss(2) }],
  ],
});
def({
  id: "tuberculosis",
  symptoms: [
    [cough],
    [cough, { chance: 3, msg: "Your chest hurts.", effect: (m) => m.adjustOxyLoss(3) }],
    [{ chance: 4, msg: "You cough up blood!", effect: (m) => m.adjustBruteLoss(2) }],
    [{ chance: 3, msg: "You feel your lungs collapse...", effect: (m) => m.adjustOxyLoss(8) }],
    [{ chance: 3, emote: "gasp", effect: (m) => m.adjustOxyLoss(5) }],
  ],
});
def({
  id: "pierrot_throat",
  symptoms: [
    [{ chance: 4, msg: "You feel a little silly." }],
    [{ chance: 4, msg: "You start seeing rainbows." }],
    [{ chance: 4, msg: "Your thoughts are interrupted by a loud <b>HONK!</b>" }],
    [{ chance: 6, effect: (m) => m.say(pick(["HONK!", "Honk!", "HONK HONK!", "Honk honk honk!"])) }],
  ],
});
def({
  id: "anxiety",
  spread: "contact",
  symptoms: [
    [{ chance: 4, msg: "You feel anxious." }],
    [{ chance: 4, msg: "Your stomach flutters.", effect: (m) => (m.jitteriness = Math.max(m.jitteriness, 5)) }],
    [{ chance: 4, msg: "You cough up butterflies! What?", emote: "cough" }],
    [{ chance: 3, msg: "<span class='danger'>You feel panic welling up!</span>", effect: (m) => (m.jitteriness = Math.max(m.jitteriness, 20)) }],
  ],
});

/** The china virus (feature list): a preserved sample of the virus that locked down old earth */
def({
  id: "ancient_coronavirus",
  name: "Ancient Coronavirus",
  agent: "SARS-CoV-2 (Preserved Sol Strain)",
  desc: "An ancient virus from the early 21st century that once locked down nearly the entire world of old Earth.",
  severity: "Medium",
  cureText: "Spaceacillin",
  cures: ["/datum/reagent/medicine/spaceacillin"],
  maxStages: 4,
  stageProb: 3,
  spread: "airborne",
  symptoms: [
    [cough],
    [cough, { chance: 4, msg: "You feel feverish.", effect: (m) => (m.bodytemperature += 4) }],
    [{ chance: 4, msg: "Your food tastes like... nothing at all." }, { chance: 3, msg: "You feel exhausted.", effect: (m) => m.adjustStaminaLoss?.(10) }],
    [{ chance: 4, msg: "<span class='danger'>You can't catch your breath!</span>", effect: (m) => m.adjustOxyLoss(4) }],
  ],
});

/** Which disease a culture bottle's spawned_disease maps to */
const ADVANCE_TO_SIMPLE: Record<string, string> = {
  "/datum/disease/advance/flu": "flu",
  "/datum/disease/advance/cold": "cold",
};
const RANDOM_POOL = ["cold", "flu", "fluspanish", "pierrot_throat", "anxiety", "tuberculosis"];

export interface Infection {
  def: DiseaseDef;
  stage: number;
  /** viral bonding: the host carries it and spreads it, but never gets sick */
  carrier?: boolean;
}

const infected = new Map<Living, Infection[]>();

export function diseasesOf(m: Living): Infection[] {
  return infected.get(m) ?? [];
}

export function infect(m: Living, id: string): boolean {
  const d = DEFS.get(id);
  if (!d || m.stat === Stat.Dead || !(m instanceof Human) || m.hasTrait(Trait.VirusImmune)) return false;
  const list = infected.get(m) ?? [];
  if (list.some((i) => i.def === d)) return false;
  list.push({ def: d, stage: 1 });
  infected.set(m, list);
  log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.name} contracted ${d.name}`);
  world.events.emit("diseaseContracted", m, d.id);
  return true;
}

export function cure(m: Living, id?: string) {
  const list = infected.get(m);
  if (!list) return;
  const left = id ? list.filter((i) => i.def.id !== id) : [];
  if (left.length) infected.set(m, left);
  else infected.delete(m);
  for (const i of list) if (!left.includes(i)) world.events.emit("diseaseCured", m, i.def.id);
}

/** Masks and internals keep the airborne stuff out (mostly) */
function protectedFromAir(m: Living) {
  if (!(m instanceof Human)) return false;
  if ((m as any).internal) return true;
  const mask = m.slots.wear_mask;
  return !!mask && prob(70);
}

class DiseaseSubsystem extends Subsystem {
  name = "Disease";
  override wait = 20;
  override priority = 70;
  fire() {
    // blood-borne: viral blood that got injected or swallowed. Culture bottles are "synthblood" with a virus in it
    for (const m of world.mobs) {
      if (!(m instanceof Living)) continue;
      const blood = (m as any).reagents?.get("/datum/reagent/blood");
      const v = blood?.data?.viruses as string[] | undefined;
      if (!v?.length) continue;
      for (const id of v) infect(m, id);
      blood.data.viruses = [];
    }
    for (const [m, list] of [...infected]) {
      if (m.destroyed || m.stat === Stat.Dead) continue;
      // Vaccines and anything else that wants a look first (disease/virology.ts)
      world.events.emit("diseaseTick", m);
      if (!infected.has(m)) continue;
      for (const inf of [...list]) {
        const d = inf.def;
        // The cure: any cure reagent in the bloodstream knocks it down
        if (d.cures.length && d.cures.some((c) => (m as any).reagents?.has(c))) {
          if (prob(20)) {
            inf.stage--;
            if (inf.stage <= 0) {
              m.toChat("<span class='notice'>You feel better.</span>");
              cure(m, d.id);
              continue;
            }
          }
        } else if (inf.stage < d.maxStages && prob(d.stageProb)) inf.stage++;
        if (inf.stage === 1 && d.selfCure && prob(d.selfCure)) {
          cure(m, d.id);
          continue;
        }
        for (let s = 0; s < (inf.carrier ? 0 : Math.min(inf.stage, d.symptoms.length)); s++) {
          for (const sym of d.symptoms[s]) {
            if (!prob(sym.chance)) continue;
            if (sym.msg) m.toChat(`<span class='warning'>${sym.msg}</span>`);
            if (sym.emote) m.emote(sym.emote, false);
            sym.effect?.(m);
          }
        }
        // spreading. Airborne goes to anyone breathing nearby, contact only to the tile next to you
        if (d.spread !== "blood" && prob(inf.stage * 3)) {
          const range = d.spread === "airborne" ? 2 : 1;
          for (const o of world.mobsInView(m, range)) {
            if (o === m || !(o instanceof Living) || (d.spread === "airborne" && protectedFromAir(o))) continue;
            if (prob(30)) infect(o, d.id);
          }
        }
      }
    }
  }
}
export const SSdisease = Master.add(new DiseaseSubsystem());

world.events.on("healthScan", (m: Living, lines: string[]) => {
  for (const inf of diseasesOf(m)) {
    if (inf.def.hidden) continue;
    lines.push(`<span class='danger'><b>Warning: ${escapeHtml(inf.def.name)} detected</b><br>Stage: ${inf.stage}/${inf.def.maxStages}. Spread: ${inf.def.spread}. Possible cure: ${escapeHtml(inf.def.cureText)}.</span>`);
  }
});
world.events.on("mobDeath", (m: Atom) => {
  if (m instanceof Living) infected.delete(m);
});
world.events.on("roundStart", () => infected.clear());

/** Culture bottles: synthblood with a virus in it */
export class VirusBottle extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bottle";
  spawnedDisease: string | null = null;
  override initialize() {
    super.initialize();
    const sd = this.spawnedDisease;
    if (!sd) return;
    const id = sd.startsWith("/datum/disease/advance/") ? ADVANCE_TO_SIMPLE[sd] ?? bottleHooks.randomVirus?.() ?? pick(RANDOM_POOL) : sd.replace("/datum/disease/", "");
    if (DEFS.has(id)) this.reagents.add("/datum/reagent/blood", 20, { viruses: [id], bloodType: "O-" });
  }
}

const CHINA_VIRUS = "/obj/item/reagent_containers/glass/bottle/ancient_coronavirus";
defineType(CHINA_VIRUS, "/obj/item/reagent_containers/glass/bottle", {
  name: "Ancient Coronavirus culture bottle",
  desc: "A small, very old bottle stamped with faded biohazard warnings. Contains a preserved culture of the virus that locked down the whole world of old Earth back in the early 21st century. Someone at CentCom thought this was a good thing to ship to a space station.",
  spawnedDisease: "/datum/disease/ancient_coronavirus",
});
PACK_EXTRAS["/datum/supply_pack/medical/virus"] = [CHINA_VIRUS];

registerType("/obj/item/reagent_containers/glass/bottle", VirusBottle);

// Advanced diseases + the PanD.E.M.I.C. ported (simplified) from modules/diseases/advance.
// An advanced disease is a bag of up to 6 symptoms (the original /datum/symptom list, stats from the typetree).
// The stats decide how fast it progresses, how it spreads, what cures it and whether scanners can see it.
// Virologists mutate them by mixing virus food / mutagen / plasma / uranium into virus blood
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { GlassContainer } from "../reagents/containers";
import type { Reagents, Reaction } from "../reagents/holder";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { registerDisease, diseaseDef, bottleHooks, cure, diseasesOf, type DiseaseDef, type Symptom } from "./disease";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

const MAX_SYMPTOMS = 6;

interface SymptomData {
  path: string;
  name: string;
  stealth: number;
  resistance: number;
  stageSpeed: number;
  transmittable: number;
  level: number;
}
let symptomCache: SymptomData[] | null = null;
function symptoms(): SymptomData[] {
  if (symptomCache) return symptomCache;
  symptomCache = subtypesOf("/datum/symptom")
    .map((p) => {
      const v = resolvedVars(p);
      return { path: p, name: String(v.name ?? p), stealth: Number(v.stealth ?? 0), resistance: Number(v.resistance ?? 0), stageSpeed: Number(v.stageSpeed ?? 0), transmittable: Number(v.transmittable ?? 0), level: Number(v.level ?? 0) };
    })
    .filter((s) => s.level > 0);
  return symptomCache;
}
const symptomByPath = (p: string) => symptoms().find((s) => s.path === p) ?? null;

/** The original advance_cures table, from easiest to hardest. resistance picks the row */
const CURE_TABLE = [
  ["/datum/reagent/water", "/datum/reagent/consumable/nutriment", "/datum/reagent/ash", "/datum/reagent/iron"],
  ["/datum/reagent/consumable/ethanol", "/datum/reagent/potassium", "/datum/reagent/consumable/sodiumchloride"],
  ["/datum/reagent/consumable/sugar", "/datum/reagent/consumable/orangejuice", "/datum/reagent/consumable/tomatojuice", "/datum/reagent/consumable/milk"],
  ["/datum/reagent/medicine/spaceacillin", "/datum/reagent/medicine/salglu_solution", "/datum/reagent/medicine/epinephrine", "/datum/reagent/medicine/charcoal"],
  ["/datum/reagent/oil", "/datum/reagent/medicine/synaptizine", "/datum/reagent/medicine/mannitol", "/datum/reagent/drug/space_drugs", "/datum/reagent/cryptobiolin"],
  ["/datum/reagent/phenol", "/datum/reagent/medicine/inacusiate", "/datum/reagent/medicine/oculine", "/datum/reagent/medicine/antihol"],
  ["/datum/reagent/medicine/leporazine", "/datum/reagent/toxin/mindbreaker", "/datum/reagent/medicine/corazone"],
  ["/datum/reagent/fluorosurfactant", "/datum/reagent/medicine/haloperidol", "/datum/reagent/drug/aranesp", "/datum/reagent/medicine/diphenhydramine"],
  ["/datum/reagent/space_cleaner", "/datum/reagent/toxin/heparin", "/datum/reagent/medicine/pen_acid", "/datum/reagent/medicine/atropine"],
];

/** what a symptom does once the disease is at `stage`. most only kick in from stage 3 like the original */
function effect(path: string, stage: number): Symptom | null {
  const id = path.replace("/datum/symptom/", "");
  const msg = (m: string) => (mob: Living) => mob.toChat(`<span class='warning'>${m}</span>`);
  const S = (chance: number, e: (m: Living) => void, minStage = 1): Symptom | null => (stage >= minStage ? { chance, effect: e } : null);
  switch (id) {
    case "cough": return S(8, (m) => m.emote("cough", false));
    case "sneeze": return S(8, (m) => m.emote("sneeze", false));
    case "headache": return S(6, (m) => { m.toChat("<span class='warning'>Your head hurts.</span>"); if (stage >= 4) m.adjustBruteLoss(1); });
    case "itching": return S(6, msg("Your skin itches."));
    case "fever": return S(10, (m) => { m.bodytemperature += 4 * Math.max(1, stage - 2); if (prob(20)) m.toChat("<span class='warning'>You feel hot.</span>"); }, 2);
    case "shivering": return S(10, (m) => { m.bodytemperature -= 4 * Math.max(1, stage - 2); if (prob(20)) m.toChat("<span class='warning'>You feel cold.</span>"); }, 2);
    case "vomit": return S(4, (m) => { m.emote("gag", false); if (m instanceof Human) m.nutrition = Math.max(0, m.nutrition - 20); }, 3);
    case "weight_loss": return S(8, (m) => { if (m instanceof Human) m.nutrition = Math.max(0, m.nutrition - 30); }, 3);
    case "confusion": return S(6, (m) => (m.confused = Math.max(m.confused, 5)), 3);
    case "dizzy": return S(6, (m) => (m.dizziness = Math.max(m.dizziness, 10)), 3);
    case "deafness": return S(5, msg("Your ears pop and everything sounds muffled."), 3);
    case "visionloss": return S(5, msg("Your eyes burn."), 3);
    case "hallucigen": return S(5, msg(pick(["You hear a strange laugh.", "Something moves in the corner of your eye.", "The walls are breathing."])), 2);
    case "narcolepsy": return S(4, (m) => { m.toChat("<span class='warning'>You feel so sleepy...</span>"); if (stage >= 5) m.unconscious(40); }, 3);
    case "choking": return S(6, (m) => { m.emote("gasp", false); m.adjustOxyLoss(stage >= 4 ? 5 : 2); }, 3);
    case "asphyxiation": return S(8, (m) => m.adjustOxyLoss(8), 4);
    case "fire": return S(5, (m) => { m.adjustFireStacks(2); m.igniteMob(); }, 5);
    case "flesh_eating": return S(6, (m) => { m.adjustBruteLoss(4); m.toChat("<span class='danger'>Your flesh is rotting!</span>"); }, 4);
    case "flesh_death": return S(6, (m) => { m.adjustBruteLoss(3); m.adjustToxLoss(3); }, 4);
    case "alkali": return S(5, (m) => m.adjustFireLoss(3), 4);
    case "voice_change": return S(4, msg("Your throat feels strange."), 3);
    case "beard": return S(5, (m) => { if (m instanceof Human && m.facialHairStyle === "Shaved") { m.facialHairStyle = "Beard (Dwarf)"; m.updateIcon(); } }, 4);
    case "shedding": return S(5, (m) => { if (m instanceof Human && m.hairStyle !== "Bald") { m.hairStyle = "Bald"; m.updateIcon(); m.toChat("<span class='warning'>Your hair falls out!</span>"); } }, 4);
    case "youth": return S(5, (m) => { if (m instanceof Human) m.age = Math.max(17, m.age - 1); }, 4);
    case "polyvitiligo": return S(4, msg("Your skin feels blotchy."), 4);
    case "oxygen": return S(30, (m) => m.adjustOxyLoss(-5), 4);
    case "mind_restoration": return S(20, (m) => m.adjustBrainLoss(-3), 3);
    case "sensory_restoration": return S(20, msg("Your senses feel sharper."), 4);
    case "heal/metabolism": return S(25, (m) => { m.adjustToxLoss(-1); (m as unknown as { reagents?: Reagents }).reagents?.removeAll(2); }, 3);
    case "heal/chem": return S(25, (m) => (m as unknown as { reagents?: Reagents }).reagents?.removeAll(3), 3);
    case "heal/coma": return S(20, (m) => { m.adjustBruteLoss(-2); m.adjustFireLoss(-2); }, 4);
    case "heal/darkness": return S(20, (m) => { if (!m.getTurf()?.area.lightswitch) { m.adjustBruteLoss(-2); m.adjustFireLoss(-2); } }, 4);
    case "heal/water": return S(20, (m) => m.adjustFireLoss(-2), 4);
    case "heal/plasma": return S(20, (m) => { if ((m as unknown as { reagents?: Reagents }).reagents?.has("/datum/reagent/toxin/plasma")) { m.adjustBruteLoss(-3); m.adjustFireLoss(-3); } }, 4);
    case "heal/starlight": return S(20, (m) => { if (m.getTurf()?.isType("/turf/open/space")) { m.adjustBruteLoss(-2); m.adjustFireLoss(-2); } }, 4);
    case "heal/radiation": return S(15, (m) => m.adjustToxLoss(-1), 4);
    default:
      return S(3, msg("You feel strange."), 3);
  }
}

/** Build (or reuse) the disease def for a set of symptoms */
export function advanceDisease(paths: string[], name?: string): string {
  const syms = [...new Set(paths)].map(symptomByPath).filter((s): s is SymptomData => !!s).slice(0, MAX_SYMPTOMS).sort((a, b) => a.path.localeCompare(b.path));
  const id = `advance:${syms.map((s) => s.path.replace("/datum/symptom/", "")).join("+")}`;
  const existing = diseaseDef(id);
  if (existing) {
    if (name) existing.name = name;
    return id;
  }
  registerDisease(buildAdvanceDef(syms.map((s) => s.path), id, name));
  return id;
}
/** An advanced disease's def from its symptoms: stats decide speed, spread, stealth and (unless given) the cure */
export function buildAdvanceDef(paths: string[], id: string, name?: string, cures?: string[]): DiseaseDef {
  const syms = [...new Set(paths)].map(symptomByPath).filter((s): s is SymptomData => !!s).sort((a, b) => a.path.localeCompare(b.path));
  const sum = (k: keyof SymptomData) => syms.reduce((a, s) => a + Number(s[k]), 0);
  const stealth = sum("stealth");
  const resistance = sum("resistance");
  const speed = sum("stageSpeed");
  const trans = sum("transmittable");
  const row = CURE_TABLE[Math.max(0, Math.min(CURE_TABLE.length - 1, Math.round(resistance - syms.length / 2) - 1))].filter(typeExists);
  const cureList = cures ?? [row.length ? pick(row) : "/datum/reagent/medicine/spaceacillin"];
  const stages: Symptom[][] = [1, 2, 3, 4, 5].map((stage) => syms.map((s) => effect(s.path, stage)).filter((x): x is Symptom => !!x));
  return {
    id,
    name: name ?? `Unknown ${syms[0]?.name ?? "Virus"}`,
    agent: "advance microbes",
    desc: `An engineered disease: ${syms.map((s) => s.name).join(", ")}.`,
    severity: syms.some((s) => s.level >= 6) ? "Dangerous" : syms.some((s) => s.level >= 4) ? "Medium" : "Minor",
    cureText: cureList.map((c) => String(resolvedVars(c).name ?? c.split("/").pop())).join(" and "),
    cures: cureList,
    maxStages: 5,
    stageProb: Math.max(2, 2 + speed),
    spread: trans >= 11 ? "airborne" : trans >= 6 ? "contact" : "blood",
    selfCure: 0,
    symptoms: stages,
    hidden: stealth >= 2,
    symptomPaths: syms.map((s) => s.path),
  };
}
/** The original advance_cures tiers, hardest last (the sentient disease picks from the top four) */
export const ADVANCE_CURES = () => CURE_TABLE;
/** Symptom stats, for anything that wants to show them */
export function symptomStats(path: string) {
  return symptomByPath(path);
}

/** a random starter virus for the "experimental disease" culture bottles */
function randomAdvance(maxLevel = 4) {
  const pool = symptoms().filter((s) => s.level <= maxLevel);
  const n = 2 + Math.floor(Math.random() * 3);
  return advanceDisease(Array.from({ length: n }, () => pick(pool).path));
}
bottleHooks.randomVirus = () => randomAdvance();
/** gland/viral random_virus(): up to that many different symptoms no higher than that level */
export function randomVirus(maxSymptoms: number, maxLevel: number): string {
  const pool = symptoms().filter((s) => s.level <= maxLevel);
  const picked: string[] = [];
  for (let i = 0; i < Math.min(maxSymptoms, MAX_SYMPTOMS) && pool.length; i++) picked.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0].path);
  return advanceDisease(picked);
}

// Mixing virus food & friends into virus blood mutates it: adds a random symptom of the right level
world.events.on("reaction", (holder: Reagents, rx: Reaction) => {
  if (!rx.path.startsWith("/datum/chemical_reaction/mix_virus")) return;
  const v = resolvedVars(rx.path);
  const lo = Number(v.levelMin ?? 1);
  const hi = Number(v.levelMax ?? lo);
  const blood = holder.get("/datum/reagent/blood");
  const viruses = (blood?.data?.viruses as string[] | undefined) ?? [];
  if (!blood || !viruses.length) return;
  const pool = symptoms().filter((s) => s.level >= lo && s.level <= hi);
  if (!pool.length) return;
  blood.data!.viruses = viruses.map((id) => {
    const d = diseaseDef(id);
    const have = d?.symptomPaths ?? [];
    // a new symptom it doesn't have yet, like the original
    const fresh = pool.filter((s) => !have.includes(s.path));
    if (!fresh.length) return id;
    const next = [...have, pick(fresh).path];
    // Too many symptoms: the oldest one gets bumped, like the original
    while (next.length > MAX_SYMPTOMS) next.shift();
    return advanceDisease(next);
  });
});

// Vaccines cure what they were made for
world.events.on("diseaseTick", (m: Living) => {
  const vac = (m as unknown as { reagents?: Reagents }).reagents?.get("/datum/reagent/vaccine");
  const cures = (vac?.data?.cures as string[] | undefined) ?? [];
  for (const id of cures) if (diseasesOf(m).some((i) => i.def.id === id)) {
    cure(m, id);
    m.toChat("<span class='notice'>You feel better.</span>");
  }
});

/** The PanD.E.M.I.C 2200: analyse viruses in a blood beaker, make cultures and vaccines, name them */
export class Pandemic extends Machinery {
  override type = "/obj/machinery/computer/pandemic";
  beaker: GlassContainer | null = null;
  nextBottle = 0;

  viruses(): DiseaseDef[] {
    const ids = (this.beaker?.reagents.get("/datum/reagent/blood")?.data?.viruses as string[] | undefined) ?? [];
    return ids.map(diseaseDef).filter((d): d is DiseaseDef => !!d);
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer && !this.beaker) {
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const opts: { id: string; name: string }[] = [];
    for (const d of this.viruses()) {
      const syms = (d.symptomPaths ?? []).map((p) => symptomByPath(p)?.name ?? p).join(", ");
      opts.push({ id: `info:${d.id}`, name: `${d.name} [${d.spread}, cure: ${d.cureText}]${syms ? ` - ${syms}` : ""}` });
      opts.push({ id: `culture:${d.id}`, name: `  Make a culture bottle of ${d.name}` });
      opts.push({ id: `vaccine:${d.id}`, name: `  Make a vaccine for ${d.name}` });
      if (d.symptomPaths) opts.push({ id: `name:${d.id}`, name: `  Name ${d.name}` });
    }
    if (this.beaker) opts.push({ id: "eject", name: "Eject beaker" });
    if (!opts.length) return user.toChat("<span class='notice'>Insert a beaker of blood.</span>"), true;
    user.client?.openWindow({ id: `picker:pandemic${this.id}`, kind: "picker", title: "PanD.E.M.I.C 2200", width: 520, height: 400, data: { ui: "pandemic", action: "do", arg: "op", extra: { machine: this.id }, options: opts } });
    return true;
  }

  operate(op: string, user: Mob) {
    const [what, id] = [op.split(":")[0], op.slice(op.indexOf(":") + 1)];
    if (what === "eject" && this.beaker) {
      this.beaker.forceMove(this.getTurf());
      user.putInHand(this.beaker, user.activeHand);
      this.beaker = null;
      return;
    }
    const d = diseaseDef(id);
    if (!d) return;
    if (what === "name") {
      user.client?.openWindow({ id: `textinput:pandname${this.id}`, kind: "textinput", title: "Name the disease", width: 300, height: 180, data: { ui: "pandemic", action: "name", arg: "text", extra: { machine: this.id, disease: id }, prompt: "What should it be called?", maxLength: 40 } });
      return;
    }
    if (Date.now() < this.nextBottle) return user.toChat("<span class='warning'>The PanD.E.M.I.C is still recharging.</span>");
    this.nextBottle = Date.now() + 10_000;
    const bottle = world.spawn<GlassContainer>("/obj/item/reagent_containers/glass/bottle", this.getTurf());
    if (what === "culture") {
      bottle.name = `${d.name} culture bottle`;
      bottle.reagents.add("/datum/reagent/blood", 20, { viruses: [id], bloodType: "O-" });
    } else if (what === "vaccine") {
      bottle.name = `${d.name} vaccine bottle`;
      bottle.reagents.add("/datum/reagent/vaccine", 15, { cures: [id] });
    }
    log(LogCategory.Game, `${user.ckey} made a ${what} of ${d.name} (${id})`);
  }
}

registerUI("pandemic", (p, action, params) => {
  const m = world.get(Number(params.machine));
  if (!(m instanceof Pandemic) || !p.mob?.adjacent(m)) return;
  if (action === "do") m.operate(String(params.op ?? ""), p.mob);
  if (action === "name") {
    const d = diseaseDef(String(params.disease ?? ""));
    const name = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 40).trim();
    if (d && name) d.name = name;
  }
});

registerType("/obj/machinery/computer/pandemic", Pandemic);

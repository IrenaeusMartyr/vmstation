// Virology: the blood reagent's viruses (other_reagents.dm on_new/on_merge, advance.dm SetViruses), the vaccine
// reagent, the virus food reactions that evolve, devolve and neuter an advanced disease in a blood sample
// (recipes/others.dm), and the PanD.E.M.I.C 2200 (chemistry/machinery/pandemic.dm), which analyses the viruses and
// antibodies in a blood sample, names new strains, and prints culture and vaccine bottles. The diseases themselves
// are in advance.ts and symptoms.ts.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { NOPOWER, BROKEN } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { ReagentContainer, GlassContainer } from "../reagents/containers";
import type { Reagents, Reaction } from "../reagents/holder";
import { Reagent, ReagentMethod, registerReagent, type ReagentMob } from "../reagents/reagent";
import type { Turf } from "../../engine/turf";
import { Living } from "../mobs/living";
import { openUI, registerUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { Disease, diseaseById, diseasesOf, resistancesOf, HIDDEN_PANDEMIC } from "./disease";
import { AdvanceDisease, AdvanceRandom, Symptom, advanceMix, archiveDiseases, logVirus } from "./advance";

/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

// ---- the blood reagent's viruses ----

/** A virus as blood carries it: a disease datum (ids of the older table diseases become one) */
function toDisease(v: unknown): Disease | null {
  if (v instanceof Disease) return v;
  if (typeof v === "string") return diseaseById(v);
  return null;
}

/** get_disease_name(): an advanced strain's archived name */
export function getDiseaseName(id: string): string {
  const A = archiveDiseases.get(id);
  return A?.name ? A.name : "Unknown";
}

/** get_safe_blood(): the blood types each blood type can safely receive */
const SAFE_BLOOD: Record<string, string[]> = {
  "O-": ["O-"],
  "O+": ["O-", "O+"],
  "A-": ["O-", "A-"],
  "A+": ["O-", "O+", "A-", "A+"],
  "B-": ["O-", "B-"],
  "B+": ["O-", "O+", "B-", "B+"],
  "AB-": ["O-", "A-", "B-", "AB-"],
  "AB+": ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"],
};
/** BLOOD_VOLUME_MAXIMUM */
const BLOOD_VOLUME_MAXIMUM = 2000;

/** A carbon that can take a transfusion */
interface Transfusable extends ReagentMob {
  bloodType: string;
  bloodVolume: number;
}

/** /datum/reagent/blood: carries its donor's viruses, and tops up or poisons whoever it is put into */
export class BloodReagent extends Reagent {
  override type = "/datum/reagent/blood";

  override reactionMob(L: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    const viruses = this.data?.viruses as unknown[] | undefined;
    if (viruses?.length) world.events.emit("bloodViruses", L, method, viruses);
    if (method === ReagentMethod.Inject && L.isType("/mob/living/carbon/human")) {
      const C = L as Transfusable;
      const bloodType = this.data?.bloodType;
      // Universal blood suits everyone
      const safe = typeof bloodType === "string" && (bloodType === "U" || (SAFE_BLOOD[C.bloodType] ?? [C.bloodType]).includes(bloodType));
      if (!safe) C.reagents?.add("/datum/reagent/toxin", reacVolume * 0.5);
      else C.bloodVolume = Math.min(C.bloodVolume + Math.round(reacVolume * 10) / 10, BLOOD_VOLUME_MAXIMUM);
    }
    return super.reactionMob(L, method, reacVolume, showMessage, touchProtection);
  }

  /** on_new() and SetViruses(): the blood gets its own copies of the viruses it is given */
  override onNew(data: Record<string, unknown>): void {
    const list = Array.isArray(data.viruses) ? data.viruses : null;
    const preserve: Disease[] = [];
    if (list) for (const v of list) {
      const D = toDisease(v);
      if (D) preserve.push(D.copy());
    }
    this.data = { ...data };
    if (preserve.length) this.data.viruses = preserve;
  }

  /** on_merge(): mixing blood samples mixes the advanced diseases in them into one */
  override onMerge(mix: Record<string, unknown> | null): void {
    const data = this.data;
    if (!data || !mix) return;
    // A sample that does not match is no longer viable for pod cloning
    if (data.dna !== mix.dna) data.cloneable = false;
    if (!data.viruses && !mix.viruses) return;
    const mix1 = (Array.isArray(data.viruses) ? data.viruses : []).map(toDisease);
    const mix2 = (Array.isArray(mix.viruses) ? mix.viruses : []).map(toDisease);
    const toMix = [...mix1, ...mix2].filter((D): D is AdvanceDisease => D instanceof AdvanceDisease);
    const AD = advanceMix(toMix);
    if (!AD) return;
    const preserve: Disease[] = [AD];
    for (const D of mix1) if (D && !(D instanceof AdvanceDisease)) preserve.push(D);
    data.viruses = preserve;
  }

  /** get_diseases() */
  getDiseases(): Disease[] {
    const list = this.data?.viruses;
    if (!Array.isArray(list)) return [];
    return list.map(toDisease).filter((D): D is Disease => !!D);
  }

  /** Splash the blood all over the place */
  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume < 3) return;
    if (!T.contents.some((c) => c.isType("/obj/effect/decal/cleanable/blood"))) world.spawn("/obj/effect/decal/cleanable/blood", T);
  }
}
registerReagent(BloodReagent);

/** The diseases in a blood sample */
function bloodDiseases(B: Reagent | undefined): Disease[] {
  return B instanceof BloodReagent ? B.getDiseases() : [];
}

// ---- the vaccine reagent ----

/** /datum/reagent/vaccine: its data is the ids of the diseases it carries antibodies for */
class VaccineReagent extends Reagent {
  override type = "/datum/reagent/vaccine";

  /** Swallowed or injected, it cures those diseases and leaves the antibodies */
  override reactionMob(L: ReagentMob, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    const ids = Array.isArray(this.data?.diseases) ? (this.data!.diseases as string[]) : null;
    if (ids && (method === ReagentMethod.Ingest || method === ReagentMethod.Inject) && L instanceof Living) {
      for (const D of [...diseasesOf(L)]) if (ids.includes(D.getDiseaseId())) D.cure();
      for (const id of ids) resistancesOf(L).add(id);
    }
    return super.reactionMob(L, method, reacVolume, showMessage, touchProtection);
  }

  /** on_merge(): the antibodies add up */
  override onMerge(data: Record<string, unknown> | null): void {
    const ids = Array.isArray(data?.diseases) ? (data!.diseases as string[]) : null;
    if (!ids) return;
    this.data ??= { diseases: [] };
    const have = Array.isArray(this.data.diseases) ? (this.data.diseases as string[]) : [];
    this.data.diseases = [...new Set([...have, ...ids])];
  }
}
registerReagent(VaccineReagent);

// ---- the virus food reactions (recipes/others.dm) ----

world.events.on("reaction", (holder: Reagents, rx: Reaction) => {
  if (!rx.path.startsWith("/datum/chemical_reaction/mix_virus")) return;
  const B = holder.get("/datum/reagent/blood");
  if (!B?.data) return;
  const D = bloodDiseases(B).find((d): d is AdvanceDisease => d instanceof AdvanceDisease);
  if (!D) return;
  if (rx.path === "/datum/chemical_reaction/mix_virus/rem_virus") D.devolve();
  else if (rx.path === "/datum/chemical_reaction/mix_virus/neuter_virus") D.neuter();
  else {
    const v = resolvedVars(rx.path);
    D.evolve(Number(v.levelMin ?? 1), Number(v.levelMax ?? 2));
  }
});

// ---- random viruses ----

/** /datum/disease/advance/random: the miasma sickness, the virus crates, the viral gland */
export function randomVirus(maxSymptoms = 0, maxLevel = 8): AdvanceDisease {
  return new AdvanceRandom("/datum/disease/advance/random", maxSymptoms, maxLevel);
}

// ---- the PanD.E.M.I.C 2200 ----

const MAIN_SCREEN = 1;
const SYMPTOM_DETAILS = 2;

export class Pandemic extends Computer implements UIHost {
  override type = "/obj/machinery/computer/pandemic";
  wait = false;
  mode = MAIN_SCREEN;
  selectedSymptom: Symptom | null = null;
  beaker: ReagentContainer | null = null;
  uiKind = "pandemic";
  uiSize: [number, number] = [700, 500];

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  override destroy() {
    this.beaker?.qdel();
    this.beaker = null;
    super.destroy();
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.beaker) {
      // Don't reveal exactly what's inside unless they're close enough to see the screen anyway
      const isClose = user.adjacent(this);
      out.push(isClose ? `It contains ${e(this.beaker.name)}.` : "It has a beaker inside it.");
      out.push(`<span class='info'>Alt-click to eject ${isClose ? e(this.beaker.name) : "the beaker"}.</span>`);
    }
    return out;
  }

  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.ejectBeaker();
    return true;
  }

  /** handle_atom_del() */
  override exited(thing: import("../../engine/movable").Movable, dest: import("../../engine/atom").Atom | null) {
    super.exited(thing, dest);
    if (thing === this.beaker) {
      this.beaker = null;
      this.updateIcon();
    }
  }

  blood(): Reagent | undefined {
    return this.beaker?.reagents.get("/datum/reagent/blood");
  }

  /** get_by_index("viruses", index) */
  virusByIndex(index: number): Disease | null {
    return bloodDiseases(this.blood())[index - 1] ?? null;
  }

  /** get_virus_id_by_index() */
  virusIdByIndex(index: number): string | null {
    return this.virusByIndex(index)?.getDiseaseId() ?? null;
  }

  /** get_viruses_data(): every virus the PanD.E.M.I.C can see; the index counts only the visible ones */
  virusesData(B: Reagent) {
    const out: Record<string, unknown>[] = [];
    let index = 1;
    for (const D of bloodDiseases(B)) {
      if (D.visibilityFlags & HIDDEN_PANDEMIC) continue;
      const entry: Record<string, unknown> = { name: D.name };
      if (D instanceof AdvanceDisease) {
        const diseaseName = getDiseaseName(D.getDiseaseId());
        if (diseaseName === "Unknown" && D.mutable) entry.canRename = true;
        entry.name = diseaseName;
        entry.isAdv = true;
        entry.symptoms = D.symptoms.map((S, i) => ({ name: S.name, symIndex: i + 1 }));
        entry.resistance = D.totalResistance();
        entry.stealth = D.totalStealth();
        entry.stageSpeed = D.totalStageSpeed();
        entry.transmission = D.totalTransmittable();
      }
      entry.index = index++;
      entry.agent = D.agent;
      entry.description = D.desc || "none";
      entry.spread = D.spreadText || "none";
      entry.cure = D.cureText || "none";
      out.push(entry);
    }
    return out;
  }

  /** get_symptom_data() */
  symptomData(S: Symptom) {
    return {
      name: S.name,
      desc: S.desc,
      stealth: S.stealth,
      resistance: S.resistance,
      stageSpeed: S.stageSpeed,
      transmission: S.transmittable,
      level: S.level,
      neutered: S.neutered,
      thresholdDesc: S.thresholdDesc,
    };
  }

  /** get_resistance_data(): the antibodies in the sample, by their archived names */
  resistanceData(B: Reagent) {
    const list = B.data?.resistances;
    if (!Array.isArray(list)) return [];
    return (list as string[]).map((id) => {
      const D = archiveDiseases.get(id);
      return D ? { id, name: D.name } : {};
    });
  }

  resetReplicatorCooldown() {
    this.wait = false;
    this.updateIcon();
    this.playSound("sound/machines/ping.ogg", 30, true);
  }

  override updateIconState() {
    if (this.stat & BROKEN) {
      this.iconState = this.beaker ? "mixer1_b" : "mixer0_b";
      return;
    }
    this.iconState = `mixer${this.beaker ? "1" : "0"}${this.powered() ? "" : "_nopower"}`;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (!(this.stat & BROKEN) && this.wait) o.push({ icon: this.icon, state: "waitlight" });
    return o;
  }

  ejectBeaker() {
    if (!this.beaker) return;
    const b = this.beaker;
    this.beaker = null;
    b.forceMove(this.getTurf());
    this.updateIcon();
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }

  uiData() {
    const data: Record<string, unknown> = { isReady: !this.wait, mode: this.mode };
    if (this.mode === MAIN_SCREEN) {
      if (this.beaker) {
        data.hasBeaker = true;
        if (!this.beaker.reagents.total || !this.beaker.reagents.list.length) data.beakerEmpty = true;
        const B = this.blood();
        if (B) {
          data.hasBlood = true;
          data.blood = { dna: (B.data?.dna as string) || "none", type: (B.data?.bloodType as string) || "none" };
          data.viruses = this.virusesData(B);
          data.resistances = this.resistanceData(B);
        }
      }
    } else if (this.mode === SYMPTOM_DETAILS && this.selectedSymptom) data.symptom = this.symptomData(this.selectedSymptom);
    return data;
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    switch (action) {
      case "eject_beaker":
        this.ejectBeaker();
        return true;
      case "empty_beaker":
        this.beaker?.reagents.clear();
        return true;
      case "empty_eject_beaker":
        if (this.beaker) {
          this.beaker.reagents.clear();
          this.ejectBeaker();
        }
        return true;
      case "rename_disease": {
        const id = this.virusIdByIndex(Number(params.index));
        const A = id ? archiveDiseases.get(id) : null;
        if (!A || !A.mutable) return false;
        user.client?.openWindow({ id: `textinput:pandname${this.id}`, kind: "textinput", title: "New name", width: 300, height: 180, data: { ui: "pandemic", action: "name", arg: "text", extra: { machine: this.id, disease: id }, prompt: "Name the disease", maxLength: MAX_NAME_LEN } });
        return false;
      }
      case "create_culture_bottle": {
        if (this.wait) return false;
        const id = this.virusIdByIndex(Number(params.index));
        let A = id ? archiveDiseases.get(id) : null;
        if (!(A instanceof AdvanceDisease) || !A.mutable) {
          user.toChat("<span class='warning'>ERROR: Cannot replicate virus strain.</span>");
          return false;
        }
        A = A.copy();
        const B = world.spawn<GlassContainer>("/obj/item/reagent_containers/glass/bottle", this.getTurf());
        B.name = `${A.name} culture bottle`;
        B.desc = `A small bottle. Contains ${A.agent} culture in synthblood medium.`;
        B.reagents.add("/datum/reagent/blood", 20, { viruses: [A] });
        this.wait = true;
        this.updateIcon();
        const T = this.getTurf();
        logVirus(`A culture bottle was printed for the virus ${A.adminDetails()} at (${T?.x},${T?.y},${T?.z}) by ${user.ckey}/${user.name}`);
        this.addTimer(() => this.resetReplicatorCooldown(), 50);
        return true;
      }
      case "create_vaccine_bottle": {
        if (this.wait) return false;
        const id = String(params.index ?? "");
        const D = archiveDiseases.get(id);
        if (!D) return false;
        const B = world.spawn<GlassContainer>("/obj/item/reagent_containers/glass/bottle", this.getTurf());
        B.name = `${D.name} vaccine bottle`;
        B.reagents.add("/datum/reagent/vaccine", 15, { diseases: [id] });
        this.wait = true;
        this.updateIcon();
        this.addTimer(() => this.resetReplicatorCooldown(), 200);
        return true;
      }
      case "symptom_details": {
        const A = this.virusByIndex(Number(params.index));
        if (!(A instanceof AdvanceDisease)) return false;
        const S = A.symptoms[Number(params.pickedSymptom) - 1];
        if (!S) return false;
        this.mode = SYMPTOM_DETAILS;
        this.selectedSymptom = S;
        return true;
      }
      case "back":
        this.mode = MAIN_SCREEN;
        this.selectedSymptom = null;
        return true;
    }
    return false;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof ReagentContainer && item.isOpenContainer()) {
      if (this.stat & (NOPOWER | BROKEN)) return true;
      if (this.beaker) {
        user.toChat("<span class='warning'>A container is already loaded into the machine!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      user.toChat(`<span class='notice'>You insert ${e(item.name)} into the machine.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }

  /** on_deconstruction() */
  onDeconstruction() {
    this.ejectBeaker();
  }
}

// The rename prompt: AssignName() on the archived strain
registerUI("pandemic", (p, action, params) => {
  const m = world.get(Number(params.machine));
  if (!(m instanceof Pandemic) || !p.mob?.adjacent(m) || action !== "name") return;
  const A = archiveDiseases.get(String(params.disease ?? ""));
  if (!A || !A.mutable) return;
  const name = String(params.text ?? "").replace(/[<>]/g, "").slice(0, MAX_NAME_LEN).trim();
  if (!name) return;
  A.assignName(name);
  log(LogCategory.Game, `${p.ckey} named the virus ${A.getDiseaseId()} "${name}"`);
});

// get_blood_data(): blood drawn from someone carries copies of their diseases and their antibodies
world.events.on("bloodData", (m: Living, data: Record<string, unknown>) => {
  data.viruses = diseasesOf(m).map((D) => D.copy());
  const res = resistancesOf(m);
  if (res.size) data.resistances = [...res];
});

registerType("/obj/machinery/computer/pandemic", Pandemic);

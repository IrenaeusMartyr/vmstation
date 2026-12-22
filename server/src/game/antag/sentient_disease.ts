// The sentient disease (modules/antagonists/disease). A ghost becomes an overmind (/mob/camera/disease) coordinating
// every instance of its advanced disease (/datum/disease/advance/sentient_disease) that has infected a host. All
// instances in a host are kept in step with the overmind's disease template. Samples outside a host keep the stats
// they had when they left it, but infecting a new host gives the new instance the template's current stats. The
// overmind picks patient zero, then follows its hosts, earning adaptation points for its concurrent infections and
// spending them on symptoms and on the cough, sneeze and secrete abilities.
import { stage } from "../events/stage";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Mob, SEE_SELF, SEE_THRU, Stat, type ClickParams } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { NORTHWEST, dirTo, turnDir } from "@vmstation/shared";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { INVISIBILITY_OBSERVER } from "../mobs/observer";
import { registerDiseaseClass, canContractDisease, forceContractDisease, airborneContractDisease, canSpreadAirborneDisease, diseaseAirSpreadWalk, type Disease } from "../disease/disease";
import { AdvanceDisease, Symptom, makeSymptom, archiveDiseases, ADVANCE_CURES } from "../disease/advance";
import { addInfective } from "../disease/infective";
import { REAGENTS } from "../reagents/holder";
import { AntagDatum, registerAntag } from "./antag";
import { Objective } from "./objective";
import { SSshuttle } from "../shuttle/emergency";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { registerEvent } from "../events/events";
import { registerUI } from "../ui";
import { messageAdminsHtml } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, shuffle, displayTimeText } from "../util";
import { mindOf } from "../mind";
import { CooldownAction } from "../action";

const ICON = "icons/mob/actions/actions_minor_antag";
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;
/** COLOR_GREEN_GRAY */
const COLOR_GREEN_GRAY = "#99BB76";

// ---- the disease (disease_disease.dm) ----

/** GLOB.sentient_disease_instances */
export const sentientDiseaseInstances = new Set<SentientDiseaseVirus>();

export class SentientDiseaseVirus extends AdvanceDisease {
  overmind: SentientDisease | null = null;

  constructor(path = "/datum/disease/advance/sentient_disease") {
    super(path, []);
    this.mutable = false;
    sentientDiseaseInstances.add(this);
  }

  override destroy() {
    super.destroy();
    sentientDiseaseInstances.delete(this);
  }

  override removeDisease() {
    this.overmind?.removeInfection(this);
    super.removeDisease();
  }

  /** infect(): a new host gets an up-to-date copy of the template */
  override infect(infectee: Living, makeCopy = true) {
    if (makeCopy && this.overmind && this.overmind.diseaseTemplate !== this) this.overmind.diseaseTemplate.infect(infectee, true);
    else super.infect(infectee, makeCopy);
  }

  override isSame(D: Disease) {
    return D instanceof SentientDiseaseVirus && D.overmind === this.overmind;
  }

  override copy(): SentientDiseaseVirus {
    const D = super.copy() as SentientDiseaseVirus;
    D.overmind = this.overmind;
    return D;
  }

  override afterAdd() {
    this.overmind?.addInfection(this);
  }

  override getDiseaseId(): string {
    return `${this.path}|${this.overmind ? this.overmind.tag : null}`;
  }

  /** GenerateCure(): two cures, from two different tiers past the first five */
  override generateCure() {
    if (this.cures.length) return;
    const notUsed = ADVANCE_CURES.slice(5);
    const take = () => notUsed.splice(Math.floor(Math.random() * notUsed.length), 1)[0];
    this.cures = [pick(take()), pick(take())];
    const name = (p: string) => REAGENTS.get(p)?.name ?? p.split("/").pop()!;
    this.cureText = `${name(this.cures[0])} and ${name(this.cures[1])}`;
  }
}

// ---- the abilities (disease_abilities.dm) ----

/** GLOB.disease_ability_singletons, in order */
const ABILITY_PATHS = [
  "action/cough", "action/sneeze", "action/infect",
  "symptom/mild/cough", "symptom/mild/sneeze",
  "symptom/medium/shedding", "symptom/medium/beard", "symptom/medium/hallucigen", "symptom/medium/choking", "symptom/medium/confusion",
  "symptom/medium/vomit", "symptom/medium/voice_change", "symptom/medium/visionloss", "symptom/medium/deafness", "symptom/powerful/narcolepsy",
  "symptom/medium/fever", "symptom/medium/shivering", "symptom/medium/headache", "symptom/medium/nano_boost", "symptom/medium/nano_destroy",
  "symptom/medium/viraladaptation", "symptom/medium/viralevolution", "symptom/medium/disfiguration", "symptom/medium/polyvitiligo", "symptom/medium/itching",
  "symptom/medium/heal/weight_loss", "symptom/medium/heal/sensory_restoration", "symptom/medium/heal/mind_restoration",
  "symptom/powerful/fire", "symptom/powerful/flesh_eating", "symptom/powerful/genetic_mutation", "symptom/powerful/inorganic_adaptation",
  "symptom/powerful/heal/starlight", "symptom/powerful/heal/oxygen", "symptom/powerful/heal/chem", "symptom/powerful/heal/metabolism",
  "symptom/powerful/heal/dark", "symptom/powerful/heal/water", "symptom/powerful/heal/plasma", "symptom/powerful/heal/radiation",
  "symptom/powerful/heal/coma", "symptom/powerful/youth",
].map((p) => `/datum/disease_ability/${p}`);

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class DiseaseAbility {
  path: string;
  name: string;
  cost: number;
  requiredTotalPoints: number;
  startWith: boolean;
  shortDesc: string;
  longDesc: string;
  statBlock = "";
  thresholdBlock = "";
  category: string;
  symptoms: string[];
  actions: string[];

  constructor(path: string) {
    this.path = path;
    const v = resolvedVars(path);
    this.name = String(v.name ?? "");
    this.cost = Number(v.cost ?? 0);
    this.requiredTotalPoints = Number(v.requiredTotalPoints ?? 0);
    this.startWith = !!v.startWith;
    this.shortDesc = String(v.shortDesc ?? "");
    this.longDesc = String(v.longDesc ?? "");
    this.category = String(v.category ?? "");
    this.symptoms = Array.isArray(v.symptoms) ? (v.symptoms as unknown[]).map(pathOf).filter((p): p is string => !!p) : [];
    this.actions = Array.isArray(v.actions) ? (v.actions as unknown[]).map(pathOf).filter((p): p is string => !!p) : [];
    // New(): the stats of its symptoms, and a single symptom names and describes it
    let stealth = 0, resistance = 0, stageSpeed = 0, transmittable = 0;
    for (const T of this.symptoms) {
      const S = resolvedVars(T);
      stealth += Number(S.stealth ?? 0);
      resistance += Number(S.resistance ?? 0);
      stageSpeed += Number(S.stageSpeed ?? 0);
      transmittable += Number(S.transmittable ?? 0);
      this.thresholdBlock += `<br><br>${String(S.thresholdDesc ?? "")}`;
      this.statBlock = `Resistance: ${resistance}<br>Stealth: ${stealth}<br>Stage Speed: ${stageSpeed}<br>Transmissibility: ${transmittable}<br><br>`;
      if (this.symptoms.length === 1) {
        this.name = String(S.name ?? this.name);
        if (this.shortDesc === "") this.shortDesc = String(S.desc ?? "");
        if (this.longDesc === "") this.longDesc = String(S.desc ?? "");
      }
    }
  }

  canBuy(D: SentientDisease) {
    if (world.time < D.nextAdaptationTime) return false;
    if (!D.unpurchasedAbilities.has(this)) return false;
    return D.points >= this.cost && D.totalPoints >= this.requiredTotalPoints;
  }

  buy(D: SentientDisease, silent = false, triggerCooldown = true) {
    if (!silent) D.toChat(`<span class='notice'>Purchased ${e(this.name)}.</span>`);
    D.points -= this.cost;
    D.unpurchasedAbilities.delete(this);
    if (triggerCooldown) D.adaptCooldown();
    D.purchasedAbilities.add(this);
    for (const SD of [...D.diseaseInstances, D.diseaseTemplate]) {
      if (!this.symptoms.length) continue;
      for (const T of this.symptoms) {
        const S = makeSymptom(T);
        SD.symptoms.push(S);
        if (SD.processing) S.start(SD);
      }
      SD.refresh();
    }
    for (const T of this.actions) {
      const A = new DiseaseCooldownAction(T);
      D.diseaseActions.set(T, A);
      A.grant(D);
    }
  }

  canRefund(D: SentientDisease) {
    if (world.time < D.nextAdaptationTime) return false;
    return D.purchasedAbilities.has(this);
  }

  refund(D: SentientDisease, silent = false, triggerCooldown = true) {
    if (!silent) D.toChat(`<span class='notice'>Refunded ${e(this.name)}.</span>`);
    D.points += this.cost;
    D.unpurchasedAbilities.add(this);
    if (triggerCooldown) D.adaptCooldown();
    D.purchasedAbilities.delete(this);
    for (const SD of [...D.diseaseInstances, D.diseaseTemplate]) {
      if (!this.symptoms.length) continue;
      for (const T of this.symptoms) {
        const S = SD.symptoms.find((s: Symptom) => s.path === T || s.path.startsWith(`${T}/`));
        if (!S) continue;
        SD.symptoms.splice(SD.symptoms.indexOf(S), 1);
        if (SD.processing) S.end(SD);
      }
      SD.refresh();
    }
    for (const T of this.actions) {
      D.diseaseActions.get(T)?.qdel();
      D.diseaseActions.delete(T);
    }
  }
}

/** The ability singletons */
export const DISEASE_ABILITIES: DiseaseAbility[] = [];
function abilities(): DiseaseAbility[] {
  if (!DISEASE_ABILITIES.length) for (const p of ABILITY_PATHS) DISEASE_ABILITIES.push(new DiseaseAbility(p));
  return DISEASE_ABILITIES;
}

/** The cooldown actions: cough, sneeze and secrete infection */
const ACTION_TRIGGERS: Record<string, (D: SentientDisease) => boolean> = {
  // Cough with extra force, spreading the infection two meters even with low transmissibility
  "/datum/action/cooldown/disease_cough": (D) => {
    const L = D.followingHost;
    if (!L) return false;
    if (L.stat !== Stat.Conscious) {
      D.toChat("<span class='warning'>Your host must be conscious to cough.</span>");
      return false;
    }
    D.toChat(`<span class='notice'>You force ${e(L.realName)} to cough.</span>`);
    L.emote("cough");
    // Don't spread germs if they covered their mouth
    if (canSpreadAirborneDisease(L)) D.hosts.get(L)?.spread(2);
    return true;
  },
  // Sneeze with extra force, into everyone in a four meter cone in front of the host
  "/datum/action/cooldown/disease_sneeze": (D) => {
    const L = D.followingHost;
    if (!L) return false;
    if (L.stat !== Stat.Conscious) {
      D.toChat("<span class='warning'>Your host must be conscious to sneeze.</span>");
      return false;
    }
    D.toChat(`<span class='notice'>You force ${e(L.realName)} to sneeze.</span>`);
    L.emote("sneeze");
    if (canSpreadAirborneDisease(L)) {
      const SD = D.hosts.get(L);
      const T = SD?.affectedMob?.getTurf();
      if (SD && T) {
        for (const M of world.mobsInView(SD.affectedMob!, 4)) {
          if (!(M instanceof Living) || M === SD.affectedMob) continue;
          const MT = M.getTurf();
          if (MT && isAFacingB(SD.affectedMob!, M) && diseaseAirSpreadWalk(T, MT)) airborneContractDisease(M, SD, 1);
        }
      }
    }
    return true;
  },
  // Everything touching the host's skin becomes infective for thirty seconds
  "/datum/action/cooldown/disease_infect": (D) => {
    const H = D.followingHost;
    if (!(H instanceof Human)) return false;
    for (const O of H.getEquippedItems()) addInfective(O, D.diseaseTemplate, 300);
    // No shoes? Infect the floor
    if (!H.slots.shoes) {
      const T = H.getTurf();
      if (T && !T.isType("/turf/open/space")) addInfective(T, D.diseaseTemplate, 300);
    }
    // No gloves? Infect whatever they are holding
    if (!H.slots.gloves) for (const O of H.held) if (O) addInfective(O, D.diseaseTemplate, 300);
    return true;
  },
};

/** /datum/action/cooldown/disease_cough, _sneeze and _infect: the cooldown starts when the ability works */
class DiseaseCooldownAction extends CooldownAction {
  constructor(readonly path: string) {
    super();
    const v = resolvedVars(path);
    this.name = String(v.name ?? "");
    this.desc = v.desc ? String(v.desc) : null;
    this.iconIcon = ICON;
    this.buttonIconState = String(v.buttonIconState ?? "");
    this.cooldownTime = Number(v.cooldownTime ?? 0);
  }
  override trigger(): boolean {
    if (!super.trigger() || !(this.owner instanceof SentientDisease)) return false;
    if (!ACTION_TRIGGERS[this.path]?.(this.owner)) return false;
    this.startCooldown();
    return true;
  }
}

/** is_A_facing_B(): B is in the three directions in front of A, and A is standing */
export function isAFacingB(A: Atom, B: Atom): boolean {
  if (A instanceof Living && A.lying) return false;
  const goal = dirTo(A.x, A.y, B.x, B.y);
  return A.dir === goal || turnDir(A.dir, 45) === goal || turnDir(A.dir, -45) === goal;
}

// ---- the overmind (disease_mob.dm) ----

let nextTag = 1;
export class SentientDisease extends Mob {
  override type = "/mob/camera/disease";
  tag = `disease_${nextTag++}`;
  freemove = true;
  freemoveEnd = 0;
  /** freemove_time */
  static readonly FREEMOVE_TIME = 1200;
  freemoveEndTimer: (() => void) | null = null;
  examiningAbility: DiseaseAbility | null = null;
  browserOpen = false;
  followingHost: Living | null = null;
  diseaseInstances: SentientDiseaseVirus[] = [];
  /** affected_mob -> disease instance */
  hosts = new Map<Living, SentientDiseaseVirus>();
  diseaseTemplate!: SentientDiseaseVirus;
  totalPoints = 0;
  points = 0;
  lastMoveTick = 0;
  /** move_delay: between hops from host to host */
  followMoveDelay = 1;
  nextAdaptationTime = 0;
  adaptationCooldown = 1200;
  purchasedAbilities = new Set<DiseaseAbility>();
  unpurchasedAbilities = new Set<DiseaseAbility>();
  /** The cooldown actions its abilities grant, by type */
  diseaseActions = new Map<string, DiseaseCooldownAction>();
  antag: DiseaseAntag | null = null;

  override initialize() {
    super.initialize();
    this.invisibility = INVISIBILITY_OBSERVER;
    this.seeInvisible = INVISIBILITY_OBSERVER;
    this.density = false;
    this.icon = "icons/mob/cameramob";
    this.iconState = "marker";
    this.layer = 3.9;
    this.sight = SEE_SELF | SEE_THRU;
    world.mobs.add(this);
    this.diseaseTemplate = new SentientDiseaseVirus();
    this.diseaseTemplate.overmind = this;
    // Important for everything that uses disease ids
    archiveDiseases.set(this.diseaseTemplate.getDiseaseId(), this.diseaseTemplate);
    this.freemoveEnd = world.time + SentientDisease.FREEMOVE_TIME;
    let cancelled = false;
    this.addTimer(() => {
      if (!cancelled) this.infectRandomPatientZero();
    }, SentientDisease.FREEMOVE_TIME);
    this.freemoveEndTimer = () => (cancelled = true);
  }

  override destroy() {
    this.removeAction("disease_adapt");
    for (const S of sentientDiseaseInstances) if (S.overmind === this) S.overmind = null;
    world.mobs.delete(this);
    super.destroy();
  }

  /** Login() */
  onLogin() {
    if (this.freemove) this.toChat(`<span class='warning'>You have ${displayTimeText(this.freemoveEnd - world.time)} to select your first host. Click on a human to select your host.</span>`);
  }

  override statTabs() {
    const tabs = super.statTabs();
    let status = tabs.find((t) => t.name === "Status");
    if (!status) tabs.push((status = { name: "Status", lines: [] }));
    if (this.freemove) status.lines.push(["Host Selection Time", `${Math.floor((this.freemoveEnd - world.time) / 10)}s`]);
    else {
      status.lines.push(["Adaptation Points", `${this.points}/${this.totalPoints}`]);
      status.lines.push(["Hosts", String(this.diseaseInstances.length)]);
      const adaptReady = this.nextAdaptationTime - world.time;
      if (adaptReady > 0) status.lines.push(["Adaptation Ready", `${Math.round(adaptReady) / 10}s`]);
    }
    return tabs;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (user.isType("/mob/dead/observer")) {
      out.push(`<span class='notice'>${e(this.name)} has ${this.points}/${this.totalPoints} adaptation points.</span>`);
      out.push(`<span class='notice'>${e(this.name)} has the following unlocked:</span>`);
      for (const A of this.purchasedAbilities) out.push(`<span class='notice'>${e(A.name)}</span>`);
    }
    return out;
  }

  override say() {}

  /** Move(): free movement until patient zero, then moving cycles between hosts */
  override relayMove(dir: number) {
    if (this.freemove) {
      const dest = this.getTurf()?.getStep(dir);
      if (dest) this.forceMove(dest);
      return;
    }
    if (world.time > this.lastMoveTick + this.followMoveDelay) {
      this.followNext(!!(dir & NORTHWEST));
      this.lastMoveTick = world.time;
    }
  }

  /** Hear(): everything is understood, and a host's words come with a link to follow them */
  override hear(speaker: Atom, html: string, raw: string, language: string | null, radio: string | null) {
    const source = (speaker as Atom & { source?: Atom }).source ?? speaker;
    const link = source instanceof Living && this.hosts.has(source) ? `<a href='#' data-action='ui' data-ui='disease' data-act='follow' data-id='${source.id}'>(F)</a>` : "";
    void raw;
    void language;
    void radio;
    this.toChat(`${link} ${html}`);
  }

  /** pick_name(): anything but the name of a well-known disease */
  pickName() {
    this.client?.openWindow({ id: "textinput:diseasename", kind: "textinput", title: "Select Name", width: 320, height: 180, data: { ui: "disease", action: "name", arg: "text", extra: {}, prompt: "Select a name for your disease", maxLength: MAX_NAME_LEN } });
  }
  setName(input: string) {
    if (!input) input = "Sentient Virus";
    else if (takenNames().has(input)) {
      this.toChat("<span class='warning'>You cannot use the name of such a well-known disease!</span>");
      this.pickName();
      return;
    }
    this.realName = `${input} (Sentient Disease)`;
    this.name = this.realName;
    this.diseaseTemplate.assignName(input);
    if (this.antag) this.antag.diseaseName = input;
  }

  /** infect_random_patient_zero(): out of time, someone on the station gets it, preferably someone not AFK */
  infectRandomPatientZero(delOnFail = true) {
    if (!this.freemove) return false;
    const possible: Human[] = [];
    const afk: Human[] = [];
    for (const H of world.mobs) {
      if (!(H instanceof Human)) continue;
      const T = H.getTurf();
      if (H.stat !== Stat.Dead && T && world.levelsWithTrait("station").some((l) => l.z === T.z) && canContractDisease(H, this.diseaseTemplate)) {
        if (H.client && !H.client.isAfk()) possible.push(H);
        else afk.push(H);
      }
    }
    const order = [...shuffle(possible), ...shuffle(afk)];
    for (const target of order) if (this.forceInfect(target)) return true;
    if (delOnFail) {
      this.toChat("<span class='userdanger'>No hosts were available for your disease to infect.</span>");
      this.qdel();
    }
    return false;
  }

  forceInfect(L: Living): boolean {
    const V = this.diseaseTemplate.copy();
    const result = forceContractDisease(L, V, false);
    if (result && this.freemove) this.endFreemove();
    return result;
  }

  endFreemove() {
    if (!this.freemove) return;
    this.freemove = false;
    this.addAction({ id: "disease_adapt", name: "Adaptation Menu", icon: ICON, state: "disease_menu", use: () => this.adaptationMenu() });
    for (const A of abilities()) {
      this.unpurchasedAbilities.add(A);
      if (A.startWith && A.canBuy(this)) A.buy(this, true, false);
    }
    this.freemoveEndTimer?.();
    this.freemoveEndTimer = null;
    this.sight = SEE_SELF;
  }

  addInfection(V: SentientDiseaseVirus) {
    this.diseaseInstances.push(V);
    this.hosts.set(V.affectedMob!, V);
    this.totalPoints = Math.max(this.totalPoints, this.diseaseInstances.length);
    this.points += 1;
    V.affectedMob!.updateHud();
    this.toChat(`<span class='notice'>A new host, <b>${e(V.affectedMob!.realName)}</b>, has been infected.</span>`);
    if (!this.followingHost) this.setFollowing(V.affectedMob);
    this.refreshAdaptationMenu();
  }

  removeInfection(V: SentientDiseaseVirus) {
    const M = V.affectedMob;
    if (this.destroyed) {
      this.diseaseInstances = this.diseaseInstances.filter((d) => d !== V);
      if (M) this.hosts.delete(M);
      return;
    }
    if (M) this.toChat(`<span class='notice'>One of your hosts, <b>${e(M.realName)}</b>, has been purged of your infection.</span>`);
    if (M && this.followingHost === M) this.followNext();
    this.diseaseInstances = this.diseaseInstances.filter((d) => d !== V);
    if (M) this.hosts.delete(M);
    if (!this.diseaseInstances.length) {
      this.toChat("<span class='userdanger'>The last of your infection has disappeared.</span>");
      this.setFollowing(null);
      this.qdel();
      return;
    }
    this.refreshAdaptationMenu();
  }

  setFollowing(L: Living | null) {
    this.followingHost = L;
    this.followMob();
  }

  followNext(reverse = false) {
    const list = [...this.hosts.keys()];
    const index = this.followingHost ? list.indexOf(this.followingHost) : -1;
    if (index < 0) return;
    const next = reverse ? (index === 0 ? list.length - 1 : index - 1) : index === list.length - 1 ? 0 : index + 1;
    this.setFollowing(list[next]);
  }

  /** follow_mob(): on COMSIG_MOVABLE_MOVED of the followed host */
  followMob() {
    const T = this.followingHost?.getTurf();
    if (T && T !== this.loc) this.forceMove(T);
  }

  /** DblClickOn(): a host is followed */
  override dblClickOn(A: Atom, params: ClickParams) {
    if (A instanceof Living && this.hosts.has(A)) this.setFollowing(A);
    else super.dblClickOn(A, params);
  }

  /** ClickOn(): while free to move, a human can be picked as the first host */
  override clickOn(A: Atom, params: ClickParams) {
    if (this.freemove && A instanceof Human) {
      this.client?.openWindow({ id: "alert:diseasehost", kind: "alert", title: "Select Host", width: 360, height: 150, data: { message: `Select ${e(A.name)} as your initial host?`, buttons: ["Yes", "No"], ui: "disease", action: "host", arg: "answer", extra: { id: A.id } } });
      return;
    }
    super.clickOn(A, params);
  }

  adaptCooldown() {
    this.toChat(`<span class='notice'>You have altered your genetic structure. You will be unable to adapt again for ${displayTimeText(this.adaptationCooldown)}.</span>`);
    this.nextAdaptationTime = world.time + this.adaptationCooldown;
    this.addTimer(() => this.notifyAdaptReady(), this.adaptationCooldown);
  }

  notifyAdaptReady() {
    this.toChat("<span class='notice'>You are now ready to adapt again.</span>");
    this.refreshAdaptationMenu();
  }

  refreshAdaptationMenu() {
    if (this.browserOpen) this.adaptationMenu();
  }

  adaptationMenu() {
    const DT = this.diseaseTemplate;
    if (!DT) return;
    const link = (act: string, p: Record<string, unknown>, label: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let dat = "";
    if (this.examiningAbility) {
      const A = this.examiningAbility;
      dat += `${link("main_menu", {}, "Back")}<br><h1>${e(A.name)}</h1>${A.statBlock}${A.longDesc}${A.thresholdBlock}`;
    } else {
      dat += `<h1>Disease Statistics</h1><br>Resistance: ${DT.totalResistance()}<br>Stealth: ${DT.totalStealth()}<br>Stage Speed: ${DT.totalStageSpeed()}<br>Transmissibility: ${DT.totalTransmittable()}<hr>Cure: ${e(DT.cureText)}`;
      dat += `<hr><h1>Adaptations</h1>Points: ${this.points} / ${this.totalPoints}<table border=1><tr><td>Cost</td><td></td><td>Unlock</td><td width='180px'>Name</td><td>Type</td><td>Description</td></tr>`;
      abilities().forEach((A, i) => {
        let purchase: string;
        if (this.unpurchasedAbilities.has(A)) purchase = A.canBuy(this) ? link("buy_ability", { i }, "Purchase") : "<span class='linkOff'>Purchase</span>";
        else purchase = A.canRefund(this) ? link("refund_ability", { i }, "Refund") : "<span class='linkOff'>Refund</span>";
        dat += `<tr><td>${A.cost}</td><td>${purchase}</td><td>${A.requiredTotalPoints}</td><td>${link("examine_ability", { i }, e(A.name))}</td><td>${e(A.category)}</td><td>${A.shortDesc}</td></tr>`;
      });
      dat += "</table><br>Infect many hosts at once to gain adaptation points.<hr><h1>Infected Hosts</h1>";
      for (const L of this.hosts.keys()) dat += `<br>${link("follow_instance", { id: L.id }, e(L.realName))}`;
    }
    this.client?.openWindow({ id: "disease:menu", kind: "browse", title: "Adaptation Menu", width: 1000, height: 770, data: { html: dat } });
    this.browserOpen = true;
  }

  /** Topic() */
  menuAct(action: string, params: Record<string, unknown>) {
    const A = abilities()[Number(params.i)];
    switch (action) {
      case "follow_instance": {
        const L = [...this.hosts.keys()].find((h) => h.id === Number(params.id));
        if (L) this.setFollowing(L);
        break;
      }
      case "buy_ability":
        if (!A || !this.unpurchasedAbilities.has(A)) return;
        if (A.canBuy(this)) A.buy(this);
        this.adaptationMenu();
        break;
      case "refund_ability":
        if (!A || !this.purchasedAbilities.has(A)) return;
        if (A.canRefund(this)) A.refund(this);
        this.adaptationMenu();
        break;
      case "examine_ability":
        if (!A) return;
        this.examiningAbility = A;
        this.adaptationMenu();
        break;
      case "main_menu":
        this.examiningAbility = null;
        this.adaptationMenu();
        break;
    }
  }

  /** DATA_HUD_SENTIENT_DISEASE: its hosts are marked */
  diseaseHudFor(target: Atom): Overlay | null {
    if (!(target instanceof Living) || !this.hosts.has(target)) return null;
    return { icon: "icons/mob/hud", state: "virus_infected", layer: 3.9, color: COLOR_GREEN_GRAY, alpha: 200 };
  }
}

/** pick_name()'s taken names: every other disease's name */
let TAKEN: Set<string> | null = null;
function takenNames(): Set<string> {
  if (!TAKEN) {
    TAKEN = new Set(["Unknown"]);
    for (const T of subtypesOf("/datum/disease")) if (T !== "/datum/disease/advance") TAKEN.add(String(resolvedVars(T).name ?? ""));
  }
  return TAKEN;
}

registerUI("disease", (p, action, params) => {
  const D = p.mob;
  if (!(D instanceof SentientDisease)) return;
  if (action === "follow") {
    const t = world.get(Number(params.id));
    if (t instanceof Living && D.hosts.has(t)) D.setFollowing(t);
  } else if (action === "name") D.setName(String(params.text ?? "").replace(/[<>]/g, "").slice(0, MAX_NAME_LEN).trim());
  else if (action === "host") {
    if (params.answer !== "Yes" || !D.freemove) return;
    const H = world.get(Number(params.id));
    if (!(H instanceof Human) || H.destroyed || !D.forceInfect(H)) D.toChat(`<span class='warning'>${H ? e(H.name) : "Host"} cannot be infected.</span>`);
  } else D.menuAct(action, params);
});
world.events.on("uiClosed", (p: { mob: Mob | null }, id: string) => {
  if (id === "disease:menu" && p.mob instanceof SentientDisease) p.mob.browserOpen = false;
});
// The camera rides along with the host it follows
world.events.on("mobMoved", (m: Mob) => {
  for (const D of sentientDiseaseOverminds()) if (D.followingHost === m) D.followMob();
});

function sentientDiseaseOverminds(): SentientDisease[] {
  return [...world.instancesOf(SentientDisease)].filter((m) => !m.destroyed);
}

// ---- the antagonist (disease_datum.dm) ----

export class DiseaseInfectObjective extends Objective {
  override explanationText = "Survive and infect as many people as possible.";
  override checkCompletion(): boolean {
    const D = this.owner?.current;
    if (!(D instanceof SentientDisease)) return false;
    // It should not exist without hosts, but better safe than sorry
    return !D.destroyed && D.hosts.size > 0;
  }
}
export class DiseaseInfectCentcomObjective extends Objective {
  override explanationText = "Ensure that at least one infected host escapes on the shuttle or an escape pod.";
  override checkCompletion(): boolean {
    const D = this.owner?.current;
    if (!(D instanceof SentientDisease) || D.destroyed) return false;
    for (const L of D.hosts.keys()) {
      const T = L.getTurf();
      if (SSshuttle.escaped(L) || T?.area.isType("/area/centcom") || T?.area.isType("/area/syndicate_mothership")) return true;
    }
    return false;
  }
}

export class DiseaseAntag extends AntagDatum {
  override type = "/datum/antagonist/disease";
  override name = "Sentient Disease";
  diseaseName = "";
  overmind: SentientDisease | null;
  /** The traitor panel's prototype has no overmind */
  constructor(overmind: SentientDisease | null = null) {
    super();
    this.overmind = overmind;
    if (overmind) overmind.antag = this;
  }
  override onGain() {
    if (this.owner) {
      this.owner.specialRole = "Sentient Disease";
      this.owner.assignedRole = "Sentient Disease";
    }
    this.objectives.push(new DiseaseInfectObjective(this.owner), new DiseaseInfectCentcomObjective(this.owner));
    super.onGain();
  }
  override greet() {
    const D = this.overmind;
    D?.toChat("<span class='notice'>You are the Sentient Disease!</span>");
    D?.toChat("<span class='notice'>Infect members of the crew to gain adaptation points, and spread your infection further.</span>");
    this.objectives.forEach((o, i) => D?.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanationText)}`));
  }
  override roundendReport(): string {
    const result: string[] = [`<b>Disease name:</b> ${e(this.diseaseName)}`, `<b>${e(this.overmind?.realName ?? "?")}</b> (${e(this.userkey ?? "?")})`];
    let win = true;
    let objectivesText = "";
    this.objectives.forEach((o, i) => {
      if (o.checkCompletion()) objectivesText += `<br><b>Objective #${i + 1}</b>: ${e(o.explanationText)} <span class='greentext' style='color:#3a3'>Success!</span>`;
      else {
        objectivesText += `<br><b>Objective #${i + 1}</b>: ${e(o.explanationText)} <span class='redtext' style='color:#d33'>Fail.</span>`;
        win = false;
      }
    });
    result.push(objectivesText);
    result.push(win ? "<span class='greentext' style='color:#3a3'>The sentient disease was successful!</span>" : "<span class='redtext' style='color:#d33'>The sentient disease has failed!</span>");
    const D = this.overmind;
    if (D) {
      result.push(`<b>${e(this.diseaseName)} completed the round with ${D.hosts.size} infected hosts, and reached a maximum of ${D.totalPoints} concurrent infections.</b>`);
      result.push(`<b>${e(this.diseaseName)} completed the round with the following adaptations:</b>`);
      result.push([...D.purchasedAbilities].map((A) => e(A.name)).join(", "));
    }
    return result.join("<br>");
  }
}

/** mind_initialize(): the overmind is always the antagonist */
export function makeSentientDiseaseAntag(D: SentientDisease): DiseaseAntag | null {
  const A = mindOf(D).addAntagDatum(new DiseaseAntag(D));
  D.onLogin();
  return A;
}

// ---- the round event (disease_event.dm) ----

/** SSmapping.get_station_center() */
function stationCenter() {
  const lvl = world.level(world.stationZ);
  const floors = stage()?.floors();
  if (floors?.length) return pick(floors);
  return world.turfAt(Math.round((lvl?.width ?? 255) * 0.5), Math.round((lvl?.height ?? 255) * 0.5), world.stationZ);
}

class SentientDiseaseEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/sentient_disease";
  override roleName = "sentient disease";

  protected override async spawnRole(): Promise<SpawnStatus> {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pickNTake(candidates)!;
    const virus = world.spawn<SentientDisease>("/mob/camera/disease", stationCenter());
    selected.setMob(virus);
    makeSentientDiseaseAntag(virus);
    virus.pickName();
    messageAdminsHtml(`${e(selected.userkey)} has been made into a sentient disease by an event.`);
    log(LogCategory.Game, `${selected.userkey} was spawned as a sentient disease by an event.`);
    this.spawnedMobs.push(virus);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "sentient_disease", name: "Spawn Sentient Disease", path: "/datum/round_event_control/sentient_disease", fallbackWeight: 7, maxOccurrences: 1, minPlayers: 5, event: SentientDiseaseEvent });

registerType("/mob/camera/disease", SentientDisease);
registerDiseaseClass("/datum/disease/advance/sentient_disease", SentientDiseaseVirus as unknown as new (path?: string) => Disease);
registerAntag(DiseaseAntag);

// More random events from modules/events: camera failure, processor overload, mice migration, spontaneous
// appendicitis, spontaneous brain trauma, fake virus, disease outbreak, high priority bounty, wormholes, the five
// anomalies, clogged vents (normal, threatening, catastrophic, beer, plasma decontamination), grey tide and
// random human-level intelligence. Plus SSminor_mapping's roundstart mice.
import { here, playersHere, stage } from "./stage";
import { stationName, commandName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Area } from "../../engine/area";
import { theStationAreas } from "../../engine/area";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { priorityAnnounce, messageAdmins } from "../announce";
import { registerEvent } from "./events";
import { GhostRole, RoundEvent, SpawnStatus } from "./round_event";
import { SSticker } from "../ticker";
import { Camera } from "../machinery/camera";
import { Processor } from "../machinery/telecomms";
import { Light } from "../machinery/lights";
import { Airlock } from "../machinery/airlock";
import { DoorTimer } from "../machinery/station";
import { HOLOGRAM_1 } from "../../engine/atom";
import { Closet } from "../objects/closets";
import { Scrubber } from "../atmos/unary_devices";
import { airOf } from "../atmos/air";
import { Cable } from "../power/power";
import { Human } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { getOrgan } from "../medical/organs";
import { gainTraumaType, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_SURGERY, TRAUMA_RESILIENCE_LOBOTOMY, TRAUMA_RESILIENCE_MAGIC } from "../medical/traumas";
import { defineStatus, applyStatus } from "../status_effects";
import { diseasesOf, cure, makeDisease, forceContractDisease, type Disease } from "../disease/disease";
import { AdvanceDisease, AdvanceRandom } from "../disease/advance";
import { getDNA, hasDNA } from "../genetics/dna";
import { randomBounty, tryAddBounty } from "../cargo/bounties";
import { explosion } from "../explosion";
import { spawnAnomaly } from "../effects/anomalies";
import { Portal } from "../effects/portals";
import { Effect } from "../effects/effects";
import { DeconSmokeSpread } from "../effects/smoke";
import { doTeleport, TELEPORT_CHANNEL_WORMHOLE } from "../effects/teleport";
import { Mecha } from "../mecha/mecha";
import { Reagents, randomReagentId } from "../reagents/holder";
import { FoamSpread } from "../effects/foam";
import { SpecialRole } from "../antag/roles";
import { log, LogCategory } from "../../log";
import { englishList, pick, pickNTake, prob, rand, shuffle } from "../util";

const stationLevel = (t: Atom | null) => !!t && (stage()?.has(t) ?? world.levelsWithTrait("station").some((l) => l.z === t.z));

// ---- camera failure ----
class CameraFailure extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/camera_failure";
  override start() {
    let iterations = 1;
    const cameras = here(world.instancesOf(Camera));
    while (prob(Math.floor(100 / iterations))) {
      const C = pickNTake(cameras);
      if (!C) break;
      if (!C.network.includes("ss13")) continue;
      if (C.status) C.toggleCam(null, false);
      iterations *= 2.5;
    }
  }
}
registerEvent({ id: "camera_failure", name: "Camera Failure", path: "/datum/round_event_control/camera_failure", fallbackWeight: 100, event: CameraFailure });

// ---- processor overload ----
class ProcessorOverload extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/processor_overload";
  override announce(fake: boolean) {
    const alert = pick(["Exospheric bubble inbound. Processor overload is likely. Please contact you*%xp25)`6cq-BZZT", "Exospheric bubble inbound. Processor overload is likel*1eta;c5;'1v¬-BZZZT", "Exospheric bubble inbound. Processor ov#MCi46:5.;@63-BZZZZT", "Exospheric bubble inbo'Fz\\k55_@-BZZZZZT", "Exospheri:%£ QCbyj^j</.3-BZZZZZZT", "!!hy%;f3l7e,<$^-BZZZZZZZT"]);
    // AIs are always aware of processor overload
    for (const A of here(world.mobs)) if (A.isType("/mob/living/silicon/ai")) A.toChat(`<br><span class='warning'><b>${e(alert)}</b></span><br>`);
    // Announce most of the time, but leave a little gap so people don't know whether it's, say, a tesla zapping
    // tcomms, or some selective modification of the tcomms bus
    if (prob(80) || fake) priorityAnnounce(alert, "", "sound/ai/attention");
  }
  override start() {
    for (const P of here(world.instancesOf(Processor))) {
      if (prob(10)) {
        this.announceToGhosts(P);
        // Damage the surrounding area to indicate that it popped
        explosion(P.getTurf(), 0, 0, 2);
        // Only a level 1 explosion actually damages the machine at all
        P.exAct(1);
      } else P.empAct(1);
    }
  }
}
registerEvent({ id: "processor_overload", name: "Processor Overload", path: "/datum/round_event_control/processor_overload", fallbackWeight: 15, event: ProcessorOverload });

// ---- mice ----
/** find_exposed_wires(): plating with cable on it, on the station */
function exposedWires(): Turf[] {
  const out = new Set<Turf>();
  for (const c of world.instancesOf(Cable)) {
    const t = c.getTurf();
    if (t && stationLevel(t) && t.isType("/turf/open/floor/plating") && !t.density && !t.contents.some((x) => x.density)) out.add(t);
  }
  return shuffle([...out]);
}
/** environment_is_safe(), roughly: breathable pressure */
function safeFor(t: Turf) {
  const air = airOf(t);
  if (!air) return false;
  const kpa = air.pressure();
  return kpa > 50 && kpa < 300 && air.temperature > 260 && air.temperature < 360;
}
/** SSminor_mapping.trigger_migration() */
export function triggerMigration(numMice = 10) {
  const wires = exposedWires();
  while (numMice > 0 && wires.length) {
    const t = wires.pop()!;
    if (!safeFor(t)) continue;
    world.spawn("/mob/living/simple_animal/mouse", t);
    numMice--;
  }
}
/** mice_roundstart config: 10 */
world.events.on("roundStart", () => triggerMigration(10));
class MiceMigration extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/mice_migration";
  minimumMice = 5;
  maximumMice = 15;
  override announce() {
    const cause = pick(["space-winter", "budget-cuts", "Ragnarok", "space being cold", "[REDACTED]", "climate change", "bad luck"]);
    const plural = pick(["a number of", "a horde of", "a pack of", "a swarm of", "a whoop of", `not more than ${this.maximumMice}`]);
    const name = pick(["rodents", "mice", "squeaking things", "wire eating mammals", "[REDACTED]", "energy draining parasites"]);
    const movement = pick(["migrated", "swarmed", "stampeded", "descended"]);
    const location = pick(["maintenance tunnels", "maintenance areas", "[REDACTED]", "place with all those juicy wires"]);
    priorityAnnounce(`Due to ${cause}, ${plural} ${name} have ${movement} into the ${location}.`, "Migration Alert", "sound/effects/mousesqueek");
  }
  override start() {
    triggerMigration(rand(this.minimumMice, this.maximumMice));
  }
}
registerEvent({ id: "mice_migration", name: "Mice Migration", path: "/datum/round_event_control/mice_migration", fallbackWeight: 10, event: MiceMigration });

// ---- illnesses ----
/** Living humans with a client, shuffled */
const livingCrew = () => shuffle(here(world.mobs).filter((m): m is Human => m instanceof Human && !!m.client && m.stat !== Stat.Dead));

class SpontaneousAppendicitis extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spontaneous_appendicitis";
  override start() {
    for (const H of livingCrew()) {
      // Don't give the disease to someone who lacks it, only for it to be auto-cured
      if (!getOrgan(H, "appendix")) continue;
      if (!H.mobBiotypes.includes("organic")) continue;
      // Don't infect someone that already has appendicitis
      if (diseasesOf(H).some((D) => D.path === "/datum/disease/appendicitis")) continue;
      forceContractDisease(H, makeDisease("/datum/disease/appendicitis"), false);
      this.announceToGhosts(H);
      break;
    }
  }
}
registerEvent({ id: "spontaneous_appendicitis", name: "Spontaneous Appendicitis", path: "/datum/round_event_control/spontaneous_appendicitis", fallbackWeight: 20, event: SpontaneousAppendicitis });
// Cutting the appendix out cures it
world.events.on("diseaseTick", (m: Atom) => {
  if (m instanceof Human && diseasesOf(m).some((i) => i.def.id === "appendicitis") && !getOrgan(m, "appendix")) cure(m, "appendicitis");
});

/** pick() with weights */
function weighted<T>(entries: [T, number][]): T {
  let r = Math.random() * entries.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of entries) if ((r -= w) <= 0) return v;
  return entries[entries.length - 1][0];
}
class BrainTraumaEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/brain_trauma";
  override start() {
    for (const H of livingCrew()) {
      // If only I had a brain
      if (!getOrgan(H, "brain")) continue;
      this.traumatize(H);
      this.announceToGhosts(H);
      break;
    }
  }
  private traumatize(H: Human) {
    const resistance = weighted([[TRAUMA_RESILIENCE_BASIC, 50], [TRAUMA_RESILIENCE_SURGERY, 30], [TRAUMA_RESILIENCE_LOBOTOMY, 15], [TRAUMA_RESILIENCE_MAGIC, 5]]);
    const traumaType = weighted([["/datum/brain_trauma/mild", 60], ["/datum/brain_trauma/severe", 30], ["/datum/brain_trauma/special", 10]]);
    gainTraumaType(H, traumaType, resistance);
  }
}
registerEvent({ id: "brain_trauma", name: "Spontaneous Brain Trauma", path: "/datum/round_event_control/brain_trauma", fallbackWeight: 10, event: BrainTraumaEvent });

/** STATUS_EFFECT_FAKE_VIRUS: three minutes of imagined symptoms */
defineStatus({
  id: "fake_virus",
  duration: 1800,
  tickInterval: 1,
  statusType: "replace",
  apply: (s) => void (s.data.stage = 0),
  tick: (s) => {
    const m = s.owner;
    const stage = Number(s.data.stage ?? 0);
    let msg = "", emote = "";
    if (stage <= 300) {
      if (prob(1)) msg = pick([`<span class='warning'>${pick(["Your head hurts.", "Your head pounds."])}</span>`, `<span class='warning'>${pick(["You're having difficulty breathing.", "Your breathing becomes heavy."])}</span>`, `<span class='warning'>${pick(["You feel dizzy.", "Your head spins."])}</span>`, `<span class='warning'>${pick(["You swallow excess mucus.", "You lightly cough."])}</span>`, `<span class='warning'>${pick(["Your head hurts.", "Your mind blanks for a moment."])}</span>`, `<span class='warning'>${pick(["Your throat hurts.", "You clear your throat."])}</span>`]);
    } else if (stage <= 600) {
      if (prob(2)) msg = pick([`<span class='warning'>${pick(["Your head hurts a lot.", "Your head pounds incessantly."])}</span>`, `<span class='warning'>${pick(["Your windpipe feels like a straw.", "Your breathing becomes tremendously difficult."])}</span>`, `<span class='warning'>You feel very ${pick(["dizzy", "woozy", "faint"])}.</span>`, `<span class='warning'>${pick(["You hear a ringing in your ear.", "Your ears pop."])}</span>`, "<span class='warning'>You nod off for a moment.</span>"]);
    } else if (prob(3)) {
      if (prob(50)) msg = pick([`<span class='userdanger'>${pick(["Your head hurts!", "You feel a burning knife inside your brain!", "A wave of pain fills your head!"])}</span>`, `<span class='userdanger'>${pick(["Your lungs hurt!", "It hurts to breathe!"])}</span>`, `<span class='warning'>${pick(["You feel nauseated.", "You feel like you're going to throw up!"])}</span>`]);
      else emote = pick(["cough", "sniff", "sneeze"]);
    }
    if (emote) m.emote(emote, false);
    else if (msg) m.toChat(msg);
    s.data.stage = stage + 1;
  },
});
class FakeVirus extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/fake_virus";
  override start() {
    const victims: Human[] = [];
    for (const p of shuffle(playersHere(world.players))) {
      const H = p.mob;
      if (!(H instanceof Human) || !H.client || H.stat === Stat.Dead || H.inCritical()) continue;
      victims.push(H);
    }
    // First the hard status effect victims: 1-3 people, or fewer if there aren't that many candidates
    let defactoMin = Math.min(3, victims.length);
    if (defactoMin) {
      for (let i = 1; i <= rand(1, defactoMin); i++) {
        const hypochondriac = pick(victims);
        applyStatus(hypochondriac, "fake_virus");
        victims.splice(victims.indexOf(hypochondriac), 1);
        this.announceToGhosts(hypochondriac);
      }
    }
    // Then the light one-message victims, who simply cough or whatever once
    defactoMin = Math.min(5, victims.length);
    if (defactoMin) {
      for (let i = 1; i <= rand(1, defactoMin); i++) {
        const onecoughman = pick(victims);
        // A slightly randomized delay, so there aren't multiple people coughing at the exact same time
        const delay = rand(30, 150);
        // 1/4 odds to get a spooky message instead of coughing out loud
        if (prob(25)) onecoughman.addTimer(() => onecoughman.toChat(`<span class='warning'>${pick(["Your head hurts.", "Your head pounds."])}</span>`), delay);
        else onecoughman.addTimer(() => onecoughman.emote(pick(["cough", "sniff", "sneeze"])), delay);
        victims.splice(victims.indexOf(onecoughman), 1);
      }
    }
  }
}
registerEvent({ id: "fake_virus", name: "Fake Virus", path: "/datum/round_event_control/fake_virus", fallbackWeight: 20, event: FakeVirus });

class DiseaseOutbreak extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/disease_outbreak";
  virusType: string | null = null;
  maxSeverity = 3;
  override setup() {
    this.announceWhen = rand(15, 30);
  }
  override announce() {
    priorityAnnounce(`Confirmed outbreak of level 7 viral biohazard aboard ${stationName()}. All personnel must contain the outbreak.`, "Biohazard Alert", "sound/ai/outbreak7");
  }
  override start() {
    // 3 symptoms at 20 minutes (the control's earliest start), plus 1 per 10 minutes
    const roundDs = (world.time - SSticker.roundStartTime);
    this.maxSeverity = 3 + Math.max(Math.floor((roundDs - Number(resolvedVars("/datum/round_event_control/disease_outbreak").earliestStart)) / 6000), 0);
    const advancedVirus = prob(20 + 10 * this.maxSeverity);
    if (!this.virusType && !advancedVirus) this.virusType = pick(["/datum/disease/dnaspread", "/datum/disease/advance/flu", "/datum/disease/advance/cold", "/datum/disease/brainrot", "/datum/disease/magnitis"]);
    for (const H of shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && m.stat !== Stat.Dead))) {
      const T = H.getTurf();
      if (!T || !stationLevel(T) || !H.client) continue;
      // Don't pick someone who's virus immune, only for it to not do anything
      if (H.hasTrait(Trait.VirusImmune)) continue;
      // Don't infect someone that already has a disease
      if (diseasesOf(H).length) continue;
      let D: Disease;
      if (!advancedVirus) {
        if (this.virusType === "/datum/disease/dnaspread") {
          // Dnaspread needs strain_data set to work. A blindness disease would be the worst
          if (!hasDNA(H) || H.hasTrait(Trait.Blind)) continue;
          D = makeDisease(this.virusType);
          D.strainData.name = H.realName;
          D.strainData.UI = getDNA(H).uniIdentity;
          D.strainData.SE = new Map(getDNA(H).mutationIndex);
        } else D = makeDisease(this.virusType!);
      } else D = new AdvanceRandom("/datum/disease/advance/random", this.maxSeverity, this.maxSeverity);
      D.carrier = true;
      forceContractDisease(H, D, false);
      if (advancedVirus && D instanceof AdvanceDisease) {
        const nameSymptoms = D.symptoms.map((S) => S.name);
        messageAdmins(`An event has triggered a random advanced virus outbreak on ${H.userkey ?? H.name}! It has these symptoms: ${englishList(nameSymptoms)}`);
        log(LogCategory.Game, `An event has triggered a random advanced virus outbreak on ${H.userkey}! It has these symptoms: ${englishList(nameSymptoms)}`);
      }
      break;
    }
  }
}
registerEvent({ id: "disease_outbreak", name: "Disease Outbreak", path: "/datum/round_event_control/disease_outbreak", fallbackWeight: 5, event: DiseaseOutbreak });
/**
 * The admins' virus outbreak secret: a new disease_outbreak of its own, outside the event's control, so it counts
 * for nothing and no ghost is told. A chosen virus is spread in place of the random one
 */
export function adminDiseaseOutbreak(virusType: string | null): RoundEvent {
  const E = new DiseaseOutbreak();
  E.control = { name: "Disease Outbreak", alertObservers: false };
  E.virusType = virusType;
  E.run();
  return E;
}

// ---- high priority bounty ----
class HighPriorityBounty extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/high_priority_bounty";
  override announce() {
    priorityAnnounce("Central Command has issued a high-priority cargo bounty. Details have been sent to all bounty consoles.", "Nanotrasen Bounty Program", "sound/ai/attention");
  }
  override start() {
    for (let attempts = 0; attempts < 50; ++attempts) {
      const B = randomBounty();
      B.markHighPriority(3);
      if (tryAddBounty(B)) break;
    }
  }
}
registerEvent({ id: "high_priority_bounty", name: "High Priority Bounty", path: "/datum/round_event_control/high_priority_bounty", fallbackWeight: 20, event: HighPriorityBounty });

// ---- wormholes ----
/** GLOB.all_wormholes */
const wormholes = new Set<Wormhole>();
/** /obj/effect/portal/wormhole: each sends you beside another, picked at random */
export class Wormhole extends Portal {
  override type = "/obj/effect/portal/wormhole";
  override mechSized = true;

  override initialize() {
    super.initialize();
    wormholes.add(this);
    this.hardlinked = false;
  }

  override teleport(M: Movable): boolean {
    // Sparks don't teleport
    if (M instanceof Effect) return false;
    if (M.anchored && !(M instanceof Mecha && this.mechSized)) return false;
    const P = wormholes.size ? pick([...wormholes]) : null;
    if (P && P.loc?.isTurf()) this.hardTarget = P.loc as Turf;
    if (!this.hardTarget) return false;
    // You will appear adjacent to the beacon
    return doTeleport(M, this.hardTarget, { precision: 1, channel: TELEPORT_CHANNEL_WORMHOLE });
  }

  override destroy() {
    super.destroy();
    wormholes.delete(this);
  }
}
registerType("/obj/effect/portal/wormhole", Wormhole);
class Wormholes extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wormholes";
  pickTurfs: Turf[] = [];
  wormholes: Wormhole[] = [];
  shiftFrequency = 3;
  numberOfWormholes = 400;
  override setup() {
    this.announceWhen = rand(0, 20);
    this.endWhen = rand(40, 80);
  }
  override start() {
    const floors = stage()?.floors();
    // A ship has a fraction of the station's floor
    if (floors) {
      this.pickTurfs = floors;
      this.numberOfWormholes = Math.min(this.numberOfWormholes, Math.ceil(floors.length / 25));
    } else for (const l of world.levelsWithTrait("station")) for (const T of l.turfs) if (T?.isType("/turf/open/floor")) this.pickTurfs.push(T);
    if (!this.pickTurfs.length) return;
    for (let i = 1; i <= this.numberOfWormholes; i++) this.wormholes.push(world.spawn<Wormhole>("/obj/effect/portal/wormhole", pick(this.pickTurfs)));
  }
  override announce() {
    priorityAnnounce("Space-time anomalies detected on the station. There is no additional data.", "Anomaly Alert", "sound/ai/spanomalies");
  }
  override tick() {
    if (this.activeFor % this.shiftFrequency !== 0 || !this.pickTurfs.length) return;
    for (const O of this.wormholes) if (!O.destroyed) O.forceMove(pick(this.pickTurfs));
  }
  override end() {
    for (const O of this.wormholes) O.qdel();
    this.wormholes = [];
  }
}
registerEvent({ id: "wormholes", name: "Wormholes", path: "/datum/round_event_control/wormholes", fallbackWeight: 2, event: Wormholes });

// ---- anomalies ----
/** Places that shouldn't explode */
const SAFE_AREA_TYPES = ["/area/ai_monitored/turret_protected/ai", "/area/ai_monitored/turret_protected/ai_upload", "/area/engine", "/area/solar", "/area/holodeck", "/area/shuttle"];
/** Subtypes from the above that actually should explode */
const UNSAFE_AREA_SUBTYPES = ["/area/engine/break_room"];
class AnomalyEvent extends RoundEvent {
  static override readonly TYPE: string = "/datum/round_event/anomaly";
  impactArea: Area | null = null;
  anomalyPath = "/obj/effect/anomaly/flux";
  /** findEventArea(): a station area that won't mind exploding */
  private findEventArea(): Area | null {
    const aboard = stage()?.areas();
    if (aboard) return aboard.length ? pick(aboard) : null;
    const stationAreas = theStationAreas();
    const allowed = [...world.areas.values()].filter((A) => stationAreas.has(A.type) && (!SAFE_AREA_TYPES.some((t) => A.isType(t)) || UNSAFE_AREA_SUBTYPES.some((t) => A.isType(t))));
    return allowed.length ? pick(allowed) : null;
  }
  override setup() {
    this.impactArea = this.findEventArea();
    if (!this.impactArea) throw new Error("No valid areas for anomaly found.");
    if (!this.impactArea.turfs.length) throw new Error(`Anomaly : No valid turfs found for ${this.impactArea.name} - ${this.impactArea.type}`);
  }
  override announce() {
    priorityAnnounce(`Localized energetic flux wave detected on long range scanners. Expected location of impact: ${this.impactArea!.name}.`, "Anomaly Alert", "sound/ai/attention");
  }
  override start() {
    const turfs = this.impactArea!.turfs;
    const T = turfs.length ? pick(turfs) : null;
    if (T) this.announceToGhosts(spawnAnomaly(this.anomalyPath, T));
  }
}
class AnomalyFlux extends AnomalyEvent {
  static override readonly TYPE = "/datum/round_event/anomaly/anomaly_flux";
  override anomalyPath = "/obj/effect/anomaly/flux";
  override announce() {
    priorityAnnounce(`Localized hyper-energetic flux wave detected on long range scanners. Expected location: ${this.impactArea!.name}.`, "Anomaly Alert", "sound/ai/attention");
  }
}
class AnomalyBluespace extends AnomalyEvent {
  static override readonly TYPE = "/datum/round_event/anomaly/anomaly_bluespace";
  override anomalyPath = "/obj/effect/anomaly/bluespace";
  override announce() {
    priorityAnnounce(`Unstable bluespace anomaly detected on long range scanners. Expected location: ${this.impactArea!.name}.`, "Anomaly Alert", "sound/ai/attention");
  }
}
class AnomalyGrav extends AnomalyEvent {
  static override readonly TYPE = "/datum/round_event/anomaly/anomaly_grav";
  override anomalyPath = "/obj/effect/anomaly/grav";
  override announce() {
    priorityAnnounce(`Gravitational anomaly detected on long range scanners. Expected location: ${this.impactArea!.name}.`, "Anomaly Alert", "sound/ai/attention");
  }
}
class AnomalyPyro extends AnomalyEvent {
  static override readonly TYPE = "/datum/round_event/anomaly/anomaly_pyro";
  override anomalyPath = "/obj/effect/anomaly/pyro";
  override announce() {
    priorityAnnounce(`Pyroclastic anomaly detected on long range scanners. Expected location: ${this.impactArea!.name}.`, "Anomaly Alert", "sound/ai/attention");
  }
}
class AnomalyVortex extends AnomalyEvent {
  static override readonly TYPE = "/datum/round_event/anomaly/anomaly_vortex";
  override anomalyPath = "/obj/effect/anomaly/bhole";
  override announce() {
    priorityAnnounce(`Localized high-intensity vortex anomaly detected on long range scanners. Expected location: ${this.impactArea!.name}`, "Anomaly Alert", "sound/ai/attention");
  }
}
registerEvent({ id: "anomaly", name: "Anomaly: Energetic Flux", path: "/datum/round_event_control/anomaly", fallbackWeight: 15, event: AnomalyEvent });
registerEvent({ id: "anomaly_flux", name: "Anomaly: Hyper-Energetic Flux", path: "/datum/round_event_control/anomaly/anomaly_flux", fallbackWeight: 20, event: AnomalyFlux });
registerEvent({ id: "anomaly_bluespace", name: "Anomaly: Bluespace", path: "/datum/round_event_control/anomaly/anomaly_bluespace", fallbackWeight: 5, event: AnomalyBluespace });
registerEvent({ id: "anomaly_grav", name: "Anomaly: Gravitational", path: "/datum/round_event_control/anomaly/anomaly_grav", fallbackWeight: 20, event: AnomalyGrav });
registerEvent({ id: "anomaly_pyro", name: "Anomaly: Pyroclastic", path: "/datum/round_event_control/anomaly/anomaly_pyro", fallbackWeight: 20, event: AnomalyPyro });
registerEvent({ id: "anomaly_vortex", name: "Anomaly: Vortex", path: "/datum/round_event_control/anomaly/anomaly_vortex", fallbackWeight: 5, event: AnomalyVortex });

// ---- clogged vents ----
const SAFER_CHEMS = ["water", "carbon", "consumable/flour", "space_cleaner", "consumable/nutriment", "consumable/condensedcapsaicin", "drug/mushroomhallucinogen", "lube", "glitter/pink", "cryptobiolin", "toxin/plantbgone", "blood", "medicine/charcoal", "drug/space_drugs", "medicine/morphine", "water/holywater", "consumable/ethanol", "consumable/hot_coco", "toxin/acid", "toxin/mindbreaker", "toxin/rotatium", "bluespace", "pax", "consumable/laughter", "concentrated_barbers_aid", "colorful_reagent", "peaceborg/confuse", "peaceborg/tire", "consumable/sodiumchloride", "consumable/ethanol/beer", "hair_dye", "consumable/sugar", "glitter/white", "growthserum"].map((p) => `/datum/reagent/${p}`);
/** A foam spread (set_up(200)) carrying a new holder's worth of one reagent */
function ventFoam(vent: Scrubber, reagent: string, amount: number) {
  const R = new Reagents(1000, vent);
  R.add(reagent, amount);
  new FoamSpread().setUp(200, vent.getTurf(), R).start();
}
class VentClog extends RoundEvent {
  static override readonly TYPE: string = "/datum/round_event/vent_clog";
  vents: Scrubber[] = [];
  randomProbability = 1;
  reagentsAmount = 100;
  override announce() {
    priorityAnnounce("The scrubbers network is experiencing a backpressure surge. Some ejection of contents may occur.", "Atmospherics alert", "sound/ai/attention");
  }
  override setup() {
    this.endWhen = rand(25, 100);
    for (const tempVent of world.instancesOf(Scrubber)) {
      const T = tempVent.getTurf();
      if (T && stationLevel(T) && !tempVent.welded) this.vents.push(tempVent);
    }
    if (!this.vents.length) this.kill();
  }
  override start() {
    for (const vent of this.vents) {
      if (vent.destroyed || !vent.loc) continue;
      ventFoam(vent, prob(this.randomProbability) ? randomReagentId() : pick(SAFER_CHEMS), this.reagentsAmount);
      let cockroaches = prob(33) ? 3 : 0;
      while (cockroaches) {
        world.spawn("/mob/living/simple_animal/cockroach", vent.getTurf());
        cockroaches--;
      }
    }
  }
}
class VentClogThreatening extends VentClog {
  static override readonly TYPE = "/datum/round_event/vent_clog/threatening";
  override randomProbability = 10;
  override reagentsAmount = 200;
}
class VentClogCatastrophic extends VentClog {
  static override readonly TYPE = "/datum/round_event/vent_clog/catastrophic";
  override randomProbability = 30;
  override reagentsAmount = 250;
}
class VentClogBeer extends VentClog {
  static override readonly TYPE = "/datum/round_event/vent_clog/beer";
  override reagentsAmount = 100;
  override announce() {
    priorityAnnounce("The scrubbers network is experiencing an unexpected surge of pressurized beer. Some ejection of contents may occur.", "Atmospherics alert", "sound/ai/attention");
  }
  override start() {
    for (const vent of this.vents) if (!vent.destroyed && vent.loc) ventFoam(vent, "/datum/reagent/consumable/ethanol/beer", this.reagentsAmount);
  }
}
class VentClogPlasmaDecon extends VentClog {
  static override readonly TYPE = "/datum/round_event/vent_clog/plasma_decon";
  override announce() {
    priorityAnnounce("We are deploying an experimental plasma decontamination system. Please stand away from the vents and do not breathe the smoke that comes out.", "Central Command Update", "sound/ai/attention");
  }
  override start() {
    for (const vent of this.vents) if (!vent.destroyed && vent.loc) new DeconSmokeSpread().setUp(7, vent.getTurf(), 7).start();
  }
}
registerEvent({ id: "vent_clog", name: "Clogged Vents: Normal", path: "/datum/round_event_control/vent_clog", fallbackWeight: 10, event: VentClog });
registerEvent({ id: "vent_clog_threatening", name: "Clogged Vents: Threatening", path: "/datum/round_event_control/vent_clog/threatening", fallbackWeight: 4, event: VentClogThreatening });
registerEvent({ id: "vent_clog_catastrophic", name: "Clogged Vents: Catastrophic", path: "/datum/round_event_control/vent_clog/catastrophic", fallbackWeight: 2, event: VentClogCatastrophic });
registerEvent({ id: "vent_clog_beer", name: "Foamy beer stationwide", path: "/datum/round_event_control/vent_clog/beer", fallbackWeight: 10, event: VentClogBeer });
registerEvent({ id: "vent_clog_plasma_decon", name: "Plasma decontamination", path: "/datum/round_event_control/vent_clog/plasma_decon", fallbackWeight: 10, event: VentClogPlasmaDecon });

// ---- grey tide ----
class GreyTide extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/grey_tide";
  areasToOpen: Area[] = [];
  potentialAreas = ["/area/bridge", "/area/engine", "/area/medical", "/area/security", "/area/quartermaster", "/area/science"];
  severity = 1;
  override setup() {
    this.announceWhen = rand(50, 60);
    this.endWhen = rand(20, 30);
    this.severity = rand(1, 3);
    for (let i = 1; i <= this.severity; i++) {
      const pickedArea = pickNTake(this.potentialAreas);
      if (!pickedArea) continue;
      for (const A of world.areas.values()) if (A.isType(pickedArea)) this.areasToOpen.push(A);
      // A ship's rooms aren't called that
      const aboard = stage()?.areas();
      if (aboard?.length) this.areasToOpen = [...new Set([...this.areasToOpen.filter((A) => aboard.includes(A)), pick(aboard)])];
    }
  }
  override announce() {
    if (this.areasToOpen.length) priorityAnnounce(`Gr3y.T1d3 virus detected in ${stationName()} door subroutines. Severity level of ${this.severity}. Recommend station AI involvement.`, "Security Alert", "sound/ai/attention");
    else {
      log(LogCategory.Game, "ERROR: Could not initiate grey-tide. No areas in the list!");
      this.kill();
    }
  }
  override start() {
    for (const A of this.areasToOpen) for (const T of A.turfs) for (const L of T.contents) if (L instanceof Light) L.flicker(10);
  }
  override end() {
    for (const A of this.areasToOpen) {
      for (const T of A.turfs) {
        for (const O of [...T.contents]) {
          if (O instanceof Closet && O.isType("/obj/structure/closet/secure_closet")) {
            O.locked = false;
            O.updateIcon();
          } else if (O instanceof Airlock) {
            // Skip doors in critical positions, such as the SM chamber
            if (O.criticalMachine) continue;
            O.prisonOpen();
          } else if (O instanceof DoorTimer) O.timerEnd(true);
        }
      }
    }
  }
}
registerEvent({ id: "grey_tide", name: "Grey Tide", path: "/datum/round_event_control/grey_tide", fallbackWeight: 10, event: GreyTide });

// ---- random human-level intelligence ----
const HIGH_PRIORITY_SENTIENCE = ["/mob/living/simple_animal/pet", "/mob/living/simple_animal/parrot", "/mob/living/simple_animal/hostile/lizard", "/mob/living/simple_animal/sloth", "/mob/living/simple_animal/mouse/brown/Tom", "/mob/living/simple_animal/hostile/retaliate/goat", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/cow", "/mob/living/simple_animal/hostile/retaliate/bat", "/mob/living/simple_animal/hostile/carp/cayenne", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/hostile/retaliate/poison/snake", "/mob/living/simple_animal/hostile/retaliate/goose/vomit", "/mob/living/simple_animal/bot/mulebot", "/mob/living/simple_animal/bot/secbot/beepsky"];
class Sentience extends GhostRole {
  static override readonly TYPE: string = "/datum/round_event/ghost_role/sentience";
  override minimumRequired = 1;
  override roleName = "random animal";
  animals = 1;
  one = "one";
  override announce() {
    const data = pick(["scans from our long-range sensors", "our sophisticated probabilistic models", "our omnipotence", "the communications traffic on your station", "energy emissions we detected", "[REDACTED]"]);
    const pets = pick(["animals/bots", "bots/animals", "pets", "simple animals", "lesser lifeforms", "[REDACTED]"]);
    const strength = pick(["human", "moderate", "lizard", "security", "command", "clown", "low", "very low", "[REDACTED]"]);
    priorityAnnounce(`Based on ${data}, we believe that ${this.one} of the station's ${pets} has developed ${strength} level intelligence, and the ability to communicate.`, `${commandName()} Medium-Priority Update`, "sound/ai/attention");
  }
  protected override async spawnRole() {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    // Mobs have to be simple animals, mindless, on station, and not holograms; prioritize starter animals that
    // people will recognise
    const hiPri: SimpleAnimal[] = [];
    const lowPri: SimpleAnimal[] = [];
    for (const L of world.mobs) {
      if (!(L instanceof SimpleAnimal) || L.stat === Stat.Dead) continue;
      const T = L.getTurf();
      if (!T || !stationLevel(T)) continue;
      if (L.client || L.mind || L.flags1 & HOLOGRAM_1) continue;
      (HIGH_PRIORITY_SENTIENCE.some((t) => L.isType(t)) ? hiPri : lowPri).push(L);
    }
    const potential = [...shuffle(hiPri), ...shuffle(lowPri)];
    if (!potential.length) return SpawnStatus.WaitingForSomething;
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    let spawnedAnimals = 0;
    while (spawnedAnimals < this.animals && candidates.length && potential.length) {
      const SA = potential.shift()!;
      const SG = pickNTake(candidates)!;
      spawnedAnimals++;
      SG.setMob(SA);
      SA.grantAllLanguages(true);
      SA.sentienceAct();
      SA.maxHealth = Math.max(SA.maxHealth, 200);
      SA.health = SA.maxHealth;
      SA.delOnDeath = 0;
      this.spawnedMobs.push(SA);
      SA.toChat("<span class='userdanger'>Hello world!</span>");
      SA.toChat("<span class='warning'>Due to freak radiation and/or chemicals and/or lucky chance, you have gained human level intelligence and the ability to speak and understand human language!</span>");
    }
    return SpawnStatus.Successful;
  }
}
/** As many as there are ghosts and animals */
class SentienceAll extends Sentience {
  static override readonly TYPE = "/datum/round_event/ghost_role/sentience/all";
  override one = "all";
  override animals = Infinity;
}
registerEvent({ id: "sentience", name: "Random Human-level Intelligence", path: "/datum/round_event_control/sentience", fallbackWeight: 10, event: Sentience });
registerEvent({ id: "sentience_all", name: "Station-wide Human-level Intelligence", path: "/datum/round_event_control/sentience/all", fallbackWeight: 0, event: SentienceAll });

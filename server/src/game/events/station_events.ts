// More random events from modules/events: camera failure, processor overload, mice migration, spontaneous
// appendicitis, spontaneous brain trauma, fake virus, disease outbreak, high priority bounty, wormholes, the five
// anomalies, clogged vents (normal, threatening, catastrophic, beer, plasma decontamination), grey tide and
// random human-level intelligence. Plus SSminor_mapping's roundstart mice.
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Movable } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { priorityAnnounce, messageAdmins } from "../announce";
import { registerEvent } from "./events";
import { runTimedEvent } from "./round_event";
import { Camera } from "../machinery/camera";
import { Processor } from "../machinery/telecomms";
import { Light } from "../machinery/lights";
import { Airlock } from "../machinery/doors";
import { DoorTimer } from "../machinery/station";
import { Scrubber } from "../atmos/unary_devices";
import { airOf } from "../atmos/air";
import { Cable } from "../power/power";
import { Human } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Observer } from "../mobs/observer";
import { getOrgan } from "../medical/organs";
import { gainTraumaType, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_SURGERY, TRAUMA_RESILIENCE_LOBOTOMY, TRAUMA_RESILIENCE_MAGIC } from "../medical/traumas";
import { defineStatus, applyStatus } from "../status_effects";
import { infect, diseasesOf, cure } from "../disease/disease";
import { makeDisease, forceContractDisease, type Disease } from "../disease/disease";
import { AdvanceDisease, AdvanceRandom } from "../disease/advance";
import { getDNA, hasDNA } from "../genetics/dna";
import { bounties } from "../cargo/bounties";
import { explosion } from "../explosion";
import { spawnAnomaly } from "../effects/anomalies";
import { Portal } from "../effects/portals";
import { Effect } from "../effects/effects";
import { doTeleport, TELEPORT_CHANNEL_WORMHOLE } from "../effects/teleport";
import { Mecha } from "../mecha/mecha";
import { Reagents, REAGENTS, randomReagentId } from "../reagents/holder";
import { cloud } from "../reagents/special";
import { FoamSpread } from "../effects/foam";
import { pollGhosts } from "../ghost_poll";
import { LANGUAGES } from "../languages";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, shuffle } from "../util";

const stationLevel = (t: Atom | null) => !!t && world.levelsWithTrait("station").some((l) => l.z === t.z);

// ---- camera failure ----
registerEvent({ id: "camera_failure", name: "Camera Failure", path: "/datum/round_event_control/camera_failure", fallbackWeight: 100, maxOccurrences: 20, run: () => {
  const cams = shuffle([...world.instancesOf(Camera)]);
  let iterations = 1;
  while (prob(Math.round(100 / iterations))) {
    const c = cams.pop();
    if (!c) break;
    if (!c.network.includes("ss13")) continue;
    if (c.status) {
      c.status = false;
      c.iconState = "camera1";
      c.changed();
    }
    iterations *= 2.5;
  }
} });

// ---- processor overload ----
registerEvent({ id: "processor_overload", name: "Processor Overload", path: "/datum/round_event_control/processor_overload", fallbackWeight: 15, minPlayers: 20, run: () => runTimedEvent({
  announceWhen: 1,
  announce: () => {
    const alert = pick(["Exospheric bubble inbound. Processor overload is likely. Please contact you*%xp25)`6cq-BZZT", "Exospheric bubble inbound. Processor overload is likel*1eta;c5;'1v¬-BZZZT", "Exospheric bubble inbound. Processor ov#MCi46:5.;@63-BZZZZT", "Exospheric bubble inbo'Fz\\k55_@-BZZZZZT", "Exospheri:%£ QCbyj^j</.3-BZZZZZZT", "!!hy%;f3l7e,<$^-BZZZZZZZT"]);
    // AIs are always aware of processor overload
    for (const m of world.mobs) if (m.isType("/mob/living/silicon/ai")) m.toChat(`<br><span class='warning'><b>${e(alert)}</b></span><br>`);
    // Announce most of the time, but leave a little gap so people don't know whether it's this or tampering
    if (prob(80)) priorityAnnounce(alert);
  },
  start: () => {
    for (const p of [...world.instancesOf(Processor)]) {
      if (prob(10)) {
        // Damage the surrounding area to indicate that it popped; only a level 1 explosion damages the machine
        explosion(p, 0, 0, 2);
        p.exAct(1);
      } else p.empAct(1);
    }
  },
}) });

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
registerEvent({ id: "mice_migration", name: "Mice Migration", path: "/datum/round_event_control/mice_migration", fallbackWeight: 10, run: () => {
  const max = 15;
  const cause = pick(["space-winter", "budget-cuts", "Ragnarok", "space being cold", "[REDACTED]", "climate change", "bad luck"]);
  const plural = pick(["a number of", "a horde of", "a pack of", "a swarm of", "a whoop of", `not more than ${max}`]);
  const name = pick(["rodents", "mice", "squeaking things", "wire eating mammals", "[REDACTED]", "energy draining parasites"]);
  const movement = pick(["migrated", "swarmed", "stampeded", "descended"]);
  const location = pick(["maintenance tunnels", "maintenance areas", "[REDACTED]", "place with all those juicy wires"]);
  priorityAnnounce(`Due to ${cause}, ${plural} ${name} have ${movement} into the ${location}.`, "Migration Alert", "sound/effects/mousesqueek");
  triggerMigration(rand(5, max));
} });

// ---- illnesses ----
const livingCrew = () => shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && !!m.client && m.stat !== Stat.Dead));

registerEvent({ id: "spontaneous_appendicitis", name: "Spontaneous Appendicitis", path: "/datum/round_event_control/spontaneous_appendicitis", fallbackWeight: 20, maxOccurrences: 4, earliest: 10, minPlayers: 10, run: () => {
  for (const h of livingCrew()) {
    if (!getOrgan(h, "appendix")) continue;
    if (h.isType("/mob/living/carbon/human") && h.species.id === "skeleton") continue;
    if (diseasesOf(h).some((i) => i.def.id === "appendicitis")) continue;
    if (infect(h, "appendicitis", true)) {
      log(LogCategory.Game, `appendicitis event struck ${h.ckey}`);
      break;
    }
  }
} });
// Cutting the appendix out cures it
world.events.on("diseaseTick", (m: Atom) => {
  if (m instanceof Human && diseasesOf(m).some((i) => i.def.id === "appendicitis") && !getOrgan(m, "appendix")) cure(m, "appendicitis");
});

function weighted<T>(entries: [T, number][]): T {
  let r = Math.random() * entries.reduce((a, [, w]) => a + w, 0);
  for (const [v, w] of entries) if ((r -= w) <= 0) return v;
  return entries[entries.length - 1][0];
}
registerEvent({ id: "brain_trauma", name: "Spontaneous Brain Trauma", path: "/datum/round_event_control/brain_trauma", fallbackWeight: 10, run: () => {
  for (const h of livingCrew()) {
    if (!getOrgan(h, "brain")) continue;
    const resistance = weighted([[TRAUMA_RESILIENCE_BASIC, 50], [TRAUMA_RESILIENCE_SURGERY, 30], [TRAUMA_RESILIENCE_LOBOTOMY, 15], [TRAUMA_RESILIENCE_MAGIC, 5]]);
    const kind = weighted([["/datum/brain_trauma/mild", 60], ["/datum/brain_trauma/severe", 30], ["/datum/brain_trauma/special", 10]]);
    gainTraumaType(h, kind, resistance);
    break;
  }
} });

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
registerEvent({ id: "fake_virus", name: "Fake Virus", path: "/datum/round_event_control/fake_virus", fallbackWeight: 20, run: () => {
  const victims = livingCrew().filter((h) => h.health > 0);
  // the hard status effect victims first, then a few one-off coughs
  for (let i = 0, n = rand(1, Math.min(3, victims.length)); i < n && victims.length; i++) applyStatus(victims.splice(rand(0, victims.length - 1), 1)[0], "fake_virus");
  for (let i = 0, n = rand(1, Math.min(5, victims.length)); i < n && victims.length; i++) {
    const h = victims.splice(rand(0, victims.length - 1), 1)[0];
    const delay = rand(30, 150) * 100;
    if (prob(25)) setTimeout(() => h.toChat(`<span class='warning'>${pick(["Your head hurts.", "Your head pounds."])}</span>`), delay);
    else setTimeout(() => h.emote(pick(["cough", "sniff", "sneeze"]), false), delay);
  }
} });

let roundStartedAt = Date.now();
world.events.on("roundStart", () => (roundStartedAt = Date.now()));
registerEvent({ id: "disease_outbreak", name: "Disease Outbreak", path: "/datum/round_event_control/disease_outbreak", fallbackWeight: 5, maxOccurrences: 1, minPlayers: 10, run: () => runTimedEvent({
  announceWhen: rand(15, 30),
  announce: () => priorityAnnounce(`Confirmed outbreak of level 7 viral biohazard aboard ${stationName()}. All personnel must contain the outbreak.`, "Biohazard Alert", "sound/ai/outbreak7"),
  start: () => {
    // 3 symptoms at 20 minutes (the earliest start), plus 1 per 10 minutes
    const minutes = (Date.now() - roundStartedAt) / 60000;
    const maxSeverity = 3 + Math.max(Math.floor((minutes - 20) / 10), 0);
    const advanced = prob(20 + 10 * maxSeverity);
    const virusType = advanced ? null : pick(["/datum/disease/dnaspread", "/datum/disease/advance/flu", "/datum/disease/advance/cold", "/datum/disease/brainrot", "/datum/disease/magnitis"]);
    for (const H of livingCrew()) {
      if (!H.getTurf() || !stationLevel(H)) continue;
      // Don't pick someone who's virus immune, only for it to not do anything, or someone already sick
      if (H.hasTrait(Trait.VirusImmune) || diseasesOf(H).length) continue;
      let D: Disease;
      if (!advanced) {
        if (virusType === "/datum/disease/dnaspread") {
          // A blindness disease would be the worst
          if (!hasDNA(H) || H.isBlind()) continue;
          D = makeDisease(virusType);
          D.strainData.name = H.realName;
          D.strainData.UI = getDNA(H).uniIdentity;
          D.strainData.SE = new Map(getDNA(H).mutationIndex);
        } else D = makeDisease(virusType!);
      } else D = new AdvanceRandom("/datum/disease/advance/random", maxSeverity, maxSeverity);
      D.carrier = true;
      forceContractDisease(H, D, false);
      if (D instanceof AdvanceDisease) {
        const names = D.symptoms.map((S) => S.name).join(", ");
        messageAdmins(`An event has triggered a random advanced virus outbreak on ${e(H.ckey ?? H.name)}! It has these symptoms: ${e(names)}`);
        log(LogCategory.Game, `An event has triggered a random advanced virus outbreak on ${H.ckey}! It has these symptoms: ${names}`);
      }
      break;
    }
  },
}) });

// ---- high priority bounty ----
registerEvent({ id: "high_priority_bounty", name: "High Priority Bounty", path: "/datum/round_event_control/high_priority_bounty", fallbackWeight: 20, maxOccurrences: 3, earliest: 10, run: () => runTimedEvent({
  announce: () => priorityAnnounce("Central Command has issued a high-priority cargo bounty. Details have been sent to all bounty consoles.", "Nanotrasen Bounty Program"),
  start: () => {
    const open = bounties.filter((b) => !b.claimed && !(b as { highPriority?: boolean }).highPriority);
    const b = open.length ? pick(open) : null;
    if (!b) return;
    (b as { highPriority?: boolean }).highPriority = true;
    // mark_high_priority(3)
    b.reward = Math.round(b.reward * 3);
    b.name = `${b.name} (High Priority)`;
  },
}) });

// ---- wormholes ----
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
    if (M instanceof Effect) { // sparks don't teleport
      return false;
    }
    if (M.anchored && !(M instanceof Mecha && this.mechSized)) {
      return false;
    }
    const P = wormholes.size ? pick([...wormholes]) : null;
    if (P && P.loc?.isTurf()) {
      this.hardTarget = P.loc as Turf;
    }
    if (!this.hardTarget) {
      return false;
    }
    // You will appear adjacent to the beacon
    return doTeleport(M, this.hardTarget, { precision: 1, channel: TELEPORT_CHANNEL_WORMHOLE });
  }

  override destroy() {
    super.destroy();
    wormholes.delete(this);
  }
}
const wormholes = new Set<Wormhole>();
registerType("/obj/effect/portal/wormhole", Wormhole);
registerEvent({ id: "wormholes", name: "Wormholes", path: "/datum/round_event_control/wormholes", fallbackWeight: 2, maxOccurrences: 3, minPlayers: 2, run: () => {
  const floors: Turf[] = [];
  for (const l of world.levelsWithTrait("station")) for (const t of l.turfs) if (t?.isType("/turf/open/floor")) floors.push(t);
  if (!floors.length) return;
  const mine: Wormhole[] = [];
  runTimedEvent({
    announceWhen: rand(0, 20),
    endWhen: rand(40, 80),
    start: () => {
      for (let i = 0; i < 400; i++) mine.push(world.spawn<Wormhole>("/obj/effect/portal/wormhole", pick(floors)));
    },
    announce: () => priorityAnnounce("Space-time anomalies detected on the station. There is no additional data.", "Anomaly Alert", "sound/ai/spanomalies"),
    // shift_frequency 3
    tick: (activeFor) => {
      if (activeFor % 3 === 0) for (const w of mine) if (!w.destroyed) w.forceMove(pick(floors));
    },
    end: () => {
      for (const w of mine) w.qdel();
    },
  });
} });

// ---- anomalies ----
const SAFE_AREAS = ["/area/ai_monitored/turret_protected/ai", "/area/ai_monitored/turret_protected/ai_upload", "/area/engine", "/area/solar", "/area/holodeck", "/area/shuttle"];
/** findEventArea(): a station area that won't mind exploding */
function findEventArea() {
  const areas = [...world.areas.values()].filter((a) => a.turfs.length && stationLevel(a.turfs[0]) && (!SAFE_AREAS.some((s) => a.isType(s)) || a.isType("/area/engine/break_room")));
  return areas.length ? pick(areas) : null;
}
function anomalyEvent(id: string, name: string, path: string, anomaly: string, fallbackWeight: number, timing: { startWhen: number; announceWhen: number }, text: (area: string) => string, extra: { minPlayers?: number; maxOccurrences?: number } = {}) {
  registerEvent({ id, name, path, fallbackWeight, ...extra, run: () => {
    const area = findEventArea();
    if (!area) return;
    runTimedEvent({
      ...timing,
      announce: () => priorityAnnounce(text(area.name), "Anomaly Alert"),
      start: () => {
        const t = pick(area.turfs);
        if (t) spawnAnomaly(anomaly, t);
      },
    });
  } });
}
anomalyEvent("anomaly", "Anomaly: Energetic Flux", "/datum/round_event_control/anomaly", "/obj/effect/anomaly/flux", 15, { startWhen: 0, announceWhen: 1 }, (a) => `Localized energetic flux wave detected on long range scanners. Expected location of impact: ${a}.`, { minPlayers: 1, maxOccurrences: 0 });
anomalyEvent("anomaly_flux", "Anomaly: Hyper-Energetic Flux", "/datum/round_event_control/anomaly/anomaly_flux", "/obj/effect/anomaly/flux", 20, { startWhen: 10, announceWhen: 3 }, (a) => `Localized hyper-energetic flux wave detected on long range scanners. Expected location: ${a}.`, { minPlayers: 10, maxOccurrences: 5 });
anomalyEvent("anomaly_bluespace", "Anomaly: Bluespace", "/datum/round_event_control/anomaly/anomaly_bluespace", "/obj/effect/anomaly/bluespace", 5, { startWhen: 3, announceWhen: 10 }, (a) => `Unstable bluespace anomaly detected on long range scanners. Expected location: ${a}.`, { minPlayers: 1, maxOccurrences: 1 });
anomalyEvent("anomaly_grav", "Anomaly: Gravitational", "/datum/round_event_control/anomaly/anomaly_grav", "/obj/effect/anomaly/grav", 20, { startWhen: 3, announceWhen: 20 }, (a) => `Gravitational anomaly detected on long range scanners. Expected location: ${a}.`, { minPlayers: 1, maxOccurrences: 5 });
anomalyEvent("anomaly_pyro", "Anomaly: Pyroclastic", "/datum/round_event_control/anomaly/anomaly_pyro", "/obj/effect/anomaly/pyro", 20, { startWhen: 3, announceWhen: 10 }, (a) => `Pyroclastic anomaly detected on long range scanners. Expected location: ${a}.`, { minPlayers: 1, maxOccurrences: 5 });
anomalyEvent("anomaly_vortex", "Anomaly: Vortex", "/datum/round_event_control/anomaly/anomaly_vortex", "/obj/effect/anomaly/bhole", 5, { startWhen: 10, announceWhen: 3 }, (a) => `Localized high-intensity vortex anomaly detected on long range scanners. Expected location: ${a}`, { minPlayers: 20, maxOccurrences: 2 });

// ---- clogged vents ----
const SAFER_CHEMS = ["water", "carbon", "consumable/flour", "space_cleaner", "consumable/nutriment", "consumable/condensedcapsaicin", "drug/mushroomhallucinogen", "lube", "glitter/pink", "cryptobiolin", "toxin/plantbgone", "blood", "medicine/charcoal", "drug/space_drugs", "medicine/morphine", "water/holywater", "consumable/ethanol", "consumable/hot_coco", "toxin/acid", "toxin/mindbreaker", "toxin/rotatium", "bluespace", "pax", "consumable/laughter", "concentrated_barbers_aid", "colorful_reagent", "peaceborg/confuse", "peaceborg/tire", "consumable/sodiumchloride", "consumable/ethanol/beer", "hair_dye", "consumable/sugar", "glitter/white", "growthserum"].map((p) => `/datum/reagent/${p}`);
function stationVents() {
  return [...world.instancesOf(Scrubber)].filter((v) => stationLevel(v) && !v.welded);
}
/** A foam spread (set_up(200)) carrying the vent's chemicals */
function ventFoam(v: Scrubber, reagent: string, amount: number) {
  const t = v.getTurf();
  if (!t || !REAGENTS.has(reagent)) return;
  const r = new Reagents(1000, v);
  r.add(reagent, amount);
  new FoamSpread().setUp(200, t, r).start();
}
function ventClog(id: string, name: string, path: string, fallbackWeight: number, randomProbability: number, amount: number, extra: { minPlayers?: number; maxOccurrences?: number; earliest?: number }) {
  registerEvent({ id, name, path, fallbackWeight, ...extra, run: () => {
    const vents = stationVents();
    if (!vents.length) return;
    runTimedEvent({
      announceWhen: 1,
      startWhen: 5,
      endWhen: rand(25, 100),
      announce: () => priorityAnnounce("The scrubbers network is experiencing a backpressure surge. Some ejection of contents may occur.", "Atmospherics alert"),
      start: () => {
        for (const v of vents) {
          if (v.destroyed || !v.loc) continue;
          ventFoam(v, prob(randomProbability) ? randomReagentId() : pick(SAFER_CHEMS), amount);
          if (prob(33)) for (let i = 0; i < 3; i++) world.spawn("/mob/living/simple_animal/cockroach", v.getTurf());
        }
      },
    });
  } });
}
ventClog("vent_clog", "Clogged Vents: Normal", "/datum/round_event_control/vent_clog", 10, 1, 100, { minPlayers: 10, maxOccurrences: 3 });
ventClog("vent_clog_threatening", "Clogged Vents: Threatening", "/datum/round_event_control/vent_clog/threatening", 4, 10, 200, { minPlayers: 25, maxOccurrences: 1, earliest: 35 });
ventClog("vent_clog_catastrophic", "Clogged Vents: Catastrophic", "/datum/round_event_control/vent_clog/catastrophic", 2, 30, 250, { minPlayers: 35, maxOccurrences: 1, earliest: 45 });
registerEvent({ id: "vent_clog_beer", name: "Foamy beer stationwide", path: "/datum/round_event_control/vent_clog/beer", fallbackWeight: 10, maxOccurrences: 0, run: () => {
  const vents = stationVents();
  runTimedEvent({
    announceWhen: 1,
    startWhen: 5,
    endWhen: 35,
    announce: () => priorityAnnounce("The scrubbers network is experiencing an unexpected surge of pressurized beer. Some ejection of contents may occur.", "Atmospherics alert"),
    start: () => {
      for (const v of vents) if (!v.destroyed) ventFoam(v, "/datum/reagent/consumable/ethanol/beer", 100);
    },
  });
} });
registerEvent({ id: "vent_clog_plasma_decon", name: "Plasma decontamination", path: "/datum/round_event_control/vent_clog/plasma_decon", fallbackWeight: 10, maxOccurrences: 0, run: () => {
  const vents = stationVents();
  runTimedEvent({
    announceWhen: 1,
    startWhen: 5,
    endWhen: 35,
    announce: () => priorityAnnounce("We are deploying an experimental plasma decontamination system. Please stand away from the vents and do not breathe the smoke that comes out.", "Central Command Update"),
    start: () => {
      // smoke_spread/freezing/decon: cold smoke that scrubs the plasma out of the air
      for (const v of vents) {
        const t = v.getTurf();
        if (!t) continue;
        cloud(t, 7, "/obj/effect/particle_effect/smoke/freezing", 10);
        for (const n of world.turfsInRange(t, 7)) {
          const air = airOf(n);
          if (!air) continue;
          air.gases.plasma = 0;
          air.temperature = Math.max(air.temperature - 20, 2.7);
        }
      }
    },
  });
} });

// ---- grey tide ----
const GREY_TIDE_AREAS = ["/area/bridge", "/area/engine", "/area/medical", "/area/security", "/area/quartermaster", "/area/science"];
registerEvent({ id: "grey_tide", name: "Grey Tide", path: "/datum/round_event_control/grey_tide", fallbackWeight: 10, maxOccurrences: 2, minPlayers: 5, run: () => {
  const severity = rand(1, 3);
  const pool = [...GREY_TIDE_AREAS];
  const toOpen = new Set<ReturnType<typeof world.areas.values> extends Iterable<infer A> ? A : never>();
  for (let i = 0; i < severity && pool.length; i++) {
    const picked = pool.splice(rand(0, pool.length - 1), 1)[0];
    for (const a of world.areas.values()) if (a.isType(picked)) toOpen.add(a);
  }
  if (!toOpen.size) return log(LogCategory.Game, "Could not initiate grey-tide. No areas in the list!");
  runTimedEvent({
    announceWhen: rand(50, 60),
    endWhen: rand(20, 30),
    announce: () => priorityAnnounce(`Gr3y.T1d3 virus detected in ${stationName()} door subroutines. Severity level of ${severity}. Recommend station AI involvement.`, "Security Alert"),
    start: () => {
      for (const a of toOpen) for (const t of a.turfs) for (const c of t.contents) if (c instanceof Light) c.flicker(10);
    },
    end: () => {
      for (const a of toOpen) for (const t of a.turfs) for (const c of [...t.contents]) {
        if (c.isType("/obj/structure/closet/secure_closet")) {
          (c as unknown as { locked: boolean }).locked = false;
          c.updateIcon();
        } else if (c instanceof Airlock) {
          // Skip doors in critical positions, such as the SM chamber
          if ((c as Airlock & { criticalMachine?: boolean }).criticalMachine) continue;
          // prison_open(): unbolt and open
          if (c.locked) c.unbolt();
          c.open(true);
        } else if (c instanceof DoorTimer) c.release();
      }
    },
  });
} });

// ---- random human-level intelligence ----
const HIGH_PRIORITY_SENTIENCE = ["/mob/living/simple_animal/pet", "/mob/living/simple_animal/parrot", "/mob/living/simple_animal/hostile/lizard", "/mob/living/simple_animal/sloth", "/mob/living/simple_animal/mouse/brown/Tom", "/mob/living/simple_animal/hostile/retaliate/goat", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/cow", "/mob/living/simple_animal/hostile/retaliate/bat", "/mob/living/simple_animal/hostile/carp/cayenne", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/hostile/retaliate/poison/snake", "/mob/living/simple_animal/hostile/retaliate/goose/vomit", "/mob/living/simple_animal/bot/mulebot", "/mob/living/simple_animal/bot/secbot/beepsky"];
function sentience(all: boolean) {
  const one = all ? "all" : "one";
  const data = pick(["scans from our long-range sensors", "our sophisticated probabilistic models", "our omnipotence", "the communications traffic on your station", "energy emissions we detected", "[REDACTED]"]);
  const pets = pick(["animals/bots", "bots/animals", "pets", "simple animals", "lesser lifeforms", "[REDACTED]"]);
  const strength = pick(["human", "moderate", "lizard", "security", "command", "clown", "low", "very low", "[REDACTED]"]);
  priorityAnnounce(`Based on ${data}, we believe that ${one} of the station's ${pets} has developed ${strength} level intelligence, and the ability to communicate.`, "Central Command Medium-Priority Update");
  void (async () => {
    const candidates = await pollGhosts("Do you want to play as a random animal that has gained human-level intelligence?", 30);
    const hi: SimpleAnimal[] = [], lo: SimpleAnimal[] = [];
    for (const m of world.mobs) {
      if (!(m instanceof SimpleAnimal) || m.stat === Stat.Dead || m.client || m.ckey || !stationLevel(m)) continue;
      (HIGH_PRIORITY_SENTIENCE.some((t) => m.isType(t)) ? hi : lo).push(m);
    }
    const potential = [...shuffle(hi), ...shuffle(lo)];
    let spawned = 0;
    for (const p of shuffle(candidates)) {
      if ((!all && spawned >= 1) || !potential.length) break;
      if (!(p.mob instanceof Observer)) continue;
      const sa = potential.shift()!;
      p.setMob(sa);
      for (const l of Object.keys(LANGUAGES)) sa.grantLanguage(l);
      sa.maxHealth = Math.max(sa.maxHealth, 200);
      sa.health = sa.maxHealth;
      (sa as SimpleAnimal & { delOnDeath: number }).delOnDeath = 0;
      sa.toChat("<span class='userdanger'>Hello world!</span>");
      sa.toChat("<span class='warning'>Due to freak radiation and/or chemicals and/or lucky chance, you have gained human level intelligence and the ability to speak and understand human language!</span>");
      log(LogCategory.Game, `${p.ckey} became sentient ${sa.name} (sentience event)`);
      spawned++;
    }
  })();
}
registerEvent({ id: "sentience", name: "Random Human-level Intelligence", path: "/datum/round_event_control/sentience", fallbackWeight: 10, run: () => sentience(false) });
registerEvent({ id: "sentience_all", name: "Station-wide Human-level Intelligence", path: "/datum/round_event_control/sentience/all", fallbackWeight: 0, run: () => sentience(true) });


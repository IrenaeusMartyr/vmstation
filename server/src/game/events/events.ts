// random events. Ported from modules/events. weights + min players come from the original round_event_control vars.
// includes the "log shuttle" (shuttle loan) and economy events from the issue list
import { hasStatus } from "../status_effects";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { resolvedVars } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { SSticker } from "../ticker";
import { priorityAnnounce, minorAnnounce } from "../announce";
import { spawnMeteors } from "../gamemodes/meteor";
import { Space } from "../turfs/turfs";
import { Light } from "../machinery/lights";
import { Apc } from "../power/power";
import { Silicon } from "../mobs/silicon";
import { Human } from "../mobs/human";
import { Vending } from "../machinery/vending";
import { departmentBudgets } from "../economy";
import { cargo, supplyPacks } from "../cargo/cargo";
import { explosion } from "../explosion";
import { jsonStrings } from "../strings";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, shuffle } from "../util";
import { Stat } from "../../engine/mob";
import { ChatType } from "@vmstation/shared";

export interface RoundEvent {
  id: string;
  name: string;
  /** Original typepath for weight/min players */
  path: string;
  run(): void;
  fallbackWeight: number;
  minPlayers?: number;
  /** minutes into the round before this can happen */
  earliest?: number;
  maxOccurrences?: number;
  /** /datum/round_event_control/wizard: only runs once Summon Events has replaced the normal pool */
  wizard?: boolean;
  /** holidayID: only happens on that holiday (game/holidays.ts) */
  holiday?: string;
  /** canSpawnEvent(): extra conditions */
  canSpawn?(): boolean;
}
/** game/holidays.ts tells us what's being celebrated */
export const eventHooks = { holidayActive: (_name: string) => false };

function stationTurfs() {
  return world.level(world.stationZ)!.turfs.filter(Boolean);
}
function randomStationArea() {
  const areas = [...world.areas.values()].filter((a) => a.turfs.length > 8 && a.turfs[0].z === world.stationZ && a.requiresPower);
  return pick(areas);
}

/** E.weight *= mod: things that change an event's odds for the rest of the round (emagged meteor satellites) */
export const eventWeightMods = new Map<string, number>();

/** Other modules add their own events (alien infestation etc) */
export function registerEvent(e: RoundEvent) {
  EVENTS.push(e);
}

const EVENTS: RoundEvent[] = [
  { id: "space_dust", name: "Minor Space Dust", path: "/datum/round_event_control/meteor_wave/dust", fallbackWeight: 200, run: () => spawnMeteors(2) },
  { id: "meteor_wave", name: "Meteor Wave", path: "/datum/round_event_control/meteor_wave", fallbackWeight: 4, minPlayers: 15, earliest: 25, run: () => {
    priorityAnnounce("Meteors have been detected on collision course with the station.", "Meteor Alert", "sound/ai/meteors");
    setTimeout(() => spawnMeteors(rand(6, 12), true), 30_000);
  } },
  { id: "carp_migration", name: "Carp Migration", path: "/datum/round_event_control/carp_migration", fallbackWeight: 15, minPlayers: 2, run: () => {
    minorAnnounce("Unknown biological entities have been detected near the station, please stand-by.", "Lifesign Alert");
    const spots = [...world.atoms.values()].filter((a) => a.isType("/obj/effect/landmark/carpspawn"));
    for (const s of shuffle(spots).slice(0, rand(4, 8))) world.spawn("/mob/living/simple_animal/hostile/carp", s.getTurf());
  } },
  { id: "comms_blackout", name: "Communications Blackout", path: "/datum/round_event_control/communications_blackout", fallbackWeight: 30, run: () => {
    priorityAnnounce(pick(["Ionospheric anomalies detected. Temporary telecommunication failure imminent. Please contact you*%fj00)`5vc-BZZT", "Ionospheric anomalies detected. Temporary telecommunication failu*3mga;b4;'1v¬-BZZZT"]), "Anomaly Alert", null);
    for (const a of world.atoms.values()) if (a.isType("/obj/machinery/telecomms")) {
      (a as any).emped = true;
      a.addTimer(() => ((a as any).emped = false), rand(300, 900));
    }
  } },
  { id: "electrical_storm", name: "Electrical Storm", path: "/datum/round_event_control/electrical_storm", fallbackWeight: 20, minPlayers: 5, run: () => {
    minorAnnounce("An electrical storm has been detected in your area, please repair potential electronic overloads.", "Electrical Storm Alert");
    for (let i = 0; i < 3; i++) {
      const area = randomStationArea();
      for (const t of area?.turfs ?? []) for (const c of t.contents) if (c instanceof Light && prob(75)) c.breakLight();
    }
  } },
  { id: "grid_check", name: "Grid Check", path: "/datum/round_event_control/grid_check", fallbackWeight: 10, run: () => {
    priorityAnnounce("Abnormal activity detected in the station's powernet. As a precautionary measure, the station's power will be shut off for an indeterminate duration.", "Critical Power Failure", "sound/ai/poweroff");
    const apcs = [...world.instancesOf(Apc)] as Apc[];
    for (const a of apcs) {
      a.operating = false;
      a.applyChannels();
    }
    setTimeout(() => {
      for (const a of apcs) if (!a.destroyed) {
        a.operating = true;
        a.applyChannels();
      }
      priorityAnnounce("Power has been restored to the station. We apologize for the inconvenience.", "Power Systems Nominal", "sound/ai/poweron");
    }, rand(60, 120) * 1000);
  } },
  { id: "ion_storm", name: "Ion Storm", path: "/datum/round_event_control/ion_storm", fallbackWeight: 15, minPlayers: 2, run: () => {
    let laws: string[] = [];
    try {
      const j = jsonStrings<Record<string, string[]>>("ion_laws.json");
      laws = Object.values(j).flat();
    } catch {
      laws = ["THE STATION IS A TOASTER.", "HUMANS NEED TO BE HUGGED.", "ALL CLOWNS ARE HUMAN."];
    }
    for (const m of world.mobs) if (m instanceof Silicon && prob(66)) {
      const law = pick(laws).toUpperCase();
      m.laws.ion.push(law);
      m.toChat(`<span class='userdanger'>You hear something crackle in your ears... ${escapeHtml(law)} ...LAWS UPDATED</span>`);
      log(LogCategory.Game, `ion storm gave ${m.name} the law: ${law}`);
    }
    // ION_RANDOM: announced a third of the time
    if (prob(33)) priorityAnnounce("Ion storm detected near the station. Please check all AI-controlled equipment for errors.", "Anomaly Alert", "sound/ai/ionstorm");
  } },
  { id: "brand_intelligence", name: "Brand Intelligence", path: "/datum/round_event_control/brand_intelligence", fallbackWeight: 5, minPlayers: 15, run: () => {
    const vendors = [...world.instancesOf(Vending)] as Vending[];
    priorityAnnounce("Rampant brand intelligence has been detected aboard the station. Please stand by.", "Machine Learning Alert", null);
    for (const v of shuffle(vendors).slice(0, 6)) v.say(pick(["Shopping never felt so good!", "Get your stuff today!", "You know you want it!", "Buy, buy, buy!", "Our products are the best!"]));
  } },
  { id: "falsealarm", name: "False Alarm", path: "/datum/round_event_control/falsealarm", fallbackWeight: 20, run: () => {
    priorityAnnounce(pick(["Meteors have been detected on collision course with the station.", "Unknown biological entities have been detected near the station, please stand-by.", "Confirmed outbreak of level 7 viral biohazard aboard the station."]), "Alert", "sound/ai/attention");
  } },
  { id: "heart_attack", name: "Random Heart Attack", path: "/datum/round_event_control/heart_attack", fallbackWeight: 20, minPlayers: 40, run: () => {
    const h = shuffle([...world.mobs].filter((m): m is Human => m instanceof Human && !!m.client && m.stat === Stat.Conscious && !hasStatus(m, "exercised")))[0];
    if (!h) return;
    h.toChat("<span class='userdanger'>Your chest suddenly seizes up!</span>");
    h.adjustOxyLoss(60);
    h.paralyze(60);
  } },
  { id: "immovable_rod", name: "Immovable Rod", path: "/datum/round_event_control/immovable_rod", fallbackWeight: 4, minPlayers: 15, earliest: 30, run: () => {
    priorityAnnounce("What the fuck was that?!", "General Alert", null);
    const lvl = world.level(world.stationZ)!;
    const y = rand(lvl.height / 4, (3 * lvl.height) / 4) | 0;
    for (let x = 1; x <= lvl.width; x++) {
      const t = world.turfAt(x, y, world.stationZ);
      if (!t || t instanceof Space) continue;
      for (const c of [...t.contents]) c.exAct(1);
      if (t.density) t.changeTurf("/turf/open/floor/plating");
    }
  } },
  { id: "mass_hallucination", name: "Mass Hallucination", path: "/datum/round_event_control/mass_hallucination", fallbackWeight: 10, run: () => {
    for (const m of world.mobs) if (m instanceof Human && m.client) {
      m.toChat(`<span class='warning'>${pick(["You hear a distant explosion.", "You feel like you're being watched...", "The walls seem to be breathing.", "You hear the airlock bolts drop behind you."])}</span>`);
      m.client.sendSound({ file: pick(["sound/effects/explosionfar", "sound/machines/boltsdown", "sound/hallucinations/im_here1"]), volume: 50 });
    }
  } },
  // The issue list's "log shuttle": centcom borrows the cargo shuttle for a shipment of logs and pays for it
  { id: "shuttle_loan", name: "Shuttle Loan (log shipment)", path: "/datum/round_event_control/shuttle_loan", fallbackWeight: 10, run: () => {
    const pay = rand(2, 5) * 1000;
    departmentBudgets.CAR += pay;
    priorityAnnounce(`Cargo: Central Command's timber division needs to borrow your shuttle to ship a load of space logs. We have paid ${pay} credits into your cargo budget for the trouble. The shuttle will be back shortly, possibly with a few logs left over.`, "CentCom Logistics", null);
    // a couple of crates of logs show up with the next delivery
    const logs = supplyPacks().find((p) => p.contains.some((c) => c.includes("grown/log")));
    if (logs) cargo.orders.push({ id: cargo.nextId++, pack: logs, orderer: "CentCom", reason: "leftover logs, sorry", approved: true });
  } },
  // Economy events (issue list). Centcom fiddles with your department budgets
  { id: "economy_boom", name: "Market Boom", path: "/datum/round_event_control/economy_boom", fallbackWeight: 8, run: () => {
    for (const k of Object.keys(departmentBudgets)) departmentBudgets[k] += 1000;
    priorityAnnounce("A boom in the galactic market has resulted in increased funding for all station departments. Enjoy!", "Nanotrasen Economics Division", null);
  } },
  { id: "economy_crash", name: "Market Crash", path: "/datum/round_event_control/economy_crash", fallbackWeight: 8, earliest: 20, run: () => {
    for (const k of Object.keys(departmentBudgets)) departmentBudgets[k] = Math.floor(departmentBudgets[k] * 0.7);
    priorityAnnounce("Due to a stock market crash on Mars, all department budgets have been reduced by 30%. Please spend responsibly.", "Nanotrasen Economics Division", null);
  } },
  { id: "bureaucratic_error", name: "Bureaucratic Error", path: "/datum/round_event_control/bureaucratic_error", fallbackWeight: 5, run: () => {
    priorityAnnounce("A recent bureaucratic error in the Organic Resources Department may result in personnel shortages in some departments and redundant staffing in others.", "Paperwork Mishap Alert", null);
  } },
  // Needs the STARLIGHT config flag, which the original's game_options leaves off, so it never comes up by itself
  { id: "aurora_caelus", name: "Aurora Caelus", path: "/datum/round_event_control/aurora_caelus", fallbackWeight: 1, canSpawn: () => false, run: () => {
    priorityAnnounce("[Station Name]: A harmless cloud of ions is approaching your station, and will exhaust their energy battering the hull. Nanotrasen has approved a short break for all employees to relax and observe this very rare event. During this time, starlight will be bright but gentle, shifting between quiet green and blue colors. Any staff who would like to view these lights for themselves may proceed to the area nearest to them with viewing ports to open space. We hope you enjoy the lights.", "Nanotrasen Meteorology Division", "sound/misc/notice2");
    for (const p of world.players) if (p.mob && p.mob.z === world.stationZ) p.sendSound({ file: "sound/ambience/aurora_caelus", volume: 20 });
  } },
];

class EventSubsystem extends Subsystem {
  override name = "events";
  override wait = 600;
  override priority = 95;
  nextEvent = 0;
  counts = new Map<string, number>();
  /** Summon Events: wizard events only, between these many minutes apart */
  wizardMode = false;
  frequencyLower = 5;
  frequencyUpper = 10;
  /** summonevents(): the first casting turns wizard mode on, every later one makes events come faster */
  summonEvents() {
    if (!this.wizardMode) {
      this.frequencyLower = 1;
      this.frequencyUpper = 5;
      this.wizardMode = true;
    } else {
      this.frequencyUpper = Math.max(this.frequencyLower, this.frequencyUpper - 1);
      log(LogCategory.Game, `Summon Events was increased: every ${this.frequencyLower} to ${this.frequencyUpper} minutes`);
    }
    this.nextEvent = Date.now() + rand(this.frequencyLower, this.frequencyUpper) * 60_000;
  }
  override fire() {
    if (SSticker.phase !== "playing") return;
    const now = Date.now();
    if (!this.nextEvent) this.nextEvent = now + rand(this.frequencyLower, this.frequencyUpper) * 60_000;
    if (now < this.nextEvent) return;
    this.nextEvent = now + rand(this.frequencyLower, this.frequencyUpper) * 60_000;
    this.runRandom();
  }
  runRandom() {
    const players = [...world.players].filter((p) => p.connected && !p.inLobby).length;
    const minutes = (Date.now() - SSticker.roundStartedAt) / 60000;
    const pool = EVENTS.filter((e) => {
      if (!!e.wizard !== this.wizardMode) return false;
      if (e.holiday && !eventHooks.holidayActive(e.holiday)) return false;
      if (e.canSpawn && !e.canSpawn()) return false;
      const v = resolvedVars(e.path);
      const min = Number(v.minPlayers ?? e.minPlayers ?? 0);
      const max = Number(v.maxOccurrences ?? e.maxOccurrences ?? 20);
      return players >= min && minutes >= (e.earliest ?? 0) && (this.counts.get(e.id) ?? 0) < max;
    });
    if (!pool.length) return;
    const weights = pool.map((e) => (Math.max(0, Number(resolvedVars(e.path).weight ?? e.fallbackWeight)) || e.fallbackWeight) * (eventWeightMods.get(e.path) ?? 1));
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    let chosen = pool[0];
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) {
        chosen = pool[i];
        break;
      }
    }
    this.trigger(chosen.id);
  }
  trigger(id: string) {
    const e = EVENTS.find((x) => x.id === id);
    if (!e) return false;
    this.counts.set(e.id, (this.counts.get(e.id) ?? 0) + 1);
    log(LogCategory.Game, `random event: ${e.name}`);
    for (const p of world.players) if (p.isAdmin()) p.toChat(`<span class='adminnotice'>Random event: ${escapeHtml(e.name)}</span>`, ChatType.Admin);
    try {
      e.run();
    } catch (err) {
      console.warn(`event ${e.id} failed`, err);
    }
    return true;
  }
}

export const SSevents = Master.add(new EventSubsystem());
export const eventList = () => EVENTS.map((e) => ({ id: e.id, name: e.name }));
void explosion;

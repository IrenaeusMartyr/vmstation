// The frontier game, put together (a departure, docs/2026-12-21-frontier.md): every part of it is loaded here, and
// what keeps time is wound up here. In a station round these files define their types and do nothing else.
import { sectors, overmapHooks } from "../overmap/overmap";
import { tickSkies } from "../overmap/planet_life";
import { FACTIONS, FACTION_IDS, factionOfMind, factionOfMob, resetStandings, standings } from "./factions";
import { chart, clearCharts, isCharted } from "./charts";
import { deliverHooks } from "./consoles";
import { clearLogs, discoveryHooks, logbook, tickScanners } from "./discoveries";
import { clearAccords } from "./accords";
import { startSignals, tickSignals } from "./signals";
import { raidHooks, startRaids, tickRaids } from "./raids";
import { clearSigns } from "./signs";
import { clearOrders, did, ordersLines, tickOrders } from "./orders";
import { clearEvents, eventHooks, eventNews, tickEvents } from "./events";
import { startHires, tickHires } from "./hires";
import { clearRivals, tickRivals } from "./rivals";
import { startContracts, tallied, tickContracts } from "./contracts";
import { deedHooks, spend } from "./influence";
import { moveStorms } from "./hazards";
import { setLoginMusic } from "../ambience";
import { tickFlight } from "./flight";
import { tickDead } from "./respawn";
import { frontierGame, isFrontier } from "./mode";
import { payMarkers } from "./markers";
import { setupReach } from "./reach";
import { frontierHooks, frontierStatLines } from "./round";
import { sensorRange, speedFactor, stateOf, states, tickShips, note } from "./systems";
import { startTraffic, tickTraffic } from "./traffic";
import { deliver } from "./trade";
import "../overmap/setup";
import "./headsets";
import { assignPosts, musterAction, musterPacket } from "./muster";
import "./crew";
import "./helm";
import "./combat";
import "./sentry";
import { tickPlant } from "./plant";
import { clearFaults, tickFaults } from "./faults";
import { raise, smash } from "./works";
import { tickTowns, townLines } from "./towns";
import { clearAilments, tickAilments } from "./ailments";
import "./mess";
import { clearTrig, tickTrig } from "./trig";
import { startNeighbours } from "./neighbours";
import { chooseRound, hearsStation, onStation } from "./trouble";
import { STATION, clearAboard, pickStage, tickAboard } from "./aboard";
import { clearTurncoats, tickTurncoats } from "./turncoats";
import { clearCamps, tickCamps } from "./camps";
import { clearScience, tickLab } from "./lab";
import { knows } from "./knowledge";
import { weatherHooks } from "../weather";
import { tickTongues } from "./tongues";
import { clearWireless } from "./wireless";
import "./manual";
import "./candlewick";

if (isFrontier()) {
  setLoginMusic("sound/vm/space/theme_lantern.ogg");
  Object.assign(frontierGame, { musterPacket, musterAction, assignPosts, chooseRound, hearsStation, onStation, station: STATION, pickStage, crewOf: factionOfMind, statLines: frontierStatLines });
  overmapHooks.setup = () => {
    resetStandings();
    clearCharts();
    clearLogs();
    clearAccords();
    startRaids();
    clearRivals();
    clearEvents();
    clearFaults();
    clearScience();
    clearOrders();
    clearSigns();
    clearCamps();
    clearAboard();
    clearTurncoats();
    clearAilments();
    clearTrig();
    clearWireless();
    setupReach();
    startTraffic();
    startSignals();
    startContracts();
    startHires();
    startNeighbours();
  };
  overmapHooks.speed = speedFactor;
  overmapHooks.charted = (S, s) => isCharted(stateOf(S)?.faction ?? null, s);
  overmapHooks.chart = (S, s) => {
    const st = stateOf(S);
    if (st) chart(st.faction, s);
    else s.known = true;
  };
  overmapHooks.tick = () => {
    tickSkies();
    moveStorms();
    tickShips();
    for (const st of states.values()) {
      tickPlant(st);
      tickFaults(st);
    }
    tickFlight();
    tickTraffic();
    tickSignals();
    // A world on the sensors is a world on the chart
    for (const st of states.values()) {
      const r = sensorRange(st) * 0.6;
      for (const s of sectors.values()) {
        if (s.kind === "void" || s.kind === "ship" || isCharted(st.faction, s) || Math.hypot(s.x - st.S.x, s.y - st.S.y) > r) continue;
        chart(st.faction, s);
        note(st, `${s.name} on the sensors: charted.`);
      }
    }
  };
  deliverHooks.salvage = (st, hold, name) => deliver(st, `salvage from the ${name}`, hold, false, 40);
  discoveryHooks.worth = (f) => Math.max(1, ...[...states.values()].filter((st) => st.faction === f).map((st) => st.tune.finds));
  deliverHooks.chart = (f, id) => {
    const s = sectors.get(id);
    if (s) chart(f, s);
  };
  frontierHooks.tick = () => {
    payMarkers();
    tickScanners();
    tickContracts();
    tickDead();
    tickRaids();
    tickRivals();
    tickEvents();
    tickOrders();
    tickHires();
    tickLab();
    tickTowns();
    tickCamps();
    tickAboard();
    tickTurncoats();
    tickAilments();
    tickTrig();
    tickTongues();
  };
  const fed = weatherHooks.shrugs;
  weatherHooks.shrugs = (L) => fed(L) || knows(factionOfMob(L), "hides");
  raidHooks.smash = smash;
  // Rival crews put something up at a marker now and then, once they can afford to: it is there to be taken
  raidHooks.build = (M, side) => {
    if (standings[side].credits < 4000 || Math.random() > 0.4) return;
    const kind = Math.random() < 0.5 ? "mast" : "auger";
    if (raise(M, kind, side)) spend(side, kind === "mast" ? 1200 : 1000);
  };
  frontierHooks.orders = ordersLines;
  frontierHooks.towns = townLines;
  deedHooks.did = did;
  frontierHooks.news = eventNews;
  eventHooks.chartAll = () => {
    for (const f of FACTION_IDS) for (const s of sectors.values()) if (s.kind !== "void") chart(f, s);
  };
  frontierHooks.report.push((f) => {
    const first = logbook[f].filter((L) => L.first).length;
    return [`Logged ${logbook[f].length} things, ${first} of them before anyone else. Contracts done: ${tallied[f]}.`];
  });
}
export { FACTIONS };

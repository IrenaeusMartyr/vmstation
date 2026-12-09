// Boots the game layer: registers every content module, wires the hooks the net layer uses,
// loads the station map. import order matters a bit (base classes before subclasses)
import { setupMapTransitions } from "./space_transition";
import { cluwnify } from "./cluwne";
import { world } from "../engine/world";
import { loadTypetree } from "../engine/typetree";
import { registerType } from "../engine/registry";
import { Datum } from "../engine/datum";
import { Atom } from "../engine/atom";
import { Movable } from "../engine/movable";
import { Obj } from "../engine/obj";
import { Area } from "../engine/area";
import { Mob } from "../engine/mob";
import { settings } from "../config";
import { info, warn, log, LogCategory } from "../log";
import { game } from "./hooks";
import { db } from "../database/db";
import { Subsystem, Master } from "../controllers/master";
import type { Player } from "../net/player";
import { S2C, ChatType } from "@vmstation/shared";
import { escapeHtml } from "../engine/atom";

// content. Each of these registers its classes when imported
import "./mobs/living";
import "./mobs/human";
import "./mobs/taste";
import { ghostize, Observer } from "./mobs/observer";
import "./turfs/turfs";
import "./footsteps";
import "./ambience";
import "./language_sources";
import "./effects/effects";
import "./effects/gibs";
import "./items/suicide_acts";
import "./mobs/suicide";
import "./effects/smoke";
import "./effects/foam";
import "./effects/teleport";
import "./spells/spell";
import "./spells/wizard_spells";
import "./spells/wizard_spells2";
import "./spells/granters";
import "./antag/spellbook";
import "./objects/traps";
import "./objects/mines";
import "./antag/blood_contract";
import "./antag/brainwashing";
import "./antag/ert";
import "./effects/immovable_rod";
import "./effects/timestop";
import "./objects/structures";
import "./machinery/machinery";
import "./machinery/doors";
import "./machinery/airlock";
import "./machinery/autolathe";
import "./machinery/lights";
import "./machinery/stasis";
import "./items/items";
import "./items/chronosuit";
import "./items/his_grace";
import "./items/storage";
import "./items/stack_storage";
import "./speech";
import { deadchatBroadcast } from "./speech";
import "./atmos/air";
import "./atmos/breathing";
import "./atmos/machines";
import "./items/tanks";
import "./atmos/airalarm";
import "./atmos/firealarm";
import "./machinery/firelock_frame";
import "./atmos/atmosmachinery";
import "./atmos/pipes";
import "./atmos/binary_devices";
import "./atmos/trinary_devices";
import "./atmos/unary_devices";
import "./atmos/meter";
import "./atmos/miner";
import "./machinery/airlock_control";
import "./power/power";
import "./power/turbine";
import "./power/teg";
import "./radio";
import "./shuttle/shuttle";
import "./shuttle/emergency";
import "./shuttle/arrivals";
import "./machinery/computer";
import "./machinery/comms";
import "./explosion";
import "./economy";
import "./machinery/vending";
import "./combat/weapons";
import "./combat/species_melee";
import "./combat/revolvers";
import "./combat/chem_grenades";
import "./combat/melee_misc";
import "./combat/weaponry";
import "./medical/medical";
import "./medical/cloning";
import "./medical/defib";
import "./antag/antag";
import "./antag/traitor";
import "./antag/contractor";
import "./antag/changeling";
import "./antag/changeling_powers";
import "./antag/changeling_stings";
import "./antag/changeling_mutations";
import "./shuttle/console";
import "./shuttle/docker";
import "./shuttle/special";
import "./shuttle/assault_pod";
import "./antag/nukeops";
import "./antag/nuclear_challenge";
import "./antag/revolution";
import "./antag/wizard";
import "./antag/cult";
import "./antag/remove_all_antag";
import "./antag/gang";
import "./antag/blob/index";
import "./station_state";
import "./roundend";
import { Cyborg } from "./mobs/silicon";
import "./cargo/cargo";
import "./station_goals/goals";
import "./station_goals/bsa";
import "./station_goals/dna_vault";
import "./items/paperwork";
import "./items/library";
import "./mobs/simple";
import "./mobs/slime";
import "./mobs/drone";
import "./research/xenobiology";
import "./research/crossbreeding";
import "./research/crossbreeding_more";
import "./research/xenobio_console";
import { registerSlimeReactions } from "./reagents/slime_reactions";
import "./events/events";
import "./events/meteor_events";
import "./events/station_events";
import "./events/spacevines";
import "./events/antag_events";
import "./kitchen/kitchen";
import "./botany/seeds";
import "./botany/grown";
import "./botany/hydroponics";
import "./botany/seed_extractor";
import "./botany/biogenerator";
import "./botany/hydro_items";
import "./botany/replicapod";
import "./mining/mining";
import "./objects/janitorial";
import "./objects/safes_and_gym";
import "./objects/hearths";
import "./objects/frames";
import "./objects/disposals";
import { loadResearch } from "./research/research";
import { loadNaniteDesigns } from "./research/nanites";
import "./machinery/consoles";
import "./machinery/control_consoles";
import "./machinery/service_machines";
import "./machinery/gulag";
import "./machinery/science_machines";
import "./machinery/magnets";
import "./power/engine";
import "./power/solar";
import "./power/shieldwall";
import "./items/lightreplacer";
import "./items/flashlights";
import "./items/engineering_tools";
import "./items/engine_goggles";
import "./medical/cyberimps";
import "./medical/medical_tools";
import "./mobs/ventcrawl";
import "./items/misc_tools";
import "./items/service_items";
import "./items/secure_storage";
import "./items/pet_carrier";
import "./items/vape";
import "./items/uniforms";
import "./items/pockets";
import "./items/fancy";
import "./items/smoking";
import "./items/flamethrower";
import "./items/matches";
import "./items/light_bulbs";
import "./machinery/pod_control";
import "./religion/religion";
import "./disease/disease";
import "./disease/infective";
import "./objects/cleanables";
import "./disease/advance";
import "./disease/symptoms";
import "./disease/virology";
import "./mobs/pai";
import "./items/powersuit";
import "./medical/surgery";
import "./medical/cryo";
import "./kitchen/machines";
import "./kitchen/carts";
import "./kitchen/condiments";
import "./huds";
import "./hallucination";
import "./small_sprite";
import "./machinery/holodeck";
import "./mecha/mecha";
import "./mecha/equipment_base";
import "./mecha/weapons";
import "./mecha/tools";
import "./mecha/other_tools";
import "./mecha/medical_tools";
import "./mecha/models";
import "./mecha/construction";
import "./mecha/wreckage";
import "./mecha/ai_pilot";
import "./mecha/mecha_pilot";
import "./combat/medbeam";
import "./vehicles/vehicles";
import "./silicon/upload";
import "./silicon/borg_upgrades";
import "./silicon/ai_shells";
import "./antag/malf";
import "./antag/nightmare";
import "./antag/space_dragon";
import "./antag/pirates";
import "./antag/fugitives";
import "./antag/monkey";
import "./antag/clownops";
import "./antag/brothers";
import "./antag/xeno_organs";
import "./antag/xeno_structures";
import "./antag/xeno";
import "./machinery/gateway";
import { spawnRivers, digCaves } from "./mining/lavaland_gen";
import { pickSpaceRuins, placeLavaRuins } from "./ruins";
import "./machinery/door_assembly";
import "./antag/abductor";
import "./antag/abductor_glands";
import "./antag/abductor_machines";
import "./combat/anti_magic";
import "./botany/bees";
import "./silicon/assembly";
import "./botany/genes";
import "./medical/organs";
import "./medical/internal_organs/heart";
import "./medical/internal_organs/lungs";
import "./medical/internal_organs/liver";
import "./medical/internal_organs/stomach";
import "./medical/internal_organs/appendix";
import "./medical/internal_organs/tongue";
import "./medical/internal_organs/ears";
import "./medical/internal_organs/eyes";
import "./medical/internal_organs/tail";
import "./medical/internal_organs/vocal_cords";
import "./medical/traumas";
import "./status_effects";
import "./mining/regenerative_core";
import "./mining/necropolis";
import "./combat/pins";
import "./mobs/limbs";
import "./reagents/special";
import "./combat/grenades";
import "./items/gear";
import "./items/transforming";
import "./items/twohanded";
import "./items/candle";
import "./items/theft_tools";
import "./job_types";
import "./machinery/station";
import "./machinery/conveyors";
import "./machinery/announcer";
import "./items/assembly";
import "./atmos/bombs";
import "./items/rcd";
import "./items/scanners";
import "./machinery/requests";
import "./machinery/message_server";
import "./mobs/animals/farm";
import "./mobs/animals/pets";
import "./mobs/animals/morph";
import "./mobs/animals/spiders";
import "./mobs/animals/jungle";
import "./mobs/animals/aliens";
import "./mobs/animals/humanoids";
import "./mobs/animals/retaliate";
import "./mobs/animals/beasts";
import "./mobs/animals/critters";
import "./mobs/animals/bosses";
import { loadPoly } from "./mobs/animals/parrot";
import "./mining/mobs";
import "./mining/megafauna";
import "./mining/blood_drunk_miner";
import "./mining/hierophant";
import "./mining/legion";
import "./mining/bubblegum";
import "./mining/black_box";
import "./mining/drake";
import "./mining/processing";
import "./mining/silo";
import "./mining/fulton";
import "./mining/shelters";
import "./mining/minebot";
import "./mining/dwarves";
import "./mining/dwarf_industry";
import "./mining/lavaland_ruins";
import "./items/holosign";
import "./mining/labor";
import "./mining/marker_beacons";
import "./mining/kinetic";
import "./mining/gear";
import "./mining/crusher";
import "./items/clothing_toggles";
import "./items/crayons";
import "./items/flightsuit";
import "./medical/traumas_magic";
import "./combat/magic";
import "./combat/gonbola";
import "./forensics";
import "./antag/artefacts";
import "./events/wizard_events";
import "./weather";
import "./objects/posters";
import "./objects/flora";
import "./combat/shields";
import "./machinery/access_controller";
import "./objects/oddments";
import "./antag/constructs";
import "./antag/cult_runes";
import "./antag/cult_items";
import "./antag/cult_magic";
import "./antag/cult_structures";
import "./antag/cult_comms";
import "./antag/narsie";
import "./antag/wizard_gear";
import "./antag/wizard_summons";
import "./combat/magic_bolts_extra";
import "./objects/barsign";
import "./items/geiger";
import "./easter";
import "./holidays";
import "./mobs/golems";
import "./mobs/ethereal";
import "./mobs/felinids_moths";
import "./mobs/rare_species";
import "./mobs/jellypeople";
import "./mobs/luminescents";
import "./disease/transformations";
import "./nightshift";
import "./antag/highlander";
import "../admin/secrets";
import "./objects/barricades";
import "./objects/odd_structures";
import "./objects/mineral_objects";
import "./ctf";
import "./wishgranter";
import "./vr";
import "./shuttle/emergency_console";
import "./cargo/supplypod";
import "./machinery/scan_gate";
import "./machinery/dish_drive";
import "./machinery/fat_sucker";
import "./machinery/paystand";
import "./machinery/harvester";
import "./machinery/implantchair";
import "./power/rtg";
import "./computers/lapvend";
import "./medical/defib_mount";
import "./items/mode_tools";
import "./items/hand_tools";
import "./items/clothing_extras";
import "./items/emp_reactions";
import "./machinery/windoor_assembly";
import "./objects/small_structures";
import "./objects/structure_odds";
import "./objects/guillotine";
import "./objects/record_cabinets";
import "./objects/display_case";
import "./mobs/carrying";
import "./mining/gibtonite";
import "./turfs/turf_odds";
import "./ruins/hilberts_hotel";
import "./objects/structure_odds2";
import "./mining/anomalous_crystals";
import "./machinery/turrets";
import "./mining/aux_base";
import { loadChiselMessages } from "./items/soapstone";
import "./medical/limbgrower";
import "./mobs/embedding";
import "./mobs/zombies";
import "./antag/ninja";
import "./antag/sentient_disease";
import "./antag/clockcult";
import "./antag/clock_slab";
import "./antag/clock_scripts";
import "./antag/clock_apps";
import "./antag/clock_extras";
import "./antag/devil";
import "./mobs/guardian";
import "./items/fantasy";
import "./antag/revenant";
import "./mobs/monkey";
import "./antag/swarmer";
import "./antag/swarmer_ai";
import "./mining/fugu";
import "./mining/curse_blob";
import "./medical/traumas_special";
import "./antag/obsessed";
import "./mobs/animals/hostiles";
import "./mobs/animals/gorilla";
import "./mobs/animals/headslug";
import "./mime";
import "./machinery/syndicatebomb";
import "./obj_defense";
import "./items/instruments";
import "./items/chameleon";
import "./items/watertank";
import "./machinery/launchpad";
import "./religion/nullrod";
import "./religion/banners";
import "./items/plushes";
import "./mob_spawn";
import "./ghost_roles";
import "./machinery/newscaster";
import "./effects/mapping_helpers";
import "./machinery/idconsole";
import "./machinery/status_display";
import "./medical/ivdrip";
import "./machinery/keycard_auth";
import "./atmos/portable";
import "./machinery/monitors";
import "./machinery/suit_storage";
import "./items/gadgets";
import "./machinery/washing";
import "./machinery/arcade";
import "./machinery/orion";
import "./machinery/slots";
import "./items/implants";
import "./machinery/prisoner";
import "./machinery/medtech";
import "./cargo/bounties";
import "./items/hand_tele";
import "./items/swapper";
import "./items/scrolls";
import "./items/bscrystal";
import "./combat/net_snare";
import "./combat/tesla_projectile";
import "./items/choice_beacons";
import "./machinery/quantum_pad";
import "./atmos/construction";
import "./items/rpd";
import "./machinery/pipe_dispenser";
import "./objects/wallframes";
import "./machinery/camera_assembly";
import "./machinery/camera";
import "./machinery/camera_console";
import "./silicon/ai_verbs";
import "./silicon/malf_machines";
import "./objects/artstuff";
import "./items/office";
import "./genetics/mutations";
import "./genetics/console";
import "./telekinesis";
import "./components/earprotection";
import "./components/butchering";
import "./materials";
import "./items/flash";
import "./genetics/sequence_scanner";
import "./mobs/bots/bot";
import "./mobs/bots/secbot";
import "./mobs/bots/medbot";
import "./mobs/bots/cleanbot";
import "./mobs/bots/floorbot";
import "./mobs/bots/firebot";
import "./mobs/bots/honkbot";
import "./mobs/bots/construction";
import "./mobs/bots/ed209";
import "./mobs/bots/mulebot";
import "./items/cartridges";
import "./items/assembly2";
import "./power/singularity";
import "./items/photography";
import "./combat/martial";
import "./research/nanites";
import "./research/nanite_machines";
import "./machinery/construction";
import "./power/gravity";
import "./machinery/teleporter";
import "./objects/shields";
import "./atmos/atmos_control";
import "./research/servers";
import "./computers/ntnet";
import "./computers/programs";
import "./computers/hardware";
import "./computers/computer";
import "./computers/station_programs";
import "./research/experimentor";
import "./silicon/aicore";
import "./silicon/holopad";
import "./items/camera";
import "./objects/furniture";
import "./objects/transit_tubes";
import "./objects/comfy_chairs";
import "./turfs/mineral_turfs";
import "./mobs/spacemove";
import "./objects/ladders";
import { placeLostRadio } from "./machinery/jukebox";
import "./gamemodes/index";
import "./reagents/holder";
import "./reagents/effects";
import "./reagents/containers";
import "./reagents/machines";
import { loadReagents } from "./reagents/holder";
import "./content";
import { SSticker } from "./ticker";
import { statTabsFor } from "./verbs";
import "./mobs/ghost_verbs";
import { loadPrefs } from "./preferences";
import { loadLanguages } from "./languages";
import { loadQuirks } from "./quirks";
import { loadMoodEvents } from "./mood";
import "./mood_sources";
import "./slippery";
import { loadEmotes } from "./emotes";
import { loadDiseaseVars } from "./disease/disease";
import { loadJobs } from "./jobs";
import { setExpFromDb, setDbPlayerFlags, updateExp } from "./job_exp";
import { loadAntagReputation } from "./antag_rep";
import { loadRecentModes } from "./gamemodes/recent_modes";
import { loadRandomizedRecipes } from "./reagents/randomized";
import { gameOptions } from "./gamemodes/game_options";
import "../admin/admin";
import "../admin/one_click";
import "../admin/check_antagonists";
import "../admin/investigate";
import "../admin/shuttle_manipulator";
import "../admin/messages";
import "../admin/random_verbs";
import "../admin/admin_jump";
import { showLoginMessages } from "./client_verbs";
import { newPlayerLoginNotices } from "./lobby";
import "./vote";
import { forceMapConfig, loadMapList, loadStationConfig } from "./map_config";
import { Human } from "./mobs/human";
import { SSblackbox } from "./blackbox";

registerType("/datum", Datum);
registerType("/atom", Atom);
registerType("/atom/movable", Movable);
registerType("/obj", Obj);
registerType("/area", Area);
registerType("/mob", Mob);

const MAPS: Record<string, string> = {
  BoxStation: "map_files/BoxStation/BoxStation.json",
  MetaStation: "map_files/MetaStation/MetaStation.json",
  Deltastation: "map_files/Deltastation/DeltaStation2.json",
  PubbyStation: "map_files/PubbyStation/PubbyStation.json",
  MiniStation: "map_files/MiniStation/ministation.json",
  Donutstation: "map_files/Donutstation/Donutstation.json",
  /** A little station for checking lighting by eye (tools/scripts/port-scripts/make_lighting_test_map.py) */
  LightingTest: "map_files/debug/LightingTest.json",
  /** Hallways lined with fixtures, for walking around (same script) */
  LightingHalls: "map_files/debug/LightingHalls.json",
};

export async function bootGame() {
  const t0 = Date.now();
  info(`typetree: ${loadTypetree()} types`);
  loadLanguages();
  info(`quirks: ${loadQuirks()}`);
  info(`mood events: ${loadMoodEvents()}`);
  info(`emotes: ${loadEmotes()}`);
  info(`diseases: ${loadDiseaseVars()}`);
  info(`jobs: ${loadJobs()}`);
  const chem = loadReagents();
  registerSlimeReactions();
  info(`reagents: ${chem.reagents}, reactions: ${chem.reactions}`);
  const rnd = loadResearch();
  loadNaniteDesigns();
  info(`research: ${rnd.nodes} techweb nodes, ${rnd.designs} designs`);
  await db.init();
  // SSpersistence.Initialize()
  loadRecentModes();
  loadRandomizedRecipes();
  if (gameOptions.useAntagRep) loadAntagReputation();
  world.ghostizeHook = ghostize;

  // Centcom first (z1), then the station (z2), like the original
  world.loadMap("map_files/generic/CentCom.json", "centcom");
  // SSmapping.PreInit(): FORCE_MAP, or the map data/next_map.json names; then the maps that can be voted or rotated to
  const forced = process.env.VMSTATION_MAP || settings.server.map;
  const station = forced ? forceMapConfig(MAPS[forced] ?? MAPS.BoxStation, forced) : loadStationConfig();
  loadMapList();
  world.loadMap(station.stationJson(), "station");
  // Lavaland, for the miners (and the ashwalkers, and the lava dwarfs)
  if (process.env.VMSTATION_NO_LAVALAND !== "1") {
    const [lava] = world.loadMap("map_files/Mining/Lavaland.json", "mining");
    // SSmapping: the ruins, then the lava rivers, then the caves the random rocks rolled (with their monsters)
    let t = Date.now();
    if (process.env.VMSTATION_NO_RUINS !== "1") placeLavaRuins(lava);
    const ruinsMs = Date.now() - t;
    t = Date.now();
    spawnRivers(lava);
    const riversMs = Date.now() - t;
    t = Date.now();
    digCaves(lava);
    info(`lavaland: ruins ${ruinsMs}ms, rivers ${riversMs}ms, caves ${Date.now() - t}ms`);
  }
  // Deep space: an empty z crosslinked with the station through the map edges, with the russian DJ station
  const djStation: [string, number, number] = ["RandomRuins/SpaceRuins/DJstation.json", 118, 116];
  world.loadSpaceLevel("Deep Space", "space", 255, 255, process.env.VMSTATION_NO_RUINS === "1" ? [djStation] : pickSpaceRuins(255, 255, [djStation]));
  placeLostRadio();
  // SSpersistence: Poly's phrases, then the engraved messages from earlier rounds
  loadPoly();
  if (process.env.VMSTATION_ENV !== "testing") info(`engraved messages: ${loadChiselMessages()}`);
  // away mission for the gateway, one random pick per boot like the original awaymissionconfig
  const away = settings.game.awayMissions ?? [];
  if (away.length && process.env.VMSTATION_NO_AWAY !== "1") {
    const pick = away[Math.floor(Math.random() * away.length)];
    try {
      world.loadMap(pick, "away");
    } catch (e) {
      warn(`away mission ${pick} failed to load: ${(e as Error).message}`);
    }
  }
  // SSmapping: the levels linked through space are laid out
  setupMapTransitions();
  info(`game booted in ${Date.now() - t0}ms`);
  Master.initAll();
}

// ---- hooks for the net/auth layers ----
game.checkBan = async (ckey, ip) => {
  const bans = await db.activeBans(ckey, ip);
  const server = bans.find((b) => b.kind === "server");
  if (!server) return null;
  return `${server.reason} (${server.expires ? `expires ${new Date(server.expires).toUTCString()}` : "permanent"}, by ${server.aCkey})`;
};

game.banInfo = async (ckey) => {
  const bans = await db.activeBans(ckey);
  const b = bans.find((x) => x.kind === "server") ?? bans.find((x) => x.kind === "cluwne");
  if (!b) return null;
  return { reason: b.reason, expires: b.expires, admin: b.aCkey, bannedAt: b.bantime, kind: b.kind === "cluwne" ? "cluwne" : "server" };
};

game.ckeyForDiscord = (id, wanted) => db.ckeyForDiscord(id, wanted);

game.loadPlayer = async (p: Player) => {
  await loadPrefs(p);
  p.exp = await db.playtime(p.ckey);
  await setExpFromDb(p);
  for (const b of await db.activeBans(p.ckey)) {
    if (b.kind === "role" && b.role) p.roleBans.set(b.role, { until: b.expires, reason: b.reason });
    if (b.kind === "cluwne") p.cluwneUntil = b.expires || Number.MAX_SAFE_INTEGER;
  }
  await db.touchPlayer(p.ckey, p.discordId, p.key, p.ip, p.rank, SSticker.roundId);
  await setDbPlayerFlags(p);
};

game.playerConnected = (p: Player) => {
  if (p.mob) {
    p.mob.client = p;
    p.mob.updateHud();
    p.toChat("<span class='notice'>Reconnected. Welcome back!</span>");
  } else {
    p.inLobby = true;
    p.send(S2C.lobby, SSticker.lobbyPacket(p));
    showLoginMessages(p);
    newPlayerLoginNotices(p);
  }
  world.events.emit("playerConnected", p);
  // Admins get told
  for (const a of world.players) if (a.isAdmin() && a !== p) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} has connected.</span>`, ChatType.Admin);
  // Cluwne bans apply the second you log in, even mid round
  if (p.cluwneUntil > Date.now() && p.mob instanceof Human) cluwnify(p.mob, p);
};

game.playerDisconnected = (p: Player) => {
  for (const a of world.players) if (a.isAdmin() && a !== p) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} has disconnected.</span>`, ChatType.Admin);
};

game.statTabs = (p: Player) => statTabsFor(p);

/** Keeps orbiting ghosts glued to what they're orbiting */
class GhostSubsystem extends Subsystem {
  override name = "orbit";
  override wait = 1;
  override priority = 60;
  override fire() {
    for (const m of world.mobs) if (m instanceof Observer && m.orbiting) m.followOrbit();
  }
}
Master.add(new GhostSubsystem());

// SSblackbox.ReportDeath(): a human's death once the round has started, a cyborg's always
world.events.on("mobDeath", (m: Mob) => {
  if ((m instanceof Human && (SSticker.phase === "playing" || SSticker.phase === "ending")) || m instanceof Cyborg) SSblackbox.reportDeath(m);
});

world.events.on("mobDeath", (m: Mob) => {
  if (!(m instanceof Human) || !m.ckey) return;
  const t = m.getTurf();
  for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${escapeHtml(m.realName)} (${escapeHtml(m.ckey)}) has died at ${escapeHtml(t?.area.name ?? "?")}.</span>`, ChatType.Admin);
  // Original: the dead get told too, so they can come and point and laugh
  if (!m.suiciding) deadchatBroadcast(` has died at ${t?.area.name ?? "?"}.`, m.realName, { follow: m, type: "deathrattle" });
  log(LogCategory.Game, `${m.ckey}/${m.realName} died`);
});

void warn;

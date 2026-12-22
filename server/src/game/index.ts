// Boots the game layer: registers every content module, wires the hooks the net layer uses,
// loads the station map. import order matters a bit (base classes before subclasses)
import { setupMapTransitions } from "./space_transition";
import { cluwnify } from "./cluwne";
import { world } from "../engine/world";
import { loadTypetree, subtypesOf } from "../engine/typetree";
import { registerType } from "../engine/registry";
import { Datum } from "../engine/datum";
import { Atom } from "../engine/atom";
import { Movable } from "../engine/movable";
import { Obj } from "../engine/obj";
import { Area, ShuttleArea } from "../engine/area";
import { Mob } from "../engine/mob";
import { settings } from "../config";
import { info, warn, log, LogCategory } from "../log";
import { game } from "./hooks";
import { db, DatabaseUnavailable } from "../database/db";
import { messageAdmins } from "./announce";
import { Subsystem, Master } from "../controllers/master";
import { SSeconomy } from "./economy";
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
import "./preferences_toggles";
import "./ambience";
import "./language_sources";
import "./effects/effects";
import "./effects/gibs";
import "./items/suicide_acts";
import "./mobs/suicide";
import "./effects/smoke";
import "./effects/step_triggers";
import "./effects/countdown";
import "./effects/acid";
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
import "./fields";
import "./items/projectile_dampener";
import "./items/borg_chameleon";
import "./items/thrown_hats";
import "./items/devices_misc";
import "./items/beacon";
import "./items/blueprints";
import "./items/charter";
import "./items/ai_detector";
import "./items/chameleon_projector";
import "./items/traitor_devices";
import "./items/camera_bug";
import "./objects/structures";
import "./objects/closets";
import "./objects/body_bags";
import "./objects/crates";
import "./objects/windows";
import "./objects/tables";
import "./objects/grilles";
import "./objects/girders";
import "./objects/false_walls";
import "./objects/lattices";
import "./machinery/machinery";
import "./machinery/doors";
import "./machinery/airlock";
import "./machinery/autolathe";
import "./machinery/lights";
import "./machinery/stasis";
import "./items/items";
import "./items/multitool";
import "./items/chronosuit";
import "./items/chrono_eraser";
import "./items/his_grace";
import "./items/storage";
import "./items/wallets";
import "./mobs/human_hud";
import "./items/stack_storage";
import "./speech";
import { deadchatBroadcast } from "./speech";
import { returnAir } from "./atmos/air";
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
import "./power/port_gen";
import "./power/turbine";
import "./power/teg";
import "./radio";
import "./shuttle/shuttle";
import "./shuttle/emergency";
import "./shuttle/engines";
import "./shuttle/arrivals";
import "./machinery/computer";
import "./machinery/comms";
import "./explosion";
import "./economy";
import { scheduleInfo, validTimezone } from "./server_schedule";

import "./machinery/vending";
import "./combat/weapons";
import "./combat/revolvers";
import "./combat/rifles";
import "./combat/guns_ballistic";
import "./combat/guns_energy";
import "./combat/dueling";
import "./combat/guns_misc";
import "./combat/projectile_types";
import "./combat/beam_rifle";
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
import "./shuttle/pod_storage";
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
import "./research/crossbreeding/index";
import "./research/xenobio_console";
import { registerSlimeReactions } from "./reagents/slime_reactions";
import "./events/events";
import "./events/meteor_events";
import "./events/station_events";
import "./events/spacevines";
import "./events/antag_events";
import "./kitchen/kitchen";
import "./kitchen/master_chef";
import "./item_actions";
import "./kitchen/snacks";
import "./kitchen/customizables";
import "./kitchen/drinks";
import "./crafting/personal_crafting";
import "./kitchen/processor";
import "./kitchen/pizzabox";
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
import { SSresearch } from "./research/techweb";
import "./research/disks";
import "./research/production";
import "./research/destructive_analyzer";
import "./research/rdconsole";
import "./mining/redemption";
import "./mecha/mech_fabricator";
import { loadNaniteDesigns } from "./research/nanites";
import "./machinery/consoles";
import "./machinery/control_consoles";
import "./machinery/service_machines";
import "./machinery/chargers";
import "./machinery/space_heater";
import "./machinery/recharge_station";
import "./power/singularity_beacon";
import "./machinery/buttons";
import "./machinery/gulag";
import "./machinery/doppler_array";
import "./machinery/magnets";
import "./power/supermatter";
import "./power/proto_emitter";
import "./machinery/manned_turret";
import "./power/solar";
import "./power/shieldwall";
import "./items/lightreplacer";
import "./items/flashlights";
import "./items/engineering_tools";
import "./items/engine_goggles";
import "./medical/cyberimps";
import "./machinery/crew_monitor";
import "./mobs/ventcrawl";
import "./items/misc_tools";
import "./items/service_items";
import "./items/secure_storage";
import "./items/pet_carrier";
import "./items/vape";
import "./items/uniforms";
import "./items/pockets";
import "./items/fancy";
import "./items/backpacks";
import "./items/shoes";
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
import "./mecha/mecha_parts";
import "./mecha/mecha_actions";
import "./mecha/combat";
import "./mecha/ripley";
import "./mecha/medical";
import "./mecha/construction";
import "./mecha/wreckage";
import "./mecha/mecha_control_console";
import "./mecha/mech_bay";
import "./mecha/mecha_pilot";
import "./combat/medbeam";
import "./vehicles/vehicles";
import "./silicon/upload";
import "./silicon/borg_upgrades";
import "./silicon/robot_items";
import "./kitchen/candy";
import "./silicon/ai_shells";
import "./silicon/robot_wires";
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
import "./medical/drunkenness";
import "./medical/internal_organs/stomach";
import "./medical/internal_organs/appendix";
import "./medical/internal_organs/tongue";
import "./medical/internal_organs/ears";
import "./medical/internal_organs/eyes";
import "./medical/internal_organs/tail";
import "./medical/internal_organs/vocal_cords";
import "./medical/traumas";
import "./medical/traumas_mild";
import "./medical/traumas_severe";
import "./status_effects";
import "./status_unreached";
import "./effects/love_heart";
import "./mining/regenerative_core";
import "./mining/necropolis";
import "./mining/necropolis_loot";
import "./combat/pins";
import "./mobs/limbs";
import "./reagents/special";
import "./combat/grenades";
import "./items/gear";
import "./items/transforming";
import "./items/twohanded";
import "./items/candle";
import "./items/theft_tools";
import "./items/sheets";
import "./items/ai_upgrades";
import "./items/locator";
import "./fun_balloon";
import "./objects/forcefields";
import "./items/reactive_armour";
import "./job_types";
import "./machinery/station";
import "./machinery/smartfridge";
import "./machinery/conveyors";
import "./machinery/recycler";
import "./machinery/announcer";
import "./items/assembly";
import "./atmos/bombs";
import "./items/rcd";
import "./items/scanners";
import "./machinery/requests";
import "./machinery/message_server";
import "./mobs/animals/farm";
import "./mobs/animals/pets";
import "./mobs/animals/gondola";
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
import "./mining/legion_corpses";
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
import "./items/hardsuits";
import "./items/service_fabricators";
import "./items/pipe_cleaners";
import "./items/hot_potato";
import "./items/novelties";
import "./items/paint";
import "./items/crab17";
import "./objects/signs";
import "./items/powerfist";
import "./items/pneumatic_cannon";
import "./items/crayons";
import "./items/flightsuit";
import "./medical/traumas_magic";
import "./combat/magic";
import "./items/restraints";
import "./combat/gonbola";
import "./forensics";
import "./antag/artefacts";
import "./events/wizard_events";
import "./events/xeno_egg_delivery";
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
import "./mobs/rare_species";
import "./mobs/jellypeople";
import "./mobs/luminescents";
import "./disease/transformations";
import "./antag/highlander";
import "../admin/secrets";
import "./objects/barricades";
import "./objects/odd_structures";
import "./objects/mineral_objects";
import "./ctf";
import "./wishgranter";
import "./away_missions";
import "./vr";
import "./outfits_post_equip";
import "./effects/blessing";
import "./turfs/openspace";
import "./objects/stairs";
import "./procedural_mapping";
import "./machinery/drone_dispenser";
import "./shuttle/emergency_console";
import "./cargo/supplypod";
import "./cargo/express_console";
import "./machinery/scan_gate";
import "./machinery/dish_drive";
import "./machinery/fat_sucker";
import "./machinery/paystand";
import "./machinery/harvester";
import "./machinery/implantchair";
import "./power/rtg";
import "./power/supermatter_monitor";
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
import "./mobs/riding";
import "./items/grab";
import "./mining/gibtonite";
import "./turfs/turf_odds";
import "./turfs/fancy_floors";
import "./turfs/misc_platings";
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
import "./antag/clock_furniture";
import "./antag/clock_components";
import "./antag/clock_extras";
import "./turfs/clockwork_turfs";
import "./antag/devil";
import "./antag/infernal_contracts";
import "./mobs/guardian/index";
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
import "./items/cards_ids";
import "./items/cash";
import "./items/clothing_speech";
import "./items/plasmamen";
import "./items/hourglass";
import "./items/watertank";
import "./machinery/launchpad";
import "./religion/nullrod";
import "./religion/banners";
import "./items/plushes";
import "./mob_spawn";
import "./ghost_roles";
import "./machinery/newscaster";
import "./effects/mapping_helpers";
import "./effects/spawners";
import "./effects/bomb_spawner";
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
import "./silicon/multicam";
import "./silicon/ai_verbs";
import "./silicon/malf_machines";
import "./objects/artstuff";
import "./items/office";
import "./objects/bedsheets";
import "./dreaming";
import "./items/cosmetics";
import "./objects/watercloset";
import "./items/toys";
import "./items/eightball";
import "./items/paperplane";
import "./machinery/photocopier";
import "./items/paperbin";
import "./items/papercutter";
import "./genetics/mutations";
import "./genetics/console";
import "./telekinesis";
import "./components/earprotection";
import "./components/earhealing";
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
import "./items/pda";
import "./items/assembly2";
import "./power/singularity";
import "./items/photography";
import "./combat/martial";
import "./research/nanites";
import "./research/nanite_machines";
import "./research/nanite_programs/buffing";
import "./research/nanite_programs/healing";
import "./research/nanite_programs/rogue";
import "./research/nanite_programs/sensor";
import "./research/nanite_programs/suppression";
import "./research/nanite_programs/utility";
import "./research/nanite_programs/weapon";
import "./machinery/construction";
import "./power/gravity";
import "./machinery/teleporter";
import "./objects/shields";
import "./atmos/atmos_control";
import "./research/servers";
import "./research/experimentor";
import "./silicon/aicore";
import "./silicon/holopad";
import "./items/camera";
import "./objects/furniture";
import "./objects/mirrors";
import "./objects/transit_tubes";
import "./objects/chairs";
import "./objects/beds";
import "./turfs/mineral_turfs";
import "./mobs/spacemove";
import "./objects/ladders";
import { placeLostRadio } from "./machinery/jukebox";
import "./gamemodes/index";
import "./reagents/holder";
import "./reagents/effects";
import "./reagents/containers";
import "./reagents/machines";
import "./plumbing/ducts";
import "./plumbing/plumbers/plumb_machinery";
import "./plumbing/plumbers/acclimator";
import "./plumbing/plumbers/synthesizer";
import "./plumbing/plumbers/pumps";
import { loadReagents } from "./reagents/holder";
import "./content";
import { SSticker } from "./ticker";
import { statTabsFor } from "./verbs";
import "./mobs/ghost_verbs";
import "./mobs/ghost_examine";
import { loadPrefs, clientPrefsOf } from "./preferences";
import { setPlayerAge } from "./player_age";
import { loadLanguages } from "./languages";
import { loadQuirks } from "./quirks";
import { loadMoodEvents } from "./mood";
import "./mood_sources";
import "./slippery";
import "./emotes";
import { loadEmotes } from "./emote";
import { closeMapJobs, loadJobs } from "./jobs";
import { setExpFromDb, setDbPlayerFlags } from "./job_exp";
import { loadAntagReputation } from "./antag_rep";
import { loadRecentModes } from "./gamemodes/recent_modes";
import { loadRandomizedRecipes } from "./reagents/randomized";
import { gameOptions } from "./gamemodes/game_options";
import "../admin/admin";
import "../admin/one_click";
import "../admin/update_notice";
import "../admin/check_antagonists";
import { areaCoord, keyName } from "./investigate";
import "../admin/investigate";
import "../admin/shuttle_manipulator";
import "../admin/messages";
import "../admin/random_verbs";
import "../admin/verb_panel";
import "../admin/view_variables";
import "../admin/topic";
import "../admin/player_panel";
import "../admin/borgpanel";
import "../admin/callproc";
import "../admin/runtimes";
import "../admin/admin_verbs";
import "../admin/debug_verbs";
import "../admin/outfit_manager";
import "../admin/mass_edit_variables";
import "../admin/buildmode";
import "../admin/game_panel";
import "../admin/server_verbs";
import "../admin/sound_emitter";
import "../admin/schedule_panel";
import "../admin/mapping_verbs";
import "../admin/map_templates";
import "../admin/beaker_panel";
import "../admin/poll_management";
import "../admin/sdql2/query";
import "../admin/permissionedit";
import { loadPollData, refreshNewPolls } from "./polls";
import { loadAdmins } from "../admin/holder";
import "../admin/admin";
import { closePanel, openPanel } from "../admin/web_panel";
import { buildBanCache, isBanned, panicBunkerRefuses } from "../admin/sql_ban_system";
import { adminGreet } from "../admin/game_panel";
import "../admin/admin_jump";
import { showLoginMessages } from "./client_verbs";
import { newPlayerLoginNotices } from "./lobby";
import { reportAltAccounts } from "../admin/alts";
import { checkIpIntel } from "../admin/ipintel";
import "./vote";
import "./who";
import { SSmapping, forceMapConfig, loadMapList, loadStationConfig } from "./map_config";
import { placeLavalandMarks } from "./frontier/lavaland_marks";
import { setStationName } from "./station_name";
import { Human } from "./mobs/human";
import { SSblackbox } from "./blackbox";
import "../controllers/time_track";
import "./chat_output";
import "../net/inactivity";
import "./server_revision";
import "./overmap/overmap";
import "./overmap/helm";
import "./overmap/roles";
import "./overmap/engines";
import "./overmap/claims";
import "./overmap/clothing";
import "./overmap/seedship";
import "./overmap/spice";
import "./overmap/exploration";
import "./overmap/setup";
import { PLANETS, loadPlanets } from "./overmap/planets";
import { hasStation, isFrontier } from "./frontier/mode";
import { buildCandlewick } from "./frontier/candlewick";
import { FRONTIER_PLANETS } from "./frontier/worlds";
import { layOldStation } from "./frontier/oldstation";
import "./frontier/index";

registerType("/datum", Datum);
registerType("/atom", Atom);
registerType("/atom/movable", Movable);
registerType("/obj", Obj);
registerType("/area", Area);
registerType("/area/shuttle", ShuttleArea);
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

/** Lavaland's level: the outpost's map, its ruins, rivers and caves */
function loadLavaland() {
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
  return lava;
}

/** The gateway's far side */
function loadAwayMission() {
  // away mission for the gateway, one random pick per boot like the original awaymissionconfig
  const away = settings.game.awayMissions ?? [];
  if (away.length && process.env.VMSTATION_NO_AWAY !== "1") {
    const pick = away[Math.floor(Math.random() * away.length)];
    world.broadcast("<span class='boldannounce'>Loading away mission...</span>");
    try {
      world.loadMap(pick, "away");
      world.broadcast("<span class='boldannounce'>Away mission loaded.</span>");
    } catch (e) {
      warn(`away mission ${pick} failed to load: ${(e as Error).message}`);
    }
  }
}

/**
 * The rest of bootGame() for a frontier round (docs/2026-12-21-frontier.md): Candlewick in the station's place, the
 * worlds, and the Drift. No station, no away mission. The ships are loaded with the overmap (frontier/reach.ts)
 */
function bootFrontier(t0: number, station: ReturnType<typeof loadStationConfig> | null) {
  setStationName("the Lantern Reach");
  world.loadMap(buildCandlewick(), "port");
  if (process.env.VMSTATION_NO_LAVALAND !== "1") placeLavalandMarks(loadLavaland().z);
  PLANETS.push(...FRONTIER_PLANETS);
  if (process.env.VMSTATION_NO_PLANETS !== "1") loadPlanets();
  // The Drift: every derelict of deep space there is room for
  world.loadSpaceLevel("The Drift", "space", 255, 255, process.env.VMSTATION_NO_RUINS === "1" ? [] : pickSpaceRuins(255, 255, []));
  // The station of the other game, whichever map that is: a place in the Reach like the rest (frontier/oldstation.ts)
  if (station) {
    closeMapJobs();
    layOldStation(world.loadMap(station.stationJson(), "station", station.traits).map((l) => l.z));
    placeLostRadio();
    loadPoly();
    if (process.env.VMSTATION_ENV !== "testing") info(`engraved messages: ${loadChiselMessages()}`);
    loadAwayMission();
  }
  setupMapTransitions();
  info(`the frontier booted in ${Date.now() - t0}ms`);
  Master.initAll();
}

export async function bootGame() {
  const t0 = Date.now();
  info(`typetree: ${loadTypetree()} types`);
  loadLanguages();
  info(`quirks: ${loadQuirks()}`);
  info(`mood events: ${loadMoodEvents()}`);
  info(`emotes: ${loadEmotes()}`);
  info(`diseases: ${subtypesOf("/datum/disease").length}`);
  info(`jobs: ${loadJobs()}`);
  const chem = loadReagents();
  registerSlimeReactions();
  info(`reagents: ${chem.reagents}, reactions: ${chem.reactions}`);
  const rnd = SSresearch.load();
  loadNaniteDesigns();
  info(`research: ${rnd.nodes} techweb nodes, ${rnd.designs} designs`);
  await db.init();
  // world/New()'s load_admins()
  await loadAdmins();
  // world/New()'s load_poll_data()
  await loadPollData();
  // SSpersistence.Initialize()
  loadRecentModes();
  loadRandomizedRecipes();
  if (gameOptions.useAntagRep) loadAntagReputation();
  world.ghostizeHook = ghostize;
  world.pressureAt = (t) => returnAir(t).pressure();

  // SSeconomy (INIT_ORDER_ECONOMY 40) is up before the atoms (30): the budget cards in the lockers name their accounts
  Master.initBeforeAtoms(SSeconomy);
  // Centcom first (z1), then the station (z2), like the original
  world.loadMap("map_files/generic/CentCom.json", "centcom");
  // SSmapping.PreInit(): FORCE_MAP, or the map data/next_map.json names; then the maps that can be voted or rotated to
  const forced = process.env.VMSTATION_MAP || settings.server.map;
  const station = forced ? forceMapConfig(MAPS[forced] ?? MAPS.BoxStation, forced) : loadStationConfig();
  loadMapList();
  if (isFrontier()) return bootFrontier(t0, hasStation() ? station : null);
  closeMapJobs();
  const stationLevels = world.loadMap(station.stationJson(), "station", station.traits);
  // LoadGroup(): extra trait sets are ignored and levels without one get the defaults
  if (station.traits.length && station.traits.length !== stationLevels.length) warn(`WARNING: ${station.traits.length} trait sets specified for ${stationLevels.length} z-levels in ${station.mapPath}!`);
  // Lavaland, for the miners (and the ashwalkers, and the lava dwarfs)
  if (process.env.VMSTATION_NO_LAVALAND !== "1") loadLavaland();
  // Not in the original: the overmap's four planets, each a level of its own (overmap/planets.ts)
  if (process.env.VMSTATION_NO_PLANETS !== "1") loadPlanets();
  // Deep space: an empty z crosslinked with the station through the map edges, with the russian DJ station
  const djStation: [string, number, number] = ["RandomRuins/SpaceRuins/DJstation.json", 118, 116];
  world.loadSpaceLevel("Deep Space", "space", 255, 255, process.env.VMSTATION_NO_RUINS === "1" ? [djStation] : pickSpaceRuins(255, 255, [djStation]));
  placeLostRadio();
  // SSpersistence: Poly's phrases, then the engraved messages from earlier rounds
  loadPoly();
  if (process.env.VMSTATION_ENV !== "testing") info(`engraved messages: ${loadChiselMessages()}`);
  loadAwayMission();
  // SSmapping: the levels linked through space are laid out
  setupMapTransitions();
  info(`game booted in ${Date.now() - t0}ms`);
  Master.initAll();
}

// ---- hooks for the net/auth layers ----
game.scheduleInfo = () => scheduleInfo();
game.validTimezone = validTimezone;
game.checkBan = async (userkey, ip, key = userkey, isAdmin = false, discordId) => {
  try {
    const refused = await isBanned(key, userkey, ip, isAdmin, discordId);
    if (refused) return refused.desc;
    return await panicBunkerRefuses({ key, userkey }, isAdmin);
  } catch (e) {
    if (!(e instanceof DatabaseUnavailable)) throw e;
    // Nobody is let in on a ban list that couldn't be read
    log(LogCategory.Access, `Failed Login: ${key} - the database didn't answer the ban check`);
    messageAdmins(`${key} couldn't join: the database didn't answer the ban check.`);
    return "The server can't check its ban list right now. Try again in a moment.";
  }
};

game.banInfo = async (userkey, ip, discordId) => {
  // The server ban that turns the connection away (on the Discord account, the userkey or the address), else a cluwne
  // ban. Only shown on the web pages: the join's own check (checkBan) refuses when the database doesn't answer
  let b;
  try {
    b = (await db.bansMatching(userkey, ip || null, null, "Server", discordId))[0] ?? (await db.activeBans(userkey, undefined, discordId)).find((x) => x.kind === "cluwne");
  } catch (e) {
    if (e instanceof DatabaseUnavailable) return null;
    throw e;
  }
  if (!b) return null;
  return { reason: b.reason, expires: b.expires, admin: b.aUserkey, bannedAt: b.bantime, kind: b.kind === "cluwne" ? "cluwne" : "server" };
};

game.userkeyForDiscord = (id, wanted) => db.userkeyForDiscord(id, wanted);

game.loadPlayer = async (p: Player) => {
  await loadPrefs(p);
  p.exp = await db.playtime(p.userkey);
  await setExpFromDb(p);
  await buildBanCache(p);
  for (const b of await db.activeBans(p.userkey, undefined, p.discordId)) if (b.kind === "cluwne") p.cluwneUntil = b.expires || Number.MAX_SAFE_INTEGER;
  await setPlayerAge(p);
  await db.touchPlayer(p.userkey, p.discordId, p.key, p.ip, p.rank, SSticker.roundId);
  await setDbPlayerFlags(p);
};

game.checkConnection = (p, seen) => {
  void reportAltAccounts(p, seen);
  void checkIpIntel(p);
};

/** new_player/Login() */
function enterLobby(p: Player) {
  p.inLobby = true;
  p.send(S2C.lobby, SSticker.lobbyPacket(p));
  void refreshNewPolls(p);
  showLoginMessages(p);
  newPlayerLoginNotices(p);
}
world.events.on("enterLobby", enterLobby);

game.playerConnected = (p: Player) => {
  p.send(S2C.clientPrefs, clientPrefsOf(p.prefs));
  if (p.mob) {
    p.mob.client = p;
    p.mob.updateHud();
    p.toChat("<span class='notice'>Reconnected. Welcome back!</span>");
  } else {
    enterLobby(p);
  }
  world.events.emit("playerConnected", p);
  if (p.isAdmin()) adminGreet(p);
  // Admins get told
  for (const a of world.clients()) if (a.isAdmin() && a !== p) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} has connected.</span>`, ChatType.Admin);
  // Cluwne bans apply the second you log in, even mid round
  if (p.cluwneUntil > Date.now() && p.mob instanceof Human) cluwnify(p.mob, p);
};

game.playerDisconnected = (p: Player) => {
  world.events.emit("playerDisconnected", p);
  if (p.isAdmin()) adminGreet(p, true);
  for (const a of world.clients()) if (a.isAdmin() && a !== p) a.toChat(`<span class='adminnotice'>${escapeHtml(p.key)} has disconnected.</span>`, ChatType.Admin);
};

game.panelOpened = async (p: Player) => {
  await loadPrefs(p);
  p.send(S2C.clientPrefs, clientPrefsOf(p.prefs));
  openPanel(p);
};
game.panelClosed = closePanel;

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
// human/death()
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Human && SSticker.hasRoundStarted()) log(LogCategory.Game, `${keyName(m)} has died (BRUTE: ${m.getBruteLoss()}, BURN: ${m.getFireLoss()}, TOX: ${m.getToxLoss()}, OXY: ${m.getOxyLoss()}, CLONE: ${m.getCloneLoss()}) (${areaCoord(m)})`);
});

world.events.on("mobDeath", (m: Mob) => {
  if (!(m instanceof Human) || !m.userkey) return;
  const t = m.getTurf();
  for (const a of world.clients()) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>${escapeHtml(m.realName)} (${escapeHtml(m.userkey)}) has died at ${escapeHtml(t?.area.name ?? "?")}.</span>`, ChatType.Admin);
});
// living/death(): the dead hear of it, so they can come and point and laugh
world.events.on("mobDeath", (m: Mob) => {
  const T = m.getTurf();
  if (!m.mind?.name || !m.mind.active || !T || T.area.isType("/area/ctf")) return;
  deadchatBroadcast(` has died at <b>${escapeHtml(T.area.name)}</b>.`, `<b>${escapeHtml(m.mind.name)}</b>`, { follow: m, turf: T, type: "deathrattle" });
});

void warn;

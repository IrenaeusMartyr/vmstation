// verbs/debug.dm: the Debug, Fun and Mapping tab verbs. Debug-Game, air status in location, turning a human into a
// robot, blob, simple animal, alien or slime, making a pAI, Del-All, remaking the powernets, granting full access,
// assuming direct control, testing the atmos monitoring consoles and the areas, the robust quick dress shop, starting
// the singularity, the mob lists, the HUD datums, jumping to and spawning ruins, pumping a random event, the runtime
// viewer and reloading the configuration.
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Item } from "../engine/item";
import { Mob } from "../engine/mob";
import { isSubtype, resolvedVars, subtypesOf, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { reloadSettings } from "../config";
import { makePowernets } from "../game/power/power";
import { prompts } from "../game/input";
import { addVerb, adminContextItems } from "../game/verbs";
import { messageAdmins, messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { adminLookupFlw } from "../game/admin_links";
import { SSblackbox, FeedbackType } from "../game/blackbox";
import { SSticker } from "../game/ticker";
import { atmosanalyzerScan } from "../game/atmos/machines";
import { allCentcomAccess, allStationAccess, allSyndicateAccess } from "../game/access";
import { equipOutfit, outfitPath } from "../game/jobs";
import { Human } from "../game/mobs/human";
import { Observer, ghostize } from "../game/mobs/observer";
import { robotize } from "../game/mobs/silicon";
import { alienize, animalize, becomeOvermind, changeMobType, slimeize } from "../game/mobs/transform";
import { paiCandidates } from "../game/mobs/pai";
import { setUserkey } from "../game/mind";
import { TankControl } from "../game/atmos/atmos_control";
import { Emitter, RadCollector } from "../game/power/supermatter";
import { FieldGenerator, Singularity, SingularityGen } from "../game/power/singularity";
import { Smes } from "../game/power/smes";
import { SSevents } from "../game/events/events";
import { isStationLevel } from "../game/levels";
import { HUDS } from "../game/huds";
import { ruinLandmarks, seedRuins, ruinTemplates, type RuinTemplate } from "../game/ruins";
import { customOutfits } from "./outfit_manager";
import { errorCache } from "./runtimes";
import { atomArg, mobArg, yes } from "./random_verbs";
import { R_ADMIN, R_DEBUG, R_FUN } from "./rights";
import { viewVariablesOf } from "./view_variables";
import { globalProc } from "../engine/datum";

const usrName = (p: Player) => (p.mob ? keyName(p.mob) : p.userkey);
const tally = (name: string) => SSblackbox.recordFeedback(FeedbackType.Tally, "admin_verb", 1, name);
const adminLog = (text: string) => log(LogCategory.Admin, text);
/** alert("Wait until the game starts") */
const roundStarted = async (p: Player) => {
  if (SSticker.hasRoundStarted()) return true;
  await yes(p, "Wait until the game starts", "", ["OK"]);
  return false;
};
const invalidMob = (p: Player) => void yes(p, "Invalid mob", "", ["OK"]);

/** GLOB.Debug2 */
export let debug2 = false;

/** Debug2() */
function debugGame(p: Player) {
  if (!p.checkRights(R_DEBUG)) return;
  debug2 = !debug2;
  messageAdmins(`${usrName(p)} toggled debugging ${debug2 ? "on" : "off"}.`);
  adminLog(`${usrName(p)} toggled debugging ${debug2 ? "on" : "off"}.`);
  tally("Toggle Debug Two");
}

/** Cell(): the air where the admin stands */
function cell(p: Player) {
  const T = p.mob?.getTurf();
  if (!p.mob || !T) return;
  atmosanalyzerScan(p.mob, T, true);
  tally("Air Status In Location");
}

/** cmd_admin_robotize() */
async function makeRobot(p: Player, M: Mob) {
  if (!(await roundStarted(p))) return;
  if (!(M instanceof Human)) return invalidMob(p);
  adminLog(`${usrName(p)} has robotized ${M.userkey}.`);
  robotize(M);
}

/** cmd_admin_blobize() */
async function makeBlob(p: Player, M: Mob) {
  if (!(await roundStarted(p))) return;
  if (!(M instanceof Human)) return invalidMob(p);
  adminLog(`${usrName(p)} has blobized ${M.userkey}.`);
  becomeOvermind(M);
}

/** cmd_admin_animalize() */
async function makeAnimal(p: Player, M: Mob | null) {
  if (!(await roundStarted(p))) return;
  if (!M) return void yes(p, "That mob doesn't seem to exist, close the panel and try again.", "", ["OK"]);
  if (M.isType("/mob/dead/new_player")) return void yes(p, "The mob must not be a new_player.", "", ["OK"]);
  adminLog(`${usrName(p)} has animalized ${M.userkey}.`);
  if (p.mob) void animalize(M, p.mob);
}

/** makepAI(): a pAI device at a mob's turf, with a player of the admin's choice in it */
async function makePai(p: Player, T: Atom | null) {
  if (!p.mob || !T) return;
  const available = [...world.mobs].filter((C) => C.userkey);
  const labels = available.map((C) => `${C.name} (${C.userkey})`);
  const pick = await prompts.choose(p.mob, "Choose a player to play the pAI", labels);
  const choice = pick ? available[labels.indexOf(pick)] : null;
  if (!choice) return;
  if (!(choice instanceof Observer)) {
    const confirm = await prompts.choose(p.mob, `${choice.userkey} isn't ghosting right now. Are you sure you want to yank him out of them out of their body and place them in this pAI?`, ["Yes", "No"]);
    if (confirm !== "Yes") return;
  }
  const card = world.spawn<Item & { setPersonality(pai: Mob): void }>("/obj/item/paicard", T.getTurf());
  const pai = world.spawn<Mob>("/mob/living/silicon/pai", card);
  pai.name = (await prompts.text(choice, "pAI Name", "Enter your pAI name:", 64, "Personal AI")) ?? "";
  pai.realName = pai.name;
  setUserkey(pai, choice.userkey);
  card.setPersonality(pai);
  for (const candidate of [...paiCandidates]) if (candidate.userkey === choice.userkey) paiCandidates.splice(paiCandidates.indexOf(candidate), 1);
  tally("Make pAI");
}

/** cmd_admin_alienize() and cmd_admin_slimeize() */
async function makeXenoOrSlime(p: Player, M: Mob, what: "alien" | "slime") {
  if (!(await roundStarted(p))) return;
  if (!(M instanceof Human)) return invalidMob(p);
  if (what === "alien") alienize(M);
  else slimeize(M);
  tally(what === "alien" ? "Make Alien" : "Make Slime");
  adminLog(`${usrName(p)} made ${keyName(M)} into ${what === "alien" ? "an alien" : "a slime"} at ${areaCoord(M)}.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} made ${adminLookupFlw(M)} into ${what === "alien" ? "an alien" : "a slime"}.</span>`);
}

/** get_fancy_list_of_atom_types() and filter_fancy_list(): the type paths, the search narrowing them */
function fancyAtomTypes(filter: string): string[] {
  const all = ["/obj", "/turf", "/mob", "/area"].flatMap((b) => [b, ...subtypesOf(b)]);
  return filter ? all.filter((t) => t.includes(filter)) : all;
}

/** cmd_debug_del_all() */
async function delAll(p: Player, object: string) {
  if (!p.mob) return;
  const matches = fancyAtomTypes(object);
  if (!matches.length) return;
  const hsbitem = await prompts.choose(p.mob, "Choose an object to delete.", matches);
  if (!hsbitem) return;
  let counter = 0;
  for (const O of [...world.atoms.values()]) {
    if (O.destroyed || !O.isType(hsbitem)) continue;
    counter++;
    O.qdel();
  }
  adminLog(`${usrName(p)} has deleted all (${counter}) instances of ${hsbitem}.`);
  messageAdmins(`${usrName(p)} has deleted all (${counter}) instances of ${hsbitem}.`);
  tally("Delete All");
}

/** cmd_debug_make_powernets() */
function cmdMakePowernets(p: Player) {
  makePowernets();
  adminLog(`${usrName(p)} has remade the powernet. makepowernets() called.`);
  messageAdmins(`${usrName(p)} has remade the powernets. makepowernets() called.`);
  tally("Make Powernets");
}

/** cmd_admin_grantfullaccess(): a gold card with every access, slipped into their PDA or wallet if they have one */
async function grantFullAccess(p: Player, M: Mob) {
  if (!(await roundStarted(p))) return;
  const all = () => [...allStationAccess(), ...allCentcomAccess(), ...allSyndicateAccess()];
  if (M instanceof Human) {
    const H = M;
    const worn = H.slots.wear_id as (Item & { getId?(): Item | null }) | null;
    let id = (worn?.getId?.() ?? null) as (Item & { access: number[]; registeredName?: string; assignment?: string; updateLabel?(): void }) | null;
    if (id) {
      id.iconState = "gold";
      id.access = all();
    } else {
      id = world.spawn<Item & { access: number[]; registeredName?: string; assignment?: string; updateLabel?(): void }>("/obj/item/card/id/gold", H.loc);
      id.access = all();
      id.registeredName = H.realName;
      id.assignment = "Captain";
      id.updateLabel?.();
      if (worn) {
        if (worn.isType("/obj/item/pda")) {
          (worn as Item & { idCard: Item | null }).idCard = id;
          id.forceMove(worn);
        } else if (worn.isType("/obj/item/storage/wallet")) {
          (worn as Item & { frontId: Item | null }).frontId = id;
          id.forceMove(worn);
          worn.updateIcon();
        }
      } else H.equipToSlot(id, "wear_id");
    }
  } else invalidMob(p);
  tally("Grant Full Access");
  adminLog(`${usrName(p)} has granted ${M.userkey} full access.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} has granted ${e(M.userkey ?? "")} full access.</span>`);
}

/** cmd_assume_direct_control(): the admin takes the mob; whoever had it is made a ghost */
async function assumeDirectControl(p: Player, M: Mob) {
  if (M.userkey) {
    if ((await yes(p, `This mob is being controlled by ${M.userkey}. Are you sure you wish to assume control of it? ${M.userkey} will be made a ghost.`, "")) !== "Yes") return;
    ghostize(M, false);
  }
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} assumed direct control of ${e(M.name)}.</span>`);
  adminLog(`${usrName(p)} assumed direct control of ${M.name}.`);
  const adminmob = p.mob;
  p.setMob(M);
  if (adminmob instanceof Observer) adminmob.qdel();
  tally("Assume Direct Control");
}

/** cmd_admin_test_atmos_controllers() */
function testAtmosControllers(p: Player) {
  const dat: string[] = [];
  if (!SSticker.initialized) return p.toChat("Game still loading, please hold!");
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} used the Test Atmos Monitor debug command.</span>`);
  adminLog(`${usrName(p)} used the Test Atmos Monitor debug command.`);
  let badShit = 0;
  for (const console of world.instancesOf(TankControl)) {
    dat.push(`<h1>${e(console.name)} at ${areaCoord(console)}:</h1><br>`);
    if (console.inputTag === console.outputTag) {
      dat.push(`Error: input_tag is the same as the output_tag, "${e(console.inputTag)}"!<br>`);
      badShit++;
    }
    if (!console.inputInfo || !Object.keys(console.inputInfo).length) {
      dat.push(`Failed to find a valid outlet injector as an input with the tag ${e(console.inputTag)}.<br>`);
      badShit++;
    }
    if (!console.outputInfo || !Object.keys(console.outputInfo).length) {
      dat.push(`Failed to find a valid siphon pump as an outlet with the tag ${e(console.outputTag)}.<br>`);
      badShit++;
    }
    if (!badShit) dat.push("<B>STATUS:</B> NORMAL");
    else badShit = 0;
    dat.push("<br>");
  }
  p.openWindow({ id: "testatmoscontroller:main", kind: "browse", title: "Test Atmos Monitoring Consoles", width: 500, height: 750, data: { html: dat.join("") } });
}

/** typecacheof(station_areas_blacklist) */
const STATION_AREAS_BLACKLIST = ["/area/holodeck/rec_center", "/area/shuttle", "/area/engine/supermatter", "/area/science/test_area", "/area/space", "/area/solar", "/area/mine", "/area/ruin", "/area/asteroid"];

/** cmd_admin_areatest(): which areas lack an APC, an air alarm, a requests console, lights, a light switch, an intercom or a camera */
function areaTest(p: Player, onStation: boolean) {
  const dat: string[] = [];
  const areasAll: string[] = [];
  const withType = (path: string) => {
    const found: string[] = [];
    for (const a of world.atoms.values()) {
      if (!a.isType(path) || a.destroyed) continue;
      const T = a.getTurf();
      if (!T) {
        dat.push(`Skipped over ${e(a.name)} in invalid location, ${e(String(a.loc?.name ?? "null"))}.<br>`);
        continue;
      }
      if (!found.includes(T.area.type)) found.push(T.area.type);
    }
    return found;
  };
  if (!SSticker.initialized) return p.toChat("Game still loading, please hold!");
  let logMessage: string;
  if (onStation) {
    dat.push("<b>Only checking areas on station z-levels.</b><br><br>");
    logMessage = "station z-levels";
  } else logMessage = "all z-levels";
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} used the Test Areas debug command checking ${e(logMessage)}.</span>`);
  adminLog(`${usrName(p)} used the Test Areas debug command checking ${logMessage}.`);
  for (const A of world.areas.values()) {
    if (onStation) {
      const turfs = [...world.areas.values()].filter((x) => x.type === A.type).flatMap((x) => x.turfs);
      const picked = turfs.length ? turfs[Math.floor(Math.random() * turfs.length)] : null;
      if (picked && isStationLevel(picked.z) && !areasAll.includes(A.type) && !STATION_AREAS_BLACKLIST.some((b) => isSubtype(A.type, b))) areasAll.push(A.type);
    } else if (!areasAll.includes(A.type)) areasAll.push(A.type);
  }
  // APCs: an area with a second one is listed as having several
  const areasWithAPC: string[] = [];
  const areasWithMultipleAPCs: string[] = [];
  for (const APC of world.atoms.values()) {
    if (!APC.isType("/obj/machinery/power/apc") || APC.destroyed) continue;
    const A = (APC as Atom & { area?: { type: string } | null }).area ?? APC.getTurf()?.area ?? null;
    if (!A) {
      dat.push(`Skipped over ${e(APC.name)} in invalid location, ${e(String(APC.loc?.name ?? "null"))}.`);
      continue;
    }
    if (!areasWithAPC.includes(A.type)) areasWithAPC.push(A.type);
    else if (areasAll.includes(A.type)) areasWithMultipleAPCs.push(A.type);
  }
  const areasWithAirAlarm = withType("/obj/machinery/airalarm");
  const areasWithRC = withType("/obj/machinery/requests_console");
  const areasWithLight = withType("/obj/machinery/light");
  const areasWithLS = withType("/obj/machinery/light_switch");
  const areasWithIntercom = withType("/obj/item/radio/intercom");
  const areasWithCamera = withType("/obj/machinery/camera");
  const without = (have: string[]) => areasAll.filter((a) => !have.includes(a));
  const section = (title: string, list: string[]) => {
    if (!list.length) return;
    dat.push(`<h1>${title}</h1>`);
    for (const areatype of list) dat.push(`${areatype}<br>`);
  };
  section("AREAS WITHOUT AN APC:", without(areasWithAPC));
  section("AREAS WITH MULTIPLE APCS:", areasWithMultipleAPCs);
  section("AREAS WITHOUT AN AIR ALARM:", without(areasWithAirAlarm));
  section("AREAS WITHOUT A REQUEST CONSOLE:", without(areasWithRC));
  section("AREAS WITHOUT ANY LIGHTS:", without(areasWithLight));
  section("AREAS WITHOUT A LIGHT SWITCH:", without(areasWithLS));
  section("AREAS WITHOUT ANY INTERCOMS:", without(areasWithIntercom));
  section("AREAS WITHOUT ANY CAMERAS:", without(areasWithCamera));
  // only when nothing at all was found: the "with" lists, as written
  if (!(areasWithAPC.length || areasWithMultipleAPCs.length || areasWithAirAlarm.length || areasWithRC.length || areasWithLight.length || areasWithLS.length || areasWithIntercom.length || areasWithCamera.length)) dat.push("<b>No problem areas!</b>");
  p.openWindow({ id: "testareas:main", kind: "browse", title: "Test Areas", width: 500, height: 750, data: { html: dat.join("") } });
}

/** A dresscode: a plain outfit type, or one of the custom outfits */
type Dresscode = { path: string; vars?: Record<string, unknown>; name: string } | "Naked";

/** robust_dress_shop() */
export async function robustDressShop(p: Player): Promise<Dresscode | null> {
  if (!p.mob) return null;
  const outfits = new Map<string, string | null>([["Naked", null], ["Custom", null], ["As Job...", null]]);
  for (const path of subtypesOf("/datum/outfit")) {
    if (isSubtype(path, "/datum/outfit/job")) continue;
    const v = resolvedVars(path);
    if (v.canBeAdminEquipped === false || v.canBeAdminEquipped === 0) continue;
    outfits.set(String(v.name ?? "Naked"), path);
  }
  const dresscode = await prompts.choose(p.mob, "Robust quick dress shop: Select outfit", [...outfits.keys()]);
  if (dresscode === null) return null;
  const path = outfits.get(dresscode);
  if (path) return { path, name: dresscode };
  if (dresscode === "Naked") return "Naked";
  if (dresscode === "As Job...") {
    const jobOutfits = new Map<string, string>();
    for (const jp of subtypesOf("/datum/outfit/job")) {
      const v = resolvedVars(jp);
      if (v.canBeAdminEquipped === false || v.canBeAdminEquipped === 0) continue;
      jobOutfits.set(String(v.name ?? "Naked"), jp);
    }
    const job = await prompts.choose(p.mob, "Robust quick dress shop: Select job equipment", [...jobOutfits.keys()]);
    const jp = job ? jobOutfits.get(job) : undefined;
    return jp ? { path: jp, name: job! } : null;
  }
  // Custom
  const selected = await prompts.choose(p.mob, "Robust quick dress shop: Select outfit", customOutfits.map((O) => O.name));
  const O = customOutfits.find((x) => x.name === selected);
  return O ? { path: O.type, vars: O.vars, name: O.name } : null;
}

/** cmd_admin_dress(): a ghost is made a human first */
async function selectEquipment(p: Player, M: Mob) {
  if (!(M instanceof Human || M instanceof Observer)) return invalidMob(p);
  const dresscode = await robustDressShop(p);
  if (!dresscode) return;
  let deletePocket = false;
  let H: Human;
  if (M instanceof Observer) {
    const made = await changeMobType(M, p.mob, "/mob/living/carbon/human", null, null, true);
    if (!(made instanceof Human)) return;
    H = made;
  } else {
    H = M;
    // saves a lot of time for admins and coders alike
    if (H.slots.l_store || H.slots.r_store || H.slots.s_store) {
      if ((await yes(p, "Drop Items in Pockets? No will delete them.", "Robust quick dress shop")) === "No") deletePocket = true;
    }
  }
  tally("Select Equipment");
  for (const I of H.getEquippedItems(deletePocket)) I.qdel();
  if (dresscode !== "Naked") equipOutfit(H, dresscode.path, { outfitVars: dresscode.vars });
  H.updateIcon();
  const name = dresscode === "Naked" ? "Naked" : dresscode.path;
  adminLog(`${usrName(p)} changed the equipment of ${keyName(H)} to ${name}.`);
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} changed the equipment of ${adminLookupFlw(H)} to ${e(name)}.</span>`);
}

/** startSinglo(): the emitters on, the field generators up, a singularity at each generator and every SMES charging */
async function startSinglo(p: Player) {
  if ((await yes(p, "Are you sure? This will start up the engine. Should only be used during debug!", "")) !== "Yes") return;
  for (const E of world.instancesOf(Emitter)) if (E.anchored) E.active = true;
  for (const F of world.instancesOf(FieldGenerator)) {
    if (F.active !== 0) continue;
    // FG_CHARGING, FG_WELDED
    (F as unknown as { active: number }).active = 1;
    (F as unknown as { fgState: number }).fgState = 2;
    F.power = 250;
    F.anchored = true;
    F.warmingUp = 3;
    F.startFields();
    F.updateIcon();
  }
  globalProc.addTimer(() => {
    for (const G of world.instancesOf(SingularityGen)) {
      if (!G.anchored) continue;
      const S = world.spawn<Singularity>("/obj/singularity", G.getTurf(), { startingEnergy: 50 });
      S.energy = 1750;
      S.currentSize = 7;
      S.icon = "icons/effects/224x224";
      S.iconState = "singularity_s7";
      S.pixelX = -96;
      S.pixelY = -96;
      S.gravPull = 0;
      S.dissipate = 0;
    }
  }, 3000);
  for (const Rad of world.instancesOf(RadCollector)) {
    if (!Rad.anchored) continue;
    if (!Rad.loadedTank) {
      const Plasma = world.spawn<Item & { air: { setMoles(g: string, n: number): void } }>("/obj/item/tank/internals/plasma", Rad);
      Plasma.air.setMoles("plasma", 70);
      Rad.drainratio = 0;
      Rad.loadedTank = Plasma as unknown as RadCollector["loadedTank"];
      Plasma.forceMove(Rad);
    }
    if (!Rad.active) Rad.togglePower();
  }
  for (const SMES of world.instancesOf(Smes)) if (SMES.anchored) SMES.inputAttempt = true;
}

/** cmd_debug_mob_lists() */
async function debugMobLists(p: Player) {
  if (!p.mob) return;
  const which = await prompts.choose(p.mob, "Which list?", ["Players", "Admins", "Mobs", "Living Mobs", "Dead Mobs", "Clients", "Joined Clients"]);
  const mobs = [...world.mobs];
  const names = (list: { name?: string; key?: string }[]) => list.map((x) => e(String(x.name ?? x.key ?? ""))).join(",");
  switch (which) {
    case "Players": return p.toChat(names(mobs.filter((m) => m.client)));
    case "Admins": return p.toChat([...world.players].filter((x) => x.isAdmin()).map((x) => e(x.key)).join(","));
    case "Mobs": return p.toChat(names(mobs));
    case "Living Mobs": return p.toChat(names(mobs.filter((m) => !m.isType("/mob/dead") && m.stat !== 3)));
    case "Dead Mobs": return p.toChat(names(mobs.filter((m) => m.isType("/mob/dead") || m.stat === 3)));
    case "Clients": return p.toChat([...world.players].map((x) => e(x.key)).join(","));
    case "Joined Clients": return p.toChat(names(mobs.filter((m) => m.client && !m.isType("/mob/dead/new_player"))));
  }
}

/** debug_huds(): view the variables of GLOB.huds[i] */
async function debugHuds(p: Player) {
  if (!p.mob) return;
  const i = await prompts.num(p.mob, "Debug HUDs", "i");
  if (i === null) return;
  const hud = HUDS[i];
  if (hud) viewVariablesOf(p, hud);
}

/** GLOB.ruin_landmarks with their names made unique */
function ruinNames(): Map<string, Atom & { ruinTemplate?: RuinTemplate }> {
  const names = new Map<string, Atom & { ruinTemplate?: RuinTemplate }>();
  for (const ruinLandmark of ruinLandmarks) {
    const original = ruinLandmark.ruinTemplate?.name ?? ruinLandmark.name;
    let name = original;
    let count = 1;
    while (names.has(name)) name = `${original} (${++count})`;
    names.set(name, ruinLandmark);
  }
  return names;
}

/** jump_to_ruin() */
async function jumpToRuin(p: Player) {
  if (!p.mob) return;
  const names = ruinNames();
  const ruinname = await prompts.choose(p.mob, "Jump to Ruin: Select ruin", [...names.keys()]);
  const landmark = ruinname ? names.get(ruinname) : undefined;
  if (!landmark) return;
  p.mob.forceMove(landmark.getTurf()!);
  p.toChat(`<span class='name'>${e(landmark.ruinTemplate?.name ?? landmark.name)}</span>`);
  p.toChat(`<span class='italics'>${e(landmark.ruinTemplate?.description ?? "")}</span>`);
}

/** place_ruin(): seedRuins() with only the chosen ruin on its levels */
async function placeRuin(p: Player) {
  if (!p.mob) return;
  const exists = new Map<string, Atom>();
  for (const L of ruinLandmarks) if (L.ruinTemplate) exists.set(L.ruinTemplate.path, L);
  const names = new Map<string, [RuinTemplate, string, string] | null>();
  names.set("---- Space Ruins ----", null);
  for (const t of ruinTemplates("/datum/map_template/ruin/space", "RandomRuins/SpaceRuins")) names.set(t.name, [t, "space", "/area/space"]);
  names.set("---- Lava Ruins ----", null);
  for (const t of ruinTemplates("/datum/map_template/ruin/lavaland", "RandomRuins/LavaRuins")) names.set(t.name, [t, "lavaland", "/area/lavaland/surface/outdoors/unexplored"]);
  const ruinname = await prompts.choose(p.mob, "Spawn Ruin: Select ruin", [...names.keys()]);
  const data = ruinname ? names.get(ruinname) : null;
  if (!data) return;
  const [template, trait, area] = data;
  const already = exists.get(template.path);
  if (already) {
    const response = await yes(p, `There is already a ${template.name} in existence.`, "Spawn Ruin", ["Jump", "Place Another", "Cancel"]);
    if (response === "Jump") return void p.mob.forceMove(already.getTurf()!);
    if (response === "Cancel") return;
  }
  const len = ruinLandmarks.length;
  for (const lvl of world.levelsWithTrait(trait)) seedRuins(lvl, Math.max(1, template.cost), area, [{ ...template, alwaysPlace: true }]);
  if (ruinLandmarks.length > len) {
    const landmark = ruinLandmarks[ruinLandmarks.length - 1];
    adminLog(`${usrName(p)} randomly spawned ruin ${ruinname} at (${landmark.x},${landmark.y},${landmark.z}).`);
    p.mob.forceMove(landmark.getTurf()!);
    p.toChat(`<span class='name'>${e(template.name)}</span>`);
    p.toChat(`<span class='italics'>${e(template.description ?? "")}</span>`);
  } else p.toChat(`<span class='warning'>Failed to place ${e(template.name)}.</span>`);
}

/** pump_random_event() */
function pumpRandomEvent(p: Player) {
  SSevents.nextEvent = world.time;
  messageAdminsHtml(`<span class='adminnotice'>${e(usrName(p))} pumped a random event.</span>`);
  tally("Pump Random Event");
  adminLog(`${usrName(p)} pumped a random event.`);
}

/** view_runtimes(): GLOB.error_cache.show_to() */
function viewRuntimes(p: Player) {
  errorCache.showTo(p, null, false);
}

/** reload_configuration() */
async function reloadConfiguration(p: Player) {
  if (!p.checkRights(R_DEBUG)) return;
  if ((await yes(p, "Are you absolutely sure you want to reload the configuration from the default path on the disk, wiping any in-round modificatoins?", "Really reset?", ["No", "Yes"])) === "Yes") reloadSettings();
}

const isMobTarget = (a: Atom) => a instanceof Mob;

addVerb({ name: "Debug2", label: "Debug-Game", category: "Debug", rights: R_DEBUG, run: (p) => debugGame(p) });
addVerb({ name: "Cell", label: "Air Status in Location", category: "Debug", rights: R_DEBUG, run: (p) => cell(p) });
addVerb({ name: "cmd_admin_robotize", label: "Make Robot", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Make Robot"); if (M) await makeRobot(p, M); } });
addVerb({ name: "cmd_admin_blobize", label: "Make Blob", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Make Blob"); if (M) await makeBlob(p, M); } });
addVerb({ name: "cmd_admin_animalize", label: "Make Simple Animal", category: "Fun", rights: R_FUN, run: async (p, a) => makeAnimal(p, await mobArg(p, a, "Make Simple Animal")) });
addVerb({ name: "makepAI", label: "Make pAI", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Make pAI"); if (M) await makePai(p, M); } });
addVerb({ name: "cmd_admin_alienize", label: "Make Alien", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Make Alien"); if (M) await makeXenoOrSlime(p, M, "alien"); } });
addVerb({ name: "cmd_admin_slimeize", label: "Make slime", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Make slime"); if (M) await makeXenoOrSlime(p, M, "slime"); } });
addVerb({ name: "cmd_debug_del_all", label: "Del-All", category: "Debug", rights: R_DEBUG, run: async (p) => { if (p.mob) await delAll(p, (await prompts.text(p.mob, "Del-All", "object", 256)) ?? ""); } });
addVerb({ name: "cmd_debug_make_powernets", label: "Make Powernets", category: "Debug", rights: R_DEBUG, run: (p) => cmdMakePowernets(p) });
addVerb({ name: "cmd_admin_grantfullaccess", label: "Grant Full Access", category: "Admin", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Grant Full Access"); if (M) await grantFullAccess(p, M); } });
addVerb({ name: "cmd_assume_direct_control", label: "Assume direct control", category: "Admin", rights: R_ADMIN, run: async (p, a) => { const M = await mobArg(p, a, "Assume direct control"); if (M) await assumeDirectControl(p, M); } });
addVerb({ name: "cmd_admin_test_atmos_controllers", label: "Test Atmos Monitoring Consoles", category: "Mapping", rights: R_DEBUG, run: (p) => testAtmosControllers(p) });
addVerb({ name: "cmd_admin_areatest", label: "Test Areas", category: "Mapping", rights: R_DEBUG, run: (p) => areaTest(p, false) });
addVerb({ name: "cmd_admin_areatest_station", label: "Test Areas (STATION Z)", category: "Mapping", rights: R_DEBUG, run: (p) => areaTest(p, true) });
addVerb({ name: "cmd_admin_areatest_all", label: "Test Areas (ALL)", category: "Mapping", rights: R_DEBUG, run: (p) => areaTest(p, false) });
addVerb({ name: "cmd_admin_dress", label: "Select equipment", category: "Fun", rights: R_FUN, run: async (p, a) => { const M = await mobArg(p, a, "Select equipment"); if (M) await selectEquipment(p, M); } });
addVerb({ name: "startSinglo", label: "Start Singularity", category: "Debug", rights: R_DEBUG, run: (p) => startSinglo(p) });
addVerb({ name: "cmd_debug_mob_lists", label: "Debug Mob Lists", category: "Debug", rights: R_DEBUG, run: (p) => debugMobLists(p) });
addVerb({ name: "debug_huds", label: "Debug HUDs", category: "Debug", rights: R_DEBUG, run: (p) => debugHuds(p) });
addVerb({ name: "jump_to_ruin", label: "Jump to Ruin", category: "Debug", rights: R_DEBUG, run: (p) => jumpToRuin(p) });
addVerb({ name: "place_ruin", label: "Spawn Ruin", category: "Debug", rights: R_DEBUG, run: (p) => placeRuin(p) });
addVerb({ name: "view_runtimes", label: "View Runtimes", category: "Debug", rights: R_DEBUG, run: (p) => viewRuntimes(p) });
addVerb({ name: "pump_random_event", label: "Pump Random Event", category: "Debug", rights: R_DEBUG, run: (p) => pumpRandomEvent(p) });
addVerb({ name: "reload_configuration", label: "Reload Configuration", category: "Debug", rights: R_DEBUG, run: (p) => reloadConfiguration(p) });

// the "mob in GLOB.mob_list" verbs on the right click menu
adminContextItems.push((p, target) => {
  if (!isMobTarget(target)) return [];
  const items: { label: string; verb: string; args: Record<string, unknown> }[] = [];
  if (p.checkRights(R_FUN)) {
    for (const [label, verb] of [["Make Robot", "cmd_admin_robotize"], ["Make Blob", "cmd_admin_blobize"], ["Make Simple Animal", "cmd_admin_animalize"], ["Make pAI", "makepAI"], ["Make Alien", "cmd_admin_alienize"], ["Make slime", "cmd_admin_slimeize"], ["Select equipment", "cmd_admin_dress"]]) items.push({ label, verb, args: { id: target.id } });
  }
  if (p.checkRights(R_ADMIN)) {
    items.push({ label: "Grant Full Access", verb: "cmd_admin_grantfullaccess", args: { id: target.id } });
    items.push({ label: "Assume direct control", verb: "cmd_assume_direct_control", args: { id: target.id } });
  }
  return items;
});
void atomArg;
void typeExists;
void outfitPath;

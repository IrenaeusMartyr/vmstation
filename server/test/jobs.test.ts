// Per-job spawn code: job access, after_spawn() and the outfits' pre_equip()/post_equip(), security departments,
// officer scaling, minimal access, the silicon jobs, plasmamen suits, and the role names from preferences
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("jobs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const J = await import("../src/game/jobs");
  const { settings } = await import("../src/config");
  const { ACCESS, allStationAccess } = await import("../src/game/access");
  const { SSticker } = await import("../src/game/ticker");
  const { volunteers } = await import("./helpers/ghost_role");
  const { Backbag, SecurityDepartment } = await import("../src/net/player");
  const naming = await import("../src/game/mobs/naming");
  const { processLink } = await import("../src/game/preferences");
  const { prompts } = await import("../src/game/input");
  const { AI, Cyborg } = await import("../src/game/mobs/silicon");
  await bootGame();
  SSticker.phase = "playing";
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  let n = 0;
  const spawn = (rank: string, setup?: (p: any) => void, species?: string) => {
    const [p] = volunteers(`job${n++}`) as any[];
    p.prefs.realName = `Crew Member ${String.fromCharCode(65 + n)}`;
    setup?.(p);
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.realName = h.name = p.prefs.realName;
    h.backbag = p.prefs.backpack; // copy_to()
    if (species) h.setSpecies(species);
    p.setMob(h);
    const chat: string[] = [];
    h.toChat = p.toChat = (m: string) => chat.push(m);
    const M = J.equipRank(h, rank, false, p) as any;
    M.chat = chat;
    return M;
  };

  // Access: the captain has everything, officers and the warden get maintenance by config
  assert.deepEqual(J.JOBS.get("Captain")!.getAccess().sort(), allStationAccess().sort());
  settings.game.securityHasMaintAccess = true;
  J.jobState.minimalAccess = true;
  assert.ok(J.JOBS.get("Warden")!.getAccess().includes(ACCESS.maint_tunnels), "warden maint by config");
  settings.game.securityHasMaintAccess = false;
  assert.ok(!J.JOBS.get("Assistant")!.getAccess().includes(ACCESS.maint_tunnels), "minimal assistants have no maint");
  J.jobState.minimalAccess = false;
  assert.ok(J.JOBS.get("Assistant")!.getAccess().includes(ACCESS.maint_tunnels), "a skeleton crew's assistants do");

  // The minimal access threshold
  J.applyMinimalAccessThreshold(settings.game.minimalAccessThreshold + 1);
  assert.ok(J.jobState.minimalAccess);
  J.applyMinimalAccessThreshold(1);
  assert.ok(!J.jobState.minimalAccess);

  // Officer slots scale with the crew
  J.resetJobs();
  const officer = J.JOBS.get("Security Officer")!;
  J.setupOfficerPositions(80);
  assert.equal(officer.totalPositions, 10, "80 players, one officer per 8");
  J.resetJobs();
  assert.equal(officer.totalPositions, officer.initialTotalPositions, "back to its own slots next round");

  // The welcome messages, the account memory and mind traits
  const cap = spawn("Captain");
  assert.ok(cap.chat.some((m: string) => m.includes("You are the Captain.")) && cap.chat.some((m: string) => m.includes("Prefix your message with :h")));
  assert.ok(cap.mind.memory.includes("Your account ID is"), "account id remembered");
  assert.ok(cap.mind.traits.has(Trait.DiskVerifier), "the captain's mind trait");
  assert.equal(cap.slots.wear_id.registeredName, cap.realName);

  // Backbag preference
  const asst = spawn("Assistant", (p) => (p.prefs.backpack = Backbag.LeatherSatchel));
  assert.ok(asst.slots.back?.isType("/obj/item/storage/backpack/satchel/leather"), "leather satchel");
  assert.ok(asst.slots.w_uniform?.isType("/obj/item/clothing/under/color"), "a coloured jumpsuit");
  const sci = spawn("Scientist", (p) => (p.prefs.backpack = Backbag.DepartmentSatchel));
  assert.ok(sci.slots.back?.isType("/obj/item/storage/backpack/satchel/tox"), "the science satchel");

  // Clown: a clown name (their preferred one), and clumsiness mutadone can't cure
  const clown = spawn("Clown", (p) => (p.prefs.customNames = { clown: "Honkers Mcgee" }));
  assert.equal(clown.realName, "Honkers Mcgee");
  assert.equal(clown.slots.wear_id.registeredName, "Honkers Mcgee", "the ID follows the name");
  const { getDNA } = await import("../src/game/genetics/dna");
  assert.ok(getDNA(clown).mutations.some((M: any) => M.type === "/datum/mutation/human/clumsy" && M.mutadoneProof));
  const mime = spawn("Mime");
  assert.ok(mime.miming && (await import("../src/game/strings")).namesFile("mime").includes(mime.realName), "a mime name and the vow");

  // The second cook and the second lawyer dress differently
  const cook1 = spawn("Cook");
  const cook2 = spawn("Cook");
  assert.ok(!cook1.slots.wear_suit?.isType("/obj/item/clothing/suit/apron/chef") && cook2.slots.wear_suit?.isType("/obj/item/clothing/suit/apron/chef"));
  assert.ok(cook1.slots.back.contents.some((i: any) => i.isType("/obj/item/storage/box/ingredients")), "an ingredient box");
  assert.ok((await import("../src/game/combat/martial")).martialArtOf(cook1), "close quarters cooking");
  spawn("Lawyer");
  const lawyer2 = spawn("Lawyer");
  assert.ok(lawyer2.slots.w_uniform?.isType("/obj/item/clothing/under/rank/civilian/lawyer/purpsuit"));
  assert.ok(spawn("Curator").getLanguageHolder().omnitongue, "the curator speaks everything");
  const det = spawn("Detective");
  assert.ok(!det.slots.wear_mask || det.slots.wear_mask.lit, "the detective's cigarette is lit");

  // Security departments: the preferred one, its headset, armband and access
  const sec = spawn("Security Officer", (p) => (p.prefs.preferedSecurityDepartment = SecurityDepartment.Medical));
  assert.ok(sec.chat.some((m: string) => m.includes("You have been assigned to Medical!")));
  assert.ok(sec.slots.ears?.isType("/obj/item/radio/headset/headset_sec/alt/department/med"));
  assert.ok(sec.slots.wear_id.access.includes(ACCESS.medical));
  assert.ok(sec.slots.w_uniform.attachedAccessory?.isType("/obj/item/clothing/accessory/armband/medblue"));
  const sec2 = spawn("Security Officer", (p) => (p.prefs.preferedSecurityDepartment = SecurityDepartment.None));
  assert.ok(!sec2.chat.some((m: string) => m.includes("You have")), "no department wanted, none given");

  // Plasmamen get their job's envirosuit
  const plasma = spawn("Botanist", undefined, "plasmaman");
  assert.ok(plasma.slots.w_uniform?.isType("/obj/item/clothing/under/plasmaman/botany"), "the botany envirosuit");
  assert.ok(plasma.slots.head?.isType("/obj/item/clothing/head/helmet/space/plasmaman/botany"), "and helmet");
  // The emergency box's belt tank, full at ten atmospheres as in the original's outfit, in suit storage on the envirosuit, breathed from
  const tank = plasma.slots.s_store;
  assert.equal(tank?.type, "/obj/item/tank/internals/plasmaman/belt/full", "the full belt tank in suit storage");
  assert.equal(tank.iconState, "plasmaman_tank_belt", "the emergency box tank's sprite");
  assert.equal(plasma.internal, tank, "internals on");
  assert.ok(Math.abs(tank.air.pressure() - 10 * 101.325) < 1, "1013 kPa");
  assert.ok(!plasma.held.some(Boolean), "nothing in the hands");
  assert.ok(plasma.slots.back.contents.some((c: any) => c.isType("/obj/item/plant_analyzer")), "the botanist's analyzer, kept from suit storage, in the bag");
  // Without an exosuit the envirosuit's suit storage holds the plasma tank and nothing else
  const apron = plasma.slots.wear_suit;
  assert.ok(apron, "the botanist's apron");
  plasma.unequip(apron);
  assert.equal(plasma.slots.s_store, tank, "the tank stays on the envirosuit when the apron comes off");
  const pen = world.spawn<any>("/obj/item/pen", plasma.getTurf());
  assert.equal(plasma.canEquip(pen, "s_store", true), false, "nothing else");
  plasma.unequip(tank);
  assert.equal(plasma.canEquip(tank, "s_store", true), true, "the tank goes back");
  plasma.equipToSlot(tank, "s_store");
  const uniform = plasma.slots.w_uniform;
  plasma.unequip(uniform);
  assert.ok(!plasma.slots.s_store && tank.loc === plasma.getTurf(), "it falls with the envirosuit");
  const human = spawn("Botanist");
  human.unequip(human.slots.wear_suit);
  assert.equal(human.canEquip(world.spawn<any>("/obj/item/tank/internals/plasmaman", human.getTurf()), "s_store", true), false, "a jumpsuit holds nothing in suit storage");

  // The silicons: the human becomes an AI or a cyborg, named from their preferences
  const ai = spawn("AI", (p) => (p.prefs.customNames = { ai: "HAL 9001" }));
  assert.ok(ai instanceof AI && ai.realName === "HAL 9001", "the AI with its preferred name");
  const borg = spawn("Cyborg", (p) => (p.prefs.customNames = { cyborg: "Robby" }));
  assert.ok(borg instanceof Cyborg && borg.realName === "Robby" && borg.connectedAi === ai, "a named cyborg slaved to the AI");

  // Names in preferences go through reject_bad_name()
  assert.equal(naming.rejectBadName("  john  smith "), "John Smith");
  assert.equal(naming.rejectBadName("Unknown"), null);
  assert.equal(naming.rejectBadName("<b>bold</b>"), null);
  const [pp] = volunteers("prefs") as any[];
  pp.toChat = () => {};
  pp.openWindow = () => {};
  (prompts as any).text = async () => "great honk";
  await processLink(pp, { preference: "deity", task: "input" });
  (prompts as any).choose = async (_u: any, _t: string, list: string[]) => list.find((x) => x === "Science" || x === "Grey Duffel Bag") ?? null;
  await processLink(pp, { preference: "sec_dept", task: "input" });
  await processLink(pp, { preference: "bag", task: "input" });
  assert.deepEqual([pp.prefs.customNames.deity, pp.prefs.preferedSecurityDepartment, pp.prefs.backpack], ["Great Honk", "Science", "Grey Duffel Bag"]);
  (prompts as any).text = async () => "";
  await processLink(pp, { preference: "cyborg", task: "input" });
  assert.equal(pp.prefs.customNames.cyborg, naming.DEFAULT_CYBORG_NAME, "an empty cyborg name is the default");
});

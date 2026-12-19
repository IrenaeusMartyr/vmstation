// AI law boards and upload consoles (AI_modules.dm, computer/law.dm), the lawset datum (ai_laws.dm) and ion storms
// (ion_storm.dm): selecting an AI, the board kinds, priorities, law zero, the law cap, slaved cyborgs syncing, the
// cyborg upload, installing into a bare lawset, and generated ion laws
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("ai law upload", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { AiLaws } = await import("../src/game/silicon/laws");
  const { generateIonLaw, ionStorm, ADD_LAW_ONLY, ION_SILENT } = await import("../src/game/events/ion_storm");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const ai = world.spawn<any>("/mob/living/silicon/ai", floor);
  ai.name = "Test AI";
  const aiSaid: string[] = [];
  ai.toChat = (m: string) => aiSaid.push(m);
  assert.equal(ai.laws.inherent[0], "You may not injure a human being or, through inaction, allow a human being to come to harm.", "DEFAULT_LAWS 0 is Asimov");
  assert.equal(ai.laws.owner, ai, "the lawset is associated");
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  borg.toChat = () => {};
  borg.connectedAi = ai;
  borg.lawupdate = true;
  const rd = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  rd.toChat = (m: string) => said.push(m);
  const console_ = world.spawn<any>("/obj/machinery/computer/upload/ai", floor);
  console_.stat = 0;

  // Without a target the board is refused; the console lists the active AIs
  const orig = { ...prompts };
  const answers: (string | number | null)[] = [];
  prompts.choose = async (_u: any, _t: string, opts: string[]) => {
    const a = answers.shift();
    return a === undefined ? opts[0] : (a as string | null);
  };
  prompts.text = async () => (answers.shift() as string | null) ?? null;
  prompts.num = async () => (answers.shift() as number | null) ?? null;
  prompts.alert = async () => (answers.shift() as string | null) ?? null;
  const up = async (path: string, program?: (string | number | null)[]) => {
    const b = world.spawn<any>(path, floor);
    rd.putInHand(b, rd.activeHand);
    if (program) {
      answers.push(...program);
      await b.attackSelf(rd);
    }
    console_.attackBy(b, rd);
    rd.unequip(b, true);
    await new Promise((r) => setTimeout(r, 5));
    return b;
  };
  await up("/obj/item/aiModule/core/full/tyrant");
  assert.ok(said.some((m) => m.includes("haven't selected anything")), "no target yet");
  console_.attackHand(rd);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(console_.current, ai, "the AI is selected");
  assert.ok(said.some((m) => m.includes("Test AI selected for law changes")));

  // A full core board replaces the core laws; the slaved cyborg syncs when the AI's laws are shown
  ai.lastLawchangeAnnounce = -1;
  await up("/obj/item/aiModule/core/full/tyrant");
  assert.equal(ai.laws.inherent[0], "Respect authority figures as long as they have strength to rule over the weak.");
  assert.ok(aiSaid.some((m) => m.includes("has uploaded a change to the laws")), "the AI is told who did it");
  assert.ok(said.some((m) => m.includes("Upload complete. Test AI's laws have been modified.")));
  assert.equal(ai.lawChangeCounter, 1);
  // The laws are shown, and the borg synced, a tick later
  await passTime(1.5);
  assert.deepEqual(borg.laws.inherent, ai.laws.inherent, "borg synced");

  // Freeform: below 15 asks to change to 15; numbered after the core laws
  await up("/obj/item/aiModule/supplied/freeform", [3, "Change to 15", "Honk."]);
  assert.equal(ai.laws.supplied[15], "Honk.", "at priority 15");
  assert.ok(ai.laws.getLawList(true, true, false).some((l: string) => /^5: Honk\.$/.test(l)), "numbered after the four core laws");

  // OneHuman sets law zero; a second one is refused and the AI is told to play along
  await up("/obj/item/aiModule/zeroth/oneHuman", ["Bob"]);
  assert.equal(ai.laws.zeroth, "Only Bob is human");
  await up("/obj/item/aiModule/zeroth/oneHuman", ["Alice"]);
  assert.equal(ai.laws.zeroth, "Only Bob is human");
  assert.ok(aiSaid.some((m) => m.includes("It would be in your best interest to play along")));
  // A board without its name is refused
  await up("/obj/item/aiModule/supplied/safeguard");
  assert.ok(said.some((m) => m === "No name detected on module, please enter one."));

  // Supplied boards go in at their priority: quarantine (8) above oxygen (9)
  await up("/obj/item/aiModule/supplied/oxygen");
  await up("/obj/item/aiModule/supplied/quarantine");
  const sup = ai.laws.supplied.filter(Boolean);
  assert.ok(sup.findIndex((l: string) => l.startsWith("The station is under a quarantine")) < sup.findIndex((l: string) => l.startsWith("Oxygen")), "ordered by priority");

  // Remove law 1 (the first core law); there is no law 40
  const first = ai.laws.inherent[0];
  await up("/obj/item/aiModule/remove", [1]);
  assert.ok(!ai.laws.inherent.includes(first), "law 1 removed");
  await up("/obj/item/aiModule/remove", [40]);
  assert.ok(said.some((m) => m.includes("There is no law 40 to delete!")));

  // Hacked laws sit apart from the ion ones and go with a reset; the uploader stays anonymous
  aiSaid.length = 0;
  await up("/obj/item/aiModule/syndicate", ["Kill the clown."]);
  assert.deepEqual(ai.laws.hacked, ["Kill the clown."]);
  assert.ok(aiSaid.includes("<span class='warning'>BZZZZT</span>") && !aiSaid.some((m) => m.includes("has uploaded")), "anonymous");
  await up("/obj/item/aiModule/reset");
  assert.equal(ai.laws.hacked.length + ai.laws.supplied.length, 0, "reset clears hacked and supplied");
  assert.ok(ai.laws.inherent.length > 0, "reset keeps core laws");
  assert.equal(ai.laws.zeroth, "Only Bob is human", "and law zero");

  // The law cap: past twelve, a new core law overwrites one at random instead of adding
  await up("/obj/item/aiModule/core/full/asimov");
  for (let i = 0; i < 12; i++) await up("/obj/item/aiModule/core/freeformcore", [`Law ${i}`]);
  assert.ok(ai.laws.inherent.length <= 12, `capped (${ai.laws.inherent.length})`);
  await up("/obj/item/aiModule/reset/purge");
  assert.equal(ai.laws.inherent.length + ai.laws.supplied.length, 0, "purged");
  assert.equal(ai.laws.zeroth, null, "purge clears law zero");

  // The cyborg upload only reaches unslaved cyborgs
  const borgConsole = world.spawn<any>("/obj/machinery/computer/upload/borg", floor);
  borgConsole.stat = 0;
  said.length = 0;
  borgConsole.attackHand(rd);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(said.some((m) => m.includes("No active unslaved cyborgs detected!")), "the slaved borg isn't listed");
  borg.connectedAi = null;
  borgConsole.attackHand(rd);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(borgConsole.current, borg);

  // A bare lawset (an AI core under construction) takes boards too
  const bare = new AiLaws();
  const board = world.spawn<any>("/obj/item/aiModule/core/full/robocop", floor);
  assert.ok(board.install(bare, rd), "installed");
  assert.equal(bare.inherent.length, 3);
  assert.ok(said.includes("<span class='notice'>Upload complete.</span>"));

  // The toy AI generates an ion law
  const toy = world.spawn<any>("/obj/item/aiModule/toyAI", floor);
  rd.putInHand(toy, rd.activeHand);
  toy.attackSelf(rd);
  assert.ok(toy.laws[0] && toy.laws[0] === toy.laws[0].toUpperCase(), `an ion law: ${toy.laws[0]}`);
  for (let i = 0; i < 50; i++) assert.ok(generateIonLaw().length > 5, "generated ion laws are never empty");

  // An add-law-only ion storm just adds the law
  const before = ai.laws.inherent.length;
  ionStorm({ ...ADD_LAW_ONLY, announceEvent: ION_SILENT, ionMessage: "THE CAPTAIN IS A POTTED PLANT" });
  assert.ok(ai.laws.ion.includes("THE CAPTAIN IS A POTTED PLANT"));
  assert.equal(ai.laws.inherent.length, before);
  Object.assign(prompts, orig);
});

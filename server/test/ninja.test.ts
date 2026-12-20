// The space ninja (modules/ninja, antagonists/ninja)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("space ninja", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Stat, NODROP } = await import("../src/engine/mob");
  const ninja = await import("../src/game/antag/ninja");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;

  // A ninja comes fully equipped, every suit button there from the start
  const { prompts } = await import("../src/game/input");
  const chat: string[] = [];
  const h = ninja.createSpaceNinja(here);
  h.client = stub();
  h.userkey = "ninja";
  h.doAfter = async () => true;
  h.doMob = async () => true;
  h.toChat = (m: string) => void chat.push(m);
  const n = new ninja.Ninja();
  assert.equal(n.helpingStation, false, "the Syndicate's unless told otherwise");
  mindOf(h).addAntagDatum(n);
  assert.ok(chat.some((m) => m.includes("Your current objectives:")), "the objectives announced");
  const suit = h.slots.wear_suit;
  assert.ok(suit instanceof ninja.NinjaSuit, "the suit");
  assert.ok(suit.energyKatana instanceof ninja.EnergyKatana, "and its katana");
  assert.ok(n.objectives.length >= 2 && n.objectives.at(-1)!.explanationText.includes("alive"), "objectives, ending with survival");
  assert.equal(h.actions.filter((a: any) => a.id.startsWith("ninja_")).length, 9, "nine buttons");
  h.useAction("ninja_smoke");
  assert.ok(chat.at(-1)!.includes("suit offline"), "nothing works offline");

  // Initializing locks the suit on; the first line comes at once
  suit.sDelay = 1;
  chat.length = 0;
  await suit.toggleOnOff();
  assert.ok(chat[0].includes("Now initializing..."));
  const { Master } = await import("../src/controllers/master");
  const waitFor = async (cond: () => boolean) => {
    for (const until = Date.now() + 15000; Date.now() < until && !cond(); ) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  await waitFor(() => suit.sInitialized && !suit.sBusy);
  assert.ok(suit.sInitialized, "SpiderOS online");
  assert.ok(suit.itemFlags & NODROP, "locked on");
  assert.equal(suit.nGloves!.iconState, "s-ninjan");

  // Stealth costs power and makes you hard to see
  suit.toggleStealth();
  assert.ok(suit.stealth && h.alpha === 50, "cloaked");
  suit.cancelStealth();
  assert.equal(h.alpha, 255);

  // A throwing star in hand
  for (const x of [...h.held]) if (x) h.dropItem(x);
  suit.ninjastar();
  assert.ok(h.held.some((x: any) => x?.isType("/obj/item/throwing_star/ninja")) && h.throwMode, "a star, ready to throw");
  for (const x of [...h.held]) if (x) h.dropItem(x);

  // Draining an APC with the gloves
  const apc = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.cell && a.cell.charge > 500) as any;
  assert.ok(apc, "an apc to drain");
  suit.nGloves!.candrain = true;
  suit.cell!.charge = 0;
  const before = apc.cell.charge;
  assert.equal(await suit.nGloves!.touch(apc, true), true, "a drain ends the click");
  assert.ok(apc.cell.charge < before && suit.cell!.charge > 0, "power stolen");
  assert.ok(!apc.locked, "and the APC hacked open");
  // A cell, then a person: the shock doesn't end the click, so the hand goes on
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", at(1));
  cell.charge = 500;
  const had = suit.cell!.charge;
  await suit.nGloves!.touch(cell, true);
  assert.equal(cell.charge, 0);
  assert.equal(suit.cell!.charge, had + 500);
  const bystander = world.spawn<any>("/mob/living/carbon/human", at(1));
  suit.cell!.charge = 5000;
  assert.equal(await suit.nGloves!.touch(bystander, true), false, "the shock goes on to the hand");
  assert.equal(suit.cell!.charge, 4000, "a thousand per shock");
  // Something with no power: on to the hand as well
  assert.equal(await suit.nGloves!.touch(world.spawn<any>("/obj/item/pen", at(1)), true), false);
  suit.nGloves!.candrain = false;

  // The energy net carries a victim off to the holding facility, stripped to the uniform and shoes
  const victim = world.spawn<any>("/mob/living/carbon/human", at(2));
  victim.client = stub();
  const { equipOutfit } = await import("../src/game/jobs");
  equipOutfit(victim, "/datum/outfit/job/assistant");
  const shoes = victim.slots.shoes;
  suit.cell!.charge = 9000;
  suit.sCoold = 0;
  const choose = prompts.choose;
  prompts.choose = async (_u: any, _t: string, options: string[]) => options.find((o) => o.startsWith(`${victim.name} (`)) ?? null;
  await suit.ninjanet();
  prompts.choose = choose;
  const net = at(2).contents.find((c: any) => c instanceof ninja.EnergyNet);
  assert.ok(net && victim.buckledTo === net, "netted");
  net.check = 0;
  net.process();
  assert.ok(net.destroyed && !victim.buckledTo, "released from the net");
  assert.equal(victim.slots.shoes, shoes, "still has the shoes");
  assert.ok(!victim.slots.head && !victim.slots.wear_id, "but nothing else");

  // The katana: recall it from the floor
  const k = suit.energyKatana!;
  h.unequip(k, true);
  k.forceMove(at(4));
  suit.sCoold = 0;
  suit.ninjaSwordRecall();
  await waitFor(() => h.holds(k));
  assert.ok(h.holds(k), "caught");

  // A data disk never has research on it
  const disk = world.spawn<any>("/obj/item/disk/tech_disk", at(0));
  suit.attackBy(disk, h);
  assert.ok(chat.at(-1)!.includes("No research information detected."), "a blank disk has nothing the suit lacks");
  // A departure: a disk holding a node the suit lacks is copied into the suit and wiped
  const full = world.spawn<any>("/obj/item/disk/tech_disk", at(0));
  full.storedResearch.researchNodeId("bluespace_basic", true, false, false);
  assert.ok(!suit.storedResearch.researchedNodes.has("bluespace_basic"));
  const wait = h.doAfter;
  h.doAfter = async () => true;
  suit.attackBy(full, h);
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  h.doAfter = wait;
  assert.ok(chat.some((m) => m.includes("Research information detected, processing...")));
  assert.ok(chat.at(-1)!.includes("Data analyzed and updated. Disk erased."));
  assert.ok(suit.storedResearch.researchedNodes.has("bluespace_basic"), "the suit has the node");
  assert.ok(!full.storedResearch.researchedNodes.has("bluespace_basic"), "and the disk is wiped");

  // Shutting down: only "No" stops it
  const alert = prompts.alert;
  prompts.alert = async () => "No";
  await suit.toggleOnOff();
  assert.ok(!suit.sBusy, "kept running");
  prompts.alert = async () => null;
  await suit.toggleOnOff();
  prompts.alert = alert;
  await waitFor(() => !suit.sInitialized);
  assert.ok(!suit.sInitialized && !(suit.itemFlags & NODROP), "unlocked");
  assert.ok(h.actions.some((a: any) => a.id === "ninja_init"), "the buttons stay while it's worn");

  // Anyone else putting the suit on is in for a nasty surprise
  const thief = world.spawn<any>("/mob/living/carbon/human", at(3));
  thief.client = stub();
  const spare = world.spawn<any>("/obj/item/clothing/suit/space/space_ninja", at(3));
  spare.lockSuit(thief);
  assert.ok(thief.destroyed || thief.stat === Stat.Dead, "gibbed");

  // An admin's friendly ninja can't hijack
  const { HijackStance } = await import("../src/game/antag/antag");
  const admin = world.spawn<any>("/mob/living/carbon/human", at(3));
  admin.toChat = () => {};
  const recruit = world.spawn<any>("/mob/living/carbon/human", at(4));
  recruit.toChat = () => {};
  const friendly = new ninja.Ninja();
  friendly.giveEquipment = false;
  prompts.choose = async () => "Nanotrasen";
  await friendly.adminAdd(mindOf(recruit), admin);
  prompts.choose = choose;
  assert.ok(friendly.helpingStation && friendly.canHijack === HijackStance.Prevent);
  assert.equal(mindOf(recruit).specialRole, "Space Ninja");

  // The event: a volunteer from the ghosts, in a fresh ninja body at a carp spawn
  const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
  const { SSevents } = await import("../src/game/events/events");
  const ev = await runGhostRole("ninja", volunteers("ninja_ghost"));
  const N = ev.spawnedMobs[0];
  assert.ok(N, "a ninja spawned");
  assert.equal(N.userkey, "ninja_ghost");
  assert.ok(N.slots.wear_suit instanceof ninja.NinjaSuit, "equipped by the antag datum");
  assert.equal(mindOf(N).specialRole, "Space Ninja");
  assert.match(N.realName, /^\S+ \S+/);
  assert.equal(SSevents.counts.get("ninja") ?? 0, 0, "the occurrence is given back");
});

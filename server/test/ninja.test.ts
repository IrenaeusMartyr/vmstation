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
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;

  // A ninja comes fully equipped
  const h = ninja.createSpaceNinja(here);
  h.client = stub();
  h.ckey = "ninja";
  h.doAfter = async () => true;
  const n = new ninja.Ninja();
  n.helpingStation = false;
  mindOf(h).addAntagDatum(n);
  const suit = h.slots.wear_suit;
  assert.ok(suit instanceof ninja.NinjaSuit, "the suit");
  assert.ok(suit.katana instanceof ninja.EnergyKatana, "and its katana");
  assert.ok(n.objectives.length >= 2 && n.objectives.at(-1)!.explanationText.includes("alive"), "objectives, ending with survival");

  // Initializing locks the suit on and grants the abilities
  suit.delay = 1;
  suit.toggleOnOff();
  const { Master } = await import("../src/controllers/master");
  for (const until = Date.now() + 15000; Date.now() < until && !suit.initialized; ) {
    Master.tick();
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.ok(suit.initialized, "SpiderOS online");
  assert.ok(suit.itemFlags & NODROP, "locked on");
  assert.ok(h.actions.some((a: any) => a.id === "ninja_stealth"), "abilities");

  // Stealth costs power and makes you hard to see
  suit.toggleStealth();
  assert.ok(suit.stealth && h.alpha === 50, "cloaked");
  const charge = suit.cell!.charge;
  suit.tick();
  assert.ok(suit.cell!.charge < charge, "costs energy");
  suit.cancelStealth();
  assert.equal(h.alpha, 255);

  // A throwing star in hand
  for (const x of [...h.held]) if (x) h.dropItem(x);
  suit.star();
  assert.ok(h.held.some((x: any) => x?.isType("/obj/item/throwing_star/ninja")) && h.throwMode, "a star, ready to throw");

  // Draining an APC with the gloves
  const apc = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/apc") && a.cell && a.cell.charge > 500) as any;
  assert.ok(apc, "an apc to drain");
  suit.gloves!.canDrain = true;
  suit.cell!.charge = 0;
  const before = apc.cell.charge;
  await suit.gloves!.touch(apc, h, suit);
  assert.ok(apc.cell.charge < before && suit.cell!.charge > 0, "power stolen");
  assert.ok(apc.emagged && !apc.locked, "and the APC hacked open");

  // The energy net carries a victim off to the holding facility
  const victim = world.spawn<any>("/mob/living/carbon/human", at(2));
  victim.client = stub();
  suit.cell!.charge = 9000;
  suit.cooldown = 0;
  suit.net(victim);
  const net = at(2).contents.find((c: any) => c instanceof ninja.EnergyNet);
  assert.ok(net && victim.buckledTo === net, "netted");
  net.countdown = 0;
  net.tick();
  const holding = world.areas.get("/area/centcom/holding");
  if (holding?.turfs.length) assert.equal(victim.getTurf()?.area, holding, "in the holding facility");
  assert.ok(net.destroyed && !victim.buckledTo, "released from the net");

  // The katana: recall it from the floor
  const k = suit.katana;
  h.unequip(k, true);
  k.forceMove(at(4));
  suit.cooldown = 0;
  suit.swordRecall();
  for (let i = 0; i < 100 && !h.holds(k); i++) {
    Master.tick();
    if (i % 20 === 0) await new Promise((r) => setTimeout(r, 2));
  }
  assert.ok(h.holds(k) || k.getTurf() === h.getTurf() || k.throwing, "it comes back");

  // Anyone else putting the suit on is in for a nasty surprise
  const thief = world.spawn<any>("/mob/living/carbon/human", at(3));
  thief.client = stub();
  const spare = world.spawn<any>("/obj/item/clothing/suit/space/space_ninja", at(3));
  spare.lockSuit(thief);
  assert.ok(thief.destroyed || thief.stat === Stat.Dead, "gibbed");

  // The event: a volunteer from the ghosts, in a fresh ninja body at a carp spawn
  const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
  const { SSevents } = await import("../src/game/events/events");
  const ev = await runGhostRole("ninja", volunteers("ninja_ghost"));
  const N = ev.spawnedMobs[0];
  assert.ok(N, "a ninja spawned");
  assert.equal(N.ckey, "ninja_ghost");
  assert.ok(N.slots.wear_suit instanceof ninja.NinjaSuit, "equipped by the antag datum");
  assert.equal(mindOf(N).specialRole, "Space Ninja");
  assert.match(N.realName, /^\S+ \S+/);
  assert.equal(SSevents.counts.get("ninja") ?? 0, 0, "the occurrence is given back");
});

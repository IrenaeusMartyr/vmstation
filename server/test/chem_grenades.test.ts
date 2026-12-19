// Chem grenades: building one, premade ones, and the splash
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("chem grenades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("grenade test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);
  const give = (path: string) => {
    const i = world.spawn<any>(path, at(5, 5));
    h.dropItem?.(h.getActiveHeld());
    h.putInHands(i);
    return i;
  };

  // Building one from a casing
  const g = world.spawn<any>("/obj/item/grenade/chem_grenade", at(5, 5));
  assert.equal(g.stage, 1);
  assert.ok(g.name.endsWith("casing"));
  const coil = give("/obj/item/stack/cable_coil");
  g.attackBy(coil, h);
  assert.equal(g.stage, 2, "wired");
  assert.equal(g.iconState, "chemg_ass");
  const sd = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  g.attackBy(sd, h);
  assert.equal(g.stage, 2, "won't lock without a beaker");
  const b1 = give("/obj/item/reagent_containers/glass/beaker");
  b1.reagents.add("/datum/reagent/water", 30);
  g.attackBy(b1, h);
  const blue = give("/obj/item/reagent_containers/glass/beaker/bluespace");
  blue.reagents.add("/datum/reagent/water", 10);
  g.attackBy(blue, h);
  assert.ok(chat.some((m) => m.includes("too small")), "no bluespace beakers in a small casing");
  assert.equal(g.beakers.length, 1);
  g.attackBy(sd, h);
  assert.equal(g.stage, 3, "locked");
  g.attackBy(sd, h);
  assert.equal(g.detTime, 30, "fuse shortened");

  // Water splashes on whoever's near
  const victim = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  let splashed = 0;
  const orig = victim.fireStacks;
  victim.fireStacks = 5;
  g.forceMove(at(5, 5));
  g.prime();
  assert.ok(g.destroyed, "went off");
  assert.ok(victim.fireStacks < 5, "water put them out");
  void splashed;
  void orig;

  // Premade: the cleaner grenade has its two beakers
  const cleaner = world.spawn<any>("/obj/item/grenade/chem_grenade/cleaner", at(5, 5));
  assert.equal(cleaner.stage, 3);
  assert.equal(cleaner.beakers.length, 2);
  assert.ok(cleaner.beakers.some((b: any) => b.reagents.amount("/datum/reagent/space_cleaner") === 10));
  const glitter = world.spawn<any>("/obj/item/grenade/chem_grenade/glitter/pink", at(5, 5));
  assert.ok(glitter.beakers[0].reagents.list.some((r: any) => r.type.includes("glitter")), "glitter type from the var");

  // A dud: wired but empty casings drop their beakers
  const dud = world.spawn<any>("/obj/item/grenade/chem_grenade", at(5, 5));
  dud.stageChange(3);
  const empty = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", dud);
  dud.beakers = [empty];
  dud.prime();
  assert.ok(!dud.destroyed && dud.stage === 1 && empty.loc === at(5, 5), "dud");

  // A timer on the wire sets it off: the pulse goes through the explosive wires straight to prime()
  const timed = world.spawn<any>("/obj/item/grenade/chem_grenade/cleaner", at(5, 5));
  timed.stageChange(2);
  const timer = give("/obj/item/assembly/timer");
  timed.wires.attachAssembly([...timed.wires.colors.keys()][0], timer);
  timed.stageChange(3);
  timer.pulse();
  assert.ok(timed.destroyed, "went off on the timer's pulse");
});

// The syndicate bomb against syndicatebomb.dm and wires/syndicatebomb.dm: payloads, bolting, the panel, every wire's
// pulse and cut, defusing, the training core's reset and score, prying the payload out, cutting the shell apart,
// the big red button, and payloads going off when the shell is wrecked
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("syndicate bomb", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const W = await import("../src/game/wires");
  const SB = await import("../src/game/machinery/syndicatebomb");
  const { SSfastprocess } = await import("../src/controllers/subsystems");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const T = spots[0];
  const h = world.spawn<any>("/mob/living/carbon/human", T.getStep(4)?.density ? T.getStep(8) : T.getStep(4));
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const hold = (p: string) => {
    const I = world.spawn<any>(p, h.loc);
    h.putInActiveHand(I);
    return I;
  };

  const B = world.spawn<any>("/obj/machinery/syndicatebomb", T);
  assert.ok(B.payload instanceof SB.Bombcore && B.payload.loc === B, "loaded");
  assert.ok(!SSfastprocess.processing.has(B), "not ticking");
  assert.equal(B.iconState, "syndicate-bomb-inactive");
  assert.ok(B.examine(h).includes('A digital display on it reads "90".'));
  assert.equal(B.countdown.name, "syndicate bomb countdown");
  // Bolting it down
  const wrench = hold("/obj/item/wrench");
  await B.attackBy(wrench, h);
  assert.ok(B.anchored && chat.some((m) => m.includes("You firmly wrench the bomb to the floor.")));
  // The panel and the wires
  const screwdriver = hold("/obj/item/screwdriver");
  assert.equal(B.wires.interactable(h), false);
  await B.attackBy(screwdriver, h);
  assert.ok(B.openPanel && B.iconState === "syndicate-bomb-inactive-wires");
  assert.ok(B.wires.interactable(h) && B.wires.randomize);
  assert.deepEqual([...B.wires.wires].sort(), [W.WIRE_BOOM, W.WIRE_UNBOLT, W.WIRE_ACTIVATE, W.WIRE_DELAY, W.WIRE_PROCEED].sort());
  // Boom while idle: nothing
  B.wires.pulse(W.WIRE_BOOM);
  assert.ok(!B.explodeNow);
  // Pulsing activate starts it; again, it hesitates once
  B.wires.pulse(W.WIRE_ACTIVATE);
  assert.ok(B.active && SSfastprocess.processing.has(B));
  assert.equal(B.detonationTimer, world.time + 90000);
  assert.equal(B.iconState, "syndicate-bomb-active-wires");
  B.wires.pulse(W.WIRE_ACTIVATE);
  assert.equal(B.detonationTimer, world.time + 100000);
  assert.ok(B.delayedlittle);
  B.wires.pulse(W.WIRE_ACTIVATE);
  assert.equal(B.detonationTimer, world.time + 100000, "only once");
  B.wires.pulse(W.WIRE_DELAY);
  assert.equal(B.detonationTimer, world.time + 130000);
  assert.ok(B.delayedbig);
  // Proceed: a long fuse jumps to a minute
  B.wires.pulse(W.WIRE_PROCEED);
  assert.equal(B.detonationTimer, world.time + 60000);
  B.wires.pulse(W.WIRE_PROCEED);
  assert.equal(B.detonationTimer, world.time + 50000, "21 to 60 seconds: ten off");
  // Wrenching it while live: locked
  chat.length = 0;
  h.putInActiveHand(wrench);
  await B.attackBy(wrench, h);
  assert.ok(B.anchored && chat.some((m) => m.includes("The bolts are locked down!")));
  // The unbolt wire cut lifts it
  B.wires.cut(W.WIRE_UNBOLT);
  assert.ok(!B.anchored);
  // Cutting activate defuses it; the next tick stops it and calls the payload's defuse
  B.wires.cut(W.WIRE_ACTIVATE);
  assert.ok(!B.active && !B.delayedlittle && !B.delayedbig);
  B.process();
  assert.ok(!SSfastprocess.processing.has(B) && B.detonationTimer === null && B.nextBeep === null);
  // The crowbar: not until every wire's cut
  const crowbar = hold("/obj/item/crowbar");
  chat.length = 0;
  await B.attackBy(crowbar, h);
  assert.ok(chat.some((m) => m.includes("The wires connecting the shell to the explosives are holding it down!")));
  for (const w of B.wires.wires) if (!B.wires.isCut(w)) B.wires.cut(w);
  const core = B.payload;
  await B.attackBy(crowbar, h);
  assert.equal(B.payload, null);
  assert.equal(core.loc, B.getTurf(), "pried out");
  // The welder cuts an empty shell apart
  const welder = hold("/obj/item/weldingtool/largetank");
  welder.welding = true;
  welder.reagents?.add?.("/datum/reagent/fuel", 80);
  h.doAfter = async () => true;
  h.doMob = async () => true;
  welder.toolStartCheck = () => true;
  welder.useTool = async () => true;
  await B.attackBy(welder, h);
  assert.ok(B.destroyed);
  assert.ok(T.contents.some((c: any) => c.isType("/obj/item/stack/sheet/plasteel") && c.amount === 5));

  // A live bomb's tick past its timer sets the payload off; so does wrecking it
  const B2 = world.spawn<any>("/obj/machinery/syndicatebomb", spots[10]);
  let boom = 0;
  B2.payload.detonate = () => boom++;
  B2.activate();
  B2.explodeNow = true;
  B2.process();
  assert.equal(boom, 1);
  assert.ok(!B2.active);
  assert.equal(B2.timerSet, 90);
  B2.activate();
  B2.objDestruction("melee");
  assert.equal(boom, 2, "obj_destruction goes off");
  // A core in a blast chains
  const loose = world.spawn<any>("/obj/item/bombcore", spots[11]);
  let chained = 0;
  loose.detonate = () => chained++;
  loose.exAct(3);
  assert.equal(chained, 1);

  // The training bomb: it scores, rewires itself and lives on
  const TB = world.spawn<any>("/obj/machinery/syndicatebomb/training", spots[12]);
  assert.ok(TB.payload instanceof SB.TrainingBombcore);
  assert.equal(TB.iconState, "training-bomb-inactive");
  TB.activate();
  TB.wires.cut(W.WIRE_BOOM);
  assert.ok(TB.explodeNow);
  TB.process();
  assert.equal(TB.payload.attempts, 1);
  assert.equal(TB.payload.defusals, 0);
  assert.ok(!TB.destroyed && TB.wires.cutWires.length === 0, "rewired");
  TB.activate();
  TB.wires.cut(W.WIRE_ACTIVATE);
  TB.process();
  assert.equal(TB.payload.defusals, 1);
  assert.equal(TB.payload.attempts, 2);

  // An empty bomb comes with its wires cut and its panel open
  const E = world.spawn<any>("/obj/machinery/syndicatebomb/empty", spots[13]);
  assert.ok(E.openPanel && E.wires.isAllCut() && E.payload === null && E.timerSet === 120);

  // The big red button
  const live = world.spawn<any>("/obj/machinery/syndicatebomb", spots[14]);
  live.activate();
  const button = hold("/obj/item/syndicatedetonator");
  // timer < world.time: at round start (world.time 0) the button isn't ready yet
  button.timer = world.time - 100;
  chat.length = 0;
  button.attackSelf(h);
  assert.ok(E.openPanel && E.wires.isAllCut() && E.payload === null && E.timerSet === 120, `empty: panel ${E.openPanel} allcut ${E.wires.isAllCut()} payload ${E.payload?.type} timer ${E.timerSet}`);
  assert.equal(live.detonationTimer, world.time + 5000);
  chat.length = 0;
  button.attackSelf(h);
  assert.equal(chat.length, 0, "cooldown");
  live.active = false;
  live.process();
});

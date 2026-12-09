// Gibtonite deposits and ore (minerals.dm, ores_coins.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gibtonite", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  // a deposit next to us
  const rockTurf = here.getStep(4);
  const rock: any = rockTurf.changeTurf("/turf/closed/mineral/gibtonite");
  assert.equal(rock.gibtoniteStage, 0, "unstruck");
  rock.gets_drilled(h);
  assert.equal(rock.gibtoniteStage, 1, "struck: counting down");
  assert.ok(rock.buildOverlays().some((o: any) => o.state === "rock_Gibtonite_active"));
  // the scanner defuses it
  const scanner = world.spawn<any>("/obj/item/mining_scanner", here);
  h.putInActiveHand(scanner);
  await rock.attackBy(scanner, h);
  assert.equal(rock.gibtoniteStage, 2, "defused");
  const left = rock.detTime;
  rock.gets_drilled(h);
  const ore = world.turfAt(rockTurf.x, rockTurf.y, rockTurf.z)!.contents.find((c: any) => c.isType("/obj/item/twohanded/required/gibtonite")) as any;
  assert.ok(ore, "the ore");
  assert.equal(ore.quality, left <= 0 ? 3 : left <= 2 ? 2 : 1);

  // the ore: an igniter wired in, a pulse primes it, a scanner stops it
  const ign = world.spawn<any>("/obj/item/assembly/igniter", here);
  ore.attackBy(ign, h);
  assert.ok(ore.wires, "the igniter gives it explosive wires");
  assert.equal(ore.wires.colors.size, 2, "two duds");
  // any wire pulsed sets it off
  ore.wires.pulseColor([...ore.wires.colors.keys()][0], h);
  assert.ok(ore.primed, "primed by the wire");
  const mt = world.spawn<any>("/obj/item/multitool", here);
  ore.attackBy(mt, h);
  assert.ok(!ore.primed, "stopped");
  assert.equal(ore.quality, 1, "quality lost");
});

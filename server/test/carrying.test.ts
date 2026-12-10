// Piggyback rides, fireman carries and riding cyborgs (human.dm, robot.dm, riding.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("carrying people", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dragDrop } = await import("../src/game/click");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)) && free(t.getStep(4).getStep(4)));
  const mk = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.toChat = () => {};
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const big = mk();
  const small = mk();
  // the carrier has the rider in an aggressive grab
  big.startPulling(small);
  big.grabState = 1;
  dragDrop(small, small, big);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(small.buckledTo, big, "piggyback");
  assert.equal(small.held.filter((i: any) => i?.isType("/obj/item/riding_offhand")).length, 2, "both arms round them");
  // they come along
  assert.ok(big.step(4), "the carrier walks");
  assert.equal(small.getTurf(), big.getTurf());
  // dropping an offhand lets go
  small.dropItem(small.held.find((i: any) => i?.isType("/obj/item/riding_offhand")));
  assert.equal(small.buckledTo, null, "let go");
  assert.ok(!small.held.some((i: any) => i?.isType("/obj/item/riding_offhand")));

  // fireman carry someone lying down
  const hurt = mk();
  hurt.forceMove(big.getTurf());
  hurt.setResting(true, true);
  big.startPulling(hurt);
  big.grabState = 1;
  dragDrop(big, hurt, big);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hurt.buckledTo, big, "fireman carried");
  assert.ok(big.held.some((i: any) => i?.isType("/obj/item/riding_offhand")), "an arm holding them");
  // disarm pushes them off
  big.intent = "disarm";
  const out = { handled: false };
  world.events.emit("preAttackHand", hurt, big, out);
  assert.ok(out.handled && hurt.buckledTo === null, "pushed off");

  // riding a cyborg
  const borg = world.spawn<any>("/mob/living/silicon/robot", big.getTurf());
  const rider = mk();
  rider.forceMove(borg.getTurf());
  dragDrop(rider, rider, borg);
  assert.equal(rider.buckledTo, borg, "riding the borg");
  rider.resist();
  assert.equal(rider.buckledTo, null, "got off");
});

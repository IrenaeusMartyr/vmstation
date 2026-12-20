// Bluespace launchpads (launch_pad.dm, launchpad_control.dm): aiming, sending and pulling, the console's links and the
// briefcase that folds out into a pad
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("launchpads", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const clear = (T: any) => T && T.isType("/turf/open/floor") && !T.density && !T.contents.some((c: any) => c.density || c.isMob?.());
  const floor: any = world.level(world.stationZ)!.turfs.find((T) => T && T.x > 20 && T.x < 200 && T.y > 20 && T.y < 200 && [0, 1, 2, 3].every((dx) => clear(world.turfAt(T.x + dx, T.y, T.z))));
  const user = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y, floor.z));
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
  const pad = world.spawn<any>("/obj/machinery/launchpad", floor);
  pad.teleportSpeed = 1;
  pad.stat = 0;

  await t.test("sends to its target and pulls back", async () => {
    const crayon = world.spawn<any>("/obj/item/toy/crayon/red", floor);
    const bolted = world.spawn<any>("/obj/structure/table", floor);
    for (let i = 0; i < 3; i++) pad.aim("right");
    assert.equal(pad.diagIndicator().px, 96, "the diagnostic HUD marks the target");
    pad.doTeleport(user, true);
    assert.equal(pad.teleporting, true);
    pad.aim("right");
    assert.equal(pad.xOffset, 3, "no aiming while it teleports");
    await wait(400);
    assert.equal(crayon.getTurf(), world.turfAt(floor.x + 3, floor.y, floor.z), "sent");
    assert.equal(bolted.getTurf(), floor, "anchored things stay");
    pad.doTeleport(user, false);
    await wait(400);
    assert.equal(crayon.getTurf(), floor, "pulled back");
    bolted.qdel();
    for (let i = 0; i < 40; i++) pad.aim("up-left");
    assert.deepEqual([pad.xOffset, pad.yOffset], [-pad.range, pad.range], "only as far as its range");
    pad.aim("reset");
    assert.deepEqual([pad.xOffset, pad.yOffset], [0, 0]);
  });

  await t.test("a multitool links it to a console", async () => {
    const console = world.spawn<any>("/obj/machinery/computer/launchpad", world.turfAt(floor.x + 2, floor.y, floor.z));
    assert.equal(console.uiData().screen, "empty");
    const tool = world.spawn<any>("/obj/item/multitool", floor);
    pad.panelOpen = true;
    await pad.attackBy(tool, user);
    assert.equal(tool.buffer, pad);
    pad.panelOpen = false;
    await console.attackBy(tool, user);
    assert.deepEqual(console.uiData(), { screen: "select", launchpads: [{ name: "Launchpad", id: pad.id, inactive: false }] });
    await console.uiAct(user, "select_pad", { id: pad.id });
    await console.uiAct(user, "up", {});
    assert.equal(console.uiData().abs_y, 1);
    assert.equal(console.uiData().north_south, "N");
    console.qdel();
  });

  await t.test("the briefcase folds out into a pad, and back", async () => {
    user.doAfter = async () => true;
    const briefcase = world.spawn<any>("/obj/item/storage/briefcase/launchpad", user.getTurf());
    const remote = briefcase.contents.find((c: any) => c.isType("/obj/item/launchpad_remote"));
    assert.ok(remote && briefcase.contents.length === 2, "a pen and the remote, and no sign of the pad");
    assert.equal(remote.pad, briefcase.pad);
    assert.deepEqual(remote.uiData(), { has_pad: true, pad_closed: true });
    user.putInHands(briefcase);
    briefcase.attackSelf(user);
    await wait(20);
    const unfolded = briefcase.pad;
    assert.equal(unfolded.loc, user.getTurf());
    assert.equal(briefcase.loc, unfolded);
    assert.equal(remote.uiData().pad_name, "Launchpad");
    unfolded.mouseDragTo(user, user);
    await wait(20);
    assert.ok(user.holds(briefcase));
    assert.equal(unfolded.loc, null);
  });
});

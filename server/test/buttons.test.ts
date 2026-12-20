// Buttons: what's in them, taking them apart and building them
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("buttons", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const floor: any = world.level(world.stationZ)!.turfs.find((T) => T && T.x > 20 && T.y > 20 && T.isType("/turf/open/floor") && !T.contents.some((c) => c.density) && T.area.name !== "Space");
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

  await t.test("every mapped button holds a controller on its channel", () => {
    const buttons = [...world.atoms.values()].filter((A: any) => A.isType("/obj/machinery/button") && A.mapId) as any[];
    assert.ok(buttons.length > 10);
    for (const B of buttons) assert.equal(String(B.device?.mapId), String(B.mapId), `${B.type} (${B.x},${B.y},${B.z})`);
  });

  await t.test("takes apart and goes back together", async () => {
    const button = world.spawn<any>("/obj/machinery/button/door", floor, { id: "x", mapId: "frame_test", reqAccess: [1] });
    button.stat = 0;
    assert.equal(button.board.accesses[0], 1);
    const driver = world.spawn<any>("/obj/item/screwdriver", floor);
    button.attackHand(user);
    assert.equal(button.device.cooldown, false, "no access");
    await button.attackBy(driver, user);
    assert.equal(button.panelOpen, false, "nor to its panel");
    button.emagAct(user);
    await button.attackBy(driver, user);
    assert.equal(button.iconState, "button-open");
    assert.equal(button.appearance().overlays.length, 2);
    const controller = button.device;
    button.attackHand(user);
    assert.ok(button.device === null);
    assert.ok(controller.loc === floor);
    button.attackHand(user);
    assert.equal(button.skin, "launcher");
    user.putInHands(controller);
    await button.attackBy(controller, user);
    assert.ok(button.device === controller);
    await button.attackBy(driver, user);
    assert.equal(button.iconState, "launcher");
    const pod = world.spawn<any>("/obj/machinery/door/poddoor/shutters", floor, { mapId: "frame_test" });
    const dense = pod.density;
    button.attackHand(user);
    await wait(1500);
    assert.notEqual(pod.density, dense, "still on its channel");
    pod.qdel();
    await button.attackBy(driver, user);
    button.attackHand(user);
    const wrench = world.spawn<any>("/obj/item/wrench", floor);
    wrench.useTool = async () => true;
    await button.attackBy(wrench, user);
    assert.ok(button.destroyed && floor.contents.some((c: any) => c.type === "/obj/item/wallframe/button"));
  });
});

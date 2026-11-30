// Bluespace launchpads (launch_pad.dm): send what's on the pad to an offset tile, or pull it back
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("launchpad", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    const far = world.turfAt(t.x + 3, t.y, t.z) as any;
    if (far && !far.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  }
  const user = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x, floor.y + 1, floor.z) ?? floor);
  const pad = world.spawn<any>("/obj/machinery/launchpad", floor);
  pad.teleportSpeed = 1;
  pad.isAvailable = () => true;
  const crate = world.spawn<any>("/obj/item/toy/crayon/red", floor);
  pad.setOffsets(3, 0);
  pad.doTeleport(user, true);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(crate.getTurf(), world.turfAt(floor.x + 3, floor.y, floor.z), "sent");
  pad.doTeleport(user, false);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(crate.getTurf(), floor, "pulled back");
  // Offsets are capped by the range
  pad.setOffsets(100, -100);
  assert.equal(pad.xOffset, pad.range);
  assert.equal(pad.yOffset, -pad.range);
});

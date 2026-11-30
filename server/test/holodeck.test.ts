// Holodeck: load the beach, then turn it off and the holograms vanish
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("holodeck programs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const c = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/computer/holodeck") as any;
  assert.ok(c, "box has a holodeck console");
  const progs = c.programs();
  assert.ok(progs.some((p: any) => p.id.endsWith("/beach")), "beach program");
  assert.ok(!progs.some((p: any) => p.id.endsWith("/thunderdome1218")), "restricted hidden");
  c.load("/area/holodeck/rec_center/basketball", null);
  assert.ok(c.spawned.length > 0, `spawned ${c.spawned.length}`);
  const area = world.areas.get("/area/holodeck/rec_center")!;
  c.cooldown = 0;
  c.load("/area/holodeck/rec_center/offline", null);
  assert.ok(area.turfs.every((t: any) => !t.contents.some((x: any) => x.holographic)), "cleared");
});

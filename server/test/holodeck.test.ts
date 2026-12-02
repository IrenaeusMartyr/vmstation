// Holodeck (modules/holodeck): programs come from the CentCom areas, loading one duplicates its contents into the
// room as holograms (stamina damage with safeties on, no deconstruction), effects activate after loading,
// switching derezzes everything, holograms leaving the room vanish, and emagging unlocks restricted programs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("holodeck programs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  await new Promise((r) => setTimeout(r, 10));
  const c = [...world.atoms.values()].find((a: any) => a.type === "/obj/machinery/computer/holodeck") as any;
  assert.ok(c, "box has a holodeck console");
  c.stat = 0;
  assert.ok(c.linked && c.offlineProgram, "linked to the room");
  assert.ok(c.programCache.some((p: any) => p.type.endsWith("/beach")), "beach program");
  assert.ok(!c.programCache.some((p: any) => p.type.endsWith("/thunderdome1218")), "restricted hidden");
  assert.ok(c.emagPrograms.some((p: any) => p.type.endsWith("/thunderdome1218")), "restricted programs listed for emags");
  const user = world.spawn<any>("/mob/living/carbon/human", c.getTurf());
  c.uiAct(user, "load_program", { type: "/area/holodeck/rec_center/basketball" });
  assert.ok(c.spawned.length > 0, `spawned ${c.spawned.length}`);
  const ball = c.spawned.find((a: any) => a.isType("/obj/item/toy/beach_ball/holoball"));
  assert.ok(ball && ball.damtype === "stamina" && ball.flags1 & (1 << 12), "nerfed hologram");
  // a hologram carried out of the room fades
  ball.forceMove(c.getTurf());
  c.active = true;
  c.process(2);
  assert.ok(ball.destroyed, "derezzed outside the room");
  // switching programs is on a cooldown
  c.uiAct(user, "load_program", { type: "/area/holodeck/rec_center/beach" });
  assert.ok(c.program.type.endsWith("/basketball"), "still recalibrating");
  c.currentCd = 0;
  c.uiAct(user, "load_program", { type: "/area/holodeck/rec_center/thunderdome1218" });
  assert.ok(c.program.type.endsWith("/basketball"), "restricted program refused");
  c.emagAct(user);
  c.currentCd = 0;
  c.uiAct(user, "load_program", { type: "/area/holodeck/rec_center/thunderdome1218" });
  assert.ok(c.program.type.endsWith("/thunderdome1218"), "emagged: allowed");
  c.emergencyShutdown();
  const area = c.linked;
  assert.ok(area.turfs.every((t: any) => !t.contents.some((x: any) => x.flags1 & (1 << 12) && !x.destroyed)), "cleared");
});

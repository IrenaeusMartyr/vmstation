// Department lathes (research/machinery/departmental_*.dm): they only print their department's designs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("department lathes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const med = world.spawn<any>("/obj/machinery/rnd/production/techfab/department/medical", here);
  const eng = world.spawn<any>("/obj/machinery/rnd/production/protolathe/department/engineering", here);
  const full = world.spawn<any>("/obj/machinery/rnd/production/protolathe", here);
  assert.equal(med.allowedDepartmentFlags, 66);
  // update_designs(): the researched designs of their build type and department
  const names = (l: any) => new Set([...l.cachedDesigns].map((d: any) => d.id));
  const m = names(med), e = names(eng), f = names(full);
  assert.ok(m.size > 0 && e.size > 0, "each prints something");
  assert.ok(f.size >= e.size, "the full protolathe prints at least as much");
  assert.ok([...e].every((id) => f.has(id)), "engineering's designs are a subset");
  assert.ok([...m].some((id) => !e.has(id)), "medical prints things engineering can't");
  assert.ok(med.uiData().html.includes("Nanotrasen Medical Department Lathe"), "the header");
  assert.ok(eng.consolelessInterface && !eng.requiresConsole && full.requiresConsole, "department lathes need no console");
  // Building something outside the department is refused
  const said: string[] = [];
  eng.say = (msg: string) => said.push(msg);
  const notEng = [...f].find((id) => !e.has(id));
  if (notEng) {
    assert.equal(eng.userTryPrintId(notEng, 1, null), false);
    assert.ok(said[0].startsWith("Warning: Printing failed"), "the department keys");
  }
});

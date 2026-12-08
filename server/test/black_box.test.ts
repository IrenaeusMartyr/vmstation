// The black box (megafauna/colossus.dm): last round's items back inside, refused once taken out, anything else
// stored (tools included), only one of it, no destroying it short of force, and its contents saved at round end
import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.VMSTATION_ENV = "testing";

test("the black box", async () => {
  const saves = path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`);
  fs.mkdirSync(saves, { recursive: true });
  fs.writeFileSync(path.join(saves, "Blackbox.json"), JSON.stringify({ data: ["/obj/item/screwdriver", "/obj/item/no_longer_exists"] }));
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }

  const box = world.spawn<any>("/obj/machinery/smartfridge/black_box", floor);
  const old = box.contents.find((c: any) => c.type === "/obj/item/screwdriver");
  assert.ok(old, "last round's screwdriver");
  assert.equal(box.contents.length, 1, "types that no longer exist are skipped");

  // Taken out, it's refused
  const user = world.spawn<any>("/mob/living/carbon/human", floor);
  box.dispense(old, user);
  assert.ok(user.isHolding(old), "handed out");
  box.attackBy(old, user);
  assert.notEqual(old.loc, box, "refused");

  // Anything else goes in, tools too
  const crowbar = world.spawn<any>("/obj/item/crowbar", floor);
  user.dropItem(old);
  user.putInHands(crowbar);
  box.attackBy(crowbar, user);
  assert.equal(crowbar.loc, box, "the crowbar stored");

  // Indestructible, and only one
  box.qdel();
  assert.ok(!box.destroyed, "lets itself live");
  const second = world.spawn<any>("/obj/machinery/smartfridge/black_box", floor);
  assert.ok(second.destroyed, "only one");

  // Saved at the end of the round
  world.events.emit("roundEnd");
  const saved = JSON.parse(fs.readFileSync(path.join(saves, "Blackbox.json"), "utf8"));
  assert.deepEqual(saved.data, ["/obj/item/crowbar"]);
  fs.rmSync(saves, { recursive: true, force: true });
});

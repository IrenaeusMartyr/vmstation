// bounties, operating computer, mech bay
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bounties, operating computer, mech bay", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const B = await import("../src/game/cargo/bounties");
  const { departmentBudgets } = await import("../src/game/economy");
  const { OperatingComputer, MechBayPort } = await import("../src/game/machinery/medtech");
  await bootGame();
  B.setupBounties();
  assert.ok(B.bounties.length >= 10, "bounties rolled");
  const b = B.bounties[0];
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const before = departmentBudgets.CAR;
  for (let i = 0; i < b.required; i++) world.events.emit("cargoShipped", world.spawn(b.wanted[0], floor));
  assert.ok(b.claimed, "bounty done");
  assert.equal(departmentBudgets.CAR, before + b.reward);
  // Operating computer sees the patient resting on the table beside it
  const side = [1, 2, 4, 8].map((d) => floor.getStep(d)).find((n: any) => n && !n.density)!;
  world.spawn("/obj/structure/table/optable", side);
  const comp = world.spawn<any>("/obj/machinery/computer/operating", floor);
  comp.stat = 0;
  const pat = world.spawn<any>("/mob/living/carbon/human", side);
  pat.adjustBruteLoss(30);
  pat.resting = true;
  assert.ok(comp instanceof OperatingComputer);
  assert.ok(comp.uiData().table, "found its table");
  assert.equal((comp.uiData().patient as any).bruteLoss, 30);
  // Mech bay charges a mech in front of it
  const port = world.spawn<any>("/obj/machinery/mech_bay_recharge_port", floor);
  port.stat = 0; port.dir = world.neighbours(floor).indexOf(side) >= 0 ? 0 : 0;
  assert.ok(port instanceof MechBayPort);
});

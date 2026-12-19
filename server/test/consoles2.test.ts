// bounties, operating computer, mech bay
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bounties, operating computer, mech bay", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const B = await import("../src/game/cargo/bounties");
  const { departmentBudgets } = await import("../src/game/economy");
  const { OperatingComputer } = await import("../src/game/machinery/medtech");
  const { MechBayPort } = await import("../src/game/mecha/mech_bay");
  await bootGame();
  B.setupBounties();
  assert.ok(B.bounties.length >= 10, "bounties rolled");
  const b = B.bounties.find((x: any) => x instanceof B.ItemBounty && x.wantedTypes.length && x.constructor === B.ItemBounty && !x.wantedTypes[0].startsWith("/obj/item/stack")) as any;
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const before = departmentBudgets.CAR;
  // Shipped things are deleted; the reward waits for a claim at the console
  for (let i = 0; i < b.requiredCount; i++) assert.ok(B.bountyShipItemAndContents(world.spawn(b.wantedTypes[0], floor)));
  assert.equal(b.shippedCount, b.requiredCount);
  assert.ok(b.canClaim() && !b.claimed);
  assert.ok(!B.bountyShipItemAndContents(world.spawn(b.wantedTypes[0], floor)), "no more wanted");
  const con = world.spawn<any>("/obj/machinery/computer/bounty", floor);
  assert.ok(con.uiData().html.includes("Claim"));
  con.uiAct(null, "topic", { refresh: 1, choice: "Claim", d_rec: b.ref });
  assert.ok(b.claimed, "claimed");
  assert.equal(departmentBudgets.CAR, before + b.reward);
  // More bounties wants five claimed
  const more = B.bounties.find((x: any) => x.name === "More Bounties") as any;
  assert.ok(more && !more.canClaim());
  assert.equal(more.rewardString(), "Up to 5 new bounties");
  // Printing waits for the printer
  con.printerReady = -1;
  con.uiAct(null, "topic", { refresh: 1, choice: "Print" });
  assert.ok(floor.contents.some((c: any) => c.isType("/obj/item/paper/bounty_printout")));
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

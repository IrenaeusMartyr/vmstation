// Supply drop pods and the express supply console (cargo/supplypod.dm, expressconsole.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("supply pods", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sp = await import("../src/game/cargo/supplypod");
  const { departmentBudgets } = await import("../src/game/economy");
  await bootGame();
  const bay: any = [...world.areas.values()].find((a: any) => a.type === "/area/quartermaster/storage");
  assert.ok(bay, "the cargo bay");
  const here = bay.turfs.find((t: any) => t.isType("/turf/open/floor") && !t.isBlocked());
  const con = world.spawn<any>("/obj/machinery/computer/cargo/express", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  con.consoleLocked = false;
  departmentBudgets.CAR = 5000;
  const pack = con.packs().find((p: any) => p.cost <= 2000);
  assert.ok(pack, "something to buy");
  assert.ok(con.uiAct(h, "add", { id: pack.id }), "ordered");
  assert.equal(departmentBudgets.CAR, 5000 - pack.cost, "paid from the cargo budget");
  const marker: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/effect/DPtarget"));
  assert.ok(marker && marker.getTurf().area === bay, "landing in the cargo bay");
  // wait out the landing (3s), the fall and the opening (3s)
  await new Promise((r) => setTimeout(r, 7000));
  const pod: any = [...world.atoms.values()].find((a: any) => a instanceof sp.SupplyPod);
  assert.ok(pod && pod.opened, "landed and open");
  assert.ok(pod.getTurf().contents.some((c: any) => c.isType("/obj/structure/closet/crate")), "the crate is out");

  // Beacons cost 500 and become the landing zone
  con.uiAct(h, "printBeacon", {});
  assert.ok(con.beacon, "printed");
  con.uiAct(h, "LZBeacon", {});
  assert.ok(con.usingBeacon);
});

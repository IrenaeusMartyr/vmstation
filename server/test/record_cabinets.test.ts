// Record and employment filing cabinets (filingcabinet.dm, contract.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("record and employment cabinets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dataCore } = await import("../src/game/datacore");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  h.realName = h.name = "Rita Record";
  mindOf(h).assignedRole = "Assistant";
  dataCore.manifestInject(h);

  const sec = world.spawn<any>("/obj/structure/filingcabinet/security", here);
  sec.populate();
  const sp = sec.contents.find((c: any) => c.name === "paper - 'Rita Record'");
  assert.ok(sp && sp.info.includes("Security Record") && sp.info.includes("Criminal Status: None"));
  sec.populate();
  assert.equal(sec.contents.filter((c: any) => c.isType("/obj/item/paper")).length, 1, "only once");

  const med = world.spawn<any>("/obj/structure/filingcabinet/medical", here);
  med.populate();
  assert.ok(med.contents.some((c: any) => c.info?.includes("Medical Record")));

  const emp = world.spawn<any>("/obj/structure/filingcabinet/employment", here);
  // Opening it files a contract for everyone on the manifest; the contract is taken from its listing
  emp.attackHand(h);
  assert.ok(emp.cooldown, "jammed for a bit");
  const contract = emp.contents.find((x: any) => x.name === "paper- Rita Record employment contract");
  assert.ok(contract, "a contract was filed");
  emp.uiAct(h, "retrieve", { id: contract.id });
  const c = h.getActiveHeld();
  assert.ok(c && c.name === "paper- Rita Record employment contract");
  // a latejoiner gets one too
  const late = world.spawn<any>("/mob/living/carbon/human", here);
  late.realName = "Lou Late";
  world.events.emit("latejoin", late);
  assert.ok(emp.contents.some((x: any) => x.name === "paper- Lou Late employment contract"));
});

// Tools that switch mode in hand (tools/*.dm, surgery/tools.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("mode-switching tools", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  const cycle = (start: string, chain: string[]) => {
    let i = world.spawn<any>(start, here);
    h.putInActiveHand(i);
    for (const want of chain) {
      i.attackSelf(h);
      const now = h.getActiveHeld();
      assert.ok(now && now.type === want, `${i.type} -> ${want} (got ${now?.type})`);
      assert.ok(i.destroyed);
      i = now;
    }
    h.dropItem(i);
  };
  cycle("/obj/item/crowbar/power", ["/obj/item/wirecutters/power", "/obj/item/crowbar/power"]);
  cycle("/obj/item/screwdriver/power", ["/obj/item/wrench/power", "/obj/item/screwdriver/power"]);
  cycle("/obj/item/scalpel/advanced", ["/obj/item/circular_saw/advanced", "/obj/item/scalpel/advanced"]);
  cycle("/obj/item/retractor/advanced", ["/obj/item/hemostat/advanced", "/obj/item/retractor/advanced"]);
  cycle("/obj/item/surgicaldrill/advanced", ["/obj/item/cautery/advanced", "/obj/item/surgicaldrill/advanced"]);
  const saw = world.spawn<any>("/obj/item/circular_saw/advanced", here);
  assert.equal(saw.lightRange, 2, "the laser saw glows");

  // The cutting jaws cut handcuffs
  const jaws = world.spawn<any>("/obj/item/wirecutters/power", here);
  const cuffed = world.spawn<any>("/mob/living/carbon/human", here);
  cuffed.toChat = () => {};
  const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", here);
  cuffed.equipToSlot(cuffs, "handcuffed", true);
  assert.ok(cuffed.slots.handcuffed);
  h.putInActiveHand(jaws);
  jaws.attack(cuffed, h);
  assert.ok(!cuffed.slots.handcuffed, "cut free");
});

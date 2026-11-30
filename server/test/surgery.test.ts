// surgery: drapes -> pick a procedure -> tools in order. brain surgery clears hypnosis
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("surgery steps", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { floor = t; break; }
  world.spawn("/obj/structure/table/optable", floor);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  const pat = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.doAfter = async () => true;
  pat.unconscious(6000);
  pat.updateStat();
  assert.equal(pat.stat, Stat.Unconscious);
  pat.adjustBruteLoss(60);
  (pat as any).hypnosis = "dance";
  const click = (item: any) => {
    const old = doc.getActiveHeld();
    if (old) { doc.unequip(old, true); old.forceMove(null); }
    doc.putInHand(item, doc.activeHand);
    const pre = { handled: false };
    world.events.emit("preClick", doc, pat, pre);
    return pre.handled;
  };
  const ui = (await import("../src/game/ui")) as any;
  const tool = (p: string) => world.spawn<any>(p, floor);
  const run = async (proc: string, zone: string, tools: string[]) => {
    doc.zoneSelected = zone;
    assert.ok(click(tool("/obj/item/surgical_drapes")));
    await ui.handleUIAction({ ckey: "x", mob: doc, toChat() {} }, "surgery", "start", { target: pat.id, zone, proc });
    for (const t of tools) {
      // optable + unconscious = 100%, so every step lands first try
      assert.ok(click(tool(t)), `${proc}: ${t}`);
      await new Promise((r) => setImmediate(r));
    }
  };
  await run("tend_brute", "chest", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.ok(pat.bruteLoss <= 35, `healed some brute (${pat.bruteLoss})`);
  await run("brain", "head", ["/obj/item/scalpel", "/obj/item/retractor", "/obj/item/circular_saw", "/obj/item/hemostat", "/obj/item/hemostat", "/obj/item/cautery"]);
  assert.equal((pat as any).hypnosis, undefined, "hypnosis cleared");
});

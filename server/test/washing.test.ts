// The washing machine against washing_machine.dm: alt-click needs the door shut, the cycle runs twenty seconds
// later, hides come out wet leather, the Ian costume comes out corgi meat, jumpsuits come out freshly laundered,
// a corgi dragged in is gibbed into a bloody mess that stops loading until it's cleaned, and the door stays dense
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("washing machine", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const WM = world.spawn<any>("/obj/machinery/washing_machine", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  assert.ok(WM.stateOpen && WM.density, "starts open, and dense");

  const load = async (p: string, amount?: number) => {
    const I = world.spawn<any>(p, here.getStep(4));
    if (amount) I.amount = amount;
    h.putInHands(I);
    await WM.attackBy(I, h);
    return I;
  };
  const hide = await load("/obj/item/stack/sheet/hairlesshide", 3);
  const costume = await load("/obj/item/clothing/suit/hooded/ian_costume");
  const suit = await load("/obj/item/clothing/under/rank/security/officer");
  assert.equal(WM.contents.length, 3);

  WM.altClick(h);
  assert.ok(chat.some((m) => m.includes("Close the door first")) && !WM.busy);
  WM.attackHand(h);
  assert.ok(!WM.stateOpen && WM.density);
  WM.altClick(h);
  assert.ok(WM.busy && WM.iconState === "wm_running_0");
  for (const until = Date.now() + 25000; Date.now() < until && WM.busy; ) {
    await passTime(100);
  }
  assert.ok(!WM.busy, "the cycle ran");
  assert.ok(hide.destroyed && WM.contents.some((c: any) => c.isType("/obj/item/stack/sheet/wetleather") && c.amount === 3), "wet leather, as many");
  assert.ok(costume.destroyed && WM.contents.some((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/meat/slab/corgi")), "corgi meat");
  assert.ok(suit.freshlyLaundered, "freshly laundered");

  WM.attackHand(h);
  assert.ok(WM.stateOpen && WM.density && !WM.contents.length, "everything out, still dense");

  const corgi = world.spawn<any>("/mob/living/simple_animal/pet/dog/corgi", here.getStep(4));
  assert.ok(h.startPulling(corgi));
  h.intent = Intent.Grab;
  WM.attackHand(h);
  assert.equal(corgi.loc, WM, "dragged in");
  h.intent = Intent.Help;
  WM.attackHand(h);
  WM.washCycle();
  assert.ok(WM.bloodyMess && WM.iconState === "wm_0_blood", "a bloody mess");
  WM.attackHand(h);
  await load("/obj/item/paper");
  assert.ok(chat.some((m) => m.includes("must be cleaned up first")));
  world.events.emit("cleanAct", WM, 1);
  assert.ok(!WM.bloodyMess, "cleaned");
});

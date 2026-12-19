// Clothing procs: the ancient hardsuit's servo footsteps (every third step, silent again after being taken off and put
// back on, as written), the plasmaman jumpsuit putting its wearer out and taking a refill, the envirosuit helmet light
// and its crayon smiley wiped off by cleaning, the headphones' action button, and the papier-mache robe's stickman
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("clothing procs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();

  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      const e = t.getStep(4);
      if (e && !e.density && !e.contents.some((c: any) => c.density) && e.getStep(4) && !e.getStep(4)!.density) {
        here = t;
        break;
      }
    }
  }
  assert.ok(here);
  const said: string[] = [];
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.toChat = (m: string) => said.push(m);

  // on_mob_move(): the servos clank on every third step
  const suit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/ancient", here);
  const sounds: string[] = [];
  suit.playSound = (s: string) => sounds.push(s);
  assert.ok(H.equipToSlot(suit, "wear_suit", true));
  for (let i = 0; i < 3; i++) H.forceMove(i % 2 ? here : here.getStep(4));
  assert.deepStrictEqual(sounds, ["sound/effects/servostep.ogg"], "one clank in the first three steps");
  // dropped() unregisters but keeps listeningTo, so the same wearer putting it back on hears nothing
  H.dropItemToGround(suit);
  H.equipToSlot(suit, "wear_suit", true);
  for (let i = 0; i < 6; i++) H.forceMove(i % 2 ? here : here.getStep(4));
  assert.strictEqual(sounds.length, 1, "silent after being put back on");
  H.dropItemToGround(suit);

  // the plasmaman jumpsuit: Extinguish() while burning, once per cooldown, and refills
  const under = world.spawn<any>("/obj/item/clothing/under/plasmaman", here);
  assert.ok(H.equipToSlot(under, "w_uniform", true));
  H.fireStacks = 5;
  H.onFire = true;
  under.autoExtinguish(H);
  assert.strictEqual(H.onFire, false);
  assert.strictEqual(under.extinguishesLeft, 4);
  H.fireStacks = 5;
  H.onFire = true;
  under.autoExtinguish(H);
  assert.strictEqual(under.extinguishesLeft, 4, "still cooling down");
  assert.ok(under.examine(H).some((l: string) => l.includes("There are 4 extinguisher charges left")));
  const refill = world.spawn<any>("/obj/item/extinguisher_refill", here);
  under.attackBy(refill, H);
  assert.strictEqual(under.extinguishesLeft, 5);
  assert.ok(refill.destroyed);

  // the envirosuit helmet: the light from its action, a crayon smiley, and cleaning wiping it
  const helm = world.spawn<any>("/obj/item/clothing/head/helmet/space/plasmaman", here);
  assert.ok(H.equipToSlot(helm, "head", true));
  const act = H.actions.find((a: any) => a.name === "Toggle Helmet Light");
  assert.ok(act);
  act.use(H);
  assert.strictEqual(helm.iconState, "plasmaman-helm-light");
  assert.strictEqual(helm.lightRange, 4);
  H.doAfter = async () => true;
  const crayon = world.spawn<any>("/obj/item/toy/crayon/blue", here);
  said.length = 0;
  helm.attackBy(crayon, H);
  await new Promise((r) => setImmediate(r));
  assert.ok(said.includes("You draw a smiley on the helmet visor."));
  assert.ok(helm.wornOverlays().some((o: any) => o.state === "eva_smile_overlay" && o.color === crayon.paintColor));
  world.events.emit("cleanAct", helm, 1);
  assert.ok(!helm.wornOverlays().some((o: any) => o.state === "eva_smile_overlay"));
  said.length = 0;
  helm.attackBy(world.spawn<any>("/obj/item/stack/cable_coil", here), H);
  await new Promise((r) => setImmediate(r));
  assert.ok(said.includes("Seems like someone already drew something on this helmet's visor."));
  H.dropItemToGround(helm);
  assert.ok(!H.actions.some((a: any) => a.name === "Toggle Helmet Light"));

  // headphones: using them in hand does nothing, the button turns the music on
  const phones = world.spawn<any>("/obj/item/clothing/ears/headphones", here);
  assert.ok(H.equipToSlot(phones, "ears", true));
  phones.attackSelf(H);
  assert.strictEqual(phones.headphonesOn, false);
  H.actions.find((a: any) => a.name === "Toggle Headphones").use(H);
  assert.strictEqual(phones.headphonesOn, true);
  assert.strictEqual(phones.iconState, "headphones_on");

  // the papier-mache robe: a stickman in the summoner's faction, then a recharge
  const robe = world.spawn<any>("/obj/item/clothing/suit/wizrobe/paper", here);
  assert.ok(H.equipToSlot(robe, "wear_suit", true));
  said.length = 0;
  robe.stickmen(H);
  const stick = H.getTurf().contents.find((c: any) => c.isType?.("/mob/living/simple_animal/hostile/stickman"));
  assert.ok(stick);
  assert.strictEqual(stick.faction, H.faction);
  robe.stickmen(H);
  assert.ok(said.some((m) => m.includes("still recharging")));
});

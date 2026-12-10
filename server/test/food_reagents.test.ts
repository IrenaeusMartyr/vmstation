// The food reagents (food_reagents.dm): capsaicin warming and frost oil cooling, pepper spray in the eyes unless
// they're covered, salt and flour left on the floor, boiling cooking oil, corn oil making the floor slippery,
// sugar's hyperglycaemic shock, sprinkles healing security, honey helping surgery, tear juice, and liquid
// electricity shocking anyone who isn't an ethereal
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("food reagents", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Reagents } = await import("../src/game/reagents/holder");
  const { ReagentMethod } = await import("../src/game/reagents/reagent");
  const { Trait } = await import("../src/engine/traits");
  const { TurfWet } = await import("../src/game/turfs/wet_floor");
  const { mindOf } = await import("../src/game/mind");
  const { JOBS } = await import("../src/game/jobs");
  await bootGame();

  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.length) {
      floors.push(t);
      if (floors.length >= 4) break;
    }
  }
  assert.equal(floors.length, 4, "open floors");
  const floor = floors[0];
  const chat = new Map<any, string[]>();
  const human = () => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));
  const tick = (h: any, n = 1) => {
    for (let i = 0; i < n; i++) h.reagents.metabolize(h, true);
  };
  const splash = (path: string, amount: number, target: any, method = ReagentMethod.Touch, temp = 300) => {
    const R = new Reagents(100);
    R.add(path, amount, null, temp);
    R.reaction(target, method);
    return R;
  };

  // Capsaicin warms you up, frost oil cools you down
  const hot = human();
  const startTemp = hot.bodytemperature;
  hot.reagents.add("/datum/reagent/consumable/capsaicin", 10);
  tick(hot, 2);
  assert.ok(hot.bodytemperature > startTemp, "warmer");
  const cold = human();
  cold.reagents.add("/datum/reagent/consumable/frostoil", 10);
  tick(cold, 2);
  assert.ok(cold.bodytemperature < startTemp, "colder");

  // Pepper spray right in the eyes, unless they're covered
  const sprayed = human();
  splash("/datum/reagent/consumable/condensedcapsaicin", 5, sprayed);
  assert.ok(sprayed.eyeBlurry >= 5 && sprayed.confused >= 6, "blinded and confused");
  const masked = human();
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/space", floor);
  helmet.flagsCover |= (1 << 2) | (1 << 4);
  masked.equipToSlot(helmet, "head", true);
  splash("/datum/reagent/consumable/condensedcapsaicin", 5, masked);
  assert.equal(masked.confused, 0, "protected");

  // Salt and flour end up on the floor
  splash("/datum/reagent/consumable/sodiumchloride", 5, floors[1]);
  assert.ok(floors[1].contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/food/salt")), "salt");
  splash("/datum/reagent/consumable/flour", 5, floors[2]);
  const flour = floors[2].contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/food/flour"));
  assert.ok(flour && flour.reagents.amount("/datum/reagent/consumable/flour") === 5, "flour, with the flour in it");

  // Corn oil makes the floor slippery
  splash("/datum/reagent/consumable/cornoil", 5, floors[3]);
  assert.equal(floors[3].isWet(), TurfWet.Lube, "lubed");

  // Boiling cooking oil burns; cold oil doesn't
  const fried = human();
  splash("/datum/reagent/consumable/cooking_oil", 10, fried, ReagentMethod.Touch, 600);
  assert.ok(fried.getFireLoss() > 0, "fried");
  assert.ok(fried.hasTrait(Trait.OilFried), "sizzling");
  const oiled = human();
  splash("/datum/reagent/consumable/cooking_oil", 10, oiled);
  assert.equal(oiled.getFireLoss(), 0, "only oily");

  // Too much sugar and you go into hyperglycaemic shock
  const sweet = human();
  sweet.reagents.add("/datum/reagent/consumable/sugar", 250);
  tick(sweet);
  assert.ok(said(sweet, "hyperglycaemic shock"), "shock");
  assert.ok(sweet.isSleeping(), "out cold");

  // Sprinkles heal security, whose job gives them the metabolism for it
  const officer = human();
  const job = JOBS.get("Security Officer")!;
  assert.ok(job.mindTraits.includes(Trait.LawEnforcementMetabolism), "security's mind trait");
  mindOf(officer).traits.add(Trait.LawEnforcementMetabolism);
  officer.adjustBruteLoss(20);
  officer.reagents.add("/datum/reagent/consumable/sprinkles", 10);
  tick(officer);
  assert.ok(officer.getBruteLoss() < 20, "healed");
  const civilian = human();
  civilian.adjustBruteLoss(20);
  civilian.reagents.add("/datum/reagent/consumable/sprinkles", 10);
  tick(civilian);
  assert.equal(civilian.getBruteLoss(), 20, "not for civilians");

  // Tear juice in the eyes
  const crying = human();
  splash("/datum/reagent/consumable/tearjuice", 5, crying);
  assert.ok(crying.eyeBlurry > 0, "teary");

  // Liquid electricity shocks anyone who isn't an ethereal, sooner or later
  const shocked = human();
  shocked.reagents.add("/datum/reagent/consumable/liquidelectricity", 50);
  let zapped = false;
  shocked.electrocuteAct = () => {
    zapped = true;
    return 0;
  };
  tick(shocked, 40);
  assert.ok(zapped, "shocked");
});

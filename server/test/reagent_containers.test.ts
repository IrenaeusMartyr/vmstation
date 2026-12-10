// The reagent containers as reagent_containers.dm and its folder have them: the transfer amount cycling in hand,
// beaker and bottle fill overlays, pouring and filling, splashing, the bucket on the head, the mortar and pestle,
// syringes drawing blood through transfer_blood_to(), the dropper into the eyes, pills dissolving, patches past
// masks, hyposprays and spent medipens, spray streams and chem puffs, the chem pack's seal, the borg hypo's
// synthesised reagents and a thrown beaker splashing what it hits.
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("reagent containers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master } = await import("../src/controllers/master");
  const { Intent } = await import("../src/engine/mob");
  const { ReagentFlag } = await import("../src/game/reagents/reagent_flags");
  const { SyringeMode } = await import("../src/game/reagents/reagent_containers/syringes");
  await bootGame();
  const ticks = async (n: number) => {
    for (let i = 0; i < n; i++) {
      Master.tick();
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let T: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { T = t; break; }
  }
  const H = world.spawn<any>("/mob/living/carbon/human", T);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);

  // attack_self() cycles the transfer amounts
  const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  assert.strictEqual(beaker.amountPerTransferFromThis, 10);
  beaker.attackSelf(H);
  assert.strictEqual(beaker.amountPerTransferFromThis, 15);
  assert.ok(chat.at(-1)!.includes("transfer amount is now 15 units"));
  beaker.amountPerTransferFromThis = 50;
  beaker.attackSelf(H);
  assert.strictEqual(beaker.amountPerTransferFromThis, 5, "back to the first");

  // Fill overlays: under a tenth is the "-10" state
  beaker.reagents.add("/datum/reagent/water", 4);
  assert.ok(beaker.overlays.some((o: any) => o.state === "beaker-10"));
  beaker.reagents.add("/datum/reagent/water", 41);
  assert.ok(beaker.overlays.some((o: any) => o.state === "beaker80"), "90% is still 80");
  const xl = world.spawn<any>("/obj/item/reagent_containers/glass/beaker/plastic", T);
  xl.reagents.add("/datum/reagent/water", 120);
  assert.ok(xl.overlays.some((o: any) => o.state === "beakerlarge100") && xl.iconState === "beakerwhite", "the x-large borrows the large states");
  const bottle = world.spawn<any>("/obj/item/reagent_containers/glass/bottle", T);
  bottle.reagents.add("/datum/reagent/water", 6);
  assert.ok(bottle.overlays.some((o: any) => o.state === "bottle25"), "a bottle's own levels");

  // Pouring into something refillable, filling from something drainable
  beaker.amountPerTransferFromThis = 10;
  const other = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  beaker.afterAttack(other, H, true);
  assert.strictEqual(other.reagents.total, 10);
  assert.ok(chat.at(-1)!.includes("You transfer 10 units of the solution"));
  const tank = world.spawn<any>("/obj/structure/reagent_dispensers/watertank", T);
  other.afterAttack(tank, H, true);
  assert.strictEqual(other.reagents.total, 20, "the tank isn't refillable, so it fills from it");
  const empty = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  empty.afterAttack(tank, H, true);
  assert.strictEqual(empty.reagents.total, 10);

  // Splashing on harm intent
  H.intent = Intent.Harm;
  const V = world.spawn<any>("/mob/living/carbon/human", world.turfAt(T.x + 1, T.y, T.z));
  await empty.attack(V, H);
  assert.strictEqual(empty.reagents.total, 0, "splashed out");
  H.intent = Intent.Help;

  // Breaking an egg in
  const egg = world.spawn<any>("/obj/item/reagent_containers/food/snacks/egg", T);
  const eggVolume = egg.reagents.total;
  empty.attackBy(egg, H);
  assert.ok(egg.destroyed && Math.abs(empty.reagents.total - eggVolume) < 0.01);

  // The bucket spills over a wearer and stops holding anything
  const bucket = world.spawn<any>("/obj/item/reagent_containers/glass/bucket", T);
  bucket.reagents.add("/datum/reagent/water", 20);
  assert.ok(bucket.slotEquipmentPriority().every((s: string) => s !== "head"), "not quick-equipped to the head with water in it");
  H.equipToSlot(bucket, "head");
  assert.strictEqual(bucket.reagents.total, 0);
  assert.strictEqual(bucket.reagents.flags, ReagentFlag.None);
  H.unequip(bucket);
  assert.strictEqual(bucket.reagents.flags, ReagentFlag.OpenContainer);

  // The mortar and pestle
  const mortar = world.spawn<any>("/obj/item/reagent_containers/glass/mortar", T);
  const pestle = world.spawn<any>("/obj/item/pestle", T);
  const rock = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", T);
  await mortar.attackBy(rock, H);
  assert.strictEqual(mortar.grinded, rock);
  const doAfter = H.doAfter;
  H.doAfter = async () => true;
  await mortar.attackBy(pestle, H);
  H.doAfter = doAfter;
  assert.ok(rock.destroyed && mortar.reagents.has("/datum/reagent/toxin/plasma"), "ground to powder");
  assert.ok(H.getStaminaLoss() >= 30, "tiring work");

  // A syringe draws blood through transfer_blood_to() and injects it
  const syringe = world.spawn<any>("/obj/item/reagent_containers/syringe", T);
  H.putInHands(syringe);
  const blood = H.bloodVolume;
  await syringe.afterAttack(H, H, true);
  assert.strictEqual(syringe.reagents.total, 15);
  assert.strictEqual(H.bloodVolume, blood - 15);
  assert.ok(syringe.reagents.get("/datum/reagent/blood")?.data?.bloodType, "with the donor's blood data");
  assert.strictEqual(syringe.mode, SyringeMode.Inject, "full, so it switches to inject");
  assert.strictEqual(syringe.iconState, "15");
  assert.ok(syringe.overlays.some((o: any) => o.state === "inject"), "held, it shows its mode");
  await syringe.afterAttack(beaker, H, true);
  assert.strictEqual(syringe.reagents.total, 10);
  assert.ok(chat.at(-1)!.includes("The syringe now contains 10 units."));

  // A dropper squirts into the eyes, unless they're covered
  const water = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  water.reagents.add("/datum/reagent/water", 50);
  const d2 = world.spawn<any>("/obj/item/reagent_containers/dropper", T);
  d2.afterAttack(water, H, true);
  assert.strictEqual(d2.reagents.total, 5);
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/sunglasses", T);
  V.equipToSlot(glasses, "glasses");
  d2.afterAttack(V, H, true);
  assert.strictEqual(glasses.reagents?.total, 5, "caught by the glasses");

  // Pills dissolve into something refillable, but not an empty drainable one
  const pill = world.spawn<any>("/obj/item/reagent_containers/pill/charcoal", T);
  const pv = pill.reagents.total;
  const cup = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  pill.afterAttack(cup, H, true);
  assert.ok(!pill.destroyed && chat.at(-1)!.includes("nothing to dissolve"));
  cup.reagents.add("/datum/reagent/water", 5);
  pill.afterAttack(cup, H, true);
  assert.ok(pill.destroyed && cup.reagents.total === 5 + pv);

  // Masks stop pills, but not patches
  const mask = world.spawn<any>("/obj/item/clothing/mask/gas", T);
  V.equipToSlot(mask, "wear_mask");
  const pill2 = world.spawn<any>("/obj/item/reagent_containers/pill", T);
  assert.ok(!pill2.canConsume(V, H));
  assert.ok(chat.at(-1)!.includes("remove their mask first") || chat.at(-1)!.includes("mask first"));
  const patch = world.spawn<any>("/obj/item/reagent_containers/pill/patch", T);
  assert.ok(patch.canConsume(V, H));

  // A hypospray injects; a medipen is spent afterwards
  const hypo = world.spawn<any>("/obj/item/reagent_containers/hypospray/CMO", T);
  hypo.attack(V, H);
  assert.strictEqual(hypo.reagents.total, 25);
  assert.ok(V.reagents.has("/datum/reagent/medicine/omnizine"));
  const pen = world.spawn<any>("/obj/item/reagent_containers/hypospray/medipen", T);
  pen.attack(V, H);
  assert.strictEqual(pen.reagents.total, 0);
  assert.strictEqual(pen.reagents.maxVolume, 0);
  assert.strictEqual(pen.iconState, "medipen0");
  assert.ok(pen.examine(H).some((x: string) => x.includes("It is spent.")));

  // Sprays: stream mode, too little left, and the puff
  const spray = world.spawn<any>("/obj/item/reagent_containers/spray/cleaner", T);
  assert.strictEqual(spray.amountPerTransferFromThis, 2);
  spray.attackSelf(H);
  assert.strictEqual(spray.amountPerTransferFromThis, 5);
  assert.strictEqual(spray.currentRange, 1);
  spray.attackSelf(H);
  assert.strictEqual(spray.amountPerTransferFromThis, 2);
  assert.strictEqual(spray.currentRange, spray.sprayRange, "back to the spray range, which light space cleaner stretches");
  assert.strictEqual(spray.sprayRange, 5);
  const before = spray.reagents.total;
  const target = world.turfAt(T.x + 3, T.y, T.z);
  H.forceMove(T);
  spray.forceMove(T);
  spray.afterAttack(target, H);
  assert.ok(spray.reagents.total < before);
  const puff = [0, 1, 2, 3].flatMap((dx) => world.turfAt(T.x + dx, T.y, T.z)!.contents).find((c: any) => c.isType("/obj/effect/decal/chempuff"));
  assert.ok(puff, "a chem puff");
  for (let i = 0; i < 400 && !puff.destroyed; i++) await ticks(1);
  assert.ok(puff.destroyed, "spent");
  const dry = world.spawn<any>("/obj/item/reagent_containers/spray", T);
  dry.afterAttack(target, H);
  assert.ok(chat.at(-1)!.includes("Not enough left!"));

  // Heavier and mixed reagents shorten the spray
  const mixed = world.spawn<any>("/obj/item/reagent_containers/spray", T);
  mixed.reagents.add("/datum/reagent/water", 10);
  assert.strictEqual(mixed.sprayRange, 3);

  // The chem pack seals
  const pack = world.spawn<any>("/obj/item/reagent_containers/chem_pack", T);
  pack.reagents.add("/datum/reagent/water", 50);
  assert.ok(pack.overlays.some((o: any) => o.state === "chempack5"));
  assert.ok(pack.isOpenContainer());
  H.forceMove(T);
  pack.altClick(H);
  assert.ok(pack.sealed && !pack.spillable);
  assert.ok(pack.isDrawable() && pack.isInjectable() && !pack.isRefillable());

  // The borg hypo synthesises its reagents; the expanded upgrade adds and takes away its own
  const borghypo = world.spawn<any>("/obj/item/reagent_containers/borghypo", T);
  assert.strictEqual(borghypo.reagentList.length, 7);
  assert.ok(borghypo.examine(H).some((x: string) => x.includes("30 units of")));
  borghypo.addReagent("/datum/reagent/medicine/mannitol");
  assert.strictEqual(borghypo.reagentList.length, 8);
  assert.strictEqual(borghypo.modes["/datum/reagent/medicine/mannitol"], 8);
  borghypo.delReagent("/datum/reagent/medicine/mannitol");
  // del_reagent() only looks through as many holders as there are reagents left, so the last one added stays
  assert.strictEqual(borghypo.reagentList.length, 8);
  assert.ok(!borghypo.reagentIds.includes("/datum/reagent/medicine/mannitol") && !borghypo.reagentNames["Mannitol"]);
  borghypo.delReagent("/datum/reagent/medicine/dexalin");
  assert.strictEqual(borghypo.reagentList.length, 7, "one found in the first holders goes");
  borghypo.attack(V, H);
  assert.strictEqual(borghypo.reagentList[0].total, 25);

  // A thrown beaker splashes what it hits
  const thrown = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", T);
  thrown.reagents.add("/datum/reagent/water", 20);
  thrown.thrownBy = H;
  thrown.throwImpact(V, null);
  assert.strictEqual(thrown.reagents.total, 0);
});

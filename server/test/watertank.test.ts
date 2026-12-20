// Backpack tanks (tanks/watertank.dm): the mister comes out of the tank on your back and snaps back anywhere else;
// the janitor mister's nozzle; the firefighter nozzle's three modes, its resin launcher and the foamer's limit; the
// backpack chemical injector dosing its wearer
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("backpack water tanks", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const W = await import("../src/game/items/watertank");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density || t.isBlocked()) continue;
    const r = world.turfAt(t.x + 1, t.y, t.z), r2 = world.turfAt(t.x + 2, t.y, t.z);
    if (r && r2 && r.isType("/turf/open/floor") && r2.isType("/turf/open/floor") && !r.isBlocked() && !r2.isBlocked()) { floor = t; break; }
  }
  const east = world.turfAt(floor.x + 1, floor.y, floor.z)!;
  const jan = world.spawn<any>("/mob/living/carbon/human", floor);
  const said: string[] = [];
  jan.toChat = (m: string) => said.push(m);

  // The janitor's tank: the button only on the back
  const tank = world.spawn<any>("/obj/item/watertank/janitor", floor);
  assert.equal(tank.reagents.total, 500, "full of cleaner");
  jan.putInActiveHand(tank);
  tank.toggleMister(jan);
  assert.ok(said.includes("<span class='warning'>The watertank must be worn properly to use!</span>"));
  assert.ok(!jan.actions.some((a: any) => a.name === "Toggle Mister"), "no button in hand");
  jan.dropItem(tank);
  jan.equipToSlot(tank, "back", true);
  assert.ok(jan.actions.some((a: any) => a.name === "Toggle Mister"), "the button on the back");
  tank.actions[0].trigger();
  const mister = tank.noz;
  assert.ok(jan.held.includes(mister), "mister in hand");
  assert.equal(mister.reagents, tank.reagents, "the tank's reagents");
  mister.attackSelf(jan);
  assert.ok(said.includes("<span class='notice'>You remove the nozzle. You'll now use 10 units per spray.</span>"));
  mister.attackSelf(jan);
  assert.equal(mister.amountPerTransferFromThis, 5);
  const before = tank.reagents.total;
  mister.afterAttack(east, jan, true);
  assert.ok(tank.reagents.total < before, "sprayed from the tank");
  // Dropped, it snaps back
  jan.dropItem(mister);
  assert.equal(mister.loc, tank, "back on the tank");
  assert.ok(said.includes("<span class='notice'>The mister snaps back onto the watertank.</span>"));
  tank.actions[0].trigger();
  assert.ok(jan.held.includes(mister));
  tank.toggleMister(jan);
  assert.equal(mister.loc, tank, "toggled back");
  // Taking the tank off the back takes the mister with it
  tank.actions[0].trigger();
  jan.unequip(tank); tank.forceMove(floor);
  assert.equal(mister.loc, tank);

  // The firefighter tank: extinguisher, launcher, foamer
  const ff = world.spawn<any>("/obj/item/watertank/atmos", floor);
  assert.equal(ff.reagents.total, 200);
  jan.equipToSlot(ff, "back", true);
  ff.toggleMister(jan);
  const noz = ff.noz;
  assert.ok(noz instanceof W.AtmosNozzle && jan.held.includes(noz));
  assert.equal(noz.maxWater, 200);
  noz.attackSelf(jan);
  assert.equal(noz.nozzleMode, W.NozzleMode.ResinLauncher);
  assert.equal(ff.iconState, "waterbackpackatmos_1");
  assert.ok(said.includes("Swapped to resin launcher"));
  // The launcher needs a hundred units and recharges
  const far = world.turfAt(floor.x + 5, floor.y, floor.z)!;
  noz.afterAttack(far, jan, false);
  assert.equal(ff.reagents.total, 100, "a hundred units a shot");
  assert.ok(noz.resinCooldown);
  noz.afterAttack(far, jan, false);
  assert.ok(said.includes("<span class='warning'>Resin launcher is still recharging...</span>"));
  await passTime(1300);
  const resinAt = (t: any) => t.contents.some((c: any) => c.isType("/obj/effect/particle_effect/foam/metal/resin") || c.isType("/obj/structure/foamedmetal/resin"));
  const row = [1, 2, 3, 4, 5].map((i) => world.turfAt(floor.x + i, floor.y, floor.z)!);
  assert.ok(row.some(resinAt), "the container burst into resin foam");
  assert.ok(!row.some((t) => t.contents.some((c: any) => c instanceof W.ResinContainer)), "and is gone");
  noz.resinCooldown = false;
  noz.afterAttack(far, jan, false);
  noz.afterAttack(far, jan, false);
  assert.ok(said.includes("<span class='warning'>You need at least 100 units of water to use the resin launcher!</span>"));
  // The foamer: five batches, and not onto resin
  noz.attackSelf(jan);
  assert.equal(ff.iconState, "waterbackpackatmos_2");
  for (const c of [...east.contents]) if (resinAt({ contents: [c] })) (c as any).qdel();
  assert.ok(!resinAt(east));
  noz.afterAttack(east, jan, true);
  assert.ok(resinAt(east), "foamed");
  noz.afterAttack(east, jan, true);
  assert.ok(said.includes("<span class='warning'>There's already resin here!</span>"));
  noz.metalSynthesisCooldown = 500;
  noz.afterAttack(floor, jan, true);
  assert.ok(said.includes("<span class='warning'>Resin foam mix is still being synthesized...</span>"));
  noz.attackSelf(jan);
  assert.equal(noz.nozzleMode, W.NozzleMode.Extinguisher);
  // Dropping the tank resets its mode
  noz.attackSelf(jan);
  jan.unequip(ff);
  ff.forceMove(floor);
  assert.equal(noz.loc, ff);
  assert.equal(noz.nozzleMode, W.NozzleMode.Extinguisher);
  assert.equal(ff.iconState, "waterbackpackatmos");

  // The operator's tank
  const op = world.spawn<any>("/obj/item/watertank/op", floor);
  assert.equal(op.reagents.total, 2000);
  assert.ok(op.noz.isType("/obj/item/reagent_containers/spray/mister/op"));

  // The chemical injector: only on the back, doses its wearer a fifth of a unit at a time for a unit's effect
  const chem = world.spawn<any>("/obj/item/reagent_containers/chemtank", floor);
  chem.reagents.add("/datum/reagent/medicine/salbutamol", 10);
  jan.putInActiveHand(chem);
  chem.toggleInjection(jan);
  assert.ok(said.includes("<span class='warning'>The chemtank needs to be on your back before you can activate it!</span>"));
  jan.dropItem(chem);
  jan.equipToSlot(chem, "back", true);
  chem.actions[0].trigger();
  assert.ok(chem.on);
  chem.process();
  assert.ok(Math.abs(chem.reagents.total - 9.8) < 0.01, "a fifth of a unit used");
  assert.ok(Math.abs((jan.reagents.get("/datum/reagent/medicine/salbutamol")?.volume ?? 0) - 1) < 0.01, "a unit's worth in the blood");
  jan.unequip(chem);
  chem.forceMove(floor);
  chem.process();
  assert.ok(!chem.on, "off the back, off");
});

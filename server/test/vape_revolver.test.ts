// The e-cigarette and the Russian revolver
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("vape and russian revolver", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("vape test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = (m: string) => chat.push(m);

  // Vape: comes with nicotine, doses the wearer, refills with the cap off
  const vape = world.spawn<any>("/obj/item/clothing/mask/vape", at(5, 5));
  assert.ok(vape.iconState.endsWith("_vape"));
  assert.equal(vape.reagents.amount("/datum/reagent/drug/nicotine"), 50);
  h.equipToSlot(vape, "wear_mask", true);
  vape.equipped(h, "wear_mask");
  const before = vape.reagents.total;
  vape.process();
  assert.ok(vape.reagents.total < before, "puffed");
  const sd = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  vape.attackBy(sd, h);
  assert.ok(vape.screw && vape.overlays.some((o: any) => o.state === "vapeopen_low"), "cap open");
  const mt = world.spawn<any>("/obj/item/multitool", at(5, 5));
  vape.attackBy(mt, h);
  assert.ok(vape.superMode, "overclocked");
  vape.attackSelf(h);
  assert.equal(vape.reagents.total, 0, "emptied");

  // Russian revolver: must be spun before every pull, and only fires at you
  const gun = world.spawn<any>("/obj/item/gun/ballistic/revolver/russian", at(5, 5));
  h.putInHands(gun);
  const other = world.spawn<any>("/mob/living/carbon/human", at(6, 5));
  chat.length = 0;
  gun.afterAttack(other, h, true);
  assert.ok(chat.some((m) => m.includes("anyone but yourself")), "won't shoot others");
  chat.length = 0;
  gun.afterAttack(h, h, true);
  assert.ok(chat.some((m) => m.includes("spin")), "has to be spun first");
  gun.attackSelf(h);
  assert.ok(gun.spun, "spun");
  // A full cylinder (as in the original) always fires: aim at the arm and survive it
  const rounds = gun.getAmmo(false, false);
  assert.ok(rounds > 0);
  h.zoneSelected = "l_arm";
  gun.afterAttack(h, h, true);
  assert.equal(gun.getAmmo(false, false), rounds - 1, "a round went off");
  assert.ok(!gun.spun, "needs spinning again");
  // Spinning a normal revolver shuffles which chamber comes up
  const rev = world.spawn<any>("/obj/item/gun/ballistic/revolver", at(5, 5));
  const n = rev.getAmmo(false, false);
  rev.altClick(h);
  assert.equal(rev.getAmmo(false, false), n, "spinning keeps every round");
});

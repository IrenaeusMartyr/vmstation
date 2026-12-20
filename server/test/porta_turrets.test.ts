// Portable turrets, their covers and frames (porta_turret/*.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("portable turrets", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dataCore, DataRecord } = await import("../src/game/datacore");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && free(t.getStep(4)) && free(t.getStep(4).getStep(4)));
  const user = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  user.toChat = (m: string) => said.push(m);
  user.doAfter = async () => true;
  user.doMob = async () => true;

  // a mapped turret comes with a cover and the default gun
  const t = world.spawn<any>("/obj/machinery/porta_turret", here.getStep(4).getStep(4));
  t.stat = 0;
  t.powered = () => true;
  assert.ok(t.cover && t.cover.parentTurret === t, "covered");
  assert.ok(t.stunProjectile?.includes("electrode") && t.lethalProjectile?.includes("laser"), `the turret gun (${t.stunProjectile}, ${t.lethalProjectile})`);
  // someone not on the records is a threat
  dataCore.security.length = 0;
  assert.ok(t.assessPerp(user) >= 4, "no record: a threat");
  const clean = new DataRecord();
  clean.fields = { name: user.visibleName(), criminal: "None" };
  dataCore.security.push(clean);
  assert.equal(t.assessPerp(user), 0, "a clean record");
  t.authWeapons = true;
  user.slots.wear_id = null;
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", here);
  user.putInActiveHand(gun);
  assert.ok(t.assessPerp(user) >= 4, "armed without authorization");
  // it pops up and shoots
  t.process(2);
  await passTime(700);
  assert.ok(t.raised, "popped up");
  assert.equal(t.cover.iconState, "openTurretCover");

  // the panel: locked until a card with access unlocks it
  const card = world.spawn<any>("/obj/item/card/id", here);
  card.access = [63];
  user.getAccess = () => [63];
  t.reqAccess = [63];
  await t.attackBy(card, user);
  assert.equal(t.locked, false, "unlocked");
  assert.ok(t.uiData(user).html.includes("Check Security Records"));
  t.uiAct(user, "op", { o: "checkrecords" });
  assert.equal(t.checkRecords, false);

  // the emag: off for six seconds, then shoots everyone
  t.emagAct(user);
  assert.ok(t.emagged && !t.on && t.controllock);
  assert.equal(t.assessPerp(user), 10);

  // break it and salvage it
  t.objBreak();
  assert.ok(t.stat & 1);
  assert.equal(t.cover, null, "no cover once broken");

  // building one from a frame
  const f = world.spawn<any>("/obj/machinery/porta_turret_construct", here);
  const wrench = world.spawn<any>("/obj/item/wrench", here);
  const welder = world.spawn<any>("/obj/item/weldingtool", here);
  const sd = world.spawn<any>("/obj/item/screwdriver", here);
  for (const x of [wrench, welder, sd]) { x.useTool = async () => true; x.playSound = () => {}; }
  welder.toolStartCheck = () => true;
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", here, { amount: 10 });
  await f.attackBy(wrench, user);
  await f.attackBy(metal, user);
  await f.attackBy(wrench, user);
  const egun = world.spawn<any>("/obj/item/gun/energy/e_gun", here);
  user.dropItem(gun);
  user.putInActiveHand(egun);
  await f.attackBy(egun, user);
  const prox = world.spawn<any>("/obj/item/assembly/prox_sensor", here);
  user.putInActiveHand(prox);
  await f.attackBy(prox, user);
  await f.attackBy(sd, user);
  await f.attackBy(metal, user);
  await f.attackBy(welder, user);
  const built = here.contents.find((x: any) => x.type === "/obj/machinery/porta_turret");
  assert.ok(built && f.destroyed, "a turret");
  assert.ok(built.stunProjectile?.includes("disabler"), "it fires what the e-gun fires");
});

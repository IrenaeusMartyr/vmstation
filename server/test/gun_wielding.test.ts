// weapon_weight: heavy guns need both hands, light guns in the other hand fire along on harm intent
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("gun wielding", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();
  const lvl = world.loadSpaceLevel("range", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const shooter = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  const said: string[] = [];
  shooter.toChat = (m: string) => said.push(m);
  shooter.userkey = "shooter";

  // The sniper rifle needs the other hand empty
  const sniper = world.spawn<any>("/obj/item/gun/ballistic/automatic/sniper_rifle", at(5, 5));
  const pen = world.spawn<any>("/obj/item/pen", at(5, 5));
  shooter.putInHand(sniper, 1);
  shooter.putInHand(pen, 0);
  shooter.activeHand = 1;
  assert.equal(sniper.weaponWeight, 3);
  const before = sniper.chambered;
  sniper.afterAttack(at(5, 15), shooter, false);
  assert.ok(said.some((m) => m.includes("both hands free")) && sniper.chambered === before, "won't fire one-handed");

  // Two pistols on harm intent: both go off
  shooter.dropItem(sniper);
  shooter.dropItem(pen);
  const a = world.spawn<any>("/obj/item/gun/ballistic/automatic/pistol", at(5, 5));
  const b = world.spawn<any>("/obj/item/gun/ballistic/automatic/pistol", at(5, 5));
  shooter.putInHand(a, 1);
  shooter.putInHand(b, 0);
  shooter.intent = Intent.Harm;
  const roundsA = a.magazine.storedAmmo.length, roundsB = b.magazine.storedAmmo.length;
  a.afterAttack(at(5, 15), shooter, false);
  await passTime(300);
  assert.equal(a.magazine.storedAmmo.length, roundsA - 1, "the first pistol fired");
  assert.equal(b.magazine.storedAmmo.length, roundsB - 1, "and the second one with it");
});

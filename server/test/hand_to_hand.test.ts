// Empty hands against species.dm, human_defense.dm, carbon_defense.dm and living_defense.dm: hugs and shakes, checking
// yourself over, CPR, grabbing, punches and kicks, the shove into walls, people, tables and the open with a gun's grip
// loosening, a cigarette knocked out of someone's mouth, and a monkey's paw (the bite, the disarm, the hug)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

/** An open floor with clear floor `n` tiles all around it */
function clearSquare(world: any, n: number): any {
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let dx = -n; dx <= n && ok; dx++) {
      for (let dy = -n; dy <= n && ok; dy++) {
        const c = world.turfAt(t.x + dx, t.y + dy, t.z) as any;
        if (!c || c.density || !c.isType("/turf/open/floor") || c.contents.some((a: any) => a.density || a.isMob?.())) ok = false;
      }
    }
    if (ok) return t;
  }
  return null;
}

test("hand to hand", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Intent } = await import("../src/engine/mob");
  const { moodOf } = await import("../src/game/mood");
  await bootGame();
  const centre = clearSquare(world, 3);
  assert.ok(centre, "a clear square");
  const at = (dx: number, dy: number) => world.turfAt(centre.x + dx, centre.y + dy, centre.z) as any;
  const r = Math.random;
  const chat: string[] = [];
  const listen = (m: any) => {
    m.toChat = (s: string) => chat.push(s);
    const seen = m.visibleMessage.bind(m);
    m.visibleMessage = (msg: string, selfMsg?: string, ...rest: any[]) => {
      chat.push(msg);
      if (selfMsg) chat.push(selfMsg);
      return seen(msg, selfMsg, ...rest);
    };
    return m;
  };
  const human = (dx: number, dy: number) => listen(world.spawn<any>("/mob/living/carbon/human", at(dx, dy)));
  const said = (re: RegExp) => chat.some((m) => re.test(m));
  const a = human(0, 0);
  const b = human(1, 0);
  a.doAfter = async () => true;
  a.doMob = async () => true;

  // ---- help: a hug for someone standing, a shake for someone down that brings them round ----
  a.intent = Intent.Help;
  b.attackHand(a);
  assert.ok(said(/hugs .* to make .* feel better/), "a hug");
  assert.ok(moodOf(b)?.events.has("hug"), "and they feel better");
  b.knockdown(100);
  const down = b.knockdownUntil;
  b.attackHand(a);
  assert.ok(said(/shakes .* trying to get/), "a shake");
  assert.ok(b.knockdownUntil <= down - 5900, "six seconds off the knockdown");

  // ---- on yourself, checking yourself for injuries ----
  chat.length = 0;
  a.applyDamage(30, "brute", "chest");
  a.attackHand(a);
  assert.ok(said(/You check yourself for injuries/), "examined");
  assert.ok(said(/Your chest is bruised\./) && said(/Your head is OK\./), "limb by limb");
  a.adjustBruteLoss(-30);

  // ---- CPR for someone dying on the floor ----
  b.setKnockdown(0);
  b.adjustOxyLoss(150);
  b.updateHealth();
  assert.ok(b.health < 0 && b.lying, "dying");
  const oxy = b.getOxyLoss();
  b.attackHand(a);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(b.getOxyLoss(), oxy - 7, "a breath of fresh air");
  assert.equal(b.cprTime, world.time, "timed");
  assert.ok(moodOf(a)?.events.has("perform_cpr"), "it feels good to save a life");
  b.adjustOxyLoss(-200);
  b.updateHealth();

  // ---- grab ----
  a.intent = Intent.Grab;
  b.attackHand(a);
  assert.equal(a.pulling, b, "grabbed");
  a.stopPulling();

  // ---- harm: a full-strength punch knocks them down, a kick on the floor never misses ----
  a.intent = Intent.Harm;
  b.setKnockdown(0);
  b.updateMobility();
  Math.random = () => 0.99;
  b.attackHand(a);
  Math.random = r;
  assert.equal(b.getBruteLoss(), 10, "ten brute");
  // fifteen, less whatever the life ticks have recovered since
  assert.ok(b.getStaminaLoss() > 10 && b.getStaminaLoss() <= 15, "and half again in stamina");
  assert.ok(b.knockdownUntil > Date.now() && said(/knocked .* down!/), "knocked down");
  const stamina = b.getStaminaLoss();
  Math.random = () => 0;
  b.attackHand(a);
  Math.random = r;
  assert.equal(b.getBruteLoss(), 11.5, "a kick, at one and a half times");
  assert.ok(b.getStaminaLoss() <= stamina, "kicks do no stamina damage");
  b.fullyHeal?.();
  b.adjustBruteLoss(-100);
  b.adjustStaminaLoss(-100);
  b.setKnockdown(0);
  b.setParalyzed(0);
  b.updateMobility();

  // ---- shoves ----
  a.intent = Intent.Disarm;
  // into someone behind them: both go down
  const c = human(2, 0);
  b.attackHand(a);
  assert.ok(b.knockdownUntil > Date.now() && c.knockdownUntil > Date.now(), "both knocked down");
  assert.ok(said(/shoves .* into /), "shoved into them");
  c.qdel();
  // shoving someone already down kicks them onto their side
  b.attackHand(a);
  assert.ok(b.paralyzedUntil > Date.now() && said(/onto their side/), "kicked onto their side");
  b.setKnockdown(0);
  b.setParalyzed(0);
  b.updateMobility();
  // into the open, holding a gun: the grip loosens, then a second shove drops it
  b.forceMove(at(1, 0));
  b.clearShoveSlowdown();
  const gun = world.spawn<any>("/obj/item/gun/ballistic/automatic/pistol", null);
  b.putInHands(gun);
  b.attackHand(a);
  assert.equal(b.getTurf(), at(2, 0), "pushed back a tile");
  assert.ok(b.movespeedModifiers.has("SHOVE") && said(/grip on the .* loosens/), "slowed and loosened");
  b.forceMove(at(1, 0));
  b.attackHand(a);
  assert.ok(!b.isHolding(gun) && said(/drops the /), "dropped it");
  b.clearShoveSlowdown();
  assert.ok(!b.movespeedModifiers.has("SHOVE"), "the slowdown passes");
  b.forceMove(at(1, 0));
  // onto a table
  const table = world.spawn<any>("/obj/structure/table", at(2, 0));
  b.attackHand(a);
  assert.ok(b.knockdownUntil > Date.now() && said(/onto the /), "onto the table");
  table.qdel();
  b.setKnockdown(0);
  b.updateMobility();
  b.forceMove(at(1, 0));

  // ---- a cigarette knocked out of their mouth ----
  const cig = world.spawn<any>("/obj/item/clothing/mask/cigarette", null);
  b.equipToSlot(cig, "wear_mask");
  a.zoneSelected = "chest";
  Math.random = () => 0;
  b.attackHand(a);
  assert.equal(b.slots.wear_mask, cig, "not aimed at the mouth");
  b.forceMove(at(1, 0));
  a.zoneSelected = "mouth";
  b.attackHand(a);
  Math.random = r;
  assert.ok(b.slots.wear_mask !== cig && said(/knocks off .*cigarette/), "knocked off");

  // ---- a monkey's paw ----
  b.forceMove(at(1, 0));
  b.setKnockdown(0);
  b.updateMobility();
  const m = listen(world.spawn<any>("/mob/living/carbon/monkey", at(1, 1)));
  m.intent = Intent.Help;
  b.attackPaw(m);
  assert.ok(said(/hugs .* to make/), "a monkey hug");
  m.intent = Intent.Harm;
  const before = b.getBruteLoss();
  Math.random = () => 0;
  b.attackPaw(m);
  Math.random = r;
  assert.ok(b.getBruteLoss() > before && said(/bites /), "bitten");
  m.intent = Intent.Disarm;
  const knife = world.spawn<any>("/obj/item/kitchen/knife", null);
  b.putInHands(knife);
  b.attackPaw(m);
  assert.ok(!b.isHolding(knife) && said(/disarmed /), "disarmed by a monkey");
  // a human's hands on a monkey: a punch, a push, and CPR when it's dying
  m.intent = Intent.Help;
  a.intent = Intent.Harm;
  const mhp = m.getBruteLoss();
  Math.random = () => 0.5;
  m.attackHand(a);
  Math.random = r;
  assert.ok(m.getBruteLoss() > mhp && said(/punches /), "punched the monkey");
  m.adjustOxyLoss(200);
  m.updateHealth();
  a.intent = Intent.Help;
  m.attackHand(a);
  await new Promise((res) => setTimeout(res, 20));
  assert.ok(said(/performs CPR on /), "CPR for a dying monkey");
  m.adjustOxyLoss(-200);
  m.updateHealth();
  // muzzled, it can't bite
  const muzzle = world.spawn<any>("/obj/item/clothing/mask/muzzle", null);
  m.equipToSlot?.(muzzle, "wear_mask");
  if (m.isMuzzled()) {
    m.intent = Intent.Harm;
    chat.length = 0;
    b.attackPaw(m);
    assert.ok(said(/can't bite with your mouth covered/), "muzzled");
  }
});

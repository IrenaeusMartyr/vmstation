// The rest of the 2019 spellbook: repulse, summon item, force wall, the traps, lightning bolt, blind
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("wizard spells", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const W = (await import("../src/game/antag/wizard")) as any;
  const spell = (id: string) => W.SPELLS.find((s: any) => s.id === id);
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || !t.isType("/turf/open/floor") || t.density) continue;
    let ok = true;
    for (let i = -1; i <= 1 && ok; i++) for (let j = -1; j <= 1 && ok; j++) { const n = world.turfAt(t.x + i, t.y + j, t.z) as any; if (!n || n.density || n.contents.some((c: any) => c.density || c.isMob?.())) ok = false; }
    if (ok) { floor = t; break; }
  }
  assert.ok(floor, "an open room");
  const wiz = world.spawn<any>("/mob/living/carbon/human", floor);
  const foe = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x + 1, floor.y, floor.z));
  // Blind
  spell("blind").cast(wiz, foe);
  assert.ok(foe.eyeBlind > 0, "blinded");
  // Lightning bolt
  const burn = foe.fireLoss;
  spell("lightningbolt").cast(wiz, foe);
  assert.ok(foe.fireLoss > burn, "struck by lightning");
  // Summon item: mark, drop, recall
  const staff = world.spawn<any>("/obj/item/pen", floor);
  wiz.putInHand(staff, wiz.activeHand);
  spell("summonitem").cast(wiz, null);
  assert.equal(wiz.markedItem, staff, "marked");
  wiz.unequip(staff, true);
  staff.forceMove(world.level(world.stationZ)!.turfs.find((t: any) => t && t !== floor && t.isType("/turf/open/floor")));
  spell("summonitem").cast(wiz, null);
  assert.ok(wiz.held.includes(staff), "recalled to hand");
  // Force wall: blocks everyone but the wizard
  spell("forcewall").cast(wiz, null);
  const wall = floor.contents.find((c: any) => c.type === "/obj/effect/forcefield/wizard");
  assert.ok(wall, "a wall");
  assert.equal(wall.canPass(wiz), true);
  assert.equal(wall.canPass(foe), false);
  // The traps: the caster is immune
  spell("the_traps").cast(wiz, null);
  const trap = [...world.turfsInRange(floor, 3)].flatMap((t: any) => t.contents).find((c: any) => c.isType?.("/obj/structure/trap"));
  assert.ok(trap, "traps summoned");
  trap.lastTrigger = -1000; // the typetree's last_trigger = 0, and world.time is 0 in tests
  trap.crossed(wiz);
  assert.equal(trap.charges, 1, "the caster doesn't set them off");
  trap.crossed(foe);
  assert.equal(trap.charges, 0, "the foe does");
});

test("more wizard spells", async () => {
  const { world } = await import("../src/engine/world");
  const W = (await import("../src/game/antag/wizard")) as any;
  const spell = (id: string) => W.SPELLS.find((s: any) => s.id === id);
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const wiz = world.spawn<any>("/mob/living/carbon/human", floor);
  const foe = world.spawn<any>("/mob/living/carbon/human", floor);
  // Flesh to stone
  spell("fleshtostone").cast(wiz, foe);
  assert.ok(foe.loc?.isType?.("/obj/structure/statue/petrified"), "turned to stone");
  // Soul tap
  const max = wiz.maxHealth;
  W.casterOf(wiz).spells.set("fireball", Date.now() + 60_000);
  spell("tap").cast(wiz, null);
  assert.equal(wiz.maxHealth, max - 20, "paid with the soul");
  assert.equal(W.casterOf(wiz).spells.get("fireball"), 0, "cooldowns reset");
  // Lesser summon guns
  spell("infinite_guns").cast(wiz, null);
  assert.ok(wiz.held.some((h: any) => h?.isType("/obj/item/gun/ballistic/shotgun/boltaction/enchanted")), "a magic rifle in hand");
  // Bind soul
  for (const h of [...wiz.held]) if (h) { wiz.unequip(h, true); h.qdel(); }
  const pen = world.spawn<any>("/obj/item/pen", floor);
  wiz.putInHand(pen, wiz.activeHand);
  spell("lichdom").cast(wiz, null);
  assert.equal(wiz.phylactery, pen, "a phylactery");
  assert.match(pen.name, /ensouled/);
});

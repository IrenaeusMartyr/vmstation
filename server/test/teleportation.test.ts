// Teleportation (teleport.dm, portals.dm, teleportation.dm, stunbaton.dm, teleprod.dm): portal pairs carry you to the
// other end and close together, the hand teleporter opens at most three and dispels its own, the stun baton
// paralyzes until its cell runs dry, and the teleprod flings whoever it stuns somewhere nearby
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("teleportation", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { createPortalPair, Portal } = await import("../src/game/effects/portals");
  const { Intent } = await import("../src/engine/mob");
  await bootGame();

  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density) && !t.area.noteleport) floors.push(t);
  }
  const a = floors[0];
  const b = floors.find((t) => Math.abs(t.x - a.x) > 30 && t.getStep(1) && !t.getStep(1).density)!;
  assert.ok(a && b, "two far-apart floors");
  const human = (where: any) => world.spawn<any>("/mob/living/carbon/human", where);
  const dist = (x: any, y: any) => Math.max(Math.abs(x.x - y.x), Math.abs(x.y - y.y));

  // A portal pair carries you to the other end; closing one closes both
  const pair = createPortalPair(a, b, null, 0, 0)!;
  assert.ok(pair, "a pair opened");
  const [p1, p2] = pair;
  assert.equal(p1.linked, p2);
  const walker = human(a); // standing in the portal, so the far end knows where they came from
  assert.ok(p1.teleport(walker), "through the portal");
  assert.equal(walker.getTurf(), b, "out the other end");
  p1.qdel();
  assert.ok(p2.destroyed, "the other end closed too");

  // The hand teleporter: three pairs at a time, and it dispels its own
  const tele = world.spawn<any>("/obj/item/hand_tele", a);
  const holder = human(a);
  holder.putInHands(tele);
  tele.attackSelf(holder);
  assert.ok(tele.choices.has("None (Dangerous)"), "a random nearby spot to lock on to");
  for (let i = 0; i < 3; i++) tele.lockIn(holder, "None (Dangerous)");
  assert.equal(tele.activePortalPairs.size, 3, "three pairs");
  const before = [...world.atoms.values()].filter((x) => x instanceof Portal).length;
  tele.lockIn(holder, "None (Dangerous)");
  assert.equal(tele.activePortalPairs.size, 3, "recharging");
  assert.equal([...world.atoms.values()].filter((x) => x instanceof Portal).length, before, "no fourth pair");
  const [src, dst] = [...tele.activePortalPairs.entries()][0];
  assert.ok(tele.preAttack(dst, holder), "dispelled");
  assert.ok(src.destroyed && dst.destroyed, "both ends gone");
  assert.equal(tele.activePortalPairs.size, 2, "a pair freed up");

  // The stun baton: on, it paralyzes and stutters; below the cost of a hit it switches off
  const officer = human(b);
  const perp = human(b);
  const baton = world.spawn<any>("/obj/item/melee/baton/loaded", b);
  assert.ok(baton.cell, "comes with a cell");
  baton.attackSelf(officer);
  assert.equal(baton.status, 1, "on");
  officer.intent = Intent.Help;
  baton.attack(perp, officer);
  assert.ok(perp.paralyzedUntil > world.time, "paralyzed");
  assert.ok(perp.stuttering > 0, "stuttering");
  baton.cell.charge = baton.hitcost;
  const victim2 = human(b);
  baton.attack(victim2, officer);
  assert.equal(baton.status, 0, "ran dry and switched off");
  // Off, it only prods
  const prodded = human(b);
  baton.attack(prodded, officer);
  assert.ok(prodded.paralyzedUntil <= world.time, "luckily it was off");

  // A cell too small for a hit is refused; a screwdriver takes the cell out
  const empty = world.spawn<any>("/obj/item/melee/baton", b);
  assert.equal(empty.cell, null, "no cell");
  const tiny = world.spawn<any>("/obj/item/stock_parts/cell", b);
  tiny.maxcharge = 500;
  empty.attackBy(tiny, officer);
  assert.equal(empty.cell, null, "too small");
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", b);
  baton.attackBy(screwdriver, officer);
  assert.equal(baton.cell, null, "cell removed");

  // A bluespace crystal on a cell-less cattleprod makes a teleprod
  const prod = world.spawn<any>("/obj/item/melee/baton/cattleprod", b);
  officer.dropAllHeld?.();
  officer.putInHands(prod);
  const crystal = world.spawn<any>("/obj/item/stack/ore/bluespace_crystal", b);
  prod.attackBy(crystal, officer);
  assert.ok(prod.destroyed, "the cattleprod is gone");
  const teleprod = officer.getActiveHeld() ?? officer.heldItems?.find((i: any) => i?.isType("/obj/item/melee/baton/cattleprod/teleprod"));
  assert.ok(teleprod?.isType("/obj/item/melee/baton/cattleprod/teleprod"), "a teleprod in hand");

  // The teleprod sends whoever it stuns somewhere within fifteen tiles
  const cell = world.spawn<any>("/obj/item/stock_parts/cell/high", b);
  teleprod.attackBy(cell, officer);
  teleprod.attackSelf(officer);
  assert.equal(teleprod.status, 1, "on");
  const flung = human(b);
  teleprod.attack(flung, officer);
  assert.ok(dist(flung, b) <= 15, "landed nearby");

  // Close the hand teleporter's remaining portals so nobody below walks into one
  for (const P of [...world.atoms.values()].filter((x) => x instanceof Portal)) P.qdel();

  // Two linked quantum spin inverters swap whoever carries them
  const s1 = world.spawn<any>("/obj/item/swapper", a);
  const s2 = world.spawn<any>("/obj/item/swapper", b);
  s1.attackBy(s2, officer);
  assert.equal(s1.linkedSwapper, s2, "linked");
  const left = human(a), right = human(b);
  left.putInHands(s1);
  right.putInHands(s2);
  s1.addTimer = (fn: () => void) => fn();
  world.time = Math.max(world.time, 30100);
  s1.attackSelf(left);
  assert.equal(left.getTurf(), b, "the user went to the other end");
  assert.equal(right.getTurf(), a, "and the other carrier came here");

  // A quantum pad sends everything on it to its linked pad
  const pad1 = world.spawn<any>("/obj/machinery/quantumpad", a);
  const pad2 = world.spawn<any>("/obj/machinery/quantumpad", b);
  for (const p of [pad1, pad2]) p.stat = 0;
  const multitool = world.spawn<any>("/obj/item/multitool", a);
  pad2.panelOpen = true;
  pad2.multitoolAct(officer, multitool);
  pad1.multitoolAct(officer, multitool);
  assert.equal(pad1.linkedPad, pad2, "linked by multitool");
  pad1.addTimer = (fn: () => void) => fn();
  const rider = human(a);
  const box = world.spawn<any>("/obj/item/crowbar", a);
  pad1.attackHand(rider);
  assert.equal(rider.getTurf(), b, "sent");
  assert.equal(box.getTurf(), b, "and what was with them");
  const again = human(a);
  pad1.attackHand(again);
  assert.equal(again.getTurf(), a, "recharging");

  // The scroll of teleportation sends its reader to a clear spot in a station area
  const { prompts } = await import("../src/game/input");
  const { teleportLocs } = await import("../src/engine/area");
  const [areaName, area] = [...teleportLocs()].find(([, A]) => A.turfs.some((T: any) => !T.density))!;
  const wizard = human(a);
  const scroll = world.spawn<any>("/obj/item/teleportation_scroll", a);
  wizard.putInHands(scroll);
  const choose = prompts.choose;
  prompts.choose = async () => areaName;
  await scroll.read(wizard);
  prompts.choose = choose;
  assert.equal(wizard.getTurf().area, area, "arrived in the area");
  assert.equal(scroll.uses, 3, "a use spent");

  // Crushing a bluespace crystal blinks you up to eight tiles away; a polycrystal breaks one off into your hand
  const crusher = human(b);
  const crystal2 = world.spawn<any>("/obj/item/stack/ore/bluespace_crystal", b);
  crystal2.amount = 2;
  crusher.putInHands(crystal2);
  crystal2.attackSelf(crusher);
  assert.ok(dist(crusher, b) <= 8, "blinked nearby");
  assert.equal(crystal2.amount, 1, "one crystal used");
  const poly = world.spawn<any>("/obj/item/stack/sheet/bluespace_crystal", b);
  poly.amount = 2;
  const breaker = human(b);
  breaker.putInHands(poly);
  breaker.swapHand();
  assert.equal(breaker.getInactiveHeld(), poly, "held in the other hand");
  poly.attackHand(breaker);
  assert.equal(poly.amount, 1, "one broken off");
  assert.ok(breaker.getActiveHeld()?.isType("/obj/item/stack/ore/bluespace_crystal/refined"), "a refined crystal in hand");

  // A DRAGnet field warps whoever stands in it up to fifteen tiles away when no teleporter is engaged
  const netted = human(b);
  const field = world.spawn<any>("/obj/effect/nettingportal", b);
  field.pop(null);
  assert.ok(dist(netted, b) <= 15, "warped nearby");
  assert.ok(field.destroyed, "the field is gone");
});

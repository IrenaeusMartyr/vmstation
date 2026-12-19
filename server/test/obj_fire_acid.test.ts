// obj_defense.dm's fire and acid: fire_act, SSfire_burning, burn() and its ash, extinguish(), the hot or acid-covered
// item burning a carbon's hand, acid_act and SSacid with the armour loss and the molten lump, obj_destruction by flag,
// lava.dm's burn_stuff and snowdin's liquid plasma, and the overrides (paper, effects, oil, plasma sheets, coal, ore)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("objects burn, melt and go out", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const O = await import("../src/engine/obj");
  const { SSfireBurning, SSacid } = await import("../src/game/obj_defense");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const T = spots[0];
  const T2 = spots[40];

  // Paper catches, its writing scorched; SSfire_burning burns it to ash
  const paper = world.spawn<any>("/obj/item/paper", T);
  paper.info = "hello there general kenobi";
  assert.ok(paper.resistanceFlags & O.FLAMMABLE, "paper is flammable");
  // paper/fire_act() calls ..() and returns nothing
  assert.equal(paper.fireAct(300, 100), undefined);
  assert.ok(paper.resistanceFlags & O.ON_FIRE);
  assert.equal(paper.iconState, "paper_onfire");
  assert.ok(paper.overlays.some((o: any) => o.state === "fire"), "fire overlay");
  assert.ok(O.Obj.burning.has(paper));
  assert.ok(paper.objIntegrity < paper.maxIntegrity, "0.02 * 300 damage");
  for (let i = 0; i < 10 && !paper.destroyed; i++) SSfireBurning.fire();
  assert.ok(paper.destroyed, "burnt up");
  assert.ok(!O.Obj.burning.has(paper));
  const ash = T.contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/ash"));
  assert.ok(ash && ash.desc.includes("Looks like this used to be a paper some time ago."), ash?.desc);

  // Water puts it out; a fireproof thing that's somehow alight goes out on the next burn tick
  const paper2 = world.spawn<any>("/obj/item/paper", T);
  paper2.fireAct(300, 100);
  paper2.extinguish();
  assert.ok(!(paper2.resistanceFlags & O.ON_FIRE) && !O.Obj.burning.has(paper2), "out");
  assert.equal(paper2.iconState, "paper", "update_icon after extinguish");
  paper2.fireAct(300, 100);
  paper2.resistanceFlags |= O.FIRE_PROOF;
  SSfireBurning.fire();
  assert.ok(!(paper2.resistanceFlags & O.ON_FIRE), "fireproof goes out");
  // FIRE_PROOF: no damage, no catching
  const hp = paper2.objIntegrity;
  assert.equal(paper2.fireAct(1000, 100), undefined);
  assert.equal(paper2.objIntegrity, hp);

  // Picking up something burning: a bare hand gets burnt; heat-proof gloves put it out
  const h = world.spawn<any>("/mob/living/carbon/human", T2);
  const chat: string[] = [];
  h.toChat = (m: string) => chat.push(m);
  const hot = world.spawn<any>("/obj/item/paper", T2);
  hot.fireAct(300, 100);
  const arm = h.getBodypart(h.activeHand === 0 ? "l_arm" : "r_arm");
  const burnBefore = arm.burnDam;
  assert.equal(hot.attackHand(h), false);
  assert.ok(chat.some((m) => m.includes("You burn your hand on paper!")), chat.join("|"));
  assert.equal(arm.burnDam, burnBefore + 5);
  assert.ok(!h.held.includes(hot));
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/black", T2);
  h.equipToSlot?.(gloves, "gloves");
  if (h.slots.gloves !== gloves) h.slots.gloves = gloves;
  assert.ok(gloves.maxHeatProtectionTemperature > 360, `black gloves ${gloves.maxHeatProtectionTemperature}`);
  hot.attackHand(h);
  assert.ok(chat.some((m) => m.includes("You put out the fire on paper.")));
  assert.ok(!(hot.resistanceFlags & O.ON_FIRE) && h.held.includes(hot), "picked up");
  // Extinguishing a human puts out what they wear and washes the acid off
  gloves.acidLevel = 50;
  gloves.resistanceFlags |= O.ON_FIRE;
  h.extinguish();
  assert.equal(gloves.acidLevel, 0);
  assert.ok(!(gloves.resistanceFlags & O.ON_FIRE));

  // Acid: it builds to 300 times its strength, eats the armour and the thing, and leaves a molten lump
  const wrench = world.spawn<any>("/obj/item/wrench", T);
  assert.equal(wrench.acidAct(10, 0), false, "no volume, no acid");
  assert.equal(wrench.acidAct(10, 1000), true);
  assert.equal(wrench.acidLevel, 3000, "capped at acidpwr * 300");
  assert.ok(wrench.overlays.some((o: any) => o.state === "acid"));
  assert.ok(O.Obj.acidProcessing.has(wrench));
  const armour = { ...(wrench.armor ?? {}) };
  const integ = wrench.objIntegrity;
  SSacid.fire();
  // round(sqrt(3000) * 0.1) = 5, seven times (each rating but acid and fire)
  assert.equal(wrench.armor.melee, (armour.melee ?? 0) - 35);
  assert.equal(wrench.armor.acid, (armour.acid ?? 0) - 35);
  assert.ok(wrench.objIntegrity < integ || wrench.destroyed, "eaten");
  assert.ok(wrench.acidLevel < 3000 || wrench.destroyed);
  for (let i = 0; i < 40 && !wrench.destroyed; i++) SSacid.fire();
  assert.ok(wrench.destroyed, "melted");
  const lump = T.contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/molten_object"));
  assert.ok(lump && lump.desc === "Looks like this was a wrench some time ago.", lump?.desc);
  // Acid that runs out comes off
  const crowbar = world.spawn<any>("/obj/item/crowbar", T);
  crowbar.resistanceFlags |= O.ACID_PROOF;
  crowbar.acidAct(1, 1);
  SSacid.fire();
  assert.equal(crowbar.acidLevel, 0);
  assert.ok(!O.Obj.acidProcessing.has(crowbar) && !crowbar.overlays.some((o: any) => o.state === "acid"), "acid gone");
  // Acid on a held thing burns a carbon picking it up without acid-proof gloves (they're on the floor, not on us)
  h.slots.gloves = null;
  h.dropItem?.(hot);
  const acidic = world.spawn<any>("/obj/item/screwdriver", T2);
  acidic.acidLevel = 21;
  chat.length = 0;
  acidic.attackHand(h);
  assert.ok(chat.some((m) => m.includes("The acid on screwdriver burns your hand!")), chat.join("|"));

  // obj_destruction by flag: fire burns, acid melts, the rest breaks apart
  // (not a toolbox: its material keying leaves it at 0 integrity, and take_damage ignores anything already at 0)
  const board = world.spawn<any>("/obj/item/clipboard", T);
  board.takeDamage(10000, "burn", "fire", false);
  assert.ok(board.destroyed, `clipboard integrity ${board.objIntegrity}/${board.maxIntegrity}`);
  assert.ok(T.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/ash") && c.desc.includes("clipboard")), "clipboard ash");
  const zero = world.spawn<any>("/obj/item/storage/toolbox", T);
  zero.objIntegrity = 0;
  assert.equal(zero.takeDamage(10000, "burn", "fire", false), 0, "already at nothing");
  assert.ok(!zero.destroyed);

  // Effects don't burn; decals do; oil catches above 480
  const sparks = world.spawn<any>("/obj/effect/particle_effect/sparks", T);
  sparks.fireAct(10000, 100);
  assert.ok(!sparks.destroyed);
  const oil = world.spawn<any>("/obj/effect/decal/cleanable/oil", T2);
  oil.fireAct(400, 100);
  assert.ok(!oil.destroyed, "too cold");
  oil.fireAct(500, 100);
  assert.ok(oil.destroyed && T2.contents.some((c: any) => c.isType("/obj/effect/hotspot")), "oil fire");

  // Coal burnt is a diamond; plasma sheets lit are burning gas
  const coal = world.spawn<any>("/obj/item/trash/coal", T);
  coal.burn();
  assert.ok(T.contents.some((c: any) => c.isType("/obj/item/stack/ore/diamond")));
  const plasma = world.spawn<any>("/obj/item/stack/sheet/mineral/plasma", T2, { amount: 2 });
  const before = T2.air.gases?.plasma ?? T2.air.getMoles?.("plasma") ?? 0;
  plasma.fireAct(1000, 0);
  assert.ok(plasma.destroyed);
  const after = T2.air.gases?.plasma ?? T2.air.getMoles?.("plasma") ?? 0;
  assert.ok(after > before, `plasma released ${before} -> ${after}`);

  // Fire can't reach a cable under an intact floor
  const tiled = spots.find((t: any) => t.intact);
  const cable = world.spawn<any>("/obj/structure/cable", tiled);
  assert.equal(cable.level, 1);
  const cableHp = cable.objIntegrity;
  cable.fireAct(1000, 100);
  assert.equal(cable.objIntegrity, cableHp);

  // ---- lava ----
  const lava = T2.changeTurf("/turf/open/lava");
  const { SSobj } = await import("../src/controllers/subsystems");
  const extinguisher = world.spawn<any>("/obj/item/extinguisher", null);
  extinguisher.resistanceFlags |= O.FIRE_PROOF;
  extinguisher.forceMove(lava);
  assert.ok(extinguisher.resistanceFlags & O.FLAMMABLE && !(extinguisher.resistanceFlags & O.FIRE_PROOF), "even fireproof things burn up in lava");
  assert.ok(extinguisher.resistanceFlags & O.ON_FIRE);
  assert.ok(SSobj.processing.has(lava), "the lava keeps burning");
  const walker = world.spawn<any>("/mob/living/carbon/human", null);
  walker.forceMove(lava);
  assert.equal(walker.getFireLoss(), 20);
  assert.ok(walker.onFire);
  // A catwalk makes it safe
  world.spawn("/obj/structure/lattice/catwalk", lava);
  assert.equal(lava.burnStuff(), false);
  assert.equal(lava.process(), "PROCESS_KILL");
});

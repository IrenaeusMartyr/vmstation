// The thirty-eighth round (docs/featurefix-ledger.md)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("thirty-eighth round", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const z = world.stationZ;
  const free = (t: any) => !!t && t.isType("/turf/open/floor/plasteel") && !t.density && !t.contents.length;
  const here: any = (world.level(z)!.turfs as any[]).find((t: any) => free(t) && [1, 2, 3, 4].every((dx) => free(world.turfAt(t.x + dx, t.y, t.z))));
  assert.ok(here);
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const clean = () => {
    for (let dx = 0; dx <= 4; dx++) for (const c of [...at(dx).contents]) if (!c.isMob?.()) c.qdel();
  };

  // ---- oil footprints: only the prints are drawn, oily shoes show it, and the prints name the shoes ----
  {
    const walker = world.spawn<any>("/mob/living/carbon/human", at(0));
    walker.toChat = () => {};
    const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", null);
    walker.equipToSlot(shoes, "shoes", true);
    world.spawn<any>("/obj/effect/decal/cleanable/oil", at(1));
    walker.dir = 4;
    assert.ok(walker.step(4) && walker.step(4) && walker.step(4));
    assert.ok(shoes.wornOverlays(1).some((o: any) => o.state === "shoeblood" && o.color), "oily shoes show a dark stain");
    const print = at(2).contents.find((c: any) => c.isType("/obj/effect/decal/cleanable/blood/footprints"));
    assert.ok(print && print.bloodState === "oil", "oily footprints");
    assert.equal(print.iconState, "", "no blood print under the oil ones");
    const seen: string[] = [];
    const looker = world.spawn<any>("/mob/living/carbon/human", at(4));
    looker.toChat = (m: string) => seen.push(m);
    looker.examinate(print);
    assert.ok(seen.some((m) => m.includes("belonging to") && m.includes("black shoes")), `the prints name the shoes: ${seen.join(" | ")}`);
    walker.qdel();
    looker.qdel();
    clean();
  }

  // ---- the scanner goggles' button shows the mode they're in ----
  {
    const engi = world.spawn<any>("/mob/living/carbon/human", at(0));
    engi.toChat = () => {};
    const goggles = world.spawn<any>("/obj/item/clothing/glasses/meson/engine", null);
    engi.equipToSlot(goggles, "glasses", true);
    const button = () => engi.actions.find((a: any) => a.name === "Toggle Mode");
    assert.equal(button()?.state, "trayson-", "off");
    goggles.attackSelf(engi);
    assert.equal(button()?.state, "trayson-meson", "the button follows the goggles to meson");
    goggles.attackSelf(engi);
    goggles.attackSelf(engi);
    assert.equal(goggles.mode, "radiation");
    assert.equal(button()?.state, "trayson-radiation", "and to radiation");
    engi.qdel();
    clean();
  }
  // ---- pepper spray: a puff in the face blinds and drops someone with nothing over their eyes and mouth ----
  {
    const { Master } = await import("../src/controllers/master");
    const sprayer = world.spawn<any>("/mob/living/carbon/human", at(0));
    const victim = world.spawn<any>("/mob/living/carbon/human", at(1));
    sprayer.toChat = victim.toChat = () => {};
    const pepper = world.spawn<any>("/obj/item/reagent_containers/spray/pepper", null);
    sprayer.putInHands(pepper);
    const before = pepper.reagents.total;
    pepper.afterAttack(victim, sprayer, true);
    // the puff waits between tiles on a timer, so the ticks need the event loop between them
    for (let i = 0; i < 40; i++) {
      Master.tick();
      await new Promise((r) => setImmediate(r));
    }
    assert.ok(pepper.reagents.total < before, "the spray was used");
    assert.ok(victim.eyeBlind > 0 || victim.eyeBlurry > 0, `pepper spray blinds: blind ${victim.eyeBlind}, blurry ${victim.eyeBlurry}`);
    assert.ok(victim.isParalyzed?.() ?? victim.incapacitated(), "and drops them");
    sprayer.qdel();
    victim.qdel();
    clean();
  }

  // ---- binoculars: held up, they're lowered by a step ----
  {
    const watcher = world.spawn<any>("/mob/living/carbon/human", at(0));
    watcher.toChat = () => {};
    const bino = world.spawn<any>("/obj/item/twohanded/binoculars", null);
    watcher.putInHands(bino);
    bino.attackSelf(watcher);
    assert.ok(bino.wielded, "held up");
    watcher.dir = 4;
    assert.ok(watcher.step(4));
    assert.ok(!bino.wielded, "a step lowers them");
    watcher.qdel();
    clean();
  }

  // ---- the X-01 shows its charge ----
  {
    const gun = world.spawn<any>("/obj/item/gun/energy/e_gun/hos", at(0));
    const charge = () => gun.overlays.filter((o: any) => o.state === "hoslaser_charge_disable").length;
    assert.equal(charge(), 4, `a full X-01 shows four bars: ${JSON.stringify(gun.overlays.map((o: any) => o.state))}`);
    gun.cell.use(gun.cell.maxcharge / 2);
    gun.updateIcon();
    assert.equal(charge(), 2, "half charge, two bars");
    clean();
  }

  // ---- a one-letter reason calls the shuttle ----
  {
    const { CALL_SHUTTLE_REASON_LENGTH } = await import("../src/game/shuttle/emergency");
    assert.equal(CALL_SHUTTLE_REASON_LENGTH, 1);
  }

  // ---- a space suit carries a jetpack in its suit storage ----
  {
    const suit = world.spawn<any>("/obj/item/clothing/suit/space", null);
    assert.ok(suit.allowedItems.includes("/obj/item/tank/jetpack"), "space suit");
    const hardsuit = world.spawn<any>("/obj/item/clothing/suit/space/hardsuit/engine", null);
    assert.ok(hardsuit.allowedItems.includes("/obj/item/tank/jetpack"), "hardsuit");
    const vest = world.spawn<any>("/obj/item/clothing/suit/armor/vest", null);
    assert.ok(!(vest.allowedItems ?? []).includes("/obj/item/tank/jetpack"), "not an armour vest");
  }

  // ---- the extinguisher cabinet: a click opens it, the next takes the extinguisher ----
  {
    const user = world.spawn<any>("/mob/living/carbon/human", at(1));
    user.toChat = () => {};
    const cab = world.spawn<any>("/obj/structure/extinguisher_cabinet", at(0));
    assert.ok(cab.storedExtinguisher && !cab.opened);
    cab.attackHand(user);
    assert.ok(cab.opened && cab.storedExtinguisher, "the first click opens it");
    cab.attackHand(user);
    assert.ok(!cab.storedExtinguisher && user.held.some((i: any) => i?.isType?.("/obj/item/extinguisher")), "the second takes the extinguisher");
    user.qdel();
    clean();
  }

  // ---- a ghost orbits a singularity, and follows it ----
  {
    const { Master } = await import("../src/controllers/master");
    const sing = world.spawn<any>("/obj/singularity", at(0));
    sing.process = () => {};
    const ghost = world.spawn<any>("/mob/dead/observer", at(4));
    ghost.toChat = () => {};
    ghost.orbit(sing);
    assert.equal(ghost.loc, sing.loc, "onto its tile");
    sing.forceMove(at(2));
    for (let i = 0; i < 3; i++) Master.tick();
    assert.equal(ghost.loc, sing.loc, "and after it");
    ghost.qdel();
    sing.qdel();
    clean();
  }

  // ---- a delamination gives no hallucinations and no radiation (a departure) ----
  {
    const sm = world.spawn<any>("/obj/machinery/power/supermatter_crystal/shard", at(0));
    const near = world.spawn<any>("/mob/living/carbon/human", at(3));
    near.toChat = () => {};
    const [h0, r0] = [near.hallucination, near.radiation];
    sm.explode();
    assert.equal(near.hallucination, h0, "no hallucinations");
    assert.equal(near.radiation, r0, "no radiation");
    for (const c of [...at(0).contents]) if (c.isType("/obj/singularity")) c.qdel();
    near.qdel();
    sm.qdel();
    clean();
  }

  // ---- a full-tile window unfastened from the floor stops joining its neighbour, and draws four sides as it's moved ----
  {
    const { Master } = await import("../src/controllers/master");
    const corners = (w: any) => w.overlays.map((o: any) => o.state).filter((s: string) => /^[1-4]-/.test(s)).join(",");
    const a = world.spawn<any>("/obj/structure/window/reinforced/fulltile", at(0));
    const b = world.spawn<any>("/obj/structure/window/reinforced/fulltile", at(1));
    for (let i = 0; i < 5; i++) Master.tick();
    assert.equal(corners(b), "1-w,2-i,3-w,4-i", "joined to its neighbour");
    b.setAnchored(false);
    for (let i = 0; i < 5; i++) Master.tick();
    assert.equal(corners(a), "1-i,2-i,3-i,4-i", "the neighbour closes up");
    assert.equal(corners(b), "1-i,2-i,3-i,4-i", "the unfastened one shows all four sides");
    b.forceMove(at(3));
    for (let i = 0; i < 5; i++) Master.tick();
    assert.equal(corners(b), "1-i,2-i,3-i,4-i", "and still does when moved");
    a.qdel();
    b.qdel();
    clean();
  }

  // ---- an admin's ghost drags another ghost onto a mob, which that player then takes ----
  {
    const { Player } = await import("../src/net/player");
    const { prompts } = await import("../src/game/input");
    const { dragDrop } = await import("../src/game/click");
    const stub = (p: any) => Object.assign(p, { toChat: () => {}, send: () => {}, sendSound: () => {}, openWindow: () => {}, updateWindow: () => {}, queueHud: () => {}, inLobby: false });
    const admin: any = stub(new Player("ck_dragadmin", "ck_dragadmin", "id_dragadmin", null, "superadmin" as any));
    const other: any = stub(new Player("ck_dragged", "ck_dragged", "id_dragged", null, null as any));
    world.players.add(admin);
    world.players.add(other);
    const adminGhost = world.spawn<any>("/mob/dead/observer", at(0));
    const ghost = world.spawn<any>("/mob/dead/observer", at(1));
    admin.setMob(adminGhost);
    other.setMob(ghost);
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(2));
    const alert = prompts.alert;
    prompts.alert = (async () => "Yes") as any;
    dragDrop(adminGhost, ghost, monkey);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    prompts.alert = alert;
    assert.equal(other.mob, monkey, "the dragged ghost's player has the monkey");
    assert.equal(monkey.userkey, "ck_dragged");
    assert.ok(ghost.destroyed, "and the ghost is gone");
    world.players.delete(admin);
    world.players.delete(other);
    adminGhost.qdel();
    monkey.qdel();
    clean();
  }
});

// Hardsuits (hardsuit.dm, toggles.dm, spacesuits/miscellaneous.dm): which helmets have a lamp, the owl suit's modes,
// locked helmets, the visor's doppler array, suit storage lists, and the jetpack's ion trail reaching the client
import { test } from "node:test";
import assert from "node:assert";
import { S2C } from "@vmstation/shared";

process.env.VMSTATION_ENV = "testing";

test("hardsuits", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  await bootGame();
  const floor = world.level(world.stationZ)!.turfs.find((x: any) => x?.isType("/turf/open/floor") && x.area.isType("/area/hallway") && !x.density) as any;
  const H = world.spawn<any>("/mob/living/carbon/human", floor);
  const wear = (path: string) => {
    const suit = world.spawn<any>(path, floor);
    assert.ok(H.equipToSlot(suit, "wear_suit", true), `${path} worn`);
    suit.uiActionClick(H);
    assert.equal(H.slots.head, suit.helmet, `${path}'s helmet raised`);
    return suit;
  };
  const buttons = () => H.actions.map((a: any) => a.name);
  const strip = (suit: any) => {
    suit.toggleHelmet();
    assert.equal(suit.helmet.loc, suit);
    H.unequip(suit);
    suit.qdel();
  };

  await t.test("only helmets with a lamp change their sprite", () => {
    for (const path of ["swat/captain", "swat", "deathsquad"]) {
      const suit = wear(`/obj/item/clothing/suit/space/hardsuit/${path}`);
      const before = suit.helmet.iconState;
      assert.ok(!buttons().includes("Toggle Helmet Light"), `${path}: no lamp button`);
      suit.helmet.attackSelf(H);
      assert.equal(suit.helmet.iconState, before, `${path}: the same sprite`);
      strip(suit);
    }
    const suit = wear("/obj/item/clothing/suit/space/hardsuit/engine");
    assert.equal(buttons().filter((n: string) => n === "Toggle Helmet").length, 1, "one button, not two");
    assert.equal(buttons().filter((n: string) => n === "Toggle Helmet Light").length, 1);
    suit.helmet.attackSelf(H);
    assert.equal(suit.helmet.iconState, "hardsuit1-engineering");
    strip(suit);
    assert.ok(!buttons().some((n: string) => /Helmet/.test(n)), "the buttons go with it");
  });

  await t.test("the owl suit's modes don't unseal it", () => {
    const suit = wear("/obj/item/clothing/suit/space/hardsuit/syndi/owl");
    suit.helmet.attackSelf(H);
    assert.equal(suit.iconState, "hardsuit1-owl");
    suit.helmet.attackSelf(H);
    assert.equal(suit.iconState, "hardsuit0-owl");
    assert.ok(suit.name.endsWith("(combat)"));
    assert.ok(suit.helmet.clothingFlags & 2, "visor_flags = 0: the helmet stays sealed");
    strip(suit);
  });

  await t.test("locked helmets, the carp's friends and the research visor", () => {
    const ert = wear("/obj/item/clothing/suit/space/hardsuit/ert");
    assert.ok(ert.helmet.itemFlags & 2, "nodrop");
    strip(ert);
    const carp = wear("/obj/item/clothing/suit/space/hardsuit/carp");
    assert.ok(H.faction.includes("carp"), `carp: ${H.faction} ${carp.helmet.constructor.name}`);
    strip(carp);
    assert.ok(!H.faction.includes("carp"), "no longer");
    const rd = wear("/obj/item/clothing/suit/space/hardsuit/rd");
    const heard: string[] = [];
    H.toChat = (m: string) => void heard.push(m);
    world.events.emit("explosionSensed", floor, 1, 2, 3, 0.1, 1, 2, 3);
    assert.ok(heard.some((m) => m.includes("Explosion detected! Epicenter: 1, Outer: 2, Shock: 3")), "the bomb radar");
    strip(rd);
  });

  await t.test("armour holds what it's allowed to", () => {
    for (const path of ["/obj/item/clothing/suit/armor/vest", "/obj/item/clothing/suit/space/hardsuit/security", "/obj/item/clothing/suit/det_suit", "/obj/item/clothing/suit/hooded/wintercoat/captain"]) {
      const suit = world.spawn<any>(path, floor);
      H.equipToSlot(suit, "wear_suit", true);
      const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
      assert.ok(H.equipToSlot(gun, "s_store"), `${path} holds a laser`);
      H.unequip(gun);
      gun.qdel();
      H.unequip(suit);
      suit.qdel();
    }
  });

  await t.test("a flick on something new waits for the frame that shows it", () => {
    const sent: [string, any][] = [];
    const p: any = new Player("ck_pilot", "ck_pilot", "id_pilot", null, null);
    p.conn = { send: (type: string, payload: any) => void sent.push([type, payload]) };
    world.players.add(p);
    const space = world.level(world.stationZ)!.turfs.find((x: any) => {
      if (!x || x.x < 20 || x.x > 200 || x.y < 20 || x.y > 200) return false;
      for (let i = 0, o = x; i < 5; i++, o = o.getStep(4)) if (!o?.isType("/turf/open/space") || o.contents.length) return false;
      return true;
    }) as any;
    H.forceMove(space);
    p.mob = H;
    H.client = p;
    p.flush();
    const jet = world.spawn<any>("/obj/item/tank/jetpack/oxygen", space);
    H.equipToSlot(jet, "back", true);
    jet.cycle(H);
    assert.ok(jet.on);
    sent.length = 0;
    assert.ok(H.step(4), "flying");
    jet.ionTrail.process();
    const trail = space.contents.find((a: any) => a.isType("/obj/effect/particle_effect/ion_trails"));
    assert.ok(trail, "an ion trail on the tile left behind");
    const flick = () => sent.findIndex(([type, f]) => type === S2C.fx && f.id === trail.id && f.state === "ion_fade");
    assert.equal(flick(), -1, "held back");
    p.flush();
    const frame = sent.findIndex(([type]) => type === S2C.frame);
    assert.ok(frame >= 0 && flick() > frame, "sent after the trail itself");
  });
});

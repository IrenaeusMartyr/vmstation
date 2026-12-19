// Bar signs (barsigns.dm) and Geiger counters (geiger_counter.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("bar signs and geiger counters", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { barSigns } = await import("../src/game/objects/barsign");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.area.type.includes("hallway") && free(t)) { here = t; break; }
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const bartender = world.spawn<any>("/mob/living/carbon/human", here);
  bartender.client = stub();

  // The sign: off to begin with, then whatever the bar is called
  const sign = world.spawn<any>("/obj/structure/sign/barsign", here);
  assert.equal(sign.iconState, "empty", "switched off");
  const signs = barSigns();
  assert.ok(signs.length > 20 && signs.every((s: any) => !s.path.includes("hiddensigns")), "the public list");
  const bark = signs.find((s: any) => s.name === "The Bark")!;
  sign.reqAccess = null;
  sign.pick(bartender, bark.path);
  assert.equal(sign.iconState, "thebark");
  assert.equal(here.area.name, "The Bark", "the bar takes the name");
  // An EMP breaks it; cable fixes it
  sign.empAct(1);
  assert.ok(sign.broken && sign.iconState === "empbarsign");
  sign.screwdriverAct(bartender);
  const cable = world.spawn<any>("/obj/item/stack/cable_coil", here, { amount: 5 });
  sign.attackBy(cable, bartender);
  assert.equal(sign.broken, false, "rewired");

  // The geiger counter reads the radiation reaching it in its holder's hands
  const { radiationPulse } = await import("../src/game/radiation");
  const geiger = world.spawn<any>("/obj/item/geiger_counter", here);
  bartender.putInHands(geiger);
  geiger.attackSelf(bartender);
  assert.ok(geiger.scanning && geiger.iconState === "geiger_on_1", "on and quiet");
  for (let i = 0; i < 6; i++) {
    radiationPulse(bartender, 1000, 1, false, false);
    geiger.process();
  }
  assert.ok(geiger.radiationCount > 100, `ticking (${geiger.radiationCount})`);
  assert.match(geiger.iconState, /geiger_on_[345]/);
  // update_sound(): the geiger loop clicks for the count
  const count = geiger.radiationCount;
  geiger.process();
  assert.equal(geiger.soundloop.lastRadiation, count);
  geiger.altClick(bartender);
  assert.equal(geiger.radiationCount, 0, "flushed");
});

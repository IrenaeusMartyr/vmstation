// The stabilized pink extract against crossbreeding/_status_effects.dm: creatures in view join a faction named for
// the holder and get a pinkdamagetracker; hurting one breaks the peace (brokenpeace), dropping the holder from the
// faction; and when it ends, everyone leaves the faction and loses the tracker
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("stabilized pink", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { applyStatus, hasStatus, removeStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  H.realName = H.name = "Pinky";
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  const bear = world.spawn<any>("/mob/living/simple_animal/hostile/bear", here.getStep(4));
  const x = world.spawn<any>("/obj/item/slimecross/stabilized/pink", null);
  H.putInHands(x);
  x.process();
  const s = hasStatus(H, "stabilizedpink")!;
  s.def.tick!(s);
  assert.ok(bear.faction.includes("Pinky") && H.faction.includes("Pinky"), "at peace, by the holder's name");
  assert.ok(chat.some((m) => m.includes("generating a fragile aura of peace")));
  const tracker = hasStatus(bear, "pinkdamagetracker")!;
  assert.ok(tracker, "tracked");
  // the tracker's first tick counts from zero health, as the unset lasthealth does
  tracker.def.tick!(tracker);
  tracker.data.damage = 0;
  bear.adjustBruteLoss(10);
  tracker.def.tick!(tracker);
  assert.equal(tracker.data.damage, 10, "the hurt is counted");
  s.def.tick!(s);
  assert.ok(hasStatus(H, "brokenpeace") && !H.faction.includes("Pinky"), "the peace is broken");
  assert.ok(chat.some((m) => m.includes("The peace has been broken!")));
  removeStatus(H, "stabilizedpink");
  assert.ok(!bear.faction.includes("Pinky") && !hasStatus(bear, "pinkdamagetracker"), "all over");
});

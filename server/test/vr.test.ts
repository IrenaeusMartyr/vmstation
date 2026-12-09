// Virtual reality (modules/VR): the sleeper, the virtual body, quitting and the emagged sleeper
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("virtual reality", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const vr = await import("../src/game/vr");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const turfs: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const here = turfs[0], there = turfs[40];
  world.spawn("/obj/effect/landmark/vr_spawn", there);
  const sleeper = world.spawn<any>("/obj/machinery/vr_sleeper", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.realName = h.name = "Dreamer";
  const player: any = new Proxy({ mob: h, ckey: "dreamer", setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.ckey = this.ckey; } } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  h.client = player;
  h.ckey = "dreamer";
  world.players.add(player);

  sleeper.closeMachine(h);
  assert.equal(sleeper.occupant, h);
  sleeper.act(h, "vr_connect");
  const v = player.mob;
  assert.ok(v instanceof vr.VirtualHuman, "in a virtual body");
  assert.equal(v.getTurf(), there, "at the VR spawn");
  assert.equal(v.realName, "Dreamer");
  assert.equal(v.realBody, h);

  // Quitting brings you back, and the avatar waits for you
  v.actions.find((a: any) => a.id === "quit_vr")!.use(v);
  assert.equal(player.mob, h, "back in the real body");
  sleeper.act(h, "vr_connect");
  assert.equal(player.mob, v, "reconnected to the same avatar");

  // Emagged: dying in VR kills you for real
  sleeper.emagAct(null);
  assert.ok(sleeper.youDieInTheGameYouDieForReal);
  v.death();
  assert.equal(player.mob, h, "thrown out on death");
  assert.equal(h.stat, Stat.Dead, "and dead for real");
  world.players.delete(player);
});

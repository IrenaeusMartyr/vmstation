// Mob spawners (corpse.dm, ghost_role_spawners.dm): ghost roles wait for a ghost, corpses appear dead
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("mob spawners", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  const { SSticker } = (await import("../src/game/ticker")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  // An ash walker egg: a ghost clicks it and becomes an ash walker
  SSticker.phase = "playing";
  const egg = world.spawn<any>("/obj/effect/mob_spawn/human/ash_walker", floor);
  const ghost = world.spawn<any>("/mob/dead/observer", floor);
  let became: any = null;
  let asked: any = null;
  const player = { userkey: "ghostie", mob: ghost, roleBans: new Map(), isRoleBanned: () => false, openWindow(w: any) { asked = w; }, setMob(m: any) { became = m; this.mob = m; }, toChat() {} };
  (world.players as any).add(player);
  assert.ok(egg.attackGhost(ghost), "clicked");
  assert.equal(asked?.kind, "alert", "Become an ash walker?");
  egg.becomeBy(player);
  (world.players as any).delete(player);
  assert.ok(became, "became something");
  assert.equal(became.species?.id, "ashlizard", "an ash walker");
  assert.notEqual(became.stat, Stat.Dead);
  assert.ok(egg.destroyed, "the egg hatched");
  // A corpse spawner spawned mid-round makes a body straight away
  const before = [...world.mobs].length;
  world.spawn("/obj/effect/mob_spawn/human/corpse/assistant", floor);
  // It spawns on a timer; under load that can take a while
  let corpse: any = null;
  for (let i = 0; i < 50 && !corpse; i++) {
    await passTime(100);
    corpse = [...world.mobs].slice(before).find((m: any) => m.getTurf?.() === floor);
  }
  assert.ok(corpse, "a body");
  assert.equal(corpse.stat, Stat.Dead, "dead");
  SSticker.phase = "lobby";
});

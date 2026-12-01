// Capture the flag (awaymissions/capture_the_flag.dm) and barricades (machinery/deployable.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("capture the flag and barricades", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const ctf = await import("../src/game/ctf");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();

  // Barricades: projectiles from right behind it pass, and the grenade throws down a line
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && [1, 2].every((d) => free(world.turfAt(t.x, t.y + d, t.z)) && free(world.turfAt(t.x, t.y - d, t.z))));
  const g = world.spawn<any>("/obj/item/grenade/barrier", here);
  g.toggleMode({ toChat() {} });
  assert.equal(g.mode, "vertical");
  g.detonate();
  const bars = [here, world.turfAt(here.x, here.y + 1, here.z), world.turfAt(here.x, here.y - 1, here.z)].map((t: any) => t.contents.find((c: any) => c.isType("/obj/structure/barricade/security")));
  assert.ok(bars.every(Boolean), "three barriers");
  assert.equal(bars[0].density, false, "still folded");
  bars[0].deploy();
  assert.ok(bars[0].density && bars[0].anchored, "deployed");

  // The arena on CentCom
  const controllers = [...world.atoms.values()].filter((a: any) => a instanceof ctf.CtfController) as any[];
  assert.equal(controllers.length, 2, "red and blue controllers");
  const red = controllers.find((c) => c.team === "Red")!;
  const blue = controllers.find((c) => c.team === "Blue")!;
  const flags = [...world.atoms.values()].filter((a: any) => a instanceof ctf.CtfFlag) as any[];
  assert.equal(flags.length, 2);
  assert.ok(flags.every((f) => f.reset), "each flag has its base");

  // An admin turns it on; a ghost joins red
  const on = ctf.toggleAllCtf(null);
  assert.ok(on && red.ctfEnabled && blue.ctfEnabled);
  SSticker.phase = "playing" as any;
  const ghost = world.spawn<any>("/mob/dead/observer", red.getTurf());
  const player: any = new Proxy({ mob: ghost, ckey: "ctfer", prefs: {}, isAdmin: () => false, setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.ckey = this.ckey; } } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  ghost.client = player;
  world.players.add(player);
  red.attackGhost(ghost);
  const fighter = player.mob;
  assert.ok(fighter && fighter !== ghost && fighter.speciesId === "synth", "spawned as a synth");
  assert.ok(fighter.faction.includes("Red"));
  assert.ok(ctf.isCtfTarget(fighter), "in the CTF hardsuit");
  assert.ok(red.teamMembers.has("ctfer"));

  // Grab the blue flag and bring it home
  const blueFlag = flags.find((f) => f.team === "Blue");
  fighter.forceMove(blueFlag.getTurf());
  fighter.activeHand = fighter.held[0] ? 1 : 0;
  blueFlag.attackHand(fighter);
  assert.equal(blueFlag.loc, fighter, "flag taken");
  red.attackBy(blueFlag, fighter);
  assert.equal(red.points, 1, "a point for red");
  assert.equal(blueFlag.getTurf(), blueFlag.reset.getTurf(), "flag back at its base");

  // Bullets only hurt players
  const p = new ctf.CtfProjectile();
  p.prehit(fighter);
  assert.equal(p.damage, 60);
  p.prehit(world.spawn<any>("/mob/living/carbon/human", here));
  assert.equal(p.damage, 0);

  // Turning it off dusts the players
  ctf.toggleAllCtf(null);
  assert.ok(!red.ctfEnabled && fighter.destroyed !== false);
  world.players.delete(player);
});

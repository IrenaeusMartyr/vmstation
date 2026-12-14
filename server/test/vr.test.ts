// Virtual reality: the outfits (clothing/outfits/vr.dm), the murderdome, and modules/VR's sleeper and virtual body
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("virtual reality", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const { equipOutfit } = await import("../src/game/jobs");
  const { mindInitialize } = await import("../src/game/mind");
  const vr = await import("../src/game/vr");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const turfs: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.area.type.includes("hallway") && free(t));
  const here = turfs[0], there = turfs[40];

  // The outfits: all access, and the syndicate one's uplink, implants and faction
  const op = world.spawn<any>("/mob/living/carbon/human", there);
  assert.ok(equipOutfit(op, "/datum/outfit/vr/syndicate"));
  assert.ok(op.slots.wear_id.access.includes(1), "all access");
  assert.ok(op.faction.includes("Syndicate"));
  assert.ok(op.contents.some((c: any) => c.isType("/obj/item/implant/explosive")), "the explosive implant");
  const plasmaman = world.spawn<any>("/mob/living/carbon/human", there);
  plasmaman.setSpecies("plasmaman");
  assert.equal(equipOutfit(plasmaman, "/datum/outfit/vr"), false, "the null job runtimes for plasmamen");

  world.spawn("/obj/effect/landmark/vr_spawn", there);
  const sleeper = world.spawn<any>("/obj/machinery/vr_sleeper", here);
  assert.equal(sleeper.name, "virtual reality sleeper");
  assert.ok(sleeper.stateOpen && sleeper.iconState === "sleeper-open");
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.realName = h.name = "Dreamer";
  const player: any = new Proxy({ mob: h, userkey: "dreamer", setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.userkey = this.userkey; } } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  h.client = player;
  h.userkey = "dreamer";
  world.players.add(player);
  mindInitialize(h);

  sleeper.closeMachine(h);
  assert.equal(sleeper.occupant, h);
  assert.ok(sleeper.uiData(h).html.includes("Connect to VR"), "the occupant can connect");
  assert.ok(!sleeper.uiData(world.spawn("/mob/living/carbon/human", here)).html.includes("Connect to VR"), "nobody else can");
  sleeper.uiAct(h, "vr_connect");
  const v = player.mob;
  assert.ok(v instanceof vr.VirtualHuman, "in a virtual body");
  assert.equal(v.getTurf(), there, "at the VR spawn");
  assert.equal(v.realName, "Dreamer");
  assert.equal(v.realMind, h.mind, "tied to the real mind");
  assert.equal(h.userkey, null);
  assert.ok(sleeper.uiData(h).html.includes("Dreamer"), "the avatar shows in the sleeper");

  // Quitting brings you back, and the avatar waits for you
  v.actions.find((a: any) => a.id === "quit_vr")!.use(v);
  assert.equal(player.mob, h, "back in the real body");
  assert.equal(v.realMind, null);
  sleeper.uiAct(h, "vr_connect");
  assert.equal(player.mob, v, "reconnected to the same avatar");

  // The real body passing out pulls you back
  h.stat = Stat.Unconscious;
  v.life(2);
  assert.equal(player.mob, h, "woken from the dream");
  h.stat = Stat.Conscious;
  sleeper.uiAct(h, "vr_connect");
  assert.equal(player.mob, v);

  // Pacifism comes from the VR area only
  assert.ok(!v.traits.has(Trait.Pacifism), "a hallway isn't VR");

  // Emagged: dying in VR kills you for real
  sleeper.emagAct(null);
  assert.ok(sleeper.youDieInTheGameYouDieForReal);
  assert.ok(sleeper.uiData(h).html.includes("Safety restraints disabled."));
  v.death();
  assert.equal(player.mob, h, "thrown out on death");
  assert.equal(h.stat, Stat.Dead, "and dead for real");
  assert.equal(sleeper.vrHuman, null, "the sleeper lets the avatar go");
  world.players.delete(player);

  // The murderdome's barriers come back
  const b = world.spawn<any>("/obj/structure/barricade/security/murderdome", there);
  assert.equal(b.deployTime, 0);
  b.makeDebris();
  assert.ok(there.contents.some((c: any) => c.isType("/obj/effect/murderdome/dead_barricade")), "a dead barrier");
});

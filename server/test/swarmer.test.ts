// Swarmers (antagonists/swarmer): eat materials, refuse what would wreck the station, fabricate traps and
// barricades, and remove people by cuffing and teleporting them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("swarmers", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.())) { floor = t; break; }
  const s = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", floor);
  s.doAfter = async () => true;
  const told: string[] = [];
  s.toChat = (m: string) => void told.push(m);
  // Eat metal
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", floor);
  metal.amount = 10;
  await s.swarmerAct(metal);
  assert.equal(s.resources, 10, "integrated the metal");
  assert.ok(metal.destroyed);
  // Refuses guns
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  await s.swarmerAct(gun);
  assert.ok(!gun.destroyed && told.some((m) => m.includes("energy or projectile weapon")), "refused the gun");
  // Trap
  s.fabricate("/obj/structure/swarmer/trap", 5);
  assert.equal(s.resources, 5);
  const trap = floor.contents.find((c: any) => c.type === "/obj/structure/swarmer/trap");
  const victim = world.spawn<any>("/mob/living/carbon/human", world.turfAt(floor.x, floor.y + 1, floor.z) ?? floor);
  trap.crossed(victim);
  assert.ok(victim.incapacitated(), "zapped by the trap");
  // Dispersal
  const before = victim.getTurf();
  await s.disperse(victim);
  assert.ok(victim.handcuffed, "energy cuffed");
  assert.notEqual(victim.getTurf(), before, "teleported away");

  // The event: a shell appears at the station's gateway
  {
    const G = await import("../src/game/machinery/gateway");
    const { SSevents } = await import("../src/game/events/events");
    const gate = G.theGateway ?? world.spawn<any>("/obj/machinery/gateway/centerstation", world.turfAt(8, 8, world.stationZ));
    const shells = () => gate.getTurf().contents.filter((a: any) => a.isType("/obj/effect/mob_spawn/swarmer")).length;
    const before = shells();
    SSevents.trigger("spawn_swarmer");
    assert.equal(shells(), before + 1, "a swarmer shell at the gateway");
  }
});

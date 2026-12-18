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
  const near = (dx: number, dy: number) => world.turfAt(floor.x + dx, floor.y + dy, floor.z) ?? floor;
  const s = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", floor);
  s.doAfter = async () => true;
  s.doMob = async () => true;
  const told: string[] = [];
  s.toChat = (m: string) => void told.push(m);
  const { swarmerAct } = await import("../src/game/antag/swarmer");
  assert.equal(s.aiStatus, 3, "AI_OFF");

  // Metal and glass give one resource a bite: a stack loses a sheet at a time
  const metal = world.spawn<any>("/obj/item/stack/sheet/metal", floor);
  metal.amount = 10;
  swarmerAct(metal, s);
  assert.equal(s.resources, 1, "one sheet integrated");
  assert.equal(metal.amount, 9);
  assert.ok(!metal.destroyed);
  // A gun is refused without a word; cable coil with one
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", floor);
  const said = told.length;
  assert.equal(swarmerAct(gun, s), false);
  assert.ok(!gun.destroyed && told.length === said, "silently refused the gun");
  const coil = world.spawn<any>("/obj/item/stack/cable_coil", floor);
  swarmerAct(coil, s);
  assert.ok(told.at(-1)!.includes("does not contain enough materials"));
  // Something with no iron or glass is incompatible
  const paper = world.spawn<any>("/obj/item/paper", floor);
  swarmerAct(paper, s);
  assert.ok(told.at(-1)!.includes("is incompatible with our internal matter recycler"));
  // A deactivated shell is worth fifty, but not past the limit of a hundred
  s.resources = 60;
  const husk = world.spawn<any>("/obj/item/deactivated_swarmer", floor);
  swarmerAct(husk, s);
  assert.equal(s.resources, 60);
  assert.ok(told.at(-1)!.includes("We cannot hold more materials!"));
  s.resources = 0;

  // Left click: anything but the living is swarmer_act(); the living get a stamina shock
  const crowbar = world.spawn<any>("/obj/item/crowbar", floor);
  s.unarmedAttack(crowbar, true);
  assert.ok(crowbar.destroyed && s.resources === 1, "ate the crowbar");
  const victim = world.spawn<any>("/mob/living/carbon/human", near(0, 1));
  victim.toChat = () => {};
  s.unarmedAttack(victim, true);
  assert.equal(victim.getBruteLoss(), 0, "no brute damage");
  assert.ok(victim.getStaminaLoss() > 0, "a stamina shock");
  // Power machinery is refused; lights are disintegrated
  const apcLike = world.spawn<any>("/obj/machinery/power/port_gen/pacman", near(1, 0));
  swarmerAct(apcLike, s);
  assert.ok(told.at(-1)!.includes("Disrupting the power grid") && !apcLike.destroyed);

  // The trap: one per tile; it shocks without hurting and is gone
  s.resources = 10;
  s.createTrap();
  s.createTrap();
  assert.ok(told.at(-1)!.includes("There is already a trap here"));
  assert.equal(s.resources, 5);
  const trap = floor.contents.find((c: any) => c.type === "/obj/structure/swarmer/trap");
  const walker = world.spawn<any>("/mob/living/carbon/human", near(0, -1));
  walker.toChat = () => {};
  trap.crossed(walker, null);
  assert.ok(trap.destroyed, "the trap is spent");
  // A shock of nothing returns nothing, so the carbon's stun never follows; only cyborgs are paralyzed
  assert.ok(!walker.incapacitated(), "a human isn't stunned");
  assert.equal(walker.getFireLoss(), 0, "no burns");

  // Only shocks with the override get through to a swarmer
  assert.equal(s.electrocuteAct(20, "a wire", 1, false, false, true), false, "a tesla shock without override fails");
  // Swarmers block everything but swarmers and disabler beams
  assert.ok(!s.canPass(walker));
  const s2 = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", near(1, 1));
  s2.toChat = (m: string) => void told.push(`s2: ${m}`);
  assert.ok(s.canPass(s2));

  // Ctrl-click a person to cuff and teleport them away
  const before = victim.getTurf();
  s.nextMove = 0;
  s.ctrlClickOn(victim);
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(victim.handcuffed, "energy cuffed");
  assert.notEqual(victim.getTurf(), before, "teleported away");

  // Swarm communication
  s.swarmerChat("beep");
  assert.ok(told.some((m) => /^s2: <B>Swarm communication - Swarmer \(\d+\)<\/b> tones, "/.test(m)), "numbered, and it tones");

  // An EMP leaves one health; another kills, dropping the loot
  s.empAct(1);
  assert.equal(s.health, 1);
  const at = s.getTurf();
  s.empAct(1);
  const { Stat } = await import("../src/engine/mob");
  assert.equal(s.stat, Stat.Dead);
  assert.ok(at.contents.some((c: any) => c.isType("/obj/item/stack/ore/bluespace_crystal")), "a bluespace crystal");

  // The shell: a screwdriver on anything but harm intent deactivates it
  const shell = world.spawn<any>("/obj/effect/mob_spawn/swarmer", near(2, 0));
  const tech = world.spawn<any>("/mob/living/carbon/human", near(2, 1));
  tech.toChat = () => {};
  const driver = world.spawn<any>("/obj/item/screwdriver", tech);
  shell.attackBy(driver, tech);
  assert.ok(shell.destroyed && near(2, 0).contents.some((c: any) => c.isType("/obj/item/deactivated_swarmer")));

  // The event: a shell appears at the station's gateway
  {
    const G = await import("../src/game/machinery/gateway");
    const { SSevents } = await import("../src/game/events/events");
    // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
    const { processRunningEvents } = await import("../src/game/events/round_event");
    const gate = G.theGateway ?? world.spawn<any>("/obj/machinery/gateway/centerstation", world.turfAt(8, 8, world.stationZ));
    const shells = () => gate.getTurf().contents.filter((a: any) => a.isType("/obj/effect/mob_spawn/swarmer")).length;
    const before = shells();
    SSevents.trigger("spawn_swarmer");
    processRunningEvents();
    assert.equal(shells(), before + 1, "a swarmer shell at the gateway");
  }
});

// Devices with nothing behind them before: the anomaly neutralizer, pipe painter, pressure plate, desynchronizer,
// forcefield projector, reverse bear trap and power sink
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("devices", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("device test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const user = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  user.doAfter = async () => true;
  user.doMob = async () => true;

  // The anomaly neutralizer fries itself on an anomaly
  const anomaly = world.spawn<any>("/obj/effect/anomaly/flux", at(6, 5));
  const neutralizer = world.spawn<any>("/obj/item/anomaly_neutralizer", at(5, 5));
  user.putInHands(neutralizer);
  neutralizer.afterAttack(anomaly, user, true);
  assert.ok(anomaly.destroyed && neutralizer.destroyed);

  // The forcefield projector: three fields at most, drained by damage
  const proj = world.spawn<any>("/obj/item/forcefield_projector", at(5, 5));
  user.putInHands(proj);
  for (const x of [7, 8, 9, 10]) proj.afterAttack(at(x, 5), user, false);
  assert.equal(proj.currentFields.size, 3, "three fields");
  const field = [...proj.currentFields][0] as any;
  field.takeDamage(100);
  assert.equal(proj.shieldIntegrity, 150, "damage drains the projector");
  assert.ok(!field.destroyed);
  proj.attackSelf(user);
  assert.equal(proj.currentFields.size, 0, "all off");
  user.dropItem(proj);

  // The desynchronizer: out of reality and back, recharging as long as it was used
  const desync = world.spawn<any>("/obj/item/desynchronizer", at(5, 5));
  user.putInHands(desync);
  desync.attackSelf(user);
  assert.ok(user.loc.isType("/obj/effect/abstract/sync_holder"), "desynchronized");
  world.time += 5000;
  desync.attackSelf(user);
  assert.equal(user.loc, at(5, 5), "back");
  assert.equal(desync.nextUse, world.time + 5000, "recharge as long as the desync");
  user.dropItem(desync);

  // The pressure plate: hidden under a tile it arms, and a step on it signals
  const plate = world.spawn<any>("/obj/item/pressure_plate", at(12, 12));
  const sig = world.spawn<any>("/obj/item/assembly/signaler", at(5, 5));
  user.putInHands(sig);
  plate.attackBy(sig, user);
  assert.equal(plate.sigdev, sig, "signaller attached");
  plate.hide(true);
  assert.ok(plate.active && plate.invisibility === 101);
  let signalled = 0;
  sig.signal = () => signalled++;
  const walker = world.spawn<any>("/mob/living/carbon/human", at(13, 12));
  walker.forceMove(at(12, 12));
  assert.ok(!plate.canTrigger, "clicked");
  plate.trigger();
  assert.equal(signalled, 1);

  // The reverse bear trap: on the head, locked, and a minute later
  const victim = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  if (victim.slots.head) victim.slots.head.qdel();
  const trap = world.spawn<any>("/obj/item/reverse_bear_trap", at(5, 5));
  user.putInHands(trap);
  await trap.attack(victim, user);
  assert.equal(victim.slots.head, trap, "on");
  assert.ok(trap.ticking && trap.timeLeft === 60);
  assert.ok(!victim.dropItemToGround(trap), "locked on");
  trap.timeLeft = 1;
  trap.process();
  trap.snap();
  assert.equal(victim.stat, 3, "dead");

  // The power sink clamps onto an exposed cable and drains
  const T = at(20, 20).changeTurf("/turf/open/floor/plating");
  world.spawn("/obj/structure/cable", T);
  const sink = world.spawn<any>("/obj/item/powersink", T);
  const screwdriver = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  user.forceMove(at(19, 20));
  user.putInHands(screwdriver);
  sink.attackBy(screwdriver, user);
  assert.equal(sink.mode, 1, "clamped");
  assert.ok(sink.anchored && sink.density);
  sink.attackHand(user);
  assert.equal(sink.mode, 2, "operating");
  assert.equal(sink.iconState, "powersink1");
  sink.attackHand(user);
  assert.equal(sink.mode, 1, "off again");

  // Tracking beacons: switched off, they leave the list the teleporters read
  const { teleportBeacons } = await import("../src/game/items/beacon");
  const beacon = world.spawn<any>("/obj/item/beacon", at(3, 3));
  assert.ok(teleportBeacons.has(beacon));
  beacon.attackSelf(user);
  assert.ok(!teleportBeacons.has(beacon) && beacon.iconState === "beacon-off");

  // GPS: a signal for every other tracking GPS, with bearing on the same level
  const { gpsList } = await import("../src/game/components/gps");
  const g1 = world.spawn<any>("/obj/item/gps/science", at(3, 3));
  const g2 = world.spawn<any>("/obj/item/gps/engineering", at(3, 8));
  assert.equal(g1.name, "global positioning system (SCI0)");
  const eng = (g1.uiData().signals as any[]).find((s) => s.entrytag === "ENG0");
  assert.ok(eng && eng.direction === "NORTH" && eng.dist === 5 && eng.degrees === 0, JSON.stringify(eng));
  g2.empAct(1);
  assert.ok(!(g1.uiData().signals as any[]).some((s) => s.entrytag === "ENG0"), "an EMP'd GPS drops off");
  g2.qdel();
  assert.ok(!gpsList().some((G) => G.parent === g2));

  // The pseudocircuit spends a circuit and recharges
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(4, 4));
  const pseudo = world.spawn<any>("/obj/item/electroadaptive_pseudocircuit", borg);
  assert.equal(pseudo.maptext, "5");
  if (borg.cell) {
    assert.ok(pseudo.adaptCircuit(borg, 25));
    assert.equal(pseudo.circuits, 4);
    assert.ok(!pseudo.adaptCircuit(borg, 25), "recharging");
  }

  // The megaphone: loud, every five seconds
  const mega = world.spawn<any>("/obj/item/megaphone", at(5, 5));
  for (const I of [...user.held]) if (I) user.dropItem(I);
  user.putInActiveHand(mega);
  assert.equal(user.getActiveHeld(), mega);
  const args = { message: "hi", spans: [] as string[], language: null, mode: null, uppercase: false };
  world.events.emit("mobSay", user, args);
  assert.ok(args.spans.includes("command_headset"));
  const args2 = { message: "hi", spans: [] as string[], language: null, mode: null, uppercase: false };
  world.events.emit("mobSay", user, args2);
  assert.ok(!args2.spans.length, "recharging");

  // The chameleon projector: scan a thing, hide as it, and a touch breaks it for five seconds
  for (const I of [...user.held]) if (I) user.dropItem(I);
  user.forceMove(at(8, 8));
  const proj2 = world.spawn<any>("/obj/item/chameleon", at(8, 8));
  user.putInActiveHand(proj2);
  assert.equal(proj2.savedAppearance.state, "cigbutt");
  const toolbox = world.spawn<any>("/obj/item/storage/toolbox/mechanical", at(8, 9));
  proj2.afterAttack(toolbox, user, true);
  assert.equal(proj2.savedAppearance.name, toolbox.name, "scanned");
  proj2.attackSelf(user);
  const dummy = proj2.activeDummy;
  assert.ok(dummy && user.loc === dummy && dummy.appearance().state === toolbox.iconState, "disguised");
  const poker = world.spawn<any>("/mob/living/carbon/human", at(9, 8));
  dummy.attackHand(poker);
  assert.ok(dummy.destroyed && user.loc === at(8, 8), "found out");
  assert.ok(!proj2.canUse, "fried for a while");

  // The mind batterer: twice, then burnt out
  for (const I of [...user.held]) if (I) user.dropItem(I);
  const batterer = world.spawn<any>("/obj/item/batterer", user.getTurf());
  user.putInActiveHand(batterer);
  const near = world.spawn<any>("/mob/living/carbon/human", at(10, 8));
  const msgs: string[] = [];
  near.toChat = (m: string) => msgs.push(m);
  batterer.attackSelf(user);
  assert.ok(msgs.some((m) => m.includes("paralyzing wave") || m.includes("electric jolt")), "the wave reaches them");
  batterer.attackSelf(user);
  assert.equal(batterer.iconState, "battererburnt");

  // The radioactive microlaser: irradiates after the wavelength, and cools down
  user.dropItem(batterer);
  const radlaser = world.spawn<any>("/obj/item/healthanalyzer/rad_laser", user.getTurf());
  user.putInActiveHand(radlaser);
  assert.equal(radlaser.getCooldown(), 47, "round() floors, as BYOND's does: 47.5 is 47");
  radlaser.wavelength = 0;
  radlaser.intensity = 1;
  radlaser.attack(near, user);
  assert.ok(radlaser.used && radlaser.iconState === "health1");
  await passTime(300);
  assert.ok(near.radiation === 0, "a little radiation is shrugged off by the skin");
  radlaser.uiAct(user, "topic", { radint: 50 });
  assert.equal(radlaser.intensity, 20);

  // The health analyzer: health scans, chem scans, and a third mode that does nothing
  user.dropItem(radlaser);
  const analyzer = world.spawn<any>("/obj/item/healthanalyzer/advanced", user.getTurf());
  user.putInActiveHand(analyzer);
  const scanLog: string[] = [];
  const realToChat = user.toChat;
  user.toChat = (s: string) => void scanLog.push(s);
  near.adjustBruteLoss(60);
  analyzer.attack(near, user);
  assert.ok(scanLog.some((l) => l.includes("Severe tissue damage detected.")), scanLog.join("\n"));
  assert.ok(scanLog.some((l) => l.includes("==EAR STATUS==")), "the advanced one looks at the ears");
  assert.ok(scanLog.some((l) => l.includes("Brain Activity Level: 100%.")));
  assert.ok(scanLog.some((l) => l.startsWith("<span class='info'>Species: Human</span>")));
  scanLog.length = 0;
  analyzer.attackSelf(user);
  analyzer.attack(near, user);
  assert.ok(scanLog.some((l) => l.includes("Subject contains no reagents.")), scanLog.join("\n"));
  scanLog.length = 0;
  analyzer.scanmode = 2;
  analyzer.attack(near, user);
  assert.deepEqual(scanLog.filter((l) => !l.includes("analyze")), []);
  assert.deepEqual(analyzer.contextVerbs(user).map((v: any) => v.label), ["Switch Verbosity"]);
  analyzer.runContextVerb(user, "toggle_mode");
  assert.equal(analyzer.mode, 0);
  // the dead have their time of death, and maybe a defibrillation
  scanLog.length = 0;
  analyzer.scanmode = 0;
  near.death();
  analyzer.attack(near, user);
  assert.ok(scanLog.some((l) => l.includes("Time of Death:</span> " + near.tod)) && near.tod.length === 8, scanLog.join("\n"));
  assert.ok(scanLog.some((l) => l.includes("defibrillation may be possible!")));
  user.toChat = realToChat;

  // Flashlights: the penlight's holosign at range, flares burning out, glowsticks spent, the EMP light's charges
  const penlight = world.spawn<any>("/obj/item/flashlight/pen", user.getTurf());
  user.dropItem(analyzer);
  user.putInActiveHand(penlight);
  const lying = world.spawn<any>("/mob/living/carbon/human", at(9, 5));
  penlight.afterAttack(lying, user, false);
  assert.ok(at(9, 5).contents.some((c: any) => c.type === "/obj/effect/temp_visual/medical_holosign"), "a holosign over them");
  penlight.afterAttack(lying, user, false);
  assert.equal(at(9, 5).contents.filter((c: any) => c.type === "/obj/effect/temp_visual/medical_holosign").length, 1, "not ready yet");
  user.dropItem(penlight);
  const flare = world.spawn<any>("/obj/item/flashlight/flare", user.getTurf());
  user.putInActiveHand(flare);
  flare.attackSelf(user);
  assert.ok(flare.on && flare.damtype === "fire" && flare.force === flare.onDamage && flare.isHot() > 0);
  flare.fuel = 1;
  flare.process();
  assert.ok(!flare.on && flare.iconState === "flare-empty" && flare.isHot() === 0);
  user.dropItem(flare);
  const glowstick = world.spawn<any>("/obj/item/flashlight/glowstick", user.getTurf());
  user.putInActiveHand(glowstick);
  glowstick.attackSelf(user);
  assert.ok(glowstick.on);
  glowstick.fuel = 1;
  glowstick.process();
  assert.ok(!glowstick.on && glowstick.iconState === "glowstick-empty" && glowstick.lightRange === 0);
  user.dropItem(glowstick);
  const emplight = world.spawn<any>("/obj/item/flashlight/emp", user.getTurf());
  user.putInActiveHand(emplight);
  for (let i = 0; i < 4; i++) emplight.afterAttack(lying, user, true);
  assert.equal(emplight.empCurCharges, 0);
  for (let i = 0; i < 10; i++) emplight.process();
  assert.equal(emplight.empCurCharges, 1, "a charge back every ten ticks");
  user.dropItem(emplight);

  // The T-ray scanner stops when switched off, and a cyborg putting it away switches it off
  const tray = world.spawn<any>("/obj/item/t_scanner", user.getTurf());
  tray.attackSelf(user);
  assert.ok(tray.on && tray.iconState === "t-ray1");
  tray.cyborgUnequip(user);
  assert.ok(!tray.on && tray.iconState === "t-ray0");

  // The pipe painter
  const painter = world.spawn<any>("/obj/item/pipe_painter", at(5, 5));
  assert.ok(painter.examine(user).some((l: string) => l.includes("It is set to grey.")));
});

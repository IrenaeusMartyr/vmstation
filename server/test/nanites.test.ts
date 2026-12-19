// Nanites: hub -> disk -> programmer -> chamber -> host, cloud sync, remotes, and what the programs do
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("nanites", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { Trait } = await import("../src/engine/traits");
  const { subtypesOf } = await import("../src/engine/typetree");
  const { hear } = await import("../src/game/speech");
  const { game } = await import("../src/game/hooks");
  const N = await import("../src/game/research/nanites");
  const { SSresearch } = await import("../src/game/research/techweb");
  await bootGame();
  const lvl = world.loadSpaceLevel("nanite test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x = 20, y = 20) => world.spawn<any>(path, at(x, y));
  const human = (x = 20, y = 20) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => H.said.push(m);
    return H;
  };
  const program = (path: string) => N.makeProgram(`/datum/nanite_program/${path}`) as any;
  /** A host with plenty of nanites running one program */
  const hosting = (path: string, x = 20, y = 20) => {
    const H = human(x, y), nanites = N.addNanites(H, 400)!, P = program(path);
    assert.ok(nanites.addProgram(P));
    return { H, nanites, P };
  };
  /** Answers every prompt with these, in turn */
  const answer = (...answers: any[]) => {
    prompts.num = prompts.text = prompts.choose = (async () => answers.shift() ?? null) as any;
  };

  await t.test("every program has its class, and the designs lead to them", () => {
    assert.ok(N.naniteDesigns.size > 50, `${N.naniteDesigns.size} designs`);
    const plain = subtypesOf("/datum/nanite_program").filter((p) => N.makeProgram(p).constructor === N.NaniteProgram);
    assert.deepEqual(plain.sort(), ["/datum/nanite_program/glitch", "/datum/nanite_program/triggered"]);
    assert.equal(program("regenerative").useRate, 2.5);
  });

  await t.test("from the hub to the host", async () => {
    for (const id of ["nanite_base", "nanite_bio"]) SSresearch.scienceTech.researchNodeId(id, true, false, false);
    const tech = human(10, 10), H = human(12, 10);
    const ctl = spawn("/obj/machinery/computer/nanite_chamber_control", 11, 11), chamber = spawn("/obj/machinery/nanite_chamber", 12, 11);
    const hub = spawn("/obj/machinery/nanite_program_hub", 10, 11), prog = spawn("/obj/machinery/nanite_programmer", 9, 11), disk = spawn("/obj/item/disk/nanite_program", 10, 10);
    for (const M of [ctl, chamber, hub, prog]) M.stat = 0;
    tech.putInHands(disk);
    await hub.attackBy(disk, tech);
    assert.ok(hub.disk === disk);
    assert.equal(hub.uiData().programs.length, 0);
    await hub.uiAct(tech, "set_category", { category: "Medical Nanites" });
    assert.ok(hub.uiData().programs.some((p: any) => p.id === "regenerative_nanites"));
    await hub.uiAct(tech, "download", { program_id: "regenerative_nanites" });
    assert.equal(disk.name, "nanite program disk [Accelerated Regeneration]");
    await hub.uiAct(tech, "eject", {});
    assert.ok(tech.isHolding(disk));

    await prog.attackBy(disk, tech);
    answer(30, 5, 1234);
    await prog.uiAct(tech, "set_activation_delay", {});
    assert.equal(disk.program.activationDelay, 30);
    assert.equal(disk.program.activated, false, "a delay turns it off");
    await prog.uiAct(tech, "set_timer", {});
    assert.equal(disk.program.timer, 10, "ten seconds at least");
    await prog.uiAct(tech, "set_code", { target_code: "activation" });
    assert.equal(disk.program.activationCode, 1234);
    await prog.uiAct(tech, "toggle_active", {});
    assert.equal(disk.program.activationDelay, 0, "and on clears the delay");
    await prog.uiAct(tech, "toggle_active", {});
    disk.program.timer = 0;
    await prog.uiAct(tech, "eject", {});

    assert.equal(ctl.uiData().status, "No occupant detected.");
    chamber.addTimer = (fn: () => void) => fn();
    chamber.openMachine();
    chamber.closeMachine(H);
    assert.ok(chamber.occupant === H);
    assert.equal(ctl.uiData().nanites, null);
    await ctl.uiAct(tech, "nanite_injection", {});
    const nanites = N.naniteOf(H)!;
    assert.equal(nanites.naniteVolume, 100);
    await ctl.attackBy(disk, tech);
    await ctl.uiAct(tech, "add_program", {});
    assert.equal(nanites.programs.length, 1);
    const shown = ctl.uiData().nanites.programs[0];
    assert.equal(shown.name, "Accelerated Regeneration");
    if (chamber.scanLevel < 4) assert.ok(!("killCode" in shown), "the scanner isn't good enough for codes");
    answer(30);
    await ctl.uiAct(tech, "set_safety", {});
    assert.equal(nanites.safetyThreshold, 30);

    // A remote wakes it up
    H.adjustBruteLoss(30);
    nanites.process();
    assert.equal(H.getBruteLoss(), 30);
    const remote = spawn("/obj/item/nanite_remote", 10, 10);
    remote.mode = "Targeted";
    remote.code = 1234;
    chamber.openMachine();
    remote.afterAttack(H, tech);
    assert.ok(nanites.programs[0].activated);
    nanites.process();
    assert.ok(H.getBruteLoss() < 30);
    nanites.naniteVolume = 20;
    const before = H.getBruteLoss();
    nanites.process();
    assert.equal(H.getBruteLoss(), before, "nothing runs under the safety threshold");
    nanites.safetyThreshold = 0;
    nanites.adjustNanites(-10000);
    assert.equal(N.naniteOf(H), null, "ran out");
  });

  await t.test("cloud backups", async () => {
    const tech = human(10, 14), cloud = spawn("/obj/machinery/computer/nanite_cloud_controller", 10, 15), disk = spawn("/obj/item/disk/nanite_program", 10, 14);
    cloud.stat = 0;
    answer(7, 7);
    await cloud.uiAct(tech, "create_backup", {});
    await cloud.uiAct(tech, "create_backup", {});
    assert.ok(tech.said.at(-1).includes("already registered"));
    await cloud.uiAct(tech, "set_view", { view: 7 });
    disk.setProgram(program("stealth"));
    cloud.disk = disk;
    await cloud.uiAct(tech, "upload_program", {});
    assert.equal(cloud.uiData().cloudPrograms[0].name, "Stealth");
    const { nanites } = hosting("monitoring");
    nanites.setCloud(7);
    cloud.stat = 2;
    nanites.cloudSync();
    assert.equal(nanites.programs[0].name, "Monitoring", "an unpowered controller's backups can't be reached");
    cloud.stat = 0;
    nanites.cloudSync();
    assert.deepEqual(nanites.programs.map((P) => P.name), ["Stealth"]);
    cloud.qdel();
    assert.equal(N.getCloudBackup(7, true), null);
  });

  await t.test("sensors, repeaters and relays", async () => {
    const { H, nanites, P: sensor } = hosting("sensor/damage");
    answer(55, 40, "Burn");
    await sensor.setExtraSetting(H, "Sent Code");
    await sensor.setExtraSetting(H, "Damage");
    await sensor.setExtraSetting(H, "Damage Type");
    assert.deepEqual(sensor.extraSettings.map((name: string) => sensor.getExtraSetting(name)), [55, "Burn", 40, "Above"]);
    const copy = sensor.copy();
    assert.equal(copy.damageType, "Burn");
    const stun = program("triggered/stun");
    stun.triggerCode = 55;
    nanites.addProgram(stun);
    H.adjustBruteLoss(50);
    nanites.process();
    assert.ok(H.paralyzedUntil < world.time, "the wrong kind of damage");
    H.adjustFireLoss(45);
    nanites.process();
    assert.ok(H.paralyzedUntil > world.time);

    const { H: hearer, nanites: theirs, P: voice } = hosting("sensor/voice", 25, 20);
    const relayed = hosting("relay", 5, 5), shock = program("triggered/stun");
    relayed.nanites.addProgram(shock);
    shock.triggerCode = 9;
    relayed.nanites.process();
    const repeat = program("sensor/relay_repeat");
    repeat.sentCode = 9;
    repeat.relayChannel = 1;
    repeat.triggerCode = 8;
    repeat.addTimer = (fn: () => void) => fn();
    theirs.addProgram(repeat);
    voice.sentCode = 8;
    voice.sentence = "open sesame";
    hear(hearer, H, null, "Open Sesame", [], null);
    assert.ok(relayed.H.paralyzedUntil < world.time, "case matters");
    hear(hearer, H, null, "please open sesame!", [], null);
    assert.ok(relayed.H.paralyzedUntil > world.time, "heard, repeated over the relay channel, triggered");
  });

  await t.test("passive effects come and go", () => {
    const { H, nanites, P } = hosting("conductive");
    nanites.process();
    assert.ok(H.hasTrait(Trait.ShockImmune));
    H.traits.add(Trait.ShockImmune, "gloves");
    P.qdel();
    assert.ok(H.hasTrait(Trait.ShockImmune), "the other source stays");
    for (const path of ["hardening", "nervous", "pacifying", "blinding", "mute", "fake_death"]) nanites.addProgram(program(path));
    nanites.process();
    assert.equal(H.armorMods.melee, 50);
    assert.equal(H.physiology.stunMod, 0.5);
    assert.ok(H.hasTrait(Trait.Pacifism) && H.hasTrait(Trait.Mute) && H.hasTrait(Trait.DeathComa));
    nanites.qdel();
    assert.equal(H.armorMods.melee, 0);
    assert.equal(H.physiology.stunMod, 1);
    assert.ok(!H.hasTrait(Trait.Pacifism) && !H.hasTrait(Trait.Mute) && !H.hasTrait(Trait.DeathComa));
  });

  await t.test("a subdermal ID opens what the cards did", () => {
    const { H, P } = hosting("triggered/access");
    const door = spawn("/obj/machinery/door/airlock", 21, 20), card = spawn("/obj/item/card/id");
    door.reqAccess = [17];
    card.access = [17];
    H.putInHands(card);
    P.trigger();
    H.dropAllHeld();
    card.qdel();
    assert.ok(door.allowed(H));
    P.deactivate();
    assert.ok(!door.allowed(H));
  });

  await t.test("communication remotes", async () => {
    const { H, P } = hosting("triggered/comm/voice");
    P.commCode = 12;
    const user = human(21, 20), remote = spawn("/obj/item/nanite_remote/comm", 21, 20);
    answer(12, "<b>hello</b>", "greeting");
    await remote.uiAct(user, "set_comm_code", {});
    await remote.uiAct(user, "set_message", {});
    await remote.uiAct(user, "select_mode", { mode: "Targeted" });
    await remote.uiAct(user, "save", {});
    remote.afterAttack(H, user);
    assert.ok(H.said.at(-1).includes("&lt;b&gt;hello"), H.said.at(-1));
    remote.mode = "Off";
    await remote.uiAct(user, "lock", {});
    assert.equal(await remote.uiAct(user, "set_comm_code", {}), false);
    await remote.uiAct(user, "load", { save_id: 1 });
    assert.equal(remote.mode, "Targeted", "a locked one still loads its settings");
    remote.altClick(user);
    assert.ok(remote.locked, "no access");
    remote.emagAct(user);
    assert.ok(!remote.locked);
  });

  await t.test("what breaks them", () => {
    const { nanites, P } = hosting("regenerative");
    P.killCode = 4;
    P.softwareError(5);
    assert.equal(nanites.programs.length, 1);
    assert.equal(nanites.programs[0].name, "Necrosis");
    assert.equal(nanites.programs[0].killCode, 4, "with the original's programming");
    nanites.programs[0].softwareError(2);
    assert.equal(nanites.programs[0].killCode, 0);
    nanites.programs[0].softwareError(5);
    const glitch = nanites.programs[0];
    glitch.softwareError(5);
    assert.ok(glitch.name === "Glitch" && !glitch.destroyed, "the last stop");
    const { H, nanites: emped } = hosting("triggered/emp");
    H.empAct(1);
    assert.ok(emped.naniteVolume < 400);
    assert.equal(emped.programs[0]?.name, "Electromagnetic Resonance", "immune to its own pulse");
    H.mobBiotypes = ["robotic"];
    world.events.emit("speciesGain", H, null, null);
    assert.equal(N.naniteOf(H), null);
    assert.equal(N.addNanites(H, 10), null);
  });

  await t.test("on the HUDs and scanners", () => {
    const { H, nanites } = hosting("monitoring"), doctor = human(21, 20);
    const glasses = (path: string) => {
      doctor.slots.glasses?.qdel();
      doctor.equipToSlot(spawn(path, 21, 20), "glasses");
      return (game.hudOverlays!(doctor, H) ?? []).map((o: any) => o.state);
    };
    nanites.process();
    assert.ok(glasses("/obj/item/clothing/glasses/hud/health").includes("nanite_ping"));
    assert.ok(glasses("/obj/item/clothing/glasses/hud/diagnostic").includes("nanites90"), "401 of 500");
    spawn("/obj/item/nanite_scanner", 21, 20).attack(H, doctor);
    assert.ok(doctor.said.some((s: string) => s.includes("NANITES DETECTED")) && doctor.said.some((s: string) => s.includes("Monitoring")));
    nanites.addProgram(program("stealth"));
    nanites.process();
    assert.ok(!glasses("/obj/item/clothing/glasses/hud/diagnostic").some((s: string) => s.startsWith("nanites")));
  });
});

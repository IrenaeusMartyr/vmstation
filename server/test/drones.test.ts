// Maintenance drones (simple_animal/friendly/drone): the drone itself, its inventory and HUD, the drone network,
// alarms, repairs, reactivation and cannibalising, hacking, being carried, the shell ghosts take, the syndrones,
// the camogear, the robotics console's self-destruct and the cogscarab
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_LOBBY_SECONDS = "100000";

test("drones", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat, NODROP } = await import("../src/engine/mob");
  const { prompts } = await import("../src/game/input");
  const { mindOf } = await import("../src/game/mind");
  const dr = await import("../src/game/mobs/drone");
  const cc = await import("../src/game/antag/clockcult");
  const { ReplicaFabricator } = await import("../src/game/antag/clock_scripts");
  const { uplinkOf } = await import("../src/game/uplink/uplink");
  const { beeFriendly } = await import("../src/game/botany/bees");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const fakePlayer = (mob: any, userkey: string) => {
    const base: any = { mob, userkey, roleBans: new Map(), setMob(m: any) { base.mob = m; m.client = stub(); m.userkey = userkey; } };
    return new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => null) });
  };
  const heard = new Map<any, string[]>();
  const listen = (m: any) => {
    heard.set(m, []);
    m.toChat = (msg: string) => heard.get(m)!.push(msg);
    return m;
  };
  const got = (m: any, text: string) => heard.get(m)!.some((x) => x.includes(text));
  const drone = (dx: number, path = "/mob/living/simple_animal/drone") => {
    const d = listen(world.spawn<any>(path, at(dx)));
    d.doAfter = async () => true;
    d.doMob = async () => true;
    return d;
  };

  // A drone: thirty health, the laws, a duffel bag of tools inside it and a captain's access
  const watcher = drone(5);
  const D: any = drone(0);
  assert.ok(dr.dronesList.has(D) && Object.getPrototypeOf(D) === dr.Drone.prototype);
  assert.equal(D.maxHealth, 30);
  assert.ok(D.laws.startsWith("1. You may not involve yourself") && D.laws.includes("\n2. You may not harm any being"), "the laws, joined as DM joins them");
  assert.ok(D.internalStorage?.isType("/obj/item/storage/backpack/duffelbag/drone"));
  assert.ok(D.internalStorage.contents.some((c: any) => c.isType("/obj/item/multitool")), "tools in the bag");
  assert.ok(D.getAccess().includes(20), "captain's access");
  assert.ok(got(watcher, `DRONE NETWORK: ${D.name} connected.`), "the network hears it connect");
  assert.ok(beeFriendly(D), "bees don't care about drones");

  // The HUD: hands, internal storage and the hat slot
  const hud = D.hudData();
  assert.equal(hud.kind, "dextrous");
  assert.deepEqual(hud.slots!.map((s: any) => s.slot), ["l_hand", "r_hand", "internal_storage", "head"]);
  assert.equal(hud.slots![2].item?.name, D.internalStorage.name);

  // Only hats and masks go on its head, and a hat gives no protection
  const hat = world.spawn<any>("/obj/item/clothing/head/helmet", at(0));
  const tool = world.spawn<any>("/obj/item/screwdriver", at(0));
  assert.equal(D.canEquip(tool, dr.DroneSlot.Head), false);
  assert.ok(D.putInActiveHand(hat) && D.equipToSlot(hat, dr.DroneSlot.Head));
  assert.equal(D.head, hat);
  assert.equal(D.getArmor("head", "melee"), 0, "tiny fragile drones");
  assert.ok(D.examine(D).some((l: string) => l.includes("on its head")));
  assert.ok(D.examine(D).some((l: string) => l === "Its status LED is blinking at a steady rate."), "nobody home");

  // Drone chat and pings reach the other drones
  D.droneChat("hello");
  assert.ok(got(watcher, "Drone Chat:") && got(watcher, "hello"));
  prompts.choose = async () => "High";
  await D.dronePing();
  assert.ok(got(watcher, `DRONE PING: ${D.name}: High priority alert in ${here.area.name}!`));

  // Fire alarms: reported once, cleared when the last source stops
  const alarmSource = world.spawn<any>("/obj/item/screwdriver", at(1));
  world.events.emit("alarmTriggered", "Fire", here.area, alarmSource);
  assert.ok(got(D, `--- Fire alarm detected in ${here.area.name}!`));
  world.events.emit("alarmCancelled", "Fire", here.area, alarmSource);
  assert.ok(got(D, `--- Fire alarm in ${here.area.name} has been cleared.`));

  // A heavy EMP scrambles and hurts it; a screwdriver tightens its screws
  D.empAct(1);
  assert.equal(D.health, 5);
  assert.ok(got(D, "HeAV% DA%^MMA+G TO I/O CIR!%UUT!"));
  assert.ok(D.examine(D).some((l: string) => l.includes("Its screws are very loose!")));
  const mechanic = drone(1);
  const driver = world.spawn<any>("/obj/item/screwdriver", at(1));
  mechanic.putInActiveHand(driver);
  driver.useTool = async () => true;
  D.attackBy(driver, mechanic);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(D.health, D.maxHealth, "repaired");

  // Hacked, then reset to factory defaults with a wrench
  mindOf(D);
  D.updateDroneHack(true);
  assert.ok(D.hacked && D.laws.startsWith("1. You must always involve yourself") && D.speed === 1 && D.ventcrawler === 0);
  assert.equal(D.iconState, "drone_maint_red", "glowing red");
  const wrench = world.spawn<any>("/obj/item/wrench", at(1));
  wrench.useTool = async () => true;
  D.attackBy(wrench, mechanic);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(!D.hacked && D.laws.startsWith("1. You may not involve yourself") && D.speed === 0);
  assert.equal(D.iconState, "drone_maint_grey");

  // A human picks it up, curled into a ball; dropping it lets it go
  const H = listen(world.spawn<any>("/mob/living/carbon/human", at(2)));
  H.doAfter = async () => true;
  H.doMob = async () => true;
  for (const x of [...H.held]) if (x) H.dropItem(x);
  D.attackHand(H);
  await new Promise((r) => setTimeout(r, 10));
  const holder = H.getActiveHeld();
  assert.ok(holder?.isType("/obj/item/clothing/head/mob_holder/drone") && D.loc === holder, "carried");
  assert.equal(holder.name, "drone (hiding)");
  // The reset left the maintenance model as drone_maint_grey, as update_drone_icon() does
  assert.equal(holder.iconState, "drone_maint_grey_hat");
  H.dropItem(holder);
  assert.ok(holder.destroyed && D.loc?.isTurf(), "it uncurls");

  // Dead: the hat and storage fall off, and the network hears it go
  D.death();
  assert.ok(got(watcher, `DRONE NETWORK: ${D.name} is not responding.`));
  assert.ok(!D.head && !D.internalStorage && hat.loc?.isTurf(), "dropped");
  assert.ok(D.examine(D).some((l: string) => l.includes("ERROR -- OFFLINE")));
  // Nobody to come back to it: the faux gadget is missing
  await D.tryReactivate(mechanic);
  assert.ok(got(mechanic, "You can't seem to find the"));
  // With a player it reboots
  D.client = stub();
  await D.tryReactivate(mechanic);
  assert.equal(D.stat, Stat.Conscious, "reactivated");
  D.client = null;

  // Another drone strips a dead one for parts
  const spare = drone(3);
  spare.death();
  mechanic.adjustBruteLoss(10);
  prompts.alert = async () => "Cannibalize";
  spare.attackDrone(mechanic);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(spare.destroyed && mechanic.health === mechanic.maxHealth, "repaired from the remains");
  // A drone touching a carbon does nothing
  const hurt = H.getBruteLoss();
  mechanic.unarmedAttack(H, true);
  assert.equal(H.getBruteLoss(), hurt);

  // Gibbing a drone dusts it
  const victim = drone(3);
  victim.gib();
  assert.ok(victim.destroyed);

  // The robotics console blows up drones that still answer to the station
  const console_ = world.spawn<any>("/obj/machinery/computer/robotics", at(4));
  console_.allowed = () => true;
  assert.ok(console_.uiData(H).html.includes(`<b>Name:</b> ${watcher.name}`));
  console_.uiAct(H, "killdrone", { id: watcher.id });
  assert.ok(watcher.destroyed, "self destructed");

  // The drone shell: not before the game starts; afterwards a ghost becomes a drone
  const shell = world.spawn<any>("/obj/item/drone_shell", at(2));
  const ghost = listen(world.spawn<any>("/mob/dead/observer", at(2)));
  const player: any = fakePlayer(ghost, "dronie");
  (world.players as any).add(player);
  shell.attackGhost(ghost);
  assert.ok(got(ghost, "Can't become a drone before the game has started."));
  const made = shell.becomeDrone(player);
  assert.ok(made instanceof dr.Drone && player.mob === made && shell.destroyed);
  (world.players as any).delete(player);

  // Syndrones carry an uplink with ten telecrystals, thirty for the badass one with a weapons implant
  const synd = drone(1, "/mob/living/simple_animal/drone/syndrone");
  assert.ok(synd.hacked && synd.laws === "1. Interfere.\n2. Kill.\n3. Destroy.");
  assert.equal(uplinkOf(synd.internalStorage)?.telecrystals, 10);
  assert.ok(synd.head?.isType("/obj/item/clothing/head/helmet/space/hardsuit/syndi"));
  const badass = drone(1, "/mob/living/simple_animal/drone/syndrone/badass");
  assert.equal(uplinkOf(badass.internalStorage)?.telecrystals, 30);
  assert.ok(badass.contents.some((c: any) => c.isType("/obj/item/implant/weapons_auth")));

  // The snowflake drone's holographic hat can't come off, and switches to a mask
  const flake = drone(2, "/mob/living/simple_animal/drone/snowflake");
  assert.ok(flake.desc.endsWith("This drone appears to have a complex holoprojector built on its 'head'."));
  const camo = flake.head;
  assert.ok(camo?.isType("/obj/item/clothing/head/chameleon/drone") && (camo.itemFlags & NODROP) !== 0);
  const toggle = flake.actions.find((a: any) => a.name === "Toggle Headgear Mode");
  assert.ok(toggle && flake.actions.some((a: any) => a.name === "Randomise Headgear"));
  toggle.use(flake);
  assert.ok(camo.destroyed && flake.head?.isType("/obj/item/clothing/mask/chameleon/drone"), "now a mask");

  // A drone touched by Ratvar becomes a cogscarab
  const convert = drone(4);
  const scarabTurf = convert.getTurf();
  cc.ratvarAct(convert);
  assert.ok(convert.destroyed && scarabTurf.contents.some((c: any) => c.isType("/mob/living/simple_animal/drone/cogscarab/ratvar")));

  // The cogscarab: a brass toolbox with a fabricator and a slab, the Hierophant Network, and no access
  const scarab = drone(3, "/mob/living/simple_animal/drone/cogscarab/ratvar");
  scarab.userkey = "scarab";
  scarab.client = stub();
  scarab.possessedBy(fakePlayer(scarab, "scarab"));
  assert.ok(cc.isServant(scarab), "a servant");
  assert.equal(scarab.getAccess().length, 0);
  assert.ok(scarab.internalStorage?.isType("/obj/item/storage/toolbox/brass/prefilled/ratvar"));
  const box = scarab.internalStorage.contents;
  assert.ok(box.some((c: any) => c instanceof ReplicaFabricator) && box.some((c: any) => c.isType("/obj/item/clockwork/slab")), "a fabricator and a slab");
  assert.equal(scarab.binarycheck(), false);
  // A dead cogscarab is reactivated by a servant's fabricator, and only fiddled with by anyone else
  const other = drone(4, "/mob/living/simple_animal/drone/cogscarab");
  other.client = stub();
  other.death();
  const fab = box.find((c: any) => c instanceof ReplicaFabricator);
  await fab.fabricate(other, scarab);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(other.stat, Stat.Conscious, "reactivated");
  other.death();
  await other.tryReactivate(H);
  assert.ok(got(H, "You fiddle around with"));
});

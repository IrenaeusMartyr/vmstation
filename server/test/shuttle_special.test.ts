// Special shuttle objects (special.dm, assault_pod.dm, challenge.dm's energy cannon): the Wabbajack statue waking
// when two altars have sleepers, the altars' sleep and glow, the bar that boots off non-staff, the godmode bar staff
// with the bar's access, the luxury shuttle's ticket booth (its drained-account and change quirks), and the assault
// pod targeting device setting a landing zone for its consoles
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("special shuttle objects", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Trait } = await import("../src/engine/traits");
  const { ACCESS } = await import("../src/game/access");
  const { openAccount } = await import("../src/game/economy");
  const { LuxuryShuttleBooth } = await import("../src/game/shuttle/special");
  const { docks } = await import("../src/game/shuttle/shuttle");
  const { prompts } = await import("../src/game/input");
  const { Mind } = await import("../src/game/mind");
  await bootGame();

  const lvl = world.level(world.stationZ)!;
  const floors = lvl.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked());
  const spot = floors[Math.floor(floors.length / 2)] as any;
  const at = (dx: number, dy = 0) => world.turfAt(spot.x + dx, spot.y + dy, spot.z) as any;
  const human = (t: any) => {
    const h = world.spawn<any>("/mob/living/carbon/human", t);
    h.toChat = () => {};
    return h;
  };

  // The statue: a welded, unpowered energy cannon, asleep until two altars have sleepers
  const statue = world.spawn<any>("/obj/machinery/power/emitter/energycannon/magical", at(0));
  assert.equal(statue.state, 2, "welded");
  assert.equal(statue.active, false);
  assert.equal(statue.iconState, "wabbajack_statue");
  const left = world.spawn<any>("/obj/structure/table/abductor/wabbajack/left", at(2));
  const right = world.spawn<any>("/obj/structure/table/abductor/wabbajack/right", at(-2));
  const far = world.spawn<any>("/obj/structure/table/abductor/wabbajack", at(6));
  far.process();
  assert.equal(far.name, "inert wabbajack altar", "no statue in reach");
  const a = human(null);
  a.forceMove(at(2));
  const b = human(null);
  b.forceMove(at(-2));
  let said = "";
  left.say = (m: string) => (said = m);
  left.process();
  right.process();
  assert.equal(said, "You sleep so it may wake.", "it speaks the first time");
  assert.equal(left.sleepers[0], a);
  assert.ok(a.sleepingUntil > world.time, "asleep");
  assert.equal(a.color, "#800080", "glowing purple");
  statue.process();
  assert.ok(statue.active, "it opens its eyes");
  assert.equal(statue.iconState, statue.iconStateOn);
  b.forceMove(at(-3));
  right.process();
  statue.process();
  assert.ok(!statue.active, "and closes them");
  assert.ok(statue.emagAct(null) === false && (await statue.attackBy(world.spawn<any>("/obj/item/wrench", null), a)) === true, "untouchable");

  // The bar: anyone but bar staff climbing it is booted off
  const bar = world.spawn<any>("/obj/structure/table/wood/bar", at(0, 3));
  const climber = human(at(0, 2));
  let told = "";
  climber.toChat = (m: string) => (told = m);
  bar.crossed(climber, at(0, 2));
  assert.equal(told, "<span class='notice'>No climbing on the bar please.</span>");
  assert.ok(climber.paralyzedUntil > world.time, "paralysed");
  const bartender = human(at(0, 2));
  bartender.mind = new Mind("bartender");
  bartender.mind.assignedRole = "Bartender";
  let toldStaff = "";
  bartender.toChat = (m: string) => (toldStaff = m);
  bar.crossed(bartender, at(0, 2));
  assert.equal(toldStaff, "", "staff may");

  // The bar staff: godmode, with the bar's access
  const drone = world.spawn<any>("/mob/living/simple_animal/drone/snowflake/bardrone", at(1, 3));
  assert.ok(drone.hasTrait(Trait.Godmode));
  assert.ok(drone.getAccess().includes(ACCESS.cent_bar));
  const maid = world.spawn<any>("/mob/living/simple_animal/hostile/alien/maid/barmaid", at(-1, 3));
  assert.ok(maid.hasTrait(Trait.Godmode) && maid.aiStatus === 3, "godmode, AI_OFF");
  assert.ok(maid.getAccess().includes(ACCESS.cent_bar) && maid.getAccess().includes(ACCESS.captain));
  assert.ok(bar.isBarstaff(maid), "staff by access");

  // The luxury ticket booth
  const booth = world.spawn<any>("/obj/effect/forcefield/luxury_shuttle", at(0, -3));
  const rich = human(at(0, -2));
  const card = world.spawn<any>("/obj/item/card/id", null);
  const acc = openAccount("rich", "Captain");
  acc.balance = 600;
  card.account = acc.id;
  rich.putInHands(card);
  let welcome = "";
  booth.say = (m: string) => (welcome = m);
  booth.bumpedBy(rich);
  assert.equal(acc.balance, 100, "the fare taken");
  assert.ok(welcome.includes("Welcome aboard"));
  assert.ok(booth.canPass(rich), "let through");
  assert.ok(LuxuryShuttleBooth.approvedPassengers.has(rich));

  // A poor account is emptied, but nothing is credited
  const poor = human(at(1, -2));
  const pcard = world.spawn<any>("/obj/item/card/id", null);
  const pacc = openAccount("poor", "Assistant");
  pacc.balance = 100;
  pcard.account = pacc.id;
  poor.putInHands(pcard);
  booth.bumpedBy(poor);
  assert.equal(pacc.balance, 0);
  assert.equal(booth.payees.get(poor) ?? 0, 0);
  assert.ok(!booth.canPass(poor));

  // Paying too much: the money's taken, the change is given as a holochip, and they're let through (a departure)
  const flush = human(at(-1, -2));
  const chip = world.spawn<any>("/obj/item/holochip", flush, { credits: 600 });
  chip.updateIcon();
  booth.bumpedBy(flush);
  assert.ok(chip.destroyed, "taken");
  assert.equal(booth.payees.get(flush), 0, "nothing left on account");
  const change = flush.held.find((I: any) => I?.isType("/obj/item/holochip"));
  assert.equal(change?.credits, 100, "the change, in hand");
  assert.ok(welcome.includes("Here is your change."));
  assert.ok(booth.canPass(flush), "let through");

  // The assault pod targeting device
  const device = world.spawn<any>("/obj/item/assault_pod", at(0, -5));
  const podConsole = world.spawn<any>("/obj/machinery/computer/shuttle", at(1, -5));
  podConsole.shuttleId = "steel_rain";
  const { teleportLocs } = await import("../src/engine/area");
  const area = [...teleportLocs().keys()][0];
  prompts.choose = async () => area;
  const pilot = human(at(0, -5));
  let set = "";
  pilot.toChat = (m: string) => (set = m);
  await device.attackSelf(pilot);
  const id = `assault_pod(${device.id})`;
  assert.equal(set, "Landing zone set.");
  assert.ok(docks.has(id) && docks.get(id)!.name === "Landing Zone");
  assert.equal(docks.get(id)!.getTurf()!.area.name, area);
  assert.equal(podConsole.possibleDestinations, id);
  assert.ok(device.destroyed);
});

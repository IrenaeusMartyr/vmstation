// The core random events (modules/events): controls gate on earliest start and occurrences, each run makes an event
// that starts, announces, ticks and ends on its own schedule, and the events do what the original's do
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("random events", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSevents, eventsRunning, eventList } = await import("../src/game/events/events");
  const { RoundEvent, stopTimedEvents } = await import("../src/game/events/round_event");
  const { SSticker } = await import("../src/game/ticker");
  const { jobState, ALL_JOBS } = await import("../src/game/jobs");
  const { cargo, CargoConsole } = await import("../src/game/cargo/cargo");
  const { departmentBudgets } = await import("../src/game/economy");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { diseasesOf } = await import("../src/game/disease/disease");
  await bootGame();

  const ids = eventList().map((e) => e.id);
  assert.ok(ids.includes("shuttle_loan"), "the shuttle loan is a random event");
  assert.ok(!ids.includes("economy_boom") && !ids.includes("economy_crash"), "no invented events");

  // Earliest start: the shuttle loan waits seven minutes into the round, and happens once
  const loanControl = { id: "shuttle_loan", name: "Shuttle Loan", path: "/datum/round_event_control/shuttle_loan", fallbackWeight: 10, event: RoundEvent };
  SSticker.roundStartTime = world.time;
  assert.ok(!SSevents.canSpawnEvent(loanControl, 0, ""), "too early");
  SSticker.roundStartTime = world.time - 8 * 60_000;
  assert.ok(SSevents.canSpawnEvent(loanControl, 0, ""), "after seven minutes");
  SSevents.counts.set("shuttle_loan", 1);
  assert.ok(!SSevents.canSpawnEvent(loanControl, 0, ""), "only once a round");
  SSevents.counts.delete("shuttle_loan");

  const latest = () => [...eventsRunning()].at(-1) as any;
  const runOut = (E: any) => {
    for (let i = 0; i < 2000 && eventsRunning().includes(E); i++) E.process();
  };

  // Bureaucratic error: a random job becomes the overflow
  assert.equal(jobState.overflowRole, "Assistant");
  SSevents.trigger("bureaucratic_error");
  runOut(latest());
  assert.ok(ALL_JOBS.includes(jobState.overflowRole), "the overflow role moved to some job");

  // Brand intelligence: the origin machine starts throwing its stock, and silencing it ends the event
  stopTimedEvents();
  SSevents.trigger("brand_intelligence");
  const brand = latest();
  assert.ok((brand as unknown) instanceof RoundEvent);
  for (let i = 0; i < 25; i++) brand.process();
  if (brand.originMachine) {
    assert.equal(brand.originMachine.shootInventory, 1, "the origin is rampant");
    assert.equal(brand.originMachine.shutUp, 0);
    brand.originMachine.shutUp = 1;
    brand.process();
    assert.ok(!eventsRunning().includes(brand), "vanquished");
  }

  // Communications blackout: the AIs always hear about it
  stopTimedEvents();
  const ai = world.spawn<any>("/mob/living/silicon/ai", world.turfAt(2, 2, world.stationZ));
  const aiChat: string[] = [];
  ai.toChat = (m: string) => aiChat.push(m);
  SSevents.trigger("comms_blackout");
  runOut(latest());
  assert.ok(aiChat.some((m) => m.includes("-BZZ")), "the AI was warned");

  // False alarm: announces something that can happen now, without running it
  stopTimedEvents();
  SSevents.trigger("falsealarm");
  const fa = latest();
  runOut(fa);
  assert.equal(eventsRunning().length, 0, "nothing really happened");

  // Random heart attack: a crewmember with a client and a heart
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(3, 3, world.stationZ));
  h.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, sendFx: () => {} };
  const fakePlayer: any = new Proxy({ mob: h, userkey: "hearty", prefs: {} }, { get: (o: any, k) => (k in o ? o[k] : () => {}) });
  (world.players as Set<any>).add(fakePlayer);
  SSevents.trigger("heart_attack");
  runOut(latest());
  assert.ok(diseasesOf(h).some((d: any) => d.path === "/datum/disease/heart_failure"), "heart failure");
  (world.players as Set<any>).delete(fakePlayer);

  // The shuttle loan: CentCom asks, cargo agrees, and the shuttle comes back with their problem
  stopTimedEvents();
  SSevents.trigger("shuttle_loan");
  const loan = latest();
  loan.process();
  loan.process();
  assert.equal(cargo.shuttleLoan, loan, "CentCom asked");
  const supply = SSshuttle.shuttles.get("supply")!;
  SSshuttle.moveToDock(supply, "supply_away");
  const consoleT = world.turfAt(4, 4, world.stationZ);
  const console = world.spawn<any>("/obj/machinery/computer/cargo", consoleT);
  assert.ok(console instanceof CargoConsole);
  assert.ok(console.uiData(null as never).loan && !console.uiData(null as never).loan_dispatched, "the console offers the loan");
  loan.dispatchType = 5; // pizza delivery
  loan.thanksMsg = "The cargo shuttle should return in 5 minutes.";
  loan.bonusPoints = 0;
  const before = departmentBudgets.CAR;
  const user = world.spawn<any>("/mob/living/carbon/human", consoleT);
  assert.ok(await console.uiAct(user, "loan", {}), "loaned");
  assert.ok(loan.dispatched && supply.mode === "called" && supply.destination === "supply_home", "the shuttle is on its way");
  assert.equal(supply.timeLeft(1), 3000);
  assert.equal(departmentBudgets.CAR, before);
  assert.ok(cargo.centcomMessage.includes("Pizza delivery for"), "CentCom's note");
  // Once the shuttle is under way, CentCom's problem is loaded onto it in transit
  loan.process();
  assert.ok(!eventsRunning().includes(loan), "over");
  assert.equal(cargo.shuttleLoan, null, "the loan is settled");
  const pizzas = supply.turfs().flatMap((t: any) => t.contents).filter((a: any) => a.isType("/obj/item/pizzabox"));
  assert.equal(pizzas.length, 6, "six pizzas");

  // The bomb comes already ticking
  const bomb = world.spawn<any>("/obj/machinery/syndicatebomb/shuttle_loan", consoleT);
  assert.ok(bomb.active && bomb.anchored && bomb.timerSet >= 480 && bomb.timerSet <= 600);
  stopTimedEvents();
});

// Syndicate contractors (syndicate_contract.dm, contractor.dm, contract_uplink.dm): the contract kit, logging into
// the contract uplink, contract generation and the payout floor, accepting and aborting, extraction at the dropoff,
// the pod taking the target, payment in telecrystals and contract rep, the contractor hub and the round end report;
// plus stuffing someone into an open closet
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("contractor", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const C = await import("../src/game/antag/contractor");
  const T = await import("../src/game/antag/traitor");
  const { ExtractionPod } = await import("../src/game/cargo/supplypod");
  const { mindOf } = await import("../src/game/mind");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const { defaultPreferences } = await import("../src/net/player");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: defaultPreferences("stub") } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const human = (name: string, at = floor) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at);
    h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    h.doAfter = async () => true;
    h.doMob = async () => true;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));

  const { dataCore } = await import("../src/game/datacore");
  // A few crew to be targets
  const crew = ["Target One", "Target Two", "Target Three", "Target Four", "Target Five", "Target Six", "Target Seven"].map((n) => human(n));
  for (const h of crew) {
    const m = mindOf(h);
    m.assignedRole = "Assistant";
    dataCore.manifestInject(h);
  }

  // The kit: the tablet, the loadout, the baton, the guide and three extras
  const kit = world.spawn<any>("/obj/item/storage/box/syndicate/contract_kit", floor);
  assert.ok(kit instanceof C.ContractKit);
  const tablet: any = kit.contents.find((I: any) => I.isType("/obj/item/modular_computer/tablet/syndicate_contract_uplink"));
  assert.ok(tablet, "the tablet");
  assert.ok(kit.contents.some((I: any) => I.isType("/obj/item/storage/box/syndicate/contractor_loadout")), "the loadout");
  assert.ok(kit.contents.some((I: any) => I.isType("/obj/item/melee/classic_baton/telescopic/contractor_baton")), "the baton");
  assert.ok(kit.contents.some((I: any) => I instanceof C.ContractorGuide && I.info.includes("Welcome agent")), "the guide");
  assert.equal(kit.contents.length, 7, "three extras");
  const drive = tablet.hardDrive();
  assert.ok(drive instanceof C.SyndicateHardDrive, "the syndicate drive");
  const program = drive.storedFiles.find((f: any) => f instanceof C.ContractUplinkProgram);
  assert.ok(program, "the contract uplink program");
  program.computer = tablet;

  // Only traitors can log in
  const crewmate = human("Not A Traitor");
  program.act(crewmate, "PRG_login", {});
  assert.equal(drive.traitorData, null, "no contracts for the crew");

  const agent = human("Contract Agent");
  const traitor = T.makeTraitor(agent)!;
  program.act(agent, "PRG_login", {});
  assert.equal(drive.traitorData, traitor, "the data is baked into the drive");
  const contractor = traitor.contractor!;
  assert.equal(contractor.assignedContracts.length, 6, "six contracts");
  const sum = contractor.assignedContracts.reduce((a, c) => a + c.contract.payout + c.contract.payoutBonus, 0);
  assert.ok(sum >= 30, "worth at least 30 TC");
  assert.ok(contractor.hub && contractor.hub.hubItems.length === 4, "the hub");
  assert.ok(contractor.assignedContracts.every((c) => c.contract.dropoff && c.ransom >= 1800 && c.ransom <= 4500), "dropoffs and ransoms");
  assert.ok((program.uiData(agent) as any).contracts.some((c: any) => c.status === C.ContractStatus.Inactive), "contracts listed");

  // Accepting one, then trying to extract away from the dropoff
  const contract = contractor.assignedContracts.find((c) => c.contract.target)!;
  program.act(agent, "PRG_contract-accept", { contract_id: contract.id });
  assert.equal(contract.status, C.ContractStatus.Active);
  assert.equal(contractor.currentContract, contract);
  const target = contract.contract.target!.current as any;
  const dropoff = contract.contract.dropoff!;
  const open = dropoff.turfs.filter((t: any) => t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density));
  assert.ok(open.length, "somewhere to stand at the dropoff");
  if (target.getTurf().area === dropoff) target.forceMove(floor);
  program.act(agent, "PRG_call_extraction", {});
  if (agent.getTurf().area !== dropoff) assert.ok(program.error.includes("aren't at the dropoff"), "not at the dropoff");
  program.act(agent, "PRG_clear_error", {});
  assert.equal(program.error, "");

  // Both at the dropoff: the pod comes
  agent.forceMove(open[0]);
  target.forceMove(open[open.length - 1]);
  program.act(agent, "PRG_call_extraction", {});
  assert.equal(contract.status, C.ContractStatus.Extracting, "extracting");
  program.act(agent, "PRG_call_extraction", {});
  assert.ok(program.error.includes("Already extracting"));
  // Wait for the pod to land
  let pod: any = null;
  for (let i = 0; i < 80 && !pod; i++) {
    await new Promise((r) => setTimeout(r, 100));
    pod = [...world.instancesOf(ExtractionPod)].find((p: any) => p.loc && p.opened);
  }
  assert.ok(pod, "the extraction pod landed and opened");
  assert.ok(pod.stayAfterDrop, "it waits for the target");

  // The target goes in alive: paid, rep, stripped, and off to holding
  const baton = world.spawn<any>("/obj/item/melee/classic_baton", null);
  target.putInHands(baton);
  target.forceMove(pod);
  assert.equal(contract.status, C.ContractStatus.Complete, "complete");
  assert.equal(contractor.currentContract, null);
  assert.equal(contractor.contractTcToRedeem, contract.contract.payout + contract.contract.payoutBonus, "paid with the bonus");
  assert.equal(contractor.hub!.contractRep, 2, "two rep");
  assert.ok(!target.contents.includes(baton) && baton.loc === null, "their belongings are held");
  assert.ok(!pod.stayAfterDrop && pod.bluespace, "the pod leaves");

  // Redeeming the telecrystals
  const owed = contractor.contractTcToRedeem;
  program.act(agent, "PRG_redeem_TC", {});
  const crystals = [agent.getActiveHeld(), agent.getInactiveHeld()].find((I: any) => I?.isType("/obj/item/stack/telecrystal"));
  if (owed) assert.ok(crystals && crystals.amount === owed && said(agent, "Your payment materializes"), "telecrystals in hand");
  assert.equal(contractor.contractTcToRedeem, 0);
  assert.equal(contractor.contractTcPayedOut, owed);

  // The hub: blackout is too expensive, the pinpointer isn't
  program.act(agent, "PRG_contractor_hub", {});
  const hubPage = program.uiData(agent) as any;
  assert.ok(hubPage.page === "HUB" && hubPage.contractor_hub_items.some((I: any) => I.name === "Contractor Pinpointer"), "the hub page");
  for (const I of [agent.getActiveHeld(), agent.getInactiveHeld()]) if (I) I.forceMove(floor);
  program.act(agent, "buy_hub", { item: "Blackout" });
  await new Promise((r) => setImmediate(r));
  assert.equal(contractor.hub!.contractRep, 2, "can't afford the blackout");
  program.act(agent, "buy_hub", { item: "Contractor Pinpointer" });
  await new Promise((r) => setImmediate(r));
  assert.equal(contractor.hub!.contractRep, 1, "paid for the pinpointer");
  assert.ok([agent.getActiveHeld(), agent.getInactiveHeld()].some((I: any) => I?.isType("/obj/item/pinpointer/crew/contractor")), "pinpointer in hand");
  assert.equal(contractor.hub!.hubItems.find((I: any) => I.name === "Contractor Pinpointer")!.limited, 1, "one left");
  program.act(crewmate, "buy_hub", { item: "Contractor Pinpointer" });
  assert.ok(program.error.includes("Invalid user"), "only the contractor can buy");
  program.act(agent, "PRG_hub_back", {});

  // Aborting a contract, and logging in again for more contracts
  const next = contractor.assignedContracts.find((c) => c.status === C.ContractStatus.Inactive)!;
  program.act(agent, "PRG_contract-accept", { contract_id: next.id });
  program.act(agent, "PRG_contract_abort", {});
  assert.equal(next.status, C.ContractStatus.Aborted);
  assert.equal(contractor.currentContract, null);
  program.act(agent, "PRG_login", {});
  assert.equal(contractor.assignedContracts.length, 12, "six more contracts");
  assert.deepEqual(contractor.assignedContracts.map((c) => c.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

  // Round end
  const report = traitor.roundendReport();
  assert.ok(report.includes("Completed <span class='greentext'>1</span> contract"), "completed contracts");
  assert.ok(report.includes("(used 1 Rep)"), "rep spent");

  // A dead target only pays the base
  const second = contractor.assignedContracts.find((c) => c.status === C.ContractStatus.Inactive && c.contract.target?.current)!;
  const deadPod = world.spawn<any>("/obj/structure/closet/supplypod/extractionpod", null);
  deadPod.onEntered((p: any, thing: any) => (second as any).enterCheck(p, thing));
  const deadTarget = second.contract.target!.current as any;
  deadTarget.death();
  contractor.contractTcToRedeem = 0;
  deadTarget.forceMove(deadPod);
  assert.equal(contractor.contractTcToRedeem, second.contract.payout, "no bonus for a corpse");

  // The support unit's datum
  const support = human("Support Unit");
  const datum = mindOf(support).addAntagDatum(new C.ContractorSupport()) as any;
  assert.ok(datum.objectives.length === 1 && datum.objectives[0].completed && datum.objectives[0].explanationText.includes("Follow your orders"), "follow orders");
  assert.ok(!datum.showInRoundend, "in the contractor's report instead");

  // Stuffing someone into an open closet, on a clear pair of turfs
  let spot: any = null;
  let beside: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    const east = t && world.turfAt(t.x + 1, t.y, t.z);
    const clear = (x: any) => x && x.isType("/turf/open/floor") && !x.density && !x.contents.length;
    if (clear(t) && clear(east)) {
      spot = t;
      beside = east;
      break;
    }
  }
  assert.ok(spot, "a clear pair of turfs");
  const closet = world.spawn<any>("/obj/structure/closet", beside);
  closet.open(agent);
  agent.forceMove(spot);
  const stuffed = human("Stuffed", spot);
  await closet.mouseDrop(stuffed, agent);
  assert.ok(closet.contents.includes(stuffed) && !closet.opened, "stuffed in and shut");
  assert.ok(said(agent, "You stuff Stuffed into"), "told");
});

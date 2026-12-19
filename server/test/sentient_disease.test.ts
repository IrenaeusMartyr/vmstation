// The sentient disease (modules/antagonists/disease)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sentient disease", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const sd = await import("../src/game/antag/sentient_disease");
  const { diseasesOf } = await import("../src/game/disease/disease");
  const { infectiveDiseases } = await import("../src/game/disease/infective");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: (_t, k) => (k === "isAfk" ? () => false : k === "prefs" ? { actionButtonsScreenLocs: {}, buttonsLocked: false } : () => {}) }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };
  const instance = (h: any) => diseasesOf(h).find((D: any) => D instanceof sd.SentientDiseaseVirus) as any;

  const d = world.spawn<any>("/mob/camera/disease", at(0));
  d.client = stub();
  assert.ok(d instanceof sd.SentientDisease && d.freemove, "starts free to pick a host");
  assert.equal(d.diseaseTemplate.cures.length, 2, "two hard cures");
  assert.ok(!d.diseaseTemplate.mutable, "not mutable");

  // Picking patient zero
  const zero = human(0);
  assert.ok(d.forceInfect(zero) && !d.freemove, "patient zero chosen");
  assert.ok(instance(zero), "infected");
  assert.equal(d.followingHost, zero, "following them");
  assert.ok(d.points === 1 && d.totalPoints === 1, "a point for the host");
  const cough = sd.DISEASE_ABILITIES.find((a: any) => a.path === "/datum/disease_ability/action/cough")!;
  assert.ok(d.purchasedAbilities.has(cough) && d.diseaseActions.has("/datum/action/cooldown/disease_cough"), "starts able to cough");

  // Coughing spreads it to anyone nearby
  const near = human(1);
  zero.dir = 4;
  const coughAction = d.diseaseActions.get("/datum/action/cooldown/disease_cough")!;
  coughAction.trigger();
  assert.ok(coughAction.nextUseTime > 0 && !coughAction.trigger(), "then it cools down");
  for (let i = 0; i < 20 && !instance(near); i++) {
    coughAction.nextUseTime = 0;
    coughAction.trigger();
  }
  assert.ok(instance(near), "spread to a bystander");
  assert.equal(d.hosts.size, 2);

  // Points buy symptoms, which change every copy at once
  d.points = 10;
  d.totalPoints = 10;
  const fever = sd.DISEASE_ABILITIES.find((a: any) => a.path === "/datum/disease_ability/symptom/medium/fever")!;
  assert.equal(fever.name, "Fever", "named after its symptom");
  assert.ok(fever.canBuy(d));
  fever.buy(d);
  assert.ok(instance(near).symptoms.some((S: any) => S.path === "/datum/symptom/fever"), "the host's copy has it too");
  assert.ok(d.diseaseTemplate.symptoms.some((S: any) => S.path === "/datum/symptom/fever"), "and the template");
  const sneeze = sd.DISEASE_ABILITIES.find((a: any) => a.path === "/datum/disease_ability/action/sneeze")!;
  assert.ok(!sneeze.canBuy(d), "adaptation is on cooldown");
  d.nextAdaptationTime = 0;
  fever.refund(d);
  assert.ok(!d.purchasedAbilities.has(fever) && d.points === 10, "refunded");
  assert.ok(!instance(near).symptoms.some((S: any) => S.path === "/datum/symptom/fever"));

  // Secreting makes worn and held things infective
  d.nextAdaptationTime = 0;
  const infect = sd.DISEASE_ABILITIES.find((a: any) => a.path === "/datum/disease_ability/action/infect")!;
  infect.buy(d);
  const tool = world.spawn<any>("/obj/item/wrench", at(0));
  zero.putInHands(tool);
  d.setFollowing(zero);
  d.diseaseActions.get("/datum/action/cooldown/disease_infect")!.trigger();
  assert.equal(infectiveDiseases(tool).length, 1, "the wrench is infective");

  // Curing everyone kills it
  for (const h of [...d.hosts.keys()]) instance(h).cure();
  assert.ok(d.destroyed, "the last host cured");

  // The event: a volunteer becomes a disease overmind at the station's centre, its ghost left behind is deleted
  {
    const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
    const [ghostPlayer] = volunteers("disease_ghost");
    const ghost = world.spawn<any>("/mob/dead/observer", world.turfAt(3, 3, world.stationZ));
    ghostPlayer.setMob(ghost);
    const ev = await runGhostRole("sentient_disease", [ghostPlayer]);
    const V = ev.spawnedMobs[0];
    assert.ok(V?.isType("/mob/camera/disease") && V.userkey === "disease_ghost", "the overmind");
    const lvl = world.level(world.stationZ)!;
    assert.equal(V.x, Math.round(lvl.width * 0.5));
    assert.ok(mindOf(V).antagDatums.length, "the disease antagonist");
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(ghost.destroyed, "the old ghost is gone");
  }
});

// The sentient disease (modules/antagonists/disease)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sentient disease", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sd = await import("../src/game/antag/sentient_disease");
  const { diseasesOf, cure } = await import("../src/game/disease/disease");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const stub = () => new Proxy({}, { get: () => () => {} }) as any;
  const human = (dx: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.client = stub();
    return h;
  };

  const d = world.spawn<any>("/mob/camera/disease", at(0));
  d.client = stub();
  assert.ok(d instanceof sd.SentientDisease && d.freemove, "starts free to pick a host");
  assert.equal(d.cures.length, 2, "two hard cures");

  // Clicking a human picks patient zero
  const zero = human(0);
  const result = { handled: false };
  world.events.emit("preClick", d, zero, result);
  assert.ok(result.handled && !d.freemove, "patient zero chosen");
  assert.ok(diseasesOf(zero).some((i: any) => i.def.id === d.diseaseId), "infected");
  assert.equal(d.following, zero, "following them");
  assert.ok(d.points === 1 && d.totalPoints === 1, "a point for the host");
  assert.ok(d.purchased.has("action_cough") && d.actions.some((a: any) => a.id === "disease_cough"), "starts able to cough");

  // Coughing spreads it to anyone nearby
  const near = human(1);
  assert.ok(d.forceSpread("cough", 2), "coughed");
  assert.ok(diseasesOf(near).some((i: any) => i.def.id === d.diseaseId), "spread to a bystander");
  assert.equal(d.hosts().length, 2);

  // Points buy symptoms, which change every copy at once
  d.points = 10;
  d.totalPoints = 10;
  const fever = sd.DISEASE_ABILITIES.find((a) => a.id === "fever")!;
  assert.ok(d.canBuy(fever));
  d.buy(fever);
  const inf = diseasesOf(near).find((i: any) => i.def.id === d.diseaseId)!;
  assert.ok((inf.def as any).symptomPaths.includes("/datum/symptom/fever"), "the host's copy has it too");
  assert.ok(!d.canBuy(sd.DISEASE_ABILITIES.find((a) => a.id === "action_sneeze")!), "adaptation is on cooldown");
  d.nextAdaptation = 0;
  d.refund(fever);
  assert.ok(!d.purchased.has("fever") && d.points === 10, "refunded");

  // Secreting makes held things infective
  d.nextAdaptation = 0;
  const tool = world.spawn<any>("/obj/item/wrench", at(0));
  zero.putInHands(tool);
  d.secrete();
  const toucher = human(2);
  world.events.emit("touched", tool, toucher);
  assert.ok(diseasesOf(toucher).some((i: any) => i.def.id === d.diseaseId), "caught it off the wrench");

  // Curing everyone kills it
  for (const h of d.hosts()) cure(h, d.diseaseId);
  assert.ok(d.destroyed, "the last host cured");

  const obj = sd.diseaseObjectives;
  assert.equal(typeof obj, "function");
});

// Bluespace shelter capsules (shelters.dm, survival_pod.dm): deploy checks and the shelter unfolding
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("shelter capsules", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { checkDeploy, SHELTERS } = await import("../src/game/mining/shelters");
  await bootGame();
  const alpha = SHELTERS.shelter_alpha;
  let centre: any = null;
  let walled: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor")) continue;
    const r = checkDeploy(alpha, t);
    if (r === "allowed" && !centre) centre = t;
    if (r === "bad_turfs" && !walled) walled = t;
    if (centre && walled) break;
  }
  assert.ok(centre, "found a clear 5x5");
  assert.ok(walled, "walls block it");

  const user = world.spawn<any>("/mob/living/carbon/human", centre);
  const cap = world.spawn<any>("/obj/item/survivalcapsule", centre);
  user.putInHands(cap);
  assert.ok(cap.examine(user).some((l: string) => l.includes("Shelter Alpha")));
  cap.attackSelf(user);
  assert.ok(cap.used);
  cap.deploy(user);
  assert.ok(cap.destroyed, "used up");
  const near = (path: string) => [...world.turfsInRange(centre, 2)].some((t: any) => t.isType(path) || t.contents.some((c: any) => c.isType(path)));
  assert.ok(near("/turf/closed/wall/mineral/titanium/survival"), "pod walls");
  assert.ok(near("/obj/machinery/smartfridge/survival_pod"), "storage unit");
  const fridge = [...world.turfsInRange(centre, 2)].flatMap((t: any) => t.contents).find((c: any) => c.isType("/obj/machinery/smartfridge/survival_pod"));
  assert.equal(fridge.contents.filter((c: any) => c.isType("/obj/item/reagent_containers/food/snacks/donkpocket/warm")).length, 5);
  // Deploying a second one on top fails: walls in the way
  const cap2 = world.spawn<any>("/obj/item/survivalcapsule", centre);
  cap2.deploy(user);
  assert.ok(!cap2.destroyed && !cap2.used, "no room");
});

// Imaginary friends and split personalities (brain_damage/{imaginary_friend,split_personality}.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("imaginary friend and split personality", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const T = (await import("../src/game/medical/traumas")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const host = world.spawn<any>("/mob/living/carbon/human", floor);
  const stranger = world.spawn<any>("/mob/living/carbon/human", floor);
  // The friend: only the host sees and hears it
  const friend = world.spawn<any>("/mob/camera/imaginary_friend", floor);
  friend.owner = host;
  friend.setupFriend();
  assert.ok(friend.copied.length > 0, "looks like a crewmember");
  assert.equal(friend.visibleTo(host), true);
  assert.equal(friend.visibleTo(stranger), false, "nobody else sees it");
  const heard: string[] = [];
  host.toChat = (m: string) => void heard.push(m);
  const strangerHeard: string[] = [];
  stranger.toChat = (m: string) => void strangerHeard.push(m);
  friend.say("hello friend");
  assert.ok(heard.some((m) => m.includes("hello friend")), "the host hears it");
  assert.ok(!strangerHeard.some((m) => m.includes("hello friend")), "nobody else does");
  friend.hidden = true;
  assert.equal(friend.visibleTo(host), false, "hiding from the host");
  friend.qdel();
  // Split personality: no ghost volunteers, so it goes away again
  host.client = {} as any;
  const t = T.gainTrauma(host, "/datum/brain_trauma/severe/split_personality", 5);
  assert.ok(t, "gained");
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(!T.traumasOf(host).some((x: any) => x.path === "/datum/brain_trauma/severe/split_personality"), "no volunteers, no second personality");
});

test("obsession", async () => {
  const { world } = await import("../src/engine/world");
  const T = (await import("../src/game/medical/traumas")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const creep = world.spawn<any>("/mob/living/carbon/human", floor);
  const crush = world.spawn<any>("/mob/living/carbon/human", floor);
  creep.ckey = "creep"; crush.ckey = "crush";
  creep.job = "Assistant"; crush.job = "Botanist";
  crush.client = {} as any;
  const t = T.gainTrauma(creep, "/datum/brain_trauma/special/obsessed", 2);
  assert.ok(t, "gained");
  assert.equal(t.data.obsession, crush, "obsessed with the only other crewmember");
  assert.ok(creep.antags.has("obsessed"), "an antagonist now");
  const antag = creep.antags.get("obsessed");
  assert.ok(antag.objectives.length >= 2, "has objectives");
  assert.match(antag.objectives[antag.objectives.length - 1].explanation, /Murder/);
});

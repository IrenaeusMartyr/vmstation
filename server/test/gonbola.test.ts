// The gonbola against handcuffs.dm and debuffs.dm gonbolaPacify: a carbon it hits is pacified, muted and made jolly
// whether or not it wraps around their legs, and its coming off (dropped) takes the effect it gave away
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("gonbola", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hasStatus } = await import("../src/game/status_effects");
  const { Trait } = await import("../src/engine/traits");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t));
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  H.traits.add(Trait.Mute, "other");
  const bola = world.spawn<any>("/obj/item/restraints/legcuffs/bola/gonbola", here);
  bola.throwImpact(H, null);
  assert.ok(hasStatus(H, "gonbolaPacify"), "pacified");
  assert.equal(H.legcuffed, bola, "around the legs");
  assert.ok(H.traits.has(Trait.Pacifism) && H.traits.has(Trait.Jolly));
  assert.ok(chat.some((m) => m.includes("You suddenly feel at peace")));
  H.unequip(bola);
  assert.ok(!hasStatus(H, "gonbolaPacify"), "gone with it");
  assert.ok(!H.traits.has(Trait.Pacifism) && !H.traits.has(Trait.Jolly), "at peace no more");
  assert.ok(H.traits.has(Trait.Mute), "other sources stay");
});

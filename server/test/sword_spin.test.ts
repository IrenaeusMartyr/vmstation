// The bastard sword's Geometer's Fury against cult_items.dm spin2win and buffs.dm sword_spin: the cooldown, the sword
// turning every blow and slowing its wielder for five seconds, and the status effect turning them red, absorbing
// stuns, spinning them about and striking everyone around with whatever is in their active hand
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sword spin", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { CultTeam, addCultist } = await import("../src/game/antag/cult");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const cultist = world.spawn<any>("/mob/living/carbon/human", here);
  cultist.client = new Proxy({ mob: cultist, userkey: "spinner", prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, clickIntercept: null, toChat: () => {}, eyeTurf: () => cultist.getTurf() } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  mindOf(cultist).assignedRole = "Assistant";
  assert.ok(addCultist(mindOf(cultist), false, false, new CultTeam()));
  const victim = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const sword = world.spawn<any>("/obj/item/twohanded/required/cult_bastard", here);
  cultist.putInHands(sword);
  const slow = sword.slowdown;

  sword.spin(cultist);
  const s = hasStatus(cultist, "Bastard Sword Spin");
  assert.ok(s, "spinning");
  assert.ok(sword.spinning && sword.blockChance === 100 && sword.slowdown === slow + 1.5, "the sword turns every blow");
  assert.equal(cultist.color, "#ff0000", "red with power");
  assert.equal(cultist.stunAbsorption.get("bloody bastard sword")?.priority, 2, "stun absorption");
  // a tick strikes those about, the spinner fighting (on help intent a player strikes nobody)
  cultist.intent = "harm";
  const before = victim.getBruteLoss();
  s!.def.tick!(s!);
  assert.ok(victim.getBruteLoss() > before, "struck");
  // on cooldown
  sword.spinning = false;
  sword.spin(cultist);
  assert.equal(sword.spinning, false, "not again so soon");
});

// The pAI holochassis (silicon/pai/pai_shell.dm, pai_defense.dm) for tablet pAIs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pai holoform", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { create } = await import("../src/engine/registry");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  h.realName = h.name = "Owner";
  const card = world.spawn<any>("/obj/item/paicard", floor);
  const pai = create<any>("/mob/living/silicon/pai");
  world.register(pai);
  pai.forceMove(card);
  pai.initialize();
  pai.card = card;
  card.pai = pai;
  pai.tree = "tablet";
  pai.master = "Owner";
  const said: string[] = [];
  pai.toChat = (m: string) => said.push(m);
  h.putInHands(card);

  // Unfold out of the owner's hand
  assert.ok(pai.foldOut(), "unfolded");
  assert.ok(pai.holoform && pai.loc === floor && card.loc === pai, "on the floor, card inside");
  assert.ok(!h.held.includes(card), "out of the hand");
  assert.equal(pai.iconState, "repairbot");
  assert.ok(pai.canMove());
  // Cooldown before folding again
  assert.ok(pai.emitterSemiCd);
  pai.emitterSemiCd = false;

  // Damage goes to the emitters and folds it in when they give out
  pai.adjustBruteLoss(25);
  assert.ok(!pai.holoform && pai.loc === card && card.loc === floor, "folded back into the card");
  assert.ok(pai.emitterHealth < 0);
  pai.emitterSemiCd = false;
  assert.equal(pai.foldOut(), false, "too unstable");
  pai.emitterHealth = 20;

  // The master can switch the projectors off
  pai.canHolo = false;
  assert.equal(pai.foldOut(), false);
  assert.ok(said.some((m) => m.includes("disabled your holochassis")));
  pai.canHolo = true;

  // A chassis of your choosing
  const { handleUIAction } = await import("../src/game/ui");
  const player: any = new Proxy({ mob: pai, ckey: "paiplayer" } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  await handleUIAction(player, "pai", "chassis", { chassis: "fox" });
  assert.equal(pai.chassis, "fox");
  pai.foldOut();
  assert.equal(pai.iconState, "fox");

  // Glasses pAIs don't get the holochassis actions
  pai.tree = "glasses";
  assert.ok(!pai.hudData().actions.some((a: any) => a.id === "holoform"));
});

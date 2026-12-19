// AI shells: the board makes a shell, the AI deploys and comes back, damage and shell death recall it, emags reset it
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ai shells", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("ai shell test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  h.doAfter = async () => true;
  h.doMob = async () => true;

  // A fake player that setMob moves between bodies
  const player: any = { userkey: "aiplayer", mob: null, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: () => {}, setViewRange: () => {}, send: () => {}, resetView: () => {} };
  player.setMob = (m: any) => {
    if (player.mob && player.mob.client === player) player.mob.client = null;
    player.mob = m;
    if (m) { m.client = player; m.userkey = player.userkey; }
  };
  const ai = world.spawn<any>("/mob/living/silicon/ai", at(15, 15));
  player.setMob(ai);
  // The AI's mind carries the player between the core and its shells
  const { syncMind } = await import("../src/game/mind");
  syncMind(ai);
  ai.toChat = () => {};
  assert.ok(ai.actions.some((a: any) => a.id === "deploy_shell"), "deploy button");

  // An empty cyborg plus the board makes a shell
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(5, 6));
  borg.toChat = () => {};
  borg.opened = true;
  const board = world.spawn<any>("/obj/item/borg/upgrade/ai", at(5, 5));
  h.putInHands(board);
  borg.attackBy(board, h);
  assert.ok(borg.shell, "shell made");
  assert.match(borg.name, /AI Shell/);
  borg.opened = false;

  // Deploy by clicking it
  borg.attackAI(ai);
  assert.equal(player.mob, borg, "player in the shell");
  assert.ok(borg.deployed && borg.mainframe === ai && ai.deployedShell === borg);
  assert.deepEqual(borg.laws.inherent, ai.laws.inherent, "AI's laws");
  assert.ok(borg.actions.some((a: any) => a.id === "undeployment"));

  // Disconnect button
  borg.useAction("undeployment");
  assert.equal(player.mob, ai, "back in the core");
  assert.ok(!borg.deployed && ai.deployedShell === null);
  assert.ok(ai.actions.some((a: any) => a.id === "deploy_last_shell"), "reconnect button");

  // Reconnect, then the core takes damage: recalled
  ai.useAction("deploy_last_shell");
  assert.equal(player.mob, borg, "reconnected");
  ai.adjustBruteLoss(5);
  assert.equal(player.mob, ai, "damage recalls the AI");

  // The shell dying sends it home too
  borg.attackAI(ai);
  assert.equal(player.mob, borg);
  borg.death();
  assert.equal(player.mob, ai, "shell death recalls the AI");

  // Emagging a shell resets it instead (and reverts it)
  const shell2 = world.spawn<any>("/mob/living/silicon/robot/shell", at(8, 8));
  assert.ok(shell2.shell, "shell subtype");
  shell2.opened = true;
  shell2.locked = false;
  const emag = world.spawn<any>("/obj/item/card/emag", at(5, 5));
  h.forceMove(at(8, 7));
  shell2.emagAct(h);
  assert.ok(!shell2.emagged, "not emagged");
  assert.ok(!shell2.shell, "reset reverts the shell");
  void emag;

  // A finished robot frame takes the board in place of a brain
  const suit = world.spawn<any>("/obj/item/robot_suit/prebuilt", at(10, 10));
  h.forceMove(at(10, 11));
  const board2 = world.spawn<any>("/obj/item/borg/upgrade/ai", at(10, 11));
  h.putInHands(board2);
  await suit.attackBy(board2, h);
  const built = at(10, 10).contents.find((c: any) => c.isType("/mob/living/silicon/robot/shell"));
  assert.ok(built?.shell, "shell built from a frame");
});

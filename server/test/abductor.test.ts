// abductors: team setup on the centcom ship, mark + beam up + experiment, mind link
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("abductors", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { makeAbductorTeam } = await import("../src/game/antag/abductor");
  const ui = (await import("../src/game/ui")) as any;
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const agent = world.spawn<any>("/mob/living/carbon/human", floor);
  const sci = world.spawn<any>("/mob/living/carbon/human", floor);
  sci.doAfter = async () => true;
  const team = makeAbductorTeam(agent, sci)!;
  assert.ok(team && team.console && team.pad && team.machine, "ship found");
  assert.equal(sci.speciesId, "abductor");
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  team.marked = victim;
  sci.forceMove(team.console!.getTurf()!.getStep(2) ?? team.console!.getTurf()!);
  const fake = { ckey: "sci", mob: sci, toChat() {} };
  await ui.handleUIAction(fake, "abductor", "console", { console: team.console.id, opt: "marked" });
  assert.equal(victim.z, team.pad.z, "beamed up");
  victim.forceMove(team.machine.getTurf());
  sci.adjacent = () => true;
  await team.machine.mouseDrop(victim, sci);
  assert.equal(team.machine.occupant, victim);
  team.machine.attackHand(sci);
  assert.equal(team.experiments, 1);
  assert.equal(victim.z, world.stationZ, "sent back");
  let heard = "";
  agent.toChat = (h: string) => (heard += h);
  const pre = { handled: false };
  world.events.emit("preSpeak", sci, "hello", pre);
  assert.ok(pre.handled && heard.includes("mind link"));
});

// The sigil of transmission against clock_sigils.dm charge_cyborg() and buffs.dm cyborg_power_regen: a servant cyborg
// takes what its cell is missing (floored to MIN_CLOCKCULT_POWER, at most what the network has) as ten ticks of
// power regeneration, glowing orange, and can't start again while regenerating
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("power regen", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { clockState, adjustClockworkPower } = await import("../src/game/antag/clockcult");
  const { hasStatus } = await import("../src/game/status_effects");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t));
  const sigil = world.spawn<any>("/obj/effect/clockwork/sigil/transmission", here);
  const borg = world.spawn<any>("/mob/living/silicon/robot", here);
  const chat: string[] = [];
  borg.toChat = (m: string) => chat.push(m);
  borg.doAfter = async () => true;
  borg.doMob = async () => true;
  adjustClockworkPower(10000 - clockState.power);
  borg.cell.charge = borg.cell.maxcharge - 1000;
  const before = clockState.power;
  await sigil.chargeCyborg(borg);
  const s = hasStatus(borg, "power_regen");
  assert.ok(s, "regenerating");
  const given = before - clockState.power;
  assert.ok(given > 0 && given <= 1000, "the missing power, from the network");
  assert.equal(s!.data.powerToGive, given * 0.1, "a tenth a tick");
  assert.equal(borg.color, "#EC8A2D", "glowing orange");
  const charge = borg.cell.charge;
  s!.def.tick!(s!);
  assert.equal(borg.cell.charge, charge + given * 0.1, "a tick's worth");
  // not again while it lasts
  chat.length = 0;
  borg.cell.charge = 0;
  await sigil.chargeCyborg(borg);
  assert.ok(chat.some((m) => m.includes("You are already regenerating power!")));
});

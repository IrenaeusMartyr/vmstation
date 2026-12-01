// The diagnostic hud: borg, bot and mech status over their heads for roboticists and silicons
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("diagnostic hud", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { toggleSensors } = await import("../src/game/huds");
  await bootGame();
  const lvl = world.loadSpaceLevel("diag test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  h.toChat = () => {};
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6, 5));
  const states = (v: any, t: any) => (game.hudOverlays(v, t) ?? []).map((o: any) => o.state);

  assert.deepEqual(states(h, borg), [], "nothing without the goggles");
  const g = world.spawn<any>("/obj/item/clothing/glasses/hud/diagnostic", at(5, 5));
  h.equipToSlot(g, "glasses", true);
  assert.equal(h.slots.glasses, g);
  const s = states(h, borg);
  assert.ok(s.includes("huddiagmax") && s.includes("hudstat") && s.some((x: string) => x.startsWith("hudbatt") || x === "hudnobatt"), `borg diag: ${s}`);
  // An electrified airlock shows up
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(7, 7));
  assert.deepEqual(states(h, door), []);
  door.secondsElectrified = -1;
  assert.deepEqual(states(h, door), ["electrified"]);
  // A bot at work
  const bot = world.spawn<any>("/mob/living/simple_animal/bot/cleanbot", at(8, 8));
  bot.mode = 7; // cleaning
  assert.ok(states(h, bot).includes("hudworking"), `bot: ${states(h, bot)}`);

  // Silicons see all three once their sensors are on
  borg.toChat = () => {};
  const other = world.spawn<any>("/mob/living/carbon/human", at(9, 9));
  assert.deepEqual(states(borg, other), []);
  toggleSensors(borg);
  const so = states(borg, other);
  assert.ok(so.some((x: string) => x.startsWith("hudhealth")) && so.some((x: string) => x.startsWith("hudno_id") || x.startsWith("hud")), `borg sees med/sec: ${so}`);
});

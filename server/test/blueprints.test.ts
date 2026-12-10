// The station blueprints (items/blueprints.dm, __HELPERS/areas.dm): new areas from airtight rooms, renaming, the
// wire legend and the structural data
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("blueprints", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { wireColorDirectory } = await import("../src/game/wires");
  await bootGame();
  const lvl = world.loadSpaceLevel("blueprint test", "space", 20, 20, []);
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  // a 3x3 room walled in, on the station's area
  const station = world.getArea("/area/maintenance/fore");
  for (let x = 4; x <= 8; x++)
    for (let y = 4; y <= 8; y++) {
      const edge = x === 4 || x === 8 || y === 4 || y === 8;
      const t = world.changeTurf(at(x, y), edge ? "/turf/closed/wall" : "/turf/open/floor/plasteel");
      const old = t.area;
      old.turfs.splice(old.turfs.indexOf(t), 1);
      t.area = station;
      station.turfs.push(t);
    }
  const user = world.spawn<any>("/mob/living/carbon/human", at(6, 6));
  const msgs: string[] = [];
  user.toChat = (m: string) => void msgs.push(m);
  const bp = world.spawn<any>("/obj/item/areaeditor/blueprints", at(6, 6));
  user.putInActiveHand(bp);
  const html = () => bp.uiData(user).html as string;
  assert.ok(html().includes(`you are now in <b>"${station.name}"</b>`), html());

  // a new area for the room: the walls come along, the space outside doesn't
  const answers = ["New Area", "Spare Room"];
  prompts.choose = async () => answers.shift() ?? null;
  prompts.text = async () => answers.shift() ?? null;
  await bp.uiAct(user, "topic", { create_area: 1 });
  const A = at(6, 6).area;
  assert.equal(A.name, "Spare Room");
  assert.ok(msgs.some((m) => m.includes("You have created a new area, named Spare Room.")), msgs.join("\n"));
  assert.equal(at(4, 4).area, A, "the walls around it");
  assert.equal(at(3, 3).area.type, "/area/space");
  assert.ok(!A.powerEquip && !A.validTerritory && A.requiresPower);

  // renaming it renames the machinery named after it
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(5, 5));
  door.name = "Spare Room Airlock";
  prompts.text = async () => "Closet";
  await bp.uiAct(user, "topic", { edit_area: 1 });
  assert.equal(A.name, "Closet");
  assert.equal(door.name, "Closet Airlock");

  // a room open to space can't be made an area
  world.changeTurf(at(8, 6), "/turf/open/floor/plating");
  msgs.length = 0;
  await bp.uiAct(user, "topic", { create_area: 1 });
  assert.ok(msgs.some((m) => m.includes("must be completely airtight")));

  // the wire legend lists every wireset there is
  await bp.uiAct(user, "topic", { view_legend: 1 });
  const [wireset, colors] = [...wireColorDirectory][0];
  assert.ok(html().includes("You examine the wire legend."));
  await bp.uiAct(user, "topic", { view_wireset: wireset });
  const [color] = [...colors].find(([, w]) => !w.startsWith("__dud"))!;
  assert.ok(html().includes(`<span style='color: ${color}'>${color}</span>`), html());
  await bp.uiAct(user, "topic", { exit_legend: 1 });

  // the structural data: what was on the blueprints at the round's start, for the viewer alone
  const cable = world.spawn<any>("/obj/structure/cable", at(6, 6));
  world.events.emit("roundStart");
  user.client = { viewRange: 7, queueHud() {} };
  await bp.uiAct(user, "topic", { view_blueprints: 1 });
  const images = [...at(6, 6).contents].filter((c: any) => c.look);
  assert.equal(images.length, 1);
  assert.equal(images[0].appearance().alpha, 128);
  assert.equal(images[0].appearance().state, cable.appearance().state);
  assert.ok(images[0].visibleTo(user) && !images[0].visibleTo({ client: null }));
  assert.ok(html().includes("Hide structural data"));
  user.dropItem(bp);
  assert.ok(images[0].destroyed, "dropping them hides it");
});

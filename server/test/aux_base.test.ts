// The mining auxiliary base (aux_base.dm, aux_base_camera.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
// the landing zones are on lavaland
process.env.VMSTATION_NO_LAVALAND = "0";

test("the auxiliary base", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks } = await import("../src/game/shuttle/shuttle");
  await bootGame();
  const base = SSshuttle.shuttles.get("colony_drop");
  assert.ok(base, "the base is loaded in its bay");
  const consoles = [...world.instancesOf((await import("../src/game/mining/aux_base")).AuxBaseConsole)];
  const auxConsole: any = consoles.find((c: any) => c.getTurf()?.area.isType("/area/shuttle/auxillary_base"));
  assert.ok(auxConsole, "the management console is in the base");
  const builder: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/computer/camera_advanced/base_construction"));
  assert.ok(builder, "the construction console is in the bay");

  const user = world.spawn<any>("/mob/living/carbon/human", builder.getTurf().getStep(2) ?? builder.getTurf());
  const said: string[] = [];
  user.toChat = (m: string) => said.push(m);
  user.getAccess = () => [31];
  builder.stat = 0;
  builder.attackHand(user);
  assert.ok(builder.eye && user.eye === builder.eye, "flying the drone");
  // fly to an open floor inside the base and put up a turret
  const inside = base!.turfs().find((t: any) => !t.density && !t.contents.some((c: any) => c.density));
  builder.eye.forceMove(inside);
  builder.installTurret(user);
  assert.ok(inside!.contents.some((c: any) => c.isType("/obj/machinery/porta_turret/aux_base")), "a perimeter turret");
  assert.equal(builder.turretStock, 3);
  assert.equal(auxConsole.turrets.length, 1, "linked to the base console");
  builder.placeFan(user);
  assert.equal(builder.fansRemaining, 3);

  // a landing zone on lavaland
  const lava = world.levelsWithTrait("mining")[0];
  assert.ok(lava, "lavaland");
  let spot: any = null;
  for (const t of lava.turfs) {
    if (!t || !t.area.isType("/area/lavaland/surface") || t.x < 15 || t.y < 15) continue;
    const fp = base!.turfs().map((b: any) => world.turfAt(t.x + (b.x - base!.x), t.y + (b.y - base!.y), t.z));
    if (fp.every((p: any) => p && p.area.isType("/area/lavaland/surface") && !p.isType("/turf/open/lava") && !(p.isType("/turf/closed") && !p.isType("/turf/closed/mineral")))) { spot = t; break; }
  }
  assert.ok(spot, "somewhere to land");
  assert.equal(auxConsole.setLandingZone(spot, user), 0);
  const lzId = `colony_drop(${auxConsole.id})`;
  assert.ok(docks.has(lzId), "a dock for the base");
  assert.ok(auxConsole.uiData().html.includes("Send to"), "the console offers the drop");
  auxConsole.uiAct(user, "move", { dest: lzId });
  await new Promise((r) => setTimeout(r, 16000));
  assert.equal(base!.currentDock, lzId, "landed");
  assert.equal(base!.z, lava.z);
  assert.equal(auxConsole.shuttleId, "mining", "now it runs the mining shuttle");
});

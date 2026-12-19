// EMPs on HUD glasses, thermals, robotic eyes and cybernetic hearts
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("EMP reactions of glasses and cybernetic organs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { insertOrgan, getOrgan, removeOrgan } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  const said: string[] = [];
  h.toChat = (m: string) => said.push(m);

  const hud = world.spawn<any>("/obj/item/clothing/glasses/hud/security", here);
  hud.empAct(1);
  assert.ok(hud.desc.includes("flickering slightly"));
  hud.empAct(1);
  assert.equal(hud.desc.split("flickering").length, 2, "only once");

  const thermals = world.spawn<any>("/obj/item/clothing/glasses/thermal", here);
  h.equipToSlot(thermals, "glasses", true);
  h.empAct(1);
  assert.ok(said.some((m) => m.includes("overloads and blinds you")));
  assert.ok(h.eyeBlind >= 3 && h.eyeBlurry >= 5);

  const heart = getOrgan(h, "heart");
  if (heart) removeOrgan(h, heart, null);
  const cyber = world.spawn<any>("/obj/item/organ/heart/cybernetic", here);
  insertOrgan(h, cyber, null);
  h.empAct(1);
  assert.ok(cyber.stopped, "the cybernetic heart stops");

  // A robotic arm overloads
  const { getBodypart } = await import("../src/game/mobs/bodyparts");
  const amputee = world.spawn<any>("/mob/living/carbon/human", here);
  const felt: string[] = [];
  amputee.toChat = (m: string) => felt.push(m);
  getBodypart(amputee, "l_arm")!.changeBodypartStatus(2);
  amputee.empAct(1);
  assert.equal(getBodypart(amputee, "l_arm")!.burnDam, 10);
  assert.ok(felt.some((m) => m.includes("robotic limbs overload")));

  // The wires of whatever it reaches are pulsed, and only once, unless they're shielded
  const pulses = (path: string) => {
    const A = world.spawn<any>(path, here);
    let count = 0;
    A.wires.empPulse = () => count++;
    A.empAct(2);
    A.qdel();
    return count;
  };
  for (const path of ["/obj/machinery/door/airlock", "/obj/machinery/autolathe", "/obj/machinery/vending/snack", "/obj/machinery/microwave", "/obj/machinery/airalarm"]) assert.equal(pulses(path), 1, path);
  for (const path of ["/obj/machinery/power/emitter", "/obj/item/grenade/c4", "/obj/item/radio", "/mob/living/silicon/robot"]) assert.equal(pulses(path), 0, path);

  // What's inside is only reached when the thing lets it through: a gun's cell is drained once, a lamp's bulb isn't touched
  const gun = world.spawn<any>("/obj/item/gun/energy/laser", here);
  const charge = gun.cell.charge;
  gun.empAct(2);
  assert.ok(gun.cell.charge < charge && gun.cell.charge > 0, `${gun.cell.charge}/${charge}`);

  // A hardened camera shrugs it off
  const camera = world.spawn<any>("/obj/machinery/camera/emp_proof", here);
  camera.empAct(1);
  assert.equal(camera.emped ?? 0, 0);

  // Swarmer barricades fall apart
  const blockade = world.spawn<any>("/obj/structure/swarmer/blockade", here);
  blockade.empAct(2);
  assert.ok(blockade.destroyed);
});

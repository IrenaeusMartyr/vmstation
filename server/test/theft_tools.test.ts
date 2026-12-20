// The supermatter theft kit (items/theft_tools.ts) and the bluespace locator (items/locator.ts)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("the supermatter theft kit and the bluespace locator", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const lvl = world.loadSpaceLevel("theft test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.toChat = () => {};
    return H;
  };

  await t.test("a sliver is cut, picked up and sealed", async () => {
    const H = human(6, 5), crystal = spawn("/obj/machinery/power/supermatter_crystal", 5, 5), scalpel = spawn("/obj/item/scalpel/supermatter", 6, 5);
    const tongs = spawn("/obj/item/hemostat/supermatter", 6, 5), bin = spawn("/obj/item/nuke_core_container/supermatter", 6, 5);
    assert.ok(scalpel.usesLeft >= 2 && scalpel.usesLeft <= 4);
    scalpel.useTool = async () => true;
    scalpel.usesLeft = 1;
    const power = crystal.matterPower;
    await crystal.attackBy(scalpel, H);
    const sliver = at(5, 5).contents.find((c: any) => c.type === "/obj/item/nuke_core/supermatter_sliver");
    assert.ok(sliver && scalpel.usesLeft === 0 && crystal.matterPower === power + 800);
    await crystal.attackBy(scalpel, H);
    assert.equal(at(5, 5).contents.filter((c: any) => c.type === sliver.type).length, 1, "too blunt for another");
    crystal.qdel();
    sliver.attackBy(tongs, H);
    assert.ok(tongs.sliver === sliver && tongs.iconState === "supermatter_tongs_loaded");
    bin.addTimer = (fn: () => void) => fn();
    bin.attackBy(tongs, H);
    assert.ok(bin.sliver === sliver && !tongs.sliver && tongs.iconState === "supermatter_tongs" && bin.iconState === "core_container_sealed");
  });

  await t.test("anything else is dust", () => {
    const H = human(6, 10), sliver = spawn("/obj/item/nuke_core/supermatter_sliver", 5, 10), pen = spawn("/obj/item/pen", 6, 10);
    assert.ok(!sliver.canBePulled(H, 0, 0));
    sliver.attackBy(pen, H);
    assert.ok(sliver.destroyed && pen.destroyed && !H.destroyed);
    const other = spawn("/obj/item/nuke_core/supermatter_sliver", 5, 11), tongs = spawn("/obj/item/hemostat/supermatter", 6, 11), V = human(7, 11);
    other.attackBy(tongs, H);
    tongs.throwImpact(at(6, 11), null);
    assert.ok(!tongs.sliver && other.loc === at(6, 11), "dropped when thrown");
    other.attackBy(tongs, H);
    H.putInHands(tongs);
    tongs.afterAttack(V, H, true);
    assert.ok(V.destroyed, "both flash into dust");
    assert.ok(other.destroyed);
    const reckless = human(6, 12), third = spawn("/obj/item/nuke_core/supermatter_sliver", 5, 12);
    let dusted = false;
    reckless.dust = () => (dusted = true);
    third.pickup(reckless);
    assert.ok(dusted, "that was dumb");
  });

  await t.test("the locator lists named beacons and implants on its level", () => {
    const H = human(20, 20), L = spawn("/obj/item/locator", 20, 20), near = spawn("/obj/item/beacon", 23, 20), plain = spawn("/obj/item/beacon", 20, 24), V = human(20, 32), far = human(2, 2);
    near.name = "Bar <1>";
    near.renamed = true;
    plain.name = "unnamed one";
    V.name = "Joe Tider";
    far.name = "Far Away";
    for (const M of [V, far]) world.spawn<any>("/obj/item/implant/tracking", M).impIn = M;
    H.putInHands(L);
    assert.ok(L.uiData().html.includes("Refresh"));
    assert.ok(L.uiAct(H, "refresh"));
    const html = L.uiData().html;
    assert.ok(html.includes("Bar &lt;1&gt;-east-very strong"), html);
    assert.ok(!html.includes("unnamed one"));
    assert.ok(html.includes("Joe Tider-north-weak"), html);
    V.stat = 3;
    V.timeOfDeath = world.time - 11 * 60_000;
    L.uiAct(H, "refresh");
    assert.ok(!L.uiData().html.includes("Joe Tider"), "dead for over ten minutes");
    L.uiAct(H, "temp");
    assert.ok(!L.uiData().html.includes("Bar"));
  });
});

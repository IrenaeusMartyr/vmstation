// The AI upgrade disks, the nanite hijacker and public chamber board, Cards Against Spess, banner backpacks, fun
// balloons and the cyborg barrier projector
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("upgrades, nanite tools, cards and balloons", async (t) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { addNanites, naniteOf, makeProgram } = await import("../src/game/research/nanites");
  await bootGame();
  const lvl = world.loadSpaceLevel("upgrade test", "space", 40, 40, []);
  for (const T of lvl.turfs) if (T) world.changeTurf(T, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const spawn = (path: string, x: number, y: number) => world.spawn<any>(path, at(x, y));
  const human = (x: number, y: number) => {
    const H = spawn("/mob/living/carbon/human", x, y);
    H.said = [];
    H.toChat = (m: string) => H.said.push(m);
    return H;
  };

  await t.test("AI upgrades", () => {
    const H = human(5, 5), ai = spawn("/mob/living/silicon/ai", 6, 5), use = (path: string) => {
      const disk = spawn(path, 5, 5);
      disk.afterAttack(H, H, true);
      assert.ok(!disk.destroyed, "only for an AI");
      disk.afterAttack(ai, H, true);
      assert.ok(disk.destroyed);
    };
    use("/obj/item/malf_upgrade");
    assert.equal(ai.malfPicker?.processingTime, 50);
    use("/obj/item/malf_upgrade");
    assert.equal(ai.malfPicker.processingTime, 100);
    assert.ok(ai.aiEye && !ai.aiEye.relaySpeech);
    use("/obj/item/surveillance_upgrade");
    assert.ok(ai.aiEye.relaySpeech);
  });

  await t.test("the nanite hijacker, the injector and the public chamber's cloud", async () => {
    const H = human(10, 5), V = human(16, 5), hijacker = spawn("/obj/item/nanite_hijacker", 10, 5), disk = spawn("/obj/item/disk/nanite_program", 10, 5);
    disk.setProgram(makeProgram("/datum/nanite_program/glitch"));
    hijacker.afterAttack(V, H, false);
    assert.equal(H.said.length, 0, "nothing loaded");
    H.putInHands(disk);
    await hijacker.attackBy(disk, H);
    assert.ok(disk.loc === hijacker);
    hijacker.afterAttack(V, H, false);
    assert.ok(H.said.at(-1).includes("don't detect any nanites"));
    addNanites(V, 100);
    hijacker.afterAttack(V, H, false);
    assert.equal(naniteOf(V)!.programs.length, 1);
    assert.notEqual(naniteOf(V)!.programs[0], disk.program, "a copy");
    hijacker.altClick(H);
    assert.ok(!hijacker.disk && disk.loc === at(10, 5));
    spawn("/obj/item/nanite_injector", 10, 5).attackSelf(H);
    assert.equal(naniteOf(H)!.naniteVolume, 150);
    const board = spawn("/obj/item/circuitboard/machine/public_nanite_chamber", 10, 5);
    const num = prompts.num;
    prompts.num = async () => 250;
    await board.multitoolAct(H, disk);
    prompts.num = num;
    assert.ok(board.examine(H).some((l: string) => l.includes("currently set to 100.")));
    const chamber = spawn("/obj/machinery/public_nanite_chamber", 10, 8);
    chamber.circuitState = board.saveState();
    chamber.refreshParts();
    assert.equal(chamber.cloudId, 100);
  });

  await t.test("Cards Against Spess", async () => {
    const H = human(5, 10), white = spawn("/obj/item/toy/cards/deck/cas", 5, 10), black = spawn("/obj/item/toy/cards/deck/cas/black", 6, 10);
    assert.equal(white.casCards.length, 175);
    assert.equal(black.casCards.length, 50);
    assert.equal(white.casCards.filter((c: any) => c.name === "Blank Card").length, 25);
    black.attackHand(H);
    const card = H.held.find((i: any) => i);
    assert.ok(card.iconState === "cas_black" && card.name === card.buffertext && !card.blank);
    card.altClick(H);
    assert.ok(card.iconState === "cas_black_flipped" && card.name === "CAS card");
    card.altClick(H);
    await white.attackBy(card, H);
    assert.ok(card.destroyed && white.casCards.at(-1).face === "cas_black", "either deck takes it");
    white.casCards.unshift({ name: "Blank Card", face: "cas_white" });
    white.attackHand(H);
    const blank = H.held.find((i: any) => i), pen = spawn("/obj/item/pen", 5, 10), text = prompts.text;
    assert.ok(blank.blank);
    prompts.text = async () => "A clown's <b>honk</b>";
    blank.attackBy(pen, H);
    await new Promise((r) => setTimeout(r, 5));
    prompts.text = text;
    assert.ok(!blank.blank && blank.name === "A clown's bhonk/b");
  });

  await t.test("banner backpacks hold more", () => {
    assert.equal(spawn("/obj/item/storage/backpack/bannerpack/red", 5, 15).maxCombinedWClass, 27);
    assert.equal(spawn("/obj/item/storage/backpack", 5, 15).maxCombinedWClass, 21);
  });

  await t.test("fun balloons", async () => {
    const H = human(20, 20), M = spawn("/mob/living/simple_animal/mouse", 21, 20), alert = prompts.alert;
    let asked = 0;
    prompts.alert = async () => (asked++, "Yes");
    const scatter = spawn("/obj/effect/fun_balloon/scatter", 20, 21), ghost: any = { client: null };
    scatter.attackGhost(ghost);
    assert.equal(asked, 0, "admins only");
    ghost.client = { isAdmin: () => true };
    scatter.attackGhost(ghost);
    await new Promise((r) => setTimeout(r, 5));
    assert.ok(asked === 1 && scatter.destroyed && H.said.some((m: string) => m.includes("Pop!")));
    assert.ok(H.z !== lvl.z && M.z !== lvl.z, "scattered over the station");
    prompts.alert = alert;
    const shuttle = spawn("/obj/effect/fun_balloon/sentience/emergency_shuttle", 20, 21);
    shuttle.process();
    assert.ok(!shuttle.popped, "not while the shuttle is away");
    shuttle.qdel();
  });

  await t.test("an emagged cyborg's barriers bite", async () => {
    const R = spawn("/mob/living/silicon/robot", 30, 30), P = spawn("/obj/item/holosign_creator/cyborg", 30, 30);
    R.toChat = () => {};
    R.doAfter = async () => true;
    const plain = await P.place(at(31, 30), R);
    assert.equal(plain.type, "/obj/structure/holosign/barrier/cyborg");
    R.emagged = true;
    P.attackSelf(R);
    assert.ok(plain.destroyed && P.shock && P.creationTime === 30);
    assert.equal((await P.place(at(31, 30), R)).type, "/obj/structure/holosign/barrier/cyborg/hacked");
    P.attackSelf(R);
    assert.ok(!P.shock && P.creationTime === 5 && !P.signs.size);
  });
});

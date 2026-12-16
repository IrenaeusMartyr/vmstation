// The twelfth round's finds, continued: ink on paper, what an outfit's equip() does, smart fridges, the mob entries of
// View Variables, bounties, and things that were drawn or named wrong
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twelfth round: items", async (ctx) => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { Player } = await import("../src/net/player");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t?.isType("/turf/open/floor") && !t.density && !t.contents.length && t.area.type.startsWith("/area/hallway"));
  let used = 0;
  const floor = (): any => floors[(used += 3)];
  const human = (name = "Testy McTest", at: any = floor()) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at);
    h.name = h.realName = name;
    h.chat = [];
    h.toChat = (m: string) => h.chat.push(m);
    return h;
  };
  const admin = (): any => {
    const p: any = new Player("vvadmin", "vvadmin", "id_vvadmin", null, null);
    p.chat = [];
    p.toChat = (m: string) => p.chat.push(m);
    p.send = () => {};
    p.openWindow = () => {};
    return p;
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  await ctx.test("ink, signatures and fields on paper", async () => {
    const H = human("Ink Writer");
    const paper = world.spawn<any>("/obj/item/paper", H.loc);
    const red = world.spawn<any>("/obj/item/pen/red", H.loc);
    H.putInHand(paper, 0);
    H.putInHand(red, 1);
    H.activeHand = 1;
    assert.ok(paper.uiData(H).canWrite);
    paper.uiAct(H, "save", { text: "# Title\nhello %s\n{sign:Captain}\n%f" });
    assert.equal(paper.info, `# {ink=red;Verdana}Title{/ink}\n{ink=red;Verdana}hello {sign:Ink Writer}{/ink}\n{ink=red;Verdana}Captain{/ink}\n{ink=red;Verdana}{field}{/ink}`);
    // an edit by somebody else, in plain black, keeps what was there
    H.realName = H.name = "Second Hand";
    const black = world.spawn<any>("/obj/item/pen", H.loc);
    H.unequip(red);
    H.putInHand(black, 1);
    paper.uiAct(H, "save", { text: `${paper.info}\nseen {sign}` });
    assert.ok(paper.info.endsWith("\nseen {sign:Second Hand}"), paper.info);
    assert.ok(paper.info.includes("{sign:Ink Writer}"), "the first signature stays");
    // the field
    const text = prompts.text;
    prompts.text = async () => "filled in";
    await paper.uiAct(H, "field", { field: 0 });
    prompts.text = text;
    assert.ok(paper.info.includes("filled in{field}"), paper.info);
    // a crayon only adds
    const crayon = world.spawn<any>("/obj/item/toy/crayon/blue", H.loc);
    H.unequip(black);
    H.putInHand(crayon, 1);
    const before = paper.info;
    paper.uiAct(H, "save", { text: "wax" });
    assert.equal(paper.info, `${before}{crayon=${crayon.paintColor}}wax{/crayon}`);
    // and nobody can while they can't read
    H.isLiterate = () => false;
    assert.ok(!paper.uiData(H).canWrite);
    paper.uiAct(H, "save", { text: "nope" });
    assert.ok(!paper.info.includes("nope"));
    paper.attackBy(crayon, H);
    assert.match(H.chat.at(-1), /You don't know how to read or write!/);
  });

  await ctx.test("paper is set alight, not turned to ash", () => {
    const H = human();
    const paper = world.spawn<any>("/obj/item/paper", H.loc);
    const lighter = world.spawn<any>("/obj/item/lighter", H.loc);
    lighter.isHot = () => 1500;
    H.putInHand(paper, 0);
    H.putInHand(lighter, 1);
    paper.attackBy(lighter, H);
    assert.ok(!paper.destroyed);
    assert.equal(paper.loc, H.loc, "dropped");
    assert.equal(paper.iconState, "paper_onfire");
  });

  await ctx.test("an outfit's accessory, helmet, internals and fingerprints", async () => {
    const { equipOutfit } = await import("../src/game/jobs");
    const { fingerprintsOf } = { fingerprintsOf: (await import("../src/game/forensics")).forensics };
    const captain = human("Cap");
    equipOutfit(captain, "/datum/outfit/job/captain");
    const uniform = captain.getSlot("w_uniform");
    assert.ok(uniform.contents.some((c: any) => c.isType("/obj/item/clothing/accessory/medal/gold/captain")), "the captain's medal");
    assert.ok(fingerprintsOf(uniform).fingerprints.has(captain.fingerprint), "their prints are on it");
    const op = human("Op");
    equipOutfit(op, "/datum/outfit/syndicate/full");
    assert.ok(op.getSlot("head")?.isType("/obj/item/clothing/head/helmet/space/hardsuit"), "the helmet's up");
    assert.ok(op.internal && op.internal === op.getSlot("r_store"), "on internals");
  });

  await ctx.test("a copied outfit keeps its edits", async () => {
    const { copyOutfit } = await import("../src/admin/vv_mob");
    const { vvEditVar } = await import("../src/admin/view_variables");
    const { customOutfits } = await import("../src/admin/outfit_manager");
    const { equipOutfit } = await import("../src/game/jobs");
    const H = human("Model");
    equipOutfit(H, "/datum/outfit/job/assistant");
    H.getSlot("wear_id").registeredName = "Model";
    vvEditVar(H.getSlot("shoes"), "name", "dancing shoes");
    const text = prompts.text;
    prompts.text = async () => "Dancer";
    await copyOutfit(admin(), H);
    prompts.text = text;
    const O = customOutfits.at(-1)!;
    assert.equal(O.name, "Dancer");
    assert.deepEqual((O.vars.vvValues as any).shoes, { name: "dancing shoes" });
    const other = human("Wearer");
    equipOutfit(other, O.type, { outfitVars: O.vars });
    assert.equal(other.getSlot("shoes").name, "dancing shoes");
    assert.equal(other.getSlot("wear_id").registeredName, "Wearer");
  });

  await ctx.test("the mob entries of View Variables", async () => {
    const vv = await import("../src/admin/vv_mob");
    const { hasQuirk } = await import("../src/game/quirks");
    const { traumasOf } = await import("../src/game/medical/traumas");
    const p = admin();
    const H = human();
    const choose = prompts.choose;
    const answers = (...a: string[]) => {
      prompts.choose = async () => a.shift() ?? null;
    };
    answers("remove", "l_arm");
    await vv.modifyBodypart(p, H);
    assert.ok(!H.getBodypart("l_arm"));
    answers("add", "l_arm");
    await vv.modifyBodypart(p, H);
    assert.ok(H.getBodypart("l_arm"));
    answers("augment", "l_arm");
    await vv.modifyBodypart(p, H);
    assert.equal(H.getBodypart("l_arm").status, 2);
    answers("CQC");
    await vv.giveMartialArt(p, H);
    answers("Nearsighted (Add)");
    await vv.modifyQuirks(p, H);
    assert.ok(hasQuirk(H, "Nearsighted"));
    answers("Clear");
    await vv.modifyQuirks(p, H);
    assert.equal(H.quirks.length, 0);
    answers("/datum/brain_trauma/mild/stuttering");
    await vv.giveTrauma(p, H);
    assert.equal(traumasOf(H).length, 1);
    vv.cureTraumas(p, H);
    assert.equal(traumasOf(H).length, 0);
    answers("lizard");
    await vv.chooseSpecies(p, H);
    assert.equal(H.speciesId, "lizard");
    prompts.choose = choose;
    assert.equal(await vv.offerControl(p, H), false);
    assert.match(H.chat.at(-1), /no ghosts willing/);
  });

  await ctx.test("smart fridges", async () => {
    const H = human();
    const fridge = world.spawn<any>("/obj/machinery/smartfridge", H.loc);
    fridge.stat = 0;
    fridge.updateIcon();
    assert.equal(fridge.iconState, "smartfridge");
    for (let i = 0; i < 30; i++) fridge.load(world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/apple", H.loc), null);
    fridge.updateIcon();
    assert.equal(fridge.iconState, "smartfridge2");
    const num = prompts.num;
    prompts.num = async () => 28;
    await fridge.uiAct(H, "Release", { name: "apple" });
    prompts.num = num;
    assert.equal(fridge.contents.length, 2);
    assert.equal(fridge.iconState, "smartfridge1");
    fridge.stat = 2;
    fridge.updateIcon();
    assert.equal(fridge.iconState, "smartfridge-off");
    // organs keep in theirs and only there
    const organs = world.spawn<any>("/obj/machinery/smartfridge/organ", H.loc);
    const heart = world.spawn<any>("/obj/item/organ/heart", H.loc);
    organs.load(heart, null);
    assert.ok(heart.organFlags & 2, "frozen");
    organs.qdel();
    assert.ok(!(heart.organFlags & 2) && !heart.destroyed, "and thawed when it's gone");
    // a drying rack is only wood
    const rack = world.spawn<any>("/obj/machinery/smartfridge/drying_rack", H.loc);
    const T = rack.loc;
    rack.deconstruct(true);
    const left = T.contents.filter((c: any) => c.isType("/obj/item/stack/sheet/mineral/wood"));
    assert.equal(left.reduce((n: number, s: any) => n + s.amount, 0), 10);
    assert.ok(!T.contents.some((c: any) => c.isType("/obj/structure/frame/machine")));
  });

  await ctx.test("bounties for plants and slimes", async () => {
    const { newBounty } = await import("../src/game/cargo/bounties");
    const plant: any = newBounty("/datum/bounty/item/botany/ambrosia_vulgaris");
    assert.match(plant.description, /looking to prepare a fine stew with Ambrosia Vulgaris Leaves/);
    assert.ok(plant.requiredCount >= 5 && plant.requiredCount <= 10);
    const slime: any = newBounty("/datum/bounty/item/slime/green");
    assert.match(slime.description, /rare and exotic Green Slime Extract/);
    assert.ok(slime.reward >= 3000 && slime.reward <= 5000);
  });

  await ctx.test("drawn and named as they should be", () => {
    const T = floor();
    const states = (a: any) => a.buildOverlays().map((o: any) => o.state);
    const sleeper = (t: string) => {
      const s = world.spawn<any>(t, T);
      s.stateOpen = false;
      s.updateIcon();
      return s;
    };
    assert.equal(sleeper("/obj/machinery/sleeper/old").iconState, "oldpod");
    assert.equal(sleeper("/obj/machinery/sleeper/syndie").iconState, "sleeper_s");
    const pod = sleeper("/obj/machinery/sleeper/survival_pod");
    assert.equal(pod.iconState, "sleeper");
    assert.ok(states(pod).includes("sleeper_cover"));
    assert.ok(states(world.spawn("/obj/structure/chair/e_chair", T)).includes("echair_over"));
    assert.ok(states(world.spawn("/obj/item/seeds/sample", T)).includes("sample-filling"));
    assert.ok(!states(world.spawn("/obj/item/seeds/sample/alienweed", T)).includes("sample-filling"));
    const box = world.spawn<any>("/obj/item/storage/box/ingredients/fiesta", T);
    assert.equal(box.name, "ingredients box (fiesta)");
    const gate = world.spawn<any>("/obj/machinery/scanner_gate", T);
    gate.flickOverlay({ icon: gate.icon, state: "alarm_light" }, 20);
    assert.ok(gate.appearance().overlays?.some((o: any) => o.state === "alarm_light"));
  });

  await ctx.test("snow melts", async () => {
    const T = floor();
    const snow: any = T.changeTurf("/turf/open/floor/plating/asteroid/snow");
    assert.equal(snow.slowdown, 2);
    snow.burnTile();
    assert.ok(snow.burnt && snow.slowdown === 0);
    assert.equal(snow.iconState, "snow_dug");
    await tick();
  });

  await ctx.test("what a bag of holding's tear swallowed comes back to the admins", async () => {
    const { adminRetrieveBohItems } = await import("../src/game/admin_links");
    const { BohTear } = await import("../src/game/power/singularity");
    const { holderTopic } = await import("../src/admin/topic");
    const T = floor();
    const tear: any = world.spawn("/obj/singularity/boh_tear", T);
    assert.ok(tear instanceof BohTear);
    const wrench = world.spawn<any>("/obj/item/wrench", T);
    tear.consume(wrench);
    assert.ok(wrench.loc === tear);
    tear.forceMove(null);
    const link = adminRetrieveBohItems(tear);
    assert.match(link, /RETRIEVE CONSUMED ITEMS/);
    const alert = prompts.alert;
    prompts.alert = async () => "Yes";
    const p = admin();
    p.isAdmin = () => true;
    await holderTopic(p, { retrieveboh: String(tear.id) });
    prompts.alert = alert;
    assert.ok(wrench.loc === T, `it's in ${wrench.loc?.name}`);
    assert.ok(tear.destroyed);
  });

  await ctx.test("the hud's create new area button is for the outdoors", async () => {
    const { hudAction } = await import("../src/game/hud");
    const H = human("Area Maker");
    hudAction({ mob: H } as any, { action: "area" });
    assert.ok(H.chat.some((m: string) => m.includes("There is already a defined structure here.")), H.chat.join());
    H.chat.length = 0;
    const space = world.level(world.stationZ)!.turfs.find((t: any) => t?.isType("/turf/open/space") && t.area.outdoors)!;
    H.forceMove(space);
    hudAction({ mob: H } as any, { action: "area" });
    assert.ok(H.chat.some((m: string) => m.includes("The new area must be completely airtight")), H.chat.join());
  });
});

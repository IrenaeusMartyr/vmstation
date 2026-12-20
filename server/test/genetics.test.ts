// Genetics (datums/dna.dm, datums/mutations, the DNA console and injectors): fixing a gene on the console switches
// it on, stored mutations combine into new ones, mutators add extra mutations that cost stability, the hulk smashes
// walls, telekinesis grabs things from a distance, mutadone clears mutations, and monkeys become human
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";
const MUT = "/datum/mutation/human";

test("genetics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const G = await import("../src/game/genetics/dna");
  const M = await import("../src/game/genetics/mutation");
  const { DnaConsole } = await import("../src/game/genetics/console");
  const { prompts } = await import("../src/game/input");
  await bootGame();
  M.setupGenetics();
  world.time = 10000000;
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor") || t.isBlocked()) continue;
    const e = t.getStep(4) as any;
    if (e && !e.density && e.isType("/turf/open/floor") && !e.isBlocked()) { floor = t; break; }
  }
  const near = floor.getStep(4);
  const scanner = world.spawn<any>("/obj/machinery/dna_scannernew", near);
  const con = world.spawn<any>("/obj/machinery/computer/scan_consolenew", floor);
  scanner.stat = 0; con.stat = 0;
  assert.ok(con instanceof DnaConsole);
  con.findScanner();
  assert.equal(con.connected, scanner, "the console finds its scanner");
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.doAfter = async () => true;
  doc.doMob = async () => true;
  const sub = world.spawn<any>("/mob/living/carbon/human", near);
  // It starts shut, as in the original
  scanner.openMachine();
  scanner.closeMachine(sub);
  assert.equal(scanner.occupant, sub);
  const D = G.getDNA(sub);
  assert.equal(D.mutationIndex.size, G.DNA_MUTATION_BLOCKS, "eight gene blocks");
  const page = (con.uiData(doc) as any).html as string;
  assert.equal(page.match(/data-act='inspect'/g)?.length, G.DNA_MUTATION_BLOCKS, "the sequencer shows them all");
  assert.match(page, /DNA scanner|Subject Status:/);
  // The unique identifier page lists the identity digit by digit, and the buffers
  con.currentScreen = "ui";
  const ui = (con.uiData(doc) as any).html as string;
  assert.equal(ui.match(/data-act='pulseui'/g)?.length, D.uniIdentity.length);
  assert.match(ui, /Buffer Menu/);
  await con.uiAct(doc, "setbuffer", { num: 1 });
  assert.match((con.uiData(doc) as any).html, new RegExp(`Subject: ${sub.realName}`));
  con.currentScreen = "mainmenu";
  // Inspecting a gene shows its sequence links
  await con.uiAct(doc, "inspect", { num: 1 });
  assert.match((con.uiData(doc) as any).html, /data-act='pulsegene'/);

  // Fix the first inactive gene letter by letter through the console
  const path = [...D.mutationIndex.keys()].find((p) => p !== M.RACEMUT && !D.getMutation(p))!;
  const truth = M.getSequence(path);
  const alias = M.getInitializedMutation(path)!.alias;
  con.currentMutation = path;
  for (let i = 0; i < truth.length; i++) {
    if (D.mutationIndex.get(path)![i] !== "X") continue;
    prompts.choose = async () => truth[i];
    await con.uiAct(doc, "pulsegene", { num: i + 1, alias });
  }
  assert.equal(D.mutationIndex.get(path), truth, "the sequence reads true");
  const refused = M.getInitializedMutation(path)!.speciesAllowed.length || M.getInitializedMutation(path)!.limbReq;
  if (!refused) assert.ok(D.getMutation(path), `fixing ${path} switches it on`);
  assert.ok(sub.radiation > 0, "a little radiation for your trouble");

  // Storage and combining: strength and radioactivity make a hulk
  con.storedMutations = [M.makeMutation(M.STRONG), M.makeMutation(M.RADIOACTIVE)];
  await con.uiAct(doc, "combine", { num: 1 });
  await con.uiAct(doc, "combine", { num: 2 });
  assert.ok(con.storedMutations.some((m: any) => m.type === M.HULK), "strength + radioactivity = hulk");
  assert.ok(M.discoveredMutations.has(M.HULK), "discovered by combining");

  // A mutator of hulk into someone without the gene: an extra mutation, at a cost to stability
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  con.injectorready = 0;
  await con.uiAct(doc, "mutator", { path: M.HULK });
  const inj = con.getTurf()!.contents.find((c: any) => c.isType("/obj/item/dnainjector/activator")) as any;
  assert.ok(inj, "printed");
  assert.equal(inj.name, "Hulk injector");
  await inj.attack(victim, doc);
  const vd = G.getDNA(victim);
  const hulk = vd.getMutation(M.HULK);
  assert.ok(hulk, "hulked");
  assert.equal(hulk!.cls, M.MUT_EXTRA);
  assert.ok(victim.hasTrait(Trait.StunImmune), "stun immune");
  assert.equal(vd.stability, 60, "hulk costs 40 stability");
  assert.ok(victim.hasMutation(M.HULK), "the body knows it");

  // HULK SMASH: a wall comes down or takes a dent
  const wall = world.level(world.stationZ)!.turfs.find((t: any) => t?.type === "/turf/closed/wall") as any;
  victim.intent = "harm";
  wall.hardness = 100;
  const [wx, wy, wz] = [wall.x, wall.y, wall.z];
  wall.attackHulk(victim);
  assert.notEqual((world.turfAt(wx, wy, wz) as any).type, "/turf/closed/wall", "smashed through");

  // Mutadone clears it
  victim.reagents.add("/datum/reagent/medicine/mutadone", 5);
  victim.reagents.metabolize(victim, true);
  assert.ok(!vd.getMutation(M.HULK), "mutadone");
  assert.ok(!victim.hasTrait(Trait.StunImmune), "no longer stun immune");

  // Telekinesis: a pen picked up from across the room
  const psychic = world.spawn<any>("/mob/living/carbon/human", floor);
  G.getDNA(psychic).addMutation(M.TK);
  assert.ok(G.getDNA(psychic).checkMutation(M.TK), "telekinetic");
  const pen = world.spawn<any>("/obj/item/pen", world.turfAt(floor.x + 3, floor.y, floor.z) ?? near);
  psychic.rangedAttack(pen);
  const grab = psychic.held.find((h: any) => h?.isType("/obj/item/tk_grab"));
  assert.ok(grab, "a telekinetic grab in hand");
  assert.equal(grab.focus, pen, "focused on the pen");

  // Monkeys carry the race gene; mutadone takes it away and they become human
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", floor);
  const md = G.getDNA(monkey);
  assert.ok(md.getMutation(M.RACEMUT), "monkeys are monkeys");
  monkey.reagents.add("/datum/reagent/medicine/mutadone", 5);
  monkey.reagents.metabolize(monkey, true);
  const before = new Set(world.mobs);
  await passTime(2500);
  assert.ok(monkey.destroyed, "monkey gone");
  assert.ok([...world.mobs].some((m: any) => !before.has(m) && m.isType("/mob/living/carbon/human") && m.loc === floor && m.name === m.realName), "a human stands where the monkey was");

  // Instability: enough extra mutations melt the DNA
  const unstable = world.spawn<any>("/mob/living/carbon/human", floor);
  const ud = G.getDNA(unstable);
  for (const p of [M.HULK, M.XRAY, M.TK]) ud.addMutation(p, M.MUT_EXTRA);
  assert.ok(ud.stability <= 0, `unstable (${ud.stability})`);
  const { hasStatus } = await import("../src/game/status_effects");
  assert.ok(hasStatus(unstable, "dna_melt"), "the DNA starts to melt");
});

// genetics: fix a gene on the console, store it, combine into hulk, print injectors, mutadone, monkeys
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("genetics", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const G = await import("../src/game/genetics/dna");
  const { DnaConsole } = await import("../src/game/genetics/console");
  await bootGame();
  G.initGenetics();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const near = floor.getStep(4) ?? floor;
  const scanner = world.spawn<any>("/obj/machinery/dna_scannernew", near);
  const con = world.spawn<any>("/obj/machinery/computer/scan_consolenew", floor);
  scanner.stat = 0; con.stat = 0;
  assert.ok(con instanceof DnaConsole);
  const doc = world.spawn<any>("/mob/living/carbon/human", floor);
  doc.doAfter = async () => true;
  const sub = world.spawn<any>("/mob/living/carbon/human", near);
  scanner.closeWith(sub);
  const data = con.uiData();
  assert.equal(data.mutations.length, G.DNA_MUTATION_BLOCKS, "8 gene blocks");
  // fix the first non-race gene letter by letter
  const gene = data.mutations.find((m: any) => m.id !== "race" && !m.active) as any;
  const truth = G.trueSequence(gene.id);
  const seq: string = G.getDNA(sub).index.get(gene.id)!;
  for (let i = 0; i < seq.length; i++) if (seq[i] === "X") con.uiAct(doc, "pulsegene", { id: gene.id, num: i + 1, gene: truth[i] });
  assert.ok(G.getDNA(sub).has(gene.id), `fixing ${gene.id} switches it on`);
  assert.ok(sub.radiation > 0, "a little radiation for your trouble");
  assert.ok(G.genetics.discovered.has(gene.id) || (con.uiData().mutations.find((m: any) => m.id === gene.id) as any)?.name, "named");
  // storage + combining
  con.uiAct(doc, "savemut", { id: gene.id });
  assert.equal(con.stored.length, 1);
  con.stored = [G.newInst("strong", G.MutClass.Extra), G.newInst("radioactive", G.MutClass.Extra)];
  con.uiAct(doc, "combine", { num: 0 });
  con.uiAct(doc, "combine", { num: 1 });
  assert.ok(con.stored.some((m: any) => m.id === "hulk"), "strength + radioactive = hulk");
  // mutator injector of hulk into someone without the gene: extra mutation, costs stability
  const victim = world.spawn<any>("/mob/living/carbon/human", floor);
  con.injectorReady = 0;
  con.uiAct(doc, "mutator", { id: "hulk" });
  const inj = con.getTurf()!.contents.find((c: any) => c.isType("/obj/item/dnainjector/activator")) as any;
  assert.ok(inj, "printed");
  await inj.attack(victim, doc);
  const vd = G.getDNA(victim);
  assert.ok(vd.has("hulk"), "hulked");
  assert.ok(victim.hasTrait("hulk"));
  assert.equal(vd.stability, 60, "hulk costs 40 stability");
  // mutadone clears it
  victim.reagents.add("/datum/reagent/medicine/mutadone", 5);
  const { metabolize } = await import("../src/game/reagents/effects");
  metabolize(victim, 2);
  assert.ok(!vd.has("hulk"), "mutadone");
  // monkeys: race gene active. fix it the other way (mutadone) and they become human
  const monkey = world.spawn<any>("/mob/living/carbon/monkey", floor);
  const md = G.getDNA(monkey);
  assert.ok(md.has("race"), "monkeys are monkeys");
  monkey.reagents.add("/datum/reagent/medicine/mutadone", 5);
  metabolize(monkey, 2);
  assert.ok(monkey.destroyed, "monkey gone");
  const human = md.holder;
  assert.ok(human.isType("/mob/living/carbon/human"), "a human stands where the monkey was");
});

// Cloning (cloning.dm, computer/cloning.dm): the console links the scanner and pod beside it, scans a dead body with a
// mind into a record with a health implant, grows it in the pod maimed and reattaches its limbs as it heals, lets it
// out with the ghost back in; body-only scans and empty clones, disks, deletion access, and the emag's malfunction
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cloning", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Trait } = await import("../src/engine/traits");
  const { ClonePod, CloningConsole, CloningMenu } = await import("../src/game/medical/cloning");
  const { mindInitialize } = await import("../src/game/mind");
  const { ghostOf } = await import("../src/game/mobs/observer");
  const { organs } = await import("../src/game/medical/organs");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)) && free(t.getStep(1)));
  const scanner = world.spawn<any>("/obj/machinery/dna_scannernew", here.getStep(8));
  const pod = world.spawn<any>("/obj/machinery/clonepod", here.getStep(4));
  const console = world.spawn<any>("/obj/machinery/computer/cloning", here);
  for (const m of [scanner, pod, console]) m.stat = 0;
  console.updateModules(true);
  assert.ok(console instanceof CloningConsole && pod instanceof ClonePod);
  assert.equal(console.scanner, scanner, "the scanner beside it");
  assert.deepEqual(console.pods, [pod], "the pod beside it");
  assert.equal(pod.connected, console);
  assert.equal(pod.healLevel, 40, "two tier one scanning modules");

  const doc = world.spawn<any>("/mob/living/carbon/human", here.getStep(1));
  doc.name = doc.realName = "Doc";
  const patient = world.spawn<any>("/mob/living/carbon/human", here);
  patient.realName = patient.name = "Patient Zero";
  patient.userkey = "patientkey";
  const mind = mindInitialize(patient);
  patient.death();
  // The player ghosted out of the body
  const ghost = world.spawn<any>("/mob/dead/observer", here);
  ghost.body = patient;
  ghost.canReenter = true;
  scanner.openMachine();
  scanner.closeMachine(patient);

  // Scan: a record, a health implant
  console.scanOccupant(scanner.occupant, doc, false);
  assert.equal(console.scantemp, "Subject successfully scanned.");
  assert.equal(console.records.length, 1);
  const R = console.records[0];
  assert.equal(R.fields.name, "Patient Zero");
  assert.equal(R.fields.id.length, 4);
  assert.equal(R.fields.mindref, mind);
  assert.ok(R.fields.imp && R.fields.imp.impIn === patient, "implanted");
  // Rescanning updates it
  console.scanOccupant(scanner.occupant, doc, false);
  assert.equal(console.scantemp, "Record updated.");
  assert.equal(console.records.length, 1);
  console.uiAct(doc, "view_rec", { id: console.records[0].fields.id });
  assert.equal(console.menu, CloningMenu.Record);
  assert.ok(console.uiData(doc).html.includes("Health Implant Data:"));

  // Clone: maimed, the pod's traits, the mind in the clone and its ghost pointing there
  scanner.openMachine();
  console.uiAct(doc, "clone", { id: console.records[0].fields.id });
  assert.ok(console.temp.includes("Cloning cycle in progress..."), console.temp);
  const clone: any = pod.occupant;
  assert.ok(clone && clone !== patient && clone.loc === pod);
  assert.equal(clone.realName, "Patient Zero");
  assert.equal(clone.getCloneLoss(), 150);
  assert.equal(clone.bodyparts.length, 2, "only the head and chest");
  assert.ok(clone.hasTrait(Trait.StableHeart) && clone.hasTrait(Trait.NoBreath));
  assert.equal(mind.current, clone);
  assert.equal(ghostOf(clone), ghost);
  assert.equal(console.records.length, 1, "the record stays");
  assert.ok(pod.unattachedFlesh.length > 4);

  // Grown: the limbs and organs go back on as it heals, then out it comes
  let ticks = 0;
  while (pod.occupant && ticks++ < 300) pod.process(2);
  assert.equal(pod.occupant, null, "done");
  assert.equal(clone.loc, pod.getTurf());
  assert.equal(clone.bodyparts.length, 6);
  assert.ok(organs(clone).length >= 5);
  assert.ok(!clone.hasTrait(Trait.StableHeart), "the pod's traits are gone");
  assert.ok(clone.getCloneLoss() <= 60);
  assert.ok(["Bedhead", "Bedhead 2", "Bedhead 3"].includes(clone.hairStyle));

  // Body-only: no regular cloning, but an empty one
  const donor = world.spawn<any>("/mob/living/carbon/human", here);
  donor.realName = donor.name = "Donor";
  scanner.closeMachine(donor);
  console.scanOccupant(scanner.occupant, doc, true);
  const B = console.records.find((r: any) => r.fields.name === "Donor");
  assert.ok(B && B.fields.body_only && !B.fields.imp);
  console.uiAct(doc, "clone", { id: B.fields.id });
  assert.ok(console.temp.includes("Initialisation failure."), console.temp);
  console.uiAct(doc, "clone", { id: B.fields.id, empty: 1 });
  assert.ok(console.temp.includes("Cloning cycle in progress..."), console.temp);
  assert.ok(pod.occupant && !pod.occupant.client);

  // An emag on an occupied pod: the clone is torn apart and the pod left a mess
  const grown = pod.occupant;
  pod.emagAct(doc);
  assert.ok(pod.mess);
  assert.equal(pod.iconState, "pod_g");
  pod.goOut();
  assert.ok(!pod.mess && pod.getTurf()!.contents.some((c: any) => c.isType("/obj/effect/decal/cleanable/blood")), "the gibs");
  void grown;

  // A disk: save the record and load it back into another
  const disk = world.spawn<any>("/obj/item/disk/data", here);
  doc.putInHands(disk);
  console.attackBy(disk, doc);
  assert.equal(console.diskette, disk);
  console.uiAct(doc, "view_rec", { id: B.fields.id });
  console.uiAct(doc, "disk", { disk: "save" });
  assert.equal(console.temp, "Save successful.");
  assert.equal(disk.name, "data disk - 'Donor'");

  // Deleting a mind record needs the access; a body-only one doesn't
  console.uiAct(doc, "view_rec", { id: console.records[0].fields.id });
  console.uiAct(doc, "del_rec", {});
  assert.equal(console.temp, "Access Denied");
  console.uiAct(doc, "view_rec", { id: B.fields.id });
  console.uiAct(doc, "del_rec", {});
  assert.equal(console.menu, CloningMenu.ConfirmDelete);
  console.uiAct(doc, "del_rec", {});
  assert.ok(!console.records.includes(B));
  assert.equal(patient.stat, Stat.Dead);

  // The prototype console and experimental pod: straight from the scanner, no records, no mind needed
  const { ExperimentalClonePod, PrototypeCloningConsole } = await import("../src/game/medical/cloning");
  const there: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)) && free(t.getStep(8)) && t !== here && Math.abs(t.x - here.x) > 3);
  const scanner2 = world.spawn<any>("/obj/machinery/dna_scannernew", there.getStep(8));
  const xpod = world.spawn<any>("/obj/machinery/clonepod/experimental", there.getStep(4));
  const proto = world.spawn<any>("/obj/machinery/computer/prototype_cloning", there);
  for (const m of [scanner2, xpod, proto]) m.stat = 0;
  proto.updateModules(true);
  assert.ok(xpod instanceof ExperimentalClonePod && proto instanceof PrototypeCloningConsole);
  assert.deepEqual(proto.pods, [xpod]);
  const living = world.spawn<any>("/mob/living/carbon/human", there);
  living.realName = living.name = "Alive Andwell";
  scanner2.openMachine();
  scanner2.closeMachine(living);
  proto.cloneOccupant(scanner2.occupant);
  assert.ok(proto.temp.includes("Cloning data sent to pod."), proto.temp);
  assert.ok(xpod.occupant && xpod.occupant.realName === "Alive Andwell", "the living can be copied");
  assert.equal(xpod.radio, null, "no internal radio");
});

// Implants (game/objects/items/implants): implanters and cases, a second implant of a kind topping up the first,
// silicons refusing them, the chem implant filled through its case and read on the implant pad, the microbombs
// adding up, the storage implant's pocket, internal radios, uplink implants pooling telecrystals, the emote trigger,
// the S3 box, pen labels; then the prisoner console and the slot machine
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("implants, prisoner console, slots", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const I = await import("../src/game/items/implants");
  const { PrisonerManagement } = await import("../src/game/machinery/prisoner");
  const { SlotMachine, spawnChip } = await import("../src/game/machinery/slots");
  const { prompts } = await import("../src/game/input");
  const { uplinkOf } = await import("../src/game/uplink/uplink");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const sec = world.spawn<any>("/mob/living/carbon/human", floor);
  sec.doAfter = async () => true;
  sec.doMob = async () => true;
  const secSaid: string[] = [];
  sec.toChat = (m: string) => secSaid.push(m);
  const perp = world.spawn<any>("/mob/living/carbon/human", floor);
  perp.realName = perp.name = "Perp";
  const perpSaid: string[] = [];
  perp.toChat = (m: string) => perpSaid.push(m);

  // Mindshield implanter (the perp has no mind, so only the trait); a second mindshield has nowhere to go
  const ms = world.spawn<any>("/obj/item/implanter/mindshield", floor);
  assert.ok(ms instanceof I.Implanter && ms.imp instanceof I.MindshieldImplant, "loaded");
  assert.equal(ms.iconState, "implanter1");
  await ms.attack(perp, sec);
  assert.ok(perp.hasTrait(Trait.Mindshield), "mindshielded");
  assert.equal(ms.imp, null);
  assert.equal(ms.iconState, "implanter0");
  const ms2 = world.spawn<any>("/obj/item/implanter/mindshield", floor);
  await ms2.attack(perp, sec);
  assert.ok(secSaid.includes(`<span class='warning'>${ms2.name} fails to implant Perp.</span>`), "no room for a second");
  assert.equal(perp.implants.length, 1);
  // Silicons take no implants
  const borg = world.spawn<any>("/mob/living/silicon/robot", floor);
  assert.equal(world.spawn<any>("/obj/item/implant/tracking", null).implant(borg), false, "not into a cyborg");

  // A second freedom implant tops up the first, to twice what it started with
  const fr = world.spawn<any>("/obj/item/implanter/freedom", floor);
  await fr.attack(perp, sec);
  const fr2 = world.spawn<any>("/obj/item/implanter/freedom", floor);
  await fr2.attack(perp, sec);
  const fi = perp.implants.find((x: any) => x instanceof I.FreedomImplant);
  assert.equal(perp.implants.filter((x: any) => x instanceof I.FreedomImplant).length, 1, "absorbed into the first");
  assert.equal(fi.uses, 8);
  // Its button slips the cuffs
  perp.equipToSlot(world.spawn<any>("/obj/item/restraints/handcuffs", floor), "handcuffed", true);
  assert.ok(perp.actions.some((a: any) => a.name === "Activate"), "an action button");
  fi.actions[0].trigger();
  assert.ok(!perp.handcuffed, "free");
  assert.equal(fi.uses, 7);
  assert.ok(perpSaid.includes("You feel a faint click."));

  // A chem implant, filled by syringe through its case and read on the implant pad
  const chemCase = world.spawn<any>("/obj/item/implantcase/chem", floor);
  const imp = chemCase.imp;
  assert.equal(chemCase.iconState, "implantcase-b");
  assert.equal(chemCase.reagents, imp.reagents, "the case shows the implant's reagents");
  const syringe = world.spawn<any>("/obj/item/reagent_containers/syringe", floor);
  sec.putInActiveHand(syringe);
  syringe.reagents.add("/datum/reagent/toxin/chloralhydrate", 15);
  syringe.mode = 1;
  chemCase.attackBy(syringe, sec);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(imp.reagents.total, 5, "a syringe's five units through the glass");
  imp.reagents.add("/datum/reagent/toxin/chloralhydrate", 15);
  sec.dropItem(syringe);
  const pad = world.spawn<any>("/obj/item/implantpad", floor);
  sec.putInActiveHand(chemCase);
  pad.attackBy(chemCase, sec);
  assert.equal(pad.case, chemCase);
  assert.equal(pad.iconState, "implantpad-1");
  assert.ok(pad.uiData().html.includes("Robust Corp MJ-420 Prisoner Management Implant"), "the pad reads the implant");
  pad.altClick(sec);
  assert.equal(pad.case, null);
  assert.ok(sec.held.includes(chemCase), "the case back in hand");
  // Into an empty implanter, then the perp
  const empty = world.spawn<any>("/obj/item/implanter", floor);
  chemCase.attackBy(empty, sec);
  assert.equal(empty.imp, imp, "loaded from the case");
  assert.equal(chemCase.iconState, "implantcase-0");
  await empty.attack(perp, sec);
  const tr = world.spawn<any>("/obj/item/implanter/tracking", floor);
  await tr.attack(perp, sec);
  assert.equal(perp.implants.length, 4);
  assert.ok(!perp.actions.some((a: any) => a.name === "Activate" && imp.actions.includes(a)), "chem implants have no button");

  // The prisoner console doses it remotely
  const con = world.spawn<any>("/obj/machinery/computer/prisoner/management", floor);
  con.stat = 0;
  assert.ok(con instanceof PrisonerManagement);
  sec.getAccess = () => [2];
  assert.match(con.uiData(sec).html, /\{Log In\}/);
  await con.uiAct(sec, "lock", {});
  const page = con.uiData(sec).html as string;
  assert.match(page, /ID: Perp \| Remaining Units: /);
  assert.match(page, /Message Holder/);
  const implantId = Number(/data-act='inject' data-p='\{&quot;implant&quot;:(\d+),&quot;amount&quot;:10\}'/.exec(page)![1]);
  await con.uiAct(sec, "inject", { implant: implantId, amount: 10 });
  assert.ok(perp.reagents.has("/datum/reagent/toxin/chloralhydrate"), "remote injection");
  assert.equal(imp.reagents.total, 10);
  assert.ok(perpSaid.includes("<span class='italics'>You hear a faint beep.</span>"));
  // A deathgasp only lets it out of a host that's already dead
  perp.emote("deathgasp");
  assert.equal(imp.reagents.total, 10, "not while alive");

  // The emote trigger: the sad trombone on a deathgasp
  const host = world.spawn<any>("/mob/living/carbon/human", floor);
  const sounds: string[] = [];
  host.playSound = (s: string) => sounds.push(s);
  world.spawn<any>("/obj/item/implant/sad_trombone", host).implant(host);
  host.emote("deathgasp");
  assert.ok(sounds.includes("sound/misc/sadtrombone.ogg"), "the sad trombone");

  // Microbombs add up; a macrobomb swallows one, but won't go in beside another
  const bomber = world.spawn<any>("/mob/living/carbon/human", floor);
  world.spawn<any>("/obj/item/implant/explosive", bomber).implant(bomber);
  world.spawn<any>("/obj/item/implant/explosive", bomber).implant(bomber);
  const micro = bomber.implants[0];
  assert.equal(bomber.implants.length, 1);
  assert.deepEqual([micro.heavy, micro.medium, micro.weak, micro.delay], [0.8, 1.6, 4, 14], "two microbombs' worth");
  assert.equal(micro.actions[0].name, "Activate Explosive Implant");
  const macro = world.spawn<any>("/obj/item/implant/explosive/macro", bomber);
  assert.ok(macro.implant(bomber));
  assert.ok(micro.destroyed, "the microbomb swallowed");
  assert.deepEqual([macro.weak, macro.delay], [20, 84]);
  assert.equal(world.spawn<any>("/obj/item/implant/explosive/macro", null).implant(bomber), false, "no second macrobomb");

  // The storage implant's pocket: two items, more with each implant up to four
  const smuggler = world.spawn<any>("/mob/living/carbon/human", floor);
  world.spawn<any>("/obj/item/implant/storage", smuggler).implant(smuggler);
  const st = smuggler.implants[0];
  assert.equal(st.pocket.storageSlots, 2);
  st.actions[0].trigger();
  assert.equal(smuggler.viewingStorage, st.pocket, "the pocket opens");
  const a = world.spawn<any>("/obj/item/stack/sheet/metal", floor);
  const b = world.spawn<any>("/obj/item/screwdriver", floor);
  const c = world.spawn<any>("/obj/item/wrench", floor);
  for (const x of [a, b]) assert.ok(st.pocket.storageInsert(x, null, true));
  assert.equal(st.pocket.storageInsert(c, null, true), false, "full");
  assert.ok(world.spawn<any>("/obj/item/implant/storage", null).implant(smuggler), "a second implant");
  assert.equal(st.pocket.storageSlots, 4);
  assert.equal(world.spawn<any>("/obj/item/implant/storage", null).implant(smuggler), false, "no more than four");
  const before = smuggler.getBruteLoss();
  st.removed(smuggler);
  assert.equal(a.getTurf(), smuggler.getTurf(), "the contents spill out");
  assert.equal(smuggler.getBruteLoss() - before, 20, "and the tissue ruptures");

  // Internal radios carry their key's channels
  const miner = world.spawn<any>("/mob/living/carbon/human", floor);
  const rad = world.spawn<any>("/obj/item/implant/radio/mining", miner);
  rad.implant(miner);
  assert.equal(rad.radio.name, "internal radio");
  assert.ok(rad.radio.channels.Supply, "the cargo key");
  assert.equal(rad.radio.canhearRange, 0);
  const said: string[] = [];
  rad.radio.talkInto = (_m: any, msg: string, ch: string | null) => said.push(`${ch}:${msg}`);
  miner.say(";hello");
  miner.say(":u ore");
  assert.deepEqual(said, ["null:Hello", "Supply:Ore"], "living/radio() talks into the implant");

  // Uplink implants pool their telecrystals in the first
  const traitor = world.spawn<any>("/mob/living/carbon/human", floor);
  const up1 = world.spawn<any>("/obj/item/implant/uplink/precharged", traitor);
  up1.implant(traitor);
  const up2 = world.spawn<any>("/obj/item/implant/uplink/precharged", null);
  assert.ok(up2.implant(traitor));
  assert.ok(up2.destroyed);
  assert.equal(uplinkOf(up1)!.telecrystals, 20);

  // The S3 implant: into the box and out again
  const spy = world.spawn<any>("/mob/living/carbon/human", floor);
  const s3 = world.spawn<any>("/obj/item/implant/stealth", spy);
  s3.implant(spy);
  // the last deploy was long ago (a freshly booted test is younger than the ten second cooldown)
  s3.actions[0].cooldown = -1000;
  s3.actions[0].trigger();
  const box = spy.loc;
  assert.ok(box instanceof I.AgentBox, "in the box");
  s3.actions[0].trigger();
  assert.equal(spy.loc, floor, "out of it");
  assert.ok(box.destroyed, "the box gone");

  // Pens label implanters and cases
  const pen = world.spawn<any>("/obj/item/pen", floor);
  const labelled = world.spawn<any>("/obj/item/implanter", floor);
  sec.dropItem(chemCase);
  sec.putInActiveHand(pen);
  prompts.text = async () => "loyalty";
  labelled.attackBy(pen, sec);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(labelled.name, "implanter (loyalty)");

  // slots: put in a 100 credit chip and spin
  const slots = world.spawn<any>("/obj/machinery/computer/slot_machine", floor);
  slots.stat = 0;
  assert.ok(slots instanceof SlotMachine);
  sec.dropItem(pen);
  const chip = spawnChip(sec, 100);
  sec.putInHand(chip, sec.activeHand);
  slots.attackBy(chip, sec);
  assert.equal(slots.balance, 100);
  slots.uiAct(sec, "spin");
  assert.equal(slots.balance, 95);
  await passTime(7000);
  assert.ok(!slots.working, "done spinning");
});

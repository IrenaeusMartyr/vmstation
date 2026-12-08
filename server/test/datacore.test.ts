// The data core and its consoles (datacore.dm, security.dm, medical.dm, warrant.dm, wanted_poster.dm, cart.dm):
// manifest_inject's four records, the security console's login, record screen, crimes, capped citations with the
// PDA notice, the status menu, comments, the misspelt citation delete, printing and the wanted poster; the medical
// console's search, menus and the ID it keeps; the warrant console paying a fine; the PDA's record screens
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("data core and records consoles", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { dataCore, CriminalStatus, findRecord } = await import("../src/game/datacore");
  const { mindOf } = await import("../src/game/mind");
  const { prompts } = await import("../src/game/input");
  const { departmentBudgets } = await import("../src/game/economy");
  const { Photo } = await import("../src/game/items/camera");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && t.area?.powered?.("equip"));

  // manifest_inject(): general, medical, security and locked records under one id
  const perp = world.spawn<any>("/mob/living/carbon/human", floor);
  perp.realName = perp.name = "Greg Grey";
  mindOf(perp).assignedRole = "Assistant";
  dataCore.manifestInject(perp);
  const G = findRecord("name", "Greg Grey", dataCore.general)!;
  const S = findRecord("id", G.fields.id, dataCore.security)!;
  const M = findRecord("id", G.fields.id, dataCore.medical)!;
  assert.ok(G && S && M);
  assert.equal(G.fields.rank, "Assistant");
  assert.ok(G.fields.photo_front instanceof Photo && G.fields.photo_front.picture?.atoms.length);
  assert.equal(S.fields.criminal, CriminalStatus.None);
  assert.equal(M.fields.blood_type, perp.bloodType);
  assert.ok(dataCore.locked.some((L) => L.fields.mindref === perp.mind));
  assert.ok(dataCore.getManifest().includes("<td>Greg Grey</td><td>Assistant</td>"));

  const pda = world.spawn<any>("/obj/item/pda", floor);
  pda.setOwner("Greg Grey", "Assistant");
  const card = world.spawn<any>("/obj/item/card/id", floor);
  card.registeredName = "Greg Grey";
  perp.equipToSlot(card, "wear_id", true);

  // The security console: no access, no login
  const sec = world.spawn<any>("/obj/machinery/computer/secure_data", floor);
  const officer = world.spawn<any>("/mob/living/carbon/human", floor);
  const chat: string[] = [];
  officer.toChat = (m: string) => chat.push(m);
  await sec.uiAct(officer, "Log In", {});
  assert.equal(chat.at(-1), "<span class='danger'>Unauthorized Access.</span>");
  const badge = world.spawn<any>("/obj/item/card/id", floor);
  badge.registeredName = "Officer Beepsky";
  badge.assignment = "Security Officer";
  badge.access = [1];
  officer.equipToSlot(badge, "wear_id", true);
  await sec.uiAct(officer, "Log In", {});
  assert.equal(sec.authenticated, "Officer Beepsky");
  assert.equal(sec.rank, "Security Officer");
  assert.ok(sec.uiData().html.includes("Greg Grey"));

  // The record, a minor and a major crime, then a citation capped at the maximum fine
  await sec.uiAct(officer, "Browse Record", { d_rec: G.fields.id });
  assert.equal(sec.active1, G);
  assert.equal(sec.active2, S);
  const answers: string[] = [];
  prompts.text = async () => answers.shift() ?? null;
  prompts.num = async () => Number(answers.shift());
  answers.push("Littering", "a banana peel");
  await sec.uiAct(officer, "Edit Field", { field: "mi_crim_add" });
  answers.push("Grand theft", "the captain's spare");
  await sec.uiAct(officer, "Edit Field", { field: "ma_crim_add" });
  answers.push("Jaywalking", "5000");
  await sec.uiAct(officer, "Edit Field", { field: "citation_add" });
  assert.equal(S.fields.mi_crim![0].crimeName, "Littering");
  assert.equal(S.fields.ma_crim![0].author, "Officer Beepsky");
  assert.equal(S.fields.citation![0].fine, 1000, "fines cap at maxFine");
  assert.match(pda.messages[0]?.text ?? "", /fined 1000 credits for 'Jaywalking'/);
  answers.push("Bad money", "-5");
  await sec.uiAct(officer, "Edit Field", { field: "citation_add" });
  assert.equal(chat.at(-1), "<span class='warning'>You're pretty sure that's not how money works.</span>");
  assert.equal(S.fields.citation!.length, 1);
  // The citation delete link has two spaces in it and does nothing
  await sec.uiAct(officer, "Edit  Field", { field: "citation_delete", cdataid: S.fields.citation![0].dataId });
  assert.equal(S.fields.citation!.length, 1);
  assert.equal(sec.temp, "This function does not appear to be working at the moment. Our apologies.");
  await sec.uiAct(officer, "Clear Screen", {});

  // The criminal status menu, then a comment stamped with the officer's name and rank
  await sec.uiAct(officer, "Edit Field", { field: "criminal" });
  assert.ok(sec.uiData().html.includes("*Arrest*"));
  await sec.uiAct(officer, "Change Criminal Status", { criminal2: "arrest" });
  assert.equal(S.fields.criminal, CriminalStatus.Arrest);
  assert.equal(sec.temp, null);
  answers.push("Seen near the vault");
  await sec.uiAct(officer, "Add Entry", {});
  assert.match(S.fields.com_1!, /^Made by Officer Beepsky \(Security Officer\) on .+<BR>Seen near the vault$/);
  await sec.uiAct(officer, "Delete Entry", { del_c: 1 });
  assert.equal(S.fields.com_1, "<B>Deleted</B>");
  // Only heads hand out ranks
  prompts.alert = async () => "OK";
  await sec.uiAct(officer, "Edit Field", { field: "rank" });
  assert.equal(sec.temp, null);

  // Printing the record: a paper three seconds later
  await sec.uiAct(officer, "Print Record", {});
  const paper = sec.getTurf().contents.find((c: any) => c.isType("/obj/item/paper") && c.name === `SR-${dataCore.securityPrintCount} 'Greg Grey'`);
  assert.ok(paper && paper.info.includes("Criminal Status: *Arrest*") && paper.info.includes("Grand theft"));

  // The wanted poster: the alias, the header and the crimes in its description
  answers.push("The Grey Ghost", "WANTED");
  prompts.text = async (_u: any, _t: string, _p: string, _m: number, value = "") => answers.shift() ?? value;
  await sec.uiAct(officer, "Print Poster", {});
  const poster = sec.getTurf().contents.find((c: any) => c.name === "wanted poster (The Grey Ghost)");
  assert.ok(poster, "the rolled poster");
  assert.equal(poster.desc, "A wanted poster for The Grey Ghost.");
  const sign = poster.structure;
  assert.equal(sign.name, "wanted poster (The Grey Ghost)");
  assert.ok(sign.desc.includes("is wanted for the following crimes:") && sign.desc.includes("Littering"));
  const overlays = sign.buildOverlays();
  assert.deepEqual(overlays.filter((o: any) => o.icon === "icons/Font_Minimal").map((o: any) => o.state).join(""), "WANTED");
  assert.ok(overlays.some((o: any) => o.crop && o.py === -7), "the person, cropped and shifted down");

  // The medical console keeps an inserted ID; searching by DNA finds the record
  const med = world.spawn<any>("/obj/machinery/computer/med_data", floor);
  const doctor = world.spawn<any>("/mob/living/carbon/human", floor);
  doctor.toChat = () => {};
  const spare = world.spawn<any>("/obj/item/card/id", floor);
  doctor.putInHands(spare);
  med.attackBy(spare, doctor);
  assert.equal(med.insertedScanId, spare);
  med.altClick(doctor);
  assert.equal(med.insertedScanId, null);
  const docBadge = world.spawn<any>("/obj/item/card/id", floor);
  docBadge.registeredName = "Doc";
  docBadge.assignment = "Medical Doctor";
  docBadge.access = [5];
  doctor.equipToSlot(docBadge, "wear_id", true);
  await med.uiAct(doctor, "med", { login: 1 });
  assert.equal(med.authenticated, "Doc");
  answers.push(M.fields.b_dna!.toUpperCase());
  await med.uiAct(doctor, "med", { search: 1 });
  assert.equal(med.active2, M);
  assert.equal(med.active1, G);
  assert.equal(med.screen, 4);
  await med.uiAct(doctor, "med", { field: "blood_type" });
  await med.uiAct(doctor, "med", { temp: 1, blood_type: "abn" });
  assert.equal(M.fields.blood_type, "AB-");
  await med.uiAct(doctor, "med", { temp: 1, p_stat: "deceased" });
  assert.equal(G.fields.p_stat, "*Deceased*");
  answers.push("Allergic to bees");
  await med.uiAct(doctor, "med", { field: "alg" });
  assert.equal(M.fields.alg, "Allergic to bees");
  await med.uiAct(doctor, "med", { screen: 5 });
  assert.ok(med.uiData().html.includes("Virus Database"));

  // The warrant console: the fined crewmember pays with a holochip, into the security budget
  const warrant = world.spawn<any>("/obj/machinery/computer/warrant", floor);
  perp.toChat = () => {};
  warrant.uiAct(perp, "Login", {});
  assert.equal(warrant.current, S);
  const html = warrant.uiData().html;
  assert.ok(html.includes("Jaywalking") && html.includes("Littering") && html.includes("**REPORT TO THE BRIG**"));
  const chip = world.spawn<any>("/obj/item/holochip", floor);
  chip.credits = 1000;
  chip.updateCredits();
  perp.putInHands(chip);
  const before = departmentBudgets.SEC;
  warrant.uiAct(perp, "Pay", { cdataid: S.fields.citation![0].dataId });
  assert.equal(S.fields.citation![0].paid, 1000);
  assert.equal(departmentBudgets.SEC, before + 1000, "into the security budget");
  assert.ok(warrant.uiData().html.includes("All Paid Off"));

  // The PDA's security records: the list by id, then the record with its crimes
  const secPda = world.spawn<any>("/obj/item/pda", floor);
  const cart = world.spawn<any>("/obj/item/cartridge/security", secPda);
  secPda.cartridge = cart;
  const act = (action: string, params: Record<string, unknown> = {}) => world.events.emit("pdaAct", secPda, officer, action, params, { handled: false, changed: false });
  const screen = () => {
    const out: any = {};
    world.events.emit("pdaData", secPda, officer, out);
    return out.screen;
  };
  act("prog", { id: "secrec" });
  assert.ok(screen().rows.some((r: any) => r.buttons?.[0].label === `${G.fields.id}: Greg Grey`));
  act("cartrec", { target: G.fields.id });
  assert.equal(cart.active1, G);
  assert.equal(cart.active3, S);
  assert.ok(screen().rows.some((r: any) => r.text?.includes("Grand theft")));

  // Purging the security records loses the record from every screen
  await sec.uiAct(officer, "Purge All Records", {});
  assert.equal(dataCore.security.length, 0);
  assert.ok(screen().rows.some((r: any) => r.text?.includes("Record Lost!")));
});

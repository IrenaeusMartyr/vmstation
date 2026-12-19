// The human's examine (examine.dm) with get_examine_string()'s icons and blood stains (atoms.dm, decals/blood.dm),
// and the HUD's record links into human.dm Topic(): photos, medical statuses and evaluation, criminal status,
// the record and comments
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("human examine and the HUD links", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { dataCore } = await import("../src/game/datacore");
  const { addBloodDNA } = await import("../src/game/forensics");
  const { mindOf } = await import("../src/game/mind");
  const { ACCESS } = await import("../src/game/access");
  await bootGame();
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) { here = t; break; }

  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.gender = "female";
  h.realName = h.name = "Jane Roe";
  const uniform = world.spawn<any>("/obj/item/clothing/under/color/grey", here);
  h.equipToSlot(uniform, "w_uniform", true);
  const shoes = world.spawn<any>("/obj/item/clothing/shoes/sneakers/black", here);
  h.equipToSlot(shoes, "shoes", true);
  const pen = world.spawn<any>("/obj/item/pen", here);
  h.putInHands(pen);
  addBloodDNA(pen, new Map([["abc", "O+"]]));

  const viewer = world.spawn<any>("/mob/living/carbon/human", here);
  let ex: string[] = h.examine(viewer);
  assert.ok(ex[0].startsWith("<span class='info'>*---------*\nThis is <EM>Jane Roe</EM>!"), "the header");
  assert.ok(ex.some((l) => l.startsWith("She is wearing <span data-icon=") && l.includes(`a ${uniform.name}.`)), "the uniform with its icon");
  assert.ok(ex.some((l) => l.includes(`on her feet.`)), "shoes");
  assert.ok(ex.some((l) => l.includes(`a blood-stained pen in her `) && l.includes("hand.")), "a blood-stained pen");
  assert.equal(ex.at(-1), "*---------*</span>", "the footer");

  // Damage, limbs and the catatonic body
  h.getBodypart("l_arm").dropLimb();
  h.getBodypart("l_leg").dropLimb();
  h.adjustBruteLoss(30);
  ex = h.examine(viewer);
  const warn = ex.find((l) => l.includes("is missing!"))!;
  assert.ok(warn.includes("She has <b>moderate</b> bruising!"), "moderate bruising");
  assert.ok(warn.includes("Her left arm is missing!") && warn.includes("She looks all right now."), "all right now");
  assert.ok(warn.includes("totally catatonic"), "no key: catatonic");

  // Death
  h.death();
  ex = h.examine(viewer);
  assert.ok(ex.some((l) => l.includes("limp and unresponsive; there are no signs of life and her soul has departed...")), "departed");

  // A security HUD with sec_doors access shows the links, and they set the criminal status
  const subject = world.spawn<any>("/mob/living/carbon/human", here);
  subject.realName = subject.name = "Perp Person";
  mindOf(subject).assignedRole = "Assistant";
  dataCore.manifestInject(subject);
  const officer = world.spawn<any>("/mob/living/carbon/human", here);
  officer.realName = officer.name = "Officer";
  const chat: string[] = [];
  officer.toChat = (m: string) => chat.push(m);
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/hud/security", here);
  officer.equipToSlot(glasses, "glasses");
  const id = world.spawn<any>("/obj/item/card/id", here);
  id.registeredName = "Officer";
  id.assignment = "Security Officer";
  id.access = [ACCESS.sec_doors, ACCESS.medical];
  officer.equipToSlot(id, "wear_id", true);
  ex = subject.examine(officer);
  assert.ok(ex.some((l) => l.includes("Rank:</span> Assistant") && l.includes("[Front photo]")), "rank and photos");
  const statusLink = ex.find((l) => l.includes("Criminal status:"))!;
  assert.ok(statusLink.includes("[None]") && statusLink.includes("data-ui='humanhud'"), "criminal status link");
  assert.ok(ex.some((l) => l.includes("[Add crime]") && l.includes("[Add comment]")), "record links");
  const player: any = { mob: officer };
  const params = JSON.parse(statusLink.match(/data-p='([^']*)'/)![1].replace(/&quot;/g, '"'));
  prompts.choose = async () => "*Arrest*";
  await handleUIAction(player, "humanhud", "hud", params);
  const R = dataCore.security.find((r: any) => r.fields.name === "Perp Person")!;
  assert.equal(R.fields.criminal, "*Arrest*", "set to arrest");

  // A comment, then the log
  prompts.text = async () => "Seen loitering";
  await handleUIAction(player, "humanhud", "hud", { src: subject.id, hud: "s", add_comment: 1 });
  assert.ok(String(R.fields.com_1).startsWith("Made by Officer") && String(R.fields.com_1).endsWith("<BR>Seen loitering"), "comment");
  chat.length = 0;
  await handleUIAction(player, "humanhud", "hud", { src: subject.id, hud: "s", view_comment: 1 });
  assert.ok(chat[0] === "<b>Comments/Log:</b>" && chat[1].includes("Seen loitering"), "comment log");

  // Without access
  id.access = [];
  chat.length = 0;
  await handleUIAction(player, "humanhud", "hud", { src: subject.id, hud: "s", view: 1 });
  assert.ok(chat.some((m) => m.includes("ERROR: Invalid access.")), "no access");

  // A medical HUD: the evaluation
  officer.unequip(glasses);
  const med = world.spawn<any>("/obj/item/clothing/glasses/hud/health", here);
  officer.equipToSlot(med, "glasses");
  subject.adjustBruteLoss(25);
  ex = subject.examine(officer);
  assert.ok(ex.some((l) => l.includes("[Medical evaluation]")) && ex.some((l) => l.includes("Detected physiological traits:\nNone")), "medical links");
  chat.length = 0;
  await handleUIAction(player, "humanhud", "hud", { src: subject.id, hud: "m", evaluation: 1 });
  assert.ok(chat.includes("<b>Physical trauma analysis:</b>") && chat.some((m) => m.includes("appears to have")), "evaluation");
});

// The twenty-third to twenty-seventh rounds' lists: appearance, timing, traits, windows, and settings and logs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("twenty-third to twenty-seventh rounds", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Master, PROCESS_KILL } = await import("../src/controllers/master");
  const { SSfastprocess } = await import("../src/controllers/subsystems");
  const { SSevents } = await import("../src/game/events/events");
  const { SSticker } = await import("../src/game/ticker");
  const { SSflightpacks } = await import("../src/game/items/flightsuit");
  const { setAiEmotion, statusDisplays } = await import("../src/game/machinery/status_display");
  const { addServant, isServant } = await import("../src/game/antag/clockcult");
  const { prompts } = await import("../src/game/input");
  const { runSecret } = await import("../src/admin/secrets");
  const { diseasesOf } = await import("../src/game/disease/disease");
  const { AdvanceDisease } = await import("../src/game/disease/advance");
  const { mindInitialize } = await import("../src/game/mind");
  await bootGame();

  const clear = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => clear(t) && [1, 2, 4, 8].every((d) => clear(t.getStep(d))));

  // ---- appearance ----
  const mouse = world.spawn<any>("/mob/living/simple_animal/mouse", here);
  assert.equal(mouse.hudData().kind, "none", "a mob without a HUD of its own has an empty one");
  const juggernaut = world.spawn<any>("/mob/living/simple_animal/hostile/construct/armored", here);
  const jHud = juggernaut.hudData();
  assert.equal(jHud.kind, "construct");
  assert.equal(jHud.health.state, `${juggernaut.iconState}_health0`, "a whole construct shows its whole health");
  juggernaut.health = juggernaut.maxHealth * 0.5;
  assert.equal(juggernaut.constructHealthState(), `${juggernaut.iconState}_health4`);
  const swarmer = world.spawn<any>("/mob/living/simple_animal/hostile/swarmer", here);
  const buttons = swarmer.hudData().screenObjs.filter((o: any) => o.id.startsWith("swarmer_"));
  assert.equal(buttons.length, 6, "the swarmer's six buttons are on its screen");
  assert.ok(buttons.every((b: any) => b.clickable && b.icon === "icons/mob/swarmer"));

  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const card = world.spawn<any>("/obj/item/card/id", here);
  assert.ok(H.equipToSlot(card, "wear_id", true));
  assert.equal(card.itemState, "card-id");
  assert.ok(H.wornOverlaysOf("wear_id", card).some((o: any) => o.state === "card-id"), "the worn ID is drawn as its item state");

  // the AI's displays: blank until an AI logs in, then its face, then the blue screen when it dies
  const display = world.spawn<any>("/obj/machinery/status_display/ai", here);
  display.stat = 0;
  display.process();
  assert.equal(display.picture, "", "blank with no AI");
  world.events.emit("aiStatusDisplays", "emote");
  assert.equal(display.picture, "ai_neutral", "the emotion's picture, not its name");
  const ai = world.spawn<any>("/mob/living/silicon/ai", here);
  setAiEmotion(ai, "Happy");
  assert.equal(display.emotion, "Happy");
  assert.equal(display.picture, "ai_happy");
  const friend = statusDisplays.friend;
  setAiEmotion(ai, "Friend Computer");
  setAiEmotion(ai, "Sad");
  assert.equal(statusDisplays.friend, !friend, "only Friend Computer toggles the eye");
  world.events.emit("aiStatusDisplays", "bsod");
  assert.equal(display.picture, "ai_bsod");
  world.events.emit("aiStatusDisplays", "blank");
  assert.equal(display.picture, "");

  // ---- timing ----
  const byName = (n: string) => Master.subsystems.find((s: any) => s.name === n) as any;
  assert.equal(SSevents.wait, 20, "events are checked every two seconds");
  assert.equal(SSticker.wait, 20);
  assert.equal(byName("tgui").wait, 9);
  assert.equal(SSflightpacks.wait, 1);
  const warden = world.spawn<any>("/obj/structure/destructible/clockwork/ocular_warden", here);
  assert.ok(SSfastprocess.processing.has(warden), "wardens look about on the fast subsystem");

  const rat = world.spawn<any>("/mob/living/simple_animal/hostile/regalrat", here);
  rat.coffer.trigger();
  assert.equal(rat.coffer.maptext, "<b>5</b>", "a cooldown counts down on its button");
  assert.ok(SSfastprocess.processing.has(rat.coffer));
  rat.coffer.nextUseTime = 0;
  assert.equal(rat.coffer.process(), PROCESS_KILL, "and stops when it's over");
  assert.equal(rat.coffer.maptext, "", "clearing its button");

  // ---- logging in and out ----
  const body = world.spawn<any>("/mob/living/carbon/human", here);
  const morgue = world.spawn<any>("/obj/structure/bodycontainer/morgue", here);
  mindInitialize(body).active = true;
  body.forceMove(morgue);
  body.death();
  body.client = { toChat() {}, send() {} };
  morgue.updateIcon();
  assert.equal(morgue.iconState, "morgue4", "a body its player is in lights the tray");
  body.client = null;
  body.userkey = null;
  world.events.emit("mobLogout", body, null);
  assert.equal(morgue.iconState, "morgue2", "and goes out when they leave it");
  assert.equal(body.mind.active, false, "leaving the mind behind inactive");

  const bot = world.spawn<any>("/mob/living/simple_animal/bot/cleanbot", here);
  bot.summonTarget = here;
  world.events.emit("mobLogout", bot, null);
  assert.equal(bot.summonTarget, null, "a bot its player leaves resets");

  // ---- windows ----
  const console = world.spawn<any>("/obj/machinery/computer/robotics", here);
  const borg = world.spawn<any>("/mob/living/silicon/robot", here);
  mindInitialize(ai);
  mindInitialize(borg);
  borg.connectedAi = ai;
  assert.equal(console.uiAct(ai, "convert", { id: borg.id }), false, "only a servant's AI converts");
  borg.connectedAi = null;
  assert.ok(addServant(ai, true));
  borg.connectedAi = ai;
  assert.ok(console.uiData(ai).html.includes("Convert"), "a servant's AI sees Convert by its cyborgs");
  assert.equal(console.uiAct(ai, "convert", { id: borg.id }), true);
  assert.ok(isServant(borg), "and brings them to Ratvar");

  const answers: string[] = ["Make Your Own"];
  const { alert, choose, text } = prompts;
  let firstSymptom = "";
  prompts.alert = async () => answers.shift() ?? null;
  prompts.choose = async (_u: any, _t: string, options: string[]) => {
    if (!firstSymptom) return (firstSymptom = options[1]);
    return "Done";
  };
  prompts.text = async () => "Testpox";
  const admin: any = { userkey: "admin", mob: null, checkRights: () => true, toChat() {} };
  const sick: any[] = [...world.mobs].filter((m: any) => m.isType("/mob/living/carbon/human"));
  for (const m of sick) for (const D of diseasesOf(m)) D.cure?.(false);
  await runSecret(admin, "virus");
  prompts.alert = alert;
  prompts.choose = choose;
  prompts.text = text;
  const made = sick.flatMap((m: any) => diseasesOf(m)).find((D: any) => D instanceof AdvanceDisease) as any;
  assert.ok(made, "an admin's own virus goes to somebody");
  assert.equal(made.symptoms.length, 1);
  assert.equal(made.symptoms[0].path, firstSymptom);

  // ---- settings and logs ----
  const pad = world.spawn<any>("/obj/machinery/launchpad/briefcase", here);
  assert.ok(pad.destroyed, "a briefcase launchpad doesn't come without its briefcase");
  const briefcase = world.spawn<any>("/obj/item/storage/briefcase/launchpad", here);
  assert.ok(briefcase.pad && !briefcase.pad.destroyed && briefcase.pad.briefcase === briefcase);
});

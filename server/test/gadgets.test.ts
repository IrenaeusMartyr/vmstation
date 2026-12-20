// Labelers, tape recorders, washing machines, arcades, mass drivers
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("office gadgets and fun machines", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { hearSay } = await import("../src/game/speech");
  const { BattleArcade } = await import("../src/game/machinery/arcade");
  const { MassDriver } = await import("../src/game/machinery/station");
  await bootGame();
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const h = world.spawn<any>("/mob/living/carbon/human", floor);
  // Labeler
  const lab = world.spawn<any>("/obj/item/hand_labeler", floor);
  const box = world.spawn<any>("/obj/item/storage/box", floor);
  lab.mode = true; lab.label = "donuts";
  lab.afterAttack(box, h, true);
  assert.ok(box.name.endsWith("(donuts)"));
  // tape recorder
  const rec = world.spawn<any>("/obj/item/taperecorder", floor);
  assert.ok(rec.tape, "comes with a tape");
  rec.record(h);
  hearSay(h, "the clown did it", "galactic_common", "say", 7);
  rec.stop(h);
  assert.ok(rec.tape.storedinfo.some((l: string) => l.includes("the clown did it")), "recorded");
  await rec.printTranscript(h);
  assert.ok(rec.tape.storedinfo[0].startsWith("[00:00] Recording started."));
  // Played back, a recorded line is said as plain text, without the chat markup it was heard with
  const spoken: string[] = [];
  const speak = rec.speak.bind(rec);
  rec.speak = (m: string) => { spoken.push(m); speak(m); };
  const playing = rec.play(h);
  for (let i = 0; i < 40 && rec.playing; i++) await passTime(100);
  await playing;
  const line = spoken.find((m) => m.includes("the clown did it"));
  assert.ok(line && /^\[\d\d:\d\d\] .+ says, "the clown did it"$/.test(line) && !line.includes("<"), `played back plainly: ${line}`);
  // A pen winds a pulled-out tape back in
  rec.tape.attackSelf(h);
  assert.ok(rec.tape.ruined);
  const paper = h.held.find((x: any) => x?.isType("/obj/item/paper"));
  assert.ok(paper?.info.includes("the clown did it") && !paper.info.includes("<"), "transcript, in the paper's markdown");
  // The original's papers are HTML: here they're the markdown the paper window renders
  const note = world.spawn<any>("/obj/item/paper/fluff/ruins/oldstation", floor);
  assert.ok(note.info.startsWith("**\u2217\u2217WARNING\u2217\u2217**\n\nCatastrophic damage sustained to station.") && !/[<>]/.test(note.info), note.info);
  assert.ok(note.info.includes("Immediate Objectives\n\n1: Activate emergency power generator\n2: Lift station lockdown on the bridge"), "its line breaks");
  // Washing machine dyes a jumpsuit with a crayon
  const wm = world.spawn<any>("/obj/machinery/washing_machine", floor);
  wm.stat = 0;
  if (!wm.stateOpen) wm.attackHand(h); // Original washers start open
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", floor);
  const crayon = world.spawn<any>("/obj/item/toy/crayon/red", floor);
  for (const it of [suit, crayon]) { h.dropItem(h.getActiveHeld()); h.putInHand(it, h.activeHand); wm.attackBy(it, h); }
  assert.equal(wm.colorSource, crayon);
  wm.attackHand(h); // Close
  wm.washCycle();
  console.log("washed suit:", suit.name, suit.iconState);
  assert.ok(/red/i.test(suit.name) || suit.iconState === "red", "dyed red");
  assert.ok(crayon.destroyed, "crayon used up");
  // Arcade
  const arc = world.spawn<any>("/obj/machinery/computer/arcade/battle", floor);
  assert.ok(arc instanceof BattleArcade);
  arc.stat = 0;
  arc.enemyHp = 1;
  await arc.uiAct(h, "attack", {});
  assert.ok(arc.gameover, "won");
  assert.ok(arc.getTurf()!.contents.some((c: any) => c !== arc && c.isType("/obj/item") && !c.isType("/obj/item/clothing") && c !== lab && c !== box && c !== rec), "prize dispensed");
  // Mass driver
  const md = world.spawn<any>("/obj/machinery/mass_driver", floor);
  md.stat = 0; md.dir = 4;
  const rock = world.spawn<any>("/obj/item/toy/crayon/blue", floor);
  // off the driver first: thrown ahead of the crayon, they'd stop it a tile on
  h.forceMove(floor.getStep(8) ?? floor.getStep(1));
  md.drive();
  assert.ok(rock.throwing, "yeeted");
});

// modules/tooltip and etips.dm: the examine tooltip on inventory items (description and force, or the type's own
// force word), alert and action tooltip themes, and the Toggle Examine Tooltips and tooltip delay verbs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("tooltips", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  // set_force_string(): twelve, a toolbox, is robust
  const toolbox: any = world.spawn("/obj/item/storage/toolbox/mechanical", floor);
  assert.equal(toolbox.force, 12);
  assert.equal(toolbox.tipContent(), `${toolbox.desc}<br><b>Force:</b> robust`);
  const words: [number, string][] = [[0, ""], [3, "very low"], [4, "very low"], [5, "low"], [7, "low"], [9, "medium"], [10, "medium"], [11, "high"], [15, "robust"], [25, "very robust"], [30, "exceptionally robust"]];
  for (const [force, word] of words) {
    toolbox.force = force;
    assert.equal(toolbox.tipContent(), `${toolbox.desc}<br>${word ? `<b>Force:</b> ${word}` : ""}`, String(force));
  }
  // A type's own word (FORCE_STRING_OVERRIDE)
  const bible: any = world.spawn("/obj/item/storage/book/bible", floor);
  assert.equal(bible.forceString, "holy");
  assert.ok(bible.tipContent().endsWith("<b>Force:</b> holy"));

  // In the hand, on the HUD, with the player's tooltip settings
  const p: any = new Player("tipper", "tipper", "id_t", null, null as any);
  const huds: any[] = [];
  p.send = (type: string, data: any) => type === "hud" && huds.push(data);
  p.toChat = () => {};
  Object.defineProperty(p, "connected", { get: () => true });
  Object.defineProperty(p, "conn", { get: () => ({}) });
  const H: any = world.spawn("/mob/living/carbon/human", floor);
  p.mob = H;
  H.client = p;
  world.players.add(p);
  H.putInHands(toolbox);
  const slot = H.hudData().slots.find((s: any) => s.item?.id === toolbox.id);
  assert.equal(slot.item.tip, toolbox.tipContent());

  // Alerts carry their tooltip style
  H.throwAlert("alien_fire", "/obj/screen/alert/alien_fire");
  const alert = H.thrownAlerts().find((a: any) => a.id === "alien_fire");
  assert.equal(alert.theme, "alien");
  assert.equal(alert.name, "Too Hot");

  // Toggle Examine Tooltips, and the delay
  runVerb(p, "toggle_tips", {});
  assert.equal(p.prefs.enableTips, false);
  p.hudDirty = true;
  p.flush();
  assert.deepEqual(huds.at(-1).tips, { enabled: false, delay: 500 });
  prompts.text = async () => "250";
  runVerb(p, "change_tip_delay", {});
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(p.prefs.tipDelay, 250);
});

// The chaplain's null rod (holy_weapons.dm): pick a holy weapon theme once per round
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("null rod", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const ui = (await import("../src/game/ui")) as any;
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const chap = world.spawn<any>("/mob/living/carbon/human", floor);
  chap.job = "Chaplain";
  // Holiness belongs to the mind (the chaplain job sets it)
  (await import("../src/game/mind")).mindOf(chap).holyRole = 2;
  const rod = world.spawn<any>("/obj/item/nullrod", floor);
  chap.putInHand(rod, chap.activeHand);
  let picker: any = null;
  chap.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => (picker = w) } as any;
  rod.attackSelf(chap);
  chap.client = null; // just needed it for the picker
  assert.ok(picker?.data.options.length > 3, "a list of holy weapons");
  const choice = picker.data.options.find((o: any) => o.id === "holy claymore") ?? picker.data.options[1];
  const path = rod.choices.get(choice.id);
  await ui.handleUIAction({ userkey: "x", mob: chap, toChat() {} }, "nullrod", "reskin", { rod: rod.id, choice: choice.id });
  assert.ok(rod.destroyed, "the rod became something else");
  assert.ok(chap.held.some((h: any) => h?.type === path), `holding ${choice.name}`);
});

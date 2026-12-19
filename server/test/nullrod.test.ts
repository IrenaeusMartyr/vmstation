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
  (await import("../src/game/mind")).mindOf(chap).isHoly = true;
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

  // Every theme chaplains may pick, in hand: its aura, and the magic and holy power it wards off
  const { antiMagicCheck } = await import("../src/game/combat/anti_magic");
  assert.ok(!picker.data.options.some((o: any) => o.id === "possessed chainsaw sword"), "only the inquisitor has that one");
  const fresh = () => world.spawn<any>("/mob/living/carbon/human", floor);
  const bearer = fresh();
  const staff = world.spawn<any>("/obj/item/nullrod/staff/blue", floor);
  bearer.putInHand(staff, 0);
  assert.ok(staff.inhandOverlays("l").some((o: any) => o.icon === "icons/effects/effects" && o.state === "shield-old"), "the staff's shield shows in hand");
  assert.equal(antiMagicCheck(bearer), staff);
  assert.equal(antiMagicCheck(bearer, false, true), staff);
  assert.equal(antiMagicCheck(bearer, false, false, true), null, "no ward for the mind");

  // A holymelon wards off magic a use per 20 potency, then turns to ash
  const eater = fresh();
  const melon = world.spawn<any>("/obj/item/reagent_containers/food/snacks/grown/holymelon", floor);
  eater.putInHand(melon, 0);
  assert.equal(antiMagicCheck(eater, true, false, false, 0), melon);
  for (let i = 0; i < 6 && !melon.destroyed; i++) antiMagicCheck(eater);
  assert.ok(melon.destroyed, "used up");
  assert.equal(antiMagicCheck(eater), null);

  // The Voice of God passes over whoever holds a bible
  const reader = fresh();
  reader.putInHand(world.spawn<any>("/obj/item/storage/book/bible", floor), 0);
  assert.ok(antiMagicCheck(reader, false, true), "holy power");
  assert.equal(antiMagicCheck(reader), null, "but not magic");

  // An ocular warden sets a held bible alight instead of its reader
  const warden = world.spawn<any>("/obj/structure/destructible/clockwork/ocular_warden", floor);
  const { ON_FIRE } = await import("../src/engine/obj");
  assert.ok(!warden.validTargets().includes(reader));
  assert.ok(reader.held[0].resistanceFlags & ON_FIRE);
});

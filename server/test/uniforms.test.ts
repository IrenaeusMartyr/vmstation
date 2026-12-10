// Jumpsuits, accessories, medals, caps and helmet lights
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("uniforms and accessories", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { handleUIAction } = await import("../src/game/ui");
  const { commendations } = await import("../src/game/items/uniforms");
  await bootGame();
  const lvl = world.loadSpaceLevel("uniform test", "space", 20, 20, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const chat: string[] = [];
  const human = (x: number, y: number) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(x, y));
    h.toChat = (m: string) => chat.push(m);
    h.doAfter = async () => true;
    h.doMob = async () => true;
    return h;
  };
  const cap = human(5, 5);
  const crew = human(6, 5);

  // Rolling a jumpsuit down changes the worn sprite and bares the chest
  const suit = world.spawn<any>("/obj/item/clothing/under/color/grey", at(6, 5));
  crew.equipToSlot(suit, "w_uniform", true);
  const covered = suit.bodyPartsCovered;
  suit.altClick(crew);
  assert.equal(suit.adjusted, 1, "rolled down");
  assert.ok(!(suit.bodyPartsCovered & 2), "chest exposed");
  const worn = crew.buildOverlays().find((o: any) => o.icon === "icons/mob/uniform");
  assert.ok(worn?.state.endsWith("_d"), `worn rolled down: ${worn?.state}`);
  suit.altClick(crew);
  assert.equal(suit.bodyPartsCovered, covered, "back to normal");

  // Suit sensors through the picker
  await handleUIAction({ mob: crew } as any, "suitsensors:x", "set", { suit: suit.id, mode: 0 });
  assert.equal(suit.sensorMode, 0);
  await handleUIAction({ mob: crew } as any, "suitsensors:x", "set", { suit: suit.id, mode: 3 });
  assert.equal(suit.sensorMode, 3);

  // Pinning a medal with a commendation
  const medal = world.spawn<any>("/obj/item/clothing/accessory/medal/silver/valor", at(5, 5));
  cap.putInHands(medal);
  cap.intent = "help";
  let win: any = null;
  cap.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => (win = w), queueHud: () => {}, toChat: () => {} };
  await medal.attack(crew, cap);
  assert.equal(win?.data.ui, "commend", "asks for a reason");
  await handleUIAction({ mob: cap } as any, "commend:x", "pin", { medal: medal.id, target: crew.id, text: "Kept the station in one piece" });
  assert.equal(suit.attachedAccessory, medal, "pinned on");
  assert.ok(commendations.some((c) => c.includes("Kept the station")), "recorded");
  assert.ok(crew.buildOverlays().some((o: any) => o.icon === "icons/mob/accessories"), "shows on the uniform");
  // Alt-click takes it off again
  suit.altClick(crew);
  assert.equal(suit.attachedAccessory, null, "removed");
  assert.equal(medal.loc, crew, "into their hands");

  // Armbands have nowhere special to go; they add their armour
  const band = world.spawn<any>("/obj/item/clothing/accessory/talisman", at(6, 5));
  const melee = suit.armor?.melee ?? 0;
  suit.attachAccessory(band, null);
  assert.equal(suit.armor.melee, melee + 5, "armour added");

  // Caps flip
  const soft = world.spawn<any>("/obj/item/clothing/head/soft", at(5, 5));
  soft.altClick(cap);
  assert.equal(soft.iconState, "cargosoft_flipped");
  soft.altClick(cap);
  assert.equal(soft.iconState, "cargosoft");

  // Security helmets take a seclite
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/sec", at(5, 5));
  const lite = world.spawn<any>("/obj/item/flashlight/seclite", at(5, 5));
  cap.dropItem(medal);
  cap.putInHands(lite);
  helmet.attackBy(lite, cap);
  assert.equal(helmet.attachedLight, lite, "mounted");
  assert.equal(helmet.iconState, "helmet-flight");
  helmet.toggleHelmlight(cap);
  assert.ok(helmet.lightRange > 0 && helmet.iconState === "helmet-flight-on", "light on");
  const sd = world.spawn<any>("/obj/item/screwdriver", at(5, 5));
  helmet.attackBy(sd, cap);
  assert.equal(helmet.attachedLight, null, "unscrewed");
  assert.equal(helmet.lightRange, 0);
});

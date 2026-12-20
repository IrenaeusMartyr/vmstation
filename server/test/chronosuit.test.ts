// The chronosuit (spacesuits/chronosuit.dm): activating needs the helmet, the remote view steered with the movement
// keys, the walk to where the view stopped leaving unsafe items behind, Teleport Now, EMPs and the helmet coming off
// forcing it out, and the cooldown
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("chronosuit", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { NODROP } = await import("../src/engine/mob");
  const C = await import("../src/game/items/chronosuit");
  await bootGame();

  // A clear run of floor to walk along
  let start: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t) continue;
    let ok = true;
    for (let i = 0; i < 5 && ok; i++) {
      const x = world.turfAt(t.x + i, t.y, t.z);
      ok = !!x && x.isType("/turf/open/floor") && !x.density && !x.contents.some((c: any) => c.density);
    }
    if (ok) {
      start = t;
      break;
    }
  }
  assert.ok(start, "a clear corridor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const h = world.spawn<any>("/mob/living/carbon/human", start);
  h.client = stub();
  h.userkey = "chrono";
  const chat: string[] = [];
  const toChat = h.toChat.bind(h);
  h.toChat = (msg: string, ...rest: unknown[]) => {
    chat.push(msg);
    toChat(msg, ...rest);
  };
  const said = (text: string) => chat.some((m) => m.includes(text));
  const action = (id: string) => h.actions.find((a: any) => a.id.startsWith(id));

  const suit = world.spawn<any>("/obj/item/clothing/suit/space/chronos", start);
  assert.ok(suit instanceof C.ChronoSuit);
  assert.ok(h.equipToSlot(suit, "wear_suit", true), "suit on");
  assert.ok(action("chronosuit_"), "the toggle button");

  // Without the helmet it refuses to start
  action("chronosuit_").use(h);
  assert.ok(said("Unable to locate /dev/helm") && !suit.activated, "no helmet, no walk");
  assert.ok(action("chrono_teleport_"), "Teleport Now is granted anyway");

  // The cooldown keeps it from starting again straight away
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/space/chronos", start);
  assert.ok(h.equipToSlot(helmet, "head", true), "helmet on");
  action("chronosuit_").use(h);
  assert.ok(!suit.activated, "still cooling down");
  (suit as any).cooldown = 0;
  action("chronosuit_").use(h);
  assert.ok(suit.activated && said("Initializing chronowalk4-view"), "booted");
  assert.ok(suit.camera && h.remoteControl === suit.camera && h.eye === suit.camera, "steering the view");
  assert.ok(suit.itemFlags & NODROP && helmet.itemFlags & NODROP, "the suit and helmet lock on");

  // The movement keys move the view, not the body
  const belt = world.spawn<any>("/obj/item/storage/belt/utility", start);
  h.equipToSlot(belt, "belt", true);
  const held = world.spawn<any>("/obj/item/crowbar", start);
  h.putInHands(held);
  for (let i = 0; i < 3; i++) h.relayMove(4);
  assert.equal(h.getTurf(), start, "the body stays");
  assert.equal(suit.camera.x, start.x + 3, "the view went east");

  // Once the view sits still, the next process() walks over
  suit.camera.phaseTime = 0;
  suit.process();
  assert.ok(suit.teleporting && h.notransform && h.anchored, "phasing");
  assert.ok(said("Your utility belt got left behind.") || said("got left behind"), "unsafe items left behind");
  assert.equal(belt.getTurf(), start, "the belt stays at the start");
  await passTime(2500);
  assert.equal(h.getTurf().x, start.x + 3, "arrived");
  assert.ok(!suit.teleporting && !h.notransform && !h.anchored && h.alpha === 255, "back to normal");
  assert.equal(suit.camera.loc, h, "the view is back in the suit");

  // Teleport Now walks to the view straight away
  for (let i = 0; i < 1; i++) h.relayMove(8);
  action("chrono_teleport_").use(h);
  assert.ok(suit.teleporting, "walking on command");
  // An EMP mid-walk is a hard landing
  suit.empAct(1);
  assert.ok(!suit.activated && !suit.teleporting, "torn out of time-bluespace");
  assert.ok(said("violently tears you out of time-bluespace"), "told");
  assert.ok(!(suit.itemFlags & NODROP) && !(helmet.itemFlags & NODROP), "the suit and helmet let go");
  assert.equal(h.remoteControl, null, "no more remote view");
  assert.ok(!action("chrono_teleport_"), "Teleport Now is gone");

  // Taking the helmet off forces it out too
  (suit as any).cooldown = 0;
  action("chronosuit_").use(h);
  assert.ok(suit.activated);
  h.unequip(helmet, true);
  helmet.dropped(h);
  assert.ok(!suit.activated, "losing the helmet ends it");
});

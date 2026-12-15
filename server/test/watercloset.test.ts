// Toilets, urinals, sinks, showers, and the lipstick and razor you'd use in front of them
import { test, before } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

let world: any, Intent: any, z = 0;
const at = (x: number, y: number) => world.turfAt(x, y, z);
const spawn = (p: string, x = 5, y = 5) => world.spawn(p, at(x, y));
const human = (x = 5, y = 5) => {
  const H = spawn("/mob/living/carbon/human", x, y);
  H.said = [] as string[];
  H.toChat = (m: string) => void H.said.push(m);
  H.doAfter = async () => true;
  return H;
};
const give = (H: any, path: string) => {
  H.dropAllHeld();
  const I = world.spawn(path, H.getTurf());
  H.putInHand(I, H.activeHand);
  return I;
};

before(async () => {
  const { bootGame } = await import("../src/game/index");
  ({ world } = await import("../src/engine/world"));
  ({ Intent } = await import("../src/engine/mob"));
  await bootGame();
  z = world.loadSpaceLevel("watercloset", "space", 40, 40, []).z;
  for (let x = 1; x < 20; x++) for (let y = 1; y < 20; y++) world.changeTurf(at(x, y), "/turf/open/floor/plasteel");
});

test("toilets: the cistern holds so much, and swirlies need a tight grip", async () => {
  const H = human();
  const T = spawn("/obj/structure/toilet");
  await T.attackBy(give(H, "/obj/item/crowbar"), H);
  assert.equal(T.cistern, true, "the lid comes off");
  T.open = false;
  const knife = give(H, "/obj/item/kitchen/knife");
  await T.attackBy(knife, H);
  assert.equal(knife.loc, T);
  assert.equal(T.wItems, knife.wClass);
  T.attackHand(H);
  assert.ok(H.holds(knife), "and out again");
  assert.equal(T.wItems, 0);
  H.dropAllHeld();
  T.open = true;
  const victim = human();
  H.pulling = victim;
  H.intent = Intent.Grab;
  H.grabState = 0;
  T.attackHand(H);
  assert.match(H.said.at(-1), /tighter grip/);
  H.grabState = 1;
  T.attackHand(H);
  assert.equal(T.swirlie, victim);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(victim.getOxyLoss(), 5);
  H.pulling = null;
});

test("urinals come with a cake in the drain", async () => {
  const H = human();
  const U = spawn("/obj/structure/urinal");
  await U.screwdriverAct(H, give(H, "/obj/item/screwdriver"));
  assert.ok(U.exposed);
  H.dropAllHeld();
  U.attackHand(H);
  assert.ok(H.getActiveHeld().isType("/obj/item/reagent_containers/food/snacks/urinalcake"));
});

test("sinks fill containers, wash faces, and don't care for live batons", async () => {
  const H = human();
  const S = spawn("/obj/structure/sink");
  const beaker = give(H, "/obj/item/reagent_containers/glass/beaker");
  await S.attackBy(beaker, H);
  assert.equal(beaker.reagents.total, beaker.amountPerTransferFromThis, "a transfer's worth of water");
  H.dropAllHeld();
  H.lipStyle = "lipstick";
  H.zoneSelected = "mouth";
  S.attackHand(H);
  assert.ok(S.busy);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(H.lipStyle, null);
  assert.equal(S.busy, false);
  const baton = give(H, "/obj/item/melee/baton/loaded");
  baton.status = 1;
  const charge = baton.cell.charge;
  await S.attackBy(baton, H);
  assert.equal(baton.cell.charge, charge - baton.hitcost);
  assert.ok(H.paralyzedUntil > Date.now());
});

test("showers: wrenched from normal to freezing to boiling, and they wash contamination away bit by bit", async () => {
  const { contaminate } = await import("../src/game/radiation");
  const H = human();
  const S = spawn("/obj/machinery/shower");
  S.stat = 0;
  const wrench = give(H, "/obj/item/wrench");
  await S.wrenchAct(H, wrench);
  assert.equal(S.currentTemperature, "freezing");
  S.attackHand(H);
  assert.ok(S.on);
  assert.ok(S.buildOverlays().some((o: any) => o.state === "water"));
  assert.ok(H.said.some((m: string) => /freezing/.test(m)));
  await S.wrenchAct(H, wrench);
  assert.equal(S.currentTemperature, "boiling");
  const crate = spawn("/obj/structure/closet/crate");
  const glow = contaminate(crate, 118, "test")!;
  S.washAtom(crate);
  assert.equal(glow.strength, 98, "a fifth of what's above twice the background");
  S.attackHand(H);
  assert.equal(S.on, false);
  assert.ok(at(5, 5).wetFloor, "the floor is left wet");
});

test("lipstick goes on over nothing but lips, and paper wipes it off", async () => {
  const H = human(8, 8);
  const stick = give(H, "/obj/item/lipstick/jade");
  await stick.attack(H, H);
  assert.equal(H.lipStyle, null, "not while it's closed");
  stick.attackSelf(H);
  await stick.attack(H, H);
  assert.equal(H.lipStyle, "lipstick");
  assert.equal(H.lipColor, "lime");
  await stick.attack(H, H);
  assert.match(H.said.at(-1), /wipe off the old lipstick/);
  H.zoneSelected = "mouth";
  await give(H, "/obj/item/paper").attack(H, H);
  assert.equal(H.lipStyle, null);
});

test("razors restyle others and shave anyone", async () => {
  const { prompts } = await import("../src/game/input");
  const H = human(9, 9), other = human(10, 9);
  const razor = give(H, "/obj/item/razor");
  H.zoneSelected = "head";
  H.intent = Intent.Help;
  await razor.attack(H, H);
  assert.match(H.said.at(-1), /need a mirror/);
  const choose = prompts.choose;
  prompts.choose = (async () => "Bald") as any;
  other.hairStyle = "Afro";
  await razor.attack(other, H);
  prompts.choose = choose;
  assert.equal(other.hairStyle, "Bald");
  H.intent = Intent.Disarm;
  await razor.attack(other, H);
  assert.match(H.said.at(-1), /not enough hair/);
  other.hairStyle = "Afro";
  await razor.attack(other, H);
  assert.equal(other.hairStyle, "Skinhead");
});

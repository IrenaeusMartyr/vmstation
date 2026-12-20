// revive() and fully_heal() (living.dm, carbon.dm, human.dm, simple_animal.dm), dead chat, dreams and bedsheets
process.env.VMSTATION_ENV = "testing";
import test from "node:test";
import assert from "node:assert/strict";
import { bootGame } from "../src/game/index";
import { world } from "../src/engine/world";
import { Stat } from "../src/engine/mob";
import { Trait } from "../src/engine/traits";
import type { Human } from "../src/game/mobs/human";
import type { SimpleAnimal } from "../src/game/mobs/simple";
import type { AI } from "../src/game/mobs/silicon";
import { moodOf } from "../src/game/mood";
import { getDNA } from "../src/game/genetics/dna";
import { deadchatBroadcast, sayDead } from "../src/game/speech";
import { BedsheetBin, type Bedsheet } from "../src/game/objects/bedsheets";

test("revive, dead chat, dreams and bedsheets", async (t) => {
  await bootGame();
  const level = world.loadSpaceLevel("revive", "space", 30, 30, []);
  for (let x = 1; x <= 30; x++) for (let y = 1; y <= 30; y++) world.turfAt(x, y, level.z)!.changeTurf("/turf/open/floor/plating");
  const at = (x: number, y: number) => world.turfAt(x, y, level.z)!;
  const human = (x: number, y: number) => world.spawn<Human>("/mob/living/carbon/human", at(x, y));

  await t.test("a full heal brings back the dead, whole", () => {
    const h = human(3, 3);
    // The dead don't take new mutations
    getDNA(h).addMutation("/datum/mutation/human/telekinesis");
    getDNA(h).addMutation("/datum/mutation/human/clumsy");
    assert.equal(getDNA(h).mutations.length, 2);
    h.suiciding = true;
    h.adjustBruteLoss(250);
    h.adjustOxyLoss(100);
    h.death();
    assert.equal(h.stat, Stat.Dead);
    assert.equal(h.revive(), false, "too hurt to stay alive");
    h.becomeNearsighted("test");
    h.becomeHusk("burn");
    h.radiation = 300;
    h.drunkenness = 50;
    h.hallucination = 40;
    h.nutrition = 10;
    h.reagents!.add("/datum/reagent/toxin", 20);
    moodOf(h)!.setSanity(30);
    assert.equal(h.revive(true), true);
    assert.equal(h.stat, Stat.Conscious);
    assert.equal(h.health, h.maxHealth);
    assert.deepEqual([h.radiation, h.drunkenness, h.hallucination, h.nutrition, h.reagents!.total], [0, 0, 0, 400, 0]);
    assert.ok(!h.hasTrait(Trait.Nearsight) && !h.hasTrait(Trait.Husk) && !h.suiciding);
    assert.deepEqual(getDNA(h).mutations.map((HM) => HM.type), ["/datum/mutation/human/telekinesis"], "only the good mutation stays");
    assert.equal(moodOf(h)!.sanity, 100);
    assert.equal(h.revive(true), false, "nobody to revive");
  });

  await t.test("no brain, no revival, but an admin's grows one", () => {
    const h = human(5, 3);
    const brain = h.getOrganSlot("brain")!;
    h.death();
    brain.remove(h, true);
    brain.qdel();
    assert.equal(h.revive(true), false);
    assert.equal(h.stat, Stat.Dead);
    h.equipToSlot(world.spawn("/obj/item/restraints/handcuffs", h), "handcuffed");
    assert.equal(h.revive(true, true), true);
    assert.ok(h.getOrganSlot("brain"));
    assert.equal(h.handcuffed, null);
    assert.equal(h.stat, Stat.Conscious);
  });

  await t.test("animals get their looks back, the AI its display", () => {
    const g = world.spawn<SimpleAnimal>("/mob/living/simple_animal/hostile/asteroid/goliath", at(8, 8));
    g.death();
    assert.equal(g.density, false);
    g.revive(true);
    assert.equal(g.iconState, g.iconLiving);
    assert.ok(g.density && g.anchored && g.stat === Stat.Conscious);
    const ai = world.spawn<AI>("/mob/living/silicon/ai", at(12, 12));
    ai.death();
    assert.equal(ai.aiEye?.invisibility, 101);
    ai.revive(true);
    assert.equal(ai.aiEye?.invisibility, 60);
  });

  await t.test("dead chat reaches the dead and whoever hears them", () => {
    const said: Record<string, string[]> = { dead: [], alive: [], sixth: [] };
    const listener = (who: string, mob: Human) => {
      mob.client = null;
      const player = { mob, key: who, userkey: who, muted: 0, prefs: { ignoring: [], listenDeadchat: false }, isAdmin: () => false, isRoleBanned: () => false, toChat: (html: string) => void said[who].push(html), totalMessageCount: 0, totalCountReset: 0 };
      world.players.add(player as never);
      return player;
    };
    const [d, a, s] = [human(15, 3), human(16, 3), human(17, 3)];
    d.death();
    s.traits.add(Trait.SixthSense, "test");
    const players = [listener("dead", d), listener("alive", a), listener("sixth", s)];
    deadchatBroadcast(" has died at <b>the Bar</b>.", "<b>Somebody</b>");
    assert.ok(said.dead[0].includes("<b>Somebody</b><span class='linkify'> has died at <b>the Bar</b>."));
    assert.equal(said.alive.length, 0);
    assert.equal(said.sixth.length, 1);
    sayDead(d, "boo <i>");
    assert.ok(said.sixth[1].includes("DEAD:") && said.sixth[1].includes("boo &lt;i&gt;"));
    for (const p of players) world.players.delete(p as never);
  });

  await t.test("bedsheets and the linen bin", () => {
    const h = human(20, 5);
    const said: string[] = [];
    h.toChat = (m: string) => void said.push(m);
    const sheet = world.spawn<Bedsheet>("/obj/item/bedsheet/ian", h.loc);
    h.putInHands(sheet);
    sheet.attackSelf(h);
    assert.ok(sheet.layer > h.layer, "over you");
    const bin = world.spawn<BedsheetBin>("/obj/structure/bedsheetbin", at(21, 5));
    bin.amount = 1;
    const pen = world.spawn<Bedsheet>("/obj/item/pen", h.loc);
    h.putInHands(pen);
    bin.attackBy(pen, h);
    assert.ok(bin.hidden === pen && pen.loc === bin);
    h.putInHands(sheet);
    bin.attackBy(sheet, h);
    assert.ok(bin.examine(h).includes("There are 2 bed sheets in the bin."));
    bin.attackHand(h);
    assert.ok(h.holds(sheet), "the last in is the first out");
    assert.ok(pen.loc === at(21, 5) && said.at(-1)!.includes("falls out of"));
    assert.equal(bin.iconState, "linenbin-half");
  });

  await t.test("sleepers dream", async () => {
    const h = human(25, 5);
    const said: string[] = [];
    h.toChat = (m: string) => void said.push(m);
    h.sleeping(600000);
    assert.equal(h.stat, Stat.Unconscious);
    for (let i = 0; i < 200 && !said.some((m) => m.includes("you see")); i++) world.events.emit("handleDreams", h);
    assert.ok(said.some((m) => m.includes("<i>... you see ...</i>")));
  });
});

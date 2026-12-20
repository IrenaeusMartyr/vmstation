// Items' suicide_act()s: a registered act reaching its subtypes (gloves), a shameful one (the sord), the coin's flip
// deciding later, the swallowed signaler waiting for a signal, the timer running out, the hand labeler's stain, the
// razor's shave, the PDA's last message, the energy gun's dry pretence, a ballistic gun blowing the brain across the
// room, the body bag zipped on open floor, the salt shaker's swap, and the sabre taking every limb before the end
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("suicide acts", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { prompts } = await import("../src/game/input");
  const { suicide } = await import("../src/game/mobs/suicide");
  const { Signal } = await import("../src/game/radio_frequency");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  prompts.alert = async () => "Yes";
  const sleep = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));
  const spawnHuman = (holding?: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    const said: string[] = [];
    h.toChat = (m: string) => said.push(m);
    h.client = { prefs: { pdaColor: "#808000", pdaStyle: "Monospaced" }, openWindow: () => {}, updateWindow: () => {}, sendSound: () => {}, playSoundLocal: () => {}, queueHud: () => {}, toChat: (m: string) => said.push(m), setViewRange: () => {}, sendFx: () => {} };
    const item = holding ? world.spawn<any>(holding, floor) : null;
    if (item) h.putInActiveHand(item);
    return { h, said, item };
  };

  // Black gloves have no act of their own: the gloves' strangling, two hundred oxygen
  const { h: a, said: aSaid } = spawnHuman("/obj/item/clothing/gloves/color/black");
  await suicide(a);
  assert.equal(a.stat, Stat.Dead);
  assert.ok(a.getOxyLoss() >= 200);
  assert.ok(aSaid.some((m) => m.includes("It looks like the gloves are possessed!")));

  // The sord is too shitty: shame, stamina, alive
  const { h: b, said: bSaid } = spawnHuman("/obj/item/sord");
  await suicide(b);
  assert.notEqual(b.stat, Stat.Dead);
  assert.ok(!b.suiciding);
  assert.ok(bSaid.some((m) => m.includes("it's USELESS...")));

  // The coin flips, and a second after it lands, tails kills
  const { h: c, said: cSaid, item: coin } = spawnHuman("/obj/item/coin/iron");
  await suicide(c);
  assert.notEqual(c.stat, Stat.Dead, "not yet");
  await sleep(1300);
  if (coin.coinflip === "tails") {
    assert.equal(c.stat, Stat.Dead);
    assert.ok(c.suiciding);
    assert.ok(cSaid.some((m) => m.includes("promptly falls over, dead!")));
  } else {
    assert.notEqual(c.stat, Stat.Dead);
    assert.ok(cSaid.some((m) => m.includes("keeps on living!")));
  }

  // A swallowed signaler: alive until the signal comes
  const { h: d, item: sig } = spawnHuman("/obj/item/assembly/signaler");
  await suicide(d);
  assert.equal(sig.loc, d, "eaten");
  assert.notEqual(d.stat, Stat.Dead);
  sig.receiveSignal(new Signal({ code: sig.code }));
  assert.equal(d.stat, Stat.Dead);
  assert.ok(d.suiciding);

  // A timer: dead when it runs out
  const { h: t, said: tSaid, item: timer } = spawnHuman("/obj/item/assembly/timer");
  timer.time = 100;
  await suicide(t);
  assert.notEqual(t.stat, Stat.Dead);
  await sleep(1300);
  assert.equal(t.stat, Stat.Dead);
  assert.ok(tSaid.some((m) => m.includes("'s time is up!")));

  // The hand labeler: the name, their own ID and their mind all marked
  const { h: l, item: labeler } = spawnHuman("/obj/item/hand_labeler");
  l.realName = l.name = "Joe Bloggs";
  const id = world.spawn<any>("/obj/item/card/id", floor);
  id.registeredName = "Joe Bloggs";
  id.forceMove(l);
  const otherId = world.spawn<any>("/obj/item/card/id", l);
  otherId.registeredName = "Someone Else";
  await suicide(l);
  assert.equal(l.realName, "Joe Bloggs (suicide)");
  assert.equal(id.registeredName, "Joe Bloggs (suicide)");
  assert.equal(otherId.registeredName, "Someone Else");
  assert.equal(labeler.label, "suicide");
  assert.equal(l.getOxyLoss() >= 200, true);

  // The razor shaves them bald and beardless
  const { h: r } = spawnHuman("/obj/item/razor");
  r.facialHairStyle = "Beard (Full)";
  await suicide(r);
  assert.equal(r.facialHairStyle, "Shaved");
  assert.equal(r.hairStyle, "Skinhead");
  assert.equal(r.stat, Stat.Dead);

  // The PDA: a message for the Grim Reaper, "i ded" if they say nothing
  prompts.text = async () => null;
  const { h: p, item: pda } = spawnHuman("/obj/item/pda");
  await suicide(p);
  assert.equal(pda.tnote, "<i><b>&rarr; To The Grim Reaper:</b></i><br>i ded<br>");
  assert.equal(p.stat, Stat.Dead);

  // An empty energy gun: only pretending, but still oxygen
  const { h: g, said: gSaid, item: laser } = spawnHuman("/obj/item/gun/energy/laser");
  laser.cell.charge = 0;
  await suicide(g);
  assert.ok(gSaid.some((m) => m.includes("is pretending to melt")));
  assert.equal(g.stat, Stat.Dead);
  assert.ok(g.getOxyLoss() >= 200);

  // A loaded pistol: the brain leaves the body and gibs follow it
  const { h: s, said: sSaid } = spawnHuman("/obj/item/gun/ballistic/automatic/pistol");
  const brain = s.contents.find((c: any) => c.isType("/obj/item/organ/brain"));
  await suicide(s);
  assert.ok(sSaid.some((m) => m.includes("blows his brains out") || m.includes("blows her brains out") || m.includes("blows their brain out")), sSaid.join("\n"));
  assert.notEqual(brain.owner, s, "the brain is out");
  assert.equal(s.stat, Stat.Dead);

  // A body bag on open floor: zipped in
  const { h: bb, item: bag } = spawnHuman("/obj/item/bodybag");
  await suicide(bb);
  assert.ok(bag.destroyed);
  assert.ok(bb.loc?.isType("/obj/structure/closet/body_bag"));
  assert.equal(bb.stat, Stat.Dead);

  // The salt shaker swaps names with them
  const { h: ss, item: salt } = spawnHuman("/obj/item/reagent_containers/food/condiment/saltshaker");
  ss.realName = ss.name = "Jane Doe";
  const saltName = salt.name;
  await suicide(ss);
  assert.equal(salt.name, "Jane Doe");
  assert.equal(ss.realName, saltName);
  assert.equal(salt.desc, "Salt. From dead crew, presumably.");

  // The sabre takes the limbs one by one, then the life
  const { h: sb, item: sabre } = spawnHuman("/obj/item/melee/sabre");
  await suicide(sb);
  assert.notEqual(sb.stat, Stat.Dead, "the sabre does the killing");
  assert.ok(sabre.itemFlags & 2, "it can't be dropped meanwhile");
  await sleep(4500);
  assert.ok(![...sb.bodyparts].some((bp: any) => /_(arm|leg)$/.test(bp.bodyZone)), "every limb gone");
});

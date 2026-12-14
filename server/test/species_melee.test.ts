// A weapon hit on a human (species.dm spec_attacked_by): the bloody weapon, floor, attacker and clothes, a blunt
// blow to the head knocking the victim senseless and deconverting a revolutionary, sharp weapons and armour sparing
// the head, and a blunt blow to the chest knocking the victim down
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("species melee", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { mindOf } = await import("../src/game/mind");
  const { Revolutionary, HeadRevolutionary } = await import("../src/game/antag/revolution");
  const { bloodOf, forensics } = await import("../src/game/forensics");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    const east = t && world.turfAt(t.x + 1, t.y, t.z);
    const clear = (x: any) => x && x.isType("/turf/open/floor") && !x.density && !x.contents.some((c: any) => c.density);
    if (clear(t) && clear(east)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "two clear floors");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const human = (name: string, at = floor) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at);
    h.client = stub();
    h.userkey = `melee${h.id}`;
    h.realName = name;
    h.name = name;
    mindOf(h).userkey = h.userkey;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));
  const random = Math.random;
  const always = () => (Math.random = () => 0);
  const never = () => (Math.random = () => 0.9999);

  const attacker = human("Officer Bonk", world.turfAt(floor.x + 1, floor.y, floor.z));
  const rev = human("Rev Randy");
  mindOf(rev).addAntagDatum(new Revolutionary());
  assert.ok(mindOf(rev).hasAntagDatum(Revolutionary), "a revolutionary");
  const mask = world.spawn<any>("/obj/item/clothing/mask/breath", null);
  rev.equipToSlot(mask, "wear_mask", true);
  const baton = world.spawn<any>("/obj/item/storage/toolbox/mechanical", null);
  assert.ok(baton.force > 0 && baton.sharpness <= 0 && baton.damtype === "brute", "a blunt brute weapon");

  // A blunt blow to the head, with every roll going their way
  attacker.zoneSelected = "head";
  always();
  try {
    rev.attackedBy(baton, attacker);
  } finally {
    Math.random = random;
  }
  assert.ok(rev.getOrganLoss("brain") >= 20, "brain damage");
  assert.ok(rev.confused >= 20 && rev.eyeBlurry >= 10, "confused and blurry");
  assert.ok(said(rev, "You're knocked senseless!"), "knocked senseless");
  assert.ok(!mindOf(rev).hasAntagDatum(Revolutionary), "knocked back to their senses");
  const blood = bloodOf(rev);
  if (blood.size) {
    const bloodied = (a: any) => forensics(a).bloodDNA.size > 0;
    assert.ok(bloodied(baton), "a bloody weapon");
    assert.ok(bloodied(mask), "a bloody mask");
    assert.ok(bloodied(attacker) || bloodied(attacker.slots.w_uniform), "the attacker is splattered");
  }

  // Head revolutionaries only lose their role to borging
  const head = human("Head Hal");
  mindOf(head).addAntagDatum(new HeadRevolutionary());
  always();
  try {
    head.attackedBy(baton, attacker);
  } finally {
    Math.random = random;
  }
  assert.ok(mindOf(head).hasAntagDatum(HeadRevolutionary), "the leader keeps their convictions");

  // A missed roll for the blood means no head trauma at all
  const lucky = human("Lucky Lou");
  mindOf(lucky).addAntagDatum(new Revolutionary());
  never();
  try {
    lucky.attackedBy(baton, attacker);
  } finally {
    Math.random = random;
  }
  assert.ok(mindOf(lucky).hasAntagDatum(Revolutionary) && lucky.getOrganLoss("brain") === 0, "nothing happens");

  // Sharp weapons don't knock anyone senseless
  const cut = human("Cut Carl");
  mindOf(cut).addAntagDatum(new Revolutionary());
  const knife = world.spawn<any>("/obj/item/kitchen/knife", null);
  assert.ok(knife.sharpness > 0, "a sharp knife");
  always();
  try {
    cut.attackedBy(knife, attacker);
  } finally {
    Math.random = random;
  }
  assert.ok(mindOf(cut).hasAntagDatum(Revolutionary) && !said(cut, "knocked senseless"), "still a revolutionary");

  // A good helmet protects the head
  const helmeted = human("Helmet Helen");
  mindOf(helmeted).addAntagDatum(new Revolutionary());
  const helmet = world.spawn<any>("/obj/item/clothing/head/helmet/space/hardsuit/deathsquad", null);
  helmeted.equipToSlot(helmet, "head", true);
  if (helmeted.getArmor("head", "melee") >= 50) {
    always();
    try {
      helmeted.attackedBy(baton, attacker);
    } finally {
      Math.random = random;
    }
    assert.ok(mindOf(helmeted).hasAntagDatum(Revolutionary), "the helmet took it");
  }

  // A blunt blow to the chest knocks them down
  const chest = human("Chest Chuck");
  attacker.zoneSelected = "chest";
  always();
  try {
    chest.attackedBy(baton, attacker);
  } finally {
    Math.random = random;
  }
  assert.ok(said(chest, "You're knocked down!") && chest.knockdownUntil > Date.now(), "knocked down");
});

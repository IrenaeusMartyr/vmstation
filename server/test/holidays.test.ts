// Holidays (holidays.dm) and the holiday events
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("holidays", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const hol = await import("../src/game/holidays");
  const { SSevents } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  await bootGame();
  const { subtypesOf } = await import("../src/engine/typetree");
  assert.ok(subtypesOf("/datum/holiday").length > 40, "the holiday list");

  // Dates: Christmas is the 22nd to the 27th of December; New Year spans the year boundary
  const def = (path: string) => ({ path, name: "", beginDay: 0, beginMonth: 0, endDay: 0, endMonth: 0, beginWeek: 0, beginWeekday: "", always: false });
  const xmas = { ...def("/datum/holiday/xmas"), beginDay: 22, beginMonth: 12, endDay: 27 };
  assert.ok(hol.celebrates(xmas, new Date(2026, 11, 25)));
  assert.ok(!hol.celebrates(xmas, new Date(2026, 11, 28)));
  const newYear = { ...def("/datum/holiday/new_year"), beginDay: 30, beginMonth: 12, endDay: 2, endMonth: 1 };
  assert.ok(hol.celebrates(newYear, new Date(2027, 0, 1)), "across the new year");
  assert.ok(!hol.celebrates(newYear, new Date(2027, 0, 5)));
  // Thanksgiving: the fourth Thursday of November
  const thanks = { ...def("/datum/holiday/thanksgiving"), beginWeek: 4, beginMonth: 11, beginWeekday: "Thu" };
  assert.ok(hol.celebrates(thanks, new Date(2026, 10, 26)));
  assert.ok(!hol.celebrates(thanks, new Date(2026, 10, 19)));
  // Beer Day: the first Friday of August
  assert.ok(hol.celebrates(def("/datum/holiday/beer"), new Date(2026, 7, 7)));
  // A week-set holiday still goes through the day checks: Thanksgiving's begin_day of 1 makes the 1st of November one too
  assert.ok(hol.celebrates({ ...thanks, beginDay: 1 }, new Date(2026, 10, 1)), "the first of November");
  // weekdayofthemonth() counts the 14th as the third week, so a second-Sunday holiday misses a Sunday the 14th
  const mother = { ...def("/datum/holiday/mother"), beginWeek: 2, beginMonth: 5, beginWeekday: "Sun" };
  assert.ok(!hol.celebrates(mother, new Date(2028, 4, 14)));
  assert.ok(hol.celebrates(def("/datum/holiday/friday_thirteenth"), new Date(2026, 10, 13)), "Friday the 13th");
  assert.match(hol.greetingFor("Ian's Birthday"), /Happy birthday, Ian!/);
  assert.match(hol.greetingFor(hol.FESTIVE_SEASON), /festive season/);

  // Christmas trees appear where the map wants one
  const here = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density) as any;
  hol.forceHoliday(hol.CHRISTMAS);
  assert.ok(hol.isHoliday(hol.CHRISTMAS));
  world.spawn("/obj/effect/spawner/xmastree", here);
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/flora/tree/pine/xmas/presents")), "a tree with presents");

  // Presents: Santa can't open them, anyone else can
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const gift = world.spawn<any>("/obj/item/a_gift", here);
  assert.ok(gift.containsType, "something inside");
  h.putInHands(gift);
  gift.attackSelf(h);
  assert.ok(gift.destroyed && h.held.some((x: any) => x), "unwrapped");

  // Valentine's Day pairs people up
  hol.forceHoliday(hol.VALENTINES);
  const a = world.spawn<any>("/mob/living/carbon/human", here);
  const b = world.spawn<any>("/mob/living/carbon/human", here);
  for (const m of [a, b]) {
    m.client = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
    m.userkey = `v${m.id}`;
  }
  h.userkey = "solo";
  // Valentines are picked from the player list: living, conscious, with a client and a mind
  const { mindOf } = await import("../src/game/mind");
  for (const m of [a, b, h]) {
    mindOf(m);
    (world.players as Set<any>).add(new Proxy({ mob: m, userkey: m.userkey, prefs: {} }, { get: (o: any, k) => (k in o ? o[k] : () => {}) }));
  }
  SSevents.trigger("holiday_valentines");
  processRunningEvents();
  const dated = [a, b, h].filter((m: any) => m.mind?.hasAntagDatum(hol.ValentineDatum));
  const alone = [a, b, h].filter((m: any) => m.mind?.hasAntagDatum(hol.Heartbreaker));
  assert.ok(dated.length >= 2 && dated.length + alone.length === 3, "dates and a heartbreaker");
  assert.ok([a, b, h].every((m: any) => m.held.some((x: any) => x?.isType("/obj/item/valentine"))), "everyone gets a card");
});

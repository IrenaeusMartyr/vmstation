// Weather (datums/weather, controllers/subsystem/weather.dm): the stages on their timers, the areas covered and
// protected, weather_act() through SSweather, immunities, random weather on the levels with the type's trait, the
// ash storm's looping sounds and the radiation storm's status displays
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("weather", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { SSweather, WeatherStage } = await import("../src/game/weather");
  const { SSticker } = await import("../src/game/ticker");
  const { game } = await import("../src/game/hooks");
  const { statusDisplays } = await import("../src/game/machinery/status_display");
  await bootGame();
  (SSticker as any).phase = "playing";
  // The levels due a storm at random would get it on the first fire(); they wait for their part of the test
  const eligible = new Map(SSweather.eligibleZlevels);
  SSweather.eligibleZlevels.clear();
  let hall: any = null;
  let maint: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (!t || t.density || !t.isType("/turf/open/floor")) continue;
    if (!hall && t.area.isType("/area/hallway") && !t.contents.some((c: any) => c.density)) hall = t;
    if (!maint && t.area.isType("/area/maintenance")) maint = t;
    if (hall && maint) break;
  }
  const stub = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const out = world.spawn<any>("/mob/living/carbon/human", hall);
  out.client = stub;
  const safe = world.spawn<any>("/mob/living/carbon/human", maint);
  safe.client = stub;

  // The floor is lava: the typetree's vars, the station's areas but not space
  const lava = SSweather.runWeather("/datum/weather/floor_is_lava");
  assert.equal(lava.stage, WeatherStage.Startup);
  assert.equal(lava.telegraphDuration, 150);
  assert.ok(lava.weatherDuration >= 30000 && lava.weatherDuration <= 60000, "rolled between the bounds");
  assert.ok(lava.impactedAreas.has(hall.area));
  assert.ok(![...lava.impactedAreas].some((a: any) => a.isType("/area/space")), "space is protected");
  // The stages run on the datum's own timers; the test steps through them
  lava.start();
  assert.equal(lava.stage, WeatherStage.Main);
  assert.deepEqual(game.weatherOverlays(hall.z)!(hall), { state: "lava", color: undefined, floor: true }, "the area's overlay, on its floors");
  const burn = out.getFireLoss();
  SSweather.fire();
  assert.ok(out.getFireLoss() > burn, "the floor is lava");
  // Immune mobs are left alone
  out.weatherImmunities.push("lava");
  const burnt = out.getFireLoss();
  SSweather.fire();
  assert.equal(out.getFireLoss(), burnt, "immune");
  out.weatherImmunities = [];
  lava.windDown();
  assert.equal(lava.end(), false);
  assert.equal(lava.end(), true, "already ended");
  assert.ok(!SSweather.processing.has(lava));
  lava.qdel();

  // Radiation storm: maintenance is shielded, space isn't, and the status displays warn
  const rad = SSweather.runWeather("radiation storm");
  assert.equal(rad.type, "/datum/weather/rad_storm", "found by name");
  assert.ok(rad.impactedAreas.has(hall.area) && !rad.impactedAreas.has(maint.area), "maintenance is protected");
  assert.equal(statusDisplays.mode, "alert");
  assert.equal(statusDisplays.picture, "radiation");
  rad.start();
  const r = Math.random;
  Math.random = () => 0.01;
  SSweather.fire();
  Math.random = r;
  assert.ok(out.radiation > 0 && safe.radiation === 0, "irradiated in the open, safe in maint");
  rad.end();
  assert.equal(statusDisplays.mode, "shuttle");
  rad.qdel();

  // Random weather: lavaland is eligible for ash storms and emberfalls, and gets one straight away
  const mining = world.levelsWithTrait("mining")[0];
  if (mining) {
    const weights = eligible.get(mining.z)!;
    SSweather.eligibleZlevels.set(mining.z, weights);
    assert.deepEqual([...weights.entries()].sort(), [["/datum/weather/ash_storm", 90], ["/datum/weather/ash_storm/emberfall", 10]]);
    const before = SSweather.processing.size;
    SSweather.fire();
    assert.equal(SSweather.processing.size, before + 1, "a storm comes");
    assert.ok(!SSweather.eligibleZlevels.has(mining.z), "and the level waits for the next");
    assert.ok((SSweather.nextHitByZlevel.get(mining.z) ?? 0) > world.time, "barometers know when");
    const storm = [...SSweather.processing].find((W: any) => W.impactedZLevels.includes(mining.z)) as any;
    assert.ok(storm.isType("/datum/weather/ash_storm"));
    // A barometer outdoors on lavaland sees the storm coming (next_hit_time is never set, so it reads oddly)
    const outside = mining.turfs.find((t: any) => t && t.area.type === "/area/lavaland/surface/outdoors" && !t.density);
    if (outside) {
      const miner = world.spawn<any>("/mob/living/carbon/human", outside);
      const said: string[] = [];
      miner.toChat = (m: string) => said.push(m);
      const analyzer = world.spawn<any>("/obj/item/analyzer", outside);
      miner.putInActiveHand(analyzer);
      analyzer.altClick(miner);
      await passTime(50);
      assert.ok(said.some((m) => /The next (ash storm|emberfall) will hit in/.test(m)), said.join("|"));
      miner.qdel();
    }
    // The weak wind starts with the telegraph and gives way to the strong wind
    assert.ok(storm.soundWo.outputAtoms.length && storm.soundWo.outputAtoms.every((a: any) => a.outdoors), "outdoor areas hear the outside wind");
    storm.start();
    assert.equal(storm.stage, WeatherStage.Main);
    // It lies over the outdoors, which shelters and other levels are no part of
    const cover = game.weatherOverlays(mining.z)!;
    const outdoors = mining.turfs.find((t: any) => t?.area.type === "/area/lavaland/surface/outdoors");
    const indoors = mining.turfs.find((t: any) => t && !t.area.isType("/area/lavaland/surface/outdoors"));
    assert.equal(cover(outdoors!)?.state, storm.weatherOverlay);
    assert.equal(cover(indoors!), null);
    assert.equal(game.weatherOverlays(world.stationZ), null);
    // The wind is heard by whoever is in its areas, until they leave for another level
    const { Observer } = await import("../src/game/mobs/observer");
    const ghost = world.spawn<any>("/mob/dead/observer", outdoors ?? null);
    assert.ok(ghost instanceof Observer);
    const heard: any[] = [];
    const listener: any = new Proxy({ mob: ghost, sendSound: (s: any) => heard.push(s) } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
    world.players.add(listener);
    storm.soundAo.play("sound/weather/ashstorm/outside/active_mid1.ogg");
    assert.equal(heard.length, 1);
    assert.ok(storm.soundChannels().includes(heard[0].channel));
    SSweather.fire();
    assert.equal(heard.filter((s) => s.stop).length, 0, "still there");
    ghost.forceMove(hall);
    SSweather.fire();
    assert.deepEqual(heard.filter((s) => s.stop).map((s) => s.channel), storm.soundChannels(), "silence");
    world.players.delete(listener);
    ghost.qdel();
    storm.end();
    storm.qdel();
  }
  for (const W of [...SSweather.processing]) W.end();
  out.client = safe.client = null;
});

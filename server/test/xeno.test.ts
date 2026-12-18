// Xenomorphs (mob/living/carbon/alien): organs and powers, weeds and plasma, eggs and facehuggers, embryos,
// evolution, claws, the hivemind and the queen's death
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("xeno life cycle", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const X = await import("../src/game/antag/xeno");
  const O = await import("../src/game/antag/xeno_organs");
  const { getOrganByType } = await import("../src/game/medical/organs");
  const { Stat, Intent } = await import("../src/engine/mob");
  await bootGame();
  const floors: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density) && floors.every((f) => Math.abs(f.x - t.x) + Math.abs(f.y - t.y) > 12)) floors.push(t);
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });

  // A drone: a carbon with alien organs, whose powers are action buttons
  const here = floors.shift();
  const drone = world.spawn<any>("/mob/living/carbon/alien/humanoid/drone", here);
  assert.ok(drone instanceof X.AlienDrone);
  for (const o of ["plasmavessel/large", "resinspinner", "acid", "hivenode"]) assert.ok(getOrganByType(drone, `/obj/item/organ/alien/${o}`), o);
  assert.ok(drone.actions.some((a: any) => a.id === "alien_plant"), "can plant weeds");
  assert.equal(O.getPlasma(drone), 200);

  // Planting weeds costs plasma; weeds refill it
  drone.actions.find((a: any) => a.id === "alien_plant")!.use(drone);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(here.contents.some((c: any) => c.isType("/obj/structure/alien/weeds/node")), "weed node");
  assert.equal(O.getPlasma(drone), 150);
  const vessel = getOrganByType(drone, "/obj/item/organ/alien/plasmavessel") as any;
  vessel.onLife();
  assert.equal(O.getPlasma(drone), 165, "plasma regrows on weeds");

  // Aliens shrug off toxins and stamina
  drone.adjustToxLoss(50);
  drone.adjustStaminaLoss(50);
  assert.equal(drone.toxLoss, 0);

  // A grown egg bursts for prey; its facehugger leaps onto the face and leaves an embryo
  const eggTurf = floors.shift();
  const egg = world.spawn<any>("/obj/structure/alien/egg/grown", eggTurf);
  const h = world.spawn<any>("/mob/living/carbon/human", eggTurf);
  h.client = stub();
  egg.hasProximity(h);
  assert.equal(egg.status, "burst");
  egg.finishBursting(false);
  const hugger = h.slots.wear_mask;
  assert.ok(hugger?.isType("/obj/item/clothing/mask/facehugger"), "facehugged");
  hugger.impregnate(h);
  const embryo = getOrganByType(h, "/obj/item/organ/body_egg/alien_embryo") as any;
  assert.ok(embryo && h.hasTrait(Trait.XenoHost), "an embryo");
  assert.equal(hugger.huggerStat, Stat.Dead, "the hugger dies");

  // Aliens see the infection
  const { game } = await import("../src/game/hooks");
  const marks = (game as any).hudOverlays(drone, h) ?? [];
  assert.ok(marks.some((o: any) => /^infected\d/.test(o.state)), "infection icon");

  // A larva grows, then evolves
  const larva = world.spawn<any>("/mob/living/carbon/alien/larva", floors.shift());
  assert.ok(larva instanceof X.Larva && getOrganByType(larva, "/obj/item/organ/alien/plasmavessel/small/tiny"));
  larva.amountGrown = larva.maxGrown;
  const hunter = world.spawn<any>("/mob/living/carbon/alien/humanoid/hunter", larva.loc);
  larva.alienEvolve(hunter);
  assert.ok(larva.destroyed && hunter instanceof X.AlienHunter, "evolved");

  // Claws: a disarm tackles an empty-handed human, harm slashes
  const victim = world.spawn<any>("/mob/living/carbon/human", floors.shift());
  const sentinel = world.spawn<any>("/mob/living/carbon/alien/humanoid/sentinel", victim.getTurf().getStep(4) ?? victim.getTurf());
  sentinel.intent = Intent.Disarm;
  X.attackAlien(victim, sentinel);
  assert.ok(victim.paralyzedUntil > world.time, "tackled");
  sentinel.intent = Intent.Harm;
  const before = victim.getBruteLoss();
  for (let i = 0; i < 5; i++) X.attackAlien(victim, sentinel);
  assert.ok(victim.getBruteLoss() > before, "slashed");

  // The hivemind: anyone with a working hive node hears it
  let heard = "";
  drone.client = stub();
  drone.toChat = (m: string) => (heard += m);
  X.alienTalk(sentinel, "the hive grows");
  assert.ok(heard.includes("the hive grows"), heard);

  // A pounce has its own, wider sprite, and what's in their claws and the flames on them show
  const sprite = { icon: hunter.icon, x: hunter.pixelX, y: hunter.pixelY };
  hunter.leaping = true;
  hunter.updateIcon();
  assert.deepEqual([hunter.icon, hunter.iconState, hunter.pixelX, hunter.pixelY], ["icons/mob/alienleap", "alienh_leap", -32, -32]);
  hunter.leaping = false;
  hunter.updateIcon();
  assert.deepEqual([hunter.icon, hunter.pixelX, hunter.pixelY], [sprite.icon, sprite.x, sprite.y]);
  hunter.putInHands(world.spawn<any>("/obj/item/clothing/mask/facehugger", hunter.loc));
  hunter.onFire = true;
  const overlays = hunter.buildOverlays();
  assert.ok(overlays.some((o: any) => o.state.startsWith("facehugger")), "a facehugger in its claws");
  assert.ok(overlays.some((o: any) => o.icon === "icons/mob/onfire"), "alight");
  hunter.onFire = false;

  // The queen's death stuns the hive and cuts the hivemind for a while
  const queen = world.spawn<any>("/mob/living/carbon/alien/humanoid/royal/queen", floors.shift());
  assert.ok(getOrganByType(queen, "/obj/item/organ/alien/eggsac"), "the queen has an egg sac");
  queen.putInHands(world.spawn<any>("/obj/item/clothing/mask/facehugger", queen.loc));
  assert.ok(queen.buildOverlays().some((o: any) => o.icon === "icons/mob/alienqueen" && /q_[lr]$/.test(o.state)), "royals' hands come from their own file");
  queen.death();
  const node = getOrganByType(drone, "/obj/item/organ/alien/hivenode") as any;
  assert.ok(node.recentQueenDeath, "the hive feels it");
  assert.equal(O.hivecheck(drone), null, "cut off from the hivemind");
  // The royals' Tail Sweep is the original spell
  {
    const S = await import("../src/game/spells/spell");
    const { world: w } = await import("../src/engine/world");
    const T = w.level(w.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked()) as any;
    const q = w.spawn<any>("/mob/living/carbon/alien/humanoid/royal/praetorian", T);
    assert.ok(S.hasSpell(q, "/obj/effect/proc_holder/spell/aoe_turf/repulse/xeno"), "Tail Sweep");
  }

  // The infestation: larvae crawl out of vents on big enough networks, one or two of them
  {
    const { runGhostRole, volunteers } = await import("./helpers/ghost_role");
    const ev = await runGhostRole("alien_infestation", volunteers("xa", "xb", "xc"));
    assert.ok(ev.announceWhen >= 400 && ev.announceWhen <= 450, "announced a while later");
    assert.ok(ev.fakeable, "the false alarm can fake it");
    const { SpawnStatus } = await import("../src/game/events/round_event");
    if (ev.status === SpawnStatus.Successful) {
      assert.ok(ev.spawnedMobs.length >= 1 && ev.spawnedMobs.length <= 2, "one or two larvae");
      for (const L of ev.spawnedMobs) {
        assert.ok(L.isType("/mob/living/carbon/alien/larva") && L.userkey, "a larva with a player");
        assert.ok(L.getTurf().contents.some((v: any) => v.isType("/obj/machinery/atmospherics/components/unary/vent_pump")), "on a vent");
      }
    } else assert.equal(ev.status, SpawnStatus.MapError, "no big enough vent network");
  }
});

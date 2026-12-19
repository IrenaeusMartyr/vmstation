// Ghost role spawners (ghost_role_spawners.dm, corpse.dm, ash_walker_den.dm, lavaland_ruin_code.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("ghost role spawners", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { AshWalkerAntag, PirateAntag } = await import("../src/game/ghost_roles");
  const { Stat } = await import("../src/engine/mob");
  const { defaultPreferences } = await import("../src/net/player");
  const { mobSpawners } = await import("../src/game/mob_spawn");
  const { SSticker } = await import("../src/game/ticker");
  await bootGame();
  SSticker.phase = "playing";
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const spots: any[] = [];
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [-1, 1].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) spots.push(t);
    if (spots.length > 60) break;
  }
  let n = 0;
  const spot = () => spots[(n += 3) % spots.length];

  const ghostPlayer = (userkey: string) => {
    const chat: string[] = [];
    const windows: any[] = [];
    const base: any = { userkey, key: userkey, prefs: defaultPreferences(userkey), mob: null, roleBans: new Map(), chat, windows, viewRange: 7,
      setMob(m: any) { if (base.mob?.client === player) base.mob.client = null; base.mob = m; m.client = player; m.userkey = userkey; },
      toChat(h: string) { chat.push(h); }, openWindow(w: any) { windows.push(w); }, checkRights: () => false };
    const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
    (world.players as Set<any>).add(player);
    const g = world.spawn<any>("/mob/dead/observer", spot());
    player.setMob(g);
    return player;
  };
  const become = (path: string) => {
    const t = spot();
    const s = world.spawn<any>(path, t);
    const p = ghostPlayer(`p${n}`);
    s.attackGhost(p.mob);
    assert.equal(p.windows.at(-1)?.kind, "alert", `${path} asks first`);
    s.becomeBy(p);
    return { s, p, m: p.mob, t };
  };

  // Lifebringer: a plant name, and the terrarium left empty
  const life = become("/obj/effect/mob_spawn/human/seed_vault");
  assert.ok(life.m.speciesId === "pod" && /^[A-Z][a-z]+$/.test(life.m.realName), "a podperson with a plant name");
  assert.ok(life.t.contents.some((c: any) => c.isType("/obj/structure/fluff/empty_terrarium")), "an empty terrarium");

  // An ash walker egg tells the ghosts, and hatches a draconic-speaking ash walker sworn to the nest
  const watcher = ghostPlayer("watcher");
  const nest = world.spawn<any>("/obj/structure/lavaland/ash_walker", spot());
  const ash = become("/obj/effect/mob_spawn/human/ash_walker");
  assert.ok(watcher.chat.some((h: string) => h.includes("ash walker egg is ready to hatch")), "ghosts were told");
  assert.ok(ash.m.speciesId === "ashlizard" && ash.m.getLanguageHolder().selectedDefaultLanguage === "draconic" && ash.m.mind?.hasAntagDatum(AshWalkerAntag), "an ash walker");
  // The nest eats a corpse and lays eggs
  const before = mobSpawners().get("ash walker egg")?.length ?? 0;
  const corpse = world.spawn<any>("/mob/living/carbon/human", nest.getTurf());
  corpse.death();
  nest.meatCounter = 1;
  nest.consume();
  nest.spawnMob();
  assert.ok(corpse.destroyed, "eaten");
  assert.equal(mobSpawners().get("ash walker egg")?.length ?? 0, before + 1, "an egg in the spawners menu");

  // The Wish Granter's victim, the hermit, the prisoner, the pirate, the lavaland syndicate, the space doctor
  const exile = become("/obj/effect/mob_spawn/human/exile");
  assert.ok(exile.m.realName.startsWith("Wish Granter's Victim") && exile.p.chat.some((h: string) => h.includes("You wished")), "a wish granter's victim");
  const hermit = become("/obj/effect/mob_spawn/human/hermit");
  assert.ok(hermit.p.chat.some((h: string) => h.includes("recollection of how you got here")) && hermit.t.contents.some((c: any) => c.isType("/obj/structure/fluff/empty_cryostasis_sleeper")), "a hermit with a backstory");
  const prisoner = become("/obj/effect/mob_spawn/human/prisoner_transport");
  assert.ok(/^NTP #LL-0\d{3}$/.test(prisoner.m.realName), "a numbered prisoner");
  const pirate = become("/obj/effect/mob_spawn/human/pirate/captain");
  assert.ok(pirate.m.realName.startsWith("Captain ") && pirate.m.mind?.hasAntagDatum(PirateAntag), "a pirate captain");
  const syndie = become("/obj/effect/mob_spawn/human/lavaland_syndicate");
  assert.ok(syndie.m.hasLanguage("codespeak") && syndie.m.faction.includes("Syndicate"), "a codespeaking syndicate agent");
  const doc = become("/obj/effect/mob_spawn/human/doctor/alive");
  assert.ok(!doc.m.allItems().some((i: any) => i.isType("/obj/item/pda") || i.isType("/obj/item/radio/headset")), "no radio or PDA");
  for (const r of [life, ash, exile, hermit, prisoner, pirate, syndie, doc]) assert.equal(r.m.stat, Stat.Conscious);

  // Hotel staff get their objectives, the old crew leave an old pod behind
  const hotel = become("/obj/effect/mob_spawn/human/hotel_staff");
  assert.ok(hotel.m.mind.getAllObjectives().some((o: any) => o.explanationText.startsWith("Cater to visiting guests")), "objectives");
  assert.ok(hotel.m.slots.wear_id?.isType("/obj/item/card/id/away/hotel"), "the hotel ID is worn");
  const old = become("/obj/effect/mob_spawn/human/oldsec");
  assert.ok(old.t.contents.some((c: any) => c.isType("/obj/structure/showcase/machinery/oldpod/used")), "the old pod");

  // Swarmer shells are in the spawners menu too
  world.spawn("/obj/effect/mob_spawn/swarmer", spot());
  assert.ok([...mobSpawners().keys()].some((k) => k.toLowerCase().includes("swarmer")), "swarmer shells listed");
});

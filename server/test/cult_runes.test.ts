// runes.dm and ritual.dm: scribing with the ritual dagger, each rune's own invoke(), the silicons' view of runes, and
// the Apocalypse rune's visions
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("cult runes", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { game } = await import("../src/game/hooks");
  const { mindOf } = await import("../src/game/mind");
  const { prompts } = await import("../src/game/input");
  const { CultTeam, addCultist } = await import("../src/game/antag/cult");
  const R = await import("../src/game/antag/cult_runes");
  const { BloodMagic } = await import("../src/game/antag/cult_magic");
  const { actionsOf } = await import("../src/game/action");
  const { seesHud, HudType } = await import("../src/game/huds");
  const { SSticker } = await import("../src/game/ticker");
  const { ExtendedMode } = await import("../src/game/gamemodes/extended");
  await bootGame();
  SSticker.mode = new ExtendedMode();
  SSticker.phase = "playing" as any;
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && free(t) && [1, 2, 3, 4, 5, 6].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const { defaultPreferences } = await import("../src/net/player");
  const chats = new Map<any, string[]>();
  const players: any[] = [];
  const person = (dx: number, name: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", at(dx));
    h.realName = h.name = name;
    h.gender = "male";
    const log: string[] = [];
    chats.set(h, log);
    const base: any = { mob: h, toChat: (m: string) => log.push(m), userkey: name.toLowerCase().replace(/ /g, ""), prefs: defaultPreferences("stub"), isAfk: () => false };
    const p: any = new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => {}) });
    h.client = p;
    h.toChat = (m: string) => log.push(m);
    h.doAfter = async () => true;
    h.doMob = async () => true;
    mindOf(h).assignedRole = "Assistant";
    players.push(p);
    (world.players as Set<any>).add(p);
    return h;
  };
  const heard = (m: any, text: string) => chats.get(m)!.some((x) => x.includes(text));
  const clear = (dx: number) => {
    for (const r of at(dx).contents.filter((c: any) => c instanceof R.Rune)) r.qdel();
  };
  const a = person(0, "Abe Acolyte");
  const b = person(1, "Bea Acolyte");
  const c = person(2, "Cal Acolyte");
  const crew = person(3, "Dee Crew");
  const team = new CultTeam();
  for (const m of [a, b, c]) assert.ok(addCultist(mindOf(m), false, false, team));

  // The dagger scribes the rune picked by its cultist name, and tells what it does
  const dagger = world.spawn<any>("/obj/item/melee/cultblade/dagger", here);
  a.putInHands(dagger);
  let chosen = "Offer";
  prompts.choose = async (_u, _t, options) => (options.includes(chosen) ? chosen : null);
  await dagger.scribeRune(a);
  const offer = here.contents.find((x: any) => x instanceof R.ConvertRune);
  assert.ok(offer, "an offer rune");
  assert.equal(offer.color, "#FFFFFF");
  assert.ok(heard(a, "The offer rune offers a noncultist above it to Nar'Sie, either converting them or sacrificing them."));
  assert.ok(offer.examine(a).some((l: string) => l.includes("<b>Required Acolytes:</b> 2 for conversion, 3 for living sacrifices and sacrifice targets.")));
  await dagger.scribeRune(a);
  assert.ok(heard(a, "There is already a rune here."));
  // A crewman can't make sense of it
  dagger.attackSelf(crew);
  assert.ok(heard(crew, "is covered in unintelligible shapes and markings."));
  offer.attackHand(crew);
  assert.ok(heard(crew, "You aren't able to understand the words of"));

  // Teleport runes take a keyword, and are listed by it and their area
  chosen = "Teleport";
  prompts.text = async () => "alpha";
  a.forceMove(at(5));
  dagger.forceMove(a);
  await dagger.scribeRune(a);
  const tele = at(5).contents.find((x: any) => x instanceof R.TeleportRune);
  assert.ok(tele, "a teleport rune");
  assert.equal(tele.keyword, "alpha");
  assert.equal(tele.listkey, `alpha ${here.area.name}`);
  assert.ok(tele.examine(a).some((l: string) => l === "<b>Keyword:</b> alpha"));
  assert.ok(R.teleportDestinations(null).has(`alpha ${here.area.name}`));
  // Silicons only see blood
  const borg = world.spawn<any>("/mob/living/silicon/robot", at(6));
  assert.equal(game.viewerAppearance(borg, tele, tele.appearance()).icon, "icons/effects/blood");
  assert.notEqual(game.viewerAppearance(a, tele, tele.appearance()).icon, "icons/effects/blood");
  borg.qdel();
  tele.qdel();
  a.forceMove(at(0));

  // A malformed rune only hurts
  const bad = world.spawn<any>("/obj/effect/rune/malformed", at(4));
  const before = a.getBruteLoss();
  bad.invoke([a]);
  assert.equal(a.getBruteLoss() - before, 30);
  assert.ok(bad.destroyed);

  // Empower prepares the invoker's blood magic
  const empower = world.spawn<any>("/obj/effect/rune/empower", at(4));
  const bm: any = actionsOf(a).find((x: any) => x instanceof BloodMagic);
  let prepared = 0;
  bm.activate = () => prepared++;
  empower.invoke([a]);
  assert.equal(prepared, 1);
  empower.qdel();

  // Revive: the cult's first revive is free
  const revive = world.spawn<any>("/obj/effect/rune/raise_dead", at(4));
  assert.ok(revive.examine(a).some((l: string) => l === "<b>Revives Remaining:</b> 3"));
  await revive.invoke([a]);
  assert.ok(heard(a, "There are no dead cultists on the rune!"));
  revive.qdel();

  // Barrier: up, a timer for cultists to read, and the shimmer
  const wall = world.spawn<any>("/obj/effect/rune/wall", at(4));
  wall.invoke([a]);
  assert.ok(wall.density && wall.blockSuperconductivity());
  assert.ok(wall.examine(a).some((l: string) => /hardened into a barrier that will last (5 minutes|4 minutes)/.test(l)));
  assert.ok(wall.buildOverlays().some((o: any) => o.state === "barriershimmer"));
  assert.ok(heard(a, "You channel your life energy into"));
  wall.invoke([a]);
  assert.ok(!wall.density && !wall.buildOverlays().length);
  wall.qdel();

  // Summon: the chosen cultist, from anywhere on the station
  const summon = world.spawn<any>("/obj/effect/rune/summon", at(1));
  c.forceMove(at(6));
  chosen = "Cal Acolyte";
  await summon.invoke([a, b]);
  assert.equal(c.getTurf(), at(1), "summoned");
  assert.ok(summon.destroyed, "and the rune is spent");

  // A shade invokes runes; an angelic construct purges them
  const shade = world.spawn<any>("/mob/living/simple_animal/shade", at(5));
  shade.toChat = () => {};
  const wall2 = world.spawn<any>("/obj/effect/rune/wall", at(4));
  shade.unarmedAttack(wall2, true);
  assert.ok(!wall2.density, "a cultless shade can't read it");
  shade.client = new Proxy({ mob: shade, prefs: defaultPreferences("stub"), isAfk: () => false }, { get: (t: any, k) => (k in t ? t[k] : () => {}) });
  assert.ok(addCultist(mindOf(shade), false, false, team));
  shade.unarmedAttack(wall2, true);
  assert.ok(wall2.density, "a cult shade raises it");
  const angel = world.spawn<any>("/mob/living/simple_animal/hostile/construct/wraith/angelic", at(5));
  angel.toChat = () => {};
  angel.unarmedAttack(wall2, true);
  assert.ok(wall2.destroyed, "purged");
  shade.qdel();
  angel.qdel();

  // A null rod erases a rune
  const rod = world.spawn<any>("/obj/item/nullrod", at(5));
  const doomed = world.spawn<any>("/obj/effect/rune/empower", at(4));
  doomed.attackBy(rod, crew);
  assert.ok(doomed.destroyed && heard(crew, "You disrupt the magic of"));

  // Spirit Realm: you have to stand on it
  const manifest = world.spawn<any>("/obj/effect/rune/manifest", at(4));
  assert.deepEqual(manifest.canInvoke(a), []);
  assert.ok(heard(a, "You must be standing on"));
  manifest.qdel();

  // Nar'Sie can only be scribed once the sacrifice is done
  team.setupObjectives();
  chosen = "Nar'Sie";
  clear(0);
  await dagger.scribeRune(a);
  assert.ok(heard(a, "The sacrifice is not complete. The portal would lack the power to open if you tried!"));

  // Apocalypse: a summoning site burns out, and the crew see horrors
  const summonObjective = team.summonObjective()!;
  summonObjective.summonSpots.length = 0;
  summonObjective.summonSpots.push(here.area, { name: "Elsewhere" } as any);
  crew.forceMove(at(6));
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/hud/security", at(6));
  crew.client.prefs = { ...defaultPreferences("stub"), usesGlassesColour: false };
  crew.equipToSlot(glasses, "glasses", true);
  const apoc = world.spawn<any>("/obj/effect/rune/apocalypse", at(4));
  const vision = (v: any) => {
    const ap = game.viewerAppearance(v, a, a.appearance());
    return ap.state === "cultist" || (ap.overlays ?? []).some((o: any) => o.state === "cultist");
  };
  apoc.invoke([a, b, c]);
  assert.ok(apoc.destroyed);
  assert.ok(!summonObjective.summonSpots.includes(here.area), "the site is gone");
  assert.ok(heard(b, `An Apocalypse Rune was invoked in the ${here.area.name}, it is no longer available as a summoning site!`));
  assert.ok(vision(crew), "the crew see a cultist");
  assert.ok(!vision(b), "the cult sees itself");
  assert.ok(!seesHud(crew, HudType.Security), "the security HUD fails");

  for (const p of players) (world.players as Set<any>).delete(p);
});

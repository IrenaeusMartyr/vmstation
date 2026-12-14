// The featurefix ledger's server-side fixes (docs/featurefix-ledger.md)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("featurefix", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();

  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.area.type.includes("hallway") && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      here = t;
      break;
    }
  }
  assert.ok(here);

  // Worn sprites: the head, like most slots, draws the icon_state (the captain's hat's item_state "that" isn't in
  // head.dmi); gloves draw the item_state
  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const hat = world.spawn<any>("/obj/item/clothing/head/caphat", here);
  assert.ok(H.equipToSlot(hat, "head", true));
  const gloves = world.spawn<any>("/obj/item/clothing/gloves/color/yellow", here);
  assert.ok(H.equipToSlot(gloves, "gloves", true));
  const overlays = H.buildOverlays();
  assert.ok(overlays.some((o: any) => String(o.icon).includes("icons/mob/head") && o.state === "captain"));
  assert.ok(!overlays.some((o: any) => String(o.icon).includes("icons/mob/head") && o.state === "that"));
  assert.ok(overlays.some((o: any) => String(o.icon).includes("icons/mob/hands") && o.state === (gloves.itemState || gloves.iconState)));

  // Storage: any item in an open bag can be taken from the hud, not only the last
  {
    const { hudAction } = await import("../src/game/hud");
    const bag = world.spawn<any>("/obj/item/storage/backpack", here);
    const things = ["/obj/item/pen", "/obj/item/paper", "/obj/item/crowbar"].map((t) => world.spawn<any>(t, here));
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    assert.ok(M.equipToSlot(bag, "back", true));
    for (const t of things) assert.ok(bag.storageInsert(t, M, true) !== false && t.loc === bag, `inserted ${t.type}`);
    bag.openStorage(M, true);
    const view = M.storageView();
    assert.equal(view.items.length, 3);
    const p: any = new Proxy({ mob: M }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    M.client = p;
    hudAction(p, { action: "storage", act: "take", id: view.items[0].id });
    assert.ok(M.held.includes(things[0]), "took the first item");
    M.client = null;
  }

  // Pushing a wall with an empty hand: the message and genhit.ogg (walls.dm attack_hand)
  {
    const wall = [...world.level(world.stationZ)!.turfs].find((t: any) => t?.isType("/turf/closed/wall") && !t.isType("/turf/closed/wall/r_wall"))!;
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    M.toChat = (m: string) => said.push(m);
    const played: string[] = [];
    const orig = world.playSound.bind(world);
    world.playSound = ((src: any, file: string, ...rest: any[]) => {
      played.push(file);
      return (orig as any)(src, file, ...rest);
    }) as any;
    wall.attackHand(M);
    world.playSound = orig as any;
    assert.ok(said.some((m) => m.includes("You push the wall but nothing happens")));
    assert.ok(played.includes("sound/weapons/genhit.ogg"));
  }

  // Prison tofu: bland, not GROSS, so eating it brings no disgust and no vomiting
  {
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    M.toChat = () => {};
    const tofu = world.spawn<any>("/obj/item/reagent_containers/food/snacks/tofu/prison", here);
    assert.equal(tofu.foodtype, 0);
    tofu.checkLiked(1, M);
    assert.equal(M.disgust, 0);
  }
  // Emagging a locked locker through the click chain scrambles its lock open for good
  {
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    M.toChat = (m: string) => said.push(m);
    const locker = world.spawn<any>("/obj/structure/closet/secure_closet/captains", here);
    assert.ok(locker.locked && locker.secure);
    const emag = world.spawn<any>("/obj/item/card/emag", here);
    assert.ok(M.putInActiveHand(emag));
    M.client = new Proxy({ mob: M }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    emag.meleeAttackChain(M, locker, {});
    M.client = null;
    assert.ok(locker.broken && !locker.locked, "the lock broke open");
    assert.ok(said.some((m) => m.includes("You scramble")), said.join("|"));
    assert.ok(locker.open(M), "and it opens");
  }

  // Cables can be laid on a catwalk over space: the catwalk hands the coil to the turf
  {
    const lvl = world.loadSpaceLevel("catwalk test", "space", 20, 20, []);
    const T: any = world.turfAt(10, 10, lvl.z);
    const nextTo: any = world.turfAt(9, 10, lvl.z);
    nextTo.placeOnTop("/turf/open/floor/plating");
    const walk = world.spawn<any>("/obj/structure/lattice/catwalk", T);
    const M = world.spawn<any>("/mob/living/carbon/human", nextTo);
    M.toChat = () => {};
    const coil = world.spawn<any>("/obj/item/stack/cable_coil", nextTo, { amount: 5 });
    assert.ok(M.putInActiveHand(coil));
    coil.meleeAttackChain(M, walk, {});
    assert.ok(T.contents.some((c: any) => c.isType("/obj/structure/cable")), "a cable on the catwalk");
    assert.equal(coil.amount, 4);
  }

  // A cloned lizard keeps its eye colour: the pod takes the eyes out and puts them back, and they bring the clone's colour
  {
    const { getDNA } = await import("../src/game/genetics/dna");
    const lizard = world.spawn<any>("/mob/living/carbon/human", here);
    lizard.setSpecies("lizard");
    lizard.eyeColor = "#ff8800";
    const D = getDNA(lizard);
    D.uniIdentity = D.generateUniIdentity();
    const pod = world.spawn<any>("/obj/machinery/clonepod", here);
    pod.stat = 0;
    pod.growClone("Lizard Clone", D.uniIdentity, new Map(), null, 0, "lizard", { ...lizard.features }, [], new Map(), null, [], true);
    const clone: any = pod.occupant;
    assert.ok(clone);
    let ticks = 0;
    while (pod.occupant && ticks++ < 300) pod.process(2);
    assert.equal(pod.occupant, null, "grown");
    assert.equal(clone.eyeColor, "#ff8800", "the clone's eyes keep the lizard's colour");
  }

  // A ban on the address shows on the sign-in page too, with its expiry, for a key that isn't itself banned
  {
    const { db } = await import("../src/database/db");
    const { game } = await import("../src/game/hooks");
    await import("../src/game/index");
    const expires = Date.now() + 3_600_000;
    await db.addBan({ kind: "server", role: "Server", reason: "griefing", ckey: "someoneelse", ip: "10.9.8.7", aCkey: "anadmin", expires, roundId: 1 });
    const info = await game.banInfo("innocentkey", "10.9.8.7");
    assert.equal(info?.reason, "griefing");
    assert.equal(info?.expires, expires);
    assert.equal(await game.banInfo("innocentkey", "10.0.0.1"), null);
  }

  // Economy and shuttle logs: every balance change, and every shuttle sent somewhere and moved
  {
    const { recent } = await import("../src/log");
    const { openAccount } = await import("../src/game/economy");
    const acc = openAccount("Log Tester", "Assistant");
    acc.adjustMoney(-5);
    assert.ok(recent.some((l) => l.category === "ECONOMY" && l.msg.startsWith(`Log Tester (#${acc.id}) -5cr`)));
    const { SSshuttle } = await import("../src/game/shuttle/emergency");
    const S: any = SSshuttle.getShuttle("supply");
    assert.ok(S, "the cargo shuttle");
    const target = S.currentDock === "supply_away" ? "supply_home" : "supply_away";
    const before = recent.length;
    S.request(target);
    assert.ok(recent.slice(before).some((l) => l.category === "SHUTTLE" && l.msg.includes(`sent ${S.name}`)), "the call is logged");
  }

  // A human's hand on an airlock opens it: the AI's airlock window isn't theirs to open, so the door gets the click
  {
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    M.client = new Proxy({ mob: M }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    const free = [1, 2, 4, 8].map((d) => here.getStep(d)).find((T: any) => T && !T.density && !T.contents.some((c: any) => c.density));
    const door = world.spawn<any>("/obj/machinery/door/airlock", free);
    assert.ok(door.density);
    door.attackHand(M);
    M.client = null;
    assert.ok(door.operating || !door.density, "the airlock opens");
  }

  // Lockers: a hand unlocks a locked locker for someone whose ID has the access; alt-click locks it again
  {
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    M.toChat = () => {};
    const locker = world.spawn<any>("/obj/structure/closet/secure_closet/captains", here);
    assert.ok(locker.locked);
    locker.attackHand(M);
    assert.ok(locker.locked && !locker.opened, "no ID, no unlocking");
    const id = world.spawn<any>("/obj/item/card/id/captains_spare", here);
    assert.ok(M.equipToSlot(id, "wear_id", true));
    locker.attackHand(M);
    assert.ok(!locker.locked && !locker.opened, "unlocked, still shut");
    locker.altClick(M);
    assert.ok(locker.locked, "alt-click locks it");
  }

  // Insulationism gives the chaplain the true insuls
  {
    const { religion } = await import("../src/game/religion/religion");
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    M.toChat = () => {};
    const bible = world.spawn<any>("/obj/item/storage/book/bible", here);
    assert.ok(M.putInActiveHand(bible));
    const before = religion.bibleIconState;
    religion.bibleIconState = null;
    bible.setIcon(M, 16);
    const gloves = M.slots.gloves;
    assert.ok(gloves?.type === "/obj/item/clothing/gloves/color/yellow" && gloves.siemensCoefficient === 0, "real insuls");
    religion.bibleIconState = before;
  }

  // The brain damaged get past the IC word filter
  {
    const { icFilter } = await import("../src/game/ic_filter");
    const { livingSay } = await import("../src/game/speech");
    const before = icFilter.regex;
    icFilter.regex = /\b(bannedword)\b/i;
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    M.toChat = (m: string) => said.push(m);
    M.client = new Proxy({ mob: M }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    livingSay(M, "a bannedword here");
    assert.ok(said.some((m) => m.includes("prohibited in IC chat")), "filtered when healthy");
    said.length = 0;
    M.adjustOrganLoss("brain", 39);
    livingSay(M, "a bannedword here");
    assert.ok(said.some((m) => m.includes("prohibited in IC chat")), "still filtered below 40 brain damage");
    said.length = 0;
    M.adjustOrganLoss("brain", 1);
    livingSay(M, "a bannedword here");
    assert.ok(!said.some((m) => m.includes("prohibited in IC chat")), "not filtered with brain damage");
    M.client = null;
    icFilter.regex = before;
  }

  // Windows join up: every fulltile window beside another one draws joined corners, the spawner-made ones included
  {
    const { adjacencies } = await import("../src/game/smoothing");
    const wins: any[] = [];
    for (const t of world.level(world.stationZ)!.turfs) if (t) for (const c of t.contents) if ((c as any).isType("/obj/structure/window") && (c as any).fulltile && (c as any).smooth) wins.push(c);
    assert.ok(wins.length > 100);
    const unjoined = wins.filter((w) => adjacencies(w) && (w.smoothCorners ?? []).every((o: any) => o.state.endsWith("-i")));
    assert.equal(unjoined.length, 0, unjoined.slice(0, 3).map((w) => `${w.x},${w.y}`).join(" "));
  }

  // Hotel staff: the staff sleeper's crew wake with the hotel's ID and can open every staff door, powered and unbolted
  {
    const lvl = world.loadSpaceLevel("hotel test", "space", 120, 120, [["RandomRuins/SpaceRuins/spacehotel.json", 5, 5]]);
    const all = (path: string) => lvl.turfs.flatMap((t: any) => (t ? t.contents.filter((c: any) => c.isType(path)) : []));
    const sleeper: any = all("/obj/effect/mob_spawn/human/hotel_staff").find((s: any) => s.type === "/obj/effect/mob_spawn/human/hotel_staff");
    assert.ok(sleeper, "the hotel has a staff sleeper");
    const t = sleeper.getTurf();
    sleeper.create(null);
    const staff: any = t.contents.find((c: any) => c.isType("/mob/living/carbon/human"));
    assert.ok(staff?.slots.wear_id?.isType("/obj/item/card/id/away/hotel"), "staff wear the staff ID");
    const doors: any[] = all("/obj/machinery/door/airlock");
    // text2num reads a mapper's "200,201" as 200
    assert.deepEqual(doors.find((d) => d.reqAccessTxt === "200,201")?.reqAccess, [200]);
    for (const d of doors) {
      assert.ok(!d.locked, `${d.name} isn't bolted`);
      if (d.reqAccessTxt === "203") continue;
      assert.ok(d.checkAccess(staff.slots.wear_id), `${d.name} opens for staff`);
      assert.ok(d.hasPower(), `${d.name} is powered`);
    }
    // and it stays powered: the SMES and solars keep the APCs up for a while
    const { SSmachines } = await import("../src/controllers/subsystems");
    for (let i = 0; i < 300; i++) SSmachines.fire();
    const smes: any = all("/obj/machinery/power/smes")[0];
    assert.ok(smes.charge > 0 && smes.outputting, "the hotel SMES still outputs");
    assert.ok(doors.every((d) => d.hasPower()), "every hotel door is still powered");
  }
  // The captain's fountain pen reskins once on alt-click, and its description names the skin
  {
    const { prompts } = await import("../src/game/input");
    const C = world.spawn<any>("/mob/living/carbon/human", here);
    C.toChat = () => {};
    const pen = world.spawn<any>("/obj/item/pen/fountain/captain", here);
    assert.ok(C.putInActiveHand(pen));
    const realChoose = prompts.choose;
    prompts.choose = (async () => "Rosewood") as any;
    await pen.reskinObj(C);
    prompts.choose = realChoose;
    assert.equal(pen.iconState, "pen-fountain-r");
    assert.equal(pen.currentSkin, "Rosewood");
    assert.equal(pen.desc, "It's an expensive Rosewood fountain pen. The nib is quite sharp.");
  }
  // Rock draws from its smoothing sheet (smooth_icon), four pixels down and left, joined to the rock around it
  {
    let rock: any = null;
    for (let z = 1; z < 20 && !rock; z++) {
      const L = world.level(z);
      if (!L) continue;
      for (const t of L.turfs as any) {
        if (!t?.isType("/turf/closed/mineral/volcanic") && !t?.isType("/turf/closed/mineral/random/volcanic")) continue;
        if ([1, 2, 4, 8].every((d) => t.getStep(d)?.isType("/turf/closed/mineral"))) { rock = t; break; }
      }
    }
    assert.ok(rock, "a rock with rock all round");
    assert.equal(rock.icon, "icons/turf/smoothrocks");
    assert.equal(rock.pixelX, -4);
    assert.equal(rock.pixelY, -4);
    assert.deepEqual(rock.canSmoothWith, ["/turf/closed/mineral", "/turf/closed/indestructible"]);
    const corners = rock.buildOverlays();
    assert.ok(corners.length === 4 && corners.every((o: any) => o.icon === "icons/turf/smoothrocks" && /^[1-4]-(f|n|s|e|w|ne|nw|se|sw)$/.test(o.state)), JSON.stringify(corners));
  }
  // The blind examine by touch: next to it with a free hand, a search, then a help-intent touch, then the examine
  {
    const B = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    B.toChat = (m: string) => said.push(m);
    B.eyeBlind = 10;
    assert.ok(B.isBlind());
    const far = world.spawn<any>("/obj/item/crowbar", world.turfAt(here.x + 3, here.y, here.z));
    B.examinate(far);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(said.includes("<span class='warning'>Something is there, but you can't see it!</span>"), "out of reach");
    const pen = world.spawn<any>("/obj/item/pen", here);
    const held = world.spawn<any>("/obj/item/paper", here);
    assert.ok(B.putInActiveHand(held));
    said.length = 0;
    B.examinate(pen);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(said.includes("<span class='warning'>Your hands are too full to examine this!</span>"));
    // What's in the hand can be felt
    said.length = 0;
    B.intent = "harm";
    B.examinate(held);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(said.includes("<span class='notice'>You start feeling around for something...</span>"));
    for (let i = 0; i < 60 && !said.some((m) => m.includes("class='examine'")); i++) {
      await new Promise((r) => setTimeout(r, 100));
      for (const m of [...world.doAfters]) m.tickDoAfters(Date.now());
    }
    assert.ok(said.some((m) => m.includes("class='examine'") && m.includes("paper")), "felt, then examined");
    assert.equal(B.intent, "harm", "back to the intent it had");
  }
  // Master chef: cooking a master recipe marks the mind, and the fryer then takes what its blacklist keeps out
  {
    const { Mind } = await import("../src/game/mind");
    const { Trait } = await import("../src/engine/traits");
    const cook = world.spawn<any>("/mob/living/carbon/human", here);
    cook.mind = new Mind("cook");
    const said: string[] = [];
    cook.toChat = (m: string) => said.push(m);
    const fryer = world.spawn<any>("/obj/machinery/deepfryer", here.getStep(4) ?? here);
    const crowbar = world.spawn<any>("/obj/item/crowbar", here);
    assert.ok(cook.putInActiveHand(crowbar));
    await fryer.attackBy(crowbar, cook);
    assert.equal(crowbar.loc, cook, "no frying tools for an ordinary cook");
    world.events.emit("crafted", cook, { type: "/datum/crafting_recipe/food/stew", name: "Stew" }, null);
    assert.ok(cook.mind.traits.has(Trait.MasterChef));
    assert.ok(said.some((m) => m.includes("You have mastered cooking!")));
    await fryer.attackBy(crowbar, cook);
    assert.ok(fryer.frying, "the master chef fries a crowbar");
    world.events.emit("crafted", cook, { type: "/datum/crafting_recipe/food/stew", name: "Stew" }, null);
    assert.equal(said.filter((m) => m.includes("mastered")).length, 1, "told once");
  }
  // CentCom's interns (the newer /tg/station's), spawnable from the admin outfit list
  {
    const { equipOutfit } = await import("../src/game/jobs");
    const intern = world.spawn<any>("/mob/living/carbon/human", here);
    equipOutfit(intern, "/datum/outfit/centcom/centcom_intern");
    assert.equal(intern.slots.wear_id?.assignment, "CentCom Intern");
    assert.ok(intern.held.some((I: any) => I?.isType("/obj/item/gun/ballistic/rifle/boltaction")), "the rifle");
    assert.ok(intern.slots.wear_id.access.includes(101) && !intern.slots.wear_id.access.includes(19), "CentCom, no bridge");
    const head = world.spawn<any>("/mob/living/carbon/human", here);
    equipOutfit(head, "/datum/outfit/centcom/centcom_intern/leader/unarmed");
    assert.equal(head.slots.wear_id?.assignment, "CentCom Head Intern");
    assert.ok(head.slots.wear_id.access.includes(12) && !head.slots.wear_id.access.includes(20), "maintenance, but not the captain's office");
    assert.ok(head.slots.belt?.isType("/obj/item/melee/baton") && !head.slots.s_store, "keeps the baton, not the rifle");
  }
  // Ash walkers (tg#49316): eggs in a breakable shell, one hatch per key, no mechs, and the nest remakes its own dead
  {
    const { AshWalkerAntag } = await import("../src/game/ghost_roles");
    const { mindOf } = await import("../src/game/mind");
    const { Trait } = await import("../src/engine/traits");
    const spot = here.getStep(8) ?? here;
    const nest = world.spawn<any>("/obj/structure/lavaland/ash_walker", spot);
    const egg = world.spawn<any>("/obj/effect/mob_spawn/human/ash_walker", here);
    egg.team = nest.team;
    const shell = egg.loc;
    assert.ok(shell?.isType("/obj/structure/ash_walker_eggshell"), "the egg sits in its shell");
    assert.equal(shell.egg, egg);
    assert.equal(egg.anchored, true);
    nest.team.playersSpawned.add("hatched");
    const said: string[] = [];
    const ghostlike = { ckey: "hatched", toChat: (m: string) => said.push(m) };
    assert.equal(egg.allowSpawn(ghostlike), false);
    assert.ok(said.some((m) => m.includes("You have exhausted your usefulness to the Necropolis")));
    assert.equal(egg.allowSpawn({ ckey: "fresh", toChat() {} }), true);
    const lizard = world.spawn<any>("/mob/living/carbon/human", here);
    lizard.ckey = "fresh";
    egg.special(lizard, null);
    assert.ok(nest.team.playersSpawned.has("fresh"));
    assert.ok(lizard.hasTrait(Trait.Primitive));
    assert.ok(shell.destroyed && egg.destroyed, "the shell is gone with the egg");
    const mech = world.spawn<any>("/obj/mecha/working/ripley", here);
    const lizardSaid: string[] = [];
    lizard.toChat = (m: string) => lizardSaid.push(m);
    await mech.mouseDrop(lizard, lizard);
    assert.ok(lizardSaid.some((m) => m.includes("The knowledge to use this device eludes you!")));
    assert.ok(!mech.occupant);
    // Breaking a shell with an egg in it gibs the yolk and wastes the egg
    const egg2 = world.spawn<any>("/obj/effect/mob_spawn/human/ash_walker", here);
    const shell2 = egg2.loc;
    shell2.qdel();
    assert.ok(egg2.destroyed);
    // A dead ash walker with a ghost goes back to the nest and comes out again with its mind and name
    const fallen = world.spawn<any>("/mob/living/carbon/human", nest.getStep?.(4) ?? here.getStep(4) ?? here);
    fallen.forceMove(spot.getStep(4) ?? here);
    const mind = mindOf(fallen);
    mind.addAntagDatum(new AshWalkerAntag(), nest.team);
    fallen.realName = fallen.name = "Sees-The-Nest";
    fallen.death();
    const ghost = world.spawn<any>("/mob/dead/observer", here);
    ghost.body = fallen;
    ghost.canReenter = true;
    const ghostSaid: string[] = [];
    ghost.toChat = (m: string) => ghostSaid.push(m);
    nest.consume();
    assert.ok(fallen.destroyed, "absorbed");
    assert.ok(ghostSaid.some((m) => m.includes("Your body has been returned to the nest")));
    nest.remakeWalker(mind, "Sees-The-Nest");
    assert.ok(mind.current && mind.current !== fallen && mind.current.realName === "Sees-The-Nest");
    assert.ok(mind.hasAntagDatum(AshWalkerAntag));
    // A cyborg is pulled apart for nothing
    const borg = world.spawn<any>("/mob/living/silicon/robot", spot.getStep(4) ?? here);
    borg.death();
    const meat = nest.meatCounter;
    nest.consume();
    assert.ok(borg.destroyed);
    assert.equal(nest.meatCounter, meat);
  }
});

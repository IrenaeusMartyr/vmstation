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

  // Storage: any item in an open bag can be taken from the hud, not only the last. The client clicks it as an atom
  {
    const { hudAction } = await import("../src/game/hud");
    const { clickOn } = await import("../src/game/click");
    const click = { button: "left" as const, shift: false, ctrl: false, alt: false, px: 16, py: 16 };
    const bag = world.spawn<any>("/obj/item/storage/backpack", here);
    const things = ["/obj/item/pen", "/obj/item/paper", "/obj/item/crowbar"].map((t) => world.spawn<any>(t, here));
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    assert.ok(M.equipToSlot(bag, "back", true));
    for (const t of things) assert.ok(bag.storageInsert(t, M, true) !== false && t.loc === bag, `inserted ${t.type}`);
    bag.openStorage(M, true);
    const view = M.storageView();
    assert.equal(view.items.length, 3);
    const p: any = new Proxy({ mob: M, clickIntercept: null }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
    M.client = p;
    clickOn(M, world.get(view.items[0].id)!, click);
    assert.ok(M.held.includes(things[0]), "took the first item");
    // An empty box puts it back, at the end
    hudAction(p, { action: "storage", act: "insert" });
    assert.equal(things[0].loc, bag);
    assert.deepEqual(M.storageView().items.map((i: any) => i.id), [things[1], things[2], things[0]].map((t) => t.id));
    // With your hands cuffed nothing comes out
    M.nextClick = 0;
    const cuffs = world.spawn<any>("/obj/item/restraints/handcuffs", M);
    M.handcuffed = cuffs;
    clickOn(M, things[1], click);
    assert.equal(things[1].loc, bag);
    M.handcuffed = null;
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
    await emag.meleeAttackChain(M, locker, {});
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
    await db.addBan({ kind: "server", role: "Server", reason: "griefing", userkey: "someoneelse", ip: "10.9.8.7", aUserkey: "anadmin", expires, roundId: 1 });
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

  // Only the stupid (TRAIT_DUMB) get past the IC word filter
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
    M.adjustOrganLoss("brain", 150);
    livingSay(M, "a bannedword here");
    assert.ok(said.some((m) => m.includes("prohibited in IC chat")), "brain damage alone doesn't skip it");
    said.length = 0;
    M.traits.add((await import("../src/engine/traits")).Trait.Dumb, "test");
    livingSay(M, "a bannedword here");
    assert.ok(!said.some((m) => m.includes("prohibited in IC chat")), "not filtered with TRAIT_DUMB");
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
    const corners = rock.smoothCorners ?? [];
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
    assert.ok(!cook.mind.traits.has(Trait.MasterChef), "the stew doesn't count");
    world.events.emit("crafted", cook, { type: "/datum/crafting_recipe/food/superbiteburger", name: "Super Bite Burger" }, null);
    assert.ok(cook.mind.traits.has(Trait.MasterChef));
    assert.ok(said.some((m) => m.includes("You have mastered cooking!")));
    await fryer.attackBy(crowbar, cook);
    assert.ok(fryer.frying, "the master chef fries a crowbar");
    world.events.emit("crafted", cook, { type: "/datum/crafting_recipe/food/superbiteburger", name: "Super Bite Burger" }, null);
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
    const ghostlike = { userkey: "hatched", toChat: (m: string) => said.push(m) };
    assert.equal(egg.allowSpawn(ghostlike), false);
    assert.ok(said.some((m) => m.includes("You have exhausted your usefulness to the Necropolis")));
    assert.equal(egg.allowSpawn({ userkey: "fresh", toChat() {} }), true);
    const lizard = world.spawn<any>("/mob/living/carbon/human", here);
    lizard.userkey = "fresh";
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
  // Item action buttons from actions_types: the welding mask's toggle flips the visor (and the tint with it), the welding
  // hard hat gets its light and screen buttons, science goggles switch the research scanner on
  {
    const W = world.spawn<any>("/mob/living/carbon/human", here);
    const mask = world.spawn<any>("/obj/item/clothing/mask/gas/welding", here);
    W.putInActiveHand(mask);
    assert.deepEqual(W.actions.map((a: any) => a.name), ["Toggle welding mask"], "the button shows in hand too");
    assert.ok(W.equipToSlot(mask, "wear_mask"));
    assert.equal(W.actions.length, 1, "one button, moved to the mask slot");
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(W.screens.has("tint"), "the welding tint");
    W.actions[0].use(W);
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(mask.up && mask.tint === 0 && !W.screens.has("tint"), "visor up");
    mask.attackSelf(W);
    assert.ok(!mask.up && mask.tint === 2, "and down again from the hand");
    W.unequip(mask, true);
    assert.equal(W.actions.length, 0, "gone when taken off");
    const hat = world.spawn<any>("/obj/item/clothing/head/hardhat/weldhat", here);
    W.putInActiveHand(hat);
    W.equipToSlot(hat, "head");
    assert.deepEqual(W.actions.map((a: any) => a.name), ["Toggle Helmet Light", "Toggle Welding Screen"]);
    W.actions[1].use(W);
    assert.ok(hat.up, "the welding screen flips");
    W.actions[0].use(W);
    assert.ok(hat.on, "the light comes on");
    W.unequip(hat, true);
    const sci = world.spawn<any>("/obj/item/clothing/glasses/science", here);
    W.putInActiveHand(sci);
    assert.equal(W.actions.length, 0, "the research scanner only from the eyes");
    W.equipToSlot(sci, "glasses");
    const said: string[] = [];
    W.toChat = (m: string) => said.push(m);
    W.actions[0].use(W);
    assert.equal(W.researchScanner, 1);
    const wrench = world.spawn<any>("/obj/item/wrench", here);
    assert.ok(wrench.examine(W).some((l: string) => l.includes("Research prospects:") && l.includes("Extractable materials:")));
    W.unequip(sci, true);
    assert.equal(W.researchScanner, 0, "off with the goggles");
    assert.ok(!wrench.examine(W).some((l: string) => l.includes("Research prospects:")));
    // Classes with buttons of their own don't get a second one
    const tank = world.spawn<any>("/obj/item/tank/internals/oxygen", here);
    W.putInActiveHand(tank);
    assert.equal(W.actions.filter((a: any) => a.name === "Set Internals").length, 1);
  }
  // Chaplain sects: the high priest picks a sect at the Altar of the Gods with their bible, the altar takes its look,
  // sacrifices earn favor, rites spend it, and the bible's blessing becomes the sect's
  {
    const { religiousSect, AltarOfGods } = (await import("../src/game/religion/sects")) as any;
    const { mindOf } = await import("../src/game/mind");
    const ui = (await import("../src/game/ui")) as any;
    const spot = here.getStep(1) ?? here;
    const altar = world.spawn<any>("/obj/structure/altar_of_gods", spot);
    assert.ok(altar instanceof AltarOfGods && altar.iconState === "convertaltar");
    const C = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    C.toChat = (m: string) => said.push(m);
    const book = world.spawn<any>("/obj/item/storage/book/bible", here);
    C.putInActiveHand(book);
    let win: any = null;
    C.client = { prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, openWindow: (w: any) => (win = w), closeWindow() {}, queueHud() {} } as any;
    await altar.attackBy(book, C);
    assert.equal(win?.kind, "religious_tool");
    assert.deepEqual(win.data.sects.map((x: any) => x.name), ["Nanotrasen Approved God", "Mechanical God", "Pyre God", "Greedy God", "Honorbound God", "Punished God"]);
    // Only the high priest chooses
    mindOf(C).holyRole = 2;
    await altar.uiAct(C, "sect_select", { path: "/datum/religion_sect/pyre" });
    assert.equal(religiousSect.current, null);
    assert.ok(said.some((m) => m.includes("You are not the high priest")));
    mindOf(C).holyRole = 3;
    await altar.uiAct(C, "sect_select", { path: "/datum/religion_sect/pyre" });
    const sect = religiousSect.current;
    assert.equal(sect?.name, "Pyre God");
    assert.equal(altar.iconState, "convertaltar-red", "the altar shows the sect");
    assert.ok(altar.examine(C).some((l: string) => l.includes("Desired items can be used on this")));
    const data = altar.uiData(C);
    assert.equal(data.wanted, "red candles already lit");
    assert.deepEqual(data.rites.map((r: any) => r.name), ["Unmelting Protection", "Burning Offering", "Immortal Candles"]);
    // An unlit candle is refused; a lit one is 20 favor
    const candle = world.spawn<any>("/obj/item/candle", here);
    C.dropItem?.(book);
    C.putInActiveHand(candle);
    await altar.attackBy(candle, C);
    assert.equal(sect.favor, 0);
    assert.ok(!candle.destroyed);
    candle.lit = true;
    await altar.attackBy(candle, C);
    assert.equal(sect.favor, 20);
    assert.ok(candle.destroyed);
    // Immortal Candles and Unmelting Protection
    sect.setFavor(1000);
    const before = spot.contents.filter((o: any) => o.isType("/obj/item/candle/infinite")).length;
    const candles = new (sect.ritesList[2])();
    assert.ok(candles.invokeEffect(C, altar));
    assert.equal(spot.contents.filter((o: any) => o.isType("/obj/item/candle/infinite")).length - before, 5);
    const coat = world.spawn<any>("/obj/item/clothing/suit/hooded/wintercoat", spot);
    const proof = new (sect.ritesList[0])();
    proof.chosenClothing = coat;
    assert.ok(proof.invokeEffect(C, altar));
    assert.ok(coat.name.startsWith("unmelting ") && coat.maxHeatProtectionTemperature === 35000);
    assert.ok(coat.contents.every((h: any) => !h.isType("/obj/item/clothing/head") || h.maxHeatProtectionTemperature === 35000), "the hood too");
    // A pyre god's bible doesn't heal; the puritan one does, through the sect
    const P = world.spawn<any>("/mob/living/carbon/human", here);
    P.adjustBruteLoss(20);
    const hurt = P.getBruteLoss();
    assert.ok(sect.sectBless(P, C));
    assert.equal(P.getBruteLoss(), hurt);
    religiousSect.current = null;
    await altar.uiAct(C, "sect_select", { path: "/datum/religion_sect/puritanism" });
    assert.ok(religiousSect.current.sectBless(P, C));
    assert.ok(P.getBruteLoss() < hurt, "healed by the sect's blessing");
    // The mechanical god charges cyborgs
    religiousSect.current = null;
    await altar.uiAct(C, "sect_select", { path: "/datum/religion_sect/mechanical" });
    const borg = world.spawn<any>("/mob/living/silicon/robot", here);
    if (borg.cell) {
      borg.cell.charge = 0;
      assert.ok(religiousSect.current.sectBless(borg, C));
      assert.equal(borg.cell.charge, 50, "doubled only when the cyborg is the high priest");
    }
    C.client = null;
    religiousSect.current = null;
    void ui;
  }
  // The Greedy God: blessings and rites cost the chaplain's money; the vend-a-tray and the consecrated custom vendor
  {
    const { religiousSect } = (await import("../src/game/religion/sects")) as any;
    const { mindOf } = await import("../src/game/mind");
    const { Account } = await import("../src/game/economy");
    const spot = here.getStep(1) ?? here;
    const altar = world.spawn<any>("/obj/structure/altar_of_gods", spot);
    const withCard = (name: string, money: number) => {
      const M = world.spawn<any>("/mob/living/carbon/human", here);
      const said: string[] = [];
      M.toChat = (m: string) => said.push(m);
      const acc = new Account(name, "Assistant");
      acc.balance = money;
      const card = world.spawn<any>("/obj/item/card/id", here);
      card.account = acc.id;
      card.registeredName = name;
      M.equipToSlot(card, "wear_id", true);
      return { M, acc, card, said };
    };
    const chap = withCard("Greedy Chaplain", 20);
    mindOf(chap.M).holyRole = 3;
    await altar.uiAct(chap.M, "sect_select", { path: "/datum/religion_sect/greed" });
    const sect = religiousSect.current;
    assert.equal(sect?.name, "Greedy God");
    assert.equal(altar.iconState, "convertaltar-yellow");
    assert.ok(String(altar.icon).includes("icons/vm/sects/"));
    const P = world.spawn<any>("/mob/living/carbon/human", here);
    P.adjustBruteLoss(40);
    const hurt = P.getBruteLoss();
    assert.ok(sect.sectBless(P, chap.M));
    assert.equal(P.getBruteLoss(), hurt, "too poor to heal");
    assert.ok(chap.said.some((m: string) => m.includes("costs 50 credits for 30 health")));
    chap.acc.balance = 2000;
    assert.ok(sect.sectBless(P, chap.M));
    assert.ok(P.getBruteLoss() < hurt);
    assert.equal(chap.acc.balance, 1950);
    // Rites: 300 for a vend-a-tray, 1000 for the consecrated vendor
    const trayRite = new sect.ritesList[0]();
    assert.ok(trayRite.canAfford(chap.M));
    assert.ok(trayRite.invokeEffect(chap.M, altar));
    assert.equal(chap.acc.balance, 1650);
    const tray = spot.contents.find((o: any) => o.isType("/obj/structure/displaycase/forsale"));
    assert.ok(tray && tray.iconState === "laserbox_empty");
    const vendRite = new sect.ritesList[1]();
    assert.ok(vendRite.invokeEffect(chap.M, altar));
    assert.equal(chap.acc.balance, 650);
    const vendor = spot.contents.find((o: any) => o.isType("/obj/machinery/vending/custom/greed"));
    assert.ok(vendor && vendor.name.endsWith("'s Consecrated Vendor") && !vendor.anchored && vendor.panelOpen);
    assert.ok(!new sect.ritesList[1]().canAfford(chap.M), "650 won't buy another");
    // The vend-a-tray: the owner registers it with their card, opens it, puts something on it and closes it
    await tray.uiAct(chap.M, "Register");
    assert.equal(tray.paymentsAcc, chap.acc);
    await tray.attackBy(chap.card, chap.M);
    assert.ok(tray.open);
    const toy = world.spawn<any>("/obj/item/toy/crayon/red", here);
    chap.M.putInActiveHand(toy);
    await tray.attackBy(toy, chap.M);
    assert.equal(tray.showpiece, toy);
    await tray.attackBy(chap.card, chap.M);
    assert.ok(!tray.open && tray.iconState === "laserbox");
    assert.ok(tray.examine(chap.M).some((l: string) => l.includes("is for sale for 20 credits")));
    const buyer = withCard("Buyer", 100);
    buyer.M.canUseTopic = () => true;
    await tray.uiAct(buyer.M, "Buy");
    assert.equal(buyer.acc.balance, 80);
    assert.equal(chap.acc.balance, 670);
    assert.ok(buyer.M.isHolding(toy) && !tray.showpiece);
    // The custom vendor: linked to the first card that touches it, loaded with price-tagged items, paid on sale
    const tagger = world.spawn<any>("/obj/item/price_tagger", here);
    tagger.price = 15;
    const ware = world.spawn<any>("/obj/item/toy/crayon/blue", here);
    tagger.afterAttack(ware, chap.M, true);
    assert.equal(ware.customPrice, 15);
    vendor.stat = 0;
    chap.M.putInActiveHand(ware);
    vendor.attackBy(ware, chap.M);
    assert.equal(vendor.privateA, chap.acc);
    assert.equal(ware.loc, vendor);
    assert.equal(vendor.loadedItems, 1);
    vendor.uiAct(buyer.M, "dispense", { item: ware.name });
    assert.equal(buyer.acc.balance, 65);
    assert.equal(chap.acc.balance, 685);
    assert.equal(ware.loc, vendor.getTurf());
    religiousSect.current = null;
  }
  // The Honorbound God: no attacking the unready, the just or the innocent; attackers become guilty, favor declares
  // evil, crusaders join through the altar, and forbidden magic excommunicates
  {
    const { religiousSect } = (await import("../src/game/religion/sects")) as any;
    const { honorboundOf } = (await import("../src/game/religion/honorbound")) as any;
    const { mindOf } = await import("../src/game/mind");
    const { spellsOf } = (await import("../src/game/spells/spell")) as any;
    const spot = here.getStep(1) ?? here;
    const altar = world.spawn<any>("/obj/structure/altar_of_gods", spot);
    const mk = (job: string | null = null) => {
      const M = world.spawn<any>("/mob/living/carbon/human", here);
      const said: string[] = [];
      M.toChat = (m: string) => said.push(m);
      if (job) mindOf(M).assignedRole = job;
      return { M, said };
    };
    const chap = mk("Chaplain");
    mindOf(chap.M).holyRole = 3;
    await altar.uiAct(chap.M, "sect_select", { path: "/datum/religion_sect/honorbound" });
    const sect = religiousSect.current;
    assert.equal(sect?.name, "Honorbound God");
    assert.equal(altar.iconState, "convertaltar-white");
    sect.onConversion(chap.M);
    const honor = honorboundOf(chap.M);
    assert.ok(honor, "the chaplain is honorbound");
    assert.ok(spellsOf(chap.M).mob.concat(spellsOf(chap.M).mind).some((sp: any) => sp.name === "Declare Evil"), "with Declare Evil");
    // The innocent, the just and the unready can't be attacked
    const innocent = mk("Assistant");
    chap.M.intent = "harm";
    const cancel = { cancelled: false };
    world.events.emit("mobClickOn", chap.M, innocent.M, {}, cancel);
    assert.ok(cancel.cancelled, "no attacking the innocent");
    assert.ok(chap.said.some((m) => m.includes("attacking the <b>innocent</b>")));
    const officer = mk("Security Officer");
    assert.ok(!honor.isHonorable(chap.M, officer.M), "nor the just");
    // Attacking the honorbound first makes you guilty (security can't become guilty that way)
    const knife = world.spawn<any>("/obj/item/kitchen/knife", here);
    innocent.M.putInActiveHand(knife);
    knife.attack(chap.M, innocent.M);
    assert.ok(honor.guilty.has(innocent.M));
    assert.ok(innocent.said.some((m) => m.includes("no longer considers you innocent")));
    const cancel2 = { cancelled: false };
    world.events.emit("mobClickOn", chap.M, innocent.M, {}, cancel2);
    assert.ok(!cancel2.cancelled, "the guilty are fair game");
    innocent.M.unconscious(50);
    assert.ok(!honor.isHonorable(chap.M, innocent.M), "unless they're unready");
    // Declare Evil costs 150 favor
    const villain = mk("Assistant");
    villain.M.userkey = "villain";
    const declare = spellsOf(chap.M).mob.concat(spellsOf(chap.M).mind).find((sp: any) => sp.name === "Declare Evil");
    sect.setFavor(100);
    assert.equal(declare.cast([villain.M], chap.M), false);
    sect.setFavor(200);
    assert.ok(declare.cast([villain.M], chap.M));
    assert.equal(sect.favor, 50);
    assert.ok(honor.guilty.has(villain.M));
    // Join Crusade: a willing, buckled crusader becomes a deacon, honorbound too
    const recruit = mk("Assistant");
    altar.buckleMob(recruit.M, false, false);
    const deaconize = new sect.ritesList[0]();
    sect.possibleCrusaders.add(recruit.M);
    deaconize.newCrusader = recruit.M;
    assert.ok(deaconize.invokeEffect(chap.M, altar));
    assert.equal(mindOf(recruit.M).holyRole, 1);
    assert.ok(honorboundOf(recruit.M));
    assert.equal(sect.favor, 250);
    // Summon Honorbound Rules: blank paper on the altar becomes the holy writ
    const paper = world.spawn<any>("/obj/item/paper", spot);
    const rules = new sect.ritesList[2]();
    rules.writTarget = paper;
    assert.ok(rules.invokeEffect(chap.M, altar));
    const writ = spot.contents.find((o: any) => o.isType("/obj/item/paper/holy_writ"));
    assert.ok(writ && writ.name.endsWith("'s honorbound rules") && writ.iconState === "scroll" && writ.outline === "#fdff6c");
    // Holy magic is allowed; forbidden magic excommunicates
    world.events.emit("mobCastSpell", chap.M, { school: "holy" });
    assert.ok(honorboundOf(chap.M));
    world.events.emit("mobCastSpell", chap.M, { school: "necromancy" });
    assert.ok(!honorboundOf(chap.M), "excommunicated");
    assert.equal(mindOf(chap.M).holyRole, 0);
    religiousSect.current = null;
  }
  // The Punished God: each disability is a burden level, with telepathy and muteness at three and telekinesis and
  // mindreading at six
  {
    const { religiousSect } = (await import("../src/game/religion/sects")) as any;
    const { burdenedOf } = (await import("../src/game/religion/burden")) as any;
    const { mindOf } = await import("../src/game/mind");
    const { getDNA } = (await import("../src/game/genetics/dna")) as any;
    const { gainTrauma } = (await import("../src/game/medical/traumas")) as any;
    const spot = here.getStep(1) ?? here;
    const altar = world.spawn<any>("/obj/structure/altar_of_gods", spot);
    const P = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    P.toChat = (m: string) => said.push(m);
    mindOf(P).holyRole = 3;
    await altar.uiAct(P, "sect_select", { path: "/datum/religion_sect/burden" });
    const sect = religiousSect.current;
    assert.equal(sect?.name, "Punished God");
    assert.equal(altar.iconState, "convertaltar-burden");
    sect.onConversion(P);
    const burden = burdenedOf(P);
    assert.ok(burden);
    assert.equal(sect.toolExamine(P), "You are at burden level 0/6.");
    const dna = getDNA(P);
    const appendix = P.getOrganSlot("appendix");
    appendix.remove(P);
    assert.equal(burden.burdenLevel, 1, "a lost organ");
    const arm = P.bodyparts.find((b: any) => b.bodyZone === "l_arm");
    arm.dropLimb();
    assert.equal(burden.burdenLevel, 2, "a lost limb");
    dna.addMutation("/datum/mutation/human/epilepsy", 1);
    assert.equal(burden.burdenLevel, 3, "a bad mutation");
    assert.ok(dna.checkMutation("/datum/mutation/human/telepathy") && dna.checkMutation("/datum/mutation/human/mute"));
    assert.equal(P.outline, "#6c6eff");
    gainTrauma(P, "/datum/brain_trauma/severe/paralysis/paraplegic");
    assert.equal(burden.burdenLevel, 4, "a severe trauma");
    P.reagents.addAddiction("/datum/reagent/drug/space_drugs");
    assert.equal(burden.burdenLevel, 5, "an addiction");
    P.getOrganSlot("stomach")?.remove(P);
    assert.equal(burden.burdenLevel, 6);
    assert.ok(dna.checkMutation("/datum/mutation/human/telekinesis") && dna.checkMutation("/datum/mutation/human/mindreader"));
    assert.ok(said.some((m) => m.includes("It's all so clear to you")));
    appendix.insert(P);
    assert.equal(burden.burdenLevel, 5, "a working organ lifts one");
    assert.ok(!dna.checkMutation("/datum/mutation/human/telekinesis"));
    religiousSect.current = null;
  }

  // Bans and kicks follow the Discord account: a ban made on one userkey holds the account under any other key
  {
    const { db } = await import("../src/database/db");
    const { kickDiscordAccount } = await import("../src/net/room");
    const { CloseCode } = await import("@vmstation/shared");
    const mem = db as any;
    const bansBefore = mem.memBans.length;
    await db.touchPlayer("ff_banned", "ff-discord-1", "FF Banned", "10.9.8.7", null, 0);
    assert.equal(await db.discordIdFor("ff_banned"), "ff-discord-1");
    assert.ok(await db.insertBans([{ kind: "server", role: "Server", reason: "ff", userkey: "ff_banned", ip: null, aUserkey: "ff_admin", expires: 0, roundId: 0 }]));
    const ban = (await db.allBans("ff_banned"))[0];
    assert.equal(ban.discordId, "ff-discord-1", "the ban records the Discord ID");
    assert.equal((await db.bansMatching("ff_newkey", null, null, "Server", "ff-discord-1")).length, 1, "another key, the same account");
    assert.equal((await db.banCacheRows("ff_newkey", "ff-discord-1")).length, 1);
    assert.equal((await db.bansMatching("ff_newkey", null, null, "Server", "ff-discord-2")).length, 0);
    // the dev memory file keeps only what it had
    mem.memBans.splice(bansBefore);
    for (const m of [mem.memPlayers, mem.memPlayerIps, mem.memPlayerDiscord]) m.delete("ff_banned");
    db.saveMemory();
    const left: number[] = [];
    const fake = (discordId: string, key: string) => ({ discordId, key, conn: { leave: (code: number) => left.push(code) }, send() {} });
    const a = fake("ff-discord-3", "One"), b = fake("ff-discord-3", "Two"), c = fake("ff-discord-4", "Three");
    for (const p of [a, b, c]) world.players.add(p as any);
    assert.deepEqual(kickDiscordAccount("ff-discord-3", "bye", CloseCode.Banned), ["One", "Two"]);
    assert.deepEqual(left, [CloseCode.Banned, CloseCode.Banned], "both connections of the account, not the other");
    for (const p of [a, b, c]) world.players.delete(p as any);
  }

  // The web admin panel: a session of its own, beside the game or without it, and nothing of it in the round
  {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { Player } = await import("../src/net/player");
    const { handleInput } = await import("../src/net/input");
    const { runVerb } = await import("../src/game/verbs");
    const { LOG_DIR } = await import("../src/log");
    const { openPanel, closePanel, roundLog, pastRounds } = await import("../src/admin/web_panel");
    const { openVerbPanel } = await import("../src/admin/verb_panel");
    const { sessionOpensPanel } = await import("../src/admin/holder");
    const { PanelCamera } = await import("../src/game/mobs/panel_camera");
    const { C2S, S2C } = await import("@vmstation/shared");
    const connect = (type: string) => {
      const p: any = new Player("ff_panel", "FF Panel", "ff-discord-panel", null, "gamemaster" as any);
      p.chat = [] as string[];
      p.sent = [] as [string, any][];
      p.windowsOpened = [] as any[];
      p.toChat = (m: string) => p.chat.push(m);
      p.conn = { send() {}, leave() {}, type };
      p.send = (kind: string, d: any) => p.sent.push([kind, d]);
      p.openWindow = (w: any) => p.windowsOpened.push(w);
      return p;
    };
    const P = connect("panel");
    const mobs = world.mobs.size;
    openPanel(P);
    assert.ok(P.mob instanceof PanelCamera && !P.inLobby, "a camera to look through");
    assert.equal(P.mob.loc, null, "which is nowhere");
    assert.equal(world.mobs.size, mobs, "no mob in the round, not even a ghost");
    assert.ok(world.panels.has(P) && !world.players.has(P), "not a player");
    assert.ok(P.windowsOpened.some((w: any) => w.id === "admin:panel"), "its tools open");
    runVerb(P, "adminwho", {});
    assert.ok(P.chat.some((m: string) => m.includes("FF Panel is a gamemaster (in panel)")), P.chat.join("\n"));

    // Beside the game: both are the same admin, and adminwho lists them once, in the game
    const G = connect("game");
    world.players.add(G);
    P.chat.length = 0;
    runVerb(P, "adminwho", {});
    const who = P.chat.join("\n");
    assert.ok(who.includes("FF Panel is a gamemaster") && !who.includes("(in panel)"), who);
    world.players.delete(G);

    // Nothing of the game reaches it and it does nothing in the round, until its map is open
    const state = () => P.sent.filter(([k]: [string, any]) => k === S2C.adminPanel).at(-1)[1];
    assert.equal(state().mapOpen, false);
    const at = P.mob.getTurf();
    handleInput(P, C2S.move, { dir: 4 });
    assert.equal(P.mob.heldDir, 0, "no moving with the map closed");
    const body = world.spawn<any>("/mob/living/carbon/human", here);
    P.setMob(body);
    assert.ok(P.mob instanceof PanelCamera && !body.client, "it takes over no mob");
    openVerbPanel(P);
    const verbs = P.windowsOpened.at(-1).data.verbs.map((v: any) => v.name);
    assert.ok(verbs.includes("cmd_admin_godmode") && !verbs.includes("admin_aghost") && !verbs.includes("invisimin"), "the verbs that need a body aren't offered");

    // Jumping and following open the map where they lead
    P.mob.forceMove(here);
    assert.ok(P.watching && P.mob.getTurf() === here && here !== at);
    assert.equal(state().mapOpen, true);
    assert.deepEqual([state().place.x, state().place.y, state().place.z], [here.x, here.y, here.z]);
    runVerb(P, "panel_follow", { id: body.id });
    assert.equal(P.mob.following, body);
    const next = world.turfAt(here.x + 1, here.y, here.z)!;
    body.forceMove(next);
    assert.equal(P.mob.getTurf(), next, "it goes where they go");
    body.qdel();
    assert.equal(P.mob.getTurf(), next, "and stays when they are gone");
    handleInput(P, C2S.ui, { id: "panel", action: "map", params: { open: false } });
    assert.equal(P.watching, false);

    const camera = P.mob;
    closePanel(P);
    assert.ok(!world.panels.has(P) && !P.mob && !camera.client, "closed with its page");
    assert.equal(sessionOpensPanel({ discordId: "ff-discord-nobody", userkey: "ff_nobody" } as any), false, "admins only");
    // A past round's log, by category and search
    const dir = path.join(LOG_DIR, "featurefix-test", "round-999999");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "game.log"), "[10:00:00] GAME: round 999999 starting\n[10:00:05] ATTACK: bob punched alice\n[10:00:09] SAY: alice: ow\n");
    fs.writeFileSync(path.join(dir, "singulo.html"), "");
    try {
      assert.ok((await pastRounds()).some((r) => r.id === 999999 && r.hasLog));
      const all = await roundLog(999999, "", "");
      assert.equal(all.lines.length, 3);
      assert.deepEqual(all.categories, ["ATTACK", "GAME", "SAY"]);
      assert.deepEqual(all.files, ["singulo.html"]);
      assert.deepEqual((await roundLog(999999, "ATTACK", "")).lines.map((l) => l.text), ["bob punched alice"]);
      assert.deepEqual((await roundLog(999999, "", "OW")).lines.map((l) => l.time), ["10:00:09"]);
    } finally {
      fs.rmSync(path.join(LOG_DIR, "featurefix-test"), { recursive: true, force: true });
    }
  }

  // The Admin Verb Panel: the admin verbs a rank allows, and a verb run on the chosen target
  {
    const { Player } = await import("../src/net/player");
    const { handleInput } = await import("../src/net/input");
    const { openVerbPanel } = await import("../src/admin/verb_panel");
    const { C2S } = await import("@vmstation/shared");
    const { Trait } = await import("../src/engine/traits");
    const open: any[] = [];
    const A: any = new Player("ff_verbs", "FF Verbs", "ff-discord-verbs", null, "gamemaster" as any);
    A.openWindow = (w: any) => open.push(w);
    A.toChat = () => {};
    A.conn = { send() {} };
    openVerbPanel(A);
    const data = open[0].data;
    assert.equal(open[0].kind, "adminverbpanel");
    assert.ok(data.verbs.some((v: any) => v.name === "cmd_admin_godmode" && v.category === "Special Verbs"));
    assert.ok(data.verbs.some((v: any) => v.category === "Targeted"), "the right click verbs");
    assert.ok(!data.verbs.some((v: any) => v.name === "adminwho"), "player verbs aren't admin verbs");
    const target = world.spawn<any>("/mob/living/carbon/human", here);
    target.userkey = "ff_target";
    handleInput(A, C2S.ui, { id: "adminverbs:panel", action: "invoke", params: { verb: "cmd_admin_godmode", id: target.id } });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(target.hasTrait(Trait.Godmode), "run on the target without asking");
    const nobody: any = new Player("ff_nobody", "FF Nobody", "ff-discord-nobody", null, null as any);
    nobody.openWindow = (w: any) => open.push(w);
    const before = open.length;
    openVerbPanel(nobody);
    assert.equal(open.length, before, "not for players");
    target.qdel();
  }

  // Mesons see turfs through walls, never the objs and mobs behind them; thermals see the mobs
  {
    const { Player } = await import("../src/net/player");
    const lvl = world.loadSpaceLevel("ff sight", "space", 15, 15, []);
    for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
    const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
    for (let y = 1; y <= 15; y++) world.changeTurf(at(8, y), "/turf/closed/wall");
    const viewer = world.spawn<any>("/mob/living/carbon/human", at(5, 8));
    const P: any = new Player("ff_sight", "FF Sight", "ff-discord-sight", null, null);
    P.send = () => {};
    P.inLobby = false;
    P.setMob(viewer);
    const behindFloor = at(10, 8);
    const crate = world.spawn<any>("/obj/structure/closet/crate", behindFloor);
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", at(10, 9));
    const sent = new Set<number>();
    const frame = () => {
      const f = P.buildFrame();
      for (const a of f?.add ?? []) sent.add(a.id);
      for (const id of f?.remove ?? []) sent.delete(id);
      return f;
    };
    frame();
    assert.ok(!sent.has(behindFloor.id) && !sent.has(crate.id) && !sent.has(monkey.id), "nothing behind the wall without mesons");
    viewer.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/meson", viewer.getTurf()), "glasses", true);
    viewer.updateSight?.();
    frame();
    assert.ok(sent.has(behindFloor.id), "mesons show the floor behind the wall");
    assert.ok(!sent.has(crate.id) && !sent.has(monkey.id), "but not what's on it");
    viewer.dropItemToGround(viewer.getSlot("glasses"));
    viewer.equipToSlot(world.spawn<any>("/obj/item/clothing/glasses/thermal", viewer.getTurf()), "glasses", true);
    viewer.updateSight?.();
    frame();
    assert.ok(sent.has(monkey.id) && !sent.has(crate.id) && !sent.has(behindFloor.id), "thermals show the monkey alone");
    viewer.qdel();
    crate.qdel();
    monkey.qdel();
  }
  // the species humans (/mob/living/carbon/human/species/*) are made as their race
  {
    const eth = world.spawn<any>("/mob/living/carbon/human/species/ethereal", here);
    const squid = world.spawn<any>("/mob/living/carbon/human/species/squid", here);
    assert.equal(eth.species.type, "/datum/species/ethereal", "species/ethereal is an ethereal");
    assert.equal(squid.species.type, "/datum/species/squid", "species/squid is a squidperson");
    eth.qdel();
    squid.qdel();
  }
  // The budget cards in the heads' lockers name their department (the economy is up before the map's atoms)
  {
    const { Item } = await import("../src/engine/item");
    const cards = [...world.instancesOf<any>(Item)].filter((c: any) => c.isType("/obj/item/card/id/departmental_budget"));
    assert.ok(cards.length > 0, "the map has budget cards");
    for (const c of cards) assert.ok(!c.name.includes("FUCK") && c.account, `${c.type} is named for its account: ${c.name}`);
  }
  // The energy gun's charge bars, one per quarter of the cell, each 3px further along (the client draws the offsets)
  {
    const g = world.spawn<any>("/obj/item/gun/energy/e_gun", here);
    const bars = () => g.buildOverlays().filter((o: any) => o.state === "energy_charge_disable").map((o: any) => o.px);
    assert.deepEqual(bars().sort(), [0, 3, 6, 9], "four bars when full");
    g.cell.charge = g.cell.maxcharge / 2;
    g.updateIcon();
    assert.deepEqual(bars().sort(), [0, 3], "two at half");
    assert.equal(g.itemState, "energydisable2", "and the in-hand sprite follows");
    g.cell.charge = 0;
    g.updateIcon();
    assert.ok(g.buildOverlays().some((o: any) => o.state === "energy_empty"), "empty");
    g.qdel();
  }
  // Everything that smooths shows the corners its neighbours call for, a shuttle's windows too once it has docked
  // again (the turfs land one at a time; the windows were joined only to the ones before them)
  {
    const { cornerStates, diagonalStates, adjacencies, SMOOTH_DIAGONAL, SSiconSmooth } = await import("../src/game/smoothing");
    const { shuttleHooks, docks } = await import("../src/game/shuttle/shuttle");
    const stale = () => {
      const bad: string[] = [];
      for (const t of world.level(world.stationZ)!.turfs) {
        if (!t) continue;
        for (const a of [t, ...t.contents] as any[]) {
          if (!a.smooth || !a.smoothCorners) continue;
          const adj = adjacencies(a);
          const want = ((a.smooth & SMOOTH_DIAGONAL && diagonalStates(adj)?.states) || cornerStates(adj)).join(" ");
          const have = a.smoothCorners.filter((o: any) => !(o.layer < 0)).map((o: any) => o.state).join(" ");
          if (want !== have) bad.push(`${a.type}@${t.x},${t.y}: ${have} != ${want}`);
        }
      }
      return bad;
    };
    assert.deepEqual(stale().slice(0, 5), [], "the map smooths, the shuttles loaded from templates too");
    const arrivals = shuttleHooks.shuttles().find((sh: any) => sh.id === "arrivals" && sh.currentDock && sh.z === world.stationZ);
    assert.ok(arrivals, "the arrivals shuttle is docked at the station");
    const dock = docks.get(arrivals.currentDock!)!;
    arrivals.moveTo(dock.x, dock.y, dock.z, dock.dir, arrivals.currentDock);
    SSiconSmooth.flush();
    assert.deepEqual(stale().slice(0, 5), [], "and the arrivals shuttle still does after docking");
  }
  // Hotkeys are on by default (the game has the focus, Tab goes to the chat); savefiles from before move over once
  {
    const { loadPrefs } = await import("../src/game/preferences");
    const { db } = await import("../src/database/db");
    const { Player, defaultPreferences } = await import("../src/net/player");
    assert.equal(defaultPreferences("someone").hotkeys, true, "on for new players");
    const old = new Player("oldprefs", "Old Prefs", "dev:oldprefs", null, null);
    await db.savePrefs("oldprefs", { hotkeys: false, slots: [] });
    await loadPrefs(old);
    assert.equal(old.prefs.hotkeys, true, "an old savefile's saved default moves to hotkeys");
    assert.equal(old.prefs.savefileVersion, 1);
    const chose = new Player("choseold", "Chose Old", "dev:choseold", null, null);
    await db.savePrefs("choseold", { hotkeys: false, savefileVersion: 1, slots: [] });
    await loadPrefs(chose);
    assert.equal(chose.prefs.hotkeys, false, "a choice made since is kept");
  }
  // Curtains as watercloset.dm draws them: the icon type's open and closed states, on the sign layer when open and
  // the wall object layer when drawn, blocking the way but never the view
  {
    const C = world.spawn<any>("/obj/structure/curtain", here);
    assert.strictEqual(C.iconState, "bathroom-open");
    assert.ok(C.layer === 3.4 && !C.density && !C.opacity);
    C.toggle();
    assert.strictEqual(C.iconState, "bathroom-closed");
    assert.ok(C.layer === 3.25 && C.density && !C.opacity);
    assert.strictEqual(world.spawn<any>("/obj/structure/curtain/bounty", here).iconState, "bounty-open");
    C.qdel();
  }
  // The fancy tables smooth with their own 32x34 sheets, and the critter crate wears its door over a fixed icon state
  // and gives its passenger the tank's air
  {
    const F = world.spawn<any>("/obj/structure/table/wood/fancy", here);
    assert.strictEqual(F.icon, "icons/obj/smooth_structures/fancy_table");
    F.qdel();
    const B = world.spawn<any>("/obj/structure/table/wood/fancy/black", here);
    assert.strictEqual(B.icon, "icons/obj/smooth_structures/fancy_table_black");
    B.qdel();
    const K = world.spawn<any>("/obj/structure/closet/crate/critter", here);
    assert.strictEqual(K.iconState, "crittercrate");
    assert.deepStrictEqual(K.buildOverlays().map((o: any) => o.state), ["crittercrate_door"]);
    assert.ok(K.tank && K.returnAir() === K.tank.returnAir());
    K.opened = true;
    K.updateIcon();
    assert.strictEqual(K.iconState, "crittercrate");
    assert.deepStrictEqual(K.buildOverlays().map((o: any) => o.state), ["crittercrate_door_open"]);
    const tank = K.tank;
    K.qdel();
    assert.strictEqual(tank.loc, here);
    tank.qdel();
  }
  // Codespeak is heard as code phrases (codespeak.dm scramble()), the same ones for the same sentence, and the
  // codespeak manual teaches it: the one-use book turns into another manual, the deluxe one lasts
  {
    const { scramble } = await import("../src/game/languages");
    const said = "The nuke is in the vault, bring the disk!";
    const heard = scramble(said, "codespeak");
    assert.ok(heard.length >= said.length && heard.endsWith("!") && !heard.includes("*"), heard);
    assert.strictEqual(heard[0], heard[0].toUpperCase());
    assert.strictEqual(scramble(said, "codespeak"), heard);
    assert.ok(/^[A-Z][a-z]+/.test(scramble("Hello there.", "draconic")));

    const A = world.spawn<any>("/mob/living/carbon/human", here);
    const B = world.spawn<any>("/mob/living/carbon/human", here);
    const manual = world.spawn<any>("/obj/item/codespeak_manual", here);
    assert.ok(A.putInHands(manual));
    assert.ok(!A.hasLanguage("codespeak"));
    manual.attackSelf(A);
    assert.ok(A.hasLanguage("codespeak") && manual.destroyed);
    const deluxe = world.spawn<any>("/obj/item/codespeak_manual/unlimited", here);
    assert.ok(A.putInHands(deluxe));
    deluxe.attackSelf(A);
    assert.ok(!deluxe.destroyed);
    deluxe.attack(B, A);
    assert.ok(B.hasLanguage("codespeak") && !deluxe.destroyed);
    deluxe.attack(B, A);
    assert.ok(!deluxe.destroyed);
    for (const x of [A, B, deluxe]) x.qdel();
  }
  // The Notes and Add Note verbs (mob.dm memory() and add_memory()): a note is kept with the mind, one every five seconds
  {
    const { runVerb } = await import("../src/game/verbs");
    const { Mind } = await import("../src/game/mind");
    const N = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    N.toChat = (m: string) => void said.push(m);
    const p: any = { mob: N, checkRights: () => false, toChat: (m: string) => void said.push(m), openWindow: (w: any) => void said.push(w.data.html) };
    N.client = p;
    N.mind = new Mind("notes-test");
    N.mind.current = N;
    await runVerb(p, "add_memory", { text: "The safe code is <b>1234</b>" });
    await runVerb(p, "add_memory", { text: "too soon" });
    await runVerb(p, "memory", {});
    assert.ok(said.some((m) => m.includes("Memories:") && m.includes("The safe code is &lt;b&gt;1234") && !m.includes("too soon")), said.join("|"));
    N.client = null;
    N.qdel();
  }
  // Books and bookcases (lib_items.dm, random_books.dm): the manuals written in code have their pages and can't be
  // written in, a pen writes a book's title, contents and author, a knife hollows it out, the random manual is a real
  // one, and a bookcase is built from a frame, a wrench and two planks
  {
    const { prompts } = await import("../src/game/input");
    const H = world.spawn<any>("/mob/living/carbon/human", here);
    const said: string[] = [];
    H.toChat = (m: string) => void said.push(m);
    H.doAfter = async () => true;
    const chef = world.spawn<any>("/obj/item/book/manual/chef_recipes", here);
    assert.ok(chef.dat.includes("<") && chef.unique && chef.uiData().dat === chef.dat, "the manual's own page");
    const pen = world.spawn<any>("/obj/item/pen", here);
    await chef.attackBy(pen, H);
    assert.ok(said.some((m) => m.includes("don't seem to take the ink well")), said.join("|"));

    const book = world.spawn<any>("/obj/item/book", here);
    assert.ok(H.putInHands(book));
    book.attackSelf(H);
    assert.ok(said.some((m) => m.includes("completely blank")));
    const realChoose = prompts.choose, realText = prompts.text;
    const answers: [string, string][] = [["Title", "Moby <Dick>"], ["Title", "A title far too long for a cover"], ["Title", "Moby Dick"], ["Contents", "Call me Ishmael."], ["Author", "H. Melville"]];
    for (const [what, text] of answers) {
      prompts.choose = async () => what;
      prompts.text = async () => text;
      await book.attackBy(pen, H);
    }
    prompts.choose = realChoose;
    prompts.text = realText;
    assert.ok(said.includes("That title won't fit on the cover!"));
    assert.deepStrictEqual([book.name, book.title, book.content, book.author], ["Moby Dick", "Moby Dick", "Call me Ishmael.", "H. Melville"]);

    const before = new Set(here.contents);
    for (let i = 0; i < 20; i++) {
      assert.ok(world.spawn<any>("/obj/item/book/manual/random", here).destroyed);
    }
    const manuals = here.contents.filter((c: any) => !before.has(c) && c.isType?.("/obj/item/book/manual"));
    assert.ok(manuals.length === 20 && manuals.every((m: any) => !["/obj/item/book/manual/random", "/obj/item/book/manual/nuclear", "/obj/item/book/manual/wiki"].includes(m.type)), manuals.map((m: any) => m.type).join(","));
    for (const m of manuals) m.qdel();

    const shelf = world.spawn<any>("/obj/structure/bookcase", here);
    assert.deepStrictEqual([shelf.state, shelf.anchored, shelf.iconState], [0, false, "bookempty"]);
    const wrench = world.spawn<any>("/obj/item/wrench", here);
    const crowbar = world.spawn<any>("/obj/item/crowbar", here);
    const wood = world.spawn<any>("/obj/item/stack/sheet/mineral/wood", here, { amount: 5 });
    await shelf.attackBy(book, H);
    assert.strictEqual(book.loc, H, "a frame takes no books");
    await shelf.attackBy(wrench, H);
    assert.deepStrictEqual([shelf.state, shelf.anchored], [1, true]);
    await shelf.attackBy(wood, H);
    assert.deepStrictEqual([shelf.state, shelf.iconState, wood.amount], [2, "book-0", 3]);
    await shelf.attackBy(book, H);
    assert.deepStrictEqual([book.loc, shelf.iconState], [shelf, "book-1"]);
    await shelf.attackBy(crowbar, H);
    assert.ok(said.includes("<span class='warning'>You need to remove the books first!</span>"));
    shelf.take(H, book);
    assert.ok(H.isHolding(book) && shelf.iconState === "book-0");
    assert.ok(shelf.examine(H).some((l: string) => l.includes("small crack</b> visible on the shelf")));
    await shelf.attackBy(crowbar, H);
    assert.deepStrictEqual([shelf.state, shelf.iconState], [1, "bookempty"]);
    await shelf.attackBy(wrench, H);
    await shelf.attackBy(crowbar, H);
    assert.ok(shelf.destroyed, "pried apart");

    const knife = world.spawn<any>("/obj/item/kitchen/knife", here);
    await book.attackBy(knife, H);
    const hollow = H.held.find((I: any) => I?.isType("/obj/item/storage/book"));
    assert.ok(book.destroyed && hollow && hollow.name === "Moby Dick" && hollow.title === "Moby Dick", "carved out");
    for (const x of [...here.contents].filter((c: any) => c.isType?.("/obj/item/stack/sheet/mineral/wood"))) x.qdel();
    for (const x of [H, chef, pen, wrench, crowbar, knife, hollow]) x.qdel();
  }

  // The word about an update, which build/install/update-server.sh gives through the console: everyone on is told, and so is
  // whoever joins until it is called off. The script reads the phase and the connected players from `status`
  {
    const { runConsoleLine } = await import("../src/console/console");
    const { SSticker } = await import("../src/game/ticker");
    assert.match(await runConsoleLine("status"), /^round \d+ \(\w+\), players \d+ \(\d+ connected\)/);
    const heard: string[] = [];
    const late: string[] = [];
    const joins = () => world.events.emit("playerConnected", new Proxy({ currentTicket: null } as any, { get: (t, k) => (k in t ? t[k] : k === "toChat" ? (t: string) => late.push(t) : () => undefined) }) as any);
    const broadcast = world.broadcast;
    const phase = SSticker.phase;
    world.broadcast = (html: string) => void heard.push(html);
    try {
      assert.equal(await runConsoleLine("announceupdate cancel"), "no update was announced");
      SSticker.phase = "playing";
      assert.match(await runConsoleLine("announceupdate"), /^told the players: .*when this round ends/);
      joins();
      assert.deepStrictEqual([heard.length, late.includes(heard[0])], [1, true]);
      assert.equal(await runConsoleLine("announceupdate cancel"), "called off");
      late.length = 0;
      joins();
      assert.deepStrictEqual([heard.length, late.some((t) => t.includes("when this round ends"))], [2, false]);
    } finally {
      world.broadcast = broadcast;
      SSticker.phase = phase;
    }
  }

  // A welding mask covers the mouth only while it's down
  {
    const H = world.spawn<any>("/mob/living/carbon/human", here);
    const mask = world.spawn<any>("/obj/item/clothing/head/welding", here);
    assert.ok(H.equipToSlot(mask, "head", true));
    const covered = mask.flagsCover;
    assert.ok(covered);
    mask.attackSelf(H);
    assert.deepStrictEqual([mask.up, mask.flagsCover], [true, 0], "up");
    mask.attackSelf(H);
    assert.deepStrictEqual([mask.up, mask.flagsCover], [false, covered], "and down again");
    for (const x of [mask, H]) x.qdel();
  }

  // Blood from the limb that's hit, and the colour of whoever loses it
  {
    const decals = () => here.contents.filter((c: any) => c.isType?.("/obj/effect/decal/cleanable"));
    const clean = () => decals().forEach((c: any) => c.qdel());
    const random = Math.random;
    clean();
    const H = world.spawn<any>("/mob/living/carbon/human", here);
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const bar = world.spawn<any>("/obj/item/crowbar", here);
    M.putInHands(bar);
    M.zoneSelected = "chest";
    bar.force = 20;
    try {
      Math.random = () => 0.01;
      H.attackedBy(bar, M);
    } finally {
      Math.random = random;
    }
    assert.ok(H.getBruteLoss() > 0);
    assert.ok(decals().some((c: any) => c.isType("/obj/effect/decal/cleanable/blood")), "blood on the floor");
    clean();
    const xeno = world.spawn<any>("/mob/living/carbon/alien/humanoid/hunter", here);
    world.events.emit("addSplatterFloor", xeno, here, false);
    assert.ok(decals().some((c: any) => c.isType("/obj/effect/decal/cleanable/xenoblood")), "an alien's is its own");
    clean();
    for (const x of [bar, M, H, xeno]) x.qdel();
  }

  // Status displays: upper case, with a message too long for its line scrolling past
  {
    const D = world.spawn<any>("/obj/machinery/status_display", here);
    D.stat = 0;
    D.setMessage("hi", "longer than a line");
    D.process();
    const lines = () => String(D.maptext).split("|").slice(1).join("|").split("\n");
    assert.equal(lines()[0], "HI");
    const first = lines()[1];
    assert.ok("LONGER THAN A LINE".startsWith(first) && first.length === 5, first);
    D.process();
    assert.equal(lines()[1], "NGER ");
    D.showPicture("ai_friend");
    assert.equal(D.maptext, null);
    D.qdel();
    // An entertainment monitor shows its picture while there's power
    const tv = world.spawn<any>("/obj/machinery/computer/security/telescreen/entertainment", here);
    tv.stat = 0;
    tv.updateIcon();
    assert.equal(tv.iconState, "entertainment");
    tv.stat = 2;
    tv.updateIcon();
    assert.notEqual(tv.iconState, "entertainment");
    tv.qdel();
  }

  // The P.A.C.M.A.N. generators the game itself loads run on their fuel
  {
    const { Pacman } = await import("../src/game/power/port_gen");
    const gen = world.spawn<any>("/obj/machinery/power/port_gen/pacman", here);
    assert.ok(gen instanceof Pacman);
    gen.qdel();
    const { readFileSync } = await import("node:fs");
    assert.match(readFileSync(new URL("../src/game/index.ts", import.meta.url), "utf8"), /import "\.\/power\/port_gen";/);
  }

  // A photo leaves out the area it was taken in
  {
    const cam = world.spawn<any>("/obj/item/camera", here);
    const atoms = cam.cameraGetIcon([here], here, 96, 96);
    assert.ok(atoms.length && !atoms.some((a: any) => a.icon === here.area.icon));
    cam.qdel();
  }

  // Nol's icon is on a sheet of its own
  {
    const { LANGUAGE_SHEETS } = await import("@vmstation/shared");
    const { LANGUAGES, languageIcon } = await import("../src/game/languages");
    const H = world.spawn<any>("/mob/living/carbon/human", here);
    const nol = LANGUAGES.dwarvish;
    assert.ok(nol.iconFile in LANGUAGE_SHEETS || Object.values(LANGUAGE_SHEETS).includes(nol.iconFile as never));
    assert.match(languageIcon("dwarvish", H), new RegExp(`licon licon-\\w+-${nol.icon}'`));
    for (const L of Object.values(LANGUAGES)) assert.ok(JSON.stringify(LANGUAGE_SHEETS).includes(L.iconFile), `${L.name}'s icon`);
    H.qdel();
  }

  // The admin log shows no tags, and a name can't put any in it
  {
    const { messageAdmins, messageAdminsHtml } = await import("../src/game/announce");
    const seen: string[] = [];
    const p: any = new Proxy({ userkey: "adm", key: "adm", connected: true } as any, { get: (t, k) => (k in t ? t[k] : k === "isAdmin" ? () => true : k === "toChat" ? (h: string) => seen.push(h) : () => undefined) });
    const clients = world.clients;
    (world as any).clients = () => [p];
    try {
      messageAdmins("<b>x</b>");
      messageAdminsHtml("<b>x</b>");
    } finally {
      world.clients = clients;
    }
    assert.ok(seen[0].includes("&lt;b&gt;x") && seen[1].includes("<b>x</b>"));
  }

  // ---- the ninth round ----
  const fakeClient = (M: any, extra: Record<string, unknown> = {}) => {
    const sent: any[] = [];
    const base: any = {
      mob: M, prefs: {}, inPanel: false, clickIntercept: null, viewRange: 7, sent, hudQueued: 0,
      sendSound: (pkt: any) => sent.push(pkt), queueHud: () => void base.hudQueued++, onScreen: () => false, eyeTurf: () => M.getTurf(), ...extra,
    };
    return new Proxy(base, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  };
  const leftClick = { button: "left" as const, shift: false, ctrl: false, alt: false, px: 16, py: 16 };

  // Budget cards: each department's own sprite, without the stripes of an ID card, on the department's account
  {
    const { getDepAccount } = await import("../src/game/economy");
    for (const id of ["CIV", "ENG", "SCI", "MED", "SRV", "CAR", "SEC"] as const) {
      const card = world.spawn<any>(`/obj/item/card/id/departmental_budget/${id.toLowerCase()}`, here);
      card.updateIcon();
      assert.equal(card.iconState, `${id.toLowerCase()}_budget`);
      assert.equal(card.overlays.length, 0);
      assert.equal(card.account, getDepAccount(id as never)!.id);
      card.qdel();
    }
  }

  // The supply console opens for a budget card in hand too, and charges what's bought directly to it; the form it
  // prints lies on it, over the screen
  {
    const { clickOn } = await import("../src/game/click");
    const { cargo } = await import("../src/game/cargo/cargo");
    const { supplyPackMap } = await import("../src/game/cargo/packs");
    const { getDepAccount } = await import("../src/game/economy");
    const con = world.spawn<any>("/obj/machinery/computer/cargo", here);
    con.stat = 0;
    con.updateIcon();
    const screens = con.overlays.filter((o: any) => o.state === con.iconScreen);
    assert.deepEqual(screens.map((o: any) => [o.plane ?? 0, o.alpha ?? 255]), [[0, 255], [16, 128]]);
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    let opened = 0;
    M.client = fakeClient(M, { openWindow: () => void opened++ });
    clickOn(M, con, leftClick);
    assert.equal(opened, 1, "opens for an empty hand");
    const card = world.spawn<any>("/obj/item/card/id/departmental_budget/sci", here);
    M.putInHands(card);
    M.nextClick = 0;
    M.nextMove = 0;
    clickOn(M, con, leftClick);
    assert.equal(opened, 2, "opens for a card");
    const pack = [...supplyPackMap()].find(([, P]) => !P.hidden && !P.contraband && !P.DropPodOnly)![0];
    const orders = cargo.shoppinglist.length;
    await con.uiAct(M, "add", { id: pack, self_paid: "1" });
    assert.equal(cargo.shoppinglist.length, orders + 1);
    assert.equal(cargo.shoppinglist.at(-1)!.payingAccount, getDepAccount("SCI" as never));
    const form = here.contents.find((c: any) => c.name.startsWith("requisition form"));
    assert.ok(form && here.contents.indexOf(form) > here.contents.indexOf(con) && form.layer > con.layer);
    cargo.shoppinglist.pop();
    M.client = null;
    for (const a of [form, card, M, con]) a.qdel();
  }

  // A button drawn on the wall above its tile isn't covered by a closed airlock on that tile
  {
    const door = world.spawn<any>("/obj/machinery/door/airlock", here);
    const button = world.spawn<any>("/obj/machinery/doorButtons/access_button", here);
    button.layer = door.layer - 0.1;
    assert.ok(button.isObscured(), "under the door");
    button.pixelX = -24;
    assert.equal(button.getTurfPixel(), world.turfAt(here.x - 1, here.y, here.z));
    assert.ok(!button.isObscured(), "beside it");
    button.qdel();
    door.qdel();
  }

  // Monkeys: being pulled is nothing to them, a tighter grip may be, and hatred wears off as they fight
  {
    const monkey = world.spawn<any>("/mob/living/carbon/monkey", here);
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const random = Math.random;
    try {
      M.startPulling(monkey);
      assert.equal(monkey.pulledBy, M);
      // under every chance but the pull's own (5%)
      Math.random = () => 0.06;
      for (let i = 0; i < 20; i++) monkey.aiTick();
      assert.equal(monkey.target, null, "pulled along quietly");
      monkey.grabbedBy(M);
      assert.equal(monkey.target, null);
      Math.random = () => 0;
      monkey.grabbedBy(M);
      assert.equal(monkey.target, M, "took offence at the grip");
      assert.equal(monkey.grudges.get(M), 4);
      Math.random = () => 0.2;
      for (let i = 0; i < 4; i++) monkey.monkeyAttack(M);
      assert.ok(!monkey.grudges.has(M) && monkey.target === null, "calmed down");
    } finally {
      Math.random = random;
    }
    monkey.qdel();
    M.qdel();
  }

  // A cryo cell keeps its beaker when it opens and closes; only the patient comes out
  {
    const cell = world.spawn<any>("/obj/machinery/atmospherics/components/unary/cryo_cell", here);
    const beaker = world.spawn<any>("/obj/item/reagent_containers/glass/beaker", cell);
    cell.beaker = beaker;
    const M = world.spawn<any>("/mob/living/carbon/human", cell);
    cell.occupant = M;
    cell.openMachine();
    assert.equal(M.loc, here);
    assert.ok(beaker.loc === cell && cell.beaker === beaker, "still in");
    cell.closeMachine();
    cell.openMachine();
    assert.ok(beaker.loc === cell && cell.beaker === beaker, "and again");
    M.qdel();
    cell.qdel();
  }

  // A ticket shows its number in the hand, and loses it in a bag, as storage clears it
  {
    const machine = world.spawn<any>("/obj/machinery/ticket_machine", here);
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    machine.attackHand(M);
    const ticket = M.held.find((i: any) => i?.number === 1);
    assert.equal(ticket.hudItem().maptext, "#000000|1");
    assert.deepEqual(ticket.hudItem().maptextAt, { x: 7, y: 10 });
    assert.equal(machine.maptext, "0");
    machine.increment();
    assert.equal(machine.maptext, "1");
    ticket.qdel();
    M.qdel();
    machine.qdel();
  }

  // The deaf hear nothing of the round
  {
    const { Player } = await import("../src/net/player");
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const client: any = fakeClient(M);
    client.playSoundLocal = Player.prototype.playSoundLocal;
    M.client = client;
    world.players.add(client);
    try {
      world.playSound(here, "sound/machines/ping.ogg", 50);
      assert.equal(client.sent.length, 1);
      M.earDeaf = 10;
      world.playSound(here, "sound/machines/ping.ogg", 50);
      M.playSoundLocal("sound/machines/ping.ogg");
      assert.equal(client.sent.length, 1, "silence");
      client.playSoundLocal({ file: "", volume: 0, channel: "heartbeat", stop: true });
      assert.equal(client.sent.length, 2, "but what plays can be stopped");
    } finally {
      world.players.delete(client);
    }
    M.client = null;
    M.qdel();
  }

  // Sprites bigger than a tile are centred on whoever holds them
  {
    const gun = world.spawn<any>("/obj/item/gun/ballistic/shotgun/riot", here);
    const o = gun.inhandOverlay("l");
    assert.deepEqual([o.icon, o.px, o.py], ["icons/mob/inhands/weapons/64x_guns_left", -16, -16]);
    const pen = world.spawn<any>("/obj/item/pen", here).inhandOverlay("l");
    assert.ok(!pen.px && !pen.py);
    gun.qdel();
  }

  // An energy gun's mode shows at once: on the hud and in the hand
  {
    const M = world.spawn<any>("/mob/living/carbon/human", here);
    const gun = world.spawn<any>("/obj/item/gun/energy/e_gun", here);
    M.putInHands(gun);
    const client: any = fakeClient(M);
    M.client = client;
    const inHand = () => M.overlays.find((o: any) => /inhands\/weapons\/guns/.test(o.icon))?.state;
    const before = inHand();
    client.hudQueued = 0;
    gun.useInHand(M);
    M.updateInhands();
    assert.ok(client.hudQueued > 0, "the hud is redrawn");
    assert.notEqual(inHand(), before);
    assert.ok(gun.hudItem().overlays.some((o: any) => o.state.includes("kill")));
    client.hudQueued = 0;
    gun.iconState = gun.iconState + "x";
    assert.ok(client.hudQueued > 0, "as it is by any change to what's held");
    M.client = null;
    gun.qdel();
    M.qdel();
  }
});

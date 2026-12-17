// Personal AIs (silicon/pai, paicard.dm, SSpai): a ghost submits a personality, the card's holder downloads it, it
// imprints on its master, buys software with its RAM, folds out a holochassis that takes the damage, switches its
// HUDs, jacks doors through a cable, and is gone for good when wiped
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("pai", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { defaultPreferences } = await import("../src/net/player");
  const { makeObserver } = await import("../src/game/mobs/observer");
  const { runVerb } = await import("../src/game/verbs");
  const { handleUIAction } = await import("../src/game/ui");
  const { paiCandidates, findPai, downloadPai, Pai } = await import("../src/game/mobs/pai");
  const { mindOf } = await import("../src/game/mind");
  const { HudType, seesHud } = await import("../src/game/huds");
  await bootGame();

  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  let here: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (free(t) && [1, 2, 3].every((dx) => free(world.turfAt(t!.x + dx, t!.y, t!.z)))) { here = t; break; }
  }
  const at = (dx: number) => world.turfAt(here.x + dx, here.y, here.z) as any;
  const makePlayer = (userkey: string) => {
    const chat: string[] = [];
    const windows: any[] = [];
    const base: any = {
      userkey, key: userkey, prefs: { ...defaultPreferences(userkey), realName: `${userkey} Smith`, beSpecial: ["pAI"] }, mob: null, viewRange: 7, roleBans: new Map(), inLobby: true, inPanel: false,
      chat, windows,
      setMob(m: any) { if (base.mob?.client === player) base.mob.client = null; base.mob = m; m.client = player; m.userkey = userkey; },
      toChat(h: string) { chat.push(h); },
      openWindow(w: any) { windows.push(w); },
      checkRights: () => false, isAdmin: () => false, isMentor: () => false,
    };
    const player: any = new Proxy(base, { get: (o, k) => (k in o ? o[k] : () => {}), set: (o, k, v) => ((o[k] = v), true) });
    (world.players as Set<any>).add(player);
    return player;
  };

  // A ghost fills in and submits a personality
  const ghostPlayer = makePlayer("volunteer");
  makeObserver(ghostPlayer).forceMove(at(0));
  runVerb(ghostPlayer, "paisetup", {});
  await handleUIAction(ghostPlayer, "pairecruit:main", "new", { option: "name", value: "Buddy<b>" });
  await handleUIAction(ghostPlayer, "pairecruit:main", "new", { option: "submit" });
  const candidate = paiCandidates.find((c) => c.userkey === "volunteer");
  assert.ok(candidate?.ready, "submitted");
  assert.equal(candidate?.name, "Buddyb", "sanitized");

  // The card's holder asks for a personality: the ghost hears about it and the holder sees the candidate
  const owner = world.spawn<any>("/mob/living/carbon/human", at(1));
  const ownerPlayer = makePlayer("owner");
  ownerPlayer.setMob(owner);
  const card = world.spawn<any>("/obj/item/paicard", at(1));
  owner.putInHands(card);
  findPai(card, owner);
  assert.ok(ghostPlayer.chat.some((c: string) => c.includes("is requesting a pAI personality")), "ghosts with the pAI role hear about it");
  assert.ok(ownerPlayer.windows.at(-1).data.html.includes("Download Buddyb"), "the candidate is listed");
  const pai: any = downloadPai(owner, "volunteer", card);
  assert.ok((pai as unknown) instanceof Pai, "downloaded");
  assert.equal(card.pai, pai);
  assert.equal(pai.loc, card, "lives in the card");
  assert.equal(pai.name, "Buddyb");
  assert.equal(ghostPlayer.mob, pai, "the ghost is the pAI now");
  assert.equal(mindOf(pai).assignedRole, "pAI");
  assert.ok(!paiCandidates.includes(candidate!), "the candidate is used up");
  assert.equal(pai.laws.zeroth, "Serve your master.");
  assert.deepEqual(pai.laws.supplied, ["None."]);
  assert.ok(!pai.binarycheck(), "no binary");
  assert.ok(!pai.radio.channels.Security, "no department channels");

  // Imprinting: whoever holds the card presses their thumb to it
  await card.topic(owner, { setdna: 1, card: card.id });
  assert.equal(pai.master, owner.realName, "imprinted");
  assert.ok(pai.masterDna, "with their DNA");
  assert.ok(!pai.emittersemicd, "binding frees the emitters");

  // The radio switches
  await card.topic(owner, { toggle_transmit: 1, card: card.id });
  assert.ok(!pai.canTransmit && pai.radio.wires.isCut("Transmit"), "transmission off: the transmit wire is cut");
  await card.topic(owner, { toggle_receive: 1, card: card.id });
  assert.ok(!pai.canReceive && pai.radio.wires.isCut("Receive"), "reception off: the receive wire is cut");

  // Buying software
  await pai.topic({ software: "buy", sub: 1, buy: "security HUD" });
  assert.equal(pai.ram, 80);
  assert.ok(pai.software.includes("security HUD"));
  await pai.topic({ software: "securityhud", sub: 0, toggle: 1 });
  assert.ok(seesHud(pai, HudType.Security) && !seesHud(pai, HudType.Medical), "the facial recognition overlay");
  for (const s of ["universal translator", "door jack"]) await pai.topic({ software: "buy", sub: 1, buy: s });
  assert.equal(pai.ram, 20);
  await pai.topic({ software: "buy", sub: 1, buy: "medical HUD" });
  assert.equal(pai.ram, 0);
  await pai.topic({ software: "buy", sub: 1, buy: "crew manifest" });
  assert.equal(pai.temp, null, "the error was shown and cleared");
  assert.ok(!pai.software.includes("crew manifest"), "not enough RAM");
  await pai.topic({ software: "translator", sub: 0, toggle: 1 });
  assert.ok(pai.getLanguageHolder().omnitongue, "understands everything, permanently");

  // The remote signaller stays in its band
  await pai.topic({ software: "signaller", code: 500 });
  assert.equal(pai.signaler.code, 100);
  await pai.topic({ software: "signaller", freq: 10 });
  assert.equal(pai.signaler.frequency, 1467);

  // The holochassis: it folds out of its holder's hands and takes damage for the card
  assert.ok(pai.foldOut(), "folded out");
  assert.ok(pai.holoform);
  assert.equal(pai.loc, at(1), "standing on the floor");
  assert.equal(card.loc, pai, "the card inside the hologram");
  assert.ok(!owner.held.includes(card));
  pai.adjustBruteLoss(15);
  assert.equal(pai.emitterhealth, 5);
  assert.equal(pai.getBruteLoss(), 15);
  pai.updateHealth();
  assert.equal(pai.health, pai.maxHealth - 30, "health is the emitter's integrity, counted for brute and burn");
  assert.equal(pai.adjustToxLoss(50), 0, "no toxins in a hologram");
  pai.adjustFireLoss(10);
  assert.ok(!pai.holoform, "the overloaded emitters fold it back in");
  assert.equal(pai.loc, card);
  assert.equal(card.loc, at(1));
  pai.emittersemicd = false;
  assert.ok(!pai.foldOut(), "the emitters are too unstable");
  for (let i = 0; i < 40; i++) pai.process();
  pai.canholo = false;
  assert.ok(!pai.foldOut(), "the master turned the projectors off");
  pai.canholo = true;

  // Door jack: the cable drops to the floor, someone plugs it into an airlock, and the hack runs
  const door = world.spawn<any>("/obj/machinery/door/airlock", at(2));
  await pai.topic({ software: "doorjack", cable: 1, sub: 0 });
  assert.ok(pai.cable, "cable extended");
  owner.putInHands(pai.cable);
  await door.attackBy(pai.cable, owner);
  assert.equal(pai.cable.machine, door, "plugged in");
  await pai.topic({ software: "doorjack", jack: 1, sub: 0 });
  assert.ok(pai.hacking && pai.hackdoor === door, "hacking");
  for (let i = 0; i < 25; i++) pai.processHack();
  assert.ok(!pai.hacking, "hack complete");
  assert.ok(door.operating || !door.density, "the door is opening");

  // An EMP silences it
  pai.empAct(2);
  assert.ok(pai.silent > 0);
  const said = pai.client.chat.length;
  pai.say("hello");
  assert.ok(pai.client.chat.slice(said).some((c: string) => c.includes("Communication circuits remain unitialized.")));

  // Wiping: the pAI is gone and the card goes dark
  pai.qdel();
  assert.equal(card.pai, null, "the card is empty");
  assert.ok(card.buildOverlays().some((o: any) => o.state === "pai-off"));

  // A pAI spawned on its own gets a card to live in
  const loose: any = world.spawn<any>("/mob/living/silicon/pai", at(3));
  assert.ok(loose.card?.isType("/obj/item/paicard") && loose.loc === loose.card, "a card of its own");
  assert.equal(loose.card.loc, at(3));
});

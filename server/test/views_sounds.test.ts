// The arrivals shuttle cycle, the stasis unit, the fullscreen overlays, object hit sounds, welding visors, carried
// lights, sound file names, emote sounds and the ship hum on spawning
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("views and sounds", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { Stat } = await import("../src/engine/mob");
  const { SSshuttle: shuttles } = await import("../src/game/shuttle/emergency");
  const { ShuttleMode } = await import("../src/game/shuttle/shuttle");
  const { inStasis } = await import("../src/game/machinery/stasis");
  const { soundFile } = await import("../src/engine/sound_files");
  const { runEmote } = await import("../src/game/emote");
  await bootGame();
  const lvl = world.loadSpaceLevel("views test", "space", 30, 30, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const player = (userkey: string) => {
    const p = new Player(userkey, userkey, `id_${userkey}`, null, null) as any;
    p.send = () => {};
    p.inLobby = false;
    p.sounds = [] as any[];
    p.sendSound = (s: any) => p.sounds.push(s);
    p.conn = {};
    return p;
  };

  // Sound files resolve whatever their case
  assert.equal(soundFile("sound/effects/Glassknock"), "sound/effects/glassknock");
  assert.equal(soundFile("sound/items/AirHorn.ogg"), "sound/items/airhorn");

  // Spawning into a body starts the ship hum
  const hp = player("hummer");
  const h = world.spawn<any>("/mob/living/carbon/human", at(5, 5));
  hp.setMob(h);
  assert.ok(hp.sounds.some((s: any) => s.file.includes("shipambience") && s.loop), "the hum");

  // Emotes: claps and laughs have their sounds
  const heard: string[] = [];
  h.playSound = (f: string) => heard.push(f);
  runEmote(h, "clap", false);
  h.gender = "female";
  (runEmote as any)(h, "laugh", false);
  assert.ok(heard.some((f) => /misc\/clap\d/.test(f)) && heard.includes("sound/voice/human/womanlaugh.ogg"), heard.join(","));

  // The fullscreen overlays
  h.adjustBruteLoss?.(20) ?? (h.bruteLoss = 20);
  h.adjustOxyLoss(30);
  h.updateHealth();
  const sc = h.fullscreenData().map((s: any) => s.state);
  assert.ok(sc.includes("brutedamageoverlay2") && sc.includes("oxydamageoverlay3"), sc.join(","));
  // A welding helmet down impairs; flipped up it doesn't
  const weld = world.spawn<any>("/obj/item/clothing/head/welding", at(5, 5));
  h.equipToSlot(weld, "head", true);
  assert.equal(h.screens.get("tint")?.severity, 2, "visor down");
  weld.attackSelf(h);
  assert.ok(weld.up && weld.tint === 0 && !h.screens.has("tint"), "visor up");
  // A carried light shines from its holder
  const torch = world.spawn<any>("/obj/item/flashlight", at(5, 5));
  h.putInHands(torch);
  torch.on = false;
  torch.attackSelf(h);
  assert.ok(torch.lightRange > 0 && h.appearance().lights?.length === 1, "the holder carries the light");

  // Hitting things: the original's play_attack_sound
  const played = (o: any) => {
    const l: string[] = [];
    o.playSound = (f: string) => l.push(f);
    return l;
  };
  const grille = world.spawn<any>("/obj/structure/grille", at(10, 10));
  const gl = played(grille);
  grille.takeDamage(5, "brute", "melee");
  assert.deepEqual(gl, ["sound/effects/grillehit.ogg"]);
  const crate = world.spawn<any>("/obj/structure/closet/crate", at(11, 10));
  const cl = played(crate);
  crate.takeDamage(5, "brute", "melee");
  crate.takeDamage(5, "brute", "bomb");
  assert.deepEqual(cl, ["sound/weapons/smash.ogg"], "smash, and explosions are silent");

  // The stasis unit holds a body still
  const unit = world.spawn<any>("/obj/machinery/stasis", at(15, 15));
  unit.powered = () => true;
  unit.powerChange();
  const sleeper = world.spawn<any>("/mob/living/carbon/human", at(15, 15));
  await unit.mouseDrop(sleeper, sleeper);
  assert.ok(sleeper.buckledTo === unit && inStasis(sleeper), "frozen");
  assert.ok(sleeper.incapacitated() && sleeper.screens !== undefined, "can't act");
  sleeper.death();
  const tod = sleeper.timeOfDeath;
  await new Promise((r) => setTimeout(r, 20));
  unit.unbuckleMob(sleeper);
  assert.ok(!inStasis(sleeper) && sleeper.timeOfDeath > tod, "the clock on death stopped while frozen");
  assert.equal(sleeper.stat, Stat.Dead);

  // The arrivals shuttle: leaves when nobody's aboard, waits in hyperspace, comes back for a latejoiner
  const sh = shuttles.arrivals!;
  assert.ok(sh, "an arrivals shuttle");
  const homeZ = sh.z;
  sh.check();
  assert.equal(sh.mode, ShuttleMode.Igniting);
  sh.timer = -1;
  sh.check();
  assert.ok(sh.mode === ShuttleMode.Call && sh.inTransit() && sh.z !== homeZ, "in hyperspace");
  const lp = player("latejoiner");
  world.players.add(lp);
  const newbie = world.spawn<any>("/mob/living/carbon/human", null);
  lp.setMob(newbie);
  // SendToLateJoin(): one of the shuttle's seats, buckled in
  const { sendToLateJoin } = await import("../src/game/jobs");
  sendToLateJoin(newbie);
  world.events.emit("latejoin", newbie, null, sh.mode !== ShuttleMode.Call);
  assert.ok(lp.sounds.some((s: any) => s.file.toLowerCase().includes("approachingtg")), "Approaching");
  assert.ok(newbie.buckledTo, "buckled into a seat");
  sh.check();
  assert.ok(sh.timeLeft(1) <= 5500 && sh.timeLeft(1) > 0, "on approach");
  sh.timer = -1;
  sh.check();
  assert.ok(!sh.inTransit() && sh.z === homeZ && newbie.z === homeZ, "docked with the new arrival");
  assert.equal(sh.currentDock, "arrivals_stationary");
  world.players.delete(lp);
});

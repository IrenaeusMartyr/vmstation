// How sounds carry (game/sound.dm): the range, the volume lost with distance and thin air, the pitch, who hears them
// and where, the sounds everyone hears, and some of the things that make them
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("how sounds carry", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playSoundLocal, soundToPlayingPlayers } = await import("../src/engine/sound");
  const { priorityAnnounce } = await import("../src/game/announce");
  const { applyStatus, removeStatus } = await import("../src/game/status_effects");
  const { getSqueak } = await import("../src/game/components/squeak");
  await bootGame();
  const lvl = world.loadSpaceLevel("sound test", "space", 40, 40, []);
  for (const t of lvl.turfs) if (t) world.changeTurf(t, "/turf/open/floor/plasteel");
  const at = (x: number, y: number) => world.turfAt(x, y, lvl.z) as any;
  const player = (userkey: string, body: any) => {
    const p = new Player(userkey, userkey, `id_${userkey}`, null, null) as any;
    p.send = () => {};
    p.inLobby = false;
    p.conn = {};
    p.sounds = [] as any[];
    p.setMob(body);
    p.sendSound = (s: any) => p.sounds.push(s);
    p.heard = () => p.sounds.splice(0);
    world.players.add(p);
    return p;
  };
  const h = world.spawn<any>("/mob/living/carbon/human", at(20, 20));
  const p = player("listener", h);
  const FILE = "sound/effects/bang.ogg";
  const air = world.pressureAt;
  world.pressureAt = () => 101.325;

  // Seven tiles and no further, at full volume and with its direction
  world.playSound(at(27, 20), FILE, 50);
  assert.deepEqual(p.heard(), [{ file: "sound/effects/bang", volume: 50, dx: 7, dy: 0, falloff: 1 }]);
  world.playSound(at(28, 20), FILE, 50);
  assert.equal(p.heard().length, 0, "out of range");
  // Extra range carries it, two points quieter with each tile past the screen
  world.playSound(at(30, 20), FILE, 50, false, 5);
  assert.equal(p.heard()[0].volume, 44);
  world.playSound(at(24, 20), FILE, 50, false, -4);
  assert.equal(p.heard().length, 0, "less range than that");
  // Nothing's louder than 100, and what has faded away isn't sent
  world.playSound(at(21, 20), FILE, 150);
  assert.equal(p.heard()[0].volume, 100);
  world.playSound(at(35, 20), FILE, 10, false, 20);
  assert.equal(p.heard().length, 0, "faded");

  // Pitch: random unless one is given, and only for a sound that varies
  world.playSound(at(21, 20), FILE, 50, true);
  assert.equal(p.heard()[0].vary, true);
  world.playSound(at(21, 20), FILE, 50, true, 0, { frequency: -1 });
  const reversed = p.heard()[0];
  assert.ok(reversed.frequency === -1 && !reversed.vary, "backwards");
  world.playSound(at(21, 20), FILE, 50, false, 0, { frequency: 0.5 });
  assert.equal(p.heard()[0].frequency, undefined);

  // Thin air muffles it; space is silent but to whoever touches the source
  world.pressureAt = () => (101.325 + 10) / 2;
  world.playSound(at(25, 20), FILE, 50);
  assert.ok(Math.abs(p.heard()[0].volume - 25) < 0.01, "half the air");
  world.pressureAt = () => 0;
  world.playSound(at(25, 20), FILE, 50);
  assert.equal(p.heard().length, 0, "silence in space");
  world.playSound(at(21, 20), FILE, 100);
  assert.equal(p.heard()[0].volume, 15, "through the touch");
  world.playSound(at(25, 20), FILE, 50, false, 0, { pressureAffected: false });
  assert.equal(p.heard()[0].volume, 50, "unless the air doesn't matter");
  world.pressureAt = () => 101.325;

  // Only those who could hear speech from there, if walls stop it
  for (let y = 10; y <= 30; y++) world.changeTurf(at(22, y), "/turf/closed/wall");
  world.playSound(at(24, 20), FILE, 50);
  assert.equal(p.heard().length, 1, "walls don't matter");
  world.playSound(at(24, 20), FILE, 50, false, 0, { stoppedByWalls: true });
  assert.equal(p.heard().length, 0, "unless they do");
  for (let y = 10; y <= 30; y++) world.changeTurf(at(22, y), "/turf/open/floor/plasteel");

  // Heard where the body is, not where the eye looks
  h.eye = at(5, 5);
  world.playSound(at(5, 6), FILE, 50);
  assert.equal(p.heard().length, 0, "nothing at the eye");
  world.playSound(at(21, 20), FILE, 50);
  assert.equal(p.heard().length, 1, "but at the body");
  h.eye = null;

  // A sound for one mob has a place only if it comes from a turf
  playSoundLocal(h, h, FILE, 40);
  assert.deepEqual(p.heard(), [{ file: "sound/effects/bang", volume: 40 }]);

  // Sounds for everyone in the round: not for the lobby, nor the deaf
  const lobby = player("lobby", world.spawn<any>("/mob/dead/new_player", null));
  lobby.inLobby = true;
  const deaf = player("deaf", world.spawn<any>("/mob/living/carbon/human", at(3, 3)));
  deaf.mob.canHear = () => false;
  for (const x of [p, lobby, deaf]) x.heard();
  soundToPlayingPlayers("sound/machines/alarm.ogg", 30, { channel: "ark", loop: true });
  assert.deepEqual(p.heard(), [{ file: "sound/machines/alarm", volume: 30, channel: "ark", loop: true }]);
  assert.ok(!lobby.heard().length && !deaf.heard().length, "only who's playing and can hear");
  // Announcements are at full volume, and don't cut each other off
  priorityAnnounce("Test.", "", "sound/ai/commandreport.ogg");
  const chime = p.heard().find((s: any) => s.file.includes("commandreport"));
  assert.ok(chime && chime.volume === 100 && !chime.channel, JSON.stringify(chime));
  world.players.delete(lobby);
  world.players.delete(deaf);

  // The bike horn squeaks in use
  const horn = world.spawn<any>("/obj/item/bikehorn", at(20, 20));
  h.putInHands(horn);
  p.heard();
  getSqueak(horn)!.lastUse = -100; // time stands still in a test
  horn.useInHand(h);
  assert.ok(p.heard().some((s: any) => s.file === "sound/items/bikehorn" && s.volume === 50), "honk");

  // Blood-drunk: ten times the health and the wounds for a second, with a heartbeat as it starts
  h.adjustBruteLoss(20);
  const before = h.health;
  applyStatus(h, "blooddrunk");
  assert.ok(p.heard().some((s: any) => s.file === "sound/effects/singlebeat" && s.volume === 40), "heartbeat");
  assert.equal(h.maxHealth, 1000);
  assert.ok(Math.abs(h.getBruteLoss() - 200) < 0.01);
  removeStatus(h, "blooddrunk");
  assert.ok(h.maxHealth === 100 && Math.abs(h.health - before) < 0.01, "as it was");

  world.pressureAt = air;
  world.players.delete(p);
});

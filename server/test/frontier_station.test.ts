// The old station in the Lantern Reach (docs/2026-12-21-frontier.md): the other game's station, moored beside, held by
// department, and worked on by whoever signs on with it
import { after, test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_GAME = "frontier";
process.env.VMSTATION_MIMIC_PRODUCTION = "false";
process.env.VMSTATION_ALL_GHOST_ROLES = "false";
process.env.VMSTATION_NO_RUINS = "1";

after(() => void setTimeout(() => process.exit(), 200));

test("the old station", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { settings } = await import("../src/config");
  const { Player } = await import("../src/net/player");
  const { SSticker } = await import("../src/game/ticker");
  const { isStationLevel } = await import("../src/game/levels");
  const { sectors, sectorOfLevel, docksFor, publicDocks } = await import("../src/game/overmap/overmap");
  const { SSshuttle } = await import("../src/game/shuttle/emergency");
  const { docks } = await import("../src/game/shuttle/shuttle");
  const MU = await import("../src/game/frontier/muster");
  const OS = await import("../src/game/frontier/oldstation");
  const MK = await import("../src/game/frontier/markers");
  const F = await import("../src/game/frontier/factions");
  const Y = await import("../src/game/frontier/systems");
  settings.game.frontierRivals = false;
  settings.game.frontierCamps = false;
  await bootGame();
  const join = (key: string, faction: string, post: string) => {
    const p: any = new Player(key, key, `id_${key}`, null, null as any);
    p.inLobby = true;
    Object.defineProperty(p, "connected", { value: true, configurable: true });
    p.toChat = () => {};
    p.send = () => {};
    world.players.add(p);
    MU.musterAction(p, "muster", { faction, post });
    return p;
  };
  const bob = join("bob", "station", "Station Engineer");
  const ann = join("ann", "nanotrasen", "surveyor");
  const board = MU.musterPacket(bob);
  assert.deepStrictEqual(board.mine, { faction: "station", post: "Station Engineer" });
  assert.strictEqual(board.station!.crew, 1);
  const titles = board.station!.departments.flatMap((D) => D.posts.map((P) => P.title));
  for (const t of ["Captain", "Clown", "Virologist", "Chaplain", "AI", "Cyborg", "Shaft Miner"]) assert.ok(titles.includes(t), t);
  assert.strictEqual(new Set(titles).size, titles.length, "each job once");
  await SSticker.setupRound();

  // ---- the place ----
  const s = sectors.get(OS.OLD_STATION)!;
  assert.ok(s && isStationLevel(s.levels[0]), "a sector of its own");
  assert.strictEqual(sectorOfLevel(sectors.get("candlewick")!.levels[0])!.id, "candlewick");
  assert.ok(!isStationLevel(sectors.get("candlewick")!.levels[0]), "Candlewick isn't it");
  const marks = MK.markersOn(s);
  assert.deepStrictEqual(marks.map((M) => M.markerName).sort(), OS.DEPARTMENTS.map((D) => D.name).sort(), "a marker to a department");
  assert.ok(docks.has(OS.MOORING) && publicDocks.has(OS.MOORING));
  for (const st of Y.states.values()) if (st.spec.flagship && !st.spec.world) assert.ok(docksFor(st.S, s).some((D) => D.mapId === OS.MOORING), `${st.spec.name} fits the mooring`);
  for (const id of ["emergency", "supply", "mining", "arrivals"]) assert.ok(SSshuttle.getShuttle(id) || (SSshuttle as any)[id], `the ${id} shuttle`);

  // ---- working there ----
  assert.ok(isStationLevel(bob.mob.z), "bob wakes on the station");
  assert.strictEqual(bob.mob.mind.assignedRole, "Station Engineer");
  assert.strictEqual(F.factionOfMob(bob.mob), null, "and works for no flag");
  assert.strictEqual(Y.stateAboard(ann.mob)?.faction, "nanotrasen", "ann is aboard her ship");
  const cat = join("cat", "nanotrasen", "nothing");
  MU.musterAction(cat, "muster", { faction: "station", post: "Clown" });
  for (let i = 0; i < 20 && cat.inLobby; i++) await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(cat.mob?.mind?.assignedRole, "Clown", "and may join late");
  const Q = join("dan", "nanotrasen", "nothing");
  MU.musterAction(Q, "muster", { faction: "station", post: "AI" });
  assert.ok(Q.inLobby || Q.mob, "an AI late is refused, or housed");

  // ---- whose doors ----
  const door = (n: number) => [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/door/airlock") && isStationLevel(a.z) && a.reqAccess?.length === 1 && a.reqAccess[0] === n) as any;
  const brig = door(63) ?? door(1);
  const lab = door(47) ?? door(7);
  const maint = door(12);
  assert.ok(brig && lab && maint);
  assert.strictEqual(brig.allowed(ann.mob), false);
  assert.strictEqual(maint.allowed(ann.mob), true, "the tunnels are on the latch");
  const M = marks.find((m) => m.markerName === "the Security Wing")!;
  (M as any).holder = "nanotrasen";
  assert.strictEqual(brig.allowed(ann.mob), true, "the brig opens to whoever's flag is in it");
  assert.strictEqual(lab.allowed(ann.mob), false, "and the lab doesn't");
  assert.strictEqual(brig.allowed(bob.mob), false, "a flag does nothing for the station's own");
  (M as any).holder = null;
  assert.strictEqual(brig.allowed(ann.mob), false);
});

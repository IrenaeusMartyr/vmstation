// The admin Secrets panel (admin/secrets.dm), highlander (onlyone.dm, antagonists/highlander) and ancap mode
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("secrets panel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Highlander } = await import("../src/game/antag/highlander");
  const { Player } = await import("../src/net/player");
  const { handleUIAction } = await import("../src/game/ui");
  const sec = await import("../src/admin/secrets");
  const { secretsLogs } = await import("../src/admin/secrets_logs");
  const { stationName } = await import("../src/game/station_name");
  const { SSnightshift } = await import("../src/game/nightshift");
  const { JOBS } = await import("../src/game/jobs");
  const { ACCESS } = await import("../src/game/access");
  const { movementRemap } = await import("../src/net/input");
  const { settings } = await import("../src/config");
  const { SSticker } = await import("../src/game/ticker");
  const { economyFlags } = await import("../src/game/economy");
  await bootGame();

  const p: any = new Player("ck_admin", "ck_admin", "id_admin", null, "superadmin" as any);
  const chat: string[] = [];
  const windows: any[] = [];
  p.toChat = (m: string) => chat.push(m);
  p.openWindow = (w: any) => windows.push(w);
  p.sendSound = () => {};
  const run = (secret: string, value?: string) => handleUIAction(p, "secrets", "run", value === undefined ? { secret } : { secret, value });

  // The panel lists every section for a superadmin
  sec.openSecrets(p);
  const html = windows.at(-1).data.html;
  for (const s of ["General Secrets", "Admin Secrets", "Shuttles", "Fun Secrets", "Security Level Elevated", "Rename Station Name", "Chinese Cartoons"]) assert.ok(html.includes(s), s);
  // A moderator sees only the general ones
  const mod: any = new Player("ck_mod", "ck_mod", "id_mod", null, "moderator" as any);
  mod.openWindow = (w: any) => windows.push(w);
  sec.openSecrets(mod);
  assert.ok(!windows.at(-1).data.html.includes("Fun Secrets"), "fun secrets need +FUN");

  // Renaming: asks, then renames and announces
  await run("set_name");
  assert.ok(windows.at(-1).data.html.includes("data-prompt"), "asks for a name");
  await run("set_name", "NSS Secrets");
  assert.equal(stationName(), "NSS Secrets");
  await run("night_shift_set", "On");
  assert.ok(SSnightshift.active && !SSnightshift.canFire);
  await run("night_shift_set", "Off");

  // Debug secrets: maint doors and the security cap
  const maint: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/door/airlock/maintenance") && a.reqAccess?.includes(ACCESS.maint_tunnels));
  await run("maint_access_brig");
  assert.deepEqual(maint.reqAccess, [ACCESS.brig]);
  await run("infinite_sec");
  assert.equal(JOBS.get("Security Officer")!.totalPositions, -1);

  // Movement, bomb cap, lights
  await run("flipmovement", "Yes");
  assert.equal(movementRemap.get(1), 2, "north becomes south");
  await run("resetmovement", "Yes");
  assert.equal(movementRemap.size, 0);
  await run("changebombcap", "12");
  assert.deepEqual([settings.game.bombCap.devastation, settings.game.bombCap.heavy, settings.game.bombCap.light], [3, 6, 12]);
  const light: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/light") && a.z === world.stationZ);
  await run("blackout");
  assert.equal(light.status, 2, "broken");
  await run("whiteout");
  assert.equal(light.status, 0, "fixed");

  // Unpowering empties every station SMES
  const smes: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/power/smes") && a.z === world.stationZ);
  if (smes) {
    await run("unpower");
    assert.equal(smes.charge, 0);
    await run("quickpower");
    assert.equal(smes.charge, smes.capacity);
  }

  // Egalitarian station: no access on hallway doors
  const door: any = [...world.atoms.values()].find((a: any) => a.isType("/obj/machinery/door/airlock") && a.z === world.stationZ && a.reqAccess?.length && !["/area/bridge", "/area/crew_quarters", "/area/security/prison"].some((t) => a.getTurf()?.area?.isType(t)));
  await run("eagles");
  assert.equal(door.reqAccess.length, 0, "egalitarian");

  // Everyone gets dwarf beards; the log shows what was used
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t));
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  await run("dorf");
  assert.equal(h.facialHairStyle, "Dward Beard");
  assert.ok(secretsLogs.admin.some((l) => l.includes("used secret dorf")));

  // Ancap: a sleeper bills its occupant, and throws them out when they can't pay
  await run("ancap");
  assert.ok(economyFlags.fullAncap);
  const { checkNapViolations } = await import("../src/game/economy");
  let thrown = false;
  assert.equal(checkNapViolations({ occupant: { getIdCard: () => null }, stateOpen: false, say() {} }, 5, "MED", () => (thrown = true)), false);
  assert.ok(thrown, "no ID, no service");
  await run("ancap");

  // There can only be one
  SSticker.phase = "playing" as any;
  const hp: any = { mob: h, userkey: "scot", toChat() {}, sendSound() {}, playSoundLocal() {} };
  h.client = new Proxy(hp, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  world.players.add(h.client);
  h.userkey = "scot";
  await run("onlyone");
  assert.ok(h.mind?.hasAntagDatum(Highlander), "a highlander");
  assert.ok(h.held.some((i: any) => i?.isType("/obj/item/claymore/highlander")), "claymore in hand");
  assert.ok(h.slots.w_uniform?.isType("/obj/item/clothing/under/costume/kilt/highlander"), "kilt");
  assert.ok(h.hasTrait(Trait.NoGuns), "TRAIT_NOGUNS");
  const sword: any = h.held.find((i: any) => i?.isType("/obj/item/claymore/highlander"));
  sword.addNotch(h);
  assert.equal(sword.name, "notched claymore");
  world.players.delete(h.client);
});

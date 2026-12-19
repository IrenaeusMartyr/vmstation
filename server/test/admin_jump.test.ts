// verbs/adminjump.dm: jumping to an area, a turf, a mob, coordinates and a player; getting a mob or a player; sending
// a mob to an area; and the right click entries
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin jump", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { runVerb, adminContextItems } = await import("../src/game/verbs");
  await bootGame();

  const floors = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.density);
  const here: any = floors[0];
  const there: any = floors.find((t: any) => t.area !== here.area)!;
  const admin: any = new Player("ck_jumper", "ck_jumper", "id_j", null, "superadmin" as any);
  const chat: string[] = [];
  admin.toChat = (m: string) => chat.push(m);
  admin.send = () => {};
  const ah: any = world.spawn("/mob/dead/observer", here);
  admin.mob = ah;
  ah.client = admin;
  world.players.add(admin);
  const bob: any = world.spawn("/mob/living/carbon/human", there);
  bob.realName = bob.name = "Bob";
  const bp: any = new Player("ck_bobj", "ck_bobj", "id_bj", null, null as any);
  bp.toChat = () => {};
  bp.send = () => {};
  Object.defineProperty(bp, "connected", { get: () => true });
  bp.mob = bob;
  bob.client = bp;
  bob.userkey = "ck_bobj";
  world.players.add(bp);

  let answers: (string | null)[] = [];
  prompts.choose = async (_u: any, _t: string, options: string[]) => {
    const a = answers.shift() ?? null;
    return a === null ? null : (options.find((o) => o.startsWith(a)) ?? null);
  };
  prompts.num = async () => {
    const a = answers.shift();
    return a == null ? null : Number(a);
  };
  const run = async (verb: string, args: Record<string, unknown> = {}, ...a: (string | null)[]) => {
    answers = a;
    runVerb(admin, verb, args);
    await new Promise((r) => setTimeout(r, 10));
  };

  // Jump to an area: somewhere open in it
  await run("admin_jumptoarea", {}, `${there.area.name} [`);
  assert.equal(ah.getTurf().area, there.area);
  assert.ok(chat.some((c) => c.includes("jumped to") && c.includes(there.area.name)));
  // A turf, a mob, coordinates, a player
  await run("admin_jumptoturf", { id: here.id });
  assert.equal(ah.getTurf(), here);
  await run("admin_jumptomob", { id: bob.id });
  assert.equal(ah.getTurf(), there);
  await run("admin_jumptocoord", {}, String(here.x), String(here.y), String(here.z));
  assert.equal(ah.getTurf(), here);
  assert.ok(chat.at(-1)!.includes(`jumped to coordinates ${here.x}, ${here.y}, ${here.z}`));
  await run("admin_jumptokey", {}, "ck_bobj");
  assert.equal(ah.getTurf(), there);

  // Get a mob, get a player
  ah.forceMove(here);
  await run("admin_getmob", { id: bob.id });
  assert.equal(bob.getTurf(), here);
  bob.forceMove(there);
  await run("admin_getkey", {}, "ck_bobj");
  assert.equal(bob.getTurf(), here);
  assert.equal(ah.getTurf(), here);

  // Send a mob to an area
  await run("admin_sendmob", { id: bob.id }, `${there.area.name} [`);
  assert.equal(bob.getTurf().area, there.area);
  assert.ok(chat.at(-1)!.includes("teleported") && chat.at(-1)!.includes(there.area.name));

  // The right click entries
  const items = adminContextItems.flatMap((f) => [...f(admin, bob), ...f(admin, here)]);
  for (const v of ["admin_getmob", "admin_sendmob", "admin_jumptoturf"]) assert.ok(items.some((i) => i.verb === v), v);
});

// admin rights: original R_* flags per rank, the Server tab is superadmin/gamemaster only
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("admin rights", async () => {
  const { bootGame } = await import("../src/game/index");
  const { Player } = await import("../src/net/player");
  const { handleUIAction } = await import("../src/game/ui");
  const R = await import("../src/admin/rights");
  const { Master } = await import("../src/controllers/master");
  await bootGame();
  const mk = (rank: any) => {
    const p = new Player(`ck_${rank}`, `ck_${rank}`, `id_${rank}`, null, rank);
    const out = { chat: [] as string[], windows: [] as any[] };
    (p as any).toChat = (m: string) => out.chat.push(m);
    (p as any).openWindow = (w: any) => out.windows.push(w);
    (p as any).updateWindow = (_id: string, data: any) => out.windows.push({ data });
    (p as any).closeWindow = () => {};
    return { p, out };
  };
  // Only superadmin and gamemaster hold R_SERVER
  for (const r of ["mentor", "moderator", "admin", "developer"]) assert.equal(R.rightsOf(r as any) & R.R_SERVER, 0, `${r} has no SERVER`);
  assert.ok(R.rightsOf("superadmin") & R.R_SERVER);
  assert.equal(R.rightsOf("gamemaster"), R.R_EVERYTHING);
  assert.equal(R.parseRights("ADMIN BAN -BAN"), R.R_ADMIN);

  const admin = mk("admin");
  await handleUIAction(admin.p, "admin", "console", { line: "status" });
  assert.ok(admin.out.chat.some((m) => m.includes("do not have the rights")), "admin cannot use the console");
  await handleUIAction(admin.p, "admin", "refresh", {});
  const data = admin.out.windows.at(-1).data;
  assert.equal(data.server, null, "no server data for admin");
  assert.equal(data.can.server, false);

  const sa = mk("superadmin");
  await handleUIAction(sa.p, "admin", "console", { line: "who" });
  await handleUIAction(sa.p, "admin", "refresh", {});
  const sd = sa.out.windows.at(-1).data;
  assert.ok(sd.server.log.some((l: string) => l === "> who"), "console output logged");
  // Op needs PERMISSIONS, which superadmin lacks
  await handleUIAction(sa.p, "admin", "console", { line: "op someone admin" });
  sd.server = null;
  await handleUIAction(sa.p, "admin", "refresh", {});
  assert.ok(sa.out.windows.at(-1).data.server.log.some((l: string) => l.includes("do not have the rights to use op")));

  // Debug tab: pausing a subsystem
  const dev = mk("developer");
  const ss = Master.subsystems[0];
  await handleUIAction(dev.p, "admin", "sspause", { name: ss.name });
  assert.equal(ss.canFire, false, "developer can pause subsystems");
  await handleUIAction(dev.p, "admin", "sspause", { name: ss.name });
  assert.equal(ss.canFire, true);
  await handleUIAction(dev.p, "admin", "kick", { userkey: "nobody" });
  assert.ok(dev.out.chat.some((m) => m.includes("do not have the rights")), "developer has no ADMIN");

  // Deadmin, and back
  const { deadmin, readmin } = await import("../src/admin/deadmin");
  deadmin(sa.p);
  assert.equal(sa.p.rank, null);
  assert.equal(sa.p.isAdmin(), false);
  readmin(sa.p);
  assert.equal(sa.p.rank, "superadmin");
});

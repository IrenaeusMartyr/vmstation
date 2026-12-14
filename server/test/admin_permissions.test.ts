// The Permissions Panel: adding, re-ranking, re-flagging, deadminning and removing admins, temporarily and in the db, with the log and management tabs
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("permissions panel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const { holderTopic } = await import("../src/admin/topic");
  const { AdminDatum, adminDatums, deadmins } = await import("../src/admin/holder");
  const { rankNamed, adminRanks, R_EVERYTHING, R_ADMIN, R_BAN, R_FUN, R_AUTOADMIN } = await import("../src/admin/rights");
  const { db } = await import("../src/database/db");
  await bootGame();

  const mk = (userkey: string) => {
    const p: any = new Player(userkey, userkey, `id_${userkey}`, null, null);
    p.chat = [] as string[];
    p.windows = [] as any[];
    p.toChat = (m: string) => p.chat.push(m);
    p.openWindow = (w: any) => p.windows.push(w);
    p.closeWindow = () => {};
    p.updateWindow = () => {};
    p.send = () => {};
    p.sendSound = () => {};
    world.players.add(p);
    playersByUserkey.set(userkey, p);
    return p;
  };
  let answers: unknown[] = [];
  const next = () => (answers.length ? answers.shift()! : null);
  prompts.text = async () => next() as any;
  prompts.alert = async () => next() as any;
  prompts.choose = async () => next() as any;
  prompts.bitfield = async () => next() as any;
  const lastWin = (p: any) => p.windows[p.windows.length - 1];
  const u = `${Date.now() % 1e8}`;

  const gm = mk(`gm${u}`);
  const D = new AdminDatum(rankNamed("gamemaster")!, gm.userkey, true);
  D.associate(gm);
  assert.equal(gm.rank, "gamemaster");
  assert.equal(gm.rights, R_EVERYTHING);
  // the developer excludes AUTOADMIN and starts deadminned
  const dev = new AdminDatum(rankNamed("developer")!, `dev${u}`);
  assert.ok(dev.deadmined && deadmins.has(`dev${u}`));
  assert.ok(!(rankNamed("developer")!.rights & R_AUTOADMIN));

  runVerb(gm, "edit_admin_permissions", {});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(lastWin(gm).id, "holder:editrights");
  assert.match(lastWin(gm).data.html, new RegExp(`gm${u}`));
  assert.match(lastWin(gm).data.html, /\+EVERYTHING|\+BUILDMODE/);

  // a temporary admin: their key, then a rank
  const newguy = mk(`newguy${u}`);
  answers = ["Temporary", `newguy${u}`, "admin"];
  await holderTopic(gm, { editrights: "add" });
  const N = adminDatums.get(`newguy${u}`)!;
  assert.ok(N, gm.chat.join("\n"));
  assert.equal(N.rank.name, "admin");
  N.associate(newguy);
  assert.equal(newguy.rank, "admin");
  assert.ok(gm.chat.some((m: string) => m.includes(`edited the admin rank of newguy${u} to admin temporarily`)));
  // already an admin
  answers = ["Temporary", `newguy${u}`];
  await holderTopic(gm, { editrights: "add" });
  assert.ok(gm.chat.some((m: string) => m.includes("is already an admin.")));

  // a new rank copying the old one's rights
  answers = ["Temporary", "*New Rank*", `Helper${u}`];
  await holderTopic(gm, { editrights: "rank", key: newguy.key });
  assert.equal(N.rank.name, `Helper${u}`);
  assert.ok(adminRanks.some((R) => R.name === `Helper${u}`));
  assert.equal(newguy.rank, `Helper${u}`);
  assert.ok(newguy.rights & R_FUN);

  // temporary flags: a rank of their own
  answers = ["Temporary", R_ADMIN | R_BAN | R_FUN, R_FUN, 0];
  await holderTopic(gm, { editrights: "permissions", key: newguy.key });
  assert.equal(N.rank.name, `Helper${u}(newguy${u})`);
  assert.equal(newguy.rights, R_ADMIN | R_BAN);
  assert.equal(N.rank.excludeRights, R_FUN);
  assert.ok(gm.chat.some((m: string) => m.includes(`edited the permissions of newguy${u} temporarily`)));

  // forced deadmin and readmin
  await holderTopic(gm, { editrights: "deactivate", key: newguy.key });
  assert.ok(N.deadmined);
  assert.equal(newguy.rank, null);
  assert.equal(newguy.holdRank, `Helper${u}(newguy${u})`);
  await holderTopic(gm, { editrights: "activate", key: `newguy${u}` });
  assert.ok(!N.deadmined);
  assert.ok(gm.chat.some((m: string) => m.includes(`forcefully readmined newguy${u}`)));
  // (test players aren't connected, so activate() doesn't find them)
  N.associate(newguy);
  assert.equal(newguy.rank, `Helper${u}(newguy${u})`);

  // the new admin can't edit the gamemaster
  answers = [];
  await holderTopic(newguy, { editrights: "rank", key: gm.key });
  assert.ok(gm.chat.some((m: string) => m.includes("attempted to edit admin permissions without sufficient rights")));

  // permanently: in the db, the rank added, and logged
  answers = ["Permanent", `dbguy${u}`, "moderator"];
  await holderTopic(gm, { editrights: "add" });
  assert.equal(await db.adminRankInDb(`dbguy${u}`), "moderator");
  assert.ok(await db.adminRankRow("moderator"));
  assert.ok(gm.chat.some((m: string) => m.includes(`edited the admin rank of dbguy${u} to moderator permanently`)));
  await holderTopic(gm, { editrightsbrowserlog: 1, editrightspage: 0 });
  assert.match(lastWin(gm).data.html, /Operation add admin on/);
  // permanent flags change every admin of the rank and log the change
  answers = ["Permanent", R_ADMIN | R_FUN, 0, 0];
  await holderTopic(gm, { editrights: "permissions", key: `dbguy${u}` });
  assert.equal(rankNamed("moderator")!.rights, R_ADMIN | R_FUN);
  await holderTopic(gm, { editrightsbrowserlog: 1, editrightspage: 0, editrightsoperation: "change rank flags" });
  assert.match(lastWin(gm).data.html, /Permissions of moderator changed from/);

  // removed permanently, then the unused rank removed from the management tab
  answers = ["Permanent", "Do it"];
  await holderTopic(gm, { editrights: "remove", key: `dbguy${u}` });
  assert.equal(await db.adminRankInDb(`dbguy${u}`), undefined);
  assert.ok(!adminDatums.has(`dbguy${u}`));
  await holderTopic(gm, { editrightsbrowsermanage: 1 });
  assert.match(lastWin(gm).data.html, /Unused ranks/);
  if (!(await db.adminRankHeld("moderator"))) {
    assert.match(lastWin(gm).data.html, /Rank moderator is not held by any admin/);
    answers = ["Do it"];
    await holderTopic(gm, { editrightsbrowsermanage: 1, editrightsremoverank: "moderator" });
    assert.equal(await db.adminRankRow("moderator"), undefined);
  }

  // sync
  await holderTopic(gm, { editrights: "sync", key: newguy.key });
  assert.ok(gm.chat.some((m: string) => m.includes(`Sync of ${newguy.key} successful.`)));
  // removed temporarily
  answers = ["Temporary", "Do it"];
  await holderTopic(gm, { editrights: "remove", key: newguy.key });
  assert.equal(newguy.rank, null);
  assert.ok(!adminDatums.has(`newguy${u}`));
});

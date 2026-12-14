// SDQL2: tokenizing and parsing, SELECT with WHERE and MAP, UPDATE, CALL, DELETE, global procs, EXPLAIN, the options,
// the statpanel and the non-admin refusal
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("SDQL2 queries", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { playersByUserkey } = await import("../src/net/room");
  const { AdminDatum } = await import("../src/admin/holder");
  const { rankNamed } = await import("../src/admin/rights");
  const { statTabsFor } = await import("../src/game/verbs");
  const { markDatum, REF } = await import("../src/admin/view_variables");
  const { sdql2Tokenize } = await import("../src/admin/sdql2/parser");
  const { sdql2Query, sdqlParse, sdql2Queries } = await import("../src/admin/sdql2/query");
  const W = await import("../src/admin/sdql2/wrappers");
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
  const u = `${Date.now() % 1e8}`;
  const gm = mk(`sdqlgm${u}`);
  new AdminDatum(rankNamed("gamemaster")!, gm.userkey, true).associate(gm);
  const lastWin = (p: any) => p.windows[p.windows.length - 1];
  const chat = (p: any) => p.chat.join("\n");

  // the tokenizer: words, symbols, the two character ones and quoted strings
  assert.deepEqual(sdql2Tokenize(null, `SELECT /mob WHERE x >= 3 && name != "a b"`), ["SELECT", "/mob", "WHERE", "x", ">=", "3", "&&", "name", "!=", `"a b"`]);
  assert.deepEqual(sdql2Tokenize(null, "'it''s'"), ["'it's'"]);
  // as written, a double quote is escaped by a following single quote
  assert.deepEqual(sdql2Tokenize(null, `"a"'b"`), [`"a"b"`]);
  assert.equal(sdql2Tokenize(gm, `"unterminated`), null);
  assert.match(chat(gm), /unmatched " in query/);
  // two queries, split on ;
  assert.equal(sdqlParse(gm, sdql2Tokenize(gm, "SELECT /mob; SELECT /obj")!).length, 2);
  // a type that doesn't exist fails the parse, and nothing runs
  gm.chat.length = 0;
  assert.deepEqual(sdqlParse(gm, sdql2Tokenize(gm, "SELECT /obj/nonexistent_sdql_thing")!), []);
  assert.match(chat(gm), /Nonexistant type path/);
  assert.match(chat(gm), /Parsing error on 1\th query/);

  // three horns to query
  const T = world.turfAt(10, 10, 1) ?? [...world.levels[0].turfs].find(Boolean)!;
  const horns = ["sdqlA", "sdqlB", "sdqlC"].map((n) => {
    const H = world.spawn("/obj/item/bikehorn", T);
    H.name = `${n}${u}`;
    return H;
  });

  // SELECT ... WHERE: the admin is told, and the results open in a window with a VV link
  gm.chat.length = 0;
  await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "sdqlA${u}"`);
  assert.match(chat(gm), /Starting query #\d+/);
  assert.match(chat(gm), /SDQL query completed: \d+ objects selected by path, and 1 objects executed on after WHERE keyword selection/);
  // the three combined lines only print when nothing was selected, as written
  assert.doesNotMatch(chat(gm), /combined results/);
  let win = lastWin(gm);
  assert.match(win.id, /^SDQL-result-\d+$/);
  assert.ok(win.data.html.includes(REF(horns[0])));
  assert.match(win.data.html, new RegExp(`sdqlA${u} <font color='gray'>at</font>`));

  // MAP: the names, and a global proc wrapper with a unary minus
  await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "sdqlC${u}" MAP name + "!"`);
  assert.match(lastWin(gm).data.html, new RegExp(`sdqlC${u}!<br>`));
  await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "sdqlC${u}" MAP global._abs(-5) * 2`);
  assert.equal(lastWin(gm).data.html, "10<br>");
  // a list literal, with an assoc value
  await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "sdqlC${u}" MAP [1, 2, "k" : 3]`);
  assert.equal(lastWin(gm).data.html, "[1<br>, 2<br>, k<br> -> ]<br>");

  // nothing selected: the three combined lines go to the admin
  gm.chat.length = 0;
  await sdql2Query(gm, `SELECT /obj/item/bikehorn WHERE name == "nobody${u}"`);
  assert.match(chat(gm), /SDQL query combined results/);
  assert.match(chat(gm), /SDQL combined querys took/);

  // UPDATE ... SET
  await sdql2Query(gm, `UPDATE /obj/item/bikehorn WHERE name == "sdqlA${u}" SET name = "renamed${u}", desc = name`);
  assert.equal(horns[0].name, `renamed${u}`);
  assert.equal((horns[0] as any).desc, `renamed${u}`);

  // CALL: Del() is refused through the admin proc call; another proc runs
  gm.chat.length = 0;
  await sdql2Query(gm, `CALL qdel() ON /obj/item/bikehorn WHERE name == "renamed${u}"`);
  assert.match(chat(gm), /Calling Del\(\) is not allowed/);
  assert.ok(!horns[0].destroyed);
  await sdql2Query(gm, `CALL setMovetype(4) ON /obj/item/bikehorn WHERE name == "renamed${u}"`);
  assert.equal((horns[0] as any).movementType, 4);

  // FROM marked, and the {0x} pointer
  markDatum(gm, horns[2]);
  await sdql2Query(gm, `SELECT * FROM marked MAP name`);
  assert.equal(lastWin(gm).data.html, `sdqlC${u}<br>`);
  const ref = REF(horns[1]).slice(1, -1);
  await sdql2Query(gm, `SELECT * FROM {${ref}} MAP name`);
  assert.equal(lastWin(gm).data.html, `sdqlB${u}<br>`);
  // world variables are refused
  gm.chat.length = 0;
  await sdql2Query(gm, `SELECT * FROM maxx`);
  assert.match(chat(gm), /World variables are not allowed to be accessed/);

  // DELETE
  await sdql2Query(gm, `DELETE /obj/item/bikehorn WHERE name == "sdqlB${u}"`);
  assert.ok(horns[1].destroyed);

  // EXPLAIN prints the tree, and runs nothing
  gm.chat.length = 0;
  await sdql2Query(gm, `EXPLAIN SELECT /obj/item/bikehorn WHERE name == "x"`);
  assert.ok(gm.chat.includes("select"));
  assert.ok(gm.chat.some((m: string) => m.endsWith("where")));

  // USING AUTOGC = KEEP_ALIVE keeps the query for the statpanel, where it can be deleted
  await sdql2Query(gm, `USING AUTOGC = KEEP_ALIVE SELECT /obj/item/bikehorn WHERE name == "sdqlC${u}"`);
  const Q = sdql2Queries[sdql2Queries.length - 1];
  assert.ok(Q);
  const tab = statTabsFor(gm).find((t) => t.name === "SDQL2")!;
  assert.ok(tab);
  assert.equal(tab.lines[0][0], "Access Global SDQL2 List");
  assert.ok(tab.lines.some(([, v]) => /DELETE QUERY \| STATE : ####IDLE \| ALL\/ELIG\/FIN \d+\/1\/1/.test(v)));
  Q.deleteClick(gm);
  assert.ok(Q.destroyed && !sdql2Queries.includes(Q));

  // the wrappers
  assert.equal(W._abs(-3), 3);
  assert.equal(W._copytext("hello", 2, 4), "el");
  assert.equal(W._replacetext("Hello hello", "HELLO", "x"), "x x");
  assert.equal(W._replacetextEx("Hello hello", "hello", "x"), "Hello x");
  assert.equal(W._round(2.5), 3);
  assert.equal(W._rgb(255, 0, 16), "#ff0010");
  assert.equal(W._list_join([1, 2, 3], ","), "");
  assert.equal(W._list_join([1, 2, 3], ",", 1, 0), "1,2,3");
  assert.equal(W._max(1, 5, 3), 5);
  assert.equal(W._userkeyEx("Some_Key-1!"), "Some_Key-1");

  // a non-admin is refused
  const pleb = mk(`sdqlpleb${u}`);
  assert.equal(await sdql2Query(pleb, "SELECT /mob"), false);
});

// client/verbs/ooc.dm, admin/verbs/pray.dm and the chat toggles: OOC with its switches, ignore list, colours, prefix
// check, advertising check and spam filter; praying; the admin notice; the policy window; and the admin chat toggles
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("client verbs", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Stat } = await import("../src/engine/mob");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { runVerb } = await import("../src/game/verbs");
  const speech = await import("../src/game/speech");
  const { showLoginMessages } = await import("../src/game/client_verbs");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const chats = new Map<any, string[]>();
  const windows: any[] = [];
  const join = (name: string, rank: string | null) => {
    const p: any = new Player(name, name, `id_${name}`, null, rank as any);
    const log: string[] = [];
    chats.set(p, log);
    p.toChat = (m: string) => log.push(m);
    p.send = () => {};
    p.sendSound = () => {};
    p.openWindow = (w: any) => windows.push(w);
    Object.defineProperty(p, "connected", { get: () => true });
    const m: any = world.spawn("/mob/living/carbon/human", floor);
    m.realName = m.name = name;
    p.mob = m;
    m.client = p;
    m.userkey = name;
    world.players.add(p);
    return p;
  };
  const admin = join("admina", "superadmin");
  const bob = join("bobby", null);
  const carl = join("carly", null);
  const last = (p: any) => chats.get(p)!.at(-1) ?? "";
  const heard = (p: any, text: string) => chats.get(p)!.some((c) => c.includes(text));
  let answers: (string | null)[] = [];
  prompts.alert = async () => answers.shift() ?? null;
  prompts.choose = async (_u: any, _t: string, options: string[]) => {
    const a = answers.shift() ?? null;
    return a === null ? null : (options.find((o) => o === a) ?? null);
  };
  prompts.text = async () => answers.shift() ?? null;
  const settle = () => new Promise((r) => setTimeout(r, 5));

  // A player's OOC reaches everyone in the stylesheet's colour; an admin's is marked out
  await speech.ooc(bob, "hello there");
  assert.ok(last(carl).includes("<span class='ooc'>") && last(carl).includes("<EM>bobby:</EM>") && last(carl).includes("hello there"));
  await speech.ooc(admin, "admin speaking");
  assert.ok(last(carl).startsWith("<span class='adminooc'><font color=#c43b23>"), last(carl));

  // Something that looks like it was meant for the game is only sent if confirmed
  answers = ["No"];
  await speech.ooc(bob, ";help security");
  assert.ok(!heard(carl, "help security"));
  answers = ["Yes"];
  await speech.ooc(bob, "say what");
  assert.ok(last(carl).includes("say what"));

  // No advertising other servers
  await speech.ooc(bob, "join byond://elsewhere");
  assert.equal(last(bob), "<B>Advertising other servers is not allowed.</B>");
  assert.ok(!heard(carl, "elsewhere"));

  // Ignoring: carl ignores bob, though never an admin
  answers = ["bobby"];
  runVerb(carl, "select_ignore", {});
  await settle();
  assert.deepEqual(carl.prefs.ignoring, ["bobby"]);
  // The original names whoever was listed last rather than the one picked
  assert.equal(last(carl), "You are now ignoring carly on the OOC channel.");
  await speech.ooc(bob, "ignored words");
  assert.ok(!heard(carl, "ignored words") && heard(admin, "ignored words"));
  answers = ["carly"];
  runVerb(carl, "select_ignore", {});
  await settle();
  assert.equal(last(carl), "You can't ignore yourself.");

  // Show/Hide OOC: hidden means neither hearing it nor speaking on it
  runVerb(carl, "listen_ooc", {});
  assert.equal(carl.prefs.listenOoc, false);
  assert.equal(last(carl), "You will no longer see messages on the OOC channel.");
  await speech.ooc(carl, "can't say this");
  assert.equal(last(carl), "<span class='danger'>You have OOC muted.</span>");
  assert.ok(!heard(bob, "can't say this"));
  runVerb(carl, "listen_ooc", {});

  // The admin switches: OOC off for players, then off for the dead
  runVerb(admin, "toggleooc", {});
  assert.ok(heard(bob, "The OOC channel has been globally disabled."));
  await speech.ooc(bob, "silenced");
  assert.equal(last(bob), "<span class='danger'>OOC is globally muted.</span>");
  await speech.ooc(admin, "admins still talk");
  assert.ok(last(bob).includes("admins still talk"));
  runVerb(admin, "toggleooc", {});
  runVerb(admin, "toggleoocdead", {});
  bob.mob.stat = Stat.Dead;
  await speech.ooc(bob, "from beyond");
  assert.equal(last(bob), "<span class='danger'>OOC for dead mobs has been turned off.</span>");
  bob.mob.stat = Stat.Conscious;
  runVerb(admin, "toggleoocdead", {});

  // The player OOC colour
  answers = ["#ffffff"];
  runVerb(admin, "set_ooc", {});
  await settle();
  assert.equal(speech.chatState.oocColor, "#666666", "lightness held to 40%");
  await speech.ooc(bob, "coloured");
  assert.ok(last(admin).startsWith("<font color='#666666'><b>"), last(admin));
  runVerb(admin, "reset_ooc", {});
  assert.equal(speech.chatState.oocColor, null);

  // Spam: past ten messages in five seconds they're dropped, at twenty the sender is muted
  const before = chats.get(admin)!.length;
  // World time stands still here, so start a fresh five second window
  bob.totalCountReset = 0;
  for (let i = 0; i < 21; i++) await speech.ooc(bob, `spam ${i}`);
  assert.equal(chats.get(admin)!.filter((c) => c.includes("spam ")).length, 10);
  assert.ok(chats.get(admin)!.length > before);
  assert.ok(bob.muted & speech.Mute.OOC);
  assert.ok(heard(bob, "You have been auto-muted from OOC by the SPAM AUTOMUTE system."));
  assert.ok(heard(admin, "SPAM AUTOMUTE: auto-muted"));
  await speech.ooc(bob, "muted now");
  assert.equal(last(bob), "<span class='danger'>You cannot use OOC (muted).</span>");

  // Praying reaches the admins, the chaplain's marked out; hidden prayers aren't seen
  runVerb(carl, "pray", { text: "save me" });
  assert.ok(last(admin).includes("PRAYER: ") && last(admin).includes("save me") && last(admin).includes("adminplayeropts"));
  assert.equal(last(carl), "<span class='info'>You pray to the gods: \"save me\"</span>");
  const { mindOf } = await import("../src/game/mind");
  mindOf(carl.mob).assignedRole = "Chaplain";
  runVerb(carl, "pray", { text: "holy words" });
  assert.ok(last(admin).includes("CHAPLAIN PRAYER"));
  runVerb(admin, "toggleprayers", {});
  runVerb(carl, "pray", { text: "unheard" });
  assert.ok(!heard(admin, "unheard"));

  // Admins with deadchat hidden don't see it
  runVerb(admin, "deadchat", {});
  speech.deadchatFrom("Ghosty", "boo", null, null);
  assert.ok(!heard(admin, "boo"));

  // The admin notice: announced, shown on request and on joining
  answers = ["Be nice"];
  runVerb(admin, "set_admin_notice", {});
  await settle();
  assert.ok(heard(bob, "<b>Admin Notice:</b>") && heard(bob, "Be nice"));
  runVerb(bob, "admin_notice", {});
  assert.ok(last(bob).includes("Be nice"));
  showLoginMessages(carl);
  assert.ok(last(carl).includes("Admin Notice:") && last(carl).includes("Be nice"));

  // The policy window, with no rules configured
  runVerb(bob, "policy", {});
  assert.ok(windows.at(-1).data.html.endsWith("No related rules found."));
});

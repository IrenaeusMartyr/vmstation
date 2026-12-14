// datums/mind.dm traitor_panel() and admin/antag_panel.dm: a mind's role, its antagonist categories with the add and
// remove links, admin_add (the custom antagonist's name prompt), objectives added, edited, toggled and deleted through
// admin_edit, the memories, the uplink and the common commands
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("traitor panel", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { mindOf } = await import("../src/game/mind");
  const { SSticker } = await import("../src/game/ticker");
  const { traitorPanel } = await import("../src/admin/traitor_panel");
  const { CustomAntag, antagPrototypes, allAntags } = await import("../src/game/antag/antag");
  const { Traitor } = await import("../src/game/antag/traitor");
  const { Brainwashed } = await import("../src/game/antag/brainwashing");
  const { AssassinateObjective, CustomObjective } = await import("../src/game/antag/objective");
  await bootGame();

  const floor: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && !t.density)!;
  const p: any = new Player("tpadmin", "tpadmin", "id_tpadmin", null, "superadmin" as any);
  const chat: string[] = [];
  let html = "";
  p.toChat = (m: string) => chat.push(m);
  p.send = () => {};
  p.openWindow = (w: any) => (html = w.data.html);
  Object.defineProperty(p, "connected", { get: () => true });
  const adminMob: any = world.spawn("/mob/living/carbon/human", floor);
  p.mob = adminMob;
  adminMob.client = p;
  world.players.add(p);

  const victim: any = world.spawn("/mob/living/carbon/human", floor);
  victim.realName = victim.name = "Tar Get";
  victim.userkey = "target";
  victim.toChat = () => {};
  const mind = mindOf(victim);
  mind.assignedRole = "Assistant";
  // Each act reads the ref off the link the panel drew
  const act = async (action: string, match: RegExp | string = "") => {
    const re = new RegExp(`data-act='${action}' data-p='([^']*)'[^>]*>${typeof match === "string" ? match : match.source}`);
    const m = html.match(re);
    assert.ok(m, `a ${action} link ${match}`);
    await handleUIAction(p, "traitorpanel", action, JSON.parse(m![1].replace(/&quot;/g, '"').replace(/&#39;/g, "'")));
  };

  // Not before the round starts
  SSticker.phase = "lobby" as any;
  traitorPanel(p, mind);
  assert.ok(chat.includes("Not before round-start!"));
  SSticker.phase = "playing" as any;

  // The prototypes stay out of GLOB.antagonists
  const before = allAntags.length;
  const protos = antagPrototypes();
  assert.equal(allAntags.length, before);
  assert.ok(protos.get("Traitor")!.some((A: any) => A instanceof Traitor));
  assert.deepEqual([...protos.keys()], [...protos.keys()].sort(), "categories sorted");

  traitorPanel(p, mind);
  assert.ok(html.includes("<B>Tar Get</B>") && html.includes("Assigned role: Assistant."));
  assert.ok(html.includes("<i><b>Traitor:</b></i> | <span class='highlight'>None</span> | <a href='#' data-act='add_antag'"), "the traitor category offers Traitor");
  assert.ok(html.includes("Disabled in Prefs"));
  assert.ok(!html.includes(">Emergency Response Officer<"), "hidden antagonists aren't offered");
  assert.ok(html.includes("<i><b>Uplink</b></i>:"));

  // The custom antagonist: named on the way in
  prompts.text = async () => "Gremlin";
  await act("add_antag", "Antagonist");
  const custom = mind.hasAntagDatum(CustomAntag)!;
  assert.ok(custom, "a custom antagonist");
  assert.equal(custom.name, "Gremlin");
  assert.ok(html.includes("<span class='bad'>Gremlin</span>") && html.indexOf("<i><b>Custom:</b></i>") < html.indexOf("<i><b>Traitor:</b></i>"), "held categories come first");

  // Objectives: a custom one, its text from admin_edit
  let choices: (string | null)[] = ["custom"];
  prompts.choose = async () => choices.shift() ?? null;
  prompts.text = async () => "Fix the toilets.";
  await act("obj_add", "Add objective");
  assert.ok(custom.objectives[0] instanceof CustomObjective && custom.objectives[0].explanationText === "Fix the toilets.");
  assert.ok(html.includes("<B>1</B>: Fix the toilets."));
  // Toggle it
  await act("obj_completed", "<font color=red>Mark as complete");
  assert.equal(custom.objectives[0].completed, true);
  // Replace it with an assassination of a chosen crewmember, in the same place
  const mark: any = world.spawn("/mob/living/carbon/human", floor);
  mark.realName = mark.name = "Mark Ed";
  mindOf(mark).assignedRole = "Clown";
  choices = ["assasinate", "Mark Ed"];
  await act("obj_edit", "Edit");
  const assassinate = custom.objectives[0] as any;
  assert.ok(assassinate instanceof AssassinateObjective);
  assert.equal(assassinate.target, mark.mind);
  assert.ok(assassinate.explanationText.startsWith("Assassinate Mark Ed"));
  // Delete it
  await act("obj_delete", "Delete");
  assert.equal(custom.objectives.length, 0);
  assert.ok(html.includes("EMPTY<br>"));

  // The antagonist's and the mind's memories
  prompts.text = async () => "Remember the toilets";
  await act("antag_memory_edit", "Edit memory");
  assert.equal(custom.antagMemory, "Remember the toilets");
  prompts.text = async () => "Common <b>knowledge</b>";
  await act("memory_edit", "Edit Memory");
  assert.equal(mind.memory, "Common &lt;b&gt;knowledge&lt;/b&gt;");

  // The role
  choices = ["Chaplain"];
  await act("role_edit", "Edit");
  assert.equal(mind.assignedRole, "Chaplain");

  // Brainwashing from the Other category, then removing the custom antagonist
  const texts = ["Dance."];
  prompts.text = async () => texts.shift() ?? null;
  const alerts = ["No", "Yes"];
  prompts.alert = async () => alerts.shift() ?? null;
  await act("add_antag", "Brainwashed Victim");
  assert.ok(mind.hasAntagDatum(Brainwashed));
  await act("remove_antag", "Remove");
  assert.ok(!mind.hasAntagDatum(CustomAntag), "the first held category's Remove");

  // Undress
  const hat: any = world.spawn("/obj/item/clothing/head/helmet", floor);
  assert.ok(victim.putInHands(hat));
  await act("common", "undress");
  assert.ok(!victim.contents.includes(hat) && hat.loc === victim.getTurf());
});

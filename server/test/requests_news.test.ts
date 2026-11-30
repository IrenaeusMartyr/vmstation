// requests consoles and newscasters: the station's email and its tabloid
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("requests consoles and the news", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { RequestsConsole, ReqPriority } = await import("../src/game/machinery/requests");
  const { Newscaster, newsNetwork } = await import("../src/game/machinery/newscaster");
  await bootGame();
  const rcs = [...world.atoms.values()].filter((a) => a instanceof RequestsConsole) as any[];
  console.log("requests consoles:", rcs.map((r) => `${r.department}/${r.departmentType}/${r.announcementConsole}`).join(", "));
  const h = world.spawn<any>("/mob/living/carbon/human", world.turfAt(rcs[0]?.x ?? 10, rcs[0]?.y ?? 10, world.stationZ));
  // spawn two of our own so the test doesn't depend on the map
  let floor = null as any;
  for (const t of world.level(world.stationZ)!.turfs) if (t && !t.density && t.isType("/turf/open/floor") && !t.isBlocked()) { floor = t; break; }
  const a = world.spawn<any>("/obj/machinery/requests_console", floor, { department: "Bridge", departmentType: 5, announcementConsole: true });
  const b = world.spawn<any>("/obj/machinery/requests_console", floor, { department: "Medbay", departmentType: 1 });
  a.stat = 0; b.stat = 0;
  assert.ok(a instanceof RequestsConsole);
  assert.equal(b.name, "Medbay requests console");
  const data = a.uiData();
  assert.ok(data.assistance.includes("Medbay"));
  a.uiAct(h, "send", { to: "Medbay", text: "the captain fell over", priority: ReqPriority.High });
  assert.equal(b.messages[0].text, "the captain fell over");
  assert.equal(b.newMessagePriority, ReqPriority.High);
  assert.equal(b.iconState, "req_comp2");
  b.uiAct(h, "read", {});
  assert.equal(b.iconState, "req_comp0");

  // newscaster
  const n = world.spawn<any>("/obj/machinery/newscaster", floor);
  n.stat = 0;
  assert.ok(n instanceof Newscaster);
  const id = world.spawn<any>("/obj/item/card/id", h.getTurf());
  id.registeredName = "Spess Man"; id.assignment = "Clown";
  h.equipToSlot(id, "wear_id", true);
  n.uiAct(h, "createChannel", { name: "Honk Times", locked: true });
  assert.ok(newsNetwork.channels.some((c: any) => c.name === "Honk Times" && c.author === "Spess Man (Clown)"));
  n.uiAct(h, "submit", { channel: "Honk Times", body: "clown elected captain" });
  const ch = newsNetwork.channels.find((c: any) => c.name === "Honk Times") as any;
  assert.equal(ch.messages.length, 1);
  assert.ok(n.alert, "breaking news light");
  n.uiAct(h, "comment", { channel: "Honk Times", id: ch.messages[0].id, body: "fake news" });
  assert.equal(ch.messages[0].comments.length, 1);
  // requests console announcements land in the news
  a.announceAuth = true;
  a.uiAct(h, "announce", { text: "pizza in the bridge" });
  assert.ok(newsNetwork.channels[0].messages.some((m: any) => m.body === "pizza in the bridge"));
  // the clown can't put out a wanted issue
  assert.equal(n.uiAct(h, "wanted", { criminal: "the hos", body: "stole my horn" }), false);
  id.access = [1];
  n.uiAct(h, "wanted", { criminal: "the hos", body: "stole my horn" });
  assert.ok(newsNetwork.wanted.active);
  assert.equal(n.iconState, "newscaster_wanted");
  const paper = n.paperRemaining;
  n.uiAct(h, "print", {});
  assert.equal(n.paperRemaining, paper - 1);
  const np = n.getTurf()!.contents.find((c: any) => c.isType("/obj/item/newspaper")) as any;
  assert.ok(np && np.wanted?.criminal === "the hos");
});

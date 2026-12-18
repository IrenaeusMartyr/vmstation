// The Obsessed (antagonists/creep, creepy_trauma.dm, creep_awakening.dm): picking an obsession, the objectives the
// voices choose, time spent near the obsession, hugs, the polaroid, jealousy rerolling into a coworker, the round end
// report, losing the trauma, admin_add, and the awakening event
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("obsessed", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const O = await import("../src/game/antag/obsessed");
  const { gainTrauma, traumasOf, cureTrauma } = await import("../src/game/medical/traumas");
  const { mindOf } = await import("../src/game/mind");
  const { SSevents } = await import("../src/game/events/events");
  // a new event starts on SSevents' next fire, as in the original; the tests run that by hand
  const { processRunningEvents } = await import("../src/game/events/round_event");
  await bootGame();

  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) {
    if (t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density)) {
      floor = t;
      break;
    }
  }
  assert.ok(floor, "an open floor");
  const stub = () => new Proxy({ roleBans: new Map(), prefs: { beSpecial: [], actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const chat = new Map<any, string[]>();
  const players: any[] = [];
  const human = (name: string, job: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", floor);
    h.client = stub();
    h.userkey = `userkey${h.id}`;
    h.realName = name;
    h.name = name;
    h.job = job;
    mindOf(h).assignedRole = job;
    chat.set(h, []);
    const toChat = h.toChat.bind(h);
    h.toChat = (msg: string, ...rest: unknown[]) => {
      chat.get(h)!.push(msg);
      toChat(msg, ...rest);
    };
    const player = new Proxy({ mob: h, prefs: { beSpecial: [] as string[] }, isAdmin: () => false } as any, { get: (o, k) => (k in o ? o[k] : () => null) });
    players.push(player);
    world.players.add(player);
    return h;
  };
  const said = (h: any, text: string) => chat.get(h)!.some((m) => m.includes(text));

  // Only the creep and one other crewmember: the obsession has to be them
  const creep = human("Creepy Carl", "Janitor");
  const crush = human("Darling Dana", "Medical Doctor");
  const coworker = human("Coworker Cody", "Chemist");
  for (const p of players) if (p.mob === coworker) world.players.delete(p);
  const t: any = gainTrauma(creep, "/datum/brain_trauma/special/obsessed")!;
  assert.ok(t, "gained");
  assert.equal(t.obsession, crush, "obsessed with the only other player");
  assert.ok(said(creep, "sickening, raspy voice") && said(creep, "You are the Obsessed!"), "the voice, then the greeting");
  const antag: any = mindOf(creep).hasAntagDatum(O.ObsessedAntag);
  assert.ok(antag && antag.trauma === t, "linked to the trauma");
  assert.equal(antag.objectives.length, 4, "three tasks and the murder");
  const last = antag.objectives[antag.objectives.length - 1];
  assert.equal(last.explanationText, "Murder Darling Dana, the Medical Doctor.", "the murder comes last");
  assert.ok(said(creep, "stalk Darling Dana"), "told who");

  // Time near them counts, for the objective and the round end
  const spend = antag.objectives.find((o: any) => o instanceof O.SpendTimeObjective);
  const before = spend?.timer;
  for (let i = 0; i < 3; i++) t.onLife();
  assert.ok(t.viewing, "watching them");
  assert.equal(t.totalTimeCreeping, 60, "two seconds a tick");
  if (spend) assert.equal(spend.timer, before - 60, "the spend time objective ticks down");
  // Far away, the time away adds up instead
  const far = world.level(world.stationZ)!.turfs.find((x: any) => x && x.isType("/turf/open/floor") && !x.density && Math.abs(x.x - floor.x) > 20);
  creep.forceMove(far);
  t.onLife();
  assert.ok(!t.viewing && t.timeSpentAway === 20, "away from them");
  creep.forceMove(floor);

  // Hugs on the obsession count
  world.events.emit("hugged", crush, creep);
  world.events.emit("hugged", coworker, creep);
  assert.equal(t.obsessionHugCount, 1, "only hugs on them count");

  // The polaroid wants both of them in frame, with them alive
  const camera = world.spawn<any>("/obj/item/camera", null);
  let picture: any = null;
  camera.afterPicture = async (_u: any, p: any) => (picture = p);
  await camera.captureImage(crush, creep, false, 1, 1);
  assert.ok(picture.mobsSeen!.includes(creep.id) && picture.mobsSeen!.includes(crush.id), "both in the picture");
  const photo = world.spawn<any>("/obj/item/photo", null);
  photo.picture = picture;
  creep.putInHands(photo);
  const polaroid = antag.objectives.find((o: any) => o.name === "polaroid");
  if (polaroid) {
    assert.ok(polaroid.checkCompletion(), "the photo counts");
    photo.picture = { ...picture, deadSeen: [crush.id] };
    assert.ok(!polaroid.checkCompletion(), "not with them dead in it");
  }

  // Jealousy goes after someone in their department, and is never free
  const Jealous = antag.objectives.find((o: any) => o.old !== undefined)?.constructor;
  if (Jealous) {
    const jealous = new Jealous(mindOf(creep));
    jealous.target = mindOf(crush);
    jealous.updateExplanationText();
    assert.equal(jealous.target, mindOf(coworker), "the medical coworker");
    assert.equal(jealous.explanationText, "Murder Coworker Cody, Darling Dana's coworker.");
  }

  // Round end: time spent near them, and the result
  t.totalTimeCreeping = 600;
  const report = antag.roundendReport();
  assert.ok(report.includes("spent a total of 1 minute being near Darling Dana"), "time creeping");
  assert.ok(antag.roundendReportHeader().includes("Someone became obsessed!"));

  // Losing the trauma ends it
  cureTrauma(t);
  assert.ok(!mindOf(creep).hasAntagDatum(O.ObsessedAntag), "no longer obsessed");
  assert.ok(said(creep, "The voices in your head fall silent."), "told");

  // Removing the antagonist takes the trauma with it
  const t2 = gainTrauma(creep, "/datum/brain_trauma/special/obsessed")!;
  assert.ok(t2 && mindOf(creep).hasAntagDatum(O.ObsessedAntag));
  mindOf(creep).removeAntagDatum(O.ObsessedAntag);
  assert.ok(!traumasOf(creep).includes(t2), "the trauma is gone");

  // Nobody to obsess over: the trauma quietly goes
  for (const p of players) world.players.delete(p);
  const lonely = human("Lonely Larry", "Assistant");
  const none = gainTrauma(lonely, "/datum/brain_trauma/special/obsessed");
  assert.ok(!traumasOf(lonely).some((x: any) => x === none), "no obsession, no trauma");
  assert.ok(!mindOf(lonely).hasAntagDatum(O.ObsessedAntag));

  // admin_add needs a carbon with a brain, and works through the trauma
  const admin = human("Admin", "Captain");
  const datum = new O.ObsessedAntag();
  datum.adminAdd(mindOf(lonely), admin);
  assert.ok(mindOf(lonely).hasAntagDatum(O.ObsessedAntag), "the trauma made them obsessed");

  // The awakening event picks someone who opted in
  const optIn = human("Volunteer Val", "Botanist");
  players[players.length - 1].prefs.beSpecial.push("Obsessed");
  SSevents.trigger("obsessed");
  processRunningEvents();
  assert.ok(mindOf(optIn).hasAntagDatum(O.ObsessedAntag), "the volunteer woke up obsessed");
});

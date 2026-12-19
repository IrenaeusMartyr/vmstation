// Jellypeople, slimepeople and stargazers (species_types/jellypeople.dm)
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("jellypeople", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const jp = await import("../src/game/mobs/jellypeople");
  const { handleUIAction } = (await import("../src/game/ui")) as any;
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density);
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => t && t.area.type.includes("hallway") && free(t) && [1, 2].every((d) => free(world.turfAt(t.x + d, t.y, t.z)) && free(world.turfAt(t.x - d, t.y, t.z)) && free(world.turfAt(t.x, t.y + d, t.z)) && free(world.turfAt(t.x, t.y - d, t.z))));
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) }) as any;
  const mk = (sp: string) => {
    const h = world.spawn<any>("/mob/living/carbon/human", here);
    h.client = stub();
    h.said = [];
    h.toChat = (m: string) => h.said.push(m);
    h.setSpecies(sp);
    return h;
  };

  // Jelly: toxins heal, limbs regrow from jelly, and go back in when it runs out
  const j = mk("jelly");
  assert.ok(j.faction.includes("slime"));
  j.adjustToxLoss(-10);
  assert.equal(j.toxLoss, 10, "antitoxin hurts");
  j.adjustToxLoss(10);
  assert.equal(j.toxLoss, 0, "toxins heal");
  j.getBodypart("l_arm").dropLimb();
  j.bloodVolume = 560;
  j.actions.find((a: any) => a.name === "Regenerate Limbs").use(j);
  assert.ok(!j.missingLimbs.has("l_arm") && j.bloodVolume === 520, "limb regrown from jelly");
  j.bloodVolume = 100;
  j.species.specLife(j);
  assert.ok([...j.missingLimbs].some((l: string) => l.endsWith("_leg")), "a leg drawn back in");

  // Slimepeople: split into a new body, and swap back
  const { Player } = (await import("../src/net/player")) as any;
  void Player;
  const s = mk("slime");
  const player: any = new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false }, mob: s, userkey: "slimey", setMob(m: any) { if (this.mob) this.mob.client = null; this.mob = m; if (m) { m.client = this; m.userkey = this.userkey; } }, toChat() {}, notify() {}, send() {}, queueHud() {}, eyeTurf() { return this.mob?.getTurf(); }, isAdmin() { return false; }, openWindow(w: any) { this.window = w; } } as any, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  s.client = player;
  s.userkey = "slimey";
  (await import("../src/game/mind")).syncMind(s);
  world.players.add(player);
  s.bloodVolume = 1200;
  s.doAfter = async () => true;
  s.doMob = async () => true;
  s.actions.find((a: any) => a.name === "Split Body").use(s);
  await new Promise((r) => setTimeout(r, 20));
  const spare = player.mob;
  assert.ok(spare !== s && spare.speciesId === "slime", "now in the new body: " + s.said.join("|"));
  assert.equal(spare.realName, s.realName);
  assert.ok(Math.abs(s.bloodVolume - 540) < 0.01, "the old body keeps 45%");
  assert.ok(spare.species.swapBody.canSwap(s), "the old body is free to swap into");
  spare.actions.find((a: any) => a.name === "Swap Body").use(spare);
  assert.equal(player.window.data.options.length, 2);
  handleUIAction(player, "slimeswap", "swap", { ref: String(s.id) });
  assert.equal(player.mob, s, "swapped back");
  // dying hops you to the spare
  s.death();
  assert.equal(player.mob, spare, "death moves you to a spare body");
  world.players.delete(player);

  // Stargazers: link minds and talk over the link
  const sg = mk("stargazer");
  const friend = mk("human");
  sg.pulling = friend;
  sg.grabState = 1;
  sg.doAfter = async () => true;
  sg.doMob = async () => true;
  sg.actions.find((a: any) => a.name === "Link Minds").use(sg);
  await new Promise((r) => setTimeout(r, 20));
  const link = sg.species;
  assert.ok(link.linkedMobs.includes(friend), "linked");
  link.linkedSay(friend, "hello there");
  assert.ok(sg.said.some((m: string) => m.includes("hello there")), "heard over the link");
  jp.projectThought(sg, friend, "psst");
  assert.ok(friend.said.some((m: string) => m.includes("alien voice") && m.includes("psst")));
  sg.setSpecies("human");
  assert.ok(!link.linkedMobs.includes(friend) && friend.said.some((m: string) => m.includes("no longer connected")));
});

// Supply drop pods, the express supply console and its beacons, the gondola pod and the CentCom pod launcher
// (cargo/supplypod.dm, expressconsole.dm, supplypod_beacon.dm, gondolapod.dm, centcom_podlauncher.dm)
import { test } from "node:test";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

const wait = (ms: number) => (ms < 50 ? new Promise((r) => setTimeout(r, ms)) : passTime(Math.ceil(ms / 50) * 50));

test("supply pods", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const sp = await import("../src/game/cargo/supplypod");
  const { departmentBudgets } = await import("../src/game/economy");
  const { supplyPacks } = await import("../src/game/cargo/packs");
  const { Player } = await import("../src/net/player");
  const { prompts } = await import("../src/game/input");
  const { handleUIAction } = await import("../src/game/ui");
  const { runVerb } = await import("../src/game/verbs");
  await bootGame();
  const bay: any = world.areas.get("/area/quartermaster/storage");
  assert.ok(bay, "the cargo bay");
  const here = bay.turfs.find((t: any) => t.isType("/turf/open/floor") && !t.isBlocked());
  const con = world.spawn<any>("/obj/machinery/computer/cargo/express", here);
  const h = world.spawn<any>("/mob/living/carbon/human", here);
  h.toChat = () => {};
  departmentBudgets.CAR = 5000;

  // Every group is listed, without hidden or special packs, and contraband only once emagged
  const listed = [...con.memePackData.values()].flatMap((g: any) => g.packs);
  assert.ok(listed.length && listed.every((p: any) => !p.hidden && !p.special && !p.contraband));
  assert.ok(con.uiData(h).html.includes("Swipe a QM-Level ID card to unlock"), "locked, it only asks for an ID");
  // The lock isn't checked when ordering
  assert.ok(con.locked);
  const pack = listed.find((p: any) => p.cost <= 2000);
  assert.ok(con.uiAct(h, "add", { id: pack.id }), "ordered while locked");
  assert.equal(departmentBudgets.CAR, 5000 - pack.cost, "paid from the cargo budget");
  const marker: any = [...world.atoms.values()].find((a: any) => a instanceof sp.DropPodTarget);
  assert.ok(marker && marker.getTurf().area === bay, "landing in the cargo bay");
  const pod: any = marker.pod;
  // Every pod is specialised, so none is renamed by its style
  assert.equal(pod.name, "supply pod");
  // Landing (3s), the fall and the opening (3s)
  await wait(7000);
  assert.ok(pod.opened && !pod.destroyed, "landed and open, and a plain pod stays");
  assert.ok(pod.density, "still dense once open");
  assert.ok(pod.getTurf().contents.some((c: any) => c.isType("/obj/structure/closet/crate")), "the crate is out");
  assert.ok(!pod.toggle(h), "can't be opened by hand");

  // Beacons cost 500, are named by number, and the cooldown only counts down with the window
  departmentBudgets.CAR = 5000;
  con.uiAct(h, "printBeacon", {});
  const beacon: any = con.beacon;
  assert.ok(beacon && beacon.linked, "printed and linked");
  assert.equal(beacon.name, "Supply Pod Beacon #1");
  assert.equal(departmentBudgets.CAR, 4500);
  assert.equal(con.cooldown, 10);
  con.uiData(h);
  assert.equal(con.cooldown, 9);
  // The cooldown doesn't stop a second beacon
  con.uiAct(h, "printBeacon", {});
  assert.equal(con.beacon.name, "Supply Pod Beacon #2");
  assert.ok(!beacon.linked && beacon.expressConsole === null, "the first beacon was unlinked");
  const beacon2: any = con.beacon;
  con.uiAct(h, "LZBeacon", {});
  assert.ok(con.usingBeacon && beacon2.ready);
  // Even in a box, the pod still comes to it
  const box = world.spawn<any>("/obj/item/storage/box", h.getTurf());
  beacon2.forceMove(box);
  con.locked = false;
  assert.ok(con.uiData(h).html.includes("BEACON ERROR: MUST BE EXPOSED"));
  const far = world.level(world.stationZ)!.turfs.find((t: any) => t && t.isType("/turf/open/floor") && t.area !== bay && !t.isBlocked())!;
  box.forceMove(far);
  assert.ok(con.uiAct(h, "add", { id: pack.id }));
  assert.ok(beacon2.launched, "the beacon lights up");
  const marker2: any = [...world.atoms.values()].find((a: any) => a instanceof sp.DropPodTarget && a !== marker && !a.destroyed);
  assert.equal(marker2.getTurf(), far, "aimed at the beacon's turf");
  // A pen tag is always " ()"
  prompts.text = async () => "cargo";
  beacon2.forceMove(h.getTurf());
  beacon2.attackBy(world.spawn<any>("/obj/item/pen", null), h);
  h.canUseTopic = () => true;
  await wait(10);
  assert.equal(beacon2.name, "Supply Pod Beacon #2 ()");
  con.uiAct(h, "LZCargo", {});
  assert.ok(!beacon2.ready);

  // Emagged: eight pods somewhere on the station, with a requisition at the console
  con.emagAct(h);
  departmentBudgets.CAR = 100000;
  const before = [...world.atoms.values()].filter((a: any) => a instanceof sp.DropPodTarget && !a.destroyed).length;
  // A random station area with no empty floor sends nothing and charges nothing; try another
  let sent = false;
  for (let i = 0; i < 50 && !sent; i++) sent = con.uiAct(h, "add", { id: pack.id });
  assert.ok(sent);
  assert.equal(departmentBudgets.CAR, 100000 - pack.cost * 0.72 * 8, "the bulk price");
  assert.equal([...world.atoms.values()].filter((a: any) => a instanceof sp.DropPodTarget && !a.destroyed).length - before, 8);
  assert.ok(con.getTurf().contents.some((c: any) => c.isType("/obj/item/paper") && c.name.startsWith("requisition form - #")));

  // Choosing a style the pod already has makes it a CentCom pod
  const styled = world.spawn<any>("/obj/structure/closet/supplypod", null);
  styled.setStyle(sp.PodStyle.Standard);
  assert.equal(styled.style, sp.PodStyle.Centcom);
  assert.equal(styled.iconState, "centcompod");

  // A missile: explodes and deletes on landing
  const floors: any[] = world.level(world.stationZ)!.turfs.filter((t: any) => t && t.isType("/turf/open/floor") && !t.isBlocked() && t.area !== bay);
  const missile = world.spawn<any>("/obj/structure/closet/supplypod/centcompod", null);
  missile.landingDelay = 1;
  missile.effectMissile = true;
  missile.explosionSize = [0, 0, 1, 0];
  const victim = world.spawn<any>("/mob/living/carbon/human", floors[10]);
  missile.damage = 30;
  sp.launchPod(floors[10], missile);
  await wait(1500);
  assert.ok(missile.destroyed, "a missile deletes itself");
  assert.ok(victim.getBruteLoss() >= 30, "the damage lands on whoever is under it");

  // A gondola pod: the delivery rides in a gondola named after the pod, which goes away with it
  const gpod = world.spawn<any>("/obj/structure/closet/supplypod/centcompod", null);
  gpod.setStyle(sp.PodStyle.Gondola);
  gpod.landingDelay = 1;
  gpod.openingDelay = 10;
  gpod.departureDelay = 10;
  gpod.explosionSize = [0, 0, 0, 0];
  const toy = world.spawn<any>("/obj/item/toy/crayon/red", null);
  sp.launchPod(floors[20], gpod, toy);
  await wait(800);
  const gondola: any = floors[20].contents.find((c: any) => c.isType("/mob/living/simple_animal/pet/gondola/gondolapod"));
  assert.ok(gondola, "a gondola lands");
  assert.equal(gondola.name, "supply pod");
  assert.equal(toy.loc, gondola, "carrying the delivery");
  assert.equal(gpod.loc, null);
  await wait(1100);
  assert.equal(toy.loc, floors[20], "delivered");
  assert.ok(gondola.opened);
  await wait(1100);
  assert.ok(gondola.destroyed && gpod.destroyed, "a bluespace gondola leaves with its pod");

  // The CentCom pod launcher: fill from a bay, then click to launch
  const admin: any = new Player("ck_podder", "ck_podder", "id_pod", null, "superadmin" as any);
  admin.toChat = () => {};
  admin.send = () => {};
  const ah: any = world.spawn("/mob/dead/observer", floors[30]);
  admin.mob = ah;
  ah.client = admin;
  world.players.add(admin);
  runVerb(admin, "centcom_podlauncher", {});
  await wait(10);
  const loading: any = world.areas.get("/area/centcom/supplypod/loading/one");
  assert.ok(loading, "the bay is mapped");
  const bayTurfs = loading.turfs.filter((t: any) => !t.density).sort((a: any, b: any) => b.y - a.y || a.x - b.x);
  const first = world.spawn<any>("/obj/item/toy/crayon/blue", bayTurfs[0]);
  const second = world.spawn<any>("/obj/item/toy/crayon/green", bayTurfs[bayTurfs.length - 1]);
  const act = (a: string) => handleUIAction(admin, "podlauncher:main", a, {});
  await act("refresh");
  await act("giveLauncher");
  assert.ok(admin.clickIntercept, "launch mode takes the clicks");
  // Ordered: the top left turf first
  admin.clickIntercept.interceptClickOn(ah, { button: "left" } as any, floors[40]);
  assert.ok(first.loc instanceof sp.CentcomPod, "the first turf's atoms go in the pod");
  assert.equal(second.loc, bayTurfs[bayTurfs.length - 1]);
  const launched: any = first.loc;
  assert.equal(launched.landingDelay, 20, "a copy of the configured pod");
  // Reverse mode picks things up and takes them off the map
  await act("effectReverse");
  const junk = world.spawn<any>("/obj/item/toy/crayon/yellow", floors[50]);
  admin.clickIntercept.interceptClickOn(ah, { button: "left" } as any, floors[50]);
  await wait(2000 + 3000 + 3000 + 500);
  assert.ok(junk.loc === null || junk.destroyed, "reversed away");
  // Closing the window deletes the launcher and stops the clicks
  const { closeUI } = await import("../src/game/ui");
  closeUI(admin, "podlauncher:main");
  assert.equal(admin.clickIntercept, null);
});

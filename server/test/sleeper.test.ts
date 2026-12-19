// The sleeper against Sleeper.dm on the machinery base (machinery.dm): close_machine taking the carbon on its tile,
// RefreshParts unlocking chems by manipulator rating, chem_allowed's twenty units times efficiency, inject_chem,
// the emag scrambling the buttons without duplicates, alt-click and container_resist opening it, and the
// syndicate full-upgrade's every chem
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("sleeper", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  await bootGame();
  const free = (t: any) => t && t.isType("/turf/open/floor") && !t.density && !t.contents.some((c: any) => c.density || c.isMob?.());
  const here: any = world.level(world.stationZ)!.turfs.find((t: any) => free(t) && free(t.getStep(4)));
  const S = world.spawn<any>("/obj/machinery/sleeper", here);
  assert.ok(S.stateOpen && S.iconState === "sleeper-open", "starts open");
  const E = "/datum/reagent/medicine/epinephrine";
  assert.deepEqual(
    S.availableChems,
    [E, "/datum/reagent/medicine/morphine", "/datum/reagent/medicine/perfluorodecalin", "/datum/reagent/medicine/bicaridine", "/datum/reagent/medicine/kelotane"],
    "a tier one manipulator gives the first list",
  );
  assert.equal(S.efficiency, 1);

  const H = world.spawn<any>("/mob/living/carbon/human", here);
  const chat: string[] = [];
  H.toChat = (m: string) => chat.push(m);
  S.closeMachine();
  assert.equal(S.occupant, H, "the carbon on its tile is taken");
  assert.equal(H.loc, S);
  assert.ok(!S.stateOpen && S.density && S.iconState === "sleeper");
  assert.ok(chat.some((m) => m.includes("You feel cool air surround you")));

  assert.ok(S.injectChem(E, null));
  assert.ok(S.injectChem(E, null), "twenty units is the cap");
  assert.ok(!S.chemAllowed(E) && !S.injectChem(E, null), "no more past twenty");
  assert.equal(H.reagents.amount(E), 20);
  assert.ok(!S.injectChem("/datum/reagent/medicine/omnizine", null), "not an available chem");

  S.emagAct(null);
  const buttons = [...S.chemButtons.values()].sort();
  assert.deepEqual(buttons, [...S.availableChems].sort(), "scrambled, but every chem is still on a button once");

  const user = world.spawn<any>("/mob/living/carbon/human", here.getStep(4));
  const uchat: string[] = [];
  user.toChat = (m: string) => uchat.push(m);
  assert.ok(S.altClick(user), uchat.join("|"));
  assert.ok(S.stateOpen && H.loc === here && !S.occupant, "alt-click opens it and the occupant comes out");

  S.closeMachine(H);
  H.forceMove(here);
  assert.ok(S.stateOpen, "leaving a shut sleeper opens it");

  const F = world.spawn<any>("/obj/machinery/sleeper/syndie/fullupgrade", here.getStep(4));
  assert.ok(F.availableChems.includes("/datum/reagent/medicine/omnizine") && F.availableChems.length === 13, "all four tiers");
  assert.ok(F.efficiency >= 4);
});

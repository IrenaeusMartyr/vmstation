// Disposals on a real map: trash ends up at the disposals outlet, tagged mail finds its department
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";
process.env.VMSTATION_MAP = "BoxStation";

test("disposals and mail", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const D = await import("../src/game/objects/disposals");
  await bootGame();
  const bins = [...world.atoms.values()].filter((a) => a instanceof D.DisposalBin && !(a instanceof D.DeliveryChute) && a.z === world.stationZ && (a as any).trunk) as any[];
  assert.ok(bins.length > 30, `box has bins with trunks (${bins.length})`);
  const run = async () => {
    await new Promise((r) => setTimeout(r, 1700));
    for (let i = 0; i < 600; i++) D.SSdisposals.fire();
    await new Promise((r) => setTimeout(r, 2300));
  };
  // Trash from the bar rides the loop to cargo's delivery office outlet (that's how box is plumbed)
  const bar = bins.find((b) => b.getTurf().area?.name === "Bar") ?? bins[0];
  bar.stat = 0;
  const junk = world.spawn<any>("/obj/item/toy/crayon/red", bar);
  bar.doFlush();
  await run();
  const jt = junk.getTurf();
  console.log("trash landed in", jt?.area?.name);
  assert.ok(junk.loc?.isTurf(), "out of the pipes");
  assert.ok([...world.turfsInRange(jt, 3)].some((n: any) => n.contents.some((c: any) => c instanceof D.DisposalOutlet)), `trash came out an outlet (got ${jt.area.name})`);

  // Wrapped + tagged for Medbay
  const h = world.spawn<any>("/mob/living/carbon/human", bar.getTurf());
  const wrap = world.spawn<any>("/obj/item/stack/packageWrap", bar.getTurf());
  const thing = world.spawn<any>("/obj/item/toy/crayon/blue", bar.getTurf());
  h.putInHand(wrap, h.activeHand);
  wrap.afterAttack(thing, h, true);
  const parcel = h.held.find((x: any) => x?.isType("/obj/item/smallDelivery"));
  assert.ok(parcel, "wrapped");
  assert.equal(thing.loc, parcel);
  const tagger = world.spawn<any>("/obj/item/destTagger", bar.getTurf());
  tagger.currTag = D.TAGGER_LOCATIONS.indexOf("Medbay") + 1;
  parcel.attackBy(tagger, h);
  assert.equal(parcel.sortTag, 9);
  h.transferItemTo(parcel, bar);
  bar.doFlush();
  await run();
  const pt = parcel.getTurf();
  console.log("parcel landed in", pt?.area?.name);
  assert.ok(parcel.loc?.isTurf(), "parcel out of the pipes");
  assert.ok(/med/i.test(pt.area.name), `parcel reached medbay (got ${pt.area.name})`);
  // The bin charges its reservoir from the room and auto-flushes once full
  const bin = bins.find((b) => b !== bar && b.contents.length === 0) as any;
  bin.stat = 0;
  bin.pressureCharging = true;
  for (let i = 0; i < 40 && !bin.fullPressure; i++) bin.process();
  assert.ok(bin.fullPressure, `charged (${bin.airContents.pressure()} kPa)`);
  // Unwrap it
  h.putInHand(parcel, h.activeHand);
  parcel.attackSelf(h);
  assert.ok(parcel.destroyed && h.isHolding(thing), "unwrapped into your hand");
});

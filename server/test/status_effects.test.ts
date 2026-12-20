// status effects: framework, trance -> hypnosis, pacify, regenerative core, loot drops
import { test } from "node:test";
import { Trait } from "../src/engine/traits";
import assert from "node:assert";
import { passTime } from "./helpers/game_time";

process.env.VMSTATION_ENV = "testing";

test("status effects", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const S = await import("../src/game/status_effects");
  const T = await import("../src/game/medical/traumas");
  await bootGame();
  const t = [...world.level(world.stationZ)!.turfs].find((x: any) => x && x.isType("/turf/open/floor") && !x.isBlocked()) as any;
  const h = world.spawn<any>("/mob/living/carbon/human", t);
  h.toChat = () => {};
  // refresh-type effect
  S.applyStatus(h, "throat_soothed");
  assert.ok(h.hasTrait(Trait.SoothedThroat));
  assert.equal(S.applyStatus(h, "throat_soothed"), S.hasStatus(h, "throat_soothed"), "refreshed, not duplicated");
  S.removeStatus(h, "throat_soothed");
  assert.ok(!h.hasTrait(Trait.SoothedThroat));

  // the hypnotic flash: a sane target is just pacified
  const user = world.spawn<any>("/mob/living/carbon/human", t);
  user.toChat = () => {};
  const flash = world.spawn<any>("/obj/item/assembly/flash/hypnotic", t);
  flash.tryUseFlash = () => true;
  flash.attack(h, user);
  assert.ok(S.hasStatus(h, "pacify") && h.hasTrait(Trait.Pacifism));
  // a hallucinating one falls into a trance, and the next words become a hypnosis
  h.hallucination = 10;
  flash.attack(h, user);
  assert.ok(S.hasStatus(h, "trance"));
  assert.ok(h.hasTrait(Trait.Mute));
  const out = { text: "obey the clown" };
  world.events.emit("modifyHeard", h, user, out);
  assert.ok(!S.hasStatus(h, "trance"), "trance ends on hearing");
  await passTime(1200);
  const hyp: any = T.traumasOf(h).find((x: any) => x.type === "/datum/brain_trauma/hypnosis");
  assert.ok(hyp && hyp.hypnoticPhrase === "obey the clown");
  assert.ok(h.hudData().alerts.some((a: any) => a.id === "hypnosis" && a.desc.includes("obey the clown")));
  T.cureAllTraumas(h, 2);
  assert.ok(!T.traumasOf(h).includes(hyp), "brain surgery clears it");
  assert.ok(!h.hudData().alerts.some((a: any) => a.id === "hypnosis"));

  // legion: dies, drops a regenerative core; the core heals
  const legion = world.spawn<any>("/mob/living/simple_animal/hostile/asteroid/hivelord/legion", t);
  legion.death();
  const core = t.contents.find((a: any) => a.isType("/obj/item/organ/regenerative_core/legion"));
  assert.ok(core, "legion dropped its core");
  h.adjustBruteLoss(60);
  const before = h.getBruteLoss();
  core.applyTo(h, h);
  assert.equal(h.getBruteLoss(), before - 25);
  assert.ok(S.hasStatus(h, "Regenerative Core"));
});

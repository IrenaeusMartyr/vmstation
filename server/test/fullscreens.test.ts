// The fullscreen overlays (_onclick/hud/fullscreen.dm): one screen per category, overlay_fullscreen()'s update rules,
// clear_fullscreen()'s fade, and the callers: the damage HUD, blindness, flashes, tint, drugs, nearsightedness with
// prescription glasses, eye damage, and the remote view from inside a closet
import { test } from "node:test";
import assert from "node:assert";

process.env.VMSTATION_ENV = "testing";

test("fullscreens", async () => {
  const { bootGame } = await import("../src/game/index");
  const { world } = await import("../src/engine/world");
  const { Fullscreen } = await import("../src/engine/fullscreen");
  const { Stat } = await import("../src/engine/mob");
  await bootGame();
  let floor: any = null;
  for (const t of world.level(world.stationZ)!.turfs) if (t && t.isType("/turf/open/floor") && !t.density) { floor = t; break; }
  const stub = () => new Proxy({ prefs: { actionButtonsScreenLocs: {}, buttonsLocked: false } } as any, { get: (t, k) => (k in t ? t[k] : () => {}) });
  const H = world.spawn<any>("/mob/living/carbon/human", floor);
  H.client = stub();

  // overlay_fullscreen(): no severity, or the same one, leaves it; another type replaces it
  H.overlayFullscreen("test", Fullscreen.Impaired, 1);
  const first = H.screens.get("test");
  assert.equal(H.overlayFullscreen("test", Fullscreen.Impaired, 0), first, "severity 0 changes nothing");
  assert.equal(H.overlayFullscreen("test", Fullscreen.Impaired, 2).severity, 2);
  assert.equal(H.overlayFullscreen("test", Fullscreen.Blind).type, Fullscreen.Blind);
  assert.ok(H.fullscreenData().some((s: any) => s.category === "test" && s.state === "blackimageoverlay"), "no severity, a bare icon_state");
  // clear_fullscreen(): faded out, then gone
  H.clearFullscreen("test", 10);
  assert.ok(!H.screens.has("test") && H.fullscreenData().some((s: any) => s.category === "test" && s.fade === 10), "fading");
  H.clearFullscreen("test", 0);

  // The damage HUD
  H.adjustBruteLoss(20);
  H.adjustOxyLoss(30);
  assert.equal(H.screens.get("brute")?.severity, 2);
  assert.equal(H.screens.get("oxy")?.severity, 3);
  H.adjustOxyLoss(-30);
  assert.ok(!H.screens.has("oxy"));
  H.adjustBruteLoss(100);
  assert.ok(H.health <= H.critThreshold && H.screens.has("crit"), "crit");
  H.fullyHeal(true);
  assert.ok(!H.screens.has("crit") && !H.screens.has("brute"), "healed");

  // Blindness: blind_eyes() puts the screen up, handle_traits() takes it down once the eyes heal
  H.blindEyes(2);
  assert.equal(H.screens.get("blind")?.type, Fullscreen.Blind);
  // update_stat() takes one off every health update too, as in the original
  H.life(2);
  H.life(2);
  assert.ok(!H.eyeBlind && !H.screens.has("blind"), "sight returns");
  // TRAIT_BLIND keeps the eyes shut
  H.becomeBlind("test");
  H.life(2);
  H.life(2);
  assert.ok(H.eyeBlind >= 1 && H.screens.has("blind"));
  H.cureBlind("test");
  assert.ok(!H.screens.has("blind"));

  // A flash: the white screen, cleared after two and a half seconds
  assert.ok(H.flashAct(1, true));
  assert.equal(H.screens.get("flash")?.type, Fullscreen.Flash);

  // Drugs
  H.setDrugginess(5);
  assert.equal(H.screens.get("high")?.type, Fullscreen.High);
  H.setDrugginess(0);
  assert.ok(!H.screens.has("high"));

  // Nearsighted, and prescription glasses
  H.becomeNearsighted("test");
  assert.equal(H.screens.get("nearsighted")?.severity, 1);
  const glasses = world.spawn<any>("/obj/item/clothing/glasses/regular", floor);
  H.equipToSlot(glasses, "glasses", true);
  assert.ok(!H.screens.has("nearsighted"), "the glasses correct it");
  H.unequip(glasses);
  assert.ok(H.screens.has("nearsighted"), "back without them");
  H.cureNearsighted("test");
  assert.ok(!H.screens.has("nearsighted"));

  // Eye damage
  const { getOrgan } = await import("../src/game/medical/organs");
  const eyes = getOrgan(H, "eye_sight") as any;
  eyes.applyDamage(35);
  eyes.onLife();
  assert.equal(H.screens.get("eye_damage")?.severity, 2);
  eyes.applyDamage(-35);
  eyes.onLife();
  assert.ok(!H.screens.has("eye_damage"));

  // Inside a closet you look out through it
  const closet = world.spawn<any>("/obj/structure/closet", floor);
  H.forceMove(closet);
  assert.equal(H.eye, closet);
  assert.equal(H.screens.get("remote_view")?.severity, 1);
  H.forceMove(floor);
  assert.ok(H.eye === null && !H.screens.has("remote_view"), "out again");

  // The dead see none of them
  H.blindEyes(1);
  H.death();
  assert.equal(H.stat, Stat.Dead);
  assert.ok(H.screens.has("blind") && H.fullscreenData().length === 0, "reload_fullscreen()");

  // Slimes have the brute overlay by how hurt they are
  const slime = world.spawn<any>("/mob/living/simple_animal/slime", floor);
  slime.adjustBruteLoss(slime.maxHealth / 2);
  assert.ok((slime.screens.get("brute")?.severity ?? 0) > 0);
});

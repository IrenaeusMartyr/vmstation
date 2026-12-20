// The crossbreeding status effects (crossbreeding/_status_effects.dm), all but the stabilized ones, which live
// with their extracts in stabilized.ts.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Stat } from "../../../engine/mob";
import { Trait } from "../../../engine/traits";
import { world } from "../../../engine/world";
import { game } from "../../hooks";
import { setUserkey, type Mind } from "../../mind";
import { doSparks } from "../../effects/effects";
import { TurfWet } from "../../turfs/wet_floor";
import { OpenTurf } from "../../turfs/turfs";
import { ON_FOOT, Living } from "../../mobs/living";
import { Carbon, Human } from "../../mobs/human";
import { getDNA, updateappearance } from "../../genetics/dna";
import { applyStatus, defineStatus, endStatus, hasStatus, removeStatus } from "../../status_effects";
import { pick, prob, rand } from "../../util";

/** rgb(rand(0,255),rand(0,255),rand(0,255)) */
export function randomColour() {
  const hex = () => rand(0, 255).toString(16).toUpperCase().padStart(2, "0");
  return `#${hex()}${hex()}${hex()}`;
}

/** MOVESPEED_ID_TARFOOT */
const MOVESPEED_ID_TARFOOT = "TARFOOT";

defineStatus({
  id: "rainbow_protection",
  duration: 10000,
  alert: "rainbow_protection",
  apply: (s) => {
    s.owner.traits.add(Trait.Godmode);
    s.owner.traits.add(Trait.Pacifism, "/datum/status_effect/rainbow_protection");
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} shines with a brilliant rainbow light.</span>`, "<span class='notice'>You feel protected by an unknown force!</span>");
    s.data.originalcolor = s.owner.color;
  },
  tick: (s) => void (s.owner.color = randomColour()),
  remove: (s) => {
    s.owner.traits.delete(Trait.Godmode);
    s.owner.color = s.data.originalcolor as string | null;
    s.owner.traits.delete(Trait.Pacifism, "/datum/status_effect/rainbow_protection");
    s.owner.visibleMessage(`<span class='notice'>${e(s.owner.name)} stops glowing, the rainbow light fading away.</span>`, "<span class='warning'>You no longer feel protected...</span>");
  },
});

defineStatus({
  id: "slimeskin",
  duration: 30000,
  alert: "slimeskin",
  apply: (s) => {
    s.data.originalcolor = s.owner.color;
    s.owner.color = "#3070CC";
    if (s.owner instanceof Human) s.owner.physiology.damageResistance += 10;
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} is suddenly covered in a strange, blue-ish gel!</span>`, "<span class='notice'>You are covered in a thick, rubbery gel.</span>");
  },
  remove: (s) => {
    s.owner.color = s.data.originalcolor as string | null;
    if (s.owner instanceof Human) s.owner.physiology.damageResistance -= 10;
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)}'s gel coating liquefies and dissolves away.</span>`, "<span class='notice'>Your gel second-skin dissolves!</span>");
  },
});

/** slimerecall: the pull of a chilling bluespace extract, until it's done charging. Its target is set by the extract */
defineStatus({
  id: "slime_recall",
  // Will be removed by the extract.
  duration: -1,
  apply: (s) => {
    s.owner.toChat("<span class='danger'>You feel a sudden tug from an unknown force, and feel a pull to bluespace!</span>");
    s.owner.toChat("<span class='notice'>Resist if you wish avoid the force!</span>");
    const bluespace: Overlay = { icon: "icons/effects/effects", state: "chronofield" };
    s.data.bluespace = bluespace;
    s.owner.addOverlay(bluespace);
  },
  remove: (s) => {
    s.owner.cutOverlay(s.data.bluespace as Overlay);
    const target = s.data.target as Mob | null | undefined;
    if (s.data.interrupted || !target) {
      s.owner.toChat("<span class='warning'>The bluespace tug fades away, and you feel that the force has passed you by.</span>");
      return;
    }
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} disappears in a flurry of sparks!</span>`, `<span class='warning'>The unknown force snatches briefly you from reality, and deposits you next to ${e(target.name)}!</span>`);
    doSparks(3, true, s.owner);
    s.owner.forceMove(target.loc);
  },
});

/** frozenstasis: frozen in a block of ice until it breaks or they resist out */
defineStatus({
  id: "slime_frozen",
  // Will remove self when block breaks.
  duration: -1,
  alert: "freon/stasis",
  apply: (s) => {
    const cube = world.spawn("/obj/structure/ice_stasis", s.owner.getTurf());
    s.data.cube = cube;
    s.owner.forceMove(cube);
    s.owner.traits.add(Trait.Godmode);
  },
  tick: (s) => {
    const cube = s.data.cube as Living["loc"];
    if (!cube || s.owner.loc !== cube) endStatus(s);
  },
  remove: (s) => {
    const cube = s.data.cube as Living["loc"];
    if (cube) cube.qdel();
    s.owner.traits.delete(Trait.Godmode);
  },
});

// COMSIG_LIVING_RESIST: resisting out of the recall and the ice
world.events.on("resist", (L: Living) => {
  const recall = hasStatus(L, "slime_recall");
  if (recall) {
    recall.data.interrupted = true;
    endStatus(recall);
  }
  if (hasStatus(L, "slime_frozen")) removeStatus(L, "slime_frozen");
});

/** The body made by spawning a mob of someone's own type, looking like them if they're a carbon */
export function makeClone(owner: Living): Living {
  const clone = world.spawn<Living>(owner.type, owner.loc);
  if (clone instanceof Carbon && owner instanceof Carbon) {
    clone.realName = owner.realName;
    getDNA(owner).transferIdentity(clone);
    updateappearance(clone, true, true);
  }
  return clone;
}

/** slime_clone: the mind goes into a decaying copy of the body, and comes back when the copy falls */
defineStatus({
  id: "slime_cloned",
  duration: -1,
  apply: (s) => {
    const clone = makeClone(s.owner);
    s.data.clone = clone;
    if (s.owner.mind) {
      // For when the clone gibs.
      s.data.originalmind = s.owner.mind;
      s.owner.mind.transferTo(clone);
    }
    applyStatus(clone, "slime_clonedecay");
  },
  tick: (s) => {
    const clone = s.data.clone as Living | null;
    if (!clone || clone.destroyed || clone.stat !== Stat.Conscious) endStatus(s);
  },
  remove: (s) => {
    const clone = s.data.clone as Living | null;
    const originalmind = s.data.originalmind as Mind | undefined;
    if (clone?.mind) clone.mind.transferTo(s.owner);
    else if (originalmind) {
      originalmind.transferTo(s.owner);
      if (originalmind.userkey) setUserkey(s.owner, originalmind.userkey);
    }
    if (clone) {
      clone.unequipEverything();
      clone.qdel();
    }
  },
});

defineStatus({
  id: "slime_clonedecay",
  duration: -1,
  alert: "clone_decay",
  tick: (s) => {
    s.owner.adjustToxLoss(1, false);
    s.owner.adjustOxyLoss(1, false);
    s.owner.adjustBruteLoss(1, false);
    s.owner.adjustFireLoss(1, false);
    s.owner.color = "#007BA7";
  },
});

defineStatus({
  id: "bloodchill",
  duration: 10000,
  alert: "bloodchill",
  apply: (s) => void s.owner.addMovespeedModifier("bloodchilled", 3),
  tick: (s) => {
    if (prob(50)) s.owner.adjustFireLoss(2);
  },
  remove: (s) => s.owner.removeMovespeedModifier("bloodchilled"),
});

defineStatus({
  id: "bonechill",
  duration: 8000,
  alert: "bonechill",
  apply: (s) => void s.owner.addMovespeedModifier("bonechilled", 3),
  tick: (s) => {
    if (prob(50)) {
      s.owner.adjustFireLoss(1);
      s.owner.jitter(3);
      s.owner.adjustBodytemperature(-10);
    }
  },
  remove: (s) => s.owner.removeMovespeedModifier("bonechilled"),
});

defineStatus({
  id: "rebreathing",
  duration: -1,
  // Just a bit more than normal breathing.
  tick: (s) => void s.owner.adjustOxyLoss(-6, false),
});

// ---- consuming extracts ----

defineStatus({
  id: "firecookie",
  statusType: "replace",
  duration: 10000,
  apply: (s) => {
    s.owner.traits.add(Trait.ResistCold, "firecookie");
    s.owner.adjustBodytemperature(110);
  },
  remove: (s) => void s.owner.traits.delete(Trait.ResistCold, "firecookie"),
});

defineStatus({
  id: "watercookie",
  statusType: "replace",
  duration: 10000,
  apply: (s) => void s.owner.traits.add(Trait.NoSlipWater, "watercookie"),
  tick: (s) => {
    const U = s.owner.getTurf();
    if (U) for (const T of world.turfsInRange(U, 1)) if (T instanceof OpenTurf) T.makeSlippery(TurfWet.Water, 1000, 500);
  },
  remove: (s) => void s.owner.traits.delete(Trait.NoSlipWater, "watercookie"),
});

defineStatus({
  id: "metalcookie",
  statusType: "replace",
  duration: 10000,
  apply: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.bruteMod *= 0.9;
  },
  remove: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.bruteMod /= 0.9;
  },
});

defineStatus({
  id: "sparkcookie",
  statusType: "replace",
  duration: 30000,
  apply: (s) => {
    if (s.owner instanceof Human) {
      s.data.originalCoeff = s.owner.physiology.siemensCoeff;
      s.owner.physiology.siemensCoeff = 0;
    }
  },
  remove: (s) => {
    // The coefficient it put back is whatever it was when the cookie was eaten
    if (s.owner instanceof Human) s.owner.physiology.siemensCoeff = s.data.originalCoeff as number;
  },
});

defineStatus({
  id: "toxincookie",
  statusType: "replace",
  duration: 60000,
  apply: (s) => void s.owner.traits.add(Trait.ToxinLover, "toxincookie"),
  remove: (s) => void s.owner.traits.delete(Trait.ToxinLover, "toxincookie"),
});

/**
 * timecookie: meant to speed up a human's do_afters, but the original never gets the human it means to change, and
 * runtimes on it. The effect is left on them for good, doing nothing, without ever ticking or running out; on anyone
 * else it does nothing for a minute.
 */
defineStatus({
  id: "timecookie",
  statusType: "replace",
  duration: 60000,
  apply: (s) => {
    if (s.owner instanceof Human) s.data.duration = -1;
  },
});

defineStatus({
  id: "lovecookie",
  statusType: "replace",
  duration: 30000,
  tick: (s) => {
    if (s.owner.stat !== Stat.Conscious) return;
    if (s.owner instanceof Carbon && s.owner.handcuffed) return;
    const huggables: Carbon[] = [];
    const U = s.owner.getTurf();
    if (U) for (const L of world.inRange(U, 1)) if (L instanceof Carbon && L !== s.owner) huggables.push(L);
    if (huggables.length) {
      const hugged = pick(huggables);
      s.owner.visibleMessage(`<span class='notice'>${e(s.owner.name)} hugs ${e(hugged.name)}!</span>`, `<span class='notice'>You hug ${e(hugged.name)}!</span>`);
    }
  },
});

defineStatus({
  id: "tarcookie",
  statusType: "replace",
  duration: 10000,
  tick: (s) => {
    const U = s.owner.getTurf();
    if (U) for (const L of [...world.inRange(U, 1)]) if (L instanceof Human && L !== s.owner) applyStatus(L, "tarfoot");
  },
});

defineStatus({
  id: "tarfoot",
  statusType: "replace",
  duration: 3000,
  apply: (s) => void s.owner.addMovespeedModifier(MOVESPEED_ID_TARFOOT, 0.5, ON_FOOT),
  remove: (s) => s.owner.removeMovespeedModifier(MOVESPEED_ID_TARFOOT),
});

/** The mobs looking like spooky skeletons to everyone (the "spookyscary" alternate appearance) */
const spooked = new Set<Living>();
defineStatus({
  id: "spookcookie",
  statusType: "replace",
  duration: 30000,
  apply: (s) => {
    spooked.add(s.owner);
    s.owner.changed();
  },
  remove: (s) => {
    spooked.delete(s.owner);
    s.owner.changed();
  },
});
const baseViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  const out = baseViewerAppearance(viewer, target, ap);
  if (target instanceof Living && spooked.has(target)) return { ...out, icon: "icons/mob/simple_human", state: "skeleton", overlays: undefined };
  return out;
};

defineStatus({
  id: "peacecookie",
  statusType: "replace",
  duration: 10000,
  tick: (s) => {
    const U = s.owner.getTurf();
    if (U) for (const L of [...world.inRange(U, 1)]) if (L instanceof Living) applyStatus(L, "plur");
  },
});

defineStatus({
  id: "plur",
  statusType: "replace",
  duration: 3000,
  apply: (s) => void s.owner.traits.add(Trait.Pacifism, "peacecookie"),
  remove: (s) => void s.owner.traits.delete(Trait.Pacifism, "peacecookie"),
});

defineStatus({
  id: "adamantinecookie",
  statusType: "replace",
  duration: 10000,
  apply: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.burnMod *= 0.9;
  },
  remove: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.burnMod /= 0.9;
  },
});

// ---- the stabilized extracts' helpers ----

defineStatus({ id: "stabilizedbluespacecooldown", duration: 120000 });
defineStatus({ id: "brokenpeace", duration: 120000 });

/** pinkdamagetracker: the damage a creature at peace with a stabilized pink extract's holder has taken */
defineStatus({
  id: "pinkdamagetracker",
  duration: -1,
  apply: (s) => {
    s.data.damage = 0;
    // lasthealth starts out null, which counts as nothing
    s.data.lasthealth = 0;
  },
  tick: (s) => {
    const lasthealth = s.data.lasthealth as number;
    if (lasthealth - s.owner.health > 0) s.data.damage = (s.data.damage as number) + (lasthealth - s.owner.health);
    s.data.lasthealth = s.owner.health;
  },
});

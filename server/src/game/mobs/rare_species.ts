// The species you only meet through admins, magic mirrors, slime extracts and Halloween: androids, corporate agents,
// mushroompeople, snailpeople, angels, vampires, dullahans and synths. From species_types/android.dm, corporate.dm,
// mushpeople.dm, snail.dm, angel.dm, vampire.dm, dullahan.dm and synths.dm, plus the snail crawl element.
import { TurfWet } from "../turfs/wet_floor";
import { MovementType } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait, SPECIES_TRAIT } from "../../engine/traits";
import { Carbon, Human } from "./human";
import { addSpecies, speciesBase, mutantParts, getSpecies, roundstartOverrides, type Species } from "./species";
import { Bodypart } from "./limbs";
import { getBodypart, regenerateLimb, BODYPART_ROBOTIC, BODYPART_ORGANIC } from "./bodyparts";
import { Storage } from "../items/storage";
import { OpenTurf } from "../turfs/turfs";
import { airOf } from "../atmos/air";
import { newArt, martialArtOf } from "../combat/martial";
import { languageByPath } from "../languages";
import { hearSay } from "../speech";
import { createSpell, addSpell, removeSpell, type Spell } from "../spells/spell";
/** batform: attached to the species, not the body */
const batforms = new WeakMap<import("./human").Human, Spell>();
import { isHoliday, HALLOWEEN } from "../holidays";

const NODROP = 2;

// ---- androids ----
addSpecies(speciesBase({
  id: "android",
  name: "Android",
  limbsId: "synth",
  greyscale: false,
  sayMod: "states",
  traits: ["nometabolism" as Trait, "toximmune" as Trait, Trait.ResistHeat, Trait.NoBreath, Trait.ResistCold, Trait.ResistHighPressure, Trait.ResistLowPressure, Trait.RadImmune, Trait.NoFire, Trait.PiercImmune, Trait.NoHunger, "limbattachment" as Trait],
  // Every limb goes robotic, and back again
  onGain: (h) => {
    for (const O of h.bodyparts) O.changeBodypartStatus(BODYPART_ROBOTIC, false, true);
  },
  onLose: (h) => {
    for (const O of h.bodyparts) O.changeBodypartStatus(BODYPART_ORGANIC, false, true);
  },
}));
world.events.on("speciesChanged", (h: Human) => {
  // mutanttongue: the robot voicebox
  if (h.speciesId !== "android") return;
  const tongue = h.contents.find((c) => (c as Atom & { slot?: string }).slot === "tongue");
  if (tongue && !tongue.isType("/obj/item/organ/tongue/robot")) {
    tongue.qdel();
    world.spawn("/obj/item/organ/tongue/robot", h);
  }
});

// ---- corporate agents ----
addSpecies(speciesBase({
  id: "agent",
  name: "Corporate Agent",
  greyscale: false,
  sexes: false,
  hasHair: false,
  sayMod: "declares",
  // Fast, tough against firearms and lasers, inhumanly strong
  speedMod: -2,
  bruteMod: 0.7,
  burnMod: 0.65,
  coldMod: 0,
  heatMod: 0.5,
  punchDamageLow: 20,
  punchDamageHigh: 30,
  punchStunThreshold: 25,
  attackVerb: "smash",
  attackSound: "sound/weapons/resonator_blast.ogg",
  traits: [Trait.RadImmune, Trait.VirusImmune, Trait.PiercImmune, "nodismember" as Trait, "nolimbdisable" as Trait, Trait.NoHunger],
}));

// ---- mushroompeople ----
const NO_EQUIP_MUSH = new Set(["wear_mask", "wear_suit", "gloves", "shoes", "w_uniform"]);
addSpecies(speciesBase({
  id: "mush",
  name: "Mushroomperson",
  fixedColor: "#dbbf92",
  noUniformNeeded: true,
  sayMod: "poofs",
  hasEyes: false,
  noUnderwear: true,
  traits: [Trait.NoBreath, "noflash" as Trait],
  speedMod: 1.5,
  punchDamageLow: 6,
  punchDamageHigh: 14,
  punchStunThreshold: 14,
  burnMod: 1.25,
  heatMod: 1.5,
  mutantEyes: "/obj/item/organ/eyes/night_vision/mushroom",
  canWear: (slot) => !NO_EQUIP_MUSH.has(slot),
  extraOverlays: (h) => mutantParts(h),
  onGain: (h) => {
    if (!h.features.caps) h.features.caps = "Round";
    if (!h.faction.includes("mushroom")) h.faction.push("mushroom");
    // after_equip_job(): pomf pomf
    const lang = languageByPath("/datum/language/mushroom");
    if (lang) h.grantLanguage(lang);
    newArt("mushpunch")?.teach(h);
  },
  onLose: (h) => {
    h.faction = h.faction.filter((f) => f !== "mushroom");
    const art = martialArtOf(h);
    if (art?.id === "mushpunch") art.remove(h);
  },
  life: (h) => {
    // handle_chemicals(): weed killer
    if (h.reagents?.get("/datum/reagent/toxin/plantbgone/weedkiller")) {
      h.adjustToxLoss(3);
      h.reagents.remove("/datum/reagent/toxin/plantbgone/weedkiller", 0.4);
    }
  },
}));

// ---- snailpeople ----
export class SnailShell extends Storage {
  override type = "/obj/item/storage/backpack/snail";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
}
registerType("/obj/item/storage/backpack/snail", SnailShell);

addSpecies(speciesBase({
  id: "snail",
  name: "Snailperson",
  fixedColor: "#336600",
  useMutantColor: true,
  noUnderwear: true,
  sexes: false,
  traits: ["always_clean" as Trait, "noslip_all" as Trait],
  attackVerb: "slap",
  sayMod: "slurs",
  // snails only come out when it's cold and wet, and they're mostly water
  coldMod: 0.5,
  burnMod: 2,
  speedMod: 6,
  punchDamageLow: 1,
  punchDamageHigh: 1,
  siemensCoeff: 2,
  mutantEyes: "/obj/item/organ/eyes/snail",
  onGain: (h) => {
    const bag = h.slots.back;
    if (!(bag instanceof SnailShell)) {
      if (!bag || h.dropItem(bag)) h.equipToSlot(world.spawn<Item>("/obj/item/storage/backpack/snail", null), "back", true);
    }
  },
  onLose: (h) => {
    h.movespeedModifiers.delete("snail_crawl");
    const bag = h.slots.back;
    if (bag instanceof SnailShell) {
      const t = h.getTurf();
      for (const c of [...bag.contents]) c.forceMove(t);
      bag.itemFlags &= ~NODROP;
      h.unequip(bag, true);
      bag.qdel();
    }
  },
  life: (h) => {
    // handle_chemicals(): salt
    if (h.reagents?.get("/datum/reagent/consumable/sodiumchloride")) {
      h.adjustFireLoss(2);
      h.playSound("sound/weapons/sear.ogg", 30, true);
      h.reagents.remove("/datum/reagent/consumable/sodiumchloride", 0.4);
    }
  },
}));
/** snailcrawl: crawling leaves lube behind and goes much faster */
world.events.on("mobMoved", (m: Mob) => {
  if (!(m instanceof Human) || m.speciesId !== "snail") return;
  const t = m.loc;
  if (m.resting && !m.buckledTo && t instanceof OpenTurf) {
    t.makeSlippery(TurfWet.Lube, 20);
    m.movespeedModifiers.set("snail_crawl", -7);
  } else m.movespeedModifiers.delete("snail_crawl");
});
world.events.on("speciesChanged", (h: Human) => {
  if (h.speciesId !== "snail") return;
  const tongue = h.contents.find((c) => (c as Atom & { slot?: string }).slot === "tongue");
  if (tongue && !tongue.isType("/obj/item/organ/tongue/snail")) {
    tongue.qdel();
    world.spawn("/obj/item/organ/tongue/snail", h);
  }
});

// ---- angels ----
type Flier = Human & { wingsOpen?: boolean };
/** CanFly() */
function canFly(h: Human, quiet = false) {
  if (h.stat !== Stat.Conscious || h.lying) return false;
  // HIDEJUMPSUIT (1): jumpsuits have wing holes, suits that cover them don't
  const suit = h.slots.wear_suit;
  if (suit && suit.flagsInv & 1) {
    if (!quiet) h.toChat("Your suit blocks your wings from extending!");
    return false;
  }
  const t = h.getTurf();
  if (!t) return false;
  if ((airOf(t)?.pressure() ?? 0) <= 30) {
    if (!quiet) h.toChat("<span class='warning'>The atmosphere is too thin for you to fly!</span>");
    return false;
  }
  return true;
}
/** ToggleFlight() */
function toggleFlight(h: Human, on: boolean) {
  const f = h as Flier;
  if (on && canFly(h)) {
    h.setMovetype(h.movementType | MovementType.Flying);
    f.wingsOpen = true;
    h.traits.add(Trait.NegatesGravity);
    h.movespeedModifiers.set("angel_flight", -0.35);
  } else {
    h.setMovetype(h.movementType & ~MovementType.Flying);
    f.wingsOpen = false;
    h.traits.delete(Trait.NegatesGravity);
    h.movespeedModifiers.delete("angel_flight");
  }
  h.updateIcon();
}
/** flyslip(): stunned mid-flight, the wings spazz out */
function flyslip(h: Human) {
  h.toChat("<span class='notice'>Your wings spazz out and launch you!</span>");
  h.playSound("sound/misc/slip.ogg", 50, true, -3);
  for (const i of [...h.held]) if (i) h.dropItem(i);
  h.stopPulling();
  const dir = h.dir;
  if (h.buckledTo) {
    const b = h.buckledTo as Atom & { userUnbuckle?(m: Mob, u: Mob): void; step?(d: number): boolean };
    b.userUnbuckle?.(h, h);
    b.step?.(dir);
    return;
  }
  for (let i = 1; i < 5; i++) h.addTimer(() => h.step(dir), i);
}
addSpecies(speciesBase({
  id: "angel",
  name: "Angel",
  limbsId: "human",
  useSkinTone: true,
  hasHair: true,
  canWear: (slot) => slot !== "back",
  extraOverlays: (h) => mutantParts(h),
  traits: [Trait.Holy],
  onGain: (h) => {
    h.features.wings = "Angel";
    h.addAction({ id: "angel_flight", name: "Toggle Flight", icon: "icons/mob/actions/actions_items", state: "flight", use: () => {
      if (!canFly(h)) return;
      if (h.movementType & MovementType.Flying) {
        h.toChat("<span class='notice'>You settle gently back onto the ground...</span>");
        toggleFlight(h, false);
      } else {
        h.toChat("<span class='notice'>You beat your wings and begin to hover gently above the ground...</span>");
        toggleFlight(h, true);
        h.resting = false;
      }
    } });
  },
  onLose: (h) => {
    h.removeAction("angel_flight");
    toggleFlight(h, false);
    if (h.features.wings === "Angel") h.features.wings = "None";
  },
  // HandleFlight()
  life: (h) => {
    if (h.movementType & MovementType.Flying && !canFly(h, true)) toggleFlight(h, false);
  },
  spaceMove: (h) => !!(h.movementType & MovementType.Flying),
}));
world.events.on("mobStunned", (m: Mob) => {
  if (!(m instanceof Human) || m.speciesId !== "angel" || !(m.movementType & MovementType.Flying)) return;
  toggleFlight(m, false);
  flyslip(m);
});

// ---- vampires ----
const BLOOD_VOLUME_SURVIVE = 122;
const BLOOD_VOLUME_MAXIMUM = 2000;
const VAMP_DRAIN_AMOUNT = 50;
const drainCooldown = new WeakMap<Human, number>();
const batCooldown = new WeakMap<Human, number>();
/** organ_action/vampire: drain whoever you're grabbing */
async function drainVictim(h: Human) {
  if ((drainCooldown.get(h) ?? -Infinity) >= world.time) return h.toChat("<span class='warning'>You just drained blood, wait a few seconds!</span>");
  const victim = h.pulling;
  if (!(victim instanceof Carbon)) return;
  if (h.bloodVolume >= BLOOD_VOLUME_MAXIMUM) return h.toChat("<span class='warning'>You're already full!</span>");
  if (victim.stat === Stat.Dead) return h.toChat("<span class='warning'>You need a living victim!</span>");
  const vb = victim as Carbon & { bloodVolume?: number; species?: Species };
  if (!vb.bloodVolume || vb.hasTrait("noblood" as Trait)) return h.toChat(`<span class='warning'>${e(victim.name)} doesn't have blood!</span>`);
  drainCooldown.set(h, world.time + 30);
  if (victim.hasTrait(Trait.Holy)) {
    victim.toChat(`<span class='warning'>${e(h.name)} tries to bite you, but stops before touching you!</span>`);
    return h.toChat(`<span class='warning'>${e(victim.name)} is blessed! You stop just in time to avoid catching fire.</span>`);
  }
  if (victim.reagents?.get("/datum/reagent/consumable/garlic")) {
    victim.toChat(`<span class='warning'>${e(h.name)} tries to bite you, but recoils in disgust!</span>`);
    return h.toChat(`<span class='warning'>${e(victim.name)} reeks of garlic! you can't bring yourself to drain such tainted blood.</span>`);
  }
  if (!(await h.doAfter(30, victim))) return;
  const drained = Math.min(vb.bloodVolume, VAMP_DRAIN_AMOUNT, BLOOD_VOLUME_MAXIMUM - h.bloodVolume);
  victim.toChat(`<span class='danger'>${e(h.name)} is draining your blood!</span>`);
  h.toChat("<span class='notice'>You drain some blood!</span>");
  h.playSound("sound/items/drink.ogg", 30, true, -2);
  vb.bloodVolume = Math.min(Math.max(vb.bloodVolume - drained, 0), BLOOD_VOLUME_MAXIMUM);
  h.bloodVolume = Math.min(Math.max(h.bloodVolume + drained, 0), BLOOD_VOLUME_MAXIMUM);
  if (!vb.bloodVolume) h.toChat(`<span class='notice'>You finish off ${e(victim.name)}'s blood supply.</span>`);
}
export { drainVictim };
addSpecies(speciesBase({
  id: "vampire",
  name: "Vampire",
  // Whips deal 2x damage to vampires
  checkSpeciesWeakness: (weapon) => (weapon.isType("/obj/item/nullrod/whip") ? 1 : 0),
  limbsId: "human",
  useSkinTone: true,
  hasHair: true,
  traits: [Trait.NoHunger, Trait.NoBreath],
  onGain: (h) => {
    h.toChat("You are a <span class='danger'>Vampire</span>. You will slowly but constantly lose blood if outside of a coffin. If inside a coffin, you will slowly heal. You may gain more blood by grabbing a live victim and using your drain ability.");
    h.skinTone = "albino";
    h.addAction({ id: "vampire_drain", name: "Drain Victim", icon: "icons/mob/actions/actions_items", state: "default", use: () => void drainVictim(h) });
    h.addAction({ id: "vampire_heart", name: "Check Blood Level", icon: "icons/mob/actions/actions_items", state: "default", use: () => h.toChat(`<span class='notice'>Current blood level: ${Math.round(h.bloodVolume)}/${BLOOD_VOLUME_MAXIMUM}.</span>`) });
    // The bat form belongs to the species, so cloning doesn't duplicate it
    if (!batforms.has(h)) {
      const S = createSpell("/obj/effect/proc_holder/spell/targeted/shapeshift/bat");
      batforms.set(h, S);
      addSpell(h, S);
    }
  },
  onLose: (h) => {
    for (const id of ["vampire_drain", "vampire_heart"]) h.removeAction(id);
    if (batforms.has(h)) {
      removeSpell(h, "/obj/effect/proc_holder/spell/targeted/shapeshift/bat");
      batforms.delete(h);
    }
  },
  life: (h) => {
    if (h.loc?.isType("/obj/structure/closet/crate/coffin")) {
      h.adjustBruteLoss(-4);
      h.adjustFireLoss(-4);
      h.adjustToxLoss(-4);
      h.adjustOxyLoss(-4);
      h.adjustCloneLoss(-4);
      return;
    }
    h.bloodVolume -= 0.75;
    if (h.bloodVolume <= BLOOD_VOLUME_SURVIVE) {
      h.toChat("<span class='danger'>You ran out of blood!</span>");
      h.dust();
      return;
    }
    if (h.getTurf()?.area?.isType("/area/chapel")) {
      h.toChat("<span class='warning'>You don't belong here!</span>");
      h.adjustFireLoss(20);
      h.adjustFireStacks(6);
      h.igniteMob();
    }
  },
}));

// ---- dullahans ----
type Dullahan = Human & { dullahanHead?: Bodypart | null; dullahanBlind?: boolean };
/** on_species_gain(): the head comes off and goes in your hands; you see and speak from it */
function detachHead(h: Human) {
  const d = h as Dullahan;
  const head = getBodypart(h, "head") as Bodypart | null;
  if (!head) return;
  // A dullahan's own brain, eyes, ears and tongue live in its chest and stay with the body
  for (const o of h.contents) if (o.isType("/obj/item/organ") && ["head", "eyes", "mouth"].includes((o as Item & { zone: string }).zone)) (o as Item & { zone: string }).zone = "chest";
  head.dropLimb();
  head.throwforce = 25;
  (head as Bodypart & { dullahanOwner?: Human }).dullahanOwner = h;
  d.dullahanHead = head;
  d.dullahanBlind = false;
  h.putInHands(head);
  h.eye = head;
  h.updateIcon();
}
addSpecies(speciesBase({
  id: "dullahan",
  name: "Dullahan",
  limbsId: "human",
  useSkinTone: true,
  hasHair: true,
  traits: [Trait.NoHunger, Trait.NoBreath],
  onGain: (h) => {
    detachHead(h);
    h.addAction({ id: "dullahan_view", name: "Toggle Perspective", icon: "icons/mob/actions/actions_items", state: "default", use: () => {
      const d = h as Dullahan;
      d.dullahanBlind = !d.dullahanBlind;
      // Switch between seeing normally from your head, or blindly from your body
      h.eye = d.dullahanBlind ? null : d.dullahanHead ?? null;
      if (d.dullahanBlind) h.eyeBlind = Math.max(h.eyeBlind, 2);
    } });
  },
  onLose: (h) => {
    const d = h as Dullahan;
    h.removeAction("dullahan_view");
    h.eye = null;
    const head = d.dullahanHead;
    d.dullahanHead = null;
    // The relay in the old head goes; the head itself stays where it is
    if (head && !head.destroyed) (head as Bodypart & { dullahanOwner?: Human | null }).dullahanOwner = null;
    regenerateLimb(h, "head", false);
    h.updateIcon();
  },
  life: (h) => {
    const d = h as Dullahan;
    if (d.dullahanBlind) h.eyeBlind = Math.max(h.eyeBlind, 2);
    // Lose the head, or put it back on, and the body comes apart
    if (!d.dullahanHead || d.dullahanHead.destroyed || !h.missingLimbs.has("head")) {
      d.dullahanHead = null;
      h.gib();
    }
  },
}));
// The tongue: you talk out of your head
world.events.on("preSpeak", (m: Mob, message: string, takeover: { handled: boolean }) => {
  if (!(m instanceof Human) || m.speciesId !== "dullahan") return;
  const head = (m as Dullahan).dullahanHead;
  takeover.handled = true;
  if (!head || head.destroyed) return;
  hearSay(head, message.replace(/^[;:.]\S?\s*/, ""), m.getLanguageHolder().selectedDefaultLanguage ?? "galactic_common", "say", 7);
});
// The relay: you hear what your head hears
world.events.on("hear", (speaker: Atom, text: string) => {
  for (const m of world.mobs) {
    if (!(m instanceof Human) || m.speciesId !== "dullahan") continue;
    const head = (m as Dullahan).dullahanHead;
    if (!head || head.destroyed || speaker === head || speaker === m) continue;
    const ht = head.getTurf();
    const st = speaker.getTurf();
    const mt = m.getTurf();
    if (!ht || !st || ht.z !== st.z || Math.max(Math.abs(ht.x - st.x), Math.abs(ht.y - st.y)) > 7) continue;
    // already in earshot of the body
    if (mt && mt.z === st.z && Math.max(Math.abs(mt.x - st.x), Math.abs(mt.y - st.y)) <= 7) continue;
    m.toChat(`<span class='game say'><span class='name'>${e(speaker.name)}</span> <span class='message'>says, "${e(text)}"</span></span>`);
  }
});
// Vampires and dullahans can be picked at roundstart on Halloween
roundstartOverrides.vampire = () => isHoliday(HALLOWEEN);
roundstartOverrides.dullahan = () => isHoliday(HALLOWEEN);

// ---- synths ----
const SYNTH_TRAITS = [Trait.VirusImmune, "nodismember" as Trait, "nolimbdisable" as Trait, Trait.NoHunger, Trait.NoBreath];
function synth(id: string, name: string, over: Partial<Species> = {}) {
  addSpecies(speciesBase({
    id,
    name,
    limbsId: "synth",
    greyscale: false,
    sexes: false,
    sayMod: "beep boops",
    traits: SYNTH_TRAITS,
    life: (h) => {
      // handle_chemicals(): synthflesh patches them up a little
      if (h.reagents?.get("/datum/reagent/medicine/synthflesh")) {
        h.adjustBruteLoss(-2.5);
        h.adjustFireLoss(-2.5);
        h.reagents.remove("/datum/reagent/medicine/synthflesh", 0.4);
      }
    },
    ...over,
  }));
}
synth("synth", "Synth");
synth("military_synth", "Military Synth", { armor: 25, punchDamageLow: 10, punchDamageHigh: 19, punchStunThreshold: 14 });
/** assume_disguise(): a synth looks and sounds like whatever it was before */
world.events.on("speciesChanged", (h: Human, old: Species) => {
  if (h.speciesId !== "synth" && h.speciesId !== "military_synth") return;
  if (!old || old.id === "synth" || old.id === "military_synth") return;
  const own = getSpecies(h.speciesId);
  h.species = {
    ...own,
    name: old.name,
    sayMod: old.sayMod,
    sexes: old.sexes,
    attackVerb: old.attackVerb,
    attackSound: old.attackSound,
    missSound: old.missSound,
    limbsId: old.limbsId,
    greyscale: old.greyscale,
    useSkinTone: old.useSkinTone,
    useMutantColor: old.useMutantColor,
    fixedColor: old.fixedColor,
    hasHair: old.hasHair,
    hasEyes: old.hasEyes,
    noUniformNeeded: old.noUniformNeeded,
    canWear: old.canWear,
    extraOverlays: old.extraOverlays,
    traits: [...new Set([...own.traits, ...old.traits])],
  };
  for (const t of h.species.traits) h.traits.add(t, SPECIES_TRAIT);
  h.updateIcon();
});

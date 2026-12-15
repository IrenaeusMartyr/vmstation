// The wish granters, from game/machinery/wishgranter.dm, antagonists/wishgranter and the Wild West away mission
// (mission_code/wildwest.dm). The one in the lavaland cube makes whoever insists into its avatar: hulk, x-ray,
// space adaptation and telekinesis, with the objective to escape alone. The dark one in the Wild West vault grants
// one wish of five, every one of them at a terrible cost. Also the Wild West's meat grinder.
import { world } from "../engine/world";
import { escapeHtml as e } from "../engine/atom";
import type { Movable } from "../engine/movable";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Obj } from "../engine/obj";
import { registerType } from "../engine/registry";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Machinery } from "./machinery/machinery";
import { AntagDatum, HijackStance, registerAntag } from "./antag/antag";
import { HijackObjective } from "./antag/objective";
import { getDNA } from "./genetics/dna";
import { defineStatus, applyStatus, hasStatus } from "./status_effects";
import { registerUI } from "./ui";
import { addVerb } from "./verbs";
import { Effect, doSparks } from "./effects/effects";
import { explosion } from "./explosion";
import { log, LogCategory } from "../log";
import { pick } from "./util";
import { mindOf } from "./mind";

/** is_special_character(): already an antagonist */
const isSpecial = (h: Human): boolean => !!h.mind?.isAntag();

// ---- the avatar ----
export class WishgranterAvatar extends AntagDatum {
  override type = "/datum/antagonist/wishgranter";
  override showNameInCheckAntagonists = true;
  override name = "Wishgranter Avatar";
  override canHijack = HijackStance.Hijacker;
  override onGain() {
    if (this.owner) this.owner.specialRole = "Avatar of the Wish Granter";
    this.objectives.push(new HijackObjective(this.owner));
    super.onGain();
    this.givePowers();
  }
  override greet() {
    this.owner?.current?.toChat("<B>Your inhibitions are swept away, the bonds of loyalty broken, you are free to murder as you please!</B>");
    this.owner?.announceObjectives();
  }
  givePowers() {
    const h = this.body;
    if (!h) return;
    const dna = getDNA(h);
    for (const m of ["hulk", "thermal/x_ray", "space_adaptation", "telekinesis"]) dna.addMutation(`/datum/mutation/human/${m}`);
  }
}
export function makeAvatar(h: Human) {
  return mindOf(h).addAntagDatum(new WishgranterAvatar());
}

// ---- the wish granter in the lavaland cube ----
export class WishGranter extends Machinery {
  override type = "/obj/machinery/wish_granter";
  override density = true;
  charges = 1;
  insisting = 0;
  override powerChange() {}
  override attackHand(user: Mob) {
    if (this.charges <= 0) {
      user.toChat("The Wish Granter lies silent.");
      return true;
    }
    if (!(user instanceof Human)) {
      user.toChat("You feel a dark stirring inside of the Wish Granter, something you want nothing of. Your instincts are better than any man's.");
      return true;
    }
    if (isSpecial(user)) {
      user.toChat("Even to a heart as dark as yours, you know nothing good will come of this.  Something instinctual makes you pull away.");
      return true;
    }
    if (!this.insisting) {
      user.toChat("Your first touch makes the Wish Granter stir, listening to you.  Are you really sure you want to do this?");
      this.insisting++;
      return true;
    }
    user.toChat(`You speak.  ${pick(["I want the station to disappear", "Humanity is corrupt, mankind must be destroyed", "I want to be rich", "I want to rule the world", "I want immortality."])}.  The Wish Granter answers.`);
    user.toChat("Your head pounds for a moment, before your vision clears.  You are the avatar of the Wish Granter, and your power is LIMITLESS!  And it's all yours.  You need to make sure no one can take it from you.  No one can know, first.");
    this.charges--;
    this.insisting = 0;
    makeAvatar(user);
    user.toChat("You have a very bad feeling about this.");
    log(LogCategory.Game, `${user.userkey ?? "npc"}/${user.realName} became the avatar of the wish granter`);
    return true;
  }
}
registerType("/obj/machinery/wish_granter", WishGranter);

// ---- the dark wish granter in the Wild West vault ----
const WISHES = ["Power", "Wealth", "Immortality", "To Kill", "Peace"];
export class DarkWishGranter extends Machinery {
  override type = "/obj/machinery/wish_granter_dark";
  override density = true;
  charges = 1;
  insisting = 0;
  override powerChange() {}
  override attackHand(user: Mob) {
    if (this.charges <= 0) {
      user.toChat("The Wish Granter lies silent.");
      return true;
    }
    if (!(user instanceof Human)) {
      user.toChat("You feel a dark stirring inside of the Wish Granter, something you want nothing of. Your instincts are better than any man's.");
      return true;
    }
    if (isSpecial(user)) {
      user.toChat("Even to a heart as dark as yours, you know nothing good will come of this.  Something instinctual makes you pull away.");
      return true;
    }
    if (!this.insisting) {
      user.toChat("Your first touch makes the Wish Granter stir, listening to you.  Are you really sure you want to do this?");
      this.insisting++;
      return true;
    }
    this.charges--;
    this.insisting = 0;
    pendingWishes.set(user, this);
    user.client?.openWindow({ id: "picker:wish", kind: "picker", title: "Wish", width: 240, height: 240, data: { ui: "wishgranter", action: "wish", arg: "wish", options: WISHES.map((w) => ({ id: w, name: w })) } });
    return true;
  }
}
registerType("/obj/machinery/wish_granter_dark", DarkWishGranter);
const pendingWishes = new WeakMap<Human, DarkWishGranter>();

/** The wish, and its price */
export function grantWish(user: Human, granter: DarkWishGranter, wish: string) {
  const selfish = "The Wish Granter punishes you for your selfishness, claiming your soul and warping your body to match the darkness in your heart.";
  switch (wish) {
    case "Power": {
      user.toChat("<B>Your wish is granted, but at a terrible cost...</B>");
      user.toChat(selfish);
      const dna = getDNA(user);
      for (const m of ["laser_eyes", "space_adaptation", "thermal/x_ray"]) dna.addMutation(`/datum/mutation/human/${m}`);
      user.setSpecies("shadow");
      break;
    }
    case "Wealth":
      user.toChat("<B>Your wish is granted, but at a terrible cost...</B>");
      user.toChat(selfish);
      world.spawn("/obj/structure/closet/syndicate/resources/everything", granter.getTurf());
      user.setSpecies("shadow");
      break;
    case "Immortality":
      user.toChat("<B>Your wish is granted, but at a terrible cost...</B>");
      user.toChat(selfish);
      (user as Human & { immortal?: boolean }).immortal = true;
      user.setSpecies("shadow");
      break;
    case "To Kill":
      user.toChat("<B>Your wish is granted, but at a terrible cost...</B>");
      user.toChat("The Wish Granter punishes you for your wickedness, claiming your soul and warping your body to match the darkness in your heart.");
      makeAvatar(user);
      user.setSpecies("shadow");
      break;
    case "Peace":
      user.toChat("<B>Whatever alien sentience that the Wish Granter possesses is satisfied with your wish. There is a distant wailing as the last of the Faithless begin to die, then silence.</B>");
      user.toChat("You feel as if you just narrowly avoided a terrible fate...");
      for (const m of [...world.mobs]) if (m.isType("/mob/living/simple_animal/hostile/faithless") && m instanceof Living && m.stat !== Stat.Dead) m.death();
      break;
    default:
      return;
  }
  log(LogCategory.Game, `${user.userkey ?? "npc"}/${user.realName} wished for ${wish}`);
}
registerUI("wishgranter", (p, action, params) => {
  const h = p.mob;
  if (action !== "wish" || !(h instanceof Human)) return;
  const granter = pendingWishes.get(h);
  if (!granter) return;
  pendingWishes.delete(h);
  grantWish(h, granter, String(params.wish));
});

/** The syndicate resources closet the Wealth wish leaves: two full stacks of everything */
const EVERYTHING = ["/obj/item/stack/sheet/metal", "/obj/item/stack/sheet/glass", "/obj/item/stack/sheet/mineral/gold", "/obj/item/stack/sheet/mineral/silver", "/obj/item/stack/sheet/mineral/plasma", "/obj/item/stack/sheet/mineral/uranium", "/obj/item/stack/sheet/mineral/diamond", "/obj/item/stack/sheet/mineral/bananium", "/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/mineral/titanium", "/obj/item/stack/sheet/mineral/plastitanium", "/obj/item/stack/rods", "/obj/item/stack/sheet/bluespace_crystal", "/obj/item/stack/sheet/mineral/abductor", "/obj/item/stack/sheet/plastic", "/obj/item/stack/sheet/mineral/wood"];
world.events.on("atomSpawned", (a: import("../engine/atom").Atom) => {
  if (a.type !== "/obj/structure/closet/syndicate/resources/everything") return;
  for (let i = 0; i < 2; i++) for (const path of EVERYTHING) {
    const s = world.spawn<import("../engine/item").Item & { maxAmount?: number; amount?: number }>(path, a);
    if (s.maxAmount) s.amount = s.maxAmount;
  }
});

// ---- immortality: the Resurrection verb and the wish granter's gift ----
defineStatus({
  id: "wish_granters_gift",
  duration: 50,
  alert: "wish_granters_gift",
  apply: (s) => s.owner.toChat("<span class='notice'>Death is not your end! The Wish Granter's energy suffuses you, and you begin to rise...</span>"),
  remove: (s) => {
    const o = s.owner;
    o.revive(true);
    o.visibleMessage(`<span class='warning'>${e(o.name)} appears to wake from the dead, having healed all wounds!</span>`, "<span class='notice'>You have regenerated.</span>");
  },
});
addVerb({ name: "immortality", label: "Resurrection", category: "Immortality", available: (p) => !!(p.mob as Human & { immortal?: boolean } | null)?.immortal, run: (p) => {
  const c = p.mob;
  if (!(c instanceof Living)) return;
  if (c.stat === Stat.Conscious) return c.toChat("<span class='notice'>You're not dead yet!</span>");
  if (hasStatus(c, "wish_granters_gift")) return c.toChat("<span class='warning'>You're already resurrecting!</span>");
  applyStatus(c, "wish_granters_gift");
} });

// ---- the meat grinder ----
export class MeatGrinder extends Effect {
  override type = "/obj/effect/meatgrinder";
  override density = true;
  override anchored = true;
  triggered = false;
  override bumpedBy(thing: Movable) {
    this.trip(thing);
  }
  override crossed(thing: Movable) {
    this.trip(thing);
  }
  trip(thing: Movable) {
    if (this.triggered || !(thing instanceof Human) || thing.stat === Stat.Dead || !thing.userkey) return;
    this.visibleMessage(`<span class='warning'>${e(thing.name)} triggered ${e(this.name)}!</span>`);
    this.triggered = true;
    doSparks(3, true, this);
    explosion(thing, 1, 0, 0, 0);
    this.qdel();
  }
}
registerType("/obj/effect/meatgrinder", MeatGrinder);
registerAntag(WishgranterAvatar);

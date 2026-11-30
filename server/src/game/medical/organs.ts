// organs. ported (simplified) from modules/surgery/organs. every human gets a brain, heart, lungs, liver,
// stomach, eyes, tongue, ears and an appendix as real items inside them. take one out (organ manipulation
// surgery) and you find out what it was for. brains go in MMIs, MMIs go in cyborgs (silicon/assembly.ts)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human, Carbon } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Subsystem, Master } from "../../controllers/master";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

/** slot -> original type path. the body gets one of each */
const DEFAULT_ORGANS: Record<string, string> = {
  brain: "/obj/item/organ/brain",
  heart: "/obj/item/organ/heart",
  lungs: "/obj/item/organ/lungs",
  liver: "/obj/item/organ/liver",
  stomach: "/obj/item/organ/stomach",
  eye_sight: "/obj/item/organ/eyes",
  tongue: "/obj/item/organ/tongue",
  ears: "/obj/item/organ/ears",
  appendix: "/obj/item/organ/appendix",
};
/** which surgery zone each slot lives in (eyes/mouth count as head for surgery) */
export const ORGAN_ZONE: Record<string, "head" | "chest"> = {
  brain: "head", eye_sight: "head", tongue: "head", ears: "head",
  heart: "chest", lungs: "chest", liver: "chest", stomach: "chest", appendix: "chest",
};

export class Organ extends Item {
  /** hearts only: stopped beating (heart-stopper nanites). defibs/the trigger again restart it */
  stopped = false;
  override type = "/obj/item/organ";
  slot = "";
  zone = "chest";
}

/** brains remember whose head they came out of */
export class Brain extends Organ {
  override type = "/obj/item/organ/brain";
  ownerCkey: string | null = null;
  ownerName = "";
}

// carbon/could_speak_in_language asks which tongue a body has
Carbon.tongueOf = (c) => (c instanceof Human ? getOrgan(c, "tongue")?.type ?? null : undefined);

export function organs(h: Human): Organ[] {
  return h.contents.filter((c): c is Organ => c instanceof Organ);
}
export function getOrgan(h: Human, slot: string): Organ | null {
  return organs(h).find((o) => o.slot === slot) ?? null;
}

/** pull an organ out. the brain takes the person with it */
export function removeOrgan(h: Human, o: Organ, user: Mob | null) {
  o.forceMove(h.getTurf());
  log(LogCategory.Attack, `${user?.ckey ?? "?"} removed ${o.name} from ${h.ckey ?? "npc"}/${h.realName}`);
  if (o instanceof Brain) {
    o.ownerCkey = h.ckey;
    o.ownerName = h.realName;
    o.name = `${h.realName}'s brain`;
    if (h.stat !== Stat.Dead) h.death();
    // the person is in the brain now, which means ghost with no way back into this body
    if (h.client) h.ghostize(false);
  }
}

export function insertOrgan(h: Human, o: Organ, user: Mob | null) {
  if (getOrgan(h, o.slot)) return false;
  if (user) user.unequip(o, true);
  o.forceMove(h);
  log(LogCategory.Attack, `${user?.ckey ?? "?"} inserted ${o.name} into ${h.ckey ?? "npc"}/${h.realName}`);
  return true;
}

// every new human gets their insides
world.events.on("humanCreated", (h: Human) => {
  for (const path of Object.values(DEFAULT_ORGANS)) if (typeExists(path)) world.spawn(path, h);
});

// no heart, no lungs, no liver: bad times
class OrganSubsystem extends Subsystem {
  name = "Organs";
  override wait = 20;
  fire() {
    for (const m of world.mobs) {
      if (!(m instanceof Human) || m.stat === Stat.Dead || m.destroyed) continue;
      const have = new Set(organs(m).map((o) => o.slot));
      if (!have.has("brain")) {
        m.death();
        continue;
      }
      // no heart, or a heart that stopped (nanite heart-stoppers): no blood going anywhere
      const heart = getOrgan(m, "heart");
      if (!heart || heart.stopped) m.adjustOxyLoss(8);
      if (!have.has("lungs") && !m.hasTrait(Trait.NoBreath)) m.adjustOxyLoss(4);
      if (!have.has("liver")) m.adjustToxLoss(1);
    }
  }
}
Master.add(new OrganSubsystem());

// defibs can't restart a heart that isn't there
world.events.on("defibCheck", (h: Human, result: { reason: string | null }) => {
  if (!getOrgan(h, "heart")) result.reason = "Resuscitation failed - Patient's heart is missing.";
  else if (!getOrgan(h, "brain")) result.reason = "Resuscitation failed - No brain activity detected.";
});

// ---- the man-machine interface ----
export class MMI extends Item {
  override type = "/obj/item/mmi";
  brain: Brain | null = null;
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Brain && !this.brain) {
      if (!user.transferItemTo(item, this)) return true;
      this.brain = item;
      this.iconState = "mmi_full";
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} sticks ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (!this.brain) return;
    this.brain.forceMove(user.getTurf());
    user.putInHand(this.brain, user.activeHand);
    this.brain = null;
    this.iconState = "mmi_off";
  }
  /** the ghost of whoever's brain this is, if they're still around to be put in a borg */
  occupant() {
    const ck = this.brain?.ownerCkey;
    if (!ck) return null;
    return [...world.players].find((p) => p.ckey === ck && p.mob instanceof Observer) ?? null;
  }
}

// organ manipulation surgery picks: remove one or put the held one in
registerUI("organsurgery", (p, action, params) => {
  const u = p.mob;
  const h = world.get(Number(params.target));
  if (!u || !(h instanceof Human) || !u.adjacent(h)) return;
  if (action === "pick") {
    const op = String(params.op ?? "");
    if (op === "insert") {
      const held = u.getActiveHeld();
      if (held instanceof Organ && insertOrgan(h, held, u)) u.visibleMessage(`<span class='notice'>${escapeHtml(u.name)} inserts ${escapeHtml(held.name)} into ${escapeHtml(h.name)}.</span>`);
      return;
    }
    const o = organs(h).find((x) => x.id === Number(op));
    if (o) {
      removeOrgan(h, o, u);
      u.putInHand(o, u.activeHand);
      u.visibleMessage(`<span class='notice'>${escapeHtml(u.name)} removes ${escapeHtml(o.name)} from ${escapeHtml(h.name)}.</span>`);
    }
  }
});

/** called by the organ manipulation surgery step */
export function organMenu(user: Mob, target: Human, zone: string) {
  const here = organs(target).filter((o) => ORGAN_ZONE[o.slot] === zone);
  const held = user.getActiveHeld();
  const options = [
    ...here.map((o) => ({ id: String(o.id), name: `Remove ${o.name}` })),
    ...(held instanceof Organ && ORGAN_ZONE[held.slot] === zone && !getOrgan(target, held.slot) ? [{ id: "insert", name: `Insert ${held.name}` }] : []),
  ];
  if (!options.length) return user.toChat("<span class='notice'>There's nothing to do in there.</span>");
  user.client?.openWindow({ id: "picker:organs", kind: "picker", title: `Organs (${zone})`, width: 280, height: 260, data: { ui: "organsurgery", action: "pick", arg: "op", extra: { target: target.id }, options } });
}

registerType("/obj/item/organ", Organ);
registerType("/obj/item/organ/brain", Brain);
registerType("/obj/item/mmi", MMI);

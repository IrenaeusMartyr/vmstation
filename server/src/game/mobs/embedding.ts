// Embedded objects, from datums/embedding_behavior.dm, human_defense.dm hitby(), human/life.dm
// handle_embedded_objects() and human.dm's removal Topic. Sharp or pointed things thrown hard enough can stick in a
// limb: they hurt now and then, sometimes fall out on their own, and ripping one out hurts more than surgery.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { Subsystem, Master } from "../../controllers/master";
import { Human } from "./human";
import type { Living } from "./living";
import { registerUI } from "../ui";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { addBloodDNA, bloodOf } from "../forensics";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

/** embedding_behavior defaults (combat.dm) */
const DEFAULTS = {
  embed_chance: 45,
  embedded_fall_chance: 5,
  embedded_pain_chance: 15,
  embedded_pain_multiplier: 2,
  embedded_fall_pain_multiplier: 5,
  embedded_impact_pain_multiplier: 4,
  embedded_unsafe_removal_pain_multiplier: 8,
  embedded_unsafe_removal_time: 30,
  embedded_ignore_throwspeed_threshold: false,
};
type Embedding = typeof DEFAULTS;
const EMBED_THROWSPEED_THRESHOLD = 4;
const cache = new Map<string, Embedding>();
export function embeddingOf(item: Item): Embedding {
  let v = cache.get(item.type);
  if (!v) {
    const raw = resolvedVars(item.type).embedding as Partial<Embedding> | undefined;
    v = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
    cache.set(item.type, v);
  }
  // Items that change their own embedding (the energy dagger) override the type's
  return item.embedding ? { ...v, ...item.embedding } : v;
}

/** pointed_types and can_embed_types */
const POINTED = ["/obj/item/pen", "/obj/item/screwdriver", "/obj/item/reagent_containers/syringe", "/obj/item/kitchen/fork"];
const ALSO_EMBED = ["/obj/item/stack/rods", "/obj/item/pipe"];
/** can_embed() */
export function canEmbed(item: Item) {
  if (Number((item as Item & { sharpness?: number }).sharpness ?? 0) > 0) return true;
  return POINTED.some((p) => item.isType(p)) || ALSO_EMBED.some((p) => item.isType(p));
}

const LIMB_NAMES: Record<string, string> = { head: "head", chest: "chest", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" };
interface Embedded {
  item: Item;
  limb: string;
}
const embeds = new WeakMap<Human, Embedded[]>();
const tracked = new Set<Human>();
export const embeddedIn = (h: Human) => embeds.get(h) ?? [];
Human.embeddedCount = (h, part) => embeddedIn(h).filter((x) => x.limb === part).length;
export const hasEmbeddedObjects = (h: Human) => embeddedIn(h).length > 0;

function limbHurt(h: Human, limb: string, amount: number) {
  h.applyDamage(amount, "brute", limb);
}
function cleared(h: Human) {
  if (hasEmbeddedObjects(h)) return;
  tracked.delete(h);
  clearMoodEvent(h, "embedded");
  h.updateHud();
}

/** Stick an item into a random limb */
export function embedInto(h: Human, item: Item) {
  const limbs = Object.keys(LIMB_NAMES).filter((l) => !h.missingLimbs.has(l));
  const limb = pick(limbs) ?? "chest";
  const list = embeds.get(h) ?? [];
  list.push({ item, limb });
  embeds.set(h, list);
  tracked.add(h);
  // it embedded itself in you, of course it's bloody
  addBloodDNA(item, bloodOf(h));
  item.forceMove(h);
  limbHurt(h, limb, item.wClass * embeddingOf(item).embedded_impact_pain_multiplier);
  h.visibleMessage(`<span class='danger'>${e(item.name)} embeds itself in ${e(h.name)}'s ${LIMB_NAMES[limb]}!</span>`, `<span class='userdanger'>${e(item.name)} embeds itself in your ${LIMB_NAMES[limb]}!</span>`);
  addMoodEvent(h, "embedded", "embedded");
  h.updateHud();
}

/** remove_embedded_object() and friends: take it out cleanly (surgery, regeneration) */
export function removeEmbedded(h: Human, item: Item, to: Atom | null = h.getTurf()) {
  const list = embedIn(h).filter((x) => x.item !== item);
  embeds.set(h, list);
  item.forceMove(to);
  cleared(h);
}
const embedIn = embeddedIn;
/** The embedded removal surgery: everything stuck in that limb comes out. Returns how many */
export function removeEmbeddedFromLimb(h: Human, limb: string) {
  const here = embeddedIn(h).filter((x) => x.limb === limb);
  for (const x of here) removeEmbedded(h, x.item);
  return here.length;
}
/** remove_all_embedded_objects() (changeling regeneration) */
export function removeAllEmbedded(h: Human) {
  for (const x of [...embeddedIn(h)]) removeEmbedded(h, x.item);
}

/** hitby(): fast enough, sharp enough, and lucky enough */
world.events.on("thrownItemHit", (m: Living, item: Atom, speed: number, out: { embedded: boolean }) => {
  if (!(m instanceof Human) || !(item instanceof Item)) return;
  const emb = embeddingOf(item);
  if (Math.max(speed, item.throwSpeed) < EMBED_THROWSPEED_THRESHOLD && !emb.embedded_ignore_throwspeed_threshold) return;
  if (!canEmbed(item) || m.hasTrait(Trait.PiercImmune) || !prob(emb.embed_chance)) return;
  embedInto(m, item);
  out.embedded = true;
});

/** handle_embedded_objects(): pain now and then, and sometimes it works itself out */
class EmbeddingSubsystem extends Subsystem {
  name = "Embedded objects";
  override wait = 20;
  fire() {
    for (const h of [...tracked]) {
      if (h.destroyed) {
        tracked.delete(h);
        continue;
      }
      if (h.stat === Stat.Dead) continue;
      for (const x of [...embeddedIn(h)]) {
        const emb = embeddingOf(x.item);
        if (x.item.destroyed || x.item.loc !== h) {
          embeds.set(h, embeddedIn(h).filter((y) => y !== x));
          continue;
        }
        if (prob(emb.embedded_pain_chance)) {
          limbHurt(h, x.limb, x.item.wClass * emb.embedded_pain_multiplier);
          h.toChat(`<span class='userdanger'>${e(x.item.name)} embedded in your ${LIMB_NAMES[x.limb]} hurts!</span>`);
        }
        if (prob(emb.embedded_fall_chance)) {
          limbHurt(h, x.limb, x.item.wClass * emb.embedded_fall_pain_multiplier);
          embeds.set(h, embeddedIn(h).filter((y) => y !== x));
          x.item.forceMove(h.getTurf());
          h.visibleMessage(`<span class='danger'>${e(x.item.name)} falls out of ${e(h.name)}'s ${LIMB_NAMES[x.limb]}!</span>`, `<span class='userdanger'>${e(x.item.name)} falls out of your ${LIMB_NAMES[x.limb]}!</span>`);
        }
      }
      cleared(h);
    }
  }
}
Master.add(new EmbeddingSubsystem());

/** Ripping one out by hand: slow, and it hurts (get surgery, you dingus) */
export async function ripOut(user: Mob, h: Human, item: Item) {
  const x = embeddedIn(h).find((y) => y.item === item);
  if (!x || !user.adjacent(h) || user.incapacitated()) return false;
  const emb = embeddingOf(item);
  const time = emb.embedded_unsafe_removal_time * item.wClass;
  user.visibleMessage(`<span class='warning'>${e(user.name)} attempts to remove ${e(item.name)} from ${user === h ? "their" : `${e(h.name)}'s`} ${LIMB_NAMES[x.limb]}.</span>`, `<span class='notice'>You attempt to remove ${e(item.name)} from ${user === h ? "your" : `${e(h.name)}'s`} ${LIMB_NAMES[x.limb]}... (It will take ${time / 10} seconds.)</span>`);
  if (!(await user.doAfter(time, h))) return false;
  if (!embeddedIn(h).includes(x) || item.loc !== h) return false;
  embeds.set(h, embeddedIn(h).filter((y) => y !== x));
  limbHurt(h, x.limb, emb.embedded_unsafe_removal_pain_multiplier * item.wClass);
  item.forceMove(h.getTurf());
  user.putInHands(item);
  user.emote("scream", false);
  user.visibleMessage(`${e(user.name)} successfully rips ${e(item.name)} out of ${user === h ? "their" : `${e(h.name)}'s`} ${LIMB_NAMES[x.limb]}!`, `<span class='notice'>You successfully remove ${e(item.name)} from ${user === h ? "your" : `${e(h.name)}'s`} ${LIMB_NAMES[x.limb]}.</span>`);
  log(LogCategory.Attack, `${user.ckey ?? "?"} ripped ${item.name} out of ${h.ckey ?? "npc"}/${h.realName}`);
  cleared(h);
  return true;
}

function openRemoval(user: Mob, h: Human) {
  const list = embeddedIn(h);
  if (!list.length) return;
  user.client?.openWindow({ id: "picker:embedded", kind: "picker", title: "Remove embedded object", width: 300, height: 240, data: { ui: "embedded", action: "rip", arg: "item", extra: { mob: h.id }, options: list.map((x) => ({ id: String(x.item.id), name: `${x.item.name} (${LIMB_NAMES[x.limb]})` })) } });
}
registerUI("embedded", (p, action, params) => {
  const u = p.mob;
  const h = world.get(Number(params.mob ?? u?.id));
  if (action !== "rip" || !u || !(h instanceof Human)) return;
  const item = embeddedIn(h).find((x) => String(x.item.id) === String(params.item))?.item;
  if (item) void ripOut(u, h, item);
});

// The alert: click it to start pulling things out of yourself
world.events.on("humanAlerts", (h: Human, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => {
  if (hasEmbeddedObjects(h)) out.push({ id: "embeddedobject", icon: "icons/mob/screen_alert", state: "embeddedobject", name: "Embedded Object", desc: "Something got lodged into your flesh and is causing major bleeding. It might fall out with time, but surgery is the safest way. If you're feeling frisky, examine yourself and click the underlined item to pull the object out." });
});
world.events.on("alertClicked", (m: Mob, id: string) => {
  if (id === "embeddedobject" && m instanceof Human) openRemoval(m, m);
});
// Examining shows what's stuck in them, with the item underlined: click it to rip it out
world.events.on("examinate", (user: Mob, target: Atom, lines: string[]) => {
  if (!(target instanceof Human)) return;
  for (const x of embeddedIn(target)) {
    const link = `<a href='#' data-action='ui' data-ui='embedded' data-act='rip' data-mob='${target.id}' data-item='${x.item.id}'>${e(x.item.name)}</a>`;
    lines.push(`<span class='warning'><b>${target === user ? "You have" : "They have"} ${link} embedded in ${target === user ? "your" : "their"} ${LIMB_NAMES[x.limb]}!</b></span>`);
  }
});

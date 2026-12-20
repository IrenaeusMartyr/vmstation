// Embedded objects, from datums/embedding_behavior.dm, human_defense.dm hitby(), human/life.dm
// handle_embedded_objects() and human.dm's removal Topic. Sharp or pointed things thrown hard enough can stick in a
// limb: they hurt now and then, sometimes fall out on their own, and ripping one out hurts more than surgery.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import { Carbon, Human } from "./human";
import { Living } from "./living";
import type { Bodypart } from "./bodyparts";
import { registerUI } from "../ui";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { addBloodDNA, bloodOf } from "../forensics";
import { aAn, displayTimeText, pick, prob, pTheir } from "../util";

/** embedding_behavior defaults (combat.dm) */
const DEFAULTS = {
  embed_chance: 45,
  embedded_fall_chance: 5,
  embedded_pain_chance: 15,
  embedded_pain_multiplier: 2,
  embedded_fall_pain_multiplier: 5,
  embedded_impact_pain_multiplier: 4,
  embedded_unsafe_removal_pain_multiplier: 8,
  embedded_unsafe_removal_time: 3000,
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

/**
 * hitby()'s embedding: thrown fast enough (or by something that ignores the speed), able to embed and lucky, it sticks
 * in a random limb, any of them, and hurts it
 */
Human.tryEmbed = (h, item, speed) => {
  const emb = embeddingOf(item);
  if (speed < EMBED_THROWSPEED_THRESHOLD && !emb.embedded_ignore_throwspeed_threshold) return false;
  if (!canEmbed(item) || !prob(emb.embed_chance) || h.hasTrait(Trait.PiercImmune)) return false;
  h.throwAlert("embeddedobject", "/obj/screen/alert/embeddedobject");
  const L = pick(h.bodyparts);
  if (!L.embeddedObjects.includes(item)) L.embeddedObjects.push(item);
  // it embedded itself in you, of course it's bloody!
  addBloodDNA(item, bloodOf(h));
  item.forceMove(h);
  L.receiveDamage(item.wClass * emb.embedded_impact_pain_multiplier);
  h.visibleMessage(`<span class='danger'>${e(item.name)} embeds itself in ${e(h.name)}'s ${e(L.name)}!</span>`, `<span class='userdanger'>${e(item.name)} embeds itself in your ${e(L.name)}!</span>`);
  addMoodEvent(h, "embedded", "embedded");
  return true;
};

/** Clears the alert and the mood once nothing is left stuck in them */
function clearedIfNone(C: Carbon) {
  if (C.hasEmbeddedObjects()) return;
  C.clearAlert("embeddedobject");
  clearMoodEvent(C, "embedded");
}

/** The surgery's success(): everything in the limb comes out onto the floor; returns how many */
export function removeEmbeddedFromLimb(H: Human, L: Bodypart): number {
  let objects = 0;
  for (const I of [...L.embeddedObjects]) {
    objects++;
    I.forceMove(H.getTurf());
    L.embeddedObjects.splice(L.embeddedObjects.indexOf(I), 1);
  }
  clearedIfNone(H);
  return objects;
}

/** handle_embedded_objects(): stuff jammed in your limbs hurts now and then, and sometimes works itself out */
Human.handleEmbeddedObjects = (H: Human) => {
  for (const BP of [...H.bodyparts]) {
    for (const I of [...BP.embeddedObjects]) {
      const emb = embeddingOf(I);
      if (prob(emb.embedded_pain_chance)) {
        BP.receiveDamage(I.wClass * emb.embedded_pain_multiplier);
        H.toChat(`<span class='userdanger'>${e(I.name)} embedded in your ${e(BP.name)} hurts!</span>`);
      }
      if (prob(emb.embedded_fall_chance)) {
        BP.receiveDamage(I.wClass * emb.embedded_fall_pain_multiplier);
        BP.embeddedObjects.splice(BP.embeddedObjects.indexOf(I), 1);
        I.forceMove(H.dropLocation());
        H.visibleMessage(`<span class='danger'>${e(I.name)} falls out of ${e(H.name)}'s ${e(BP.name)}!</span>`, `<span class='userdanger'>${e(I.name)} falls out of your ${e(BP.name)}!</span>`);
        clearedIfNone(H);
      }
    }
  }
};

/** The link check_self_for_injuries() gives each embedded object */
Human.embeddedObjectLink = (H: Human, L: Bodypart, I: Item) => `<a href='#' class='warning' data-action='ui' data-ui='embedded' data-act='rip' data-mob='${H.id}' data-limb='${L.id}' data-item='${I.id}'>There is ${aAn(I.name)} embedded in your ${e(L.name)}!</a>`;

/** Topic()'s embedded_object: ripping one out by hand is slow, and it hurts (get surgery, you dingus) */
async function ripOut(usr: Mob, H: Human, L: Bodypart, I: Item) {
  const time = embeddingOf(I).embedded_unsafe_removal_time * I.wClass;
  usr.visibleMessage(`<span class='warning'>${e(usr.name)} attempts to remove ${e(I.name)} from ${pTheir(usr)} ${e(L.name)}.</span>`, `<span class='notice'>You attempt to remove ${e(I.name)} from your ${e(L.name)}... (It will take ${displayTimeText(time)}.)</span>`);
  if (!(await usr.doAfter(time, H, { needHands: true }))) return;
  if (I.loc !== H || !L.embeddedObjects.includes(I)) return;
  L.embeddedObjects.splice(L.embeddedObjects.indexOf(I), 1);
  L.receiveDamage(embeddingOf(I).embedded_unsafe_removal_pain_multiplier * I.wClass);
  I.forceMove(H.getTurf());
  usr.putInHands(I);
  usr.emote("scream");
  usr.visibleMessage(`${e(usr.name)} successfully rips ${e(I.name)} out of ${pTheir(usr)} ${e(L.name)}!`, `<span class='notice'>You successfully remove ${e(I.name)} from your ${e(L.name)}.</span>`);
  if (!H.hasEmbeddedObjects()) {
    H.clearAlert("embeddedobject");
    clearMoodEvent(usr, "embedded");
  }
}
registerUI("embedded", (p, action, params) => {
  const usr = p.mob;
  const H = world.atoms.get(Number(params.mob));
  if (action !== "rip" || !usr || !(H instanceof Human)) return;
  if (!(usr instanceof Living) || !usr.canUseTopic(H, true, true)) return;
  const L = H.bodyparts.find((B) => B.id === Number(params.limb));
  if (!L) return;
  const I = L.embeddedObjects.find((x) => x.id === Number(params.item));
  // no item, no limb, or item is not in limb or in the person anymore
  if (!I || I.loc !== H) return;
  void ripOut(usr, H, L, I);
});

// The alert: clicking it checks yourself over (help_shake_act() on yourself)
world.events.on("alertClicked", (m: Mob, id: string) => {
  if (id === "embeddedobject" && m instanceof Human) m.helpShakeAct(m);
});

// Quirks, ported from code/datums/traits (_quirk.dm, good.dm, negative.dm, neutral.dm),
// controllers/subsystem/processing/quirks.dm and the quirk menu in preferences.dm.
// Names, descriptions, point values, gain/lose text, medical record text and mob traits come from
// the /datum/quirk types in the typetree; the add/on_spawn/on_process behaviour is below.
import { getBodypart, type Bodypart } from "./mobs/bodyparts";
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Item } from "../engine/item";
import type { Turf } from "../engine/turf";
import { escapeHtml, type Atom } from "../engine/atom";
import type { Mind } from "./mind";
import { Trait, ROUNDSTART_TRAIT } from "../engine/traits";
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { Human } from "./mobs/human";
import type { Player } from "../net/player";
import { REAGENTS } from "./reagents/holder";
import { prob, pick, rand } from "./util";
import { addMoodEvent, clearMoodEvent, moodOf } from "./mood";
import { gainTrauma } from "./medical/traumas";
import { addClientColour, removeClientColour } from "./client_colour";
import type { Movable } from "../engine/movable";
import { fingerprintsLast } from "./forensics";

/** MAX_QUIRKS: the most positive quirks one character can have */
export const MAX_QUIRKS = 6;
/** CONFIG_GET(flag/disable_human_mood): off in the original config, so mood quirks are available */
export const MOOD_DISABLED = false;
/** SSquirks.quirk_blacklist: quirks that can't be taken together */
const BLACKLIST = [["Blind", "Nearsighted"], ["Jolly", "Depression", "Apathetic", "Hypersensitive"], ["Ageusia", "Vegetarian", "Deviant Tastes"], ["Ananas Affinity", "Ananas Aversion"], ["Alcohol Tolerance", "Light Drinker"]];

export interface QuirkDef {
  path: string;
  name: string;
  desc: string;
  value: number;
  gainText: string;
  loseText: string;
  medicalRecordText: string;
  moodQuirk: boolean;
  mobTrait: string | null;
}

export const QUIRKS = new Map<string, QuirkDef>();

export function loadQuirks() {
  const defs: QuirkDef[] = [];
  for (const p of subtypesOf("/datum/quirk")) {
    if (p === "/datum/quirk") continue;
    const v = resolvedVars(p);
    defs.push({
      path: p,
      name: String(v.name ?? p),
      desc: String(v.desc ?? ""),
      value: Number(v.value ?? 0),
      gainText: String(v.gainText ?? ""),
      loseText: String(v.loseText ?? ""),
      medicalRecordText: String(v.medicalRecordText ?? ""),
      moodQuirk: v.moodQuirk === true,
      mobTrait: typeof v.mobTrait === "string" ? v.mobTrait : null,
    });
  }
  // cmp_quirk_asc: positive, then negative, then neutral; by name within each
  const group = (d: QuirkDef) => (d.value > 0 ? 0 : d.value < 0 ? 1 : 2);
  defs.sort((a, b) => group(a) - group(b) || a.name.localeCompare(b.name));
  QUIRKS.clear();
  for (const d of defs) QUIRKS.set(d.name, d);
  return QUIRKS.size;
}

// ---- the preferences side ----
export function quirkBalance(quirks: string[]) {
  return quirks.reduce((bal, q) => bal - (QUIRKS.get(q)?.value ?? 0), 0);
}
export function positiveQuirkCount(quirks: string[]) {
  return quirks.filter((q) => (QUIRKS.get(q)?.value ?? 0) > 0).length;
}

/**
 * preferences.dm trait;task=update: takes or refunds a quirk. A warning for the player, null when it worked, or
 * undefined for a quirk that doesn't exist
 */
export function toggleQuirk(quirks: string[], quirk: string): string | null | undefined {
  const d = QUIRKS.get(quirk);
  if (!d) return undefined;
  // two quirks have lined up in the list of the list of quirks that conflict with each other
  for (const L of BLACKLIST) {
    for (const Q of quirks) if (L.includes(quirk) && L.includes(Q) && Q !== quirk) return `<span class='danger'>${escapeHtml(quirk)} is incompatible with ${escapeHtml(Q)}.</span>`;
  }
  const value = d.value;
  const balance = quirkBalance(quirks);
  if (quirks.includes(quirk)) {
    if (balance + value < 0) return "<span class='warning'>Refunding this would cause you to go below your balance!</span>";
    quirks.splice(quirks.indexOf(quirk), 1);
  } else {
    if (positiveQuirkCount(quirks) >= MAX_QUIRKS) return `<span class='warning'>You can't have more than ${MAX_QUIRKS} positive quirks!</span>`;
    if (balance - value < 0) return "<span class='warning'>You don't have enough balance to gain this quirk!</span>";
    quirks.push(quirk);
  }
  return null;
}

// ---- the mob side ----
interface Held { def: QuirkDef; data: Record<string, unknown> }
const HELD = new WeakMap<Human, Held[]>();
type Behaviour = {
  add?(h: Human, q: Held): void;
  onSpawn?(h: Human, q: Held): void;
  postAdd?(h: Human, q: Held): void;
  onProcess?(h: Human, q: Held, seconds: number): void;
};

const SLOTS_POCKETS_BAG: [string, string][] = [["in your left pocket", "l_store"], ["in your right pocket", "r_store"], ["in your backpack", "backpack"]];
/** equip_in_one_of_slots(): pockets then backpack, else at your feet */
function stash(h: Human, item: Item, slots = SLOTS_POCKETS_BAG): string {
  for (const [where, slot] of slots) {
    if (slot === "backpack") {
      const bag = h.getSlot("back") as (Item & { storageInsert?(i: Item, u: unknown, silent?: boolean): boolean }) | null;
      if (bag?.storageInsert?.(item, null, true)) return where;
    } else if (slot === "hands") {
      if (h.putInHands(item, false)) return where;
    } else if (!h.getSlot(slot) && h.canEquip(item, slot as never, true) && h.equipToSlot(item, slot as never)) return where;
  }
  return "at your feet";
}
const spawnAt = (h: Human, type: string) => world.spawn<Item>(type, h.getTurf());

/** a rough get_lumcount(): any light source reaching this turf */
export function lit(t: Turf): boolean {
  for (let dx = -6; dx <= 6; dx++) for (let dy = -6; dy <= 6; dy++) {
    const o = world.turfAt(t.x + dx, t.y + dy, t.z);
    if (!o) continue;
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    for (const a of [o, ...o.contents]) if (a.lightRange > 0 && a.lightRange >= d) return true;
  }
  return false;
}

const HEIRLOOMS: Record<string, string[]> = {
  Clown: ["/obj/item/bikehorn/golden"], Mime: ["/obj/item/reagent_containers/food/snacks/baguette"],
  Janitor: ["/obj/item/mop", "/obj/item/clothing/suit/caution", "/obj/item/reagent_containers/glass/bucket"],
  Cook: ["/obj/item/reagent_containers/food/condiment/saltshaker", "/obj/item/kitchen/rollingpin", "/obj/item/clothing/head/chefhat"],
  Botanist: ["/obj/item/cultivator", "/obj/item/reagent_containers/glass/bucket", "/obj/item/storage/bag/plants"],
  Bartender: ["/obj/item/reagent_containers/glass/rag", "/obj/item/clothing/head/that", "/obj/item/reagent_containers/food/drinks/shaker"],
  Curator: ["/obj/item/pen/fountain", "/obj/item/storage/pill_bottle/dice"], Assistant: ["/obj/item/storage/toolbox/mechanical/old/heirloom"],
  Captain: ["/obj/item/reagent_containers/food/drinks/flask/gold"], "Head of Security": ["/obj/item/book/manual/wiki/security_space_law"],
  Warden: ["/obj/item/book/manual/wiki/security_space_law"], "Security Officer": ["/obj/item/book/manual/wiki/security_space_law", "/obj/item/clothing/head/beret/sec"],
  Detective: ["/obj/item/reagent_containers/food/drinks/bottle/whiskey"], Lawyer: ["/obj/item/gavelhammer", "/obj/item/book/manual/wiki/security_space_law"],
  "Chief Medical Officer": ["/obj/item/clothing/neck/stethoscope", "/obj/item/bodybag"], "Medical Doctor": ["/obj/item/clothing/neck/stethoscope", "/obj/item/bodybag"],
  Chemist: ["/obj/item/book/manual/wiki/chemistry"], Virologist: ["/obj/item/reagent_containers/syringe"],
  "Chief Engineer": ["/obj/item/clothing/head/hardhat/white", "/obj/item/screwdriver", "/obj/item/wrench", "/obj/item/weldingtool", "/obj/item/crowbar", "/obj/item/wirecutters"],
  "Station Engineer": ["/obj/item/clothing/head/hardhat", "/obj/item/screwdriver", "/obj/item/wrench", "/obj/item/weldingtool", "/obj/item/crowbar", "/obj/item/wirecutters"],
  "Atmospheric Technician": ["/obj/item/lighter", "/obj/item/lighter/greyscale", "/obj/item/storage/box/matches"],
  Quartermaster: ["/obj/item/stamp", "/obj/item/stamp/denied"], "Cargo Technician": ["/obj/item/clipboard"], "Shaft Miner": ["/obj/item/pickaxe/mini", "/obj/item/shovel"],
};
const CIG_PACKS = ["/obj/item/storage/fancy/cigarettes", "/obj/item/storage/fancy/cigarettes/cigpack_midori", "/obj/item/storage/fancy/cigarettes/cigpack_uplift",
  "/obj/item/storage/fancy/cigarettes/cigpack_robust", "/obj/item/storage/fancy/cigarettes/cigpack_robustgold", "/obj/item/storage/fancy/cigarettes/cigpack_carp",
  "/obj/item/storage/fancy/cigarettes/cigars", "/obj/item/storage/fancy/cigarettes/cigars/cohiba", "/obj/item/storage/fancy/cigarettes/cigars/havana"];
const JUNKIE_DRUGS = ["/datum/reagent/drug/crank", "/datum/reagent/drug/krokodil", "/datum/reagent/medicine/morphine", "/datum/reagent/drug/happiness", "/datum/reagent/drug/methamphetamine"];

function junkieSpawn(h: Human, q: Held, smoker: boolean) {
  const reagent = smoker ? "/datum/reagent/drug/nicotine" : pick(JUNKIE_DRUGS);
  q.data.reagent = reagent;
  h.reagents.addAddiction(reagent);
  let container: Item;
  if (smoker) {
    container = spawnAt(h, pick(CIG_PACKS));
    q.data.packType = container.type;
  }
  else {
    container = spawnAt(h, "/obj/item/storage/pill_bottle");
    const state = `pill${rand(1, 20)}`;
    for (let i = 0; i < 7; i++) {
      const pill = world.spawn<Item & { reagents?: { add(p: string, v: number): void } }>("/obj/item/reagent_containers/pill", container);
      pill.iconState = state;
      pill.reagents?.add(reagent, 1);
    }
  }
  const whereDrug = stash(h, container);
  q.data.where = [whereDrug];
  const name = escapeHtml(REAGENTS.get(reagent)?.name ?? "something");
  if (smoker) {
    const lighter = spawnAt(h, "/obj/item/lighter/greyscale");
    const whereLighter = stash(h, lighter);
    q.data.where = [whereDrug, whereLighter];
    h.toChat(`<span class='boldnotice'>There is a ${escapeHtml(container.name)} ${whereDrug}, and a lighter ${whereLighter}. Make sure you get your favorite brand when you run out.</span>`);
  } else h.toChat(`<span class='boldnotice'>There is a ${escapeHtml(container.name)} of ${name} ${whereDrug}. Better hope you don't run out...</span>`);
}

/** post_add(): the backpack opens if what the quirk gave is in it */
function showBackpack(h: Human, ...where: unknown[]) {
  if (where.includes("in your backpack")) (h.getSlot("back") as (Item & { openStorage?(user: Mob): void }) | null)?.openStorage?.(h);
}

/** /datum/component/heirloom: whose each heirloom is, and the family's name */
export const HEIRLOOM_OWNERS = new WeakMap<Atom, { owner: Mind; familyName: string }>();

/** an item anywhere on the mob (GetAllContents) */
function carrying(h: Human, item: Item): boolean {
  for (let a = item.loc; a; a = a.loc) if (a === h) return true;
  return false;
}

const MEAT = 1, PINEAPPLE = 4096;
const B: Record<string, Behaviour> = {
  // ---- food preferences (applied again whenever the species' food likes reset) ----
  "Vegetarian": { add: (h) => { h.likedFood &= ~MEAT; h.dislikedFood |= MEAT; } },
  "Ananas Affinity": { add: (h) => { h.likedFood |= PINEAPPLE; } },
  "Ananas Aversion": { add: (h) => { h.dislikedFood |= PINEAPPLE; } },
  "Deviant Tastes": { add: (h) => { const l = h.likedFood; h.likedFood = h.dislikedFood; h.dislikedFood = l; } },
  // ---- mood quirks ----
  "Bad Back": {
    onProcess: (h) => {
      if (h.getSlot("back")?.isType("/obj/item/storage/backpack")) addMoodEvent(h, "back_pain", "back_pain");
      else clearMoodEvent(h, "back_pain");
    },
  },
  "Depression": { onProcess: (h, _q, s) => { if (prob(0.05 * s)) addMoodEvent(h, "depression", "depression"); } },
  "Jolly": { onProcess: (h, _q, s) => { if (prob(0.05 * s)) addMoodEvent(h, "jolly", "jolly"); } },
  "Apathetic": {
    add: (h) => { const m = moodOf(h); if (m) m.moodModifier -= 0.2; },
  },
  "Hypersensitive": {
    add: (h) => { const m = moodOf(h); if (m) m.moodModifier += 0.5; },
  },
  "Blind": {
    add: (h) => void h.traits.add(Trait.Blind),
    onSpawn: (h) => { const b = spawnAt(h, "/obj/item/clothing/glasses/blindfold/white"); if (!h.equipToSlot(b, "glasses" as never)) h.putInHands(b); },
  },
  "Blood Deficiency": { onProcess: (h, _q, s) => { if (h.bloodVolume > 475 - 25) h.bloodVolume -= 0.275 * (s / 2); } },
  "Brain Tumor": { onProcess: (h, _q, s) => h.adjustOrganLoss("brain", 0.2 * (s / 2)) },
  "Deaf": { onProcess: (h) => void (h.earDeaf = Math.max(h.earDeaf, 3)) },
  "Nearsighted": {
    add: (h) => h.becomeNearsighted(ROUNDSTART_TRAIT),
    onSpawn: (h) => { const g = spawnAt(h, "/obj/item/clothing/glasses/regular"); if (!h.equipToSlot(g, "glasses" as never)) h.putInHands(g); },
  },
  "Nyctophobia": {
    onProcess: (h) => {
      if (h.speciesId === "shadow" || h.speciesId === "nightmare") return;
      const t = h.getTurf();
      if (!t) return;
      if (lit(t)) return clearMoodEvent(h, "nyctophobia");
      if (h.moveIntent === "run") {
        h.toChat("<span class='warning'>Easy, easy, take it slow... you're in the dark...</span>");
        h.moveIntent = "walk";
        h.updateHud();
      }
      addMoodEvent(h, "nyctophobia", "nyctophobia");
    },
  },
  "Paraplegic": {
    // gain_trauma(/datum/brain_trauma/severe/paralysis/paraplegic, TRAUMA_RESILIENCE_ABSOLUTE)
    add: (h) => void gainTrauma(h, "/datum/brain_trauma/severe/paralysis/paraplegic", 5),
    onSpawn: (h) => {
      // Late joiners come buckled to the arrival shuttle's chairs
      h.buckledTo?.unbuckleMob(h);
      const t = h.getTurf();
      if (!t) return;
      const chair = t.contents.find((a) => a.isType("/obj/structure/chair"));
      const wheels = world.spawn<Movable>("/obj/vehicle/ridden/wheelchair", t);
      if (chair) wheels.dir = chair.dir;
      wheels.buckleMob(h);
      // Their legs gave way as they arrived: what they dropped goes back in their hands
      for (const I of t.contents.filter((x): x is Item => x instanceof Item && fingerprintsLast(x) === h.userkey)) if (!h.putInHands(I, false)) break;
    },
  },
  "Prosthetic Limb": {
    onSpawn: (h, q) => {
      const limb = pick(["l_arm", "r_arm", "l_leg", "r_leg"]);
      q.data.where = { l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" }[limb];
      // A surplus prosthetic replaces the limb, and the old one is gone
      const old = getBodypart(h, limb);
      const prosthetic = world.spawn<Bodypart>(`/obj/item/bodypart/${limb}/robot/surplus`, h);
      prosthetic.replaceLimb(h);
      old?.qdel();
    },
    postAdd: (h, q) => h.toChat(`<span class='boldannounce'>Your ${q.data.where} has been replaced with a surplus prosthetic. It is fragile and will easily come apart under duress. Additionally, you need to use a welding tool and cables to repair it, instead of bruise packs and ointment.</span>`),
  },
  "Reality Dissociation Syndrome": {
    onProcess: (h) => {
      const hh = h as Human & { hallucination?: number };
      if (h.reagents.get("/datum/reagent/toxin/mindbreaker")) { hh.hallucination = 0; return; }
      if (prob(2)) hh.hallucination = (hh.hallucination ?? 0) + rand(10, 25);
    },
    postAdd: (h) => h.toChat("<span class='big bold info'>Please note that your dissociation syndrome does NOT give you the right to attack people or otherwise cause any interference to the round. You are not an antagonist, and the rules will treat you the same as other crewmembers.</span>"),
  },
  "Social Anxiety": {
    onProcess: (h, q) => {
      const near = world.mobsInView(h, 3).filter((m) => m !== h && m instanceof Human && m.client).length;
      if (prob(2 + near)) h.stuttering = Math.max(3, h.stuttering);
      else if (prob(Math.min(3, near)) && !h.silent) {
        h.toChat("<span class='danger'>You retreat into yourself. You <i>really</i> don't feel up to talking.</span>");
        h.silent = Math.max(10, h.silent);
      } else if (prob(0.5) && !q.data.dumbThing) {
        h.toChat("<span class='userdanger'>You think of a dumb thing you said a long time ago and scream internally.</span>");
        q.data.dumbThing = true;
        if (prob(1)) spawnAt(h, "/obj/item/reagent_containers/food/snacks/spaghetti/pastatomato");
      }
    },
  },
  "Junkie": {
    onSpawn: (h, q) => junkieSpawn(h, q, false),
    postAdd: (h, q) => showBackpack(h, ...(q.data.where as string[])),
    onProcess: (h, q) => relapse(h, q),
  },
  "Smoker": {
    onSpawn: (h, q) => junkieSpawn(h, q, true),
    postAdd: (h, q) => showBackpack(h, ...(q.data.where as string[])),
    onProcess: (h, q) => {
      relapse(h, q);
      // smoking another brand than your usual pack's spawn_type is upsetting
      const mask = h.getSlot("wear_mask");
      if (!mask?.isType("/obj/item/clothing/mask/cigarette")) return;
      const own = q.data.packType ? (resolvedVars(String(q.data.packType)).spawnType as { $type?: string } | string | undefined) : undefined;
      const brand = typeof own === "string" ? own : own?.$type;
      if (!brand || mask.type === brand) clearMoodEvent(h, "wrong_cigs");
      else addMoodEvent(h, "wrong_cigs", "wrong_brand");
    },
  },
  "Illegal Immigrant": {
    add: (h) => { h.removeLanguage("galactic_common"); h.grantLanguage("galactic_uncommon"); },
  },
  "Monochromacy": {
    add: (h) => addClientColour(h, "/datum/client_colour/monochrome"),
    postAdd: (h) => {
      if (h.job !== "Detective") return;
      h.toChat("<span class='boldannounce'>Mmm. Nothing's ever clear on this station. It's all shades of gray...</span>");
      h.client?.playSoundLocal({ file: "sound/ambience/ambidet1", volume: 50 });
    },
  },
  "Musician": { onSpawn: (h) => { const b = spawnAt(h, "/obj/item/choice_beacon/music"); if (stash(h, b, [["backpack", "backpack"], ["hands", "hands"]]) === "at your feet") b.qdel(); } },
  // TRAIT_NIGHT_VISION: the eyes (medical/organs.ts) lighten the darkness while the quirk's trait is there
  "Photographer": { onSpawn: (h) => { const c = spawnAt(h, "/obj/item/camera"); if (!h.equipToSlot(c, "neck" as never)) h.putInHands(c); } },
  "Spiritual": { onSpawn: (h) => { stash(h, spawnAt(h, "/obj/item/storage/fancy/candle_box"), [["backpack", "backpack"]]); stash(h, spawnAt(h, "/obj/item/storage/box/matches"), [["backpack", "backpack"]]); } },
  "Tagger": { onSpawn: (h) => { const s = spawnAt(h, "/obj/item/toy/crayon/spraycan"); if (stash(h, s, [["backpack", "backpack"]]) === "at your feet") h.putInHands(s); } },
  "Family Heirloom": {
    onSpawn: (h, q) => {
      // look at this nerd
      const type = pick(h.job === "Roboticist" ? subtypesOf("/obj/item/toy/prize").filter((path) => path !== "/obj/item/toy/prize") : HEIRLOOMS[h.job ?? ""] ?? ["/obj/item/toy/cards/deck", "/obj/item/lighter", "/obj/item/dice/d20"]);
      const item = spawnAt(h, type);
      q.data.heirloom = item;
      q.data.where = stash(h, item);
    },
    onProcess: (h, q) => {
      const item = q.data.heirloom as Item | undefined;
      if (item && !item.destroyed && carrying(h, item)) {
        clearMoodEvent(h, "family_heirloom_missing");
        addMoodEvent(h, "family_heirloom", "family_heirloom");
      } else {
        clearMoodEvent(h, "family_heirloom");
        addMoodEvent(h, "family_heirloom_missing", "family_heirloom_missing");
      }
    },
    postAdd: (h, q) => {
      const item = q.data.heirloom as Item;
      showBackpack(h, q.data.where);
      if (h.mind) HEIRLOOM_OWNERS.set(item, { owner: h.mind, familyName: h.realName.split(" ").at(-1)! });
      h.toChat(`<span class='boldnotice'>There is a precious family ${escapeHtml(item.name)} ${q.data.where}, passed down from generation to generation. Keep it safe!</span>`);
    },
  },
};

/** junkie/on_process: every 30 seconds, if you kicked the habit it comes back */
function relapse(h: Human, q: Held) {
  const now = world.time;
  if (now < Number(q.data.next ?? 0)) return;
  q.data.next = now + 30000;
  const reagent = String(q.data.reagent ?? "");
  if (!reagent || h.reagents.addictionList.some((A) => A.isType(reagent))) return;
  h.reagents.addAddiction(reagent);
  h.toChat(`<span class='danger'>You thought you kicked it, but you suddenly feel like you need ${escapeHtml(REAGENTS.get(reagent)?.name ?? "it")} again...</span>`);
}

/** The heirloom of a human with the Family Heirloom quirk */
export function familyHeirloomOf(h: Human): Item | null {
  const quirk = (HELD.get(h) ?? []).find((q) => q.def.name === "Family Heirloom");
  return (quirk?.data.heirloom as Item | undefined) ?? null;
}

export function hasQuirk(h: Human, name: string) {
  return (HELD.get(h) ?? []).some((q) => q.def.name === name);
}

/** SSquirks.AssignQuirks(): give a freshly spawned human the quirks from their character */
export function assignQuirks(h: Human, p: Player, spawnEffects: boolean) {
  const names = (p.prefs.quirks ?? []).filter((n) => QUIRKS.has(n));
  // a character whose quirks no longer add up (a value changed) loses them, like the original's "invalid quirks" reset
  if (quirkBalance(names) < 0) {
    p.toChat("<span class='danger'>Your quirks have been reset.</span>");
    p.prefs.quirks = [];
    return;
  }
  for (const n of names) addQuirk(h, n, spawnEffects);
}

export function addQuirk(h: Human, name: string, spawnEffects: boolean) {
  const def = QUIRKS.get(name);
  if (!def || (def.moodQuirk && MOOD_DISABLED) || hasQuirk(h, name)) return;
  const q: Held = { def, data: {} };
  const list = HELD.get(h) ?? [];
  list.push(q);
  HELD.set(h, list);
  if (!h.quirks.includes(name)) h.quirks.push(name);
  if (def.gainText) h.toChat(def.gainText);
  if (def.mobTrait) h.traits.add(def.mobTrait as Trait, ROUNDSTART_TRAIT);
  const b = B[name];
  b?.add?.(h, q);
  if (spawnEffects) {
    b?.onSpawn?.(h, q);
    // post_add() three seconds later, on the holder so it goes with them
    if (b?.postAdd) h.addTimer(() => b.postAdd!(h, q), 3000);
  }
}

/** clone_data() of each quirk the body has: only the family heirloom remembers anything (the heirloom itself) */
export function quirksCloneData(h: Human): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const q of HELD.get(h) ?? []) out.set(q.def.name, q.def.name === "Family Heirloom" ? q.data.heirloom : undefined);
  return out;
}

/** new quirk(clone) then on_clone(data): the quirk comes back without its spawn effects, with what it remembered */
export function cloneQuirk(h: Human, name: string, data: unknown) {
  addQuirk(h, name, false);
  const q = (HELD.get(h) ?? []).find((x) => x.def.name === name);
  if (q && name === "Family Heirloom") q.data.heirloom = data;
}

export function removeQuirk(h: Human, name: string) {
  const list = HELD.get(h) ?? [];
  const q = list.find((x) => x.def.name === name);
  if (!q) return;
  list.splice(list.indexOf(q), 1);
  h.quirks = h.quirks.filter((x) => x !== name);
  if (q.def.mobTrait) h.traits.delete(q.def.mobTrait as Trait);
  if (name === "Illegal Immigrant") { h.grantLanguage("galactic_common"); h.removeLanguage("galactic_uncommon"); }
  if (name === "Monochromacy") removeClientColour(h, "/datum/client_colour/monochrome");
  if (name === "Blind") h.traits.delete(Trait.Blind);
  if (["Vegetarian", "Ananas Affinity", "Ananas Aversion", "Deviant Tastes"].includes(name)) h.resetFoodPrefs();
  if (name === "Apathetic") { const m = moodOf(h); if (m) m.moodModifier += 0.2; }
  if (name === "Hypersensitive") { const m = moodOf(h); if (m) m.moodModifier -= 0.5; }
  if (q.def.loseText) h.toChat(q.def.loseText);
}

/** transfer_trait_datums(): every quirk goes over to the other body (transfer_mob()) */
world.events.on("transferTraitDatums", (from: Mob, to: Mob) => {
  if (!(from instanceof Human) || !(to instanceof Human)) return;
  const list = HELD.get(from) ?? [];
  HELD.delete(from);
  const toList = HELD.get(to) ?? [];
  for (const q of list) {
    toList.push(q);
    from.quirks = from.quirks.filter((x) => x !== q.def.name);
    if (!to.quirks.includes(q.def.name)) to.quirks.push(q.def.name);
    if (q.def.mobTrait) {
      from.traits.delete(q.def.mobTrait as Trait, ROUNDSTART_TRAIT);
      to.traits.add(q.def.mobTrait as Trait, ROUNDSTART_TRAIT);
    }
  }
  HELD.set(to, toList);
});

/** get_trait_string(medical = TRUE): the medical record lines */
export function medicalRecordText(h: Human): string[] {
  return (HELD.get(h) ?? []).map((q) => q.def.medicalRecordText).filter(Boolean);
}

// SSquirks processing: on_process for living quirk holders
world.events.on("lifeEnvironment", (m: Mob, seconds: number) => {
  if (!(m instanceof Human) || m.stat === Stat.Dead) return;
  for (const q of HELD.get(m) ?? []) B[q.def.name]?.onProcess?.(m, q, seconds);
});

// spawned as crew (roundstart or latejoin): AssignQuirks with spawn effects
world.events.on("jobEquipped", (h: Mob) => {
  if (h instanceof Human && h.client) assignQuirks(h, h.client, true);
});

// a species change resets food likes; the food quirks apply on top again
world.events.on("foodPrefsReset", (h: Human) => {
  for (const q of HELD.get(h) ?? []) if (["Vegetarian", "Ananas Affinity", "Ananas Aversion", "Deviant Tastes"].includes(q.def.name)) B[q.def.name].add!(h, q);
});


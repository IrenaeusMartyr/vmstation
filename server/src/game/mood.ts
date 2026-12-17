// Mood, ported from datums/components/mood.dm, datums/mood_events and controllers/subsystem/moods.dm.
// Mood events (description, mood_change, timeout, hidden) come from the /datum/mood_event types in the
// typetree. Each living mob with a mood sums its events into a mood level 1-9; sanity drifts toward
// what the mood allows, and low sanity slows you and brings crit closer. Click the mood icon to read it.
import { etherealCharge } from "./mobs/ethereal_charge";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { escapeHtml } from "../engine/atom";
import { Trait } from "../engine/traits";
import { subtypesOf, resolvedVars } from "../engine/typetree";
import { Subsystem, Master } from "../controllers/master";
import { NOT_FLYING, Living } from "./mobs/living";
import { Human } from "./mobs/human";
import { world } from "../engine/world";
import { pThem, pThey, rand } from "./util";
import { speciesHooks } from "./mobs/species";

export const MOOD_LEVEL_HAPPY4 = 15, MOOD_LEVEL_HAPPY3 = 10, MOOD_LEVEL_HAPPY2 = 6, MOOD_LEVEL_HAPPY1 = 2;
export const MOOD_LEVEL_SAD1 = -3, MOOD_LEVEL_SAD2 = -7, MOOD_LEVEL_SAD3 = -15, MOOD_LEVEL_SAD4 = -20;
export const SANITY_MAXIMUM = 150, SANITY_GREAT = 125, SANITY_NEUTRAL = 100, SANITY_DISTURBED = 75, SANITY_UNSTABLE = 50, SANITY_CRAZY = 25, SANITY_INSANE = 0;
const MINOR_INSANITY_PEN = 5, MAJOR_INSANITY_PEN = 10;

interface EventDef { name: string; description: string; moodChange: number; timeoutMs: number; hidden: boolean; specialScreenObj: string | null; specialScreenReplace: boolean }
const EVENTS = new Map<string, EventDef>();

export function loadMoodEvents() {
  Human.sanityOf = (h) => moodOf(h)?.sanity;
  // the mood + sanity HUD icons (set here rather than at import time, Human may not exist yet)
  Human.moodHud = (h) => {
    const m = moodOf(h);
    return m ? { ...m.icon(), sanity: `sanity${m.sanityLevel}` } : null;
  };
  for (const p of subtypesOf("/datum/mood_event")) {
    const v = resolvedVars(p);
    const name = p.split("/").pop()!;
    EVENTS.set(name, {
      name,
      description: String(v.description ?? ""),
      moodChange: Number(v.moodChange ?? 0),
      timeoutMs: Number(v.timeout ?? 0) * 100,
      hidden: v.hidden === true,
      specialScreenObj: typeof v.specialScreenObj === "string" ? v.specialScreenObj : null,
      specialScreenReplace: v.specialScreenReplace !== false,
    });
  }
  return EVENTS.size;
}

// add_effects(param) overrides that rewrite the description (and for "area", the mood change too)
const PARAM_DESC: Record<string, (p: unknown) => string> = {
  betterhug: (f) => `<span class='nicegreen'>${escapeHtml((f as Mob).name)} was very nice to me.</span>\n`,
  besthug: (f) => `<span class='nicegreen'>${escapeHtml((f as Mob).name)} is great to be around, ${pThey(f as Mob)} makes me feel so happy!</span>\n`,
  pet_animal: (a) => `<span class='nicegreen'>The ${escapeHtml((a as Mob).name)} is adorable! I can't stop petting ${pThem(a as Mob)}!</span>\n`,
  overdose: (d) => `<span class='warning'>I think I took a bit too much of that ${escapeHtml(String(d))}</span>\n`,
  brain_damage: (l) => `<span class='warning'>Hurr durr... ${escapeHtml(String(l))}</span>\n`,
  withdrawal_light: (d) => `<span class='warning'>I could use some ${escapeHtml(String(d))}</span>\n`,
  withdrawal_medium: (d) => `<span class='warning'>I really need ${escapeHtml(String(d))}</span>\n`,
  withdrawal_severe: (d) => `<span class='boldwarning'>Oh god I need some ${escapeHtml(String(d))}</span>\n`,
  sad_empath: (m) => `<span class='warning'>${escapeHtml((m as Mob).name)} seems upset...</span>\n`,
  // Tinea Luxor, say, comes out as TINEA LUXORRRR, the last letter three to five times over
  notcreepingsevere: (name) => `<span class='boldwarning'>THEY NEEEEEEED ${escapeHtml((String(name) + String(name).slice(-1).repeat(rand(3, 5))).toUpperCase())}!!</span>\n`,
  withdrawal_critical: (d) => `<span class='boldwarning'>${escapeHtml(String(d))}! ${escapeHtml(String(d))}! ${escapeHtml(String(d))}!</span>\n`,
};

interface ActiveEvent { def: EventDef; description: string; moodChange: number; expires: number }
export class MoodComponent {
  mood = 0;
  sanity = SANITY_NEUTRAL;
  shownMood = 0;
  moodLevel = 5;
  sanityLevel = 2;
  moodModifier = 1;
  events = new Map<string, ActiveEvent>();
  insanityEffect = 0;
  constructor(public owner: Living) {}

  /** add_event(): an event in the same category replaces it, the same event just refreshes its timeout */
  addEvent(category: string, type: string, param?: unknown) {
    // A /datum/mood_event/... path or its last segment
    const def = EVENTS.get(type.startsWith("/") ? type.slice(type.lastIndexOf("/") + 1) : type);
    if (!def) return;
    const cur = this.events.get(category);
    if (cur && cur.def === def) {
      if (def.timeoutMs) cur.expires = Date.now() + def.timeoutMs;
      return;
    }
    let description = def.description;
    let moodChange = def.moodChange;
    if (def.name === "area" && Array.isArray(param)) {
      moodChange = Number(param[0]);
      description = String(param[1] ?? "");
    } else if (PARAM_DESC[def.name] && param !== undefined) description = PARAM_DESC[def.name](param);
    this.events.set(category, { def, description, moodChange, expires: def.timeoutMs ? Date.now() + def.timeoutMs : 0 });
    this.updateMood();
  }

  clearEvent(category: string) {
    if (this.events.delete(category)) this.updateMood();
  }

  removeTempMoods() {
    for (const [k, e] of this.events) if (e.expires) this.events.delete(k);
    this.updateMood();
  }

  updateMood() {
    this.mood = 0;
    this.shownMood = 0;
    for (const e of this.events.values()) {
      this.mood += e.moodChange;
      if (!e.def.hidden) this.shownMood += e.moodChange;
      this.mood *= this.moodModifier;
      this.shownMood *= this.moodModifier;
    }
    const m = this.mood;
    this.moodLevel = m < MOOD_LEVEL_SAD4 ? 1 : m < MOOD_LEVEL_SAD3 ? 2 : m < MOOD_LEVEL_SAD2 ? 3 : m < MOOD_LEVEL_SAD1 ? 4 : m < MOOD_LEVEL_HAPPY1 ? 5 : m < MOOD_LEVEL_HAPPY2 ? 6 : m < MOOD_LEVEL_HAPPY3 ? 7 : m < MOOD_LEVEL_HAPPY4 ? 8 : 9;
    this.owner.updateHud();
  }

  /** process(): one second of sanity drift */
  process() {
    const now = Date.now();
    let changed = false;
    for (const [k, e] of this.events) if (e.expires && e.expires <= now) { this.events.delete(k); changed = true; }
    if (changed) this.updateMood();
    switch (this.moodLevel) {
      case 1: this.setSanity(this.sanity - 0.3, SANITY_INSANE, SANITY_NEUTRAL); break;
      case 2: this.setSanity(this.sanity - 0.15, SANITY_INSANE, SANITY_GREAT); break;
      case 3: this.setSanity(this.sanity - 0.1, SANITY_CRAZY, SANITY_GREAT); break;
      case 4: this.setSanity(this.sanity - 0.05, SANITY_UNSTABLE, SANITY_GREAT); break;
      case 5: this.setSanity(this.sanity + 0.1, SANITY_UNSTABLE, SANITY_MAXIMUM); break;
      case 6: this.setSanity(this.sanity + 0.2, SANITY_UNSTABLE, SANITY_MAXIMUM); break;
      case 7: this.setSanity(this.sanity + 0.3, SANITY_UNSTABLE, SANITY_MAXIMUM); break;
      case 8: this.setSanity(this.sanity + 0.4, SANITY_NEUTRAL, SANITY_MAXIMUM); break;
      case 9: this.setSanity(this.sanity + 0.6, SANITY_NEUTRAL, SANITY_MAXIMUM); break;
    }
    this.handleNutrition();
  }

  setSanity(amount: number, minimum = SANITY_INSANE, maximum = SANITY_GREAT) {
    if (amount < minimum) amount += Math.min(Math.max(minimum - this.sanity, 0), 0.7);
    else {
      if (this.owner.hasTrait(Trait.Unstable)) maximum = this.sanity;
      if (amount > maximum) amount += Math.min(Math.max(maximum - this.sanity, -0.5), 0);
    }
    if (amount === this.sanity) return;
    this.sanity = amount;
    const s = this.sanity;
    let slow = 0;
    if (s < SANITY_CRAZY) { this.setInsanityEffect(MAJOR_INSANITY_PEN); slow = 1; this.sanityLevel = 6; }
    else if (s < SANITY_UNSTABLE) { this.setInsanityEffect(MINOR_INSANITY_PEN); slow = 0.5; this.sanityLevel = 5; }
    else if (s < SANITY_DISTURBED) { this.setInsanityEffect(0); slow = 0.25; this.sanityLevel = 4; }
    else if (s < SANITY_NEUTRAL + 1) { this.setInsanityEffect(0); this.sanityLevel = 3; }
    else if (s < SANITY_GREAT + 1) { this.setInsanityEffect(0); this.sanityLevel = 2; }
    else { this.setInsanityEffect(0); this.sanityLevel = 1; }
    if (slow) this.owner.addMovespeedModifier("MOOD_SANITY", slow, NOT_FLYING);
    else this.owner.removeMovespeedModifier("MOOD_SANITY");
    this.owner.updateHud();
  }

  /** setInsanityEffect(): low sanity raises the crit threshold */
  setInsanityEffect(v: number) {
    if (v === this.insanityEffect) return;
    const o = this.owner as Living & { critThreshold?: number };
    o.critThreshold = (o.critThreshold ?? 0) - this.insanityEffect + v;
    this.insanityEffect = v;
  }

  handleNutrition() {
    const o = this.owner;
    // HandleCharge(): ethereals feel their battery
    if (o instanceof Human && o.speciesId === "ethereal") {
      const c = etherealCharge(o);
      if (c <= 20) this.addEvent("charge", "decharged");
      else if (c <= 50) this.addEvent("charge", "lowpower");
      else if (c <= 75) this.clearEvent("charge");
      else this.addEvent("charge", "charged");
    }
    if (!(o instanceof Human) || o.hasTrait(Trait.NoHunger)) return;
    const n = o.nutrition;
    // NUTRITION_LEVEL_FULL 550, WELL_FED 450, FED 350, HUNGRY 250, STARVING 150
    if (n >= 550) this.addEvent("nutrition", o.hasTrait(Trait.Voracious) ? "wellfed" : "fat");
    else if (n >= 450) this.addEvent("nutrition", "wellfed");
    else if (n >= 350) this.addEvent("nutrition", "fed");
    else if (n >= 250) this.clearEvent("nutrition");
    else if (n >= 150) this.addEvent("nutrition", "hungry");
    else this.addEvent("nutrition", "starving");
  }

  /** the mood HUD icon state (update_mood_icon) */
  icon(): { state: string; color?: string } {
    let best: ActiveEvent | null = null;
    for (const e of this.events.values()) if (e.def.specialScreenObj && e.def.specialScreenReplace && (!best || Math.abs(e.moodChange) > Math.abs(best.moodChange))) best = e;
    if (!best) return { state: this.sanity < 25 ? "mood_insane" : `mood${this.moodLevel}` };
    const colors = ["", "#747690", "#f15d36", "#f38a43", "#dfa65b", "#4b96c4", "#a8d259", "#86d656", "#30dd26", "#2eeb9a"];
    return { state: best.def.specialScreenObj!, color: colors[this.moodLevel] };
  }

  /** print_mood(): what clicking the icon says */
  print(): string {
    const s = this.sanity;
    const mental = s >= SANITY_GREAT ? "<span class='nicegreen'>My mind feels like a temple!</span>" : s >= SANITY_NEUTRAL ? "<span class='nicegreen'>I have been feeling great lately!</span>"
      : s >= SANITY_DISTURBED ? "<span class='nicegreen'>I have felt quite decent lately.</span>" : s >= SANITY_UNSTABLE ? "<span class='warning'>I'm feeling a little bit unhinged...</span>"
      : s >= SANITY_CRAZY ? "<span class='boldwarning'>I'm freaking out!!</span>" : "<span class='boldwarning'>AHAHAHAHAHAHAHAHAHAH!!</span>";
    const levels = ["", "<span class='boldwarning'>I wish I was dead!</span>", "<span class='boldwarning'>I feel terrible...</span>", "<span class='boldwarning'>I feel very upset.</span>",
      "<span class='boldwarning'>I'm a bit sad.</span>", "<span class='nicegreen'>I'm alright.</span>", "<span class='nicegreen'>I feel pretty okay.</span>",
      "<span class='nicegreen'>I feel pretty good.</span>", "<span class='nicegreen'>I feel amazing!</span>", "<span class='nicegreen'>I love life!</span>"];
    const moodlets = this.events.size ? [...this.events.values()].map((e) => e.description.replace(/\n$/, "")).join("<br>") : "<span class='nicegreen'>I don't have much of a reaction to anything right now.</span>";
    return `<span class='info'>*---------*<br><em>Your current mood</em><br><span class='notice'>My mental status: </span>${mental}<br><span class='notice'>My current mood: </span>${levels[this.moodLevel]}<br><span class='notice'>Moodlets:</span><br>${moodlets}</span>`;
  }
}

const MOODS = new WeakMap<Living, MoodComponent>();
const ALL = new Set<MoodComponent>();

/** GetComponent(/datum/component/mood). Humans get one (the original adds it in carbon/human Initialize) */
export function moodOf(m: Mob | null | undefined): MoodComponent | null {
  if (!(m instanceof Human)) return null;
  let c = MOODS.get(m);
  if (!c) {
    c = new MoodComponent(m);
    MOODS.set(m, c);
    ALL.add(c);
  }
  return c;
}

/** SEND_SIGNAL(mob, COMSIG_ADD_MOOD_EVENT, category, type, param) */
export function addMoodEvent(m: Mob | null | undefined, category: string, type: string, param?: unknown) {
  moodOf(m)?.addEvent(category, type, param);
}
/** SEND_SIGNAL(mob, COMSIG_CLEAR_MOOD_EVENT, category) */
export function clearMoodEvent(m: Mob | null | undefined, category: string) {
  if (m instanceof Human) MOODS.get(m)?.clearEvent(category);
}

world.events.on("addMoodEvent", addMoodEvent);
speciesHooks.addMoodEvent = addMoodEvent;
speciesHooks.clearMoodEvent = clearMoodEvent;
speciesHooks.sanity = (m) => moodOf(m)?.sanity ?? null;
// on_revive(): a full heal is a fresh start for the mind as well
world.events.on("livingRevive", (m: Living, fullHeal: boolean) => {
  if (!fullHeal || !(m instanceof Human)) return;
  const mood = moodOf(m);
  mood?.removeTempMoods();
  mood?.setSanity(SANITY_NEUTRAL);
});

class MoodSubsystem extends Subsystem {
  override name = "Mood";
  override wait = 10;
  override priority = 20;
  override fire() {
    for (const c of [...ALL]) {
      if (c.owner.destroyed) { ALL.delete(c); continue; }
      if (c.owner.stat === Stat.Dead) continue;
      c.process();
    }
  }
}
export const SSmood = Master.add(new MoodSubsystem());

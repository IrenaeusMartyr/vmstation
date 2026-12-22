// The worlds' own sicknesses (a departure, docs/2026-12-21-frontier.md): what a ship's surgeon has to do between one fight and
// the next. Each world has one, and it is caught by being out of doors there long enough without the right thing on. They
// are a nuisance and nothing worse, and pass in twenty-five minutes. What cures each is two simples out of five, and
// which two is different every round: a physic case gathers simples off any world, puts two together in a vial, and keeps
// notes on what each vial did to whoever had it. The right one cures, and keeps it off whoever hasn't caught it yet.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SimpleAnimal } from "../mobs/simple";
import { sectorOfLevel, sectors } from "../overmap/overmap";
import { applyStatus, defineStatus, hasStatus, removeStatus, statusEffects } from "../status_effects";
import { Mineral } from "../turfs/turfs";
import { openUI, type UIHost } from "../ui";
import { pick, prob, rand } from "../util";
import { FACTIONS, FACTION_IDS, factionOfMob, type FactionId } from "./factions";
import { addInfluence, tellFaction } from "./influence";
import { PHYSIC_CASE } from "./parts";
import { stateAboard } from "./systems";
import { Townsperson } from "./towns";

const ICON = "icons/vm/space/physic";
export const PHYSIC = "/obj/item/physic_vial";
export const SIMPLES = ["leaf", "flesh", "earth", "stone", "water"] as const;
export type Simple = (typeof SIMPLES)[number];
const FROM: Record<Simple, string> = { leaf: "a plant", flesh: "meat, or a dead beast", earth: "the ground", stone: "rock or ore", water: "standing water, snow or a tap" };
/** Of each, in one case */
const ROOM = 6;
/** Seconds out of doors before a world gets into anybody, and how likely in each two after that */
const EXPOSED = 240;
const CATCH = 0.45;
/** Deciseconds it lasts, and between one dose and the next */
const LASTS = 15000;
const BETWEEN = 300;

export interface Ailment {
  id: string;
  world: string;
  name: string;
  /** What keeps it off */
  guard: string;
  guarded: (H: Human) => boolean;
  caught: string;
  desc: string;
  signs: ((H: Human) => void)[];
}
/** What somebody has eaten can keep these off too (mess.ts) */
export const mealHooks = { keepsOff: (_H: Human): boolean => false };
const masked = (H: Human) => !!H.slots.wear_mask || sealed(H);
const sealed = (H: Human) => !!H.slots.head?.isType("/obj/item/clothing/head/helmet/space");
const covered = (H: Human) => !!H.slots.head;
const gloved = (H: Human) => !!H.slots.gloves;
const feel = (...lines: string[]) => (H: Human) => H.toChat(`<span class='notice'>${pick(lines)}</span>`);
const does = (emote: string) => (H: Human) => void H.emote(emote);
export const AILMENTS: Ailment[] = [
  { id: "shivers", world: "verdance", name: "hay shivers", guard: "a mask", guarded: masked, caught: "Your nose starts to run, with some purpose.", desc: "Verdance is in flower, and so are you.", signs: [does("sneeze"), does("sneeze"), (H) => { H.eyeBlurry = Math.max(H.eyeBlurry, 3); H.toChat("<span class='notice'>Your eyes water.</span>"); }] },
  { id: "toe", world: "isenmark", name: "blue toe", guard: "gloves", guarded: gloved, caught: "One of your toes has gone somewhere else. You can still see it.", desc: "It starts in one toe and tells the others. You aren't walking as fast as you think.", signs: [does("shiver"), feel("You stamp your feet. One of them stamps back a little late.", "You count your toes from inside the boot. Nine. No, ten.")] },
  { id: "tongue", world: "vesper", name: "violet tongue", guard: "gloves", guarded: gloved, caught: "Everything tastes of pennies and thunder.", desc: "Your tongue is purple and too big, and it would like a word.", signs: [(H) => void (H.slurring = Math.max(H.slurring, 12)), feel("Your tongue has fallen asleep.", "You taste a colour. It's purple.")] },
  { id: "dreams", world: "saffra", name: "spice dreams", guard: "a mask", guarded: masked, caught: "The horizon breathes in.", desc: "The sand is telling you about your future. It's mostly sand.", signs: [feel("You remember something that hasn't happened yet. You were late for it.", "Somebody enormous turns over, a long way under the sand.", "You have the feeling that you have already read this.", "The sun says your name, kindly, and gets it wrong."), does("yawn"), (H) => { H.eyeBlurry = Math.max(H.eyeBlurry, 4); }] },
  { id: "ear", world: "merrow", name: "tide ear", guard: "something on your head", guarded: covered, caught: "There is a sea in your left ear, and it is coming in.", desc: "High water twice an hour. You list a little.", signs: [(H) => { H.confused = Math.max(H.confused, 2); H.toChat("<span class='notice'>The tide in your ear turns, and you turn with it.</span>"); }, feel("Gulls. Inside.", "You shake your head, and hear it break on something.")] },
  { id: "cough", world: "gloam", name: "glow cough", guard: "a mask", guarded: masked, caught: "You cough, and for a moment you can see by it.", desc: "The spores like it in there. After dark, everybody can tell.", signs: [does("cough"), does("cough"), feel("Your breath comes out green, and hangs about.")] },
  { id: "leans", world: "vane", name: "the leans", guard: "gloves, for the rail", guarded: gloved, caught: "The town is quite level. You aren't.", desc: "Your feet don't believe in the ground here, and have begun to tell the rest of you.", signs: [(H) => { H.confused = Math.max(H.confused, 1); H.toChat("<span class='notice'>You lean. The rail wasn't where you thought.</span>"); }, feel("You have a very clear picture of how far down it is.", "Your stomach takes the lift. The rest of you takes the stairs.")] },
  { id: "whisper", world: "carrow", name: "dust whisper", guard: "gloves", guarded: gloved, caught: "Somebody says good morning, very quietly, in the dust on your sleeve.", desc: "The dust has things to say, and has picked you to say them.", signs: [(H) => H.say(pick(["#...mind the third step...", "#...she never came back for it...", "#...eleven, twelve, and one is missing...", "#...is it still dark up there..."])), feel("It is reading you a list of names. Yours isn't on it yet.", "You find you have been nodding.")] },
];
export const ailmentOf = (world: string) => AILMENTS.find((A) => A.world === world) ?? null;

// ---- on the sufferer ----
const had = new WeakMap<Living, Set<string>>();
export const immune = (L: Living, id: string) => had.get(L)?.has(id) ?? false;
const settle = (L: Living, id: string) => {
  if (!had.has(L)) had.set(L, new Set());
  had.get(L)!.add(id);
};
const statusId = (id: string) => `ailment_${id}`;
for (const A of AILMENTS) {
  defineType(`/obj/screen/alert/status_effect/ailment_${A.id}`, "/obj/screen/alert/status_effect", { name: A.name[0].toUpperCase() + A.name.slice(1), desc: `${A.desc} It will pass by itself. A surgeon with a physic case could see it off sooner.`, icon: ICON, iconState: A.id });
  defineStatus({
    id: statusId(A.id), duration: LASTS, tickInterval: 200, alert: `ailment_${A.id}`,
    apply: (s) => {
      if (!(s.owner instanceof Human)) return false;
      s.owner.toChat(`<span class='warning'>${A.caught} That will be ${A.name}.</span>`);
      if (A.id === "toe") s.owner.addMovespeedModifier("blue_toe", 0.35);
      if (A.id === "cough") glows(s.owner, true);
    },
    tick: (s) => {
      if (s.owner.stat === Stat.Conscious && prob(45) && world.time >= Number(s.data.eased ?? 0)) pick(A.signs)(s.owner as Human);
    },
    remove: (s) => {
      settle(s.owner, A.id);
      s.owner.removeMovespeedModifier("blue_toe");
      if (A.id === "cough") glows(s.owner, false);
      if (!s.data.cured) s.owner.toChat(`<span class='notice'>The ${A.name.replace(/^the /, "")} seems to have got bored of you.</span>`);
    },
  });
}
function glows(L: Living, on: boolean) {
  Object.assign(L, on ? { lightRange: 2, lightPower: 0.6, lightColor: "#6affc8" } : { lightRange: 0 });
}
/** What somebody has, of these */
export const suffering = (L: Living): Ailment | null => {
  if (L instanceof Townsperson) return L.ill ? ailmentOf(sectorOfLevel(L.z)?.id ?? "") : null;
  return AILMENTS.find((A) => statusEffects(L).some((s) => s.def.id === statusId(A.id))) ?? null;
};
export function catchIt(H: Human, id: string): boolean {
  if (immune(H, id) || suffering(H)) return false;
  return !!applyStatus(H, statusId(id));
}

// ---- the cures ----
/** Two simples, in the order of SIMPLES */
export type Mix = [Simple, Simple];
const order = (a: Simple, b: Simple): Mix => (SIMPLES.indexOf(a) <= SIMPLES.indexOf(b) ? [a, b] : [b, a]);
const keyOf = (m: Mix) => m.join("+");
const cures = new Map<string, Mix>();
export function cureOf(id: string): Mix {
  if (!cures.has(id)) {
    const all = [...SIMPLES];
    cures.set(id, order(all.splice(rand(0, all.length - 1), 1)[0], pick(all)));
  }
  return cures.get(id)!;
}
/** How many of a vial's two simples a faction has seen to be right for a thing */
type Notes = Map<string, Map<string, number>>;
export const notes: Record<FactionId, Notes> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Map()])) as never;
const curedFirst = new Map<string, FactionId>();
const patients: Record<FactionId, number> = Object.fromEntries(FACTION_IDS.map((f) => [f, 0])) as never;
/** Influence for the first cure of a thing, for being the first crew of all to it, and for each patient after, up to so many */
const FOUND = 8;
const FIRST = 4;
const PATIENTS = 10;
const known = (f: FactionId | null, id: string): Mix | null => {
  const hit = f && [...(notes[f].get(id) ?? [])].find(([, n]) => n === 2);
  return hit ? (hit[0].split("+") as Mix) : null;
};
const ODD = ["hiccups, once, in a different voice", "says it tastes of birthdays", "goes briefly cross-eyed", "smells strongly of toast", "says they can hear their own hair", "burps, and a moth comes out", "feels a great calm, and then doesn't"];

/** Somebody takes a vial of it */
export function dose(P: Living, mix: Mix, f: FactionId | null, by: Mob): void {
  const has = suffering(P);
  if (!has) {
    // Nothing the matter: the right one, for something we know, keeps it off
    const A = AILMENTS.find((x) => keyOf(known(f, x.id) ?? (["", ""] as never)) === keyOf(mix) && !immune(P, x.id));
    if (A) {
      settle(P, A.id);
      by.toChat(`<span class='notice'>That will keep ${e(A.name)} off ${e(P.name)}.</span>`);
      if (P !== by) P.toChat(`<span class='notice'>It goes down like a cold key. That will keep ${e(A.name)} off.</span>`);
    } else by.toChat(`<span class='notice'>There is nothing the matter with ${P === by ? "you" : e(P.name)}, so there is nothing to learn from it. ${P === by ? "Your" : "Their"} face is a picture, though.</span>`);
    return;
  }
  const right = cureOf(has.id).filter((s) => mix.includes(s)).length;
  if (f) {
    if (!notes[f].has(has.id)) notes[f].set(has.id, new Map());
    notes[f].get(has.id)!.set(keyOf(mix), right);
  }
  const s = hasStatus(P, statusId(has.id));
  if (right < 2) {
    if (right && s) s.data.eased = world.time + 1800;
    by.visibleMessage(`<span class='notice'>${e(P.name)} ${pick(ODD)}.${right ? " Then their colour comes back, for a while." : " Nothing else happens."}</span>`);
    by.toChat(right ? `<span class='notice'><b>One of those two is right</b> for ${e(has.name)}. It is in the notes.</span>` : `<span class='notice'><b>Neither of those</b> is any use for ${e(has.name)}. It is in the notes.</span>`);
    return;
  }
  if (s) s.data.cured = true;
  if (P instanceof Townsperson) P.ill = false;
  else removeStatus(P, statusId(has.id));
  P.visibleMessage(`<span class='boldnotice'>${e(P.name)} breathes out. Whatever it was has gone.</span>`);
  P.playSound("sound/vm/space/physic_right.ogg", 50);
  if (!f) return;
  log(LogCategory.Game, `frontier: ${by.userkey ?? "npc"}/${by.name} cured ${P.name} of ${has.name} for ${f}`);
  if (found[f].has(has.id)) {
    if (patients[f]++ < PATIENTS) addInfluence(f, 1, "surveys", `Cured ${P.name} of ${has.name}.`);
    return;
  }
  found[f].add(has.id);
  const first = !curedFirst.has(has.id);
  if (first) curedFirst.set(has.id, f);
  const where = sectors.get(has.world)?.name ?? "somewhere";
  addInfluence(f, FOUND + (first ? FIRST : 0), "surveys", `Found what cures ${has.name}, of ${where}: ${mix[0]} and ${mix[1]}.`);
  ailmentHooks.found(has.world, f);
  if (first) for (const o of FACTION_IDS) if (o !== f) tellFaction(o, `${e(FACTIONS[f].name)} ${FACTIONS[f].name.endsWith("Colonies") ? "have" : "has"} found a cure for ${e(has.name)}. They aren't saying what is in it.`);
}
/** Somebody found what cures a world's sickness (neighbours.ts) */
export const ailmentHooks = { found: (_world: string, _f: FactionId): unknown => undefined };
const found: Record<FactionId, Set<string>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set()])) as never;

// ---- the case and what comes out of it ----
defineType(PHYSIC_CASE, "/obj/item", { name: "physic case", desc: "Leather, brass corners, five racks of empty glass and a lid full of notes. Point it at plants, meat, ground, rock and water to fill it; use it in your hand to put two together; point it at somebody to see what ails them.", icon: ICON, iconState: "case", itemState: "firstaid", wClass: 3, force: 6, slotFlags: 512 });
defineType(PHYSIC, "/obj/item", { name: "physic", desc: "A mouthful. The label has two words on it and a drawing of a face, undecided.", icon: ICON, iconState: "vial", itemState: "beaker", wClass: 1, throwforce: 1, force: 1 });

/** What the case would take a thing for */
export function simpleOf(A: Atom): Simple | null {
  if (A.isType("/obj/item/reagent_containers/food/snacks/meat")) return "flesh";
  if (A instanceof SimpleAnimal && A.stat === Stat.Dead && A.mobBiotypes.includes("organic")) return "flesh";
  if (A.isType("/obj/item/reagent_containers/food/snacks/grown") || A.isType("/obj/structure/flora")) return "leaf";
  if (A instanceof Mineral || A.isType("/obj/item/stack/ore") || A.isType("/obj/structure/flora/rock")) return "stone";
  if (A.isType("/obj/structure/sink") || A.isType("/obj/structure/reagent_dispensers/watertank") || A.isType("/turf/open/water") || (A.isTurf() && /snow|ice/.test(A.type))) return "water";
  if (A.isTurf() && A.isType("/turf/open") && !/floor\/(plasteel|carpet|wood|engine|circuit)|space|lava|chasm/.test(A.type)) return "earth";
  return null;
}

export class Physic extends Item {
  override type = PHYSIC;
  mix: Mix = ["leaf", "water"];
  /** Whose notes called it a cure when it was made, and of what */
  cures: string | null = null;
  setUp(mix: Mix, cures: string | null): this {
    this.mix = mix;
    this.cures = cures;
    this.name = cures ? `physic for ${cures}` : `physic of ${mix[0]} and ${mix[1]}`;
    this.iconState = cures ? "vial_sure" : "vial";
    this.updateIcon();
    return this;
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `It is ${this.mix[0]} and ${this.mix[1]}.${this.cures ? ` It cures ${this.cures}, and keeps it off anybody who hasn't had it.` : " Give it to somebody who isn't well, and watch them."}`];
  }
  override attackSelf(user: Mob): void {
    if (user instanceof Living) void this.give(user, user);
  }
  override preAttack(target: Atom, user: Mob): boolean {
    if (!(target instanceof Human || target instanceof Townsperson)) return false;
    void this.give(target, user);
    return true;
  }
  async give(P: Living, user: Mob): Promise<void> {
    if (P.stat === Stat.Dead) return user.toChat("<span class='warning'>It is a little late for physic.</span>");
    const has = suffering(P);
    const s = has && hasStatus(P, statusId(has.id));
    const wait = s ? Number(s.data.dosed ?? -Infinity) + BETWEEN - world.time : 0;
    if (wait > 0) return user.toChat(`<span class='warning'>Let the last one go down first: ${Math.ceil(wait / 10)} seconds.</span>`);
    user.visibleMessage(P === user ? `<span class='notice'>${e(user.name)} uncorks a vial and looks at it.</span>` : `<span class='notice'>${e(user.name)} offers ${e(P.name)} a vial of something.</span>`);
    if (!(await user.doAfter(P === user ? 10 : 25, P)) || this.destroyed) return;
    P.playSound("sound/items/drink.ogg", 30, true);
    if (s) s.data.dosed = world.time;
    this.qdel();
    dose(P, this.mix, factionOfMob(user), user);
  }
}
registerType(PHYSIC, Physic);

export class PhysicCase extends Item implements UIHost {
  override type = PHYSIC_CASE;
  uiKind = "ship_physic";
  uiSize: [number, number] = [620, 640];
  stock: Record<Simple, number> = { leaf: 0, flesh: 0, earth: 0, stone: 0, water: 0 };
  private busy = false;
  /** Who was last looked at, for the notes to open at */
  private page = "";
  override attackSelf(user: Mob): void {
    openUI(user, this);
  }
  uiTitle() {
    return "Physic case";
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `In it: ${SIMPLES.map((s) => `${s} ${this.stock[s]}`).join(", ")}. It takes ${ROOM} of each.`];
  }
  override preAttack(target: Atom, user: Mob): boolean {
    if (target instanceof Living && !(target instanceof SimpleAnimal && target.stat === Stat.Dead)) {
      if (!(target instanceof Human || target instanceof Townsperson)) return false;
      this.look(target, user);
      return true;
    }
    // Set down on a table, or put in a bag
    if (target instanceof Item && !target.isType("/obj/item/stack/ore") && !target.isType("/obj/item/reagent_containers/food/snacks")) return false;
    const s = simpleOf(target);
    if (!s) return false;
    // The decks of a ship are nobody's idea of the ground
    if (s === "earth" && stateAboard(target)) return false;
    void this.gather(target, s, user);
    return true;
  }
  look(P: Living, user: Mob) {
    const A = suffering(P);
    if (!A) return user.toChat(`<span class='notice'>There is nothing the matter with ${P === user ? "you" : e(P.name)} that this case would know about.</span>`);
    this.page = A.id;
    const f = factionOfMob(user);
    const sure = known(f, A.id);
    const s = hasStatus(P, statusId(A.id));
    user.toChat(`<span class='notice'>${P === user ? "You have" : `${e(P.name)} has`} <b>${e(A.name)}</b>, of ${e(sectors.get(A.world)?.name ?? "somewhere")}. ${A.guard[0].toUpperCase()}${A.guard.slice(1)} would have kept it off.${s ? ` It has about ${Math.max(1, Math.round((s.expires - world.time) / 600))} minutes to run.` : ""} ${sure ? `We know what it wants: <b>${sure[0]} and ${sure[1]}</b>.` : `Vials tried: ${(f && notes[f].get(A.id)?.size) || "none"}.`}</span>`);
  }
  private async gather(target: Atom, s: Simple, user: Mob) {
    if (this.busy) return;
    if (this.stock[s] >= ROOM) return user.toChat(`<span class='notice'>There is all the ${s} in it that will go.</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} kneels, and puts a little of something in a glass.</span>`, `<span class='notice'>You take a little ${s}...</span>`);
    const ok = await user.doAfter(12, target);
    this.busy = false;
    if (!ok || this.destroyed) return;
    this.stock[s] = Math.min(ROOM, this.stock[s] + 2);
    this.playSound("sound/effects/pop.ogg", 30, true);
    user.toChat(`<span class='notice'>That is two of ${s}: ${this.stock[s]} in the case.</span>`);
  }
  mixUp(a: Simple, b: Simple, user: Mob): string | null {
    if (a === b) return "Two of the same is only more of it.";
    if (!this.stock[a] || !this.stock[b]) return `There is no ${this.stock[a] ? b : a} in the case. It comes from ${FROM[this.stock[a] ? b : a]}.`;
    this.stock[a]--;
    this.stock[b]--;
    const mix = order(a, b);
    const f = factionOfMob(user);
    const A = AILMENTS.find((x) => keyOf(known(f, x.id) ?? (["", ""] as never)) === keyOf(mix));
    const V = world.spawn<Physic>(PHYSIC, user.getTurf()!).setUp(mix, A?.name ?? null);
    user.putInHands(V);
    this.playSound("sound/vm/space/physic_mix.ogg", 45, true);
    return null;
  }
  uiData(user: Mob): unknown {
    const f = factionOfMob(user);
    const near = [...world.mobsInView(user, 3)].filter((L): L is Living => L instanceof Living && L.stat !== Stat.Dead && !!suffering(L));
    return {
      color: f ? FACTIONS[f].color : "#8fd0b0",
      simples: SIMPLES.map((s) => ({ id: s, n: this.stock[s], from: FROM[s] })),
      room: ROOM,
      page: this.page,
      here: near.map((L) => ({ name: L === user ? "You" : L.name, has: suffering(L)!.id })),
      ailments: AILMENTS.filter((A) => sectors.has(A.world)).map((A) => ({
        id: A.id, name: A.name, desc: A.desc, guard: A.guard, world: sectors.get(A.world)!.name, color: sectors.get(A.world)!.color ?? "#ffffff",
        tried: f ? Object.fromEntries(notes[f].get(A.id) ?? []) : {}, met: !!f && notes[f].has(A.id), first: curedFirst.has(A.id) ? FACTIONS[curedFirst.get(A.id)!].name : null,
      })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>): void {
    if (action !== "mix") return;
    const [a, b] = [params.a, params.b].map((x) => SIMPLES.find((s) => s === x));
    if (!a || !b) return;
    const no = this.mixUp(a, b, user);
    if (no) user.toChat(`<span class='warning'>${no}</span>`);
  }
}
registerType(PHYSIC_CASE, PhysicCase);

// ---- being out in it ----
const exposed = new WeakMap<Human, { id: string; n: number }>();
/** Every two seconds */
export function tickAilments(seconds = 2) {
  if (!settings.game.frontierAilments) return;
  for (const p of world.players) {
    const H = p.mob;
    if (!(H instanceof Human) || H.stat === Stat.Dead || !H.loc?.isTurf()) continue;
    const T = H.getTurf()!;
    const A = T.area.outdoors ? ailmentOf(sectorOfLevel(T.z)?.id ?? "") : null;
    if (!A || A.guarded(H) || mealHooks.keepsOff(H) || immune(H, A.id) || suffering(H) || stateAboard(H)) continue;
    const x = exposed.get(H);
    if (!x || x.id !== A.id) {
      exposed.set(H, { id: A.id, n: seconds });
      continue;
    }
    x.n += seconds;
    if (x.n >= EXPOSED && Math.random() * 100 < CATCH * seconds) catchIt(H, A.id);
  }
}
export function clearAilments() {
  cures.clear();
  curedFirst.clear();
  for (const f of FACTION_IDS) {
    notes[f].clear();
    found[f].clear();
    patients[f] = 0;
  }
}

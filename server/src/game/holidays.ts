// Holidays. Ported from modules/holiday/holidays.dm, SSevents.getHoliday() and the holiday events in
// modules/events/holiday (Halloween, Valentine's Day, Christmas): real-world dates are celebrated with a round
// start greeting, Christmas trees where the map asks for them, and events that only happen on the day.
import { stationNameHooks, setStationName, newStationName } from "./station_name";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import { Mob, Stat, inRange } from "../engine/mob";
import { Trait } from "../engine/traits";
import { ABSTRACT, Item, SuicideDamage } from "../engine/item";
import { registerType } from "../engine/registry";
import { subtypesOf, resolvedVars, initial, pathOf } from "../engine/typetree";
import { settings } from "../config";
import { Effect } from "./effects/effects";
import { Human } from "./mobs/human";
import { roundstartOverrides } from "./mobs/species";
import { Living } from "./mobs/living";
import { AntagDatum, registerAntag, registerAntagPrototype } from "./antag/antag";
import { CustomObjective, MartyrObjective, ProtectNonhumanObjective, ProtectObjective } from "./antag/objective";
import { registerEvent, eventHooks } from "./events/events";
import { SSticker } from "./ticker";
import { setLoginMusic, playTitleMusic } from "./ambience";
import { maintenanceLoot } from "./effects/maintenance_loot";
import { EntertainmentTelescreen } from "./machinery/camera_console";
import { RoundEvent } from "./events/round_event";
import { Corgi } from "./mobs/animals/pets";
import { equipOutfit, landmarks, setOverflowRole } from "./jobs";
import { pollGhostCandidates } from "./ghost_poll";
import { prompts } from "./input";
import { stars } from "./speech";
import { Silicon } from "./mobs/silicon";
import { Storage } from "./items/storage";
import { Snack } from "./reagents/containers";
import { createSpell, mindAddSpell } from "./spells/spell";
import { priorityAnnounce } from "./announce";
import { jsonStrings } from "./strings";
import { aAn, pick, pickNTake, pThem, pThey, pWere, prob, rand, shuffle, strippedInput, theName } from "./util";
import { addFingerprint } from "./forensics";
import { EASTER, isEasterTime } from "./easter";
import { mindOf } from "./mind";
import { investigateLog, InvestigateSubject, keyName } from "./investigate";

const e = escapeHtml;
export const HALLOWEEN = "Halloween";
export const CHRISTMAS = "Christmas";
export const FESTIVE_SEASON = "Festive Season";
export const VALENTINES = "Valentine's Day";
export const APRIL_FOOLS = "April Fool's Day";

// ---- which days are holidays ----
interface HolidayDef { path: string; name: string; beginDay: number; beginMonth: number; endDay: number; endMonth: number; beginWeek: number; beginWeekday: string; always: boolean; droneHat?: string | null }
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Holidays whose dates aren't a simple day range */
const SPECIAL: Record<string, (dd: number, mm: number, yy: number, ww: number, ddd: string, now: Date) => boolean> = {
  "/datum/holiday/beer": (_dd, mm, _yy, ww, ddd) => mm === 8 && ddd === "Fri" && ww === 1,
  // The 256th day of the year
  "/datum/holiday/programmers": (dd, mm, yy) => mm === 9 && dd === (yy % 4 === 0 ? 12 : 13),
  // The last full week of July
  "/datum/holiday/moth": (_dd, mm, _yy, ww, ddd) => mm === 7 && (ww === 4 || (ww === 5 && ddd === "Sun")),
  // Calibrated against the start and end of Ramadan in 2000, like the original
  "/datum/holiday/ramadan": (_a, _b, _c, _d, _e, now) => Math.floor(((realtime(now) - 285984000) / 864000) % 354.373435326843) === 0,
  "/datum/holiday/ramadan/end": (_a, _b, _c, _d, _e, now) => Math.floor(((realtime(now) - 312768000) / 864000) % 354.373435326843) === 0,
  "/datum/holiday/friday_thirteenth": (dd, _mm, _yy, _ww, ddd) => dd === 13 && ddd === "Fri",
  // EasterDate(), a day early to a day late
  "/datum/holiday/easter": (_a, _b, _c, _d, _e, now) => isEasterTime(now),
};
/** BYOND world.realtime: deciseconds since 2000-01-01 */
const realtime = (d: Date) => (d.getTime() - Date.UTC(2000, 0, 1)) / 100;
function holidayDefs(): HolidayDef[] {
  return subtypesOf("/datum/holiday").map((path) => {
    const v = resolvedVars(path) as Record<string, unknown>;
    return {
      path,
      name: String(v.name ?? path),
      beginDay: Number(v.beginDay) || 1,
      beginMonth: Number(v.beginMonth) || 0,
      endDay: Number(v.endDay) || 0,
      endMonth: Number(v.endMonth) || 0,
      beginWeek: Number(v.beginWeek) || 0,
      beginWeekday: typeof v.beginWeekday === "string" ? v.beginWeekday : "",
      always: !!v.alwaysCelebrate,
      droneHat: pathOf(v.droneHat),
    };
  });
}
/** weekdayofthemonth(): which of the month's weekdays it is. The 14th is already the third */
function weekdayOfTheMonth(dd: number): number {
  if (dd >= 28) return 5;
  if (dd >= 21) return 4;
  if (dd >= 14) return 3;
  if (dd >= 8) return 2;
  return 1;
}
/**
 * shouldCelebrate(). A holiday set by week and weekday that isn't on today still goes through the day checks, so it
 * is also celebrated on its begin_day (the 1st of the month unless it says otherwise)
 */
export function celebrates(h: HolidayDef, now: Date): boolean {
  const dd = now.getDate();
  const mm = now.getMonth() + 1;
  const yy = now.getFullYear() % 100;
  const ddd = DAYS[now.getDay()];
  const ww = weekdayOfTheMonth(dd);
  if (h.always) return true;
  const special = SPECIAL[h.path];
  if (special) return special(dd, mm, yy, ww, ddd, now);
  const endDay = h.endDay || h.beginDay;
  const endMonth = h.endMonth || h.beginMonth;
  if (h.beginWeek && h.beginWeekday && h.beginWeek === ww && h.beginWeekday === ddd && h.beginMonth === mm) return true;
  // Spans multiple months in one year
  if (endMonth > h.beginMonth) {
    if (mm === endMonth) return dd <= endDay;
    if (mm === h.beginMonth) return dd >= h.beginDay;
    // Three months or more and we're in the middle: the day doesn't matter
    return mm >= h.beginMonth && mm <= endMonth;
  }
  if (endMonth === h.beginMonth) return mm === h.beginMonth && dd >= h.beginDay && dd <= endDay;
  // Starts in one year and ends in the next
  return (mm >= h.beginMonth && dd >= h.beginDay) || (mm <= endMonth && dd <= endDay);
}

let active: Map<string, HolidayDef> | null = null;
/** SSevents.holidays: today's holidays (none if ALLOW_HOLIDAYS is off), shuffled */
export function holidays(now = new Date()): Map<string, HolidayDef> {
  if (active) return active;
  active = new Map();
  if (settings.game.allowHolidays === false) return active;
  const today = holidayDefs().filter((h) => celebrates(h, now));
  for (const h of today) celebrate(h);
  for (const h of shuffle(today)) active.set(h.name, h);
  return active;
}
/** SSevents.getHoliday(): today's holidays celebrated, and a station name that knows about them */
function getHoliday() {
  active = null;
  if (holidays().size) setStationName(newStationName());
}
export const isHoliday = (name: string) => holidays().has(name);
/** build_seasonal_hats(): the hats today's holidays give drones that have none */
export const holidayDroneHats = (): string[] => [...holidays().values()].map((h) => h.droneHat).filter((x): x is string => !!x);
/** For tests and admins: celebrate something regardless of the date */
export function forceHoliday(name: string) {
  const h = holidayDefs().find((x) => x.name === name);
  if (h) holidays().set(name, h);
}
eventHooks.holidayActive = isHoliday;
eventHooks.getHoliday = getHoliday;
stationNameHooks.holidays = () => holidays().values();
// zombies.dm check_roundstart_eligible(): high-functioning zombies are a character setup choice on Halloween
roundstartOverrides.zombie = () => isHoliday(HALLOWEEN);

/** celebrate(): what a holiday does before the game starts */
function celebrate(h: HolidayDef) {
  switch (h.path) {
    case "/datum/holiday/april_fools":
      setOverflowRole("Clown");
      setLoginMusic("sound/ambience/clown.ogg");
      for (const p of world.players) if (p.inLobby) playTitleMusic(p);
      break;
    case "/datum/holiday/xmas":
      SSticker.onRoundstart(xmasRoundstartCelebrate);
      maintenanceLoot.set("/obj/item/toy/xmas_cracker", (maintenanceLoot.get("/obj/item/toy/xmas_cracker") ?? 0) + 3);
      maintenanceLoot.set("/obj/item/clothing/head/santa", (maintenanceLoot.get("/obj/item/clothing/head/santa") ?? 0) + 1);
      maintenanceLoot.set("/obj/item/a_gift/anything", (maintenanceLoot.get("/obj/item/a_gift/anything") ?? 0) + 1);
      break;
    case "/datum/holiday/easter":
      maintenanceLoot.set("/obj/item/reagent_containers/food/snacks/egg/loaded", (maintenanceLoot.get("/obj/item/reagent_containers/food/snacks/egg/loaded") ?? 0) + 15);
      maintenanceLoot.set("/obj/item/storage/bag/easterbasket", (maintenanceLoot.get("/obj/item/storage/bag/easterbasket") ?? 0) + 15);
      break;
  }
}
/** /datum/holiday/xmas/roundstart_celebrate(): festive telescreens, and Ian dresses for the occasion */
function xmasRoundstartCelebrate() {
  for (const Monitor of world.instancesOf(EntertainmentTelescreen)) Monitor.iconStateOn = "entertainment_xmas";
  for (const Ian of [...world.mobs]) if (Ian instanceof Corgi && Ian.isType("/mob/living/simple_animal/pet/dog/corgi/Ian")) Ian.placeOnHead(world.spawn<Item>("/obj/item/clothing/head/helmet/space/santahat", Ian), null);
}

const GREETINGS: Record<string, () => string> = {
  "Birthday of Space Station 13": () => {
    const age = (new Date().getFullYear() % 100) - 3;
    const facts: Record<number, string> = { 16: " SS13 is now old enough to drive!", 18: " SS13 is now legal!", 21: " SS13 can now drink!", 26: " SS13 can now rent a car!", 30: " SS13 can now go home and be a family man!", 35: " SS13 can now run for President of the United States!", 40: " SS13 can now suffer a midlife crisis!", 50: " Happy golden anniversary!", 65: " SS13 can now start thinking about retirement!", 96: " Please send a time machine back to pick me up, I need to update the time formatting for this feature!" };
    return `Say 'Happy Birthday' to Space Station 13, first publicly playable on February 16th, 2003!${facts[age] ?? ` SS13 is now ${age} years old!`}`;
  },
  "Random Acts of Kindness Day": () => "Go do some random acts of kindness for a stranger!",
  "St. Patrick's Day": () => "Happy National Inebriation Day!",
  "Cosmonautics Day": () => "On this day over 600 years ago, Comrade Yuri Gagarin first ventured into space!",
  "Bastille Day": () => "Do you hear the people sing?",
  "Friendship Day": () => "Have a magical Friendship Day!",
  "Talk-Like-a-Pirate Day": () => "Ye be talkin' like a pirate today or else ye'r walkin' tha plank, matey!",
  "Stupid-Questions Day": () => "Are you having a happy Stupid-Questions Day?",
  [HALLOWEEN]: () => "Have a spooky Halloween!",
  [EASTER]: () => "Greetings! Have a Happy Easter and keep an eye out for Easter Bunnies!",
  "Saying-'Hello' Day": () => `${pick(["Aloha", "Bonjour", "Hello", "Hi", "Greetings", "Salutations", "Bienvenidos", "Hola", "Howdy", "Ni hao", "Guten Tag", "Konnichiwa", "G'day cunt"])}! Have a happy Saying-'Hello' Day!`,
  "Mother's Day": () => "Happy Mother's Day in most of the Americas, Asia, and Oceania!",
  [CHRISTMAS]: () => "Have a merry Christmas!",
  [FESTIVE_SEASON]: () => "Have a nice festive season!",
  "Ian's Birthday": () => "Happy birthday, Ian!",
};
export const greetingFor = (name: string) => GREETINGS[name]?.() ?? `Have a happy ${name}!`;

// The round start greeting, and the festive touches
world.events.on("roundStart", () => {
  const today = holidays();
  if (!today.size) return;
  world.broadcast("<span class='notice'>and...</span>");
  for (const name of today.keys()) world.broadcast(`<h4>${e(greetingFor(name))}</h4>`);
});

// ---- Christmas trees where the map wants one ----
export class XmasTreeSpawner extends Effect {
  override type = "/obj/effect/spawner/xmastree";
  festiveTree: string | null = "/obj/structure/flora/tree/pine/xmas";
  christmasTree: string | null = "/obj/structure/flora/tree/pine/xmas/presents";
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    if (t && isHoliday(CHRISTMAS) && this.christmasTree) world.spawn(this.christmasTree, t);
    else if (t && isHoliday(FESTIVE_SEASON) && this.festiveTree) world.spawn(this.festiveTree, t);
    this.qdel();
  }
}
export class FestivusPoleSpawner extends XmasTreeSpawner {
  override type = "/obj/effect/spawner/xmastree/rdrod";
  override festiveTree: string | null = "/obj/structure/festivus";
  override christmasTree: string | null = null;
}

// ---- presents (gift.dm) ----
let anyGift: string[] | null = null;
const GIFTS = ["/obj/item/sord", "/obj/item/storage/wallet", "/obj/item/storage/photo_album", "/obj/item/storage/box/snappops", "/obj/item/storage/crayons", "/obj/item/storage/backpack/holding", "/obj/item/storage/belt/champion", "/obj/item/soap/deluxe", "/obj/item/pickaxe/diamond", "/obj/item/pen/invisible", "/obj/item/lipstick/random", "/obj/item/grenade/smokebomb", "/obj/item/grown/corncob", "/obj/item/poster/random_contraband", "/obj/item/poster/random_official", "/obj/item/book/manual/wiki/barman_recipes", "/obj/item/book/manual/chef_recipes", "/obj/item/bikehorn", "/obj/item/toy/beach_ball", "/obj/item/toy/beach_ball/holoball", "/obj/item/banhammer", "/obj/item/reagent_containers/food/snacks/grown/ambrosia/deus", "/obj/item/reagent_containers/food/snacks/grown/ambrosia/vulgaris", "/obj/item/paicard", "/obj/item/instrument/violin", "/obj/item/instrument/guitar", "/obj/item/storage/belt/utility/full", "/obj/item/clothing/neck/tie/horrible", "/obj/item/clothing/suit/jacket/leather", "/obj/item/clothing/suit/jacket/leather/overcoat", "/obj/item/clothing/suit/poncho", "/obj/item/clothing/suit/poncho/green", "/obj/item/clothing/suit/poncho/red", "/obj/item/clothing/suit/snowman", "/obj/item/clothing/head/snowman", "/obj/item/trash/coal"];
export class Gift extends Item {
  override type = "/obj/item/a_gift";
  containsType = "";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-10, 10);
    this.pixelY = rand(-10, 10);
    this.iconState = `giftdeliverypackage${rand(1, 5)}`;
    this.containsType = this.giftType();
  }
  giftType() {
    // All toys but the abstract ones and the syndicate cards: every card type except the plain deck
    const toys = subtypesOf("/obj/item/toy").filter((t) => !((t === "/obj/item/toy/cards" || t.startsWith("/obj/item/toy/cards/")) && t !== "/obj/item/toy/cards/deck") && t !== "/obj/item/toy/figure" && t !== "/obj/item/toy/ammo");
    return pick([...GIFTS, ...subtypesOf("/obj/item/clothing/head/collectable"), ...toys]);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if ((user instanceof Living && user.hasTrait(Trait.PresentVision)) || user.isType("/mob/dead")) out.push(`<span class='notice'>It contains a ${e(String(initial(this.containsType, "name") ?? "something"))}.</span>`);
    return out;
  }
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} peeks inside ${e(this.name)} and cries ${pThem(user)}self to death! It looks like ${pThey(user)} ${pWere(user)} on the naughty list...</span>`);
    return SuicideDamage.Brute;
  }
  override attackSelf(user: Mob) {
    if (user instanceof Living && user.hasTrait(Trait.CannotOpenPresents)) return user.toChat("<span class='warning'>You're supposed to be spreading gifts, not opening them yourself!</span>");
    this.qdel();
    const I = world.spawn<Item>(this.containsType, user.getTurf());
    user.visibleMessage(`<span class='notice'>${e(user.name)} unwraps ${e(theName(this.name))}, finding ${aAn(I.name)} inside!</span>`);
    investigateLog(I, `(${I.type}) was found in a present by ${keyName(user)}.`, InvestigateSubject.Presents);
    user.putInHands(I);
    addFingerprint(I, user);
  }
}
export class AnythingGift extends Gift {
  override type = "/obj/item/a_gift/anything";
  override giftType() {
    anyGift ??= subtypesOf("/obj/item").filter((t) => initial(t, "iconState") && initial(t, "itemState") && !(Number(initial(t, "itemFlags")) & ABSTRACT));
    return pick(anyGift);
  }
}
/** Santa's bag makes presents while Santa carries it */
export class SantaBag extends Storage {
  override type = "/obj/item/storage/backpack/santabag";
  override initialize() {
    super.initialize();
    this.regenerate();
  }
  regenerate() {
    if (this.destroyed) return;
    this.addTimer(() => this.regenerate(), rand(300, 600));
    // get(loc, /mob)
    let m = this.loc;
    while (m && !(m instanceof Mob)) m = m.loc;
    if (!(m instanceof Living) || !m.hasTrait(Trait.CannotOpenPresents)) return;
    const gift = world.spawn<Item>("/obj/item/a_gift/anything", this.getTurf());
    if (!this.storageInsert(gift, null, true)) gift.qdel();
  }
}

// ---- Christmas crackers (xmas.dm) ----
const JOKES = [
  "What did one snowman say to the other?\n\n<i>'Is it me or can you smell carrots?'</i>",
  "Why couldn't the snowman get laid?\n\n<i>He was frigid!</i>",
  "Where are santa's helpers educated?\n\n<i>Nowhere, they're ELF-taught.</i>",
  "What happened to the man who stole advent calanders?\n\n<i>He got 25 days.</i>",
  "What does Santa get when he gets stuck in a chimney?\n\n<i>Claus-trophobia.</i>",
  "Where do you find chili beans?\n\n<i>The north pole.</i>",
  "What do you get from eating tree decorations?\n\n<i>Tinsilitis!</i>",
  "What do snowmen wear on their heads?\n\n<i>Ice caps!</i>",
  "Why is Christmas just like life on ss13?\n\n<i>You do all the work and the fat guy gets all the credit.</i>",
  "Why doesn't Santa have any children?\n\n<i>Because he only comes down the chimney.</i>",
];
export class XmasCracker extends Item {
  override type = "/obj/item/toy/xmas_cracker";
  cracked = false;
  override attack(target: Mob, user: Mob) {
    if (this.cracked || !(target instanceof Human) || target.stat !== Stat.Conscious || target.getActiveHeld()) return super.attack(target, user);
    target.visibleMessage(`${e(user.name)} and ${e(target.name)} pop a ${e(this.name)}! *pop*`, `<span class='notice'>You pull a ${e(this.name)} with ${e(target.name)}! *pop*</span>`, "<span class='italics'>You hear a pop.</span>", target);
    const joke = world.spawn<Item & { info?: string; text?: string }>("/obj/item/paper", user.loc);
    joke.name = `${pick(["awful", "terrible", "unfunny"])} joke`;
    const text = pick(JOKES).replace(/<\/?i>/g, "*");
    if ("text" in joke) joke.text = text;
    else joke.info = text;
    world.spawn("/obj/item/clothing/head/festive", target.getTurf()!);
    this.cracked = true;
    this.iconState = "cracker1";
    const other = world.spawn<XmasCracker>("/obj/item/toy/xmas_cracker", target);
    other.cracked = true;
    other.iconState = "cracker2";
    target.putInActiveHand(other);
    user.playSound("sound/effects/snap.ogg", 50, true);
    return true;
  }
}

// ---- Valentine's Day (vday.dm, antagonists/valentines) ----
const valentineStrings = () => jsonStrings<{ valentines?: string[]; candyhearts?: string[] }>("valentines.json");
export class Valentine extends Item {
  override type = "/obj/item/valentine";
  message = "A generic message of love or whatever.";
  override initialize() {
    super.initialize();
    this.message = pick(valentineStrings().valentines ?? [this.message]);
  }
  override attackBy(item: Item, user: Mob) {
    super.attackBy(item, user);
    if (item.isType("/obj/item/pen") || item.isType("/obj/item/toy/crayon")) void this.address(user);
    return true;
  }
  /** Writing who it's to and from */
  private async address(user: Mob) {
    if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`);
    const recipient = strippedInput(await prompts.text(user, "To:", "Who is receiving this valentine?", 20), 20);
    const sender = strippedInput(await prompts.text(user, "From:", "Who is sending this valentine?", 20), 20);
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return;
    if (recipient && sender) this.name = `valentine - To: ${recipient} From: ${sender}`;
  }
  /** The card opens in its own window when close enough; those who aren't human, ghosts or silicons make out only some of it */
  override examine(user: Mob) {
    const out = super.examine(user);
    const observer = user.isType("/mob/dead/observer");
    if (!inRange(user, this, 1) && !observer) return [...out, "<span class='notice'>It is too far away.</span>"];
    const message = user instanceof Human || observer || user instanceof Silicon ? this.message : stars(this.message);
    user.client?.openWindow({ id: this.name, kind: "browse", title: this.name, width: 400, height: 300, data: { html: message } });
    return out;
  }
  override attackSelf(user: Mob) {
    user.examinate(this);
  }
}
export class CandyHeart extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/candyheart";
  override initialize() {
    super.initialize();
    this.desc = pick(valentineStrings().candyhearts ?? ["A heart-shaped candy that reads: LOVE"]);
    this.iconState = pick(["candyheart", "candyheart2", "candyheart3", "candyheart4"]);
  }
}
export class ValentineDatum extends AntagDatum {
  override type = "/datum/antagonist/valentine";
  override name = "valentine";
  // There's going to be a ton of them so put them in a separate category
  override roundendCategory = "valentines";
  override preventRoundtypeConversion = false;
  override roleColor = "#ff69b4";
  constructor(readonly date: Living) {
    super();
  }
  override onGain() {
    // forge_objectives(): a date that isn't human can't fail the human check
    const date = mindOf(this.date);
    const protect = this.date instanceof Human ? new ProtectObjective(this.owner) : new ProtectNonhumanObjective(this.owner);
    protect.target = date;
    protect.explanationText = `Protect ${date.name}, your date.`;
    this.objectives.push(protect);
    // The in-love status effect went to isliving(owner), and the owner is a mind, so nobody ever got it
    super.onGain();
  }
  override greet() {
    // date.p_them() on a mind is the datum's "it"
    this.owner?.current?.toChat(`<span class='warning'><B>You're on a date with ${e(mindOf(this.date).name ?? "")}! Protect it at all costs. This takes priority over all other loyalties.</B></span>`);
  }
  /** Squashed up a bit; owner.p_their() on a mind is "its" */
  override roundendReport(): string {
    const name = e(this.owner?.name ?? "");
    if (this.objectives.every((o) => o.checkCompletion())) return `<span class='greentext big'>${name} protected its date</span>`;
    return `<span class='redtext big'>${name} date failed!</span>`;
  }
}
export class Heartbreaker extends AntagDatum {
  override type = "/datum/antagonist/heartbreaker";
  override showNameInCheckAntagonists = true;
  override name = "heartbreaker";
  override roundendCategory = "valentines";
  override onGain() {
    this.objectives.push(new MartyrObjective(this.owner));
    super.onGain();
  }
  override greet() {
    this.owner?.current?.toChat("<span class='warning'><B>You didn't get a date! They're all having fun without you! you'll show them though...</B></span>");
    this.owner?.announceObjectives();
  }
}
/** forge_valentines_objective() */
function forgeValentine(lover: Living, date: Living) {
  const mind = mindOf(lover);
  mind.specialRole = "valentine";
  // These really should be teams, but third wheels make that awkward
  mind.addAntagDatum(new ValentineDatum(date));
}
class ValentinesEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/valentines";
  override start() {
    for (const H of [...world.mobs]) {
      if (!(H instanceof Human) || H.stat === Stat.Dead) continue;
      H.putInHands(world.spawn<Item>("/obj/item/valentine", H));
      const b = H.contents.find((c) => c.isType("/obj/item/storage/backpack"));
      if (!b) continue;
      world.spawn("/obj/item/reagent_containers/food/snacks/candyheart", b);
      world.spawn("/obj/item/storage/fancy/heart_box", b);
    }
    const valentines: Living[] = [];
    for (const p of world.players) {
      const M = p.mob;
      if (M instanceof Living && !M.stat && M.client && M.mind && !valentines.includes(M)) valentines.push(M);
    }
    while (valentines.length) {
      const L = pickNTake(valentines)!;
      if (valentines.length) {
        const date = pickNTake(valentines)!;
        forgeValentine(L, date);
        forgeValentine(date, L);
        if (valentines.length && prob(4)) forgeValentine(pickNTake(valentines)!, date);
      } else mindOf(L).addAntagDatum(new Heartbreaker());
    }
  }
  override announce() {
    priorityAnnounce("It's Valentine's Day! Give a valentine to that special someone!", "", "sound/ai/attention");
  }
}
registerEvent({ id: "holiday_valentines", name: "Valentines!", path: "/datum/round_event_control/valentines", fallbackWeight: -1, holiday: VALENTINES, event: ValentinesEvent });

// ---- Halloween (holiday/halloween.dm) ----
export class TreatBag extends Storage {
  override type = "/obj/item/storage/spooky";
  override initialize() {
    super.initialize();
    for (let i = 0; i < 6; i++) world.spawn(pick(["/obj/item/reagent_containers/food/snacks/sugarcookie/spookyskull", "/obj/item/reagent_containers/food/snacks/sugarcookie/spookycoffin", "/obj/item/reagent_containers/food/snacks/candy_corn", "/obj/item/reagent_containers/food/snacks/candy", "/obj/item/reagent_containers/food/snacks/candiedapple", "/obj/item/reagent_containers/food/snacks/chocolatebar", "/obj/item/organ/brain"]), this); // OH GOD THIS ISN'T CANDY!
  }
}
class SpookyEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spooky";
  override start() {
    for (const H of [...world.mobs]) {
      if (!(H instanceof Human)) continue;
      const b = H.contents.find((c) => c.isType("/obj/item/storage/backpack"));
      if (b) world.spawn("/obj/item/storage/spooky", b);
    }
    for (const Ian of [...world.mobs]) if (Ian instanceof Corgi && Ian.isType("/mob/living/simple_animal/pet/dog/corgi/Ian")) Ian.placeOnHead(world.spawn<Item>("/obj/item/bedsheet", Ian), null);
    for (const Poly of [...world.mobs]) {
      if (!Poly.isType("/mob/living/simple_animal/parrot/Poly")) continue;
      world.spawn("/mob/living/simple_animal/parrot/Poly/ghost", Poly.loc);
      Poly.qdel();
    }
  }
  override announce() {
    priorityAnnounce(pick(["RATTLE ME BONES!", "THE RIDE NEVER ENDS!", "A SKELETON POPS OUT!", "SPOOKY SCARY SKELETONS!", "CREWMEMBERS BEWARE, YOU'RE IN FOR A SCARE!"]), "THE CALL IS COMING FROM INSIDE THE HOUSE", "sound/ai/attention");
  }
}
registerEvent({ id: "holiday_spooky", name: "2 SPOOKY! (Halloween)", path: "/datum/round_event_control/spooky", fallbackWeight: -1, holiday: HALLOWEEN, event: SpookyEvent });

// ---- a visit by Santa (xmas.dm, antagonists/santa) ----
export class SantaDatum extends AntagDatum {
  override type = "/datum/antagonist/santa";
  override showNameInCheckAntagonists = true;
  override name = "Santa";
  override roleColor = "#cc0000";
  override onGain() {
    super.onGain();
    // give_equipment()
    const h = this.body;
    if (h instanceof Human) equipOutfit(h, "/datum/outfit/santa");
    if (h) mindAddSpell(h, createSpell("/obj/effect/proc_holder/spell/targeted/area_teleport/teleport/santa"));
    // give_objective()
    const objective = new CustomObjective(this.owner, "Bring joy and presents to the station!");
    // Let's cut our santas some slack
    objective.completed = true;
    this.objectives.push(objective);
    // ADD_TRAIT(owner, ...): the mind holds them, where the presents and the bag never look
    this.owner?.traits.add(Trait.CannotOpenPresents);
    this.owner?.traits.add(Trait.PresentVision);
  }
  override greet() {
    this.body?.toChat("<span class='boldannounce'>You are Santa! Your objective is to bring joy to the people on this station. You have a magical bag, which generates presents as long as you have it! You can examine the presents to take a peek inside, to make sure that you give the right gift to the right person.</span>");
  }
}
class SantaEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/santa";
  /** Who is our santa? */
  santa: Human | null = null;
  override announce() {
    priorityAnnounce("Santa is coming to town!", "Unknown Transmission", "sound/ai/attention");
  }
  override start() {
    void this.findSanta();
  }
  private async findSanta() {
    const candidates = await pollGhostCandidates("Santa is coming to town! Do you want to be Santa?", null, null, 15);
    const starts = landmarks("/obj/effect/landmark/blobstart");
    if (!candidates.length || !starts.length) return;
    const C = pick(candidates);
    this.santa = world.spawn<Human>("/mob/living/carbon/human", pick(starts).loc);
    C.setMob(this.santa);
    mindOf(this.santa).addAntagDatum(new SantaDatum());
  }
}
registerEvent({ id: "holiday_santa", name: "Visit by Santa", path: "/datum/round_event_control/santa", fallbackWeight: 20, holiday: CHRISTMAS, event: SantaEvent });


registerType("/obj/effect/spawner/xmastree", XmasTreeSpawner);
registerType("/obj/effect/spawner/xmastree/rdrod", FestivusPoleSpawner);
registerType("/obj/item/a_gift", Gift);
registerType("/obj/item/a_gift/anything", AnythingGift);
registerType("/obj/item/storage/backpack/santabag", SantaBag);
registerType("/obj/item/toy/xmas_cracker", XmasCracker);
registerType("/obj/item/valentine", Valentine);
registerType("/obj/item/reagent_containers/food/snacks/candyheart", CandyHeart);
registerType("/obj/item/storage/spooky", TreatBag);
registerAntag(Heartbreaker, SantaDatum);
// The traitor panel's prototype: DM makes it with a bare new, so without the constructor's argument
registerAntagPrototype(() => new ValentineDatum(null as never));

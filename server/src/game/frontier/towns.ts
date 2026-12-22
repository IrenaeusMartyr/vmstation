// Towns (a departure, docs/2026-12-21-frontier.md): what the Free Colonies came for. A bell is hung near a marker they
// hold, and that is a town, with nobody in it. Houses come down as crates and unfold; sleepers come down in the pods they
// have slept forty years in, and are woken where there is a bed for them. Then they live there. Farmers dig plots and
// fill the larder, builders put up lamps and benches, a nurse treats whoever is hurt, the watch walks the bounds, and all
// of them eat, want a fire, want water, and notice when there isn't any. A town that is looked after is worth more
// influence with every soul in it, and grows from a camp to a hamlet, a village and a town.
//
// Everything it needs can be carried down by two people and a lander. What it needs after that is somebody to look in.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { defineType } from "../../engine/typetree";
import { world, type MapAtom, type MapJson } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { airOf } from "../atmos/air";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import { Structure } from "../objects/structures";
import { sectorOfLevel } from "../overmap/overmap";
import { openUI, type UIHost } from "../ui";
import { pick, prob, rand, shuffle } from "../util";
import { FACTIONS, factionOfMob, type FactionId } from "./factions";
import { Worker } from "./hands";
import { addCredits, addInfluence, tally, tellFaction, tellReach } from "./influence";
import { science } from "./lab";
import { allMarkers, stores, type SurveyMarker } from "./markers";
import { HAND } from "./rivals";
import { Sentry } from "./sentry";
import { SLEEPERS, TOWN_TRADES, type Sleeper, type TradeId } from "./town_people";

const ICON = "icons/vm/space/town";
const TALL = "icons/vm/space/town_tall";
const PEOPLE_ICON = "icons/vm/space/town_people";
export const BELL_ITEM = "/obj/item/town_bell";
export const BELL = "/obj/structure/town_bell";
export const TOWN_KIT = "/obj/item/town_kit";
export const TOWN_STORE = "/obj/structure/town_store";
export const TOWN_PLOT = "/obj/structure/town_plot";
export const SLEEPER_POD = "/obj/structure/sleeper_pod";
export const TOWN_DECOR = "/obj/structure/town_decor";
export const TOWNSFOLK = `${HAND}/townsfolk`;
const TOWN_AREA = "/area/frontier_town";

/** Paces from the bell that are still the town, and how near a marker the bell has to hang */
export const BOUNDS = 14;
const NEAR_MARKER = 12;
const OWNER: FactionId = "settlers";
/** Deciseconds each of them goes between one meal and the next */
const MEAL = 3000;
/** Minutes a full unit of fuel keeps the fire in */
const FIRE = 1;
const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

export const STAGES = [
  { name: "Founded", people: 0, pays: 0, text: "" },
  { name: "Camp", people: 1, pays: 10, text: "somebody is asleep in it" },
  { name: "Hamlet", people: 4, pays: 20, text: "four people, a full larder, water and a fire" },
  { name: "Village", people: 8, pays: 35, text: "eight people, a medicine chest and four trades among them, in good heart" },
  { name: "Town", people: 12, pays: 60, text: "twelve people, six trades, somebody on watch, and nothing wanting" },
] as const;

// ---- types ----
defineType(TOWN_AREA, "/area", { name: "Town", iconState: "away", hasGravity: 1, outdoors: false, requiresPower: false, powerEnviron: true, powerEquip: true, powerLight: true, dynamicLighting: 1, validTerritory: false, ambientsounds: ["sound/effects/comfyfire.ogg", "sound/ambience/ambinice.ogg"] });
defineType(BELL, "/obj/structure", { name: "town bell", desc: "Cast before anybody knew the name of the place it would hang in. There is a blank left on it for that.", icon: TALL, iconState: "bell", anchored: true, density: true, layer: 4.2, maxIntegrity: 500, resistanceFlags: 0x2 | 0x20 });
defineType(BELL_ITEM, "/obj/item", { name: "bell in a quilt", desc: "It is heavier than it looks, and it looks heavy. The quilt has a square from every family on the ring. Hang it near a marker we hold, and wherever that is, is a town.", icon: ICON, iconState: "bell_quilt", itemState: "toolbox_blue", wClass: 4, throwRange: 1, throwforce: 15, force: 10 });
type StoreId = "larder" | "hearth" | "physic";
const STORES: Record<StoreId, { name: string; desc: string; holds: number; begins: number; unit: string; takes: string }> = {
  larder: { name: "larder", desc: "Mesh doors, for the flies the planet may turn out to have. Food goes in it and the town eats out of it.", holds: 120, begins: 24, unit: "meals", takes: "Any food will do. They aren't proud." },
  hearth: { name: "public hearth", desc: "An iron stove with four sides, so that nobody has to sit at the back.", holds: 180, begins: 60, unit: "minutes of fire", takes: "It burns planks, logs, coal and solid plasma." },
  physic: { name: "medicine chest", desc: "On legs, so that you don't have to bend when you need it most.", holds: 40, begins: 10, unit: "doses", takes: "Gauze, ointment, pills, patches, injectors, or a whole first aid kit." },
};
defineType(TOWN_STORE, "/obj/structure", { name: "stores" });
for (const [k, K] of Object.entries(STORES)) defineType(`${TOWN_STORE}/${k}`, TOWN_STORE, { name: K.name, desc: K.desc, icon: ICON, iconState: k, anchored: true, density: true, maxIntegrity: 200, layer: 2.9 });
defineType(TOWN_PLOT, "/obj/structure", { name: "plot", desc: "Dug, raked, and spoken to.", icon: ICON, iconState: "plot_0", anchored: true, density: false, layer: 2.4, maxIntegrity: 40 });
defineType(SLEEPER_POD, "/obj/structure", { name: "travelling pod", desc: "A cryogenic pod on little wheels. It will go anywhere it is pulled.", icon: TALL, iconState: "pod_closed", anchored: false, density: true, maxIntegrity: 300, layer: 3.2 });
const DECOR: Record<string, { name: string; desc: string; tall?: boolean; light?: boolean; dense?: boolean }> = {
  lamppost: { name: "lamp post", desc: "Somebody lights it, and somebody puts it out. It's a job, and people want it.", tall: true, light: true, dense: true },
  bench: { name: "bench", desc: "It faces the best view. There was an argument about which that was." },
  flowers: { name: "flower bed", desc: "Seeds from forty years ago, and one weed that was here already and has been allowed to stay." },
  line: { name: "washing line", desc: "It's how you can tell people live somewhere." },
  signpost: { name: "signpost", desc: "Five fingers. Four of them say how far it is to places you can't walk to." },
  trough: { name: "trough", desc: "For horses. There are no horses. There is a list of people who would like one.", dense: true },
  scarecrow: { name: "scarecrow", desc: "Nobody knows what it has to scare yet, so it has been given a general sort of expression.", dense: true },
  beehive: { name: "beehive", desc: "They have been told the news.", dense: true },
  woodpile: { name: "woodpile", desc: "Stacked by somebody who minds how a thing is stacked.", dense: true },
  cartwheel: { name: "cartwheel", desc: "There was a cart. It got as far as here." },
  maypole: { name: "maypole", desc: "It isn't May. It may never be May here. They have decided not to mind.", tall: true, dense: true },
  butt: { name: "water butt", desc: "Rain off the roof, or whatever falls here instead, let stand and strained twice.", dense: true },
  workbench: { name: "tinker's bench", desc: "Four clocks on it, and four different times.", dense: true },
  blackboard: { name: "blackboard", desc: "Today's bird is on it. Underneath, in another hand: NOT A REAL BIRD.", dense: true },
};
defineType(TOWN_DECOR, "/obj/structure", { name: "handiwork" });
for (const [k, K] of Object.entries(DECOR)) defineType(`${TOWN_DECOR}/${k}`, TOWN_DECOR, { name: K.name, desc: K.desc, icon: K.tall ? TALL : ICON, iconState: k, anchored: true, density: !!K.dense, maxIntegrity: 80, layer: K.dense ? 3 : 2.7, ...(K.light ? { lightRange: 5, lightPower: 0.8, lightColor: "#ffc46b" } : {}) });
/** What a builder puts up of their own accord */
const HANDIWORK = ["lamppost", "bench", "flowers", "line", "signpost", "trough", "scarecrow", "beehive", "woodpile", "cartwheel", "lamppost", "flowers", "bench", "maypole"];

// ---- the kits ----
const at = (type: string, vars: Record<string, unknown> = {}): MapAtom => ({ type, vars });
const FLOOR = "/turf/open/floor/wood";
const inside = (...objs: (string | MapAtom)[]): MapAtom[] => [...objs.map((x) => (typeof x === "string" ? at(x) : x)), at(FLOOR), at(TOWN_AREA)];
const BULB = (dir: number) => at("/obj/machinery/light/small", { dir });
const KEYS: Record<string, MapAtom[]> = {
  ".": inside(),
  "#": [at("/turf/closed/wall/mineral/wood/nonmetal"), at(TOWN_AREA)],
  W: inside("/obj/effect/spawner/structure/window"),
  D: inside("/obj/structure/mineral_door/wood", "/obj/structure/fans/tiny"),
  r: [at("/turf/open/floor/carpet/green"), at(TOWN_AREA)],
  b: inside("/obj/structure/bed", "/obj/item/bedsheet/patriot"),
  B: inside("/obj/structure/bed", "/obj/item/bedsheet/green"),
  T: inside("/obj/structure/table/wood", "/obj/item/flashlight/lamp", BULB(1)),
  t: inside("/obj/structure/table/wood", "/obj/item/reagent_containers/food/drinks/mug"),
  d: inside("/obj/structure/dresser"),
  c: inside("/obj/structure/chair/wood"),
  C: inside(at("/obj/structure/chair/wood", { dir: 1 })),
  k: inside("/obj/structure/closet/cabinet"),
  s: inside("/obj/structure/bookcase"),
  H: inside(`${TOWN_STORE}/hearth`),
  L: inside(`${TOWN_STORE}/larder`),
  M: inside(`${TOWN_STORE}/physic`, BULB(1)),
  w: inside(`${TOWN_DECOR}/butt`),
  j: inside(`${TOWN_DECOR}/workbench`, BULB(1)),
  J: inside(`${TOWN_DECOR}/blackboard`),
  l: inside(BULB(1)),
  n: inside(at("/obj/structure/bed/roller"), BULB(1)),
  S: inside(at("/obj/structure/sink", { dir: 1 })),
  g: inside("/obj/structure/rack", "/obj/item/storage/toolbox/mechanical", "/obj/item/shovel/spade", "/obj/item/stack/sheet/mineral/wood/twenty"),
  G: inside("/obj/structure/rack", "/obj/item/storage/box/lights/mixed", "/obj/item/extinguisher"),
  o: inside("/obj/structure/reagent_dispensers/beerkeg"),
};
type KitId = "house" | "hall" | "works" | "physic";
const KITS: Record<KitId, { name: string; does: string; rows: string[] }> = {
  house: { name: "crated house", does: "a house with beds for four", rows: ["#W#W#W#", "#bdTdB#", "#..r..#", "#B.r.b#", "#k...t#", "###D###"] },
  hall: { name: "crated hall", does: "a hall, with the public hearth, the larder and a barrel of water", rows: ["#W#W#W#", "#LwTSo#", "#.ttt.#", "W.CCC.W", "#..H..#", "###D###"] },
  works: { name: "crated workshop", does: "a workshop, a schoolroom and a store", rows: ["#W###W#", "#j.g.J#", "#.....#", "W.t.tcW", "#s.GcC#", "###D###"] },
  physic: { name: "crated infirmary", does: "an infirmary with the medicine chest and two beds", rows: ["#W#W#", "#M.n#", "#S.n#", "#t.k#", "##D##"] },
};
defineType(TOWN_KIT, "/obj/item", { name: "crated house", desc: "", icon: ICON, iconState: "kit_house", itemState: "toolbox_yellow", wClass: 4, throwRange: 1, throwforce: 12, force: 8, attackVerb: ["housed"] });
for (const [k, K] of Object.entries(KITS)) defineType(`${TOWN_KIT}/${k}`, TOWN_KIT, { name: K.name, desc: `It unfolds into ${K.does}. ${K.rows[0].length} paces by ${K.rows.length}, with you in the doorway. It turns itself about to fit the ground. Stand where the door should be, in a town, and use it in your hand.`, iconState: `kit_${k}` });
/** A house goes up with its door to the south, or turned about with it to the north */
const kitRows = (id: KitId, turned: boolean) => (turned ? [...KITS[id].rows].reverse() : KITS[id].rows);
const kitMap = (id: KitId, turned: boolean): MapJson => {
  const { name } = KITS[id];
  const rows = kitRows(id, turned);
  return { name, size: [rows[0].length, rows.length, 1], keys: KEYS, levels: [rows.map((r) => [...r].join(" "))] };
};

// ---- the people ----
defineType(TOWNSFOLK, HAND, { name: "townsperson", desc: "", icon: PEOPLE_ICON, iconState: "wenna", iconLiving: "wenna", iconDead: "wenna_dead", faction: ["settlers"], health: 80, maxHealth: 80, turnsPerMove: 7, environmentSmash: 0, density: false, attacktext: "swats", meleeDamageLower: 4, meleeDamageUpper: 8 });
const GUN = { ranged: 1, retreatDistance: null, minimumDistance: 3, rangedCooldownTime: 24, casingtype: { $type: "/obj/item/ammo_casing/shotgun/buckshot" }, projectilesound: "sound/weapons/gunshot.ogg", health: 120, maxHealth: 120 };
for (const S of SLEEPERS) defineType(`${TOWNSFOLK}/${S.id}`, TOWNSFOLK, { name: S.name, desc: S.about, iconState: S.id, iconLiving: S.id, iconDead: `${S.id}_dead`, ...(S.trade === "watch" ? GUN : {}) });
export const sleeperBy = (id: string) => SLEEPERS.find((S) => S.id === id) ?? null;

export class Townsperson extends Worker {
  override type = TOWNSFOLK;
  override doing = "Getting used to it";
  who: Sleeper = SLEEPERS[0];
  town: TownBell | null = null;
  trade: TradeId = "farmer";
  /** world.time of the next meal */
  nextMeal = 0;
  hungry = false;
  ill = false;
  private nextTask = 0;
  override get side(): FactionId {
    return OWNER;
  }
  /** Quickest at what they came to do, and happier people are quicker */
  override get pace() {
    return (this.trade === this.who.trade ? 1 : 0.55) * (0.5 + (this.town?.heart ?? 50) / 100) * (this.hungry || this.ill ? 0.5 : 1);
  }
  protected override get fighting() {
    return !!this.target && this.onWatch;
  }
  /** Among themselves they mostly talk as they do at home */
  override line(from: string[], odds = 100) {
    const H = this.getLanguageHolder();
    H.grantLanguage("furrow");
    H.selectedDefaultLanguage = prob(60) ? "furrow" : null;
    super.line(from, odds);
    H.selectedDefaultLanguage = null;
  }
  /** Only those who have been given a gun and know which end is which */
  get onWatch() {
    return this.trade === "watch" && this.who.trade === "watch";
  }
  override handleAutomatedAction(): unknown {
    return this.onWatch ? super.handleAutomatedAction() : undefined;
  }
  override handleAutomatedMovement(): unknown {
    if (this.way.length || this.job || this.target || this.town?.alarm || !prob(20)) return undefined;
    const T = this.getTurf()?.getStep(pick([1, 2, 4, 8]));
    if (T && walkable(T) && this.town && cheb(T, this.town) <= BOUNDS) this.stepTo(T);
    return true;
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!this.stat) out.push(`${e(TOWN_TRADES[this.trade].name)} of <b>${e(this.town?.townName ?? "nowhere yet")}</b>. ${e(this.doing)}.${this.hungry ? " <span class='warning'>They look hungry.</span>" : ""}${this.ill ? " <span class='warning'>They don't look at all well.</span>" : ""}`);
    return out;
  }
  override attackHand(user: Mob) {
    if (this.stat || !(user instanceof Living) || user.intent !== Intent.Help) return super.attackHand(user);
    this.line(this.town && this.town.heart < 30 ? GRUMBLES : this.who.lines);
    return true;
  }
  override death(gibbed = false) {
    const was = this.stat;
    const out = super.death(gibbed);
    if (was !== Stat.Dead) this.town?.lost(this);
    return out;
  }

  /** Every two seconds */
  duty() {
    const B = this.town;
    if (!B || this.stat || this.destroyed || !this.loc?.isTurf()) return;
    this.eat(B);
    if (this.atIt() || this.fighting) return;
    if (B.alarm && !this.onWatch) {
      // Indoors, and away from the windows
      const bed = B.beds()[B.folk().indexOf(this) % Math.max(1, B.beds().length)];
      this.doing = "Keeping indoors";
      if (bed) this.reach(bed);
      return this.walkOn();
    }
    if (world.time >= this.nextTask) {
      const busy = this[this.trade](B);
      if (!busy) {
        this.nextTask = world.time + 100;
        this.doing = "At a loose end";
        this.line(this.who.lines, 3);
      }
    }
    if (cheb(this, B) > BOUNDS + 4 && !this.way.length) this.reach(B, 4);
    this.walkOn();
  }
  private eat(B: TownBell) {
    if (world.time < this.nextMeal) return;
    this.nextMeal = world.time + MEAL * (0.9 + Math.random() * 0.2);
    const cooks = B.folk().some((P) => P.trade === "cook");
    const was = this.hungry;
    this.hungry = !B.take("larder", cooks ? 2 / 3 : 1);
    if (this.hungry && !was) this.line(["There's nothing in the larder.", "I'll just have some water, then.", "Is it supper? It can't be. There isn't any."]);
    if (this.hungry) this.adjustHealth(4);
  }

  // ---- what each of them does. False when there is nothing to be done ----
  farmer(B: TownBell): boolean {
    const mine = B.plots();
    const farmers = B.folk().filter((P) => P.trade === "farmer").length;
    const P = mine.filter((x) => x.wants && this.near(x)).sort((a, b) => cheb(this, a) - cheb(this, b))[0];
    if (P) {
      const ripe = P.stage === 3;
      this.doing = ripe ? "Bringing in the crop" : "Weeding";
      if (this.reach(P)) this.work(ripe ? 6 : 4, this.doing, () => {
        if (P.destroyed) return;
        if (ripe) {
          P.stage = 0;
          B.put("larder", CROP);
          this.line(this.who.lines, 15);
        } else P.stage++;
        P.nextAt = world.time + GROWS;
        P.updateIcon();
      });
      return true;
    }
    if (mine.length < Math.min(farmers * 3, 12)) {
      const T = B.ground(3, 11);
      if (!T) return false;
      this.doing = "Digging a plot";
      if (this.reach(T)) this.dig(B, T);
      else this.site = T;
      return true;
    }
    return false;
  }
  private site: Turf | null = null;
  private dig(B: TownBell, T: Turf) {
    this.playSound("sound/effects/shovel_dig.ogg", 40, true);
    this.work(10, "Digging a plot", () => {
      if (!B.destroyed && clearGround(T)) world.spawn<TownPlot>(TOWN_PLOT, T).nextAt = world.time + GROWS;
    });
  }
  builder(B: TownBell): boolean {
    const hurt = B.things().filter((A) => A instanceof Structure && A.objIntegrity < A.maxIntegrity * 0.95 && this.near(A))[0] as Structure | undefined;
    if (hurt) {
      this.doing = `Mending ${hurt.name}`;
      if (this.reach(hurt)) this.work(8, this.doing, () => void (hurt.objIntegrity = Math.min(hurt.maxIntegrity, hurt.objIntegrity + hurt.maxIntegrity * 0.5)));
      return true;
    }
    if (B.decor().length >= Math.min(22, 4 + B.folk().length * 2)) return false;
    const T = this.site && clearGround(this.site) ? this.site : B.ground(2, 10);
    if (!T) return false;
    this.site = T;
    this.doing = "Building something";
    if (this.reach(T)) {
      this.playSound("sound/items/ratchet.ogg", 40, true);
      this.site = null;
      this.work(15, "Building something", () => {
        if (!clearGround(T)) return;
        const have = B.decor().map((A) => A.iconState);
        const kind = shuffle([...HANDIWORK]).sort((a, b) => have.filter((x) => x === a).length - have.filter((x) => x === b).length)[0];
        world.spawn(`${TOWN_DECOR}/${kind}`, T);
        this.line(this.who.lines, 40);
        this.nextTask = world.time + 700;
      });
    }
    return true;
  }
  cook(B: TownBell): boolean {
    const L = B.store("larder");
    if (!L) return false;
    this.doing = L.stock >= 1 ? "Making something out of it" : "Looking at an empty larder";
    if (this.reach(L)) {
      this.nextTask = world.time + 250;
      this.line(this.who.lines, 12);
    }
    return true;
  }
  nurse(B: TownBell): boolean {
    const hurt = [...world.instancesOf(Living)].filter((M) => !M.destroyed && M.z === B.z && M.loc?.isTurf() && cheb(M, B) <= BOUNDS && M.stat !== Stat.Dead && (M instanceof Townsperson ? M.ill || M.health < M.maxHealth * 0.8 : factionOfMob(M) === OWNER && M.health < M.maxHealth * 0.85) && this.near(M)).sort((a, b) => a.health / a.maxHealth - b.health / b.maxHealth)[0];
    if (!hurt || !(B.store("physic")?.stock ?? 0)) return false;
    this.doing = `Seeing to ${hurt.name}`;
    if (this.reach(hurt)) this.work(5, this.doing, () => {
      if (hurt.destroyed || hurt.stat === Stat.Dead || cheb(hurt, this) > 2 || !B.take("physic", 1)) return;
      if (hurt instanceof Townsperson) {
        hurt.ill = false;
        hurt.adjustHealth(-40);
      } else {
        hurt.adjustBruteLoss(-15);
        hurt.adjustFireLoss(-15);
        hurt.adjustToxLoss(-8);
      }
      this.visibleMessage(`<span class='notice'>${e(this.name)} sees to ${e(hurt.name)}.</span>`);
      this.line(this.who.lines, 40);
    });
    return true;
  }
  private round = 0;
  watch(B: TownBell): boolean {
    // Round the bounds, a corner at a time
    const [dx, dy] = [[1, 1], [1, -1], [-1, -1], [-1, 1]][this.round % 4];
    const r = B.alarm ? 5 : 10;
    const T = world.turfAt(B.x + dx * r, B.y + dy * r, B.z);
    this.doing = B.alarm ? "Standing to" : "Walking the bounds";
    if (!T || this.reach(T, 3) || !this.way.length) {
      this.round++;
      this.nextTask = world.time + 40;
      this.line(this.who.lines, 4);
    }
    return true;
  }
  miner(B: TownBell): boolean {
    this.doing = "Down a hole";
    const T = this.site && cheb(this.site, B) <= BOUNDS ? this.site : (this.site = B.ground(8, 13));
    if (!T || !this.reach(T, 1)) return !!T;
    this.playSound("sound/effects/picaxe1.ogg", 30, true);
    this.work(20, "Down a hole", () => {
      B.ore += 0.07;
      if (B.ore >= 1 && B.live) {
        B.ore--;
        stores[OWNER].ore++;
        this.line(["That's a crate's worth. Somebody want to come and get it?", ...this.who.lines]);
      }
    });
    return true;
  }
  tinker(B: TownBell): boolean {
    const W = B.things().find((A) => A.type === `${TOWN_DECOR}/workbench` && this.near(A));
    this.doing = W ? "At the bench" : "In want of a bench";
    if (!W) return false;
    if (this.reach(W as Structure)) this.work(20, "At the bench", () => {
      if (B.live) addCredits(OWNER, 12);
      this.line(this.who.lines, 8);
    });
    return true;
  }
  teacher(B: TownBell): boolean {
    const W = B.things().find((A) => A.type === `${TOWN_DECOR}/blackboard` && this.near(A));
    this.doing = W ? "Keeping school" : "In want of a blackboard";
    if (!W) return false;
    if (this.reach(W as Structure)) this.work(25, "Keeping school", () => {
      science[OWNER].data += 0.5;
      this.line(this.who.lines, 15);
    });
    return true;
  }
  fiddler(B: TownBell): boolean {
    this.doing = "Playing for the green";
    if (this.reach(B, 2)) {
      this.work(12, this.doing, () => this.line(this.who.lines, 15));
      if (prob(35)) this.playSound(`sound/instruments/violin/${pick(["Cn4", "En4", "Gn4", "An4", "Cn5"])}.ogg`, 25);
    }
    return true;
  }
}
registerType(TOWNSFOLK, Townsperson);
const GRUMBLES = ["I was warmer frozen.", "They said there'd be a town.", "I'm not complaining. I'm just saying it out loud.", "Forty years I waited for this."];
/** What a plot gives, and the deciseconds between one stage and the next */
const CROP = 3;
const GROWS = 750;

const walkable = (T: Turf, except?: Atom) => T.isType("/turf/open") && !["space", "lava", "water", "chasm", "openspace"].some((t) => T.isType(`/turf/open/${t}`)) && !T.isBlocked(except);
const clearGround = (T: Turf | null): T is Turf => !!T && walkable(T) && T.area.outdoors && !T.contents.some((A) => A.isType("/obj/structure") || A.isType("/obj/machinery"));
/** Whether somebody could sleep there with no mask on */
export function breathable(T: Turf | null): boolean {
  const air = T && airOf(T);
  return !!air && air.get("o2") >= 5 && air.get("plasma") < 1 && air.get("co2") < 5;
}

export class TownPlot extends Structure {
  override type = TOWN_PLOT;
  stage = 0;
  /** world.time from which it wants somebody */
  nextAt = 0;
  get wants() {
    return world.time >= this.nextAt;
  }
  override updateIcon() {
    this.iconState = `plot_${this.stage}`;
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), this.stage === 3 ? "It's ready to come in." : this.wants ? "It could do with weeding." : "It's coming along."];
  }
  /** Anybody may lend a hand */
  override attackHand(user: Mob): boolean {
    const B = townAt(this);
    if (!(user instanceof Living) || !B || factionOfMob(user) !== OWNER || !this.wants) return super.attackHand(user);
    void user.doAfter(30, this).then((ok) => {
      if (!ok || this.destroyed || !this.wants) return;
      if (this.stage === 3) {
        this.stage = 0;
        B.put("larder", CROP + 1);
        user.toChat("<span class='notice'>You bring in the crop, and it goes to the larder.</span>");
      } else this.stage++;
      this.nextAt = world.time + GROWS;
      this.updateIcon();
    });
    return true;
  }
}
registerType(TOWN_PLOT, TownPlot);

/** The larder, the hearth and the chest: what a town lives out of */
export class TownStore extends Structure {
  override type = TOWN_STORE;
  stock = 0;
  get kind(): StoreId {
    return this.type.split("/").pop() as StoreId;
  }
  override initialize() {
    super.initialize();
    this.stock = STORES[this.kind].begins;
    this.updateIcon();
  }
  override updateIcon() {
    const k = this.kind;
    this.iconState = this.stock >= 1 ? `${k}_${k === "hearth" ? "lit" : "full"}` : k;
    if (k === "hearth") {
      this.lightColor = "#ff9a4a";
      this.lightRange = this.stock >= 1 ? 6 : 0;
    }
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const K = STORES[this.kind];
    return [...super.examine(user), `There ${this.stock >= 1 && this.stock < 2 ? "is" : "are"} <b>${Math.floor(this.stock)}</b> ${K.unit} in it, of ${K.holds}. ${K.takes}`];
  }
  add(n: number) {
    const was = this.stock >= 1;
    this.stock = Math.max(0, Math.min(STORES[this.kind].holds, this.stock + n));
    if (was !== this.stock >= 1) this.updateIcon();
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (user.intent === Intent.Harm) return super.attackBy(item, user, params);
    // A bag or a kit is emptied into it
    const inIt = item.contents.filter((x): x is Item => x instanceof Item && worth(this.kind, x) > 0);
    const things = worth(this.kind, item) > 0 ? [item] : inIt;
    if (!things.length) return super.attackBy(item, user, params);
    let got = 0;
    for (const x of things) {
      if (this.stock >= STORES[this.kind].holds) break;
      const each = worth(this.kind, x);
      const pile = x as Item & { amount?: number; use?(n: number): boolean };
      const n = typeof pile.amount === "number" && "use" in pile ? Math.min(pile.amount, Math.ceil((STORES[this.kind].holds - this.stock) / each)) : 1;
      this.add(each * n);
      got += each * n;
      if (typeof pile.amount === "number" && "use" in pile) pile.use!(n);
      else x.qdel();
    }
    if (!got) return user.toChat(`<span class='notice'>${e(this.name)} is full.</span>`), true;
    this.playSound(this.kind === "hearth" ? "sound/effects/woodhit.ogg" : "sound/items/deconstruct.ogg", 40, true);
    user.toChat(`<span class='notice'>That makes ${Math.floor(this.stock)} ${STORES[this.kind].unit}.</span>`);
    return true;
  }
}
for (const k of Object.keys(STORES)) registerType(`${TOWN_STORE}/${k}`, TownStore);
/** What a thing is worth to a store, each; nothing if it doesn't belong in it */
function worth(kind: StoreId, x: Item): number {
  if (kind === "larder") {
    if (!x.isType("/obj/item/reagent_containers/food/snacks")) return 0;
    const n = (x as Item & { reagents?: { totalVolume: number } }).reagents?.totalVolume ?? 5;
    return Math.max(1, Math.round(n / 6));
  }
  if (kind === "hearth") return x.isType("/obj/item/stack/sheet/mineral/wood") ? 1 : x.isType("/obj/item/stack/sheet/mineral/plasma") ? 8 : x.isType("/obj/item/stack/ore/plasma") ? 6 : x.isType("/obj/item/stack/sheet/mineral/coal") ? 4 : x.isType("/obj/item/grown/log") ? 6 : 0;
  return x.isType("/obj/item/stack/medical") ? 1 : x.isType("/obj/item/reagent_containers/pill") || x.isType("/obj/item/reagent_containers/hypospray") || x.isType("/obj/item/reagent_containers/medspray") ? 2 : 0;
}

// ---- the bell ----
interface Need { id: string; name: string; ok: boolean; text: string }
export class TownBell extends Structure implements UIHost {
  override type = BELL;
  uiKind = "ship_town";
  uiSize: [number, number] = [660, 640];
  townName = "Somewhere";
  marker: SurveyMarker | null = null;
  /** How they are taking it, from 0 to 100 */
  heart = 60;
  stage = 0;
  alarm = false;
  ore = 0;
  /** Seconds of a town with nothing in its favour */
  private low = 0;
  private nextIll = 0;
  private rung = 0;
  born: string | null = null;
  private busy = false;

  /** Its flag is up: a town under somebody else's pays nobody */
  get live() {
    return !!this.marker && this.marker.holder === OWNER;
  }
  folk(): Townsperson[] {
    return [...world.instancesOf(Townsperson)].filter((P) => P.town === this && !P.destroyed && P.stat !== Stat.Dead);
  }
  private seen: { at: number; list: Atom[] } | null = null;
  /** What stands in it. Looked over every few seconds, not every time somebody wonders */
  things(): Atom[] {
    if (!this.seen || world.time - this.seen.at >= 50 || world.time < this.seen.at) {
      const T = this.getTurf();
      this.seen = { at: world.time, list: T ? [...world.turfsInRange(T, BOUNDS)].flatMap((X) => X.contents).filter((A) => A.isType("/obj/structure") || A.isType("/obj/machinery")) : [] };
    }
    return this.seen.list.filter((A) => !A.destroyed && !!A.loc);
  }
  plots = () => this.things().filter((A): A is TownPlot => A instanceof TownPlot);
  decor = () => this.things().filter((A) => A.isType(TOWN_DECOR) && !["butt", "workbench", "blackboard"].includes(A.iconState));
  store = (k: StoreId): TownStore | null => (this.things().filter((A) => A instanceof TownStore && A.kind === k) as TownStore[]).sort((a, b) => b.stock - a.stock)[0] ?? null;
  /** Beds somebody could sleep in: under a roof, in air that can be breathed */
  beds = () => this.things().filter((A) => A.isType("/obj/structure/bed") && !A.isType("/obj/structure/bed/roller") && !A.getTurf()!.area.outdoors && breathable(A.getTurf())) as Structure[];
  take(k: StoreId, n: number): boolean {
    const S = this.store(k);
    if (!S || S.stock < n) return false;
    S.add(-n);
    return true;
  }
  put(k: StoreId, n: number) {
    this.store(k)?.add(n);
  }
  /** A clear tile of open ground between two distances of the bell, not right by a door */
  ground(from: number, to: number): Turf | null {
    for (let i = 0; i < 40; i++) {
      const T = world.turfAt(this.x + rand(-to, to), this.y + rand(-to, to), this.z);
      if (clearGround(T) && cheb(T, this) >= from && ![1, 2, 4, 8].some((d) => (T.getStep(d)?.contents ?? []).some((A) => A.isType("/obj/structure/mineral_door") || A.isType("/obj/structure/survey_marker")))) return T;
    }
    return null;
  }

  needs(): Need[] {
    const n = this.folk().length;
    const beds = this.beds().length;
    const roofless = this.things().some((A) => A.isType("/obj/structure/bed") && !A.isType("/obj/structure/bed/roller")) && !beds;
    const L = this.store("larder")?.stock ?? 0;
    const H = this.store("hearth")?.stock ?? 0;
    const M = this.store("physic")?.stock ?? 0;
    const T = this.getTurf()!;
    const water = this.things().some((A) => A.isType("/obj/structure/sink") || A.type === `${TOWN_DECOR}/butt` || A.isType("/obj/structure/reagent_dispensers/watertank")) || [...world.turfsInRange(T, BOUNDS)].some((X) => X.isType("/turf/open/water"));
    const watch = this.folk().filter((P) => P.trade === "watch").length;
    const guns = [...world.instancesOf(Sentry)].filter((S) => !S.destroyed && !S.wrecked && S.side === OWNER && S.z === this.z && cheb(S, this) <= BOUNDS).length;
    const eats = n * (this.folk().some((P) => P.trade === "cook") ? 2 / 3 : 1) * (600 / MEAL);
    return [
      { id: "beds", name: "Roofs", ok: beds >= n && beds > 0, text: roofless ? "The beds are in the open, or in air nobody can breathe." : `${beds} bed${beds === 1 ? "" : "s"} for ${n} of them. A crated house has four.` },
      { id: "food", name: "Food", ok: L >= Math.max(1, n), text: `${Math.floor(L)} meals in the larder${n && L >= 1 ? `, about ${Math.round(L / eats)} minutes` : ""}. Farmers fill it, and so does anybody with food to spare.` },
      { id: "water", name: "Water", ok: water, text: water ? "There is water." : "No water: a sink, a tank, a barrel or a stream." },
      { id: "fire", name: "A fire", ok: H >= 1, text: H >= 1 ? `The hearth is good for ${Math.floor(H)} minutes. Wood, coal or plasma.` : "The hearth is out. Wood, coal or plasma." },
      { id: "physic", name: "Medicine", ok: M >= 1, text: `${Math.floor(M)} doses in the chest${this.folk().some((P) => P.trade === "nurse") ? "" : ", and nobody to give them"}.` },
      { id: "watch", name: "A watch", ok: watch + guns > 0, text: `${watch} on watch, and ${guns} sentry gun${guns === 1 ? "" : "s"}.` },
    ];
  }
  private readonly weighs: Record<string, number> = { beds: 22, food: 28, water: 14, fire: 14, physic: 10, watch: 7 };
  trades = () => new Set(this.folk().map((P) => P.trade)).size;
  /** Which stage it has come to, by what is true of it now */
  private reached(): number {
    const n = this.folk().length;
    const N = Object.fromEntries(this.needs().map((x) => [x.id, x.ok]));
    if (n >= 12 && this.trades() >= 6 && Object.values(N).every(Boolean) && this.heart >= 60) return 4;
    if (n >= 8 && this.trades() >= 4 && N.physic && N.food && N.beds && this.heart >= 50) return 3;
    if (n >= 4 && N.food && N.water && N.fire && N.beds) return 2;
    return n >= 1 && N.beds ? 1 : 0;
  }

  /** Every two seconds */
  live2(seconds: number) {
    const folk = this.folk();
    this.store("hearth")?.add(folk.length ? -(seconds / 60) * FIRE : 0);
    for (const P of folk) P.duty();
    if (!folk.length) return;
    const N = this.needs();
    const want = N.reduce((n, x) => n + (x.ok ? this.weighs[x.id] : 0), 5) + (folk.some((P) => P.trade === "fiddler") ? 10 : 0) + Math.min(8, this.decor().length / 2) - (folk.filter((P) => P.hungry).length / folk.length) * 25;
    this.heart += Math.max(-0.25, Math.min(0.25, (Math.min(100, want) - this.heart) / 40)) * seconds;
    if (this.live && tally.open) addInfluence(OWNER, folk.length * 0.2 * (this.heart / 100) * (folk.some((P) => P.trade === "teacher") ? 1.25 : 1) * (seconds / 60), "towns");
    const S = this.reached();
    if (S > this.stage) this.grow(S);
    this.trouble(folk, seconds);
  }
  private grow(to: number) {
    for (let i = this.stage + 1; i <= to; i++) addInfluence(OWNER, STAGES[i].pays, "towns", `${this.townName} is a ${STAGES[i].name.toLowerCase()}.`);
    this.stage = to;
    const s = sectorOfLevel(this.z);
    this.toll(3);
    if (to >= 2) tellReach(`${this.townName} is a ${STAGES[to].name.toLowerCase()}`, `The Free Colonies have ${this.folk().length} people living at <b style='color:${FACTIONS[OWNER].color}'>${e(this.townName)}</b>${s ? `, ${e(s.name)}` : ""}. There is smoke from the chimney.`);
    log(LogCategory.Game, `frontier: ${this.townName} is a ${STAGES[to].name}`);
  }
  private trouble(folk: Townsperson[], seconds: number) {
    this.low = this.heart < 20 ? this.low + seconds : 0;
    if (this.low > 240) {
      // The least settled of them goes back to bed for another forty years, unless somebody asks again nicely
      this.low = 0;
      const P = pick(folk);
      const T = this.ground(1, 4);
      if (T) {
        world.spawn<SleeperPod>(SLEEPER_POD, T).fill(P.who.id);
        P.town = null;
        P.qdel();
        tellFaction(OWNER, `<b>${e(P.who.name)}</b> has had enough of ${e(this.townName)}, and has gone back to sleep in a pod by the bell.`, "sound/vm/space/marker_lost.ogg");
      }
    }
    if (!this.nextIll) this.nextIll = world.time + rand(3000, 6000);
    if (world.time >= this.nextIll) {
      this.nextIll = world.time + rand(3600, 7200);
      const P = pick(folk.filter((x) => !x.ill));
      if (P) {
        P.ill = true;
        P.adjustHealth(P.maxHealth * 0.35);
        P.line(["I don't feel right.", "It's the water. Or the beans.", "I'll just sit down for a minute."]);
        if (!folk.some((x) => x.trade === "nurse") || !(this.store("physic")?.stock ?? 0)) tellFaction(OWNER, `<b>${e(P.name)}</b> has been taken ill at ${e(this.townName)}, and it wants a nurse and something in the medicine chest.`);
      }
    }
    if (!this.born && this.stage >= 3 && this.heart >= 70 && prob(1)) {
      this.born = pick(["Dawn", "Clover", "Lantern", "Perry", "Juniper", "Tam", "Marigold", "Wick", "Linnet"]);
      addInfluence(OWNER, 15, "towns", `A child was born at ${this.townName}.`);
      tellReach(`A child is born at ${this.townName}`, `<b>${e(this.born)}</b>, the first person who was ever <i>from</i> here. Mother, child and the whole street are doing well.`);
      this.toll(9);
    }
  }
  lost(P: Townsperson) {
    this.heart = Math.max(0, this.heart - 15);
    tellFaction(OWNER, `<b style='color:#ff6060'>${e(P.who.name)} is dead</b>, at ${e(this.townName)}.`, "sound/vm/space/marker_lost.ogg");
  }
  toll(times = 1) {
    for (let i = 0; i < times; i++) this.addTimer(() => {
      this.playSound("sound/vm/space/town_bell.ogg", 70, false, 16);
      this.iconState = "bell_ring";
      super.updateIcon();
    }, 1 + i * 14);
    this.rung = world.time + times * 14 + 10;
    this.addTimer(() => {
      if (world.time < this.rung) return;
      this.iconState = "bell";
      super.updateIcon();
    }, times * 14 + 12);
  }
  override examine(user: Mob): string[] {
    const n = this.folk().length;
    return [...super.examine(user), `It says <b>${e(this.townName)}</b>. ${n ? `${n} ${n === 1 ? "person lives" : "people live"} here.` : "Nobody lives here yet. Bring a sleeper's pod within the bounds, once there is a bed, and wake them with an empty hand."}`];
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    if (factionOfMob(user) !== OWNER) {
      this.toll();
      user.toChat("<span class='notice'>You ring it. People look at you.</span>");
      return true;
    }
    return openUI(user, this);
  }
  uiTitle() {
    return this.townName;
  }
  uiData(_user: Mob): unknown {
    const folk = this.folk();
    const next = STAGES[this.stage + 1];
    return {
      color: FACTIONS[OWNER].color, name: this.townName, world: sectorOfLevel(this.z)?.name ?? "?", stage: this.stage, stages: STAGES.map((S) => S.name), next: next ? `${next.name}: ${next.text}` : null,
      live: this.live, marker: this.marker?.place ?? "?", heart: Math.round(this.heart), alarm: this.alarm, born: this.born,
      worth: +(folk.length * 0.2 * (this.heart / 100) * (folk.some((P) => P.trade === "teacher") ? 1.25 : 1)).toFixed(1),
      needs: this.needs(), trades: Object.entries(TOWN_TRADES).map(([id, X]) => ({ id, ...X, n: folk.filter((P) => P.trade === id).length })),
      folk: folk.map((P) => ({ id: P.id, icon: P.who.id, name: P.name, trade: P.trade, own: P.who.trade, doing: P.doing, health: Math.round((P.health / P.maxHealth) * 100), hungry: P.hungry, ill: P.ill })),
      pods: podsNear(this).length,
    };
  }
  async uiAct(user: Mob, action: string, p: Record<string, unknown>) {
    if (factionOfMob(user) !== OWNER) return false;
    switch (action) {
      case "ring":
        this.toll(2);
        tellFaction(OWNER, `The bell is ringing at <b>${e(this.townName)}</b>.`);
        return true;
      case "alarm":
        this.alarm = !this.alarm;
        this.toll(this.alarm ? 6 : 1);
        for (const P of this.folk()) P.drop();
        if (this.alarm) tellFaction(OWNER, `<b style='color:#ff6060'>The alarm bell is ringing at ${e(this.townName)}!</b>`, "sound/vm/space/marker_lost.ogg");
        return true;
      case "trade": {
        const P = this.folk().find((x) => x.id === Number(p.id));
        if (!P || !(String(p.trade) in TOWN_TRADES)) return false;
        P.trade = p.trade as TradeId;
        P.drop();
        P.line(P.trade === P.who.trade ? ["That's more like it."] : ["I can have a go.", "How hard can it be?", "I'll want showing. Once."]);
        return true;
      }
      case "name": {
        if (this.busy) return true;
        this.busy = true;
        const said = await prompts.text(user, "The bell", "What is this place called?", 30, this.townName);
        this.busy = false;
        if (said?.trim() && !this.destroyed && !user.stat) this.townName = said.trim().slice(0, 30);
        return true;
      }
    }
    return false;
  }
}
registerType(BELL, TownBell);
export const towns = (): TownBell[] => [...world.instancesOf(TownBell)].filter((B) => !B.destroyed && !!B.loc);
export const townAt = (A: { x: number; y: number; z: number }): TownBell | null => towns().find((B) => B.z === A.z && cheb(B, A) <= BOUNDS) ?? null;
export const townsfolk = () => towns().reduce((n, B) => n + B.folk().length, 0);
export const bestStage = () => Math.max(0, ...towns().map((B) => B.stage));

const NAMES = ["Clocksend", "Seedfall", "Harrow Green", "Last Gate", "Pappus Hill", "Goodenough", "New Thimble", "Kettle Rise", "Dandelion Clock", "Wake", "Long Supper", "Plenty"];
export class BellItem extends Item {
  override type = BELL_ITEM;
  private busy = false;
  override attackSelf(user: Mob): void {
    void this.hang(user);
  }
  /** Why not here, or the marker it would hang by */
  site(T: Turf | null, f: FactionId | null, user?: Mob): SurveyMarker | string {
    if (f !== OWNER) return "It isn't your bell to hang.";
    if (!T || !walkable(T, user) || !T.area.outdoors) return "It wants open ground, under the sky.";
    if (sectorOfLevel(T.z)?.kind !== "planet") return "It wants a world to hang on.";
    if (towns().some((B) => B.z === T.z && cheb(B, T) <= BOUNDS * 2 + 4)) return "There is a town here already. It has a bell.";
    const M = allMarkers().filter((m) => m.z === T.z && m.holder === OWNER && cheb(m, T) <= NEAR_MARKER).sort((a, b) => cheb(a, T) - cheb(b, T))[0];
    if (!M) return `It has to hang within ${NEAR_MARKER} paces of a marker with our flag in it.`;
    return roomFor("house", T) ? M : "There isn't room for one house here, never mind a town. Try another marker.";
  }
  private async hang(user: Mob) {
    if (!(user instanceof Living) || this.busy) return;
    const no = this.site(user.getTurf(), factionOfMob(user), user);
    if (typeof no === "string") return void user.toChat(`<span class='warning'>${no}</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unwraps a bell from a quilt and starts putting up a frame for it.</span>`, "<span class='notice'>You fold the quilt first. Then you start on the frame...</span>");
    const ok = await user.doAfter(80, this);
    this.busy = false;
    const T = user.getTurf();
    const M = this.site(T, factionOfMob(user), user);
    if (!ok || this.destroyed || typeof M === "string") return;
    const name = pick(NAMES.filter((n) => !towns().some((B) => B.townName === n))) ?? "Another Town";
    this.qdel();
    const B = found(T!, M, name);
    for (const d of [2, 1, 4, 8]) if (T!.getStep(d) && walkable(T!.getStep(d)!)) {
      user.forceMove(T!.getStep(d));
      break;
    }
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} founded ${name} at ${M.place}`);
    openUI(user, B);
  }
}
registerType(BELL_ITEM, BellItem);
export function found(T: Turf, M: SurveyMarker, name: string): TownBell {
  const B = world.spawn<TownBell>(BELL, T);
  B.marker = M;
  B.townName = name;
  B.toll(3);
  tellReach("A bell is ringing", `The Free Colonies have hung their bell at <b style='color:${FACTIONS[OWNER].color}'>${e(M.place)}</b>, ${e(sectorOfLevel(T.z)?.name ?? "?")}, and are calling it <b>${e(name)}</b>.`);
  return B;
}

/** What stops a house from standing here: ground it can't stand on, or something fixed to it */
function ground(x0: number, y0: number, z: number, w: number, h: number): "soft" | "fixed" | null {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const X = world.turfAt(x, y, z);
    const soft = X && (X.isType("/turf/closed/mineral") || (X.isType("/turf/open") && !["space", "lava", "water", "chasm", "openspace"].some((t) => X.isType(`/turf/open/${t}`))));
    if (!soft || !X.area.outdoors) return "soft";
    if (X.contents.some((A) => A.isType("/obj/docking_port") || ((A.isType("/obj/structure") || A.isType("/obj/machinery")) && !A.isType("/obj/structure/flora") && (A as Structure).anchored))) return "fixed";
  }
  return null;
}
/** Is there room for one of these anywhere in a town round here? */
function roomFor(kit: KitId, T: Turf): boolean {
  const { rows } = KITS[kit];
  const [w, h] = [rows[0].length, rows.length];
  for (let y = T.y - BOUNDS; y <= T.y + BOUNDS - h; y++) for (let x = T.x - BOUNDS; x <= T.x + BOUNDS - w; x++) if (!ground(x, y, T.z, w, h)) return true;
  return false;
}

export class TownKit extends Item {
  override type = TOWN_KIT;
  private busy = false;
  get kit(): KitId {
    return this.type.split("/").pop() as KitId;
  }
  override attackSelf(user: Mob): void {
    void this.unfold(user);
  }
  /** Where its bottom left corner would be, with its door where somebody stands; or why it won't go */
  place(T: Turf | null): [number, number, boolean] | string {
    const first = this.placeAs(T, false);
    if (typeof first !== "string") return first;
    const second = this.placeAs(T, true);
    return typeof second === "string" ? first : second;
  }
  private placeAs(T: Turf | null, turned: boolean): [number, number, boolean] | string {
    const rows = kitRows(this.kit, turned);
    if (!T) return "It won't unfold in there.";
    const B = townAt(T);
    if (!B) return "It has to go up within the bounds of a town. Hang the bell first.";
    const r = rows.findLastIndex((row) => row.includes("D"));
    const x0 = T.x - rows[r].indexOf("D");
    const y0 = T.y - (rows.length - 1 - r);
    const no = ground(x0, y0, T.z, rows[0].length, rows.length);
    if (no) return no === "soft" ? `It wants ${rows[0].length} by ${rows.length} paces of open ground, with the door where you are standing.` : "There is something in the way that won't move.";
    const step = world.turfAt(T.x, T.y + (turned ? 1 : -1), T.z);
    if (!step || !walkable(step)) return "Whoever came out of that door would walk into something. Leave a clear step in front of it.";
    return [x0, y0, turned];
  }
  private async unfold(user: Mob) {
    if (!(user instanceof Living) || this.busy) return;
    const no = this.place(user.getTurf());
    if (typeof no === "string") return void user.toChat(`<span class='warning'>${no}</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} cuts the straps on a crate, and it begins to creak.</span>`, "<span class='notice'>You cut the straps. It creaks. It has waited a long time for this...</span>");
    this.playSound("sound/items/ratchet.ogg", 60, true);
    const ok = await user.doAfter(60, this);
    this.busy = false;
    const where = this.place(user.getTurf());
    if (!ok || this.destroyed) return;
    if (typeof where === "string") return void user.toChat(`<span class='warning'>${where}</span>`);
    raiseKit(this.kit, where[0], where[1], user.z, where[2]);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} raised a ${this.kit} at ${user.x},${user.y},${user.z}`);
    this.qdel();
  }
}
for (const k of Object.keys(KITS)) registerType(`${TOWN_KIT}/${k}`, TownKit);
export function raiseKit(kit: KitId, x0: number, y0: number, z: number, turned = false) {
  const rows = kitRows(kit, turned);
  for (let y = y0; y < y0 + rows.length; y++) for (let x = x0; x < x0 + rows[0].length; x++) {
    // What grows there goes under the floor
    for (const A of [...(world.turfAt(x, y, z)?.contents ?? [])]) if (A.isType("/obj/structure/flora")) A.qdel();
  }
  world.loadTemplate(kitMap(kit, turned), x0, y0, z);
  const T = world.turfAt(x0 + 2, y0 + 2, z);
  T?.playSound("sound/effects/break_stone.ogg", 60, true);
  T?.playSound("sound/vm/space/house_up.ogg", 70, true);
}

// ---- the sleepers ----
export class SleeperPod extends Structure {
  override type = SLEEPER_POD;
  who: Sleeper | null = null;
  private busy = false;
  fill(id: string): this {
    this.who = sleeperBy(id);
    this.updateIcon();
    return this;
  }
  override updateIcon() {
    this.iconState = this.who ? "pod_closed" : "pod_open";
    this.name = this.who ? `travelling pod (${this.who.name})` : "empty travelling pod";
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.who) out.push(`The plate says <b>${e(this.who.name)}</b>. ${e(this.who.about)}`, "<span class='notice'>It can be pulled. In a town with a bed free, an empty hand wakes whoever is in it.</span>");
    else out.push("There is a warm dent in the padding.");
    return out;
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living) || user.intent !== Intent.Help || !this.who) return super.attackHand(user);
    void this.wake(user);
    return true;
  }
  /** Why they can't be woken here */
  refusal(user: Mob): string | null {
    if (factionOfMob(user) !== OWNER) return "The lock reads your hand, and thinks about it, and says no.";
    const B = townAt(this);
    if (!B) return "Not here. There is a town to wake them for: hang the bell, and bring them to it.";
    if (B.beds().length <= B.folk().length) return `There is no bed free in ${B.townName}. They have been lying down for forty years, and will want to do it properly.`;
    return null;
  }
  private async wake(user: Living) {
    if (this.busy) return;
    const no = this.refusal(user);
    if (no) return user.toChat(`<span class='warning'>${e(no)}</span>`);
    this.busy = true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} turns the key on ${e(this.name)}. Something inside it sighs.</span>`, "<span class='notice'>You turn the key, and wait with them...</span>");
    this.playSound("sound/machines/airlock.ogg", 40, true);
    const ok = await user.doAfter(50, this);
    this.busy = false;
    if (!ok || this.destroyed || this.refusal(user) || !this.who) return;
    const P = settle(townAt(this)!, this.who, this.getTurf()!);
    this.who = null;
    this.updateIcon();
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} woke ${P.name}`);
  }
}
registerType(SLEEPER_POD, SleeperPod);
const podsNear = (B: TownBell) => [...world.instancesOf(SleeperPod)].filter((P) => !P.destroyed && P.who && P.z === B.z && cheb(P, B) <= BOUNDS);
export function settle(B: TownBell, who: Sleeper, T: Turf): Townsperson {
  const P = world.spawn<Townsperson>(`${TOWNSFOLK}/${who.id}`, T);
  P.who = who;
  P.trade = who.trade;
  P.town = B;
  P.nextMeal = world.time + MEAL;
  P.addTimer(() => P.line([who.wake]), 15);
  B.heart = Math.min(100, B.heart + 3);
  tellFaction(OWNER, `<b>${e(who.name)}</b>, ${TOWN_TRADES[who.trade].name.toLowerCase()}, is awake at ${e(B.townName)}. That makes ${B.folk().length}.`);
  return P;
}

/** Every two seconds */
export function tickTowns(seconds = 2) {
  for (const B of towns()) B.live2(seconds);
}
/** For the status tab */
export const townLines = (f: FactionId): string[] =>
  f !== OWNER ? [] : towns().map((B) => {
    const wants = B.needs().filter((n) => !n.ok).map((n) => n.name.toLowerCase());
    return `${B.townName} (${STAGES[B.stage].name.toLowerCase()}, ${B.folk().length} people)${B.folk().length && wants.length ? `: wants ${wants.join(", ")}` : ""}`;
  });

// Traitors and the syndicate uplink. Ported from modules/antagonists/traitor + modules/uplink.
// The uplink catalogue is the original /datum/uplink_item list from the typetree
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { Pda } from "../items/items";
import { AntagDatum } from "./antag";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { stringsFile } from "../strings";
import type { Player } from "../../net/player";
import { mindOf, type Mind } from "../mind";
import { gameOptions } from "../gamemodes/game_options";
import { joinedPlayerCount } from "../gamemodes/game_mode";
import { AssassinateObjective, DestroyObjective, EscapeObjective, DownloadObjective, HijackObjective, MaroonObjective, MartyrObjective, StealObjective, activeAIs, type Objective } from "./objective";

export interface UplinkItem {
  path: string;
  name: string;
  desc: string;
  category: string;
  cost: number;
  item: string;
  nukeOnly: boolean;
  /** include_modes / exclude_modes: the game modes it can (or can't) be bought in */
  includeModes: string[];
  excludeModes: string[];
}

export const NUCLEAR_MODE = "/datum/game_mode/nuclear";
export const CLOWNOPS_MODE = "/datum/game_mode/nuclear/clown_ops";
/** Whether an uplink of this mode lists the item */
export function uplinkSells(i: UplinkItem, mode: string) {
  if (i.includeModes.length && !i.includeModes.includes(mode)) return false;
  return !i.excludeModes.includes(mode);
}
let catalogue: UplinkItem[] | null = null;
export function uplinkCatalogue(): UplinkItem[] {
  if (catalogue) return catalogue;
  catalogue = [];
  for (const p of subtypesOf("/datum/uplink_item")) {
    const v = resolvedVars(p);
    const item = (v.item as any)?.$type ?? v.item;
    if (typeof item !== "string" || !typeExists(item) || !Number(v.cost)) continue;
    const include = Array.isArray(v.includeModes) ? (v.includeModes as any[]).map((x) => String(x?.$type ?? x)) : [];
    const exclude = Array.isArray(v.excludeModes) ? (v.excludeModes as any[]).map((x) => String(x?.$type ?? x)) : [];
    const desc = typeof v.desc === "string" ? v.desc : String(resolvedVars(item).desc ?? "");
    catalogue.push({
      path: p,
      name: String(v.name ?? item),
      desc,
      category: String(v.category ?? "Misc"),
      cost: Number(v.cost),
      item,
      nukeOnly: include.some((m) => String(m).includes("nuclear")),
      includeModes: include,
      excludeModes: exclude,
    });
  }
  return catalogue;
}

/** An uplink hidden in an item (pda, headset, pen). TC lives here */
export interface Uplink {
  telecrystals: number;
  owner: string | null;
  code: string;
  nukeops: boolean;
  /** The game mode it sells for: the nuclear and clown ops modes have their own stock */
  mode: string;
  purchases: string[];
  /** total_spent */
  spent: number;
}
const uplinks = new WeakMap<Item, Uplink>();

export function giveUplink(item: Item, owner: Human, tc = 20, nukeops = false, mode = nukeops ? NUCLEAR_MODE : "/datum/game_mode/traitor"): Uplink {
  const code = `${rand(100, 999)} ${pick(["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu"])}`;
  const u: Uplink = { telecrystals: tc, owner: owner.ckey, code, nukeops, mode, purchases: [], spent: 0 };
  uplinks.set(item, u);
  return u;
}
export function uplinkOf(item: Item) {
  return uplinks.get(item);
}

/** mind.find_syndicate_uplink(): an uplink the mind's body carries that belongs to it */
export function findSyndicateUplink(mind: Mind): Uplink | null {
  const current = mind.current;
  if (!current) return null;
  const searching: Atom[] = [current];
  for (let i = 0; i < searching.length; i++) {
    const A = searching[i];
    searching.push(...A.contents);
    const U = A instanceof Item ? uplinks.get(A) : undefined;
    if (U && U.owner === mind.key) return U;
  }
  return null;
}

/** /obj/item/uplink: a dedicated uplink device that opens when used in hand */
export class UplinkDevice extends Item {
  override type = "/obj/item/uplink";

  override attackSelf(user: Mob): void {
    openUplink(user, this);
  }
}
registerType("/obj/item/uplink", UplinkDevice);

export function openUplink(user: Mob, item: Item) {
  const u = uplinks.get(item);
  if (!u || !user.client) return;
  (user.client as any).openUplinkItem = item;
  user.client.openWindow({ id: "uplink", kind: "uplink", title: "Syndicate Uplink", width: 560, height: 600, data: uplinkData(u) });
}

function uplinkData(u: Uplink) {
  return {
    tc: u.telecrystals,
    items: uplinkCatalogue().filter((i) => uplinkSells(i, u.mode)).map((i) => ({ path: i.path, name: i.name, desc: i.desc, category: i.category, cost: i.cost })),
  };
}

registerUI("uplink", (p, action, params) => {
  const item = (p as any).openUplinkItem as Item | undefined;
  const u = item ? uplinks.get(item) : undefined;
  const mob = p.mob;
  if (!item || !u || !mob || !mob.holds(item)) return;
  if (action === "buy") {
    const entry = uplinkCatalogue().find((i) => i.path === params.path);
    if (!entry || entry.cost > u.telecrystals || !uplinkSells(entry, u.mode)) return;
    u.telecrystals -= entry.cost;
    u.spent += entry.cost;
    u.purchases.push(entry.name);
    const thing = world.spawn<Item>(entry.item, mob.getTurf());
    mob.putInHands(thing);
    log(LogCategory.Game, `${mob.ckey} bought ${entry.name} for ${entry.cost}TC`);
    p.toChat(`<span class='notice'>${escapeHtml(entry.name)} materializes in your hand.</span>`);
  }
  p.updateWindow("uplink", uplinkData(u));
});

/** PDA ringtone = uplink code opens the uplink. The pda tells us whenever someone sets a ringtone */
world.events.on("pdaRingtone", (pda: Pda, user: Mob, text: string, result: { handled: boolean }) => {
  const u = uplinks.get(pda);
  if (u && text.trim().toLowerCase() === u.code.toLowerCase()) {
    openUplink(user, pda);
    result.handled = true;
  }
});

export class Traitor extends AntagDatum {
  protected override greetSound = "sound/ambience/antag/tatoralert";
  protected override failSound = "sound/ambience/ambifailure";
  override name = "Traitor";
  uplink: Uplink | null = null;
  /** give_objectives: the Secrets panel's "everyone is a traitor" brings its own */
  giveObjectives = true;

  override onGain() {
    if (this.giveObjectives) this.forgeHumanObjectives();
    const h = this.body!;
    const pda = [h.slots.belt, h.slots.wear_id, ...h.held, h.slots.l_store, h.slots.r_store].find((i) => i instanceof Pda) as Item | undefined;
    if (pda) {
      this.uplink = giveUplink(pda, h, 20);
    }
    super.onGain();
  }

  /** forge_human_objectives(): one to three targets, then hijack, martyrdom or escape */
  private forgeHumanObjectives(): void {
    // Less murderboning on low population
    const isHijacker = joinedPlayerCount() >= 30 && prob(10);
    const martyrChance = prob(20);
    // Hijacking counts towards the number of objectives
    const objectiveCount = isHijacker ? 1 : 0;
    const toa = gameOptions.traitorObjectivesAmount;
    for (let i = objectiveCount; i < toa; i++) this.forgeSingleObjective();
    // Not if it would go over the configured number of objectives
    if (isHijacker && objectiveCount <= toa && !this.objectives.some((O) => O instanceof HijackObjective)) {
      this.objectives.push(new HijackObjective(this.owner));
      return;
    }
    // Stealing can't succeed once you're dead
    if (martyrChance && this.objectives.every((O) => O.martyrCompatible)) {
      this.objectives.push(new MartyrObjective(this.owner));
      return;
    }
    if (!this.objectives.some((O) => O instanceof EscapeObjective)) this.objectives.push(new EscapeObjective(this.owner));
  }

  /** forge_single_human_objective() */
  private forgeSingleObjective(): void {
    if (prob(50)) {
      let objective: Objective;
      if (activeAIs().length && prob(100 / Math.max(1, joinedPlayerCount()))) objective = new DestroyObjective(this.owner);
      else if (prob(30)) objective = new MaroonObjective(this.owner);
      else objective = new AssassinateObjective(this.owner);
      objective.findTarget();
      this.objectives.push(objective);
      return;
    }
    if (prob(15) && !this.objectives.some((O) => O instanceof DownloadObjective) && !["Research Director", "Scientist", "Roboticist"].includes(this.owner?.assignedRole ?? "")) {
      const download = new DownloadObjective(this.owner);
      download.genAmountGoal();
      this.objectives.push(download);
      return;
    }
    const steal = new StealObjective(this.owner);
    steal.findTarget();
    this.objectives.push(steal);
  }

  override greet() {
    this.announceRole();
    const h = this.body!;
    if (this.uplink) {
      h.toChat(`<span class='notice'>The Syndicate have cunningly disguised a Syndicate Uplink as your PDA. Simply enter the code <b>"${escapeHtml(this.uplink.code)}"</b> into the ringtone select to unlock its hidden features.</span>`);
      (h as any).memory = `Uplink passcode: ${this.uplink.code}`;
    } else h.toChat("<span class='warning'>Unfortunately, the Syndicate wasn't able to get you an uplink.</span>");
    h.toChat(`<b>The Syndicate have provided you with the following code words to identify fellow agents:</b><br><b>Code Phrase:</b> <span class='warning'>${escapeHtml(codewords.phrase)}</span><br><b>Code Response:</b> <span class='warning'>${escapeHtml(codewords.response)}</span>`);
  }

  override roundendReport() {
    return super.roundendReport() + (this.uplink?.purchases.length ? `<br>Bought: ${this.uplink.purchases.map(escapeHtml).join(", ")}` : "");
  }
}

const codewords = { phrase: "", response: "" };
/** GLOB.syndicate_code_phrase and GLOB.syndicate_code_response, made when the world starts */
function rollCodewords() {
  const words = [...stringsFile("1000_most_common.txt")];
  const drinks = ["vodka", "whiskey", "beer", "coffee", "tea", "milk", "wine", "rum"];
  const gen = () => Array.from({ length: 3 }, () => (Math.random() < 0.3 ? pick(drinks) : pick(words.length ? words : drinks))).join(", ");
  codewords.phrase = gen();
  codewords.response = gen();
}
rollCodewords();

export function makeTraitor(h: Human) {
  return mindOf(h).addAntagDatum(new Traitor());
}


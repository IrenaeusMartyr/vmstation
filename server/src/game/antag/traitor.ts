// Traitors and the syndicate uplink. Ported from modules/antagonists/traitor + modules/uplink.
// The uplink catalogue is the original /datum/uplink_item list from the typetree
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { Pda } from "../items/items";
import { AntagDatum, pickCandidates } from "./antag";
import { registerMode, type GameMode } from "../gamemodes/modes";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, rand } from "../util";
import { stringsFile } from "../strings";
import type { Player } from "../../net/player";
import { mindOf } from "../mind";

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
}
const uplinks = new WeakMap<Item, Uplink>();

export function giveUplink(item: Item, owner: Human, tc = 20, nukeops = false, mode = nukeops ? NUCLEAR_MODE : "/datum/game_mode/traitor"): Uplink {
  const code = `${rand(100, 999)} ${pick(["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliet", "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu"])}`;
  const u: Uplink = { telecrystals: tc, owner: owner.ckey, code, nukeops, mode, purchases: [] };
  uplinks.set(item, u);
  return u;
}
export function uplinkOf(item: Item) {
  return uplinks.get(item);
}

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
    if (this.giveObjectives) this.rollObjectives(2);
    const h = this.body!;
    const pda = [h.slots.belt, h.slots.wear_id, ...h.held, h.slots.l_store, h.slots.r_store].find((i) => i instanceof Pda) as Item | undefined;
    if (pda) {
      this.uplink = giveUplink(pda, h, 20);
    }
    super.onGain();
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

export const codewords = { phrase: "", response: "" };
function rollCodewords() {
  const words = [...stringsFile("1000_most_common.txt")];
  const drinks = ["vodka", "whiskey", "beer", "coffee", "tea", "milk", "wine", "rum"];
  const gen = () => Array.from({ length: 3 }, () => (Math.random() < 0.3 ? pick(drinks) : pick(words.length ? words : drinks))).join(", ");
  codewords.phrase = gen();
  codewords.response = gen();
}

export function makeTraitor(h: Human) {
  return mindOf(h).addAntagDatum(new Traitor());
}

function traitorMode(id: string, name: string, extra?: (crew: Player[]) => void): GameMode {
  return {
    name: id,
    publicName: "secret",
    minPlayers: 0,
    probability: id === "traitor" ? 5 : 4,
    postSetup(crew: Player[]) {
      rollCodewords();
      // TRAITOR_SCALING_COEFF 6 in the original config: one traitor per 6 crew, at least one
      const n = Math.max(1, Math.floor(crew.length / 6));
      for (const h of pickCandidates(crew, "traitor", n)) makeTraitor(h);
      world.events.emit("traitorSetup", crew);
      extra?.(crew);
    },
    announce() {
      world.broadcast(`<b>The current game mode is - ${escapeHtml(name)}!</b><br><b>There are Syndicate agents on the station. Do not let them succeed!</b>`);
    },
  };
}

registerMode("traitor", () => traitorMode("traitor", "Traitor"));

// Influence and credits (a departure, docs/2026-12-21-frontier.md): how a faction comes by them and who is told.
// Influence wins the round (round.ts); credits are the faction's purse (trade.ts).
import { ChatType } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { FACTIONS, FACTION_IDS, membersOf, standings, type FactionId, type InfluenceSource } from "./factions";

/** Set while a round is being played: nothing counts before or after it */
export const tally = { open: false };

/** Things a faction does that nothing else keeps count of: its orders do (orders.ts) */
export const deedHooks = { did: (_f: FactionId | null | undefined, _what: "sold" | "robbed" | "broken" | "crippled" | "drawn" | "answered", _n?: number): void => {} };

/** A line to everyone of a faction, wherever they are, with a sound for those who hear announcements */
export function tellFaction(faction: FactionId, html: string, sound: string | null = null) {
  for (const M of membersOf(faction)) {
    M.toChat(`<span style='color:${FACTIONS[faction].color}'><b>[${e(FACTIONS[faction].channel)}]</b></span> ${html}`, ChatType.Radio);
    if (sound && M.client?.prefs.hearAnnouncements) M.client.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 60 });
  }
}
/** A line to everyone in the round: the whole Reach hears of it */
export function tellReach(title: string, html: string, sound: string | null = "sound/vm/space/hail_in") {
  for (const p of world.players) {
    if (p.inLobby || !p.connected) continue;
    p.toChat(`<div class='announce' style='border-left:4px solid #ffb84a;padding:4px 0 4px 10px;margin:6px 0'><b style='color:#ffb84a;font-size:120%'>${e(title)}</b><br>${html}</div>`, ChatType.Announce);
    if (sound && p.prefs.hearAnnouncements) p.sendSound({ file: sound.replace(/\.ogg$/, ""), volume: 70 });
  }
}

/** Influence a faction has earned. With a deed, its people are told, and the round's report remembers it */
export function addInfluence(faction: FactionId, amount: number, source: InfluenceSource, deed: string | null = null) {
  if (!tally.open || !amount) return;
  const S = standings[faction];
  S.influence = Math.max(0, S.influence + amount);
  S.earned[source] += amount;
  if (!deed) return;
  S.deeds.push({ at: world.time, text: deed, influence: amount });
  log(LogCategory.Game, `frontier: ${faction} ${amount >= 0 ? "+" : ""}${amount} influence (${source}): ${deed}`);
  tellFaction(faction, `${e(deed)} <b style='color:${amount > 0 ? "#60d070" : "#ff6060"}'>${amount > 0 ? "+" : ""}${Math.round(amount)} influence.</b>`, amount > 0 ? "sound/vm/space/influence_gain" : null);
}
export function addCredits(faction: FactionId, amount: number) {
  standings[faction].credits = Math.max(0, standings[faction].credits + Math.round(amount));
}
/** Pays out of the purse, if it can */
export function spend(faction: FactionId, amount: number): boolean {
  if (standings[faction].credits < amount) return false;
  standings[faction].credits -= Math.round(amount);
  return true;
}

/** The factions by influence, most first */
export const ranking = (): FactionId[] => [...FACTION_IDS].sort((a, b) => standings[b].influence - standings[a].influence);

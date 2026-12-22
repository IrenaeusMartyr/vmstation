// The question (a departure, docs/2026-12-21-frontier.md): every world of the Reach has one thing on it that the Builders
// left to be read, and each says a part of the same sentence. A faction that has logged six of the nine can go to the
// tenth door, in the keel of the Vigil, where a hand is held out in stone, and answer what it has been asking for ten
// thousand years. It takes one answer, from one crew, and what they say changes the Reach until the end of the round.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { sectors, type Sector } from "../overmap/overmap";
import { peace } from "./combat";
import { discoveryHooks } from "./discoveries";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, type FactionId } from "./factions";
import { knows } from "./knowledge";
import { addCredits, addInfluence, tellFaction, tellReach } from "./influence";
import { markerHooks } from "./markers";
import { comeNext } from "./events";
import { shipsOfFaction, tellShip } from "./systems";
import { speaksFor } from "./accords";
import { PILLAR, VigilProp } from "../overmap/planet_vigil_parts";
import { registerType } from "../../engine/registry";
import { prompts } from "../input";

/** The hand held out, in the keel of the Vigil */
class TenthPillar extends VigilProp {
  override type = PILLAR;
  override attackHand(user: Mob): boolean {
    void askedByPillar(user, this);
    return true;
  }
}
registerType(PILLAR, TenthPillar);

/** What each world's great find is called, the word in it, and what a crew makes of it */
export const SIGNS: Record<string, { title: string; word: string; reads: string }> = {
  verdance: { title: "The Circle of Bread", word: "bread", reads: "A world sown, by somebody who knew they would be hungry." },
  isenmark: { title: "The Pillar of Rest", word: "rest", reads: "A world put by, cold, for after the work was done." },
  vesper: { title: "The Heart of Vesper", word: "breath", reads: "A world filled like a tank, to carry whoever came." },
  saffra: { title: "The Pillar of Sight", word: "sight", reads: "A world kept for looking from; and what they were looking at was the light." },
  lavaland: { title: "The Pillar That Was Struck Out", word: "price", reads: "A world spent to make the others. They couldn't bear to draw it, and couldn't bear not to." },
  merrow: { title: "The Low Bell", word: "patience", reads: "A bell too low to hear, rung once for every tide since, so that somebody would know how long it had been." },
  gloam: { title: "The Orrery of Gloam", word: "order", reads: "Every world on its wire. One line is shorter than the rest: they left room in it." },
  vane: { title: "The Shackle", word: "weight", reads: "A giant hung there to hold the others still. It is letting go a link at a time." },
  carrow: { title: "The Great Lamp", word: "light", reads: "The fifth circle. Everything else was for this, and this was for everyone else." },
};
export const ENOUGH = 6;
/** What the Builders' speech has to do with it (tongues.ts) */
export const signHooks = { read: (_f: FactionId, _s: Sector): void => {}, speaks: (_user: Mob): boolean => false };
const read: Record<FactionId, Set<string>> = Object.fromEntries(FACTION_IDS.map((f) => [f, new Set<string>()])) as never;
export const signsOf = (f: FactionId): string[] => [...read[f]];
export const enoughFor = (f: FactionId) => (knows(f, "grammar") ? ENOUGH - 1 : ENOUGH);
export const canAnswer = (f: FactionId) => read[f].size >= enoughFor(f);

type Answer = "keep" | "take" | "share";
const answer = { given: null as Answer | null, by: null as FactionId | null };
export const answered = () => answer;
export function clearSigns() {
  for (const f of FACTION_IDS) read[f].clear();
  answer.given = answer.by = null;
  peace.until = 0;
}

/** A world's great find is logged: its word is read */
export function readSign(f: FactionId, s: Sector | null, title: string) {
  const S = s && SIGNS[s.id];
  if (!S || S.title !== title || read[f].has(s.id)) return;
  read[f].add(s.id);
  signHooks.read(f, s);
  const n = read[f].size;
  tellFaction(f, `<div style='border-left:4px solid #ffa234;padding-left:8px'><b style='color:#ffa234'>A sign read: ${e(S.word)}.</b> <i>${e(S.reads)}</i><br>${
    n < enoughFor(f) ? `That is ${n} of the nine. The same hand cut them all, and they are all one sentence. ${enoughFor(f) - n} more and we may know what it asks.`
      : n === enoughFor(f) ? `<b>That is enough to hear it.</b> <i>We made bread, and rest, and breath, and sight, and it cost us a world, and we have waited. Who will keep the light?</i> It is a question. It is asked at the tenth door, in the keel of the wreck called the Vigil, and it takes one answer, from whoever gets there first.`
        : `That is ${n} of the nine.`}</div>`, "sound/vm/space/crystal_chime.ogg");
}
const wasLogged = discoveryHooks.logged;
discoveryHooks.logged = (f, s, title) => {
  wasLogged(f, s, title);
  readSign(f, s, title);
};

const ANSWERS: Record<Answer, { label: string; does: string }> = {
  keep: { label: "We will.", does: "100 influence. The star knows our ships, and never burns them again; our markers pay a quarter more." },
  take: { label: "Nobody. It is ours now.", does: "50 influence, 6000 credits and two more units of power in each of our reactors. The star will not like it, and everybody will know." },
  share: { label: "Everybody. All of us.", does: "80 influence for us, 25 for every other crew, and no gun in the Reach will fire for ten minutes." },
};
/** A hand laid in the stone one */
export async function askedByPillar(user: Mob, stone: VigilProp | null = null): Promise<void> {
  const f = factionOfMob(user);
  if (!f) return user.toChat("<span class='notice'>You put your hand in the stone one. It is warm. Nothing asks you anything.</span>");
  if (answer.given) {
    const F = FACTIONS[answer.by!];
    return user.toChat(`<span class='notice'>The stone hand has closed, gently, on nothing. It has its answer: ${answer.by === f ? "ours" : `<b style='color:${F.color}'>${e(F.theName)}</b> gave it`}.</span>`);
  }
  // Somebody who has the language can hear the end of the sentence coming
  const spoken = signHooks.speaks(user) && read[f].size >= enoughFor(f) - 1;
  if (!canAnswer(f) && !spoken) {
    const left = Object.entries(SIGNS).filter(([id]) => !read[f].has(id)).map(([id]) => sectors.get(id)?.name).filter(Boolean);
    return user.toChat(`<span class='notice'>You put your hand in the stone one. It is asking you something. You have ${read[f].size ? `${read[f].size} word${read[f].size === 1 ? "" : "s"} of it (${[...read[f]].map((id) => SIGNS[id].word).join(", ")})` : "none of the words"}, and it takes ${enoughFor(f)} to make sense of it. The rest are out there, on ${e(left.join(", "))}.</span>`);
  }
  if (!speaksFor(user)) return user.toChat("<span class='warning'>You know what it is asking. It isn't for you to say, with a captain or a mate alive to say it.</span>");
  if (!user.client || user.stat) return;
  {
    const labels = (Object.keys(ANSWERS) as Answer[]).map((k) => `${ANSWERS[k].label}`);
    user.toChat(`<div style='border-left:4px solid #ffa234;padding-left:8px'><b style='color:#ffa234'>Who will keep the light?</b>${(Object.keys(ANSWERS) as Answer[]).map((k) => `<br><b>${e(ANSWERS[k].label)}</b> <i>${e(ANSWERS[k].does)}</i>`).join("")}</div>`);
    const said = await prompts.alert(user, "Who will keep the light?", "The tenth door", labels);
    const k = (Object.keys(ANSWERS) as Answer[]).find((x) => ANSWERS[x].label === said);
    if (!k || user.stat || !speaksFor(user) || factionOfMob(user) !== f) return;
    if (stone && (stone.z !== user.z || Math.max(Math.abs(stone.x - user.x), Math.abs(stone.y - user.y)) > 3)) return user.toChat("<span class='notice'>You say it, to nobody. The hand is a long way off.</span>");
    if (answer.given) return user.toChat("<span class='notice'>The stone hand has closed already. Somebody was quicker.</span>");
    give(f, k, user);
  }
}
export function give(f: FactionId, k: Answer, user: Mob | null) {
  answer.given = k;
  answer.by = f;
  const F = FACTIONS[f];
  const who = `<b style='color:${F.color}'>${e(F.theName[0].toUpperCase() + F.theName.slice(1))}</b>`;
  log(LogCategory.Game, `frontier: ${user ? `${user.userkey ?? "npc"}/${user.name}` : "nobody"} answered ${k} at the tenth door for ${f}`);
  for (const p of world.players) if (p.connected && !p.inLobby) {
    p.sendSound({ file: "sound/vm/space/star_flare", volume: 45 });
    p.sendFx({ kind: "card", title: k === "take" ? "The Lantern dims" : "The Lantern burns clear", text: ANSWERS[k].label, color: k === "take" ? "#ff5030" : "#ffd58a", duration: 7000 });
  }
  if (k === "keep") {
    addInfluence(f, 100, "surveys", "Answered at the tenth door: we will keep the light.");
    tellReach("The star is answered", `At the tenth door somebody was asked who would keep the light, and ${who} said: <b>we will</b>. The Lantern has steadied. It leans a little, now, towards their ships.`);
  } else if (k === "take") {
    addInfluence(f, 50, "surveys", "Answered at the tenth door: it is ours now.");
    addCredits(f, 6000);
    for (const st of shipsOfFaction(f)) {
      st.spec.power += 2;
      tellShip(st, "<b>The reactor has found two units of power from somewhere.</b> Nobody has touched it. The light in the cage is the colour of the star.");
    }
    tellReach("The star is answered", `At the tenth door somebody was asked who would keep the light, and ${who} said: <b>nobody. It is ours now.</b> The Lantern has gone the colour of a coal. Something in it is being drawn off, and it is <b>going to flare</b>.`);
    comeNext("flare");
  } else {
    addInfluence(f, 80, "surveys", "Answered at the tenth door: all of us.");
    for (const x of FACTION_IDS) if (x !== f && membersOf(x).length) addInfluence(x, 25, "surveys", `${F.name} spoke for all of us at the tenth door.`);
    peace.until = world.time + 6000;
    tellReach("The star is answered", `At the tenth door somebody was asked who would keep the light, and ${who} said: <b>all of us</b>. Every reactor in the Reach has changed its note, and it is the same note. <b>For ten minutes no ship's gun will fire</b>, for anybody, at anything.`);
  }
}
/** Whether the star leaves a ship alone */
export const kept = (f: FactionId) => answer.given === "keep" && answer.by === f;

peace.spared = kept;
const wasWorth = markerHooks.bonus;
markerHooks.bonus = (f) => wasWorth(f) * (kept(f) ? 1.25 : 1);

/** For the chart table: the words read so far */
export function signsData(f: FactionId | null) {
  if (!f) return null;
  return {
    enough: enoughFor(f), have: read[f].size, done: answer.given ? `${FACTIONS[answer.by!].name}: "${ANSWERS[answer.given].label}"` : null,
    words: Object.entries(SIGNS).map(([id, S]) => ({ world: sectors.get(id)?.name ?? id, word: read[f].has(id) ? S.word : null, color: sectors.get(id)?.color ?? "#ffb84a" })),
  };
}

// A crew's wireless (a departure, docs/2026-12-21-frontier.md). Every flagship has a signal rack, and what a crew says on
// its own channels goes by it: so far across the Reach and no further, with static towards the edge. A signal mast by a
// marker carries it on from there, and so does any other ship of theirs that is about. People within sight of each other's
// sky need none of that. The open channel (;) goes by Candlewick's lamp and is heard everywhere, by everybody.
//
// A rack can listen as well. Every crew's traffic sits somewhere on its dial, and moves when they change their keys.
// Ciphering ours makes nonsense of it for whoever is listening, and costs a quarter of the reach. A headset in the wrong
// ear hears everything, until somebody thinks to change the keys.
import { ChatType } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { VirtualSpeaker, type Carried, type VocalSignal } from "../broadcasting";
import { CREW_CHANNELS, RADIO_CHANNELS } from "../communications";
import { prompts } from "../input";
import { LANGUAGES, comprehend } from "../languages";
import { Living } from "../mobs/living";
import { OVERMAP_SIZE, sectorOfLevel, sectors } from "../overmap/overmap";
import { EncryptionKey, Headset, Radio, airwaves } from "../radio";
import { hear } from "../speech";
import { openUI, type UIHost } from "../ui";
import { clamp, rand } from "../util";
import { partnerOf } from "./accords";
import { FACTIONS, FACTION_IDS, factionOfMob, membersOf, postOfTitle, type FactionId } from "./factions";
import { hazardAt, inNebula } from "./hazards";
import { SIGNAL_RACK } from "./parts";
import { ShipMachine, machinesOf, sensorRange, shipsOfFaction, stateAboard, working, type ShipState } from "./systems";
import { allWorks } from "./works";

/** Sectors that a rack reaches, what is left of that with the cipher on, and what a mast and another ship add */
export const RACK_REACH = 8;
const CIPHERED = 0.75;
const MAST_REACH = 4;
const SHIP_REACH = 3;
/** Past the edge a voice goes on being heard, in pieces, for this much further */
const FRINGE = 1.35;
/** The dial, and how near a crew's place on it hears them at all */
export const DIAL = 100;
const NEAR = 4;
/** Deciseconds between one change of keys and the next, and one call to all hands and the next */
const REKEY = 3000;
const HANDS = 600;
/** Lines a rack remembers */
const KEEP = 14;

interface Point {
  x: number;
  y: number;
}
export interface Relay extends Point {
  kind: "rack" | "mast" | "ship";
  name: string;
  r: number;
}
interface Net {
  /** How many times the keys have been changed: an older key opens nothing */
  keys: number;
  /** Where on the dial this crew's traffic is */
  at: number;
  cipher: boolean;
  rekeyed: number;
  called: number;
}
const nets = {} as Record<FactionId, Net>;
/** Somewhere on the dial that nobody else is */
function place(): number {
  for (let i = 0; i < 200; i++) {
    const n = rand(6, DIAL - 6);
    if (FACTION_IDS.every((f) => !nets[f] || Math.abs(nets[f].at - n) > NEAR * 2 + 2)) return n;
  }
  return rand(6, DIAL - 6);
}
export function clearWireless() {
  for (const f of FACTION_IDS) delete (nets as Partial<typeof nets>)[f];
  for (const f of FACTION_IDS) nets[f] = { keys: 0, at: place(), cipher: false, rekeyed: -REKEY, called: -HANDS };
}
clearWireless();
export const netOf = (f: FactionId): Readonly<Net> => nets[f];

/** Which crew a channel is of, by its frequency */
const CREW_OF = new Map<number, FactionId>(
  FACTION_IDS.flatMap((f) => [FACTIONS[f].channel, ...CREW_CHANNELS[FACTIONS[f].channel as keyof typeof CREW_CHANNELS]].map((c): [number, FactionId] => [RADIO_CHANNELS[c], f])),
);

// ---- how far it goes ----
/** Where something is on the chart, or null when it is nowhere */
export function chartedAt(A: Atom): Point | null {
  const st = stateAboard(A);
  if (st) return { x: st.S.x, y: st.S.y };
  const T = A.getTurf();
  const s = T && sectorOfLevel(T.z);
  return s ? { x: s.x, y: s.y } : null;
}
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
/** What the weather out there leaves of a signal */
const clearness = (p: Point) => (hazardAt(p.x, p.y) === "storm" ? 0.5 : 1) * (inNebula(p.x, p.y) ? 0.7 : 1);
/** The one that is working, for a ship with a spare */
const rackOf = (st: ShipState): SignalRack | null => ((all) => all.find(working) ?? all[0] ?? null)(machinesOf(st, SignalRack));

/** What carries a crew's channels now: its own relays, and those of whoever it has an accord with */
export function relaysOf(f: FactionId): Relay[] {
  const out: Relay[] = [];
  const mate = partnerOf(f);
  for (const side of mate ? [f, mate] : [f]) {
    const less = nets[side].cipher ? CIPHERED : 1;
    for (const st of shipsOfFaction(side)) {
      const p = { x: st.S.x, y: st.S.y };
      // Running silent, she hears and says nothing
      if (st.silent) continue;
      const R = rackOf(st);
      const r = R ? (working(R) ? RACK_REACH : 0) : st.spec.flagship ? 0 : SHIP_REACH;
      if (r) out.push({ ...p, kind: R ? "rack" : "ship", name: st.spec.name, r: r * less * clearness(p) });
    }
    for (const W of allWorks()) {
      if (W.kind !== "mast" || W.side !== side || !W.live) continue;
      const p = chartedAt(W);
      if (p) out.push({ ...p, kind: "mast", name: `the mast at ${W.marker?.place ?? "a marker"}`, r: MAST_REACH * less });
    }
  }
  return out;
}
/** Which relays can pass a word on to each other: the number of the group each is in */
function groups(relays: Relay[]): number[] {
  const g = relays.map((_, i) => i);
  for (let again = true; again; ) {
    again = false;
    relays.forEach((a, i) => relays.forEach((b, j) => {
      if (g[i] <= g[j] || apart(a, b) > Math.max(a.r, b.r)) return;
      g[i] = g[j];
      again = true;
    }));
  }
  return g;
}
/** What is lost between somewhere and the best relay of each group there: none to one */
function reach(p: Point, relays: Relay[], g: number[]): Map<number, number> {
  const out = new Map<number, number>();
  relays.forEach((R, i) => {
    const d = apart(p, R) / R.r;
    if (d > FRINGE) return;
    const lost = d <= 0.75 ? 0 : (d - 0.75) / (FRINGE - 0.75);
    out.set(g[i], Math.min(out.get(g[i]) ?? 1, lost));
  });
  return out;
}
/** What is lost between two places on a crew's channels, from none to one: one is all of it */
export function lost(f: FactionId, from: Point | null, to: Point | null, relays = relaysOf(f), g = groups(relays)): number {
  if (!from || !to) return 1;
  // Over the same ground nobody needs a relay
  if (apart(from, to) < 0.5) return 0;
  const a = reach(from, relays, g);
  const b = reach(to, relays, g);
  let best = 1;
  for (const [n, x] of a) if (b.has(n)) best = Math.min(best, Math.max(x, b.get(n)!));
  return best;
}
/** How much of somebody's signal is left, in bars out of four */
export function bars(f: FactionId, M: Atom, relays = relaysOf(f), g = groups(relays)): number {
  const p = chartedAt(M);
  if (!p) return 0;
  const best = Math.min(1, ...reach(p, relays, g).values());
  return best >= 1 ? 0 : Math.max(1, Math.ceil((1 - best) * 4));
}
/** Words gone, and nothing made up in their place */
export function thin(text: string, share: number): string {
  if (share <= 0.02) return text;
  const words = text.split(" ").map((w) => (Math.random() < share ? "\u2026" : w));
  return words.join(" ").replace(/(\u2026 ?){2,}/g, "\u2026 ").trim();
}

// ---- keys ----
interface Keyed {
  /** Which change of the keys this one is from */
  issue?: number;
}
const isKeyOf = (K: unknown, f: FactionId): K is EncryptionKey & Keyed => K instanceof EncryptionKey && K.type.startsWith(`/obj/item/encryptionkey/crew/${f}`);
const keysIn = (R: Radio) => (R instanceof Headset ? [R.keyslot, R.keyslot2] : [R.keyslot]);
/** Whether a radio's key is from the last change of them */
const inDate = (R: Radio, f: FactionId) => keysIn(R).some((K) => isKeyOf(K, f) && (K.issue ?? nets[f].keys) === nets[f].keys);
/** Cuts a radio's keys afresh */
function cut(R: Radio, f: FactionId): boolean {
  const mine = keysIn(R).filter((K): K is EncryptionKey & Keyed => isKeyOf(K, f));
  for (const K of mine) K.issue = nets[f].keys;
  return mine.length > 0;
}
/** New keys for everybody of ours who is wearing one. Whoever else has one hears nothing from now on */
export function changeKeys(f: FactionId): number {
  const N = nets[f];
  // Every key about is of the old issue, unless it is in the ear of one of ours
  for (const K of world.instancesOf(EncryptionKey) as Iterable<EncryptionKey & Keyed>) if (isKeyOf(K, f)) K.issue ??= N.keys;
  N.keys++;
  N.at = place();
  N.rekeyed = world.time;
  let n = 0;
  for (const M of membersOf(f)) {
    const ears = (M as Mob & { slots?: { ears?: Item | null } }).slots?.ears;
    if (ears instanceof Headset && cut(ears, f)) n++;
  }
  return n;
}

// ---- on the air ----
airwaves.open = (from, signal, by) => {
  const f = CREW_OF.get(signal.frequency);
  if (!f) return true;
  if (!inDate(from, f)) {
    if (by.isType("/mob")) (by as Mob).toChat("<span class='warning'>A tone, and nothing. They have changed the keys.</span>");
    return false;
  }
  const at = chartedAt(from);
  const all = relaysOf(f);
  // Nobody to hear it but whoever is here: say so, or people talk to nobody for an hour
  if (by.isType("/mob") && membersOf(f).length > 1 && at && !reach(at, all, groups(all)).size) (by as Mob).toChat("<span class='warning'>Static. Only people near here will hear that: the ship's signal rack is out of reach, or down.</span>");
  return true;
};
airwaves.carry = (from, signal, radios): Carried[] => {
  const text = signal.data.message ?? "";
  const f = CREW_OF.get(signal.frequency);
  if (!f) return [{ radios, message: text }];
  const at = chartedAt(from);
  const relays = relaysOf(f);
  const g = groups(relays);
  // By tenths of what is lost, the clearest first
  const steps = new Map<number, Radio[]>();
  for (const R of radios) {
    if (!inDate(R, f)) continue;
    const n = R === from ? 0 : Math.ceil(lost(f, at, chartedAt(R), relays, g) * 10);
    if (n >= 10) continue;
    steps.set(n, [...(steps.get(n) ?? []), R]);
  }
  overhear(f, at, text, signal.virt, signal.language, signal);
  return [...steps].sort((a, b) => a[0] - b[0]).map(([n, rs]) => ({ radios: rs, message: n ? thin(text, n / 10) : text }));
};

// ---- listening ----
interface Heard {
  at: number;
  side: FactionId;
  who: string;
  text: string;
  language: string | null;
}
/** How well a rack hears a crew from where it is, tuned right: none to one */
export function strength(st: ShipState, f: FactionId): number {
  const far = Math.min(Infinity, ...relaysOf(f).filter((R) => R.kind !== "mast").map((R) => apart(st.S, R)));
  const range = 5 + sensorRange(st);
  return clamp(1.15 - far / range, 0, 1);
}
/** Whoever has a rack turned to that place on the dial hears it too */
function overhear(f: FactionId, at: Point | null, text: string, virt: Atom | null, language: string | null, signal: VocalSignal | null) {
  if (!at) return;
  for (const o of FACTION_IDS) {
    if (o === f) continue;
    for (const st of shipsOfFaction(o)) for (const R of machinesOf(st, SignalRack)) {
      if (!working(R) || !R.listening) continue;
      const off = Math.abs(R.dial - nets[f].at);
      if (off > NEAR) continue;
      const s = strength(st, f) * (1 - off / (NEAR + 1));
      if (s <= 0.05) continue;
      R.hears(f, virt, language, text, s, signal?.frequency ?? RADIO_CHANNELS[FACTIONS[f].channel]);
    }
  }
}
/** A crew nobody is playing talks among itself (rivals.ts), for whoever cares to listen */
export function chatter(st: ShipState, name: string, text: string, language: string | null = "galactic_common") {
  const V = world.spawn<VirtualSpeaker>("/atom/movable/virtualspeaker", null);
  V.name = name;
  V.job = "Unknown";
  overhear(st.faction, { x: st.S.x, y: st.S.y }, text, V, language, null);
  V.addTimer(() => V.destroyed || V.qdel(), 50);
}

/** /obj/machinery/ship/signal_rack */
export class SignalRack extends ShipMachine implements UIHost {
  override type = SIGNAL_RACK;
  uiKind = "ship_signals";
  uiSize: [number, number] = [820, 640];
  listening = true;
  dial = 50;
  heard: Heard[] = [];
  private busy = false;

  override initialize() {
    super.initialize();
    this.dial = rand(0, DIAL);
  }
  uiTitle() {
    return `${this.ship()?.spec.name ?? "Ship"}: signals`;
  }
  override updateIcon() {
    this.iconState = this.wrecked ? "signal_rack_broken" : working(this) ? "signal_rack" : "signal_rack_off";
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.ship()) out.push(working(this) ? "Its lamps are chasing each other. An empty hand opens it: who is in reach, the keys, and what other crews are saying." : "<span class='warning'>It is dark. The crew's channels reach nobody who isn't already here.</span>");
    return out;
  }
  override attackHand(user: Mob): boolean {
    if (this.wrecked) return user.toChat("<span class='warning'>There is nothing left of it to turn on.</span>"), true;
    return openUI(user, this);
  }
  /** A headset held to it gets this ship's keys, if there is one of ours holding it */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const st = this.ship();
    if (item instanceof Radio && st) {
      if (factionOfMob(user) !== st.faction) return user.toChat("<span class='warning'>It asks who you are, and doesn't believe you.</span>"), true;
      if (!working(this)) return user.toChat("<span class='warning'>It is dark.</span>"), true;
      if (!cut(item, st.faction)) return user.toChat("<span class='warning'>There is none of our keys in that.</span>"), true;
      this.playSound("sound/machines/ping.ogg", 40, true);
      user.toChat("<span class='notice'>It takes the new keys.</span>");
      return true;
    }
    return super.attackBy(item, user, params);
  }

  /** Something off the air: whoever is standing by hears it, and it goes in the log */
  hears(side: FactionId, virt: Atom | null, language: string | null, text: string, s: number, frequency: number) {
    const N = nets[side];
    const st = this.ship();
    // The Syndicate has been reading other people's post for longer than some of them have had a post office
    const said = N.cipher ? thin(text, st?.faction === "syndicate" ? 0.65 : 1) : thin(text, clamp(1 - s * 1.25, 0, 0.9));
    const who = s > 0.35 ? (virt?.name ?? "Somebody") : "Somebody";
    const line = N.cipher && said.replace(/\W/g, "") === "" ? "\u2026" : said;
    this.heard.unshift({ at: world.time, side, who, text: line, language });
    this.heard.length = Math.min(this.heard.length, KEEP);
    this.playSound("sound/vm/space/rack_hiss.ogg", 22, true, -4);
    for (const M of world.mobsInView(this, 3)) {
      if (!M.client || M.stat) continue;
      if (virt && who !== "Somebody") hear(M, virt, language, line, [], null, frequency);
      else M.toChat(`<span class='notice'><b>Out of the hiss:</b> "${e(understood(M, language, line))}"</span>`, ChatType.Radio);
    }
  }

  uiData(user: Mob) {
    const st = this.ship();
    if (!st) return { ship: null };
    const f = st.faction;
    const relays = relaysOf(f);
    const g = groups(relays);
    const N = nets[f];
    const live = working(this);
    const others = FACTION_IDS.filter((o) => o !== f);
    // The hiss, and a hump wherever somebody is
    const band = Array.from({ length: DIAL }, (_, i) => {
      let n = 0.06 + Math.random() * 0.1;
      if (live) for (const o of others) n = Math.max(n, strength(st, o) * Math.max(0, 1 - Math.abs(i - nets[o].at) / (NEAR + 1)) * (0.85 + Math.random() * 0.15));
      return Math.round(n * 100);
    });
    const near = live ? others.map((o) => ({ o, off: Math.abs(this.dial - nets[o].at), s: strength(st, o) })).filter((x) => x.off <= NEAR && x.s > 0.05).sort((a, b) => a.off - b.off)[0] : null;
    return {
      ship: { name: st.spec.name, color: FACTIONS[f].color, faction: FACTIONS[f].name },
      ours: factionOfMob(user) === f,
      live, silent: st.silent, cipher: N.cipher, keys: N.keys + 1,
      rekey: Math.max(0, Math.ceil((N.rekeyed + REKEY - world.time) / 10)),
      call: Math.max(0, Math.ceil((N.called + HANDS - world.time) / 10)),
      size: OVERMAP_SIZE,
      sectors: [...sectors.values()].filter((s) => s.kind !== "void" && s.kind !== "ship").map((s) => ({ name: s.name, x: s.x, y: s.y, color: s.color })),
      relays: relays.map((R) => ({ ...R, group: g[relays.indexOf(R)] })),
      crew: membersOf(f).filter((M) => M.stat !== Stat.Dead).map((M) => {
        const p = chartedAt(M);
        const aboard = stateAboard(M);
        const post = postOfTitle(M.mind?.assignedRole);
        const ears = (M as Mob & { slots?: { ears?: Item | null } }).slots?.ears;
        const on = ears instanceof Headset && inDate(ears, f);
        return { name: M.realName || M.name, post: post ? FACTIONS[post.faction].titles[post.post] : "", x: p?.x ?? 0, y: p?.y ?? 0, bars: on && p ? bars(f, M, relays, g) : 0, on, where: aboard ? aboard.spec.name : (M.getTurf() && sectorOfLevel(M.getTurf()!.z)?.name) || "nobody knows" };
      }).map((x) => (x.bars || x.where === st.spec.name ? x : { ...x, x: 0, y: 0, where: x.on ? "out of reach" : "no headset, or an old key" })),
      listening: this.listening, dial: this.dial, band,
      tuned: near ? { name: FACTIONS[near.o].name, color: FACTIONS[near.o].color, strength: Math.round(near.s * (1 - near.off / (NEAR + 1)) * 100), cipher: nets[near.o].cipher } : null,
      heard: this.heard.map((x) => ({ ago: Math.round((world.time - x.at) / 10), who: x.who, side: FACTIONS[x.side].name, color: FACTIONS[x.side].color, text: understood(user, x.language, x.text), tongue: x.language && x.language !== "galactic_common" ? (LANGUAGES[x.language]?.name ?? null) : null })),
    };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const st = this.ship();
    if (!st || !(user instanceof Living) || user.incapacitated() || !working(this)) return false;
    const f = st.faction;
    const N = nets[f];
    switch (action) {
      // Anybody aboard can turn a dial
      case "dial": {
        const n = Math.round(Number(params.at));
        if (!Number.isFinite(n)) return false;
        this.dial = clamp(n, 0, DIAL - 1);
        return true;
      }
      case "listen":
        this.listening = !this.listening;
        return true;
    }
    if (factionOfMob(user) !== f) return user.toChat("<span class='warning'>It asks who you are, and doesn't believe you.</span>"), true;
    switch (action) {
      case "cipher":
        N.cipher = !N.cipher;
        this.playSound("sound/machines/click.ogg", 40, true);
        return true;
      case "rekey": {
        if (world.time < N.rekeyed + REKEY) return true;
        const n = changeKeys(f);
        this.playSound("sound/vm/space/rack_keys.ogg", 60, true);
        for (const M of membersOf(f)) M.toChat(`<span style='color:${FACTIONS[f].color}'><b>[${e(FACTIONS[f].channel)}]</b></span> A run of tones in your ear. The keys have been changed.`, ChatType.Radio);
        user.toChat(`<span class='notice'>New keys, in ${n} headset${n === 1 ? "" : "s"}. Any other of ours is deaf until it is held to a signal rack by one of us.</span>`);
        log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} changed ${f}'s keys`);
        return true;
      }
      case "call": {
        if (this.busy || world.time < N.called + HANDS) return true;
        this.busy = true;
        const said = await prompts.text(user, "All hands", "What does everybody need to hear?", 200, "");
        this.busy = false;
        if (!said?.trim() || this.destroyed || !working(this) || user.incapacitated() || !user.adjacent(this) || world.time < N.called + HANDS) return true;
        N.called = world.time;
        this.callAll(user, said.trim().slice(0, 200));
        return true;
      }
    }
    return false;
  }
  /** To everybody of ours, loudly, as far as the rack goes */
  callAll(user: Living, text: string) {
    const st = this.ship()!;
    const f = st.faction;
    const relays = relaysOf(f);
    const g = groups(relays);
    log(LogCategory.Game, `frontier: ${user.userkey ?? "npc"}/${user.name} called all hands of ${f}: ${text}`);
    for (const M of membersOf(f)) {
      const n = lost(f, { x: st.S.x, y: st.S.y }, chartedAt(M), relays, g);
      if (n >= 1 || M.stat === Stat.Dead) continue;
      M.toChat(`<div class='announce' style='border-left:4px solid ${FACTIONS[f].color};padding:4px 0 4px 10px;margin:6px 0'><b style='color:${FACTIONS[f].color};font-size:120%'>All hands</b><br>${e(thin(text, n))}<br><small>${e(user.realName || user.name)}, ${e(st.spec.name)}</small></div>`, ChatType.Announce);
      if (M.client?.prefs.hearAnnouncements) M.client.sendSound({ file: "sound/vm/space/hail_in", volume: 65 });
    }
  }
}
registerType(SIGNAL_RACK, SignalRack);
/** What somebody makes of a line, in whatever tongue it is in */
function understood(M: Mob, language: string | null, text: string): string {
  return !language || M.hasLanguage(language) ? text : comprehend(M, text, language);
}

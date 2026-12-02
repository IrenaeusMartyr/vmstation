// reagents! The chemistry system. Ported from modules/reagents.
// The reagent list (names, colours, metabolism, overdose numbers) and every reaction recipe come from
// the typetree. Effects (what bicaridine actually DOES) are hand ported in effects.ts
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { log, LogCategory } from "../../log";

export const TOUCH = 1;
export const INGEST = 2;
export const VAPOR = 3;
export const PATCH = 4;
export const INJECT = 5;

export interface ReagentDef {
  path: string;
  name: string;
  description: string;
  color: string;
  metabolizationRate: number;
  overdoseThreshold: number;
  addictionThreshold: number;
  nutrimentFactor: number;
  /** self_consuming: it metabolizes itself, even without a liver */
  selfConsuming: boolean;
  boozepwr: number;
  taste: string;
  glassName: string | null;
  glassDesc: string | null;
  glassIconState: string | null;
  reagentState: number;
}

export const REAGENTS = new Map<string, ReagentDef>();
/** get_random_reagent_id(): anything that can be synthesised */
export function randomReagentId(): string {
  const pool = [...REAGENTS.keys()].filter((p) => resolvedVars(p).canSynth !== 0 && resolvedVars(p).canSynth !== false);
  return pool[Math.floor(Math.random() * pool.length)];
}

export interface Reaction {
  path: string;
  name: string;
  results: Record<string, number>;
  required: Record<string, number>;
  catalysts: Record<string, number>;
  requiredTemp: number;
  isColdRecipe: boolean;
  mixMessage: string;
  mixSound: string | null;
  requiredContainer: string | null;
  /** Slime cores and other "needs something special" reactions. The container decides */
  requiredOther: boolean;
}
export const REACTIONS: Reaction[] = [];
const reactionsByReagent = new Map<string, Reaction[]>();

/** Special reactions (explosions, smoke, foam...) hook in here by reaction path */
export const SPECIAL_REACTIONS = new Map<string, (holder: Reagents, multiplier: number) => void>();

export function loadReagents() {
  for (const p of subtypesOf("/datum/reagent")) {
    const v = resolvedVars(p);
    REAGENTS.set(p, {
      path: p,
      name: String(v.name ?? p.split("/").pop()),
      description: String(v.description ?? ""),
      color: typeof v.color === "string" ? v.color : "#000000",
      metabolizationRate: Number(v.metabolizationRate ?? 0.4),
      overdoseThreshold: Number(v.overdoseThreshold ?? 0),
      addictionThreshold: Number(v.addictionThreshold ?? 0),
      nutrimentFactor: Number(v.nutrimentFactor ?? 0),
      boozepwr: Number(v.boozepwr ?? 0),
      taste: String(v.tasteDescription ?? "something"),
      glassName: typeof v.glassName === "string" ? v.glassName : null,
      glassDesc: typeof v.glassDesc === "string" ? v.glassDesc : null,
      glassIconState: typeof v.glassIconState === "string" ? v.glassIconState : null,
      reagentState: Number(v.reagentState ?? 2),
      selfConsuming: !!v.selfConsuming,
    });
  }
  const assoc = (x: unknown): Record<string, number> => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return {};
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(x as Record<string, unknown>)) if (k.startsWith("/datum/reagent")) out[k] = Number(n) || 1;
    return out;
  };
  for (const p of subtypesOf("/datum/chemical_reaction")) {
    const v = resolvedVars(p);
    const required = assoc(v.requiredReagents);
    if (!Object.keys(required).length) continue;
    const r: Reaction = {
      path: p,
      name: String(v.name ?? p),
      results: assoc(v.results),
      required,
      catalysts: assoc(v.requiredCatalysts),
      requiredTemp: Number(v.requiredTemp ?? 0),
      isColdRecipe: !!v.isColdRecipe,
      mixMessage: String(v.mixMessage ?? "The solution begins to bubble."),
      mixSound: typeof v.mixSound === "string" ? v.mixSound : "sound/effects/bubbles.ogg",
      requiredContainer: typeof v.requiredContainer === "string" ? v.requiredContainer : ((v.requiredContainer as any)?.$type ?? null),
      requiredOther: !!v.requiredOther,
    };
    REACTIONS.push(r);
    for (const k of Object.keys(required)) {
      const list = reactionsByReagent.get(k) ?? [];
      list.push(r);
      reactionsByReagent.set(k, list);
    }
  }
  return { reagents: REAGENTS.size, reactions: REACTIONS.length };
}

/** "bicaridine" or "/datum/reagent/medicine/bicaridine" -> full path */
export function reagentPath(idOrPath: string): string | null {
  if (REAGENTS.has(idOrPath)) return idOrPath;
  for (const p of REAGENTS.keys()) if (p.endsWith(`/${idOrPath}`)) return p;
  return null;
}

export interface ReagentEntry {
  path: string;
  volume: number;
  data: Record<string, unknown> | null;
  /** How many life ticks it's been in a mob */
  cycle: number;
  overdosed: boolean;
}

/** A reagent's on_new() and on_merge(), for the ones whose data matters (blood, vaccine) */
export interface ReagentDataHooks {
  onNew?(entry: ReagentEntry, data: Record<string, unknown>): void;
  onMerge?(entry: ReagentEntry, data: Record<string, unknown> | null, amount: number): void;
}
export const REAGENT_DATA_HOOKS = new Map<string, ReagentDataHooks>();

/**
 * copy_data(): a shallow copy of the data, with its own list of viruses, so introducing a virus to one blood sample
 * does not infect every other sample from the same donor
 */
export function copyData(r: ReagentEntry): Record<string, unknown> | null {
  if (!r.data) return null;
  const out = { ...r.data };
  if (Array.isArray(out.viruses)) out.viruses = [...out.viruses];
  return out;
}

export class Reagents {
  list: ReagentEntry[] = [];
  maxVolume: number;
  temperature = 300;
  owner: Atom | null;
  /** Can't react (stasis beakers, cryo) */
  noReact = false;

  constructor(maxVolume: number, owner: Atom | null = null) {
    this.maxVolume = maxVolume;
    this.owner = owner;
  }

  get total() {
    let t = 0;
    for (const r of this.list) t += r.volume;
    return Math.round(t * 1000) / 1000;
  }

  get free() {
    return Math.max(0, this.maxVolume - this.total);
  }

  get(path: string) {
    return this.list.find((r) => r.path === path);
  }

  has(path: string, amount = 0) {
    const r = this.get(path);
    return !!r && r.volume >= amount && r.volume > 0;
  }

  amount(path: string) {
    return this.get(path)?.volume ?? 0;
  }

  /** add some. Returns how much actually fit */
  add(path: string, amount: number, data: Record<string, unknown> | null = null, temp = 300, noReact = false): number {
    if (!typeExists(path) || amount <= 0) return 0;
    const space = this.free;
    if (space <= 0) return 0;
    const add = Math.min(amount, space);
    const curTotal = this.total;
    this.temperature = curTotal + add > 0 ? (this.temperature * curTotal + temp * add) / (curTotal + add) : temp;
    const existing = this.get(path);
    const hooks = REAGENT_DATA_HOOKS.get(path);
    if (existing) {
      existing.volume += add;
      // on_merge(): blood mixes its viruses, vaccines gather their antibodies. Otherwise the first data stays
      if (hooks?.onMerge) hooks.onMerge(existing, data, add);
      else if (data && !existing.data) existing.data = data;
    } else {
      const entry: ReagentEntry = { path, volume: add, data, cycle: 0, overdosed: false };
      this.list.push(entry);
      // on_new(): blood copies the viruses it is given
      if (data) hooks?.onNew?.(entry, data);
    }
    if (!noReact && !this.noReact) this.handleReactions();
    (this.owner as any)?.onReagentChange?.();
    return add;
  }

  addMany(map: Record<string, number> | null | undefined, data: Record<string, unknown> | null = null) {
    if (!map) return;
    for (const [p, n] of Object.entries(map)) this.add(p, Number(n) || 0, data, 300, true);
    this.handleReactions();
  }

  remove(path: string, amount: number): number {
    const r = this.get(path);
    if (!r) return 0;
    const taken = Math.min(amount, r.volume);
    r.volume -= taken;
    if (r.volume <= 0.001) this.list.splice(this.list.indexOf(r), 1);
    (this.owner as any)?.onReagentChange?.();
    return taken;
  }

  removeAll(amount: number) {
    const total = this.total;
    if (total <= 0) return 0;
    const ratio = Math.min(1, amount / total);
    for (const r of [...this.list]) this.remove(r.path, r.volume * ratio);
    return Math.min(amount, total);
  }

  clear() {
    this.list = [];
    (this.owner as any)?.onReagentChange?.();
  }

  /** move `amount` units (proportionally) into another holder. Returns how much moved */
  transferTo(target: Reagents, amount: number, multiplier = 1, method: number = INGEST, preserveData = true): number {
    const total = this.total;
    if (total <= 0) return 0;
    amount = Math.min(amount, total, target.free / Math.max(multiplier, 0.0001));
    if (amount <= 0) return 0;
    const ratio = amount / total;
    for (const r of [...this.list]) {
      const move = r.volume * ratio;
      target.add(r.path, move * multiplier, preserveData ? copyData(r) : null, this.temperature, true);
      this.remove(r.path, move);
    }
    target.handleReactions();
    void method;
    return amount;
  }

  /** copy_to(): a copy of `amount` units, in proportion, into another holder; nothing leaves this one */
  copyTo(target: Reagents, amount = 1, multiplier = 1, preserveData = true): number {
    const total = this.total;
    if (amount <= 0 || total <= 0) return 0;
    amount = Math.min(amount, total, target.maxVolume - target.total);
    if (amount <= 0) return 0;
    const part = amount / total;
    for (const r of [...this.list]) target.add(r.path, r.volume * part * multiplier, preserveData ? copyData(r) : null, this.temperature, true);
    target.handleReactions();
    this.handleReactions();
    return amount;
  }

  /** copy without removing (for scanners and such) */
  copy(): Reagents {
    const c = new Reagents(this.maxVolume, null);
    c.list = this.list.map((r) => ({ ...r }));
    c.temperature = this.temperature;
    return c;
  }

  /** heat or cool the mix (chem heater, bunsen burner, lighter) */
  heat(amount: number) {
    this.temperature = Math.max(0, this.temperature + amount);
    this.handleReactions();
  }

  /** Check every reaction that could happen and do it until nothing else happens */
  handleReactions() {
    if (this.noReact) return;
    for (let guard = 0; guard < 20; guard++) {
      let reacted = false;
      const seen = new Set<Reaction>();
      for (const r of this.list) {
        for (const rx of reactionsByReagent.get(r.path) ?? []) {
          if (seen.has(rx)) continue;
          seen.add(rx);
          const mult = this.canReact(rx);
          if (mult <= 0) continue;
          this.react(rx, mult);
          reacted = true;
          break;
        }
        if (reacted) break;
      }
      if (!reacted) return;
    }
  }

  private canReact(rx: Reaction): number {
    let mult = Infinity;
    for (const [p, need] of Object.entries(rx.required)) {
      const have = this.amount(p);
      if (have < need) return 0;
      mult = Math.min(mult, have / need);
    }
    for (const [p, need] of Object.entries(rx.catalysts)) if (this.amount(p) < need) return 0;
    if (rx.requiredTemp) {
      if (rx.isColdRecipe ? this.temperature > rx.requiredTemp : this.temperature < rx.requiredTemp) return 0;
    }
    if (rx.requiredContainer && !(this.owner && (this.owner as any).isType?.(rx.requiredContainer))) return 0;
    if (rx.requiredOther && !(this.owner as any)?.allowsSpecialReaction?.(rx)) return 0;
    // Special reactions need their handler to do anything
    return Number.isFinite(mult) ? Math.floor(mult * 100) / 100 : 0;
  }

  private react(rx: Reaction, mult: number) {
    for (const [p, need] of Object.entries(rx.required)) this.remove(p, need * mult);
    for (const [p, n] of Object.entries(rx.results)) this.add(p, n * mult, null, this.temperature, true);
    const t = this.owner?.getTurf();
    if (t && this.owner) {
      const msg = `<span class='notice'>[${"⚗"}] ${escapeHtml(rx.mixMessage)}</span>`;
      world.visibleMessage(this.owner, msg, undefined, undefined, null, 4);
      if (rx.mixSound) this.owner.playSound(rx.mixSound, 50, true);
    }
    SPECIAL_REACTIONS.get(rx.path)?.(this, mult);
    world.events.emit("reaction", this, rx, mult);
    if (Object.keys(rx.results).length === 0) log(LogCategory.Game, `special reaction ${rx.name} x${mult} at ${t?.x},${t?.y}`);
  }

  /** What a scanner sees */
  describe(): string {
    if (!this.list.length) return "Nothing.";
    return this.list.map((r) => `${r.volume.toFixed(1)} units of ${escapeHtml(REAGENTS.get(r.path)?.name ?? r.path)}`).join(", ");
  }

  /** The colour of the mix (for beaker fill overlays) */
  mixColor(): string {
    const total = this.total;
    if (total <= 0) return "#ffffff";
    let r = 0, g = 0, b = 0;
    for (const e of this.list) {
      const c = REAGENTS.get(e.path)?.color ?? "#ffffff";
      const n = parseInt(c.slice(1).padEnd(6, "0").slice(0, 6), 16);
      const w = e.volume / total;
      r += ((n >> 16) & 255) * w;
      g += ((n >> 8) & 255) * w;
      b += (n & 255) * w;
    }
    return `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
  }

  /** The biggest thing in here (for "a glass of beer") */
  majority(): string | null {
    let best: ReagentEntry | null = null;
    for (const r of this.list) if (!best || r.volume > best.volume) best = r;
    return best?.path ?? null;
  }

  /** splash/spray/smoke onto something */
  reaction(target: Atom, method: number, volumeModifier = 1) {
    world.events.emit("reagentsTouch", this, target, method, volumeModifier);
  }

  /** What does it taste like */
  tasteText(): string {
    const tastes = new Map<string, number>();
    for (const r of this.list) {
      const t = REAGENTS.get(r.path)?.taste;
      if (t) tastes.set(t, (tastes.get(t) ?? 0) + r.volume);
    }
    const sorted = [...tastes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
    return sorted.length ? sorted.join(", ") : "nothing";
  }
}

export function reagentName(path: string) {
  return REAGENTS.get(path)?.name ?? path.split("/").pop() ?? path;
}

export function metabolizeTick(mob: Mob & { reagents?: Reagents }, seconds: number) {
  world.events.emit("metabolize", mob, seconds);
}

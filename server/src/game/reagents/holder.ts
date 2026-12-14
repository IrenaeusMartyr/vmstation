// /datum/reagents (modules/reagents/chemistry/holder.dm): a container's chemicals. Adding and removing reagents,
// temperature by specific heat, transfers and copies, the reactions between them, splashing them onto things,
// tastes, and metabolism with overdoses and addictions inside a carbon. The reagents themselves are the classes of
// reagent.ts; the reaction recipes come from the type tree.
import type { Atom } from "../../engine/atom";
import { ReagentFlag } from "./reagent_flags";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { log, logCombat, LogCategory } from "../../log";
import type { Mob } from "../../engine/mob";
import { englishList, rand } from "../util";
import { Reagent, ReagentMethod, createReagent, buildDerivedReagents, type ReagentMob } from "./reagent";
import { SSblackbox, FeedbackType } from "../blackbox";

/** GLOB.chemical_reagents_list: one instance of every reagent type, for its vars */
export const REAGENTS = new Map<string, Reagent>();
/** get_random_reagent_id(): anything that can be synthesised */
export function randomReagentId(): string {
  const pool = [...REAGENTS.values()].filter((R) => R.canSynth).map((R) => R.type);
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
  /** mob_react: false for reactions that don't happen inside living mobs */
  mobReact: boolean;
}
export const REACTIONS: Reaction[] = [];
const reactionsByReagent = new Map<string, Reaction[]>();

/** Special reactions (explosions, smoke, foam...) hook in here by reaction path */
export const SPECIAL_REACTIONS = new Map<string, (holder: Reagents, multiplier: number) => void>();

export function loadReagents() {
  buildDerivedReagents();
  for (const p of subtypesOf("/datum/reagent")) REAGENTS.set(p, createReagent(p));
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
      mobReact: v.mobReact === undefined ? true : !!v.mobReact,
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

/** add_chemical_reaction(): a reaction made at runtime (the randomized recipes) */
export function addChemicalReaction(r: Reaction): void {
  REACTIONS.push(r);
  for (const k of Object.keys(r.required)) {
    const list = reactionsByReagent.get(k) ?? [];
    list.push(r);
    reactionsByReagent.set(k, list);
  }
}

/** GLOB.chemical_reactions_list[reagent]: the reactions that need a reagent */
export function reactionsNeeding(reagent: string): readonly Reaction[] {
  return reactionsByReagent.get(reagent) ?? [];
}

/** "bicaridine" or "/datum/reagent/medicine/bicaridine" -> full path */
export function reagentPath(idOrPath: string): string | null {
  if (REAGENTS.has(idOrPath)) return idOrPath;
  for (const p of REAGENTS.keys()) if (p.endsWith(`/${idOrPath}`)) return p;
  return null;
}


/** CHEMICAL_QUANTISATION_LEVEL: stops floating point errors causing issues with checking reagent amounts */
const CHEMICAL_QUANTISATION_LEVEL = 0.0001;

function quantise(volume: number): number {
  return Math.round(volume / CHEMICAL_QUANTISATION_LEVEL) * CHEMICAL_QUANTISATION_LEVEL;
}

/** What a holder's owner may do when its reagents change (beakers update their fill, cells explode) */
interface ReagentOwner extends Atom {
  onReagentChange?(): void;
}

/** A carbon metabolizing its reagents: reagent_check() lets the species handle a reagent itself */
interface Metabolizer extends ReagentMob {
  bodytemperature: number;
  updateHealth?(): void;
  reagentCheck?(R: Reagent): boolean;
}

/**
 * copy_data(): a shallow copy of the data, with its own list of viruses, so introducing a virus to one blood sample
 * does not infect every other sample from the same donor
 */
export function copyData(R: Reagent): Record<string, unknown> | null {
  if (!R.data) return null;
  const out = { ...R.data };
  if (Array.isArray(out.viruses)) out.viruses = [...out.viruses];
  return out;
}

export class Reagents {
  /** reagent_list */
  list: Reagent[] = [];
  maxVolume: number;
  /** chem_temp */
  chemTemp = 150;
  owner: ReagentOwner | null;
  /** flags: INJECTABLE, DRAWABLE, REFILLABLE, DRAINABLE, TRANSPARENT, AMOUNT_VISIBLE, NO_REACT */
  flags: number;
  /** NO_REACT: stasis beakers and cryo cells */
  get noReact(): boolean {
    return !!(this.flags & ReagentFlag.NoReact);
  }
  set noReact(v: boolean) {
    if (v) this.flags |= ReagentFlag.NoReact;
    else this.flags &= ~ReagentFlag.NoReact;
  }
  addictionTick = 1;
  /** The reagents the owner is addicted to */
  addictionList: Reagent[] = [];

  /** add_hiddenprint(), set by game/forensics.ts */
  static addHiddenprint: (A: Atom, M: Mob) => void = () => {};
  /** create_reagents(max_vol, flags) */
  constructor(maxVolume: number, owner: Atom | null = null, flags: number = ReagentFlag.None) {
    this.maxVolume = maxVolume;
    this.owner = owner;
    this.flags = flags;
  }

  /** total_volume */
  get total(): number {
    let t = 0;
    for (const R of this.list) t += R.volume;
    return Math.round(t * 1000) / 1000;
  }

  get free(): number {
    return Math.max(0, this.maxVolume - this.total);
  }

  /** holder_full() */
  holderFull(): boolean {
    return this.total >= this.maxVolume;
  }

  /** get_reagent(): the reagent of exactly this type */
  get(type: string): Reagent | undefined {
    return this.list.find((R) => R.type === type);
  }

  /** has_reagent(): at least this much of it (any at all by default), and metabolizing if asked */
  has(type: string, amount = 0, needsMetabolizing = false): boolean {
    const R = this.get(type);
    if (!R) return false;
    if (amount && quantise(R.volume) < amount) return false;
    return !needsMetabolizing || R.metabolizing;
  }

  /** get_reagent_amount() */
  amount(type: string): number {
    const R = this.get(type);
    return R ? quantise(R.volume) : 0;
  }

  /** log_list(): the reagents by type, for the logs */
  logList(): string {
    if (!this.list.length) return "no reagents";
    return englishList(this.list.map((R) => `${R.type} (${Math.round(R.volume * 10) / 10}u)`));
  }

  /** get_master_reagent(): the reagent there is most of */
  masterReagent(): Reagent | null {
    let master: Reagent | null = null;
    let maxVolume = 0;
    for (const R of this.list) {
      if (R.volume > maxVolume) {
        maxVolume = R.volume;
        master = R;
      }
    }
    return master;
  }

  /** get_master_reagent_id() */
  majority(): string | null {
    return this.masterReagent()?.type ?? null;
  }

  /** specific_heat(): the volume weighted average specific heat */
  specificHeat(): number {
    const total = this.total;
    let out = 0;
    for (const R of this.list) out += R.specificHeat * (R.volume / total);
    return out;
  }

  /** adjust_thermal_energy() */
  adjustThermalEnergy(J: number): void {
    const S = this.specificHeat();
    this.chemTemp = Math.max(2.7, Math.min(1000, this.chemTemp + J / (S * this.total)));
  }

  /** expose_temperature(): drift toward a temperature, at least a degree at a time */
  exposeTemperature(temperature: number, coeff = 0.02): void {
    const tempDelta = (temperature - this.chemTemp) * coeff;
    if (tempDelta > 0) this.chemTemp = Math.min(this.chemTemp + Math.max(tempDelta, 1), temperature);
    else this.chemTemp = Math.max(this.chemTemp + Math.min(tempDelta, -1), temperature);
    this.chemTemp = Math.round(this.chemTemp);
    this.handleReactions();
  }

  /** Heats or cools the mix by an amount (the chem heater, burners, lighters) */
  heat(amount: number): void {
    this.chemTemp = Math.max(0, this.chemTemp + amount);
    this.handleReactions();
  }

  /** add_reagent(): returns how much went in. The temperature evens out by specific heat */
  add(type: string, amount: number, data: Record<string, unknown> | null = null, reagtemp = 300, noReact = false): number {
    if (!amount || amount <= 0 || !Number.isFinite(amount)) return 0;
    const D = REAGENTS.get(type);
    if (!D) return 0;
    this.updateTotal();
    const cachedTotal = this.total;
    if (cachedTotal + amount > this.maxVolume) {
      // Doesn't fit in: the rest disappears
      amount = this.maxVolume - cachedTotal;
      if (amount <= 0) return 0;
    }
    const newTotal = cachedTotal + amount;
    let specificHeat = 0;
    let thermalEnergy = 0;
    for (const R of this.list) {
      specificHeat += R.specificHeat * (R.volume / newTotal);
      thermalEnergy += R.specificHeat * R.volume * this.chemTemp;
    }
    specificHeat += D.specificHeat * (amount / newTotal);
    thermalEnergy += D.specificHeat * amount * reagtemp;
    this.chemTemp = thermalEnergy / (specificHeat * newTotal);

    const existing = this.get(type);
    if (existing) {
      existing.volume += amount;
      this.updateTotal();
      this.owner?.onReagentChange?.();
      existing.onMerge(data, amount);
      if (!noReact) this.handleReactions();
      return amount;
    }
    const R = createReagent(type);
    this.list.push(R);
    R.holder = this;
    R.volume = amount;
    if (data) {
      R.data = data;
      R.onNew(data);
    }
    if (this.owner?.isType("/mob/living")) R.onMobAdd(this.owner as ReagentMob);
    this.updateTotal();
    this.owner?.onReagentChange?.();
    if (!noReact) this.handleReactions();
    return amount;
  }

  /** add_reagent_list() */
  addMany(list: Record<string, number> | null | undefined, data: Record<string, unknown> | null = null): void {
    if (!list) return;
    for (const [type, amount] of Object.entries(list)) this.add(type, Number(amount) || 0, data);
  }

  /** remove_reagent(): returns how much was taken. Reactions run afterwards unless this is a safe removal */
  remove(type: string, amount: number, safety = false): number {
    if (!Number.isFinite(amount) || amount < 0) return 0;
    const R = this.get(type);
    if (!R) return 0;
    amount = Math.max(0, Math.min(amount, R.volume));
    R.volume -= amount;
    this.updateTotal();
    if (!safety) this.handleReactions();
    this.owner?.onReagentChange?.();
    return amount;
  }

  /** remove_any(): a unit at a time from random reagents in turn */
  removeAny(amount = 1): number {
    let totalTransfered = 0;
    let current = rand(0, Math.max(0, this.list.length - 1));
    while (totalTransfered < amount) {
      if (this.total <= 0 || !this.list.length) break;
      if (current >= this.list.length) current = 0;
      this.remove(this.list[current].type, 1);
      current++;
      totalTransfered++;
      this.updateTotal();
    }
    this.handleReactions();
    return totalTransfered;
  }

  /** remove_all(): the same fraction of everything */
  removeAll(amount = 1): number {
    const total = this.total;
    if (total <= 0) return 0;
    const part = amount / total;
    for (const R of [...this.list]) this.remove(R.type, R.volume * part);
    this.updateTotal();
    this.handleReactions();
    return amount;
  }

  /** remove_all_type(): some of every reagent of a type (and its subtypes unless strict) */
  removeAllType(reagentType: string, amount: number, strict = false, safety = true): boolean {
    let removed = false;
    for (const R of [...this.list]) {
      if (strict ? R.type === reagentType : R.isType(reagentType)) removed = this.remove(R.type, amount, safety) > 0 || removed;
    }
    return removed;
  }

  /** isolate_reagent(): everything else goes */
  isolate(type: string): void {
    for (const R of [...this.list]) if (R.type !== type) this.delReagent(R.type);
  }

  /** del_reagent(): it leaves entirely, ending its effects on a living owner */
  delReagent(type: string): void {
    const R = this.get(type);
    if (!R) return;
    if (this.owner?.isType("/mob/living")) {
      const M = this.owner as ReagentMob;
      if (R.metabolizing) {
        R.metabolizing = false;
        R.onMobEndMetabolize(M);
      }
      R.onMobDelete(M);
    }
    const i = this.list.indexOf(R);
    if (i >= 0) this.list.splice(i, 1);
    R.holder = null;
    R.qdel();
    this.updateTotal();
    this.owner?.onReagentChange?.();
  }

  /** update_total(): anything under a tenth of a unit is gone */
  updateTotal(): void {
    for (const R of [...this.list]) if (R.volume < 0.1) this.delReagent(R.type);
  }

  /** clear_reagents() */
  clear(): void {
    for (const R of [...this.list]) this.delReagent(R.type);
  }

  /**
   * trans_to(): move some of everything, in proportion, into another holder. With a method, each reagent also
   * reacts with the target as it goes in. Returns how much moved
   */
  transferTo(target: Reagents, amount = 1, multiplier = 1, preserveData = true, noReact = false, method: ReagentMethod | null = null, showMessage = true, removeBlacklisted = false, transferedBy: Mob | null = null): number {
    const total = this.total;
    if (!total || amount < 0) return 0;
    const targetAtom = target.owner;
    if (transferedBy && targetAtom) {
      // log prints so admins can figure out who touched it last
      Reagents.addHiddenprint(targetAtom, transferedBy);
      logCombat(transferedBy, targetAtom, `transferred reagents (${this.logList()}) from ${this.owner?.name ?? "*null*"} to`);
    }
    amount = Math.min(amount, total, target.maxVolume - target.total);
    const part = amount / total;
    for (const T of [...this.list]) {
      if (removeBlacklisted && !T.canSynth) continue;
      const transferAmount = T.volume * part;
      target.add(T.type, transferAmount * multiplier, preserveData ? copyData(T) : null, this.chemTemp, true);
      if (method !== null && targetAtom) {
        target.reactSingle(T, targetAtom, method, part, showMessage);
        T.onTransfer(targetAtom, method, transferAmount * multiplier);
      }
      this.remove(T.type, transferAmount);
    }
    this.updateTotal();
    target.updateTotal();
    if (!noReact) {
      target.handleReactions();
      this.handleReactions();
    }
    return amount;
  }

  /** copy_to(): a copy of some of everything into another holder; nothing leaves this one */
  copyTo(target: Reagents, amount = 1, multiplier = 1, preserveData = true): number {
    const total = this.total;
    if (!total || amount < 0) return 0;
    amount = Math.min(amount, total, target.maxVolume - target.total);
    const part = amount / total;
    for (const T of [...this.list]) target.add(T.type, T.volume * part * multiplier, preserveData ? T.data : null);
    this.updateTotal();
    target.updateTotal();
    target.handleReactions();
    this.handleReactions();
    return amount;
  }

  /** trans_id_to(): move some of one reagent into another holder */
  transferIdTo(target: Reagents, type: string, amount = 1, preserveData = true): number {
    const have = this.amount(type);
    if (this.total <= 0 || !have || amount < 0) return 0;
    amount = Math.min(amount, have, target.maxVolume - target.total);
    const R = this.get(type)!;
    target.add(type, amount, preserveData ? R.data : null, this.chemTemp);
    this.remove(type, amount, true);
    this.updateTotal();
    target.updateTotal();
    target.handleReactions();
    return amount;
  }

  /** A detached copy, for scanners and previews */
  copy(): Reagents {
    const c = new Reagents(this.maxVolume, null);
    for (const R of this.list) {
      const clone = createReagent(R.type);
      clone.volume = R.volume;
      clone.data = copyData(R);
      clone.holder = c;
      c.list.push(clone);
    }
    c.chemTemp = this.chemTemp;
    return c;
  }

  /**
   * handle_reactions(): gather every reaction the mix meets the requirements of, carry out the one with the most extreme
   * temperature requirement a whole number of times, and repeat until nothing else reacts. A reaction that may not
   * happen inside a living mob stops the whole check there.
   */
  handleReactions(): void {
    if (this.noReact) return;
    const myAtom = this.owner;
    let reactionOccurred: boolean;
    do {
      reactionOccurred = false;
      const possible: Reaction[] = [];
      const seen = new Set<Reaction>();
      for (const R of this.list) {
        for (const rx of reactionsByReagent.get(R.type) ?? []) {
          if (seen.has(rx)) continue;
          seen.add(rx);
          if (!Object.entries(rx.required).every(([p, need]) => this.has(p, need))) continue;
          if (!Object.entries(rx.catalysts).every(([p, need]) => this.has(p, need))) continue;
          let matchingContainer = false;
          let matchingOther = false;
          if (myAtom) {
            if (!rx.requiredContainer || myAtom.type === rx.requiredContainer) matchingContainer = true;
            // Some reactions don't happen inside mobs
            if (myAtom.isType("/mob/living") && !rx.mobReact) return;
            if (!rx.requiredOther) matchingOther = true;
            else if (myAtom.isType("/obj/item/slime_extract") && (myAtom as Atom & { uses: number }).uses > 0) matchingOther = true;
          } else {
            if (!rx.requiredContainer) matchingContainer = true;
            if (!rx.requiredOther) matchingOther = true;
          }
          const temp = rx.requiredTemp;
          const meetsTemp = temp === 0 || (rx.isColdRecipe && this.chemTemp <= temp) || (!rx.isColdRecipe && this.chemTemp >= temp);
          if (matchingContainer && matchingOther && meetsTemp) possible.push(rx);
        }
      }
      if (!possible.length) break;
      // The reaction with the most extreme temperature requirement wins
      let selected = possible[0];
      for (const competitor of possible) {
        if (selected.isColdRecipe) {
          if (competitor.requiredTemp <= selected.requiredTemp) selected = competitor;
        } else if (competitor.requiredTemp >= selected.requiredTemp) selected = competitor;
      }
      this.react(selected);
      reactionOccurred = true;
    } while (reactionOccurred);
    this.updateTotal();
  }

  private react(rx: Reaction): void {
    let multiplier = Infinity;
    for (const [p, need] of Object.entries(rx.required)) multiplier = Math.min(multiplier, Math.floor(this.amount(p) / need + 1e-9));
    for (const [p, need] of Object.entries(rx.required)) this.remove(p, multiplier * need, true);
    for (const [p, n] of Object.entries(rx.results)) {
      multiplier = Math.max(multiplier, 1);
      SSblackbox.recordFeedback(FeedbackType.Tally, "chemical_reaction", n * multiplier, p);
      this.add(p, n * multiplier, null, this.chemTemp, true);
    }
    const myAtom = this.owner;
    if (myAtom) {
      // No bubbling mobs
      if (!myAtom.isType("/mob")) {
        if (rx.mixSound) myAtom.playSound(rx.mixSound, 80, true);
        world.visibleMessage(myAtom, `<span class='notice'>[${"⚗"}] ${escapeHtml(rx.mixMessage)}</span>`, undefined, undefined, null, 4);
      }
      if (myAtom.isType("/obj/item/slime_extract")) {
        const ME2 = myAtom as Atom & { uses: number };
        ME2.uses--;
        // The slime core is spent
        if (ME2.uses <= 0) {
          world.visibleMessage(myAtom, `<span class='notice'>[${"⚗"}] The ${escapeHtml(myAtom.name)}'s power is consumed in the reaction.</span>`, undefined, undefined, null, 4);
          myAtom.name = "used slime extract";
          myAtom.desc = "This extract has been used up.";
        }
      }
    }
    SPECIAL_REACTIONS.get(rx.path)?.(this, multiplier);
    world.events.emit("reaction", this, rx, multiplier);
  }

  /** reaction(): every reagent touches something, in the given way */
  reaction(A: Atom, method = ReagentMethod.Touch, volumeModifier = 1, showMessage = true): void {
    if (A.isType("/mob/living") && method === ReagentMethod.Ingest) world.events.emit("taste", A, this);
    for (const R of [...this.list]) this.reactSingle(R, A, method, volumeModifier, showMessage, false);
  }

  /** react_single(): one reagent touches something */
  reactSingle(R: Reagent, A: Atom, method = ReagentMethod.Touch, volumeModifier = 1, showMessage = true, taste = true): void {
    if (A.isType("/mob/living")) {
      if (taste && method === ReagentMethod.Ingest) world.events.emit("taste", A, this);
      const L = A as ReagentMob & { getPermeabilityProtection(): number };
      const touchProtection = method === ReagentMethod.Vapor ? L.getPermeabilityProtection() : 0;
      R.reactionMob(L, method, R.volume * volumeModifier, showMessage, touchProtection);
    } else if (A.isTurf()) {
      R.reactionTurf(A as Turf, R.volume * volumeModifier);
    } else if (A.isType("/obj")) {
      R.reactionObj(A as Obj, R.volume * volumeModifier);
    }
  }

  /**
   * metabolize(): every reagent's on_mob_life(), with overdoses and new addictions when the liver lets it, then
   * every sixth tick each addiction moves a stage on. Without a working liver only self-consuming reagents work
   */
  metabolize(C: Metabolizer, canOverdose = false, liverless = false): void {
    this.exposeTemperature(C.bodytemperature, 0.25);
    for (const R of [...this.list]) {
      if (R.holder !== this) continue;
      if (C.reagentCheck?.(R)) continue;
      if (liverless && !R.selfConsuming) continue;
      if (!R.metabolizing) {
        R.metabolizing = true;
        R.onMobMetabolize(C);
      }
      if (canOverdose) {
        if (R.overdoseThreshold && R.volume >= R.overdoseThreshold && !R.overdosed) {
          R.overdosed = true;
          R.overdoseStart(C);
          log(LogCategory.Game, `${C.userkey ?? "npc"}/${C.name} has started overdosing on ${R.name} at ${R.volume} units.`);
        }
        if (R.addictionThreshold && R.volume >= R.addictionThreshold && !this.addictionList.some((A) => R.isType(A.type))) {
          this.addictionList.push(createReagent(R.type));
          // COMSIG_CARBON_GAIN_ADDICTION, from the newer /tg/station (the burdened read it)
          world.events.emit("carbonGainAddiction", C, R.type);
          log(LogCategory.Game, `${C.userkey ?? "npc"}/${C.name} has become addicted to ${R.name} at ${R.volume} units.`);
        }
        if (R.overdosed) R.overdoseProcess(C);
        // You're satisfied for a good while
        for (const A of this.addictionList) if (R.isType(A.type)) A.addictionStage = -15;
      }
      R.onMobLife(C);
    }
    // The reagents adjust damage without updating health each time
    C.updateHealth?.();
    if (canOverdose) {
      if (this.addictionTick === 6) {
        this.addictionTick = 1;
        for (const R of [...this.addictionList]) {
          R.addictionStage++;
          const stage = R.addictionStage;
          if (stage >= 1 && stage < 10) R.addictionActStage1(C);
          else if (stage >= 10 && stage < 20) R.addictionActStage2(C);
          else if (stage >= 20 && stage < 30) R.addictionActStage3(C);
          else if (stage >= 30 && stage < 40) R.addictionActStage4(C);
          else if (stage >= 40) this.removeAddiction(R);
          else world.events.emit("clearMoodEvent", C, `${R.type}_overdose`);
        }
      }
      this.addictionTick++;
    }
    this.updateTotal();
  }

  /** add an addiction directly (the Junkie quirk) */
  addAddiction(type: string): Reagent {
    const existing = this.addictionList.find((A) => A.type === type);
    if (existing) return existing;
    const R = createReagent(type);
    this.addictionList.push(R);
    world.events.emit("carbonGainAddiction", this.owner, type);
    return R;
  }

  /** remove_addiction() */
  removeAddiction(R: Reagent): void {
    (this.owner as ReagentMob | null)?.toChat?.(`<span class='notice'>You feel like you've gotten over your need for ${escapeHtml(R.name)}.</span>`);
    world.events.emit("clearMoodEvent", this.owner, `${R.type}_overdose`);
    const i = this.addictionList.indexOf(R);
    if (i >= 0) {
      this.addictionList.splice(i, 1);
      // COMSIG_CARBON_LOSE_ADDICTION, from the newer /tg/station (the burdened read it)
      world.events.emit("carbonLoseAddiction", this.owner, R.type);
    }
    R.qdel();
  }

  /** end_metabolization(): the liver stopped, so trait-giving reagents stop too (self-consuming ones carry on) */
  endMetabolization(C: ReagentMob, keepLiverless = true): void {
    for (const R of this.list) {
      if (keepLiverless && R.selfConsuming) continue;
      if (R.metabolizing) {
        R.metabolizing = false;
        R.onMobEndMetabolize(C);
      }
    }
  }

  /** conditional_update_move() */
  conditionalUpdateMove(A: Atom, running = false): void {
    for (const R of [...this.list]) R.onMove(A, running);
    this.updateTotal();
  }

  /** conditional_update() */
  conditionalUpdate(A: Atom): void {
    for (const R of [...this.list]) R.onUpdate(A);
    this.updateTotal();
  }

  /** The container was caught in an explosion */
  exAct(severity: number): void {
    for (const R of [...this.list]) R.onExAct(severity);
  }

  /** What a scanner sees */
  describe(): string {
    if (!this.list.length) return "Nothing.";
    return this.list.map((R) => `${R.volume.toFixed(1)} units of ${escapeHtml(R.name)}`).join(", ");
  }

  /** mix_color_from_reagents(): the colour of the mix, weighted by volume */
  mixColor(): string {
    const total = this.total;
    if (total <= 0) return "#ffffff";
    let r = 0;
    let g = 0;
    let b = 0;
    for (const R of this.list) {
      const n = parseInt(R.color.slice(1).padEnd(6, "0").slice(0, 6), 16);
      const w = R.volume / total;
      r += ((n >> 16) & 255) * w;
      g += ((n >> 8) & 255) * w;
      b += (n & 255) * w;
    }
    return `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;
  }

  /**
   * generate_taste_message(): the tastes at least minimum_percent strong. Nutriment carries its own tastes in its
   * data
   */
  tasteMessage(minimumPercent = 15): string {
    const out: string[] = [];
    const tastes = new Map<string, number>();
    if (minimumPercent <= 100) {
      for (const R of this.list) {
        if (!R.tasteMult) continue;
        if (R.isType("/datum/reagent/consumable/nutriment")) {
          for (const [taste, ratio] of Object.entries(R.data ?? {})) {
            tastes.set(taste, (tastes.get(taste) ?? 0) + Number(ratio) * R.tasteMult * R.volume);
          }
        } else {
          tastes.set(R.tasteDescription, (tastes.get(R.tasteDescription) ?? 0) + R.volume * R.tasteMult);
        }
      }
      let totalTaste = 0;
      for (const v of tastes.values()) totalTaste += v;
      if (totalTaste > 0) {
        for (const [tasteDesc, amount] of tastes) {
          const percent = (amount / totalTaste) * 100;
          if (percent < minimumPercent) continue;
          let intensityDesc = "a hint of";
          if (percent > minimumPercent * 2 || percent === 100) intensityDesc = "";
          else if (percent > minimumPercent * 3) intensityDesc = "the strong flavor of";
          out.push(intensityDesc ? `${intensityDesc} ${tasteDesc}` : tasteDesc);
        }
      }
    }
    return out.length ? englishList(out) : "something indescribable";
  }
}

export function reagentName(type: string): string {
  return REAGENTS.get(type)?.name ?? type.split("/").pop() ?? type;
}

// Seeds and plant genes, from modules/hydroponics/seeds.dm and plant_genes.dm, plus seedify() from
// seed_extractor.dm. A seed packet carries its plant's stats (lifespan, endurance, maturation, production, yield,
// potency, weed rate and chance) and a list of genes: one core gene per stat, reagent genes for what the produce
// contains, and trait genes that change how the produce behaves (glowing, slipping, squashing and so on).
// The gene behaviours that act on produce call into botany/grown.ts through the GrownLike interface.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { REAGENTS, reagentName, randomReagentId } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import type { Reagents } from "../reagents/holder";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { makeSlippery } from "../components/slippery";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { chemSmokeSpread } from "../reagents/special";
import { GasMixture, ONE_ATMOSPHERE, T20C } from "../atmos/gas";
import { airUpdateTurf, assumeAir, returnAir } from "../atmos/air";
import { MIASMA_CORPSE_MOLES } from "../components/rot";
import { SSobj } from "../../controllers/subsystems";
import { pick, prob, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** What the gene behaviours need from a piece of produce (botany/grown.ts) */
export interface GrownLike extends Item {
  seed: Seed | null;
  reagents: Reagents;
  trash?: string | Item | null;
  squash(target: Atom): void;
}

// ---- genes ----
export abstract class PlantGene {
  path = "/datum/plant_gene";
  name = "";
  getName() {
    return this.name;
  }
  canAdd(S: Seed) {
    return !S.isType("/obj/item/seeds/sample");
  }
  abstract copy(): PlantGene;
  applyVars(_S: Seed) {}
  is(path: string) {
    return this.path === path || this.path.startsWith(path + "/");
  }
}

/** Core genes hold one of the seven stats */
export class CoreGene extends PlantGene {
  value: number;
  stat: keyof Pick<Seed, "lifespan" | "endurance" | "production" | "yield" | "potency" | "weedRate" | "weedChance">;
  constructor(path: string, value?: number | null) {
    super();
    this.path = path;
    const v = resolvedVars(path);
    this.name = String(v.name ?? "");
    this.value = value ?? Number(v.value ?? 0);
    this.stat = CORE_STAT[path];
  }
  override getName() {
    return `${this.name} ${this.value}`;
  }
  override canAdd(S: Seed) {
    if (!super.canAdd(S)) return false;
    return !!S.getGene(this.path);
  }
  applyStat(S: Seed) {
    S[this.stat] = this.value;
  }
  copy() {
    return new CoreGene(this.path, this.value);
  }
}
const CORE_STAT: Record<string, CoreGene["stat"]> = {
  "/datum/plant_gene/core/lifespan": "lifespan",
  "/datum/plant_gene/core/endurance": "endurance",
  "/datum/plant_gene/core/production": "production",
  "/datum/plant_gene/core/yield": "yield",
  "/datum/plant_gene/core/potency": "potency",
  "/datum/plant_gene/core/weed_rate": "weedRate",
  "/datum/plant_gene/core/weed_chance": "weedChance",
};

/** Reagent genes: amount in the produce = 1 + round(potency * rate) */
export class ReagentGene extends PlantGene {
  override path = "/datum/plant_gene/reagent";
  override name = "Nutriment";
  reagentId = "/datum/reagent/consumable/nutriment";
  rate = 0.04;
  constructor(reagentId?: string | null, rate = 0) {
    super();
    if (reagentId && rate) {
      this.setReagent(reagentId);
      this.rate = rate;
    }
  }
  override getName() {
    return `${this.name} production ${Math.round(this.rate * 10000) / 100}%`;
  }
  setReagent(id: string) {
    this.reagentId = id;
    this.name = REAGENTS.has(id) ? reagentName(id) : "UNKNOWN";
  }
  override canAdd(S: Seed) {
    if (!super.canAdd(S)) return false;
    return !S.genes.some((g) => g instanceof ReagentGene && g.reagentId === this.reagentId);
  }
  copy() {
    const g = new ReagentGene();
    g.name = this.name;
    g.reagentId = this.reagentId;
    g.rate = this.rate;
    return g;
  }
}

/** Trait genes: each changes something about the produce */
export class TraitGene extends PlantGene {
  rate = 0.05;
  examineLine = "";
  traitId: string | null = null;
  constructor(path: string) {
    super();
    this.path = path;
    const v = resolvedVars(path);
    this.name = String(v.name ?? "");
    this.rate = Number(v.rate ?? 0.05);
    this.examineLine = String(v.examineLine ?? "");
    this.traitId = (v.traitId as string | null) ?? null;
  }
  override canAdd(S: Seed) {
    if (!super.canAdd(S)) return false;
    for (const R of S.genes) {
      if (!(R instanceof TraitGene)) continue;
      if (this.traitId && R.traitId === this.traitId) return false;
      if (this.path === R.path) return false;
    }
    // repeated_harvest/can_add(): replica pods can't be made perennial
    if (this.path === "/datum/plant_gene/trait/repeated_harvest" && S.isType("/obj/item/seeds/replicapod")) return false;
    return true;
  }
  copy() {
    const g = new TraitGene(this.path);
    g.rate = this.rate;
    return g;
  }
  override applyVars(S: Seed) {
    // fire_resistance/apply_vars()
    if (this.is("/datum/plant_gene/trait/fire_resistance")) S.resistanceFlags |= FIRE_PROOF;
  }
  // glow.dm procs
  glowRange(S: Seed) {
    return 1.4 + S.potency * this.rate;
  }
  glowPower(S: Seed) {
    if (this.path === "/datum/plant_gene/trait/glow/shadow") return -Math.max(S.potency * (this.rate * 0.2), 0.2);
    return Math.max(S.potency * (this.rate + 0.01), 0.1);
  }
  glowColor(): string | null {
    const c = resolvedVars(this.path).glowColor;
    return typeof c === "string" ? c : null;
  }

  /** on_new(): the produce has just been grown */
  onNew(G: GrownLike) {
    const S = G.seed!;
    switch (true) {
      case this.is("/datum/plant_gene/trait/slip"): {
        if (pathOf(G.trash)?.startsWith("/obj/item/grown")) return;
        let stun = S.potency * this.rate;
        if (!G.isType("/obj/item/grown/bananapeel") && !G.reagents?.has("/datum/reagent/lube")) stun /= 3;
        makeSlippery(G, Math.min(stun, 14000), 0, (m) => {
          for (const T of S.genes) if (T instanceof TraitGene) T.onSlip(G, m);
        });
        return;
      }
      case this.is("/datum/plant_gene/trait/glow"):
        G.lightRange = this.glowRange(S);
        G.lightPower = this.glowPower(S);
        if (this.glowColor()) G.lightColor = this.glowColor()!;
        G.changed();
        return;
      case this.is("/datum/plant_gene/trait/noreact"):
        G.reagents.noReact = true;
        return;
      case this.is("/datum/plant_gene/trait/maxchem"):
        G.reagents.maxVolume *= this.rate;
        return;
      case this.is("/datum/plant_gene/trait/fire_resistance"):
        G.resistanceFlags |= FIRE_PROOF;
        return;
    }
  }
  onConsume(G: GrownLike, target: Living) {
    // cell_charge: eating the last bite charges every cell the eater carries
    if (!this.is("/datum/plant_gene/trait/cell_charge") || G.reagents.total) return;
    let recharged = false;
    for (const C of allContents(target)) {
      if (!C.isType("/obj/item/stock_parts/cell")) continue;
      const cell = C as Item & { charge: number; maxcharge: number };
      const newcharge = Math.min(S0(G).potency * 0.01 * cell.maxcharge, cell.maxcharge);
      if (cell.charge < newcharge) {
        cell.charge = newcharge;
        cell.loc?.updateIcon();
        cell.updateIcon();
        recharged = true;
      }
    }
    if (recharged) target.toChat("<span class='notice'>Your batteries are recharged!</span>");
  }
  onSlip(G: GrownLike, C: Mob) {
    const S = S0(G);
    switch (true) {
      case this.is("/datum/plant_gene/trait/squash"):
        G.squash(C);
        return;
      case this.is("/datum/plant_gene/trait/cell_charge"): {
        const power = S.potency * this.rate;
        if (prob(power) && C instanceof Carbon) C.electrocuteAct(Math.floor(power), G, 1, true);
        return;
      }
      case this.is("/datum/plant_gene/trait/teleport"): {
        const radius = Math.max(Math.floor(S.potency / 10), 1);
        const T = C.getTurf();
        C.toChat("<span class='warning'>You slip through spacetime!</span>");
        if (T) doTeleport(C, T, { precision: radius, channel: TELEPORT_CHANNEL_BLUESPACE });
        if (prob(50)) {
          if (T) doTeleport(G, T, { precision: radius, channel: TELEPORT_CHANNEL_BLUESPACE });
        } else {
          if (T) world.spawn("/obj/effect/decal/cleanable/molten_object", T);
          G.qdel();
        }
        return;
      }
      case this.is("/datum/plant_gene/trait/stinging"):
        this.onThrowImpact(G, C);
        return;
    }
  }
  onSquash(G: GrownLike, target: Atom) {
    const S = S0(G);
    switch (true) {
      case this.is("/datum/plant_gene/trait/cell_charge"): {
        if (!(target instanceof Carbon)) return;
        const power = S.potency * this.rate;
        if (prob(power)) target.electrocuteAct(Math.floor(power), G, 1, true);
        return;
      }
      case this.is("/datum/plant_gene/trait/teleport"): {
        if (!(target instanceof Living)) return;
        const T = target.getTurf();
        if (!T) return;
        world.spawn("/obj/effect/decal/cleanable/molten_object", T); // Leave a pile of goo behind for dramatic effect...
        doTeleport(target, T, { precision: Math.max(Math.floor(S.potency / 10), 1), channel: TELEPORT_CHANNEL_BLUESPACE });
        return;
      }
      case this.is("/datum/plant_gene/trait/noreact"):
        G.reagents.noReact = false;
        G.reagents.handleReactions();
        return;
      case this.is("/datum/plant_gene/trait/smoke"): {
        const where = target.getTurf();
        if (where) chemSmokeSpread(where, G.reagents, Math.round(Math.sqrt(S.potency * 0.1)));
        G.reagents.clear();
        return;
      }
    }
  }
  onAttackBy(G: GrownLike, I: Item, user: Mob) {
    // battery: five lengths of cable turn the produce into a plant cell
    if (!this.is("/datum/plant_gene/trait/battery") || !I.isType("/obj/item/stack/cable_coil")) return;
    const C = I as Item & { use(n: number): boolean };
    if (!C.use(5)) return void user.toChat(`<span class='warning'>You need five lengths of cable to make a ${e(G.name)} battery!</span>`);
    user.toChat(`<span class='notice'>You add some cable to ${e(G.name)} and slide it inside the battery encasing.</span>`);
    const cell = world.spawn<Item & { maxcharge: number; charge: number; rigged?: boolean }>("/obj/item/stock_parts/cell/potato", user.getTurf());
    cell.iconState = G.iconState;
    const S = S0(G);
    cell.maxcharge = S.potency * 20;
    // The secret of potato supercells!
    const CG = S.getGene("/datum/plant_gene/trait/cell_charge") as TraitGene | null;
    if (CG) cell.maxcharge *= CG.rate * 100;
    cell.charge = cell.maxcharge;
    cell.name = `${G.name} battery`;
    cell.desc = `A rechargeable plant-based power cell. This one has a rating of ${displayEnergy(cell.maxcharge)}, and you should not swallow it.`;
    if (G.reagents.amount("/datum/reagent/toxin/plasma") >= 2) cell.rigged = true;
    cell.changed();
    G.qdel();
  }
  onThrowImpact(G: GrownLike, target: Atom) {
    // stinging: thrown (or slipped on) produce injects its contents
    if (!this.is("/datum/plant_gene/trait/stinging") || !(target instanceof Living) || !G.reagents?.total) return;
    const L = target as Living & { reagents?: Reagents };
    if (!L.reagents || !L.canInject(null, false)) return;
    const amount = Math.max(1, S0(G).potency * 0.2);
    const fraction = Math.min(amount / G.reagents.total, 1);
    G.reagents.reaction(L, ReagentMethod.Inject, fraction);
    G.reagents.transferTo(L.reagents, amount);
    target.toChat(`<span class='danger'>You are pricked by ${e(G.name)}!</span>`);
  }
}
const S0 = (G: GrownLike) => G.seed!;
const FIRE_PROOF = 1 << 1;
function allContents(a: Atom): Atom[] {
  const out: Atom[] = [];
  const walk = (x: Atom) => {
    for (const c of x.contents) {
      out.push(c);
      walk(c);
    }
  };
  walk(a);
  return out;
}
/** DisplayEnergy() */
function displayEnergy(units: number) {
  const j = units * 20;
  if (j < 1000) return `${j} J`;
  if (j < 1e6) return `${Math.round(j / 100) / 10} kJ`;
  if (j < 1e9) return `${Math.round(j / 1e5) / 10} MJ`;
  return `${Math.round(j / 1e8) / 10} GJ`;
}

/** A gene by type path, as it'd be made from a seed's genes list */
export function makeGene(path: string): PlantGene | null {
  if (path in CORE_STAT) return new CoreGene(path);
  if (path.startsWith("/datum/plant_gene/reagent")) return new ReagentGene();
  if (path.startsWith("/datum/plant_gene/trait")) return new TraitGene(path);
  return null;
}

// ---- seeds ----
export class Seed extends Item {
  override type = "/obj/item/seeds";
  plantname = "Plants";
  product: string | null = null;
  species = "";
  growingIcon = "icons/obj/hydroponics/growing";
  iconGrow: string | null = null;
  iconDead: string | null = null;
  iconHarvest: string | null = null;
  lifespan = 25;
  endurance = 15;
  maturation = 6;
  production = 6;
  yield = 3;
  potency = 10;
  growthstages = 6;
  rarity = 0;
  mutatelist: unknown[] = [];
  /** The typetree hands us type paths; initialize() turns them into gene objects */
  genes: PlantGene[] = [];
  reagentsAdd: Record<string, number> = {};
  weedRate = 1;
  weedChance = 5;
  /** Copy() builds a seed without its default genes */
  noGenes = false;

  override initialize() {
    super.initialize();
    this.pixelX = rand(-8, 8);
    this.pixelY = rand(-8, 8);
    this.product = pathOf(this.product);
    this.mutatelist = (this.mutatelist ?? []).map(pathOf).filter((p): p is string => !!p);
    if (!this.iconGrow) this.iconGrow = `${this.species}-grow`;
    if (!this.iconDead) this.iconDead = `${this.species}-dead`;
    const rawGenes = (this.genes as unknown[] ?? []).map(pathOf).filter((p): p is string => !!p);
    this.genes = [];
    for (const p of rawGenes) {
      const g = makeGene(p);
      if (g) this.genes.push(g);
    }
    if (!this.iconHarvest && !this.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism") && this.yield !== -1) this.iconHarvest = `${this.species}-harvest`;
    const raw = (this.reagentsAdd ?? {}) as Record<string, unknown>;
    this.reagentsAdd = {};
    for (const [k, v] of Object.entries(raw)) this.reagentsAdd[pathOf(k) ?? k] = Number(v);
    if (!this.noGenes) {
      this.genes.push(new CoreGene("/datum/plant_gene/core/lifespan", this.lifespan));
      this.genes.push(new CoreGene("/datum/plant_gene/core/endurance", this.endurance));
      this.genes.push(new CoreGene("/datum/plant_gene/core/weed_rate", this.weedRate));
      this.genes.push(new CoreGene("/datum/plant_gene/core/weed_chance", this.weedChance));
      if (this.yield !== -1) {
        this.genes.push(new CoreGene("/datum/plant_gene/core/yield", this.yield));
        this.genes.push(new CoreGene("/datum/plant_gene/core/production", this.production));
      }
      if (this.potency !== -1) this.genes.push(new CoreGene("/datum/plant_gene/core/potency", this.potency));
      for (const [id, rate] of Object.entries(this.reagentsAdd)) this.genes.push(new ReagentGene(id, rate));
    }
  }
  /** Copy(): the same seed with the same stats and genes */
  copy(): Seed {
    const S = world.spawn<Seed>(this.type, null, { noGenes: true });
    S.lifespan = this.lifespan;
    S.endurance = this.endurance;
    S.maturation = this.maturation;
    S.production = this.production;
    S.yield = this.yield;
    S.potency = this.potency;
    S.weedRate = this.weedRate;
    S.weedChance = this.weedChance;
    S.genes = this.genes.map((g) => g.copy());
    S.reagentsAdd = { ...this.reagentsAdd };
    this.onCopy(S);
    return S;
  }
  /** Subtypes with their own state carry it over (kudzu mutations) */
  onCopy(_S: Seed) {}
  getGene(path: string): PlantGene | null {
    return this.genes.find((g) => g.is(path)) ?? null;
  }
  reagentsFromGenes() {
    this.reagentsAdd = {};
    for (const g of this.genes) if (g instanceof ReagentGene) this.reagentsAdd[g.reagentId] = g.rate;
  }
  mutate(lifemut = 2, endmut = 5, productmut = 1, yieldmut = 2, potmut = 25, wrmut = 2, wcmut = 5, traitmut = 0) {
    this.adjustLifespan(rand(-lifemut, lifemut));
    this.adjustEndurance(rand(-endmut, endmut));
    this.adjustProduction(rand(-productmut, productmut));
    this.adjustYield(rand(-yieldmut, yieldmut));
    this.adjustPotency(rand(-potmut, potmut));
    this.adjustWeedRate(rand(-wrmut, wrmut));
    this.adjustWeedChance(rand(-wcmut, wcmut));
    if (prob(traitmut)) this.addRandomTraits(1, 1);
  }
  /** bullet_act(): works with the Somatoray to modify plant variables; the yield mode has diminishing returns */
  override bulletAct(proj: Projectile, defZone: string | null = null): BulletAct | false {
    if (!proj.isType("/obj/item/projectile/energy/florayield")) return super.bulletAct(proj, defZone);
    const tray = this.loc as (Atom & { rating?: number }) | null;
    const rating = tray?.isType("/obj/machinery/hydroponics") ? Number(tray.rating ?? 1) : 1;
    // Oh god don't divide by zero you'll doom us all
    if (this.yield === 0) this.adjustYield(1 * rating);
    // This formula gives you diminishing returns based on yield. 100% with 1 yield, decreasing to 25%, 11%, 6, 4, 2...
    else if (prob((1 / (this.yield * this.yield)) * 100)) this.adjustYield(1 * rating);
    return false;
  }

  // ---- harvest ----
  getYield(): number {
    let y = this.yield;
    const parent = this.loc as Atom & { yieldmod?: number } | null;
    if (parent?.isType?.("/obj/machinery/hydroponics")) {
      const mod = Number(parent.yieldmod ?? 1);
      if (mod === 0) y = Math.min(y, 1);
      else y *= mod;
    }
    return y;
  }
  /** harvest(): the produce comes out next to whoever picks it (or the tray, if they're further away) */
  harvest(user: Mob): Item[] {
    const parent = this.loc as Atom & { updateTray(u: Mob | null): void };
    const out = (user.adjacent(parent) ? user.loc : parent.loc) ?? parent.getTurf();
    const result: Item[] = [];
    let n = 0;
    let productName = "";
    while (n < this.getYield() && this.product && typeExists(this.product)) {
      const tProd = world.spawn<Item>(this.product, out, { seedSource: this });
      result.push(tProd);
      n++;
      productName = tProd.name;
    }
    if (this.getYield() >= 1) SSblackbox.recordFeedback(FeedbackType.Tally, "food_harvested", this.getYield(), productName);
    parent.updateTray(user);
    return result;
  }
  /** prepare_result(): reagents into a fresh piece of produce, 1 + round(potency * rate) of each */
  prepareResult(T: Item & { reagents?: Reagents; tastes?: Record<string, number> | null }) {
    if (!T.reagents) return;
    for (const [rid, rate] of Object.entries(this.reagentsAdd)) {
      const amount = 1 + Math.round(this.potency * rate);
      let data: Record<string, unknown> | null = null;
      if (rid === "/datum/reagent/blood") data = { bloodType: "O-" };
      if ((rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") && T.isType("/obj/item/reagent_containers/food/snacks/grown")) data = T.tastes ? { tastes: T.tastes } : null;
      T.reagents.add(rid, amount, data ?? undefined);
    }
  }

  // ---- setters, clamped like the original ----
  private syncCore(path: string, v: number) {
    const C = this.getGene(path);
    if (C instanceof CoreGene) C.value = v;
  }
  adjustYield(n: number) {
    this.setYield(this.yield + n);
  }
  setYield(n: number) {
    if (this.yield === -1) return;
    this.yield = clamp(n, 0, 10);
    if (this.yield <= 0 && this.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism")) this.yield = 1;
    this.syncCore("/datum/plant_gene/core/yield", this.yield);
  }
  adjustLifespan(n: number) {
    this.setLifespan(this.lifespan + n);
  }
  setLifespan(n: number) {
    this.lifespan = clamp(n, 10, 100);
    this.syncCore("/datum/plant_gene/core/lifespan", this.lifespan);
  }
  adjustEndurance(n: number) {
    this.setEndurance(this.endurance + n);
  }
  setEndurance(n: number) {
    this.endurance = clamp(n, 10, 100);
    this.syncCore("/datum/plant_gene/core/endurance", this.endurance);
  }
  adjustProduction(n: number) {
    this.setProduction(this.production + n);
  }
  setProduction(n: number) {
    if (this.yield === -1) return;
    this.production = clamp(n, 1, 10);
    this.syncCore("/datum/plant_gene/core/production", this.production);
  }
  adjustPotency(n: number) {
    this.setPotency(this.potency + n);
  }
  setPotency(n: number) {
    if (this.potency === -1) return;
    this.potency = clamp(n, 0, 100);
    this.syncCore("/datum/plant_gene/core/potency", this.potency);
  }
  adjustWeedRate(n: number) {
    this.setWeedRate(this.weedRate + n);
  }
  setWeedRate(n: number) {
    this.weedRate = clamp(n, 0, 10);
    this.syncCore("/datum/plant_gene/core/weed_rate", this.weedRate);
  }
  adjustWeedChance(n: number) {
    this.setWeedChance(this.weedChance + n);
  }
  setWeedChance(n: number) {
    this.weedChance = clamp(n, 0, 67);
    this.syncCore("/datum/plant_gene/core/weed_chance", this.weedChance);
  }

  /** get_analyzer_text() */
  analyzerText(): string {
    if (this.isType("/obj/item/seeds/sample")) return " The DNA of this sample is damaged beyond recovery, it can't support life on its own.\n*---------*";
    const lines: string[] = [];
    const weed = this.getGene("/datum/plant_gene/trait/plant_type/weed_hardy");
    const fungal = this.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism");
    const alien = this.getGene("/datum/plant_gene/trait/plant_type/alien_properties");
    if (!weed && !fungal && !alien) lines.push("- Plant type: Normal plant");
    if (weed) lines.push("- Plant type: Weed. Can grow in nutrient-poor soil.");
    if (fungal) lines.push("- Plant type: Mushroom. Can grow in dry soil.");
    if (alien) lines.push("- Plant type: <span class='warning'>UNKNOWN</span> ");
    if (this.potency !== -1) lines.push(`- Potency: ${this.potency}`);
    if (this.yield !== -1) lines.push(`- Yield: ${this.yield}`);
    lines.push(`- Maturation speed: ${this.maturation}`);
    if (this.yield !== -1) lines.push(`- Production speed: ${this.production}`);
    lines.push(`- Endurance: ${this.endurance}`);
    lines.push(`- Lifespan: ${this.lifespan}`);
    lines.push(`- Weed Growth Rate: ${this.weedRate}`);
    lines.push(`- Weed Vulnerability: ${this.weedChance}`);
    if (this.rarity) lines.push(`- Species Discovery Value: ${this.rarity}`);
    const traits = this.genes.filter((g) => g instanceof TraitGene && !g.is("/datum/plant_gene/trait/plant_type")).map((g) => ` ${g.getName()}`).join("");
    lines.push(`- Plant Traits:${traits}`);
    lines.push("*---------*");
    return lines.join("\n");
  }
  /** on_chem_reaction(): some seeds react to what's poured on their tray (kudzu) */
  onChemReaction(_S: Reagents) {}

  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/plant_analyzer")) {
      user.toChat(`<span class='info'>*---------*\n This is a <span class='name'>${e(this.name)}</span>.</span>`);
      const text = this.analyzerText();
      if (text) user.toChat(`<span class='notice'>${text.replace(/\n/g, "<br>")}</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  // ---- random seeds (grown/random.dm) ----
  randomizeStats() {
    this.setLifespan(rand(25, 60));
    this.setEndurance(rand(15, 35));
    this.setProduction(rand(2, 10));
    this.setYield(rand(1, 10));
    this.setPotency(rand(10, 35));
    this.setWeedRate(rand(1, 10));
    this.setWeedChance(rand(5, 100));
    this.maturation = rand(6, 12);
  }
  addRandomReagents(lower = 0, upper = 2) {
    const n = rand(lower, upper);
    for (let i = 0; i < n; i++) {
      const R = new ReagentGene(randomReagentId(), rand(4, 15) * 0.01);
      if (R.canAdd(this)) this.genes.push(R);
    }
    this.reagentsFromGenes();
  }
  addRandomTraits(lower = 0, upper = 2) {
    const pool = subtypesOf("/datum/plant_gene/trait").filter((p) => !p.startsWith("/datum/plant_gene/trait/plant_type"));
    const n = rand(lower, upper);
    for (let i = 0; i < n; i++) {
      const T = new TraitGene(pick(pool));
      if (T.canAdd(this)) this.genes.push(T);
    }
  }
  addRandomPlantType(normalPlantChance = 75) {
    if (!prob(normalPlantChance)) return;
    const P = new TraitGene(pick(subtypesOf("/datum/plant_gene/trait/plant_type")));
    if (P.canAdd(this)) this.genes.push(P);
  }
}

/** grown/random.dm: a seed of the strange variety */
export class RandomSeed extends Seed {
  override type = "/obj/item/seeds/random";
  override initialize() {
    super.initialize();
    if (this.noGenes) return;
    this.randomizeStats();
    if (prob(60)) this.addRandomReagents(1, 3);
    if (prob(50)) this.addRandomTraits(1, 2);
    this.addRandomPlantType(35);
  }
}

/** misc.dm starthistle: harvests seeds instead of produce */
export class StarthistleSeed extends Seed {
  override type = "/obj/item/seeds/starthistle";
  override harvest(user: Mob): Item[] {
    const parent = this.loc as Atom & { updateTray(u: Mob | null): void };
    let seedCount = this.yield;
    const out: Item[] = [];
    if (prob(this.getYield() * 20)) {
      seedCount++;
      const where = (user.adjacent(parent) ? user.loc : parent.loc) ?? parent.getTurf();
      for (let i = 0; i < seedCount; i++) {
        const s = this.copy();
        s.forceMove(where);
        out.push(s);
      }
    }
    parent.updateTray(null);
    return out;
  }
}

/** misc.dm corpse_flower: planted in an empty tray, it stinks the place out with miasma once it's about to bloom */
export class CorpseFlowerSeed extends StarthistleSeed {
  override type = "/obj/item/seeds/starthistle/corpse_flower";
  override preAttack(target: Atom, user: Mob, params?: Record<string, unknown>): boolean {
    if (target.isType("/obj/machinery/hydroponics") && !(target as Atom & { myseed: Seed | null }).myseed) SSobj.processing.add(this);
    return super.preAttack(target, user, params);
  }
  process() {
    const parent = this.loc as (Atom & { age: number }) | null;
    if (!parent?.isType("/obj/machinery/hydroponics")) return void SSobj.processing.delete(this);
    // Start a little before it blooms
    if (parent.age < this.maturation) return;
    const T = parent.getTurf();
    // Clouds can begin showing at around 50-60 potency in standard atmos
    if (!T?.isType("/turf/open") || Math.abs(ONE_ATMOSPHERE - returnAir(T).pressure()) > this.potency / 10 + 10) return;
    const stank = new GasMixture();
    // This is only called about 2/7 as much as a corpse's, so this is 12-32 times a corpse's
    stank.set("miasma", (this.yield + 6) * 7 * MIASMA_CORPSE_MOLES);
    // Without this the room would eventually freeze and miasma mining would be easier
    stank.temperature = T20C;
    assumeAir(T, stank);
    airUpdateTurf(T);
  }
}

/**
 * seedify(): produce (or other grown things) into seeds, then the produce is gone. t_max of -1 means 1-4 seeds,
 * times the extractor's multiplier. Returns the seeds made (or true for an inedible grown thing), or false
 */
export function seedify(O: Item, tMax: number, extractor: (Atom & { seedMultiplier: number }) | null = null, user: Mob | null = null): Seed[] | boolean {
  const seed = (O as Item & { seed?: Seed | null }).seed;
  if (tMax === -1) tMax = extractor ? rand(1, 4) * extractor.seedMultiplier : rand(1, 4);
  // get_turf(O) since tgstation PR #27761: the seeds of something held land at your feet, not inside you
  const seedloc = extractor ? extractor.loc : O.getTurf();
  if (O.isType("/obj/item/reagent_containers/food/snacks/grown")) {
    if (!seed) return false;
    if (user && O.loc === user && !user.unequip(O, true)) return false;
    const seeds: Seed[] = [];
    for (let i = 0; i < tMax; i++) {
      const s = seed.copy();
      s.forceMove(seedloc);
      seeds.push(s);
    }
    O.qdel();
    return seeds;
  }
  if (O.isType("/obj/item/grown")) {
    if (seed) {
      if (user && O.loc === user && !user.unequip(O, true)) return false;
      for (let i = 0; i < tMax; i++) seed.copy().forceMove(seedloc);
      O.qdel();
    }
    return true;
  }
  return false;
}

/** /obj/item/seeds/sample: what's left of a plant, too damaged to grow */
class SeedSample extends Seed {
  override type = "/obj/item/seeds/sample";
  sampleColor: string | null = "#FFFFFF";
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.sampleColor) o.push({ icon: this.icon, state: "sample-filling", color: this.sampleColor });
    return o;
  }
}

registerType("/obj/item/seeds", Seed);
registerType("/obj/item/seeds/sample", SeedSample);
registerType("/obj/item/seeds/random", RandomSeed);
registerType("/obj/item/seeds/starthistle", StarthistleSeed);
registerType("/obj/item/seeds/starthistle/corpse_flower", CorpseFlowerSeed);

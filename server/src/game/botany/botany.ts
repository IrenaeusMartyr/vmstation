// hydroponics. Ported from modules/hydroponics. Plant a seed, water it, feed it, wait, harvest.
// seed stats (yield, potency, lifespan, maturation...) come from the original /obj/item/seeds vars
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists, resolvedVars } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { ReagentContainer } from "../reagents/containers";
import { log, LogCategory } from "../../log";
import { prob, rand, pick } from "../util";

export class Seed extends Item {
  override type = "/obj/item/seeds";
  plantname = "Plants";
  species = "";
  product: string | null = null;
  growingIcon = "icons/obj/hydroponics/growing";
  iconGrow: string | null = null;
  iconHarvest: string | null = null;
  iconDead: string | null = null;
  lifespan = 25;
  endurance = 15;
  maturation = 6;
  production = 6;
  yield = 3;
  potency = 10;
  growthstages = 6;
  reagentsAdd: Record<string, number> | null = null;
  mutatelist: string[] = [];
  genes: string[] = [];
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Yield: ${this.yield}, Potency: ${this.potency}, Lifespan: ${this.lifespan}, Endurance: ${this.endurance}, Maturation: ${this.maturation}, Production: ${this.production}</span>`);
    return l;
  }
  growState(stage: number) {
    return `${this.iconGrow ?? `${this.species}-grow`}${stage}`;
  }
  harvestState() {
    return this.iconHarvest ?? `${this.species}-harvest`;
  }
  deadState() {
    return this.iconDead ?? `${this.species}-dead`;
  }
}

export class HydroTray extends Machinery {
  override type = "/obj/machinery/hydroponics";
  waterlevel = 100;
  maxwater = 100;
  nutrilevel = 10;
  maxnutri = 10;
  pestlevel = 0;
  weedlevel = 0;
  toxic = 0;
  age = 0;
  dead = 0;
  harvest = 0;
  lastproduce = 0;
  myseed: Seed | null = null;
  plantHealth = 0;
  yieldmod = 1;
  /** a bee visited (botany/bees.ts). +1 product next harvest */
  pollinated = false;

  override process(seconds: number) {
    super.process(seconds);
    const s = this.myseed;
    // Trays without a plant still evaporate a bit
    if (!s) {
      if (prob(5)) this.weedlevel = Math.min(10, this.weedlevel + 1);
      return undefined;
    }
    if (this.dead) return undefined;
    // The original ticked every 20 seconds (cycledelay 200), we do it every 2s at a tenth of the rate
    if (!prob(10)) return undefined;
    this.age++;
    this.waterlevel = Math.max(0, this.waterlevel - 3);
    this.nutrilevel = Math.max(0, this.nutrilevel - (prob(50) ? 1 : 0));
    if (this.waterlevel <= 0) this.plantHealth -= rand(1, 3);
    if (this.nutrilevel <= 0) this.plantHealth -= rand(1, 3);
    if (this.toxic > 50) this.plantHealth -= 2;
    if (this.weedlevel >= 5) this.plantHealth -= 1;
    if (prob(s.endurance > 30 ? 2 : 5)) this.weedlevel = Math.min(10, this.weedlevel + 1);
    if (this.plantHealth <= 0 || this.age > s.lifespan * 3) {
      this.dead = 1;
      this.harvest = 0;
      this.visibleMessage(`<span class='warning'>${escapeHtml(s.plantname)} wither and die.</span>`);
    } else if (this.age >= s.maturation && this.age - this.lastproduce >= s.production) {
      this.harvest = 1;
    }
    this.updateIcon();
    return undefined;
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const s = this.myseed;
    if (s) {
      let state: string;
      if (this.dead) state = s.deadState();
      else if (this.harvest) state = s.harvestState();
      else state = s.growState(Math.max(1, Math.min(s.growthstages, Math.ceil((this.age / Math.max(1, s.maturation)) * s.growthstages))));
      o.push({ icon: s.growingIcon.replace(/\.dmi$/, ""), state, layer: 0.2 });
    }
    if (this.waterlevel <= 10) o.push({ icon: this.icon, state: "over_lowwater3", layer: 0.3 });
    if (this.nutrilevel <= 2) o.push({ icon: this.icon, state: "over_lownutri3", layer: 0.3 });
    if (this.harvest) o.push({ icon: this.icon, state: "over_harvest3", layer: 0.3 });
    if (this.weedlevel >= 5 || this.plantHealth < 10 && s && !this.dead) o.push({ icon: this.icon, state: "over_alert3", layer: 0.3 });
    return o;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Seed) {
      if (this.myseed) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} already has seeds in it!</span>`);
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.myseed = item;
      this.age = 1;
      this.plantHealth = item.endurance;
      this.lastproduce = 0;
      this.dead = 0;
      this.harvest = 0;
      this.weedlevel = 0;
      user.toChat(`<span class='notice'>You plant ${escapeHtml(item.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (item instanceof ReagentContainer && item.reagents?.total) {
      const r = item.reagents;
      const water = r.amount("/datum/reagent/water");
      const nutri = ["/datum/reagent/plantnutriment/eznutriment", "/datum/reagent/plantnutriment/left4zednutriment", "/datum/reagent/plantnutriment/robustharvestnutriment"].reduce((a, p) => a + r.amount(p), 0);
      const tox = r.amount("/datum/reagent/toxin") + r.amount("/datum/reagent/toxin/plantbgone") * 5;
      this.waterlevel = Math.min(this.maxwater, this.waterlevel + water);
      this.nutrilevel = Math.min(this.maxnutri, this.nutrilevel + nutri);
      this.toxic = Math.min(100, this.toxic + tox);
      if (r.amount("/datum/reagent/toxin/plantbgone") || r.amount("/datum/reagent/toxin/weedkiller")) this.weedlevel = 0;
      if (r.amount("/datum/reagent/toxin/mutagen") >= 5 && this.myseed) this.mutate(user);
      if (r.amount("/datum/reagent/plantnutriment/robustharvestnutriment")) this.yieldmod = 1.3;
      const used = Math.min(item.amountPerTransferFromThis, r.total);
      r.removeAll(used);
      user.toChat(`<span class='notice'>You feed ${escapeHtml(this.name)} ${used} units.</span>`);
      this.updateIcon();
      return true;
    }
    if (item.isType("/obj/item/cultivator") || item.isType("/obj/item/hatchet") || item.isType("/obj/item/shovel/spade")) {
      if (item.isType("/obj/item/shovel/spade") && this.myseed) {
        user.toChat(`<span class='notice'>You dig out ${escapeHtml(this.myseed.plantname)}.</span>`);
        this.myseed.qdel();
        this.myseed = null;
        this.dead = 0;
        this.harvest = 0;
      } else {
        this.weedlevel = 0;
        user.toChat("<span class='notice'>You remove the weeds.</span>");
      }
      this.updateIcon();
      return true;
    }
    if (item.isType("/obj/item/plant_analyzer")) {
      const s = this.myseed;
      user.toChat(s ? `<span class='notice'><b>${escapeHtml(s.plantname)}</b><br>Age: ${this.age}, Health: ${this.plantHealth}<br>Yield: ${s.yield}, Potency: ${s.potency}, Lifespan: ${s.lifespan}<br>Water: ${this.waterlevel}/${this.maxwater}, Nutrients: ${this.nutrilevel}/${this.maxnutri}, Weeds: ${this.weedlevel}, Toxicity: ${this.toxic}</span>` : `<span class='notice'>No plant found. Water: ${this.waterlevel}, Nutrients: ${this.nutrilevel}</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    const s = this.myseed;
    if (!s) return false;
    if (this.dead) {
      user.toChat(`<span class='notice'>You remove the dead plant from ${escapeHtml(this.name)}.</span>`);
      s.qdel();
      this.myseed = null;
      this.dead = 0;
      this.updateIcon();
      return true;
    }
    if (!this.harvest) {
      user.toChat(`<span class='notice'>${escapeHtml(s.plantname)} isn't ready yet.</span>`);
      return true;
    }
    this.doHarvest(user);
    return true;
  }

  doHarvest(user: Mob) {
    const s = this.myseed!;
    // Some plants harvest into something special instead of produce (replica pods grow people)
    const special = (s as Seed & { harvestSpecial?(tray: HydroTray, user: Mob): boolean }).harvestSpecial;
    if (special && special.call(s, this, user)) {
      this.harvest = 0;
      s.qdel();
      this.myseed = null;
      this.updateIcon();
      return;
    }
    const n = Math.max(1, Math.round(s.yield * this.yieldmod)) + (this.pollinated ? 1 : 0);
    this.pollinated = false;
    const t = user.getTurf();
    if (s.product && typeExists(s.product)) {
      for (let i = 0; i < n; i++) {
        const prod = world.spawn<ReagentContainer>(s.product, t);
        // Grown reagents scale with potency, like the original reagents_add * potency
        if (prod.reagents && s.reagentsAdd) {
          prod.reagents.clear();
          for (const [r, f] of Object.entries(s.reagentsAdd)) prod.reagents.add(r, Math.max(1, Math.round(Number(f) * s.potency)));
        }
        (prod as any).seed = { ...s };
        world.events.emit("plantProduct", prod, s);
      }
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} harvests ${n} ${escapeHtml(s.plantname)}.</span>`);
    this.harvest = 0;
    this.lastproduce = this.age;
    // Single harvest plants die after picking, repeat harvesters keep going
    if (!s.genes.some((g) => String(g).includes("repeated_harvest"))) {
      s.qdel();
      this.myseed = null;
    }
    this.updateIcon();
  }

  mutate(user: Mob) {
    const s = this.myseed!;
    if (s.mutatelist.length && prob(30)) {
      const next = pick(s.mutatelist);
      if (typeExists(next)) {
        const fresh = world.spawn<Seed>(next, this);
        this.myseed = fresh;
        s.qdel();
        this.visibleMessage(`<span class='warning'>The plant mutates into ${escapeHtml(fresh.plantname)}!</span>`);
        log(LogCategory.Game, `${user.ckey} mutated a plant into ${fresh.plantname}`);
        return;
      }
    }
    s.potency = Math.min(100, s.potency + rand(-5, 10));
    s.yield = Math.max(1, Math.min(10, s.yield + rand(-1, 2)));
  }
}

/** seedify(): the seeds a piece of produce holds, dropped at `loc` (the produce's own turf by default). Doesn't
 * delete the produce. Returns how many seeds came out, 0 if it has no seeds */
export function seedify(item: Item, count: number, loc: Atom | null = null): number {
  const seedData = (item as any).seed;
  const seedPath = seedData?.type ?? (resolvedVars(item.type).seed as any)?.$type;
  const where = loc ?? item.getTurf();
  if (!seedPath || !typeExists(seedPath) || !where) return 0;
  for (let i = 0; i < count; i++) {
    const s = world.spawn<Seed>(seedPath, where);
    if (seedData) Object.assign(s, { potency: seedData.potency, yield: seedData.yield, lifespan: seedData.lifespan, endurance: seedData.endurance });
  }
  return count;
}

/** seed extractor: grown produce -> seeds */
export class SeedExtractor extends Machinery {
  override type = "/obj/machinery/seed_extractor";
  override attackBy(item: Item, user: Mob) {
    const seedData = (item as any).seed;
    const seedPath = seedData?.type ?? (resolvedVars(item.type).seed as any)?.$type;
    if (!seedPath || !typeExists(seedPath)) return super.attackBy(item, user);
    user.unequip(item);
    seedify(item, rand(1, 3), this.getTurf());
    item.qdel();
    user.toChat("<span class='notice'>You extract some seeds.</span>");
    return true;
  }
}

registerType("/obj/item/seeds", Seed);
registerType("/obj/machinery/hydroponics", HydroTray);
registerType("/obj/machinery/seed_extractor", SeedExtractor);

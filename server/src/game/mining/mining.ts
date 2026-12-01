// Mining & lavaland. Ported from modules/mining. random ore veins, ores, the ORM, mining points,
// the equipment vendor and kinetic accelerators. Lavaland gets loaded as its own z-level
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Mineral } from "../turfs/turfs";
import { Machinery } from "../machinery/machinery";
import { Stack } from "../items/items";
import { Human } from "../mobs/human";
import type { UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, pick } from "../util";
import { PENDING_CAVES } from "./lavaland_gen";

/** Ores added to a random rock type's mineralSpawnChanceList by ported content (clay and adamantine) */
export const EXTRA_MINERALS = new Map<string, Record<string, number>>();

/** /turf/closed/mineral/random: rolls an ore type when the map loads (Initialize in the original) */
export class RandomMineral extends Mineral {
  override type = "/turf/closed/mineral/random";
  mineralSpawnChanceList: Record<string, number> = {};
  mineralChance = 13;
  rolled = false;
  override initialize() {
    super.initialize();
    if (this.rolled) return;
    this.rolled = true;
    if (!prob(this.mineralChance)) return;
    const entries = Object.entries({ ...this.mineralSpawnChanceList, ...EXTRA_MINERALS.get(this.type) }).filter(([p]) => typeExists(p));
    if (!entries.length) return;
    const total = entries.reduce((a, [, w]) => a + Number(w), 0);
    let r = Math.random() * total;
    let chosen = entries[0][0];
    for (const [p, w] of entries) {
      r -= Number(w);
      if (r <= 0) {
        chosen = p;
        break;
      }
    }
    // A cave: it digs its tunnels once the ruins and rivers are in (mining/lavaland_gen.ts)
    if (chosen.startsWith("/turf/open/floor/plating/asteroid/airless/cave")) {
      PENDING_CAVES.push(this);
      return;
    }
    // Can't changeTurf mid-map-load safely, so we just steal the ore stats of the chosen type
    const v = resolvedVars(chosen);
    const ore = (v.mineralType as any)?.$type ?? v.mineralType;
    if (typeof ore === "string") {
      this.mineralType = ore;
      this.mineAmount = Number(v.mineAmount ?? 3) || 3;
      const scan = typeof v.scanState === "string" ? v.scanState : null;
      if (scan) this.scanState = scan;
      if (typeof v.scanIcon === "string") this.scanIcon = v.scanIcon;
      if (typeof v.name === "string") this.name = v.name;
    }
  }
}

export class Ore extends Stack {
  override type = "/obj/item/stack/ore";
  refinedType: string | null = null;
  points = 0;
  override maxAmount = 50;
}

/** ORM: shove ore in, sheets come out, points go up */
export class OreRedemption extends Machinery implements UIHost {
  override type = "/obj/machinery/mineral/ore_redemption";
  points = 0;
  sheets = new Map<string, number>();
  uiKind = "orm";
  uiSize: [number, number] = [380, 440];
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Ore || item.isType("/obj/item/storage/bag/ore")) {
      const ores = item instanceof Ore ? [item] : (item.contents.filter((c) => c instanceof Ore) as Ore[]);
      let n = 0;
      for (const o of ores) {
        if (!o.refinedType) continue;
        this.points += o.points * o.amount;
        this.sheets.set(o.refinedType, (this.sheets.get(o.refinedType) ?? 0) + o.amount);
        n += o.amount;
        o.holder?.unequip(o, true);
        o.qdel();
      }
      if (n) user.toChat(`<span class='notice'>You insert ${n} ore${n === 1 ? "" : "s"}. The machine hums.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData(user: Mob) {
    const card = (user as any).getIdCard?.();
    return {
      points: this.points,
      card: card ? { name: card.registeredName, points: card.miningPoints ?? 0 } : null,
      sheets: [...this.sheets.entries()].map(([path, amount]) => ({ path, name: String(resolvedVars(path).name ?? path), amount })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "claim") {
      const card = (user as any).getIdCard?.();
      if (!card) return false;
      card.miningPoints = (card.miningPoints ?? 0) + this.points;
      this.points = 0;
      return true;
    }
    if (action === "release") {
      const path = String(params.path);
      const have = this.sheets.get(path) ?? 0;
      const n = Math.min(have, Math.max(1, Number(params.amount) || have));
      if (!n || !typeExists(path)) return false;
      if (!this.allowed(user)) {
        this.deny(user);
        return false;
      }
      this.sheets.set(path, have - n);
      const s = world.spawn<Stack>(path, this.getTurf());
      if ("amount" in s) s.amount = n;
      return true;
    }
    return false;
  }
}

const MINING_PRIZES: { name: string; path: string; cost: number }[] = [
  { name: "Proto-Kinetic Accelerator", path: "/obj/item/gun/energy/kinetic_accelerator", cost: 750 },
  { name: "Kinetic Crusher", path: "/obj/item/twohanded/kinetic_crusher", cost: 750 },
  { name: "Survival Medipen", path: "/obj/item/reagent_containers/hypospray/medipen/survival", cost: 500 },
  { name: "Brute Patch", path: "/obj/item/reagent_containers/pill/patch/styptic", cost: 400 },
  { name: "Burn Patch", path: "/obj/item/reagent_containers/pill/patch/silver_sulf", cost: 400 },
  { name: "Mining Drill", path: "/obj/item/pickaxe/drill", cost: 1000 },
  { name: "Diamond Pickaxe", path: "/obj/item/pickaxe/diamond", cost: 2000 },
  { name: "Explorer's Webbing", path: "/obj/item/storage/belt/mining", cost: 500 },
  { name: "Jaunter", path: "/obj/item/wormhole_jaunter", cost: 750 },
  { name: "Mining Conscription Kit", path: "/obj/item/storage/backpack/duffelbag/mining_conscript", cost: 1500 },
  { name: "Whiskey", path: "/obj/item/reagent_containers/food/drinks/bottle/whiskey", cost: 100 },
  { name: "Cigar", path: "/obj/item/clothing/mask/cigarette/cigar/havana", cost: 150 },
];

export class MiningVendor extends Machinery implements UIHost {
  override type = "/obj/machinery/mineral/equipment_vendor";
  uiKind = "miningvendor";
  uiSize: [number, number] = [380, 480];
  uiData(user: Mob) {
    const card = (user as any).getIdCard?.();
    return { points: card?.miningPoints ?? 0, hasCard: !!card, prizes: MINING_PRIZES.filter((p) => typeExists(p.path)) };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "buy") return false;
    const card = (user as any).getIdCard?.();
    const prize = MINING_PRIZES.find((p) => p.path === params.path);
    if (!card || !prize || (card.miningPoints ?? 0) < prize.cost) return false;
    card.miningPoints -= prize.cost;
    const it = world.spawn<Item>(prize.path, this.getTurf());
    user.putInHands(it);
    log(LogCategory.Economy, `${user.ckey} bought ${prize.name} with mining points`);
    return true;
  }
}

/** Pickaxes get their mining speed from toolspeed, the turf code handles the rest */

registerType("/turf/closed/mineral/random", RandomMineral);
registerType("/obj/item/stack/ore", Ore);
registerType("/obj/machinery/mineral/ore_redemption", OreRedemption);
registerType("/obj/machinery/mineral/equipment_vendor", MiningVendor);
void escapeHtml;
void Human;
void pick;
void ({} as Turf);

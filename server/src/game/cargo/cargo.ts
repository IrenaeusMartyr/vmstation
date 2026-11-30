// cargo! Supply packs, the supply console, the supply shuttle, exports.
// Ported from modules/cargo. The pack list (212 of them) comes straight from the original /datum/supply_pack vars
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { Closet } from "../objects/structures";
import type { UIHost } from "../ui";
import { SSshuttle } from "../shuttle/emergency";
import { departmentBudgets } from "../economy";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { minorAnnounce } from "../announce";
import { Stat } from "../../engine/mob";

export interface SupplyPack {
  id: string;
  name: string;
  group: string;
  desc: string;
  cost: number;
  contains: string[];
  crateName: string;
  crateType: string;
  access: number | null;
  contraband: boolean;
  hidden: boolean;
}

/** Extra things vm/station stuffs into original crates (pack path -> item paths) */
export const PACK_EXTRAS: Record<string, string[]> = {};

let packs: SupplyPack[] | null = null;
export function supplyPacks(): SupplyPack[] {
  if (packs) return packs;
  packs = [];
  for (const p of subtypesOf("/datum/supply_pack")) {
    const v = resolvedVars(p);
    const contains = [...(Array.isArray(v.contains) ? v.contains : []), ...(PACK_EXTRAS[p] ?? [])].map((x: any) => x?.$type ?? x).filter((x: unknown) => typeof x === "string" && typeExists(x)) as string[];
    if (!contains.length || v.special || v.adminSpawned || contains.some((c) => c.startsWith("/obj/item/modular_computer"))) continue;
    packs.push({
      id: p,
      name: String(v.name ?? p),
      group: String(v.group || "Misc"),
      desc: typeof v.desc === "string" ? v.desc : "",
      cost: Number(v.cost ?? 1000),
      contains,
      crateName: String(v.crateName ?? "crate"),
      crateType: (v.crateType as any)?.$type ?? "/obj/structure/closet/crate",
      access: typeof v.access === "number" && v.access ? v.access : null,
      contraband: !!v.contraband,
      hidden: !!v.hidden,
    });
  }
  return packs;
}

interface Order {
  id: number;
  pack: SupplyPack;
  orderer: string;
  reason: string;
  approved: boolean;
}

export const cargo = {
  orders: [] as Order[],
  requests: [] as Order[],
  nextId: 1,
  moving: false,
  status: "At CentCom",
  lastExport: "",
};

/** export values. The original had a whole export datum tree, these are the big ones */
function exportValue(a: import("../../engine/atom").Atom): number {
  if (a.isType("/obj/structure/closet/crate")) return 25;
  if (a.isType("/obj/item/stack/sheet/mineral/plasma")) return 50 * ((a as any).amount ?? 1);
  if (a.isType("/obj/item/stack/sheet/mineral/gold")) return 60 * ((a as any).amount ?? 1);
  if (a.isType("/obj/item/stack/sheet/mineral/diamond")) return 250 * ((a as any).amount ?? 1);
  if (a.isType("/obj/item/stack/sheet/mineral/uranium")) return 50 * ((a as any).amount ?? 1);
  if (a.isType("/obj/item/stack/sheet/mineral/silver")) return 30 * ((a as any).amount ?? 1);
  if (a.isType("/obj/item/stack/sheet")) return 2 * ((a as any).amount ?? 1);
  if (a.isType("/obj/machinery/portable_atmospherics/canister")) return 10;
  return 0;
}

function supplyShuttle() {
  return SSshuttle.shuttles.get("supply") ?? null;
}

/** Send the shuttle: sell everything on it at centcom, bring back the approved orders */
export function sendSupplyShuttle(user: Mob | null) {
  const sh = supplyShuttle();
  if (!sh || cargo.moving) return false;
  // Living things can't ride the supply shuttle, same as the original safety check
  if (sh.turfs().some((t) => t.contents.some((c) => c instanceof Living && c.stat !== Stat.Dead))) {
    user?.toChat("<span class='warning'>For safety reasons, the automated supply shuttle cannot transport live organisms.</span>");
    return false;
  }
  cargo.moving = true;
  const atStation = sh.currentDock === "supply_home";
  cargo.status = atStation ? "Departing for CentCom" : "En route to the station";
  log(LogCategory.Game, `${user?.ckey ?? "?"} sent the supply shuttle ${atStation ? "away" : "to the station"}`);
  setTimeout(() => {
    SSshuttle.moveToTransit(sh);
    setTimeout(() => {
      if (atStation) {
        // Sell
        let earned = 0;
        const sold: string[] = [];
        for (const t of sh.turfs()) for (const c of [...t.contents]) {
          if (c instanceof Living || (c as any).anchored) continue;
          // Bounties get first look (cargo/bounties.ts)
          for (const x of [c, ...c.contents]) world.events.emit("cargoShipped", x);
          const v = exportValue(c) + c.contents.reduce((a, x) => a + exportValue(x), 0);
          if (v > 0) {
            earned += v;
            sold.push(c.name);
          }
          c.qdel();
        }
        departmentBudgets.CAR += earned;
        cargo.lastExport = earned ? `Sold ${sold.length} items for ${earned} credits.` : "Nothing of value was sold.";
        SSshuttle.moveToDock(sh, "supply_away");
        cargo.status = "At CentCom";
      } else {
        SSshuttle.moveToDock(sh, "supply_home");
        // Deliver
        const floors = sh.turfs().filter((t) => !t.density && !t.contents.some((c) => c.density));
        for (const o of cargo.orders.filter((x) => x.approved)) {
          const spot = floors.shift() ?? sh.turfs()[0];
          const crate = world.spawn<Crate>(o.pack.crateType, spot);
          crate.name = o.pack.crateName;
          for (const p of o.pack.contains) world.spawn(p, crate);
          if (o.pack.access) {
            crate.secure = true;
            crate.locked = true;
            crate.reqAccess = [o.pack.access];
          }
          crate.updateIcon();
          // The paperwork
          const slip = world.spawn<Item>("/obj/item/paper", crate);
          slip.name = `shipping manifest - #${o.id} (${o.pack.name})`;
          (slip as any).info = `Order #${o.id}: ${o.pack.name}, ordered by ${o.orderer}. Reason: ${o.reason || "none"}`;
        }
        cargo.orders = cargo.orders.filter((x) => !x.approved);
        cargo.status = "Docked at the station";
        minorAnnounce("The supply shuttle has arrived at the station.", "Cargo");
      }
      cargo.moving = false;
    }, 30_000);
  }, 5_000);
  return true;
}

export class CargoConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/cargo";
  requestonly = false;
  contraband = false;
  uiKind = "cargo";
  uiSize: [number, number] = [620, 600];
  uiData() {
    return {
      budget: departmentBudgets.CAR,
      status: cargo.status,
      moving: cargo.moving,
      requestOnly: this.requestonly,
      lastExport: cargo.lastExport,
      packs: supplyPacks().filter((p) => !p.hidden && (!p.contraband || this.contraband || this.emagged)).map((p) => ({ id: p.id, name: p.name, group: p.group, cost: p.cost, desc: p.desc })),
      orders: cargo.orders.map((o) => ({ id: o.id, name: o.pack.name, cost: o.pack.cost, orderer: o.orderer, approved: o.approved })),
      requests: cargo.requests.map((o) => ({ id: o.id, name: o.pack.name, cost: o.pack.cost, orderer: o.orderer, reason: o.reason })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const name = user instanceof Human ? user.realName : user.name;
    switch (action) {
      case "order": {
        const pack = supplyPacks().find((p) => p.id === params.id);
        if (!pack) return false;
        const o: Order = { id: cargo.nextId++, pack, orderer: name, reason: String(params.reason ?? "").slice(0, 200), approved: false };
        if (this.requestonly) cargo.requests.push(o);
        else {
          if (departmentBudgets.CAR < pack.cost) {
            this.say("Insufficient funds.");
            return false;
          }
          departmentBudgets.CAR -= pack.cost;
          o.approved = true;
          cargo.orders.push(o);
        }
        log(LogCategory.Game, `${user.ckey} ordered ${pack.name} (${this.requestonly ? "request" : "approved"})`);
        return true;
      }
      case "approve": {
        if (this.requestonly) return false;
        const o = cargo.requests.find((x) => x.id === Number(params.id));
        if (!o || departmentBudgets.CAR < o.pack.cost) return false;
        departmentBudgets.CAR -= o.pack.cost;
        o.approved = true;
        cargo.requests = cargo.requests.filter((x) => x !== o);
        cargo.orders.push(o);
        return true;
      }
      case "deny":
        cargo.requests = cargo.requests.filter((x) => x.id !== Number(params.id));
        return true;
      case "cancel": {
        const o = cargo.orders.find((x) => x.id === Number(params.id));
        if (!o) return false;
        departmentBudgets.CAR += o.pack.cost;
        cargo.orders = cargo.orders.filter((x) => x !== o);
        return true;
      }
      case "send":
        if (this.requestonly) return false;
        return sendSupplyShuttle(user);
    }
    return false;
  }
}

/** Crates: like lockers but they use crate/crateopen sprites instead of door overlays */
export class Crate extends Closet {
  override type = "/obj/structure/closet/crate";
  override updateIconState() {
    const base = this.iconState.replace(/open$/, "");
    this.iconState = this.opened ? `${base}open` : base;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.secure && !this.opened) o.push({ icon: this.icon, state: this.broken ? "securecrateemag" : this.locked ? "securecrater" : "securecrateg", layer: 0.1 });
    return o;
  }
}

registerType("/obj/machinery/computer/cargo", CargoConsole);
registerType("/obj/structure/closet/crate", Crate);
void escapeHtml;

// cargo! Supply packs, the supply console, the supply shuttle, exports.
// Ported from modules/cargo. The pack list (212 of them) comes straight from the original /datum/supply_pack vars
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item as ItemBase } from "../../engine/item";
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
import { minorAnnounce, messageAdmins } from "../announce";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { exportItemAndContents, ExportReport, EXPORT_CARGO, EXPORT_EMAG, EXPORT_CONTRABAND, MANIFEST_ERRORS, type Manifest } from "./exports";
import { settings } from "../../config";
import { pick } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";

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
  /** small_item: shipped in a shared crate with the other small orders */
  smallItem: boolean;
  dangerous: boolean;
  /** special: only orderable once something (a station goal) enables it */
  special: boolean;
}

/** SSshuttle.tradeBlockade: active pirate data siphons keep the supply shuttle where it is */
export const tradeBlockade = new Set<{ destroyed: boolean }>();
export const supplyBlocked = () => [...tradeBlockade].some((b) => !b.destroyed);
const BLOCKADE_WARNING = "Bluespace instability detected. Shuttle movement impossible.";

/** special_enabled: the special packs that can be ordered this round */
export const specialEnabled = new Set<string>();
/** Can this pack show up in the console right now */
export function packAvailable(p: SupplyPack) {
  return !p.hidden && (!p.special || specialEnabled.has(p.id));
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
    if (!contains.length || v.adminSpawned || contains.some((c) => c.startsWith("/obj/item/modular_computer"))) continue;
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
      smallItem: !!v.smallItem,
      dangerous: !!v.dangerous,
      special: !!v.special,
    });
  }
  return packs;
}

interface Order {
  id: number;
  pack: SupplyPack;
  orderer: string;
  ordererCkey: string | null;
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
  /** export_categories: emagged consoles sell contraband too */
  exportCategories: EXPORT_CARGO,
  /** SSshuttle.shuttle_loan: CentCom wants to borrow the shuttle (events/shuttle_loan.ts) */
  shuttleLoan: null as { dispatched: boolean; loanShuttle(): void } | null,
};

function supplyShuttle() {
  return SSshuttle.shuttles.get("supply") ?? null;
}

/** GLOB.blacklisted_cargo_types: things the shuttle refuses to carry */
const BLACKLIST = [
  "/mob/living", "/obj/structure/blob", "/obj/effect/rune", "/obj/structure/spider/spiderling", "/obj/item/disk/nuclear",
  "/obj/machinery/nuclearbomb", "/obj/item/beacon", "/obj/singularity/narsie", "/obj/singularity/wizard",
  "/obj/machinery/teleport/station", "/obj/machinery/teleport/hub", "/obj/machinery/quantumpad", "/obj/machinery/clonepod",
  "/obj/effect/mob_spawn", "/obj/effect/hierophant", "/obj/structure/receiving_pad", "/obj/effect/clockwork/spatial_gateway",
  "/obj/structure/destructible/clockwork/powered/clockwork_obelisk", "/obj/item/warp_cube", "/obj/machinery/rnd/production",
  "/obj/machinery/autolathe", "/obj/item/projectile/beam/wormhole", "/obj/effect/portal", "/obj/item/shared_storage",
  "/obj/structure/extraction_point", "/obj/machinery/syndicatebomb", "/obj/item/hilbertshotel", "/obj/item/swapper",
];
function allContents(a: Atom): Atom[] {
  const out: Atom[] = [a];
  for (const c of a.contents) out.push(...allContents(c));
  return out;
}
/** check_blacklist() */
/** is this (or anything inside it) on the cargo blacklist? */
export function cargoBlacklisted(a: Atom) {
  return allContents(a).some((x) => BLACKLIST.some((b) => x.isType(b)));
}
export function supplyBlacklisted(): boolean {
  const sh = supplyShuttle();
  if (!sh) return false;
  for (const t of sh.turfs()) for (const c of t.contents) for (const x of allContents(c)) if (BLACKLIST.some((b) => x.isType(b))) return true;
  return false;
}

/** callTime 600: a minute each way */
const SUPPLY_CALL_TIME = 60_000;

/** supply/buy(): leaving CentCom, the approved orders get packed onto the shuttle (and paid for) */
export function buy() {
  const sh = supplyShuttle();
  if (!sh || !cargo.orders.length) return;
  let purchases = 0;
  let value = 0;
  const floors = sh.turfs().filter((t) => t.isType("/turf/open/floor") && !t.density && !t.contents.some((c) => c.density));
  let miscbox: Crate | null = null;
  const miscContents: string[] = [];
  let miscIds = "";
  for (const o of [...cargo.orders]) {
    if (!floors.length) break;
    // Paid out of the cargo budget as it ships; if there isn't enough, it waits for the next shuttle
    if (departmentBudgets.CAR < o.pack.cost) continue;
    departmentBudgets.CAR -= o.pack.cost;
    value += o.pack.cost;
    cargo.orders = cargo.orders.filter((x) => x !== o);
    if (o.pack.smallItem) {
      if (!miscbox) {
        miscbox = world.spawn<Crate>("/obj/structure/closet/crate/secure", floors.shift()!);
        miscbox.name = "small items crate";
        miscbox.reqAccess = [];
      }
      miscContents.push(...o.pack.contains);
      if (o.pack.access) miscbox.reqAccess!.push(o.pack.access);
      miscIds += `#${o.id}  `;
    } else generateOrder(o, floors.shift()!);
    SSblackbox.recordFeedback(FeedbackType.NestedTally, "cargo_imports", 1, [String(o.pack.cost), o.pack.name]);
    investigateLog(sh, `Order #${o.id} (${o.pack.name}, placed by ${keyName(o.ordererCkey)}), paid by Cargo Budget has shipped.`, InvestigateSubject.Cargo);
    if (o.pack.dangerous) messageAdmins(`A ${o.pack.name} ordered by ${keyName(o.ordererCkey)}, paid by Cargo Budget has shipped.`);
    purchases++;
  }
  if (miscbox) {
    for (const p of miscContents) world.spawn(p, miscbox);
    miscbox.secure = true;
    miscbox.locked = !!miscbox.reqAccess?.length;
    miscbox.updateIcon();
    generateManifest(miscbox, miscIds, null, 0);
  }
  investigateLog(sh, `${purchases} orders in this shipment, worth ${value} credits. ${departmentBudgets.CAR} credits left.`, InvestigateSubject.Cargo);
}

/** supply_pack/generate(): the filled crate, without a manifest */
export function generatePack(pack: SupplyPack, where: Atom) {
  const crate = world.spawn<Crate>(pack.crateType, where);
  crate.name = pack.crateName;
  for (const p of pack.contains) world.spawn(p, crate);
  if (pack.access) {
    crate.secure = true;
    crate.locked = true;
    crate.reqAccess = [pack.access];
  }
  crate.updateIcon();
  return crate;
}

/** SupplyOrder.generate() into anything (a crate on the shuttle, a drop pod): the crate and its manifest */
export function generatePackInto(pack: SupplyPack, where: Atom, id: string) {
  const crate = generatePack(pack, where);
  generateManifest(crate, id, pack.name, pack.cost);
  return crate;
}
function generateOrder(o: Order, spot: Turf) {
  const crate = world.spawn<Crate>(o.pack.crateType, spot);
  crate.name = o.pack.crateName;
  for (const p of o.pack.contains) world.spawn(p, crate);
  if (o.pack.access) {
    crate.secure = true;
    crate.locked = true;
    crate.reqAccess = [o.pack.access];
  }
  crate.updateIcon();
  generateManifest(crate, String(o.id), o.pack.name, o.pack.cost);
}

/** generateManifest(): what's in the crate, to be stamped. Some come with mistakes for cargo to catch */
function generateManifest(crate: Crate, id: string, packName: string | null, cost: number) {
  const m = world.spawn<Manifest>("/obj/item/paper/fluff/jobs/cargo/manifest", crate);
  m.orderCost = cost;
  m.rollErrors();
  const station = m.errors & MANIFEST_ERRORS.NAME ? `${pick(["NSS", "NSV", "SS"])} ${pick(["Exodus", "Kepler", "Cerberus", "Prometheus", "Icarus"])}` : settings.server.name;
  m.name = `shipping manifest - ${packName ? `#${id} (${packName})` : "(Grouped Item Crate)"}`;
  const lines = [`## Central Command Shipping Manifest`, "---", `Order${packName ? "" : "s"}: ${id}`, `Destination: ${station}`];
  if (packName) lines.push(`Item: ${packName}`);
  lines.push("Contents:");
  for (const c of crate.contents) {
    if (c === m) continue;
    if (m.errors & MANIFEST_ERRORS.CONTENTS && Math.random() < 0.5) continue;
    lines.push(`- ${c.name}`);
  }
  lines.push("", "#### Stamp below to confirm receipt of goods:");
  m.info = lines.join("\n");
  // MANIFEST_ERROR_ITEM: something went missing on the way (not from secure or large crates)
  if (m.errors & MANIFEST_ERRORS.ITEM) {
    if (crate.isType("/obj/structure/closet/crate/secure") || crate.isType("/obj/structure/closet/crate/large")) m.errors &= ~MANIFEST_ERRORS.ITEM;
    else {
      const others = crate.contents.filter((c) => c !== m);
      for (let lost = Math.max(Math.round(others.length / 10), 1); lost > 0 && others.length; lost--) others.splice(Math.floor(Math.random() * others.length), 1)[0].qdel();
    }
  }
  m.updateIcon();
}

/** supply/sell(): arriving at CentCom, everything loose on the shuttle is priced and sold */
export function sell() {
  const sh = supplyShuttle();
  if (!sh) return;
  const report = new ExportReport();
  let bounty = false;
  for (const t of sh.turfs()) for (const c of [...t.contents]) {
    if (c instanceof Living) continue;
    // Bounties get first look (cargo/bounties.ts)
    const out = { matched: false };
    for (const x of [c, ...c.contents]) world.events.emit("cargoShipped", x, out);
    if (out.matched) bounty = true;
    if (!(c as Atom & { anchored?: boolean }).anchored || c.isType("/obj/mecha")) exportItemAndContents(c, cargo.exportCategories, { report });
  }
  let msg = bounty ? "Bounty items received. An update has been sent to all bounty consoles. " : "";
  let earned = 0;
  for (const [e, value] of report.totalValue) {
    const line = e.printout(report);
    if (!line) continue;
    msg += `${line}\n`;
    earned += value;
  }
  departmentBudgets.CAR += earned;
  cargo.lastExport = msg || "Nothing of value was sold.";
  investigateLog(sh, `Shuttle contents sold for ${earned} credits. Contents: ${report.exportedAtoms.length ? report.exportedAtoms.map((a) => ` ${a}`).join(",") + "." : "none."} Message: ${msg || "none."}`, InvestigateSubject.Cargo);
}

/** Send the shuttle: a minute each way unless told otherwise. It packs the orders as it leaves CentCom and sells everything when it gets there */
export function sendSupplyShuttle(user: Mob | null, travelMs = SUPPLY_CALL_TIME) {
  const sh = supplyShuttle();
  if (!sh || cargo.moving) return false;
  const atStation = sh.currentDock === "supply_home";
  // canMove(): nothing forbidden aboard when it leaves the station
  if (atStation && supplyBlacklisted()) {
    user?.toChat("<span class='warning'>For safety reasons, the automated supply shuttle cannot transport live organisms, human remains, classified nuclear weaponry, homing beacons or machinery housing any form of artificial intelligence.</span>");
    return false;
  }
  cargo.moving = true;
  cargo.status = atStation ? "Departing for CentCom" : "En route to the station";
  if (!atStation) buy();
  SSshuttle.moveToTransit(sh);
  setTimeout(() => {
    if (atStation) {
      SSshuttle.moveToDock(sh, "supply_away");
      sell();
      cargo.status = "At CentCom";
    } else {
      SSshuttle.moveToDock(sh, "supply_home");
      cargo.status = "Docked at the station";
      minorAnnounce("The supply shuttle has arrived at the station.", "Cargo");
    }
    cargo.moving = false;
  }, travelMs);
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
      away: supplyShuttle()?.currentDock === "supply_away",
      loan: !!cargo.shuttleLoan,
      loanDispatched: !!cargo.shuttleLoan?.dispatched,
      packs: supplyPacks().filter((p) => packAvailable(p) && (!p.contraband || this.contraband || this.emagged)).map((p) => ({ id: p.id, name: p.name, group: p.group, cost: p.cost, desc: p.desc })),
      orders: cargo.orders.map((o) => ({ id: o.id, name: o.pack.name, cost: o.pack.cost, orderer: o.orderer, approved: o.approved })),
      requests: cargo.requests.map((o) => ({ id: o.id, name: o.pack.name, cost: o.pack.cost, orderer: o.orderer, reason: o.reason })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const name = user instanceof Human ? user.realName : user.name;
    switch (action) {
      case "order": {
        const pack = supplyPacks().find((p) => p.id === params.id);
        if (!pack || !packAvailable(pack)) return false;
        const o: Order = { id: cargo.nextId++, pack, orderer: name, ordererCkey: user.ckey, reason: String(params.reason ?? "").slice(0, 200), approved: false };
        // Requests wait for approval; the main console's orders go straight on the shopping list (paid when they ship)
        if (this.requestonly) cargo.requests.push(o);
        else {
          o.approved = true;
          cargo.orders.push(o);
        }
        log(LogCategory.Game, `${user.ckey} ordered ${pack.name} (${this.requestonly ? "request" : "approved"})`);
        return true;
      }
      case "approve": {
        if (this.requestonly) return false;
        const o = cargo.requests.find((x) => x.id === Number(params.id));
        if (!o) return false;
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
        cargo.orders = cargo.orders.filter((x) => x !== o);
        return true;
      }
      case "send":
        if (this.requestonly) return false;
        if (supplyBlocked()) {
          this.say(BLOCKADE_WARNING);
          return false;
        }
        // get_export_categories(): an emagged or hacked console sells the other stuff too
        cargo.exportCategories = EXPORT_CARGO | (this.contraband ? EXPORT_CONTRABAND : 0) | (this.emagged ? EXPORT_EMAG : 0);
        if (!sendSupplyShuttle(user)) return false;
        investigateLog(this, cargo.status === "Departing for CentCom" ? `${keyName(user)} sent the supply shuttle away.` : `${keyName(user)} called the supply shuttle.`, InvestigateSubject.Cargo);
        return true;
      case "loan": {
        const loan = cargo.shuttleLoan;
        if (!loan) return false;
        if (supplyBlocked()) {
          this.say(BLOCKADE_WARNING);
          return false;
        }
        if (cargo.moving || supplyShuttle()?.currentDock !== "supply_away") return false;
        loan.loanShuttle();
        this.say("The supply shuttle has been loaned to CentCom.");
        return true;
      }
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

/** The export scanner (cargo/export_scanner.dm): link it to a cargo console, then point it at things to see what
 *  CentCom would pay for them, contents and all */
export class ExportScanner extends ItemBase {
  override type = "/obj/item/export_scanner";
  console: CargoConsole | null = null;
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.console) l.push(`<span class='notice'>${escapeHtml(this.name)} is not currently linked to a cargo console.</span>`);
    return l;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || target.isTurf() || target instanceof Living) return;
    if (target instanceof CargoConsole) {
      if (!target.requestonly) {
        this.console = target;
        user.toChat(`<span class='notice'>Scanner linked to ${escapeHtml(target.name)}.</span>`);
      }
      return;
    }
    if (!this.console) return user.toChat(`<span class='warning'>You must link ${escapeHtml(this.name)} to a cargo console first!</span>`);
    const cats = EXPORT_CARGO | (this.console.contraband ? EXPORT_CONTRABAND : 0) | (this.console.emagged ? EXPORT_EMAG : 0);
    const r = exportItemAndContents(target, cats, { dryRun: true });
    let price = 0;
    for (const v of r.totalValue.values()) price += v;
    user.toChat(price ? `<span class='notice'>Scanned ${escapeHtml(target.name)}, value: <b>${price}</b> credits${target.contents.length ? " (contents included)" : ""}.</span>` : `<span class='warning'>Scanned ${escapeHtml(target.name)}, no export value.</span>`);
    const bounty = { matched: false, dryRun: true };
    world.events.emit("cargoBountyCheck", target, bounty);
    if (bounty.matched) user.toChat("<span class='notice'>Scanned item is eligible for one or more bounties.</span>");
  }
}

registerType("/obj/machinery/computer/cargo", CargoConsole);
registerType("/obj/item/export_scanner", ExportScanner);
registerType("/obj/structure/closet/crate", Crate);
void escapeHtml;

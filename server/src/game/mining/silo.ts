// mining/machine_silo.dm: the ore silo. One bluespace material container for the station's minerals; machines with
// remote materials (protolathes, imprinters, techfabs, the ore redemption machine) draw on it. The silo can put a
// department's machines on hold by area and category, or cut one off, and every deposit, ejection and print goes in
// its access log, consecutive entries from the same machine doing the same thing merging
import { world } from "../../engine/world";
import { escapeHtml as e, HOLOGRAM_1, type Atom } from "../../engine/atom";
import { ABSTRACT, NO_MAT_REDEMPTION, type Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Stack } from "../items/items";
import { MaterialContainer } from "../components/material_container";
import { oreSilos, SILO_MATERIALS, type RemoteMaterials, type RemoteSilo } from "../components/remote_materials";
import { getMaterialRef, Material, MINERAL_MATERIAL_AMOUNT } from "../materials";
import { isStationLevel } from "../levels";
import { stationTime } from "../util";
import type { UIHost } from "../ui";

const link = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(p))}'>${label}</a>`;

/** GLOB.silo_access_logs: by silo */
const siloAccessLogs = new WeakMap<OreSilo, OreSiloLog[]>();
/** GLOB.silo_access_logs[REF(silo)] */
export const siloLogsOf = (silo: object): readonly OreSiloLog[] => siloAccessLogs.get(silo as OreSilo) ?? [];

/** /datum/ore_silo_log */
export class OreSiloLog {
  name = "";
  formatted = "";
  timestamp: string;
  machineName: string;
  areaName: string;
  materials: Map<string, number>;

  constructor(
    M: Atom,
    public action: string,
    public amount: number,
    public noun: string,
    mats: Map<string, number>,
  ) {
    this.timestamp = stationTime(world.time);
    this.machineName = M.name;
    this.areaName = M.getTurf()?.area?.name ?? "";
    this.materials = new Map(mats);
    for (const [k, v] of this.materials) this.materials.set(k, v * Math.abs(amount));
    this.format();
  }
  merge(other: OreSiloLog) {
    if (other === this || this.action !== other.action || this.noun !== other.noun) return false;
    if (this.machineName !== other.machineName || this.areaName !== other.areaName) return false;
    this.timestamp = other.timestamp;
    this.amount += other.amount;
    for (const [k, v] of other.materials) this.materials.set(k, (this.materials.get(k) ?? 0) + v);
    this.format();
    return true;
  }
  format() {
    this.name = `${this.machineName}: ${this.action} ${this.amount}x ${this.noun}`;
    let msg = `(${this.timestamp}) <b>${e(this.machineName)}</b> in ${e(this.areaName)}<br>${e(this.action)} ${Math.abs(this.amount)}x ${e(this.noun)}<br>`;
    let sep = "";
    for (const [key, v] of this.materials) {
      const val = Math.round(v) / MINERAL_MATERIAL_AMOUNT;
      msg += sep;
      sep = ", ";
      // copytext() of the material datum: its type path without the leading slash
      msg += `${this.amount < 0 ? "-" : "+"}${val} ${key.slice(1)}`;
    }
    this.formatted = msg;
  }
}

/** A material list keyed by datum, path or category, as paths */
function matPaths(mats: Map<string, number> | Record<string, number> | Map<Material, number>): Map<string, number> {
  const out = new Map<string, number>();
  const entries = mats instanceof Map ? [...mats.entries()] : Object.entries(mats);
  for (const [k, v] of entries) out.set(k instanceof Material ? k.path : String(k), Number(v));
  return out;
}

export class OreSilo extends Machinery implements RemoteSilo, UIHost {
  override type = "/obj/machinery/ore_silo";
  uiKind = "browse";
  uiSize: [number, number] = [600, 550];
  /** holds: "area/category" keys on hold */
  holdKeys = new Set<string>();
  connected = new Set<RemoteMaterials>();
  logPage = 1;
  readonly matContainer = new MaterialContainer(this, SILO_MATERIALS, Infinity, false, ["/obj/item/stack"], null, null, true);

  override initialize() {
    super.initialize();
    if (!oreSilos.default && world.mapload && isStationLevel(this.z)) oreSilos.default = this;
  }
  override destroy() {
    if (oreSilos.default === this) oreSilos.default = null;
    for (const mats of [...this.connected]) mats.disconnectFrom(this);
    this.matContainer.retrieveAll();
    super.destroy();
  }

  /** remote_attackby(): sheets put in through a connected machine (or the silo itself) */
  remoteAttackBy(M: Atom, user: Mob, I: Item) {
    // stolen from /datum/component/material_container/proc/OnAttackBy
    if (user.intent !== Intent.Help) return false;
    if (I.itemFlags & ABSTRACT) return false;
    if (!(I instanceof Stack) || I.flags1 & HOLOGRAM_1 || I.itemFlags & NO_MAT_REDEMPTION) {
      user.toChat(`<span class='warning'>${e(M.name)} won't accept ${e(I.name)}!</span>`);
      return false;
    }
    const itemMats = new Map<string, number>();
    for (const [p, n] of Object.entries(I.materials ?? {})) {
      const mat = getMaterialRef(p);
      if (mat && this.matContainer.materials.has(mat)) itemMats.set(p, Number(n));
    }
    if (!itemMats.size) {
      user.toChat(`<span class='warning'>${e(I.name)} does not contain sufficient materials to be accepted by ${e(M.name)}.</span>`);
      return false;
    }
    // assumes unlimited space...
    const amount = I.amount;
    void this.matContainer.userInsert(I, user);
    this.siloLog(M, "deposited", amount, "sheets", itemMats);
    return true;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.isType("/obj/item/stack")) return this.remoteAttackBy(this, user, W);
    return super.attackBy(W, user, params);
  }

  override multitoolAct(user: Mob, I: Item) {
    if (I.isType("/obj/item/multitool")) {
      user.toChat(`<span class='notice'>You log ${e(this.name)} in the multitool's buffer.</span>`);
      (I as Item & { buffer?: Atom | null }).buffer = this;
      return true;
    }
    return false;
  }

  uiTitle() {
    return "Ore Silo";
  }
  uiData() {
    let ui = "<div class='statusDisplay'><h2>Stored Material:</h2>";
    let any = false;
    for (const [mat, amount] of this.matContainer.materials) {
      const sheets = Math.round(amount) / MINERAL_MATERIAL_AMOUNT;
      if (sheets) {
        ui += sheets >= 1 ? link("Eject", { ejectsheet: mat.path, eject_amt: 1 }) : "<span class='linkOff'>Eject</span>";
        ui += sheets >= 20 ? link("20x", { ejectsheet: mat.path, eject_amt: 20 }) : "<span class='linkOff'>20x</span>";
        ui += `<b>${e(mat.name)}</b>: ${sheets} sheets<br>`;
        any = true;
      }
    }
    if (!any) ui += "Nothing!";
    ui += "</div><div class='statusDisplay'><h2>Connected Machines:</h2>";
    const conns = [...this.connected];
    conns.forEach((mats, i) => {
      const holdKey = mats.holdKey();
      const held = this.holdKeys.has(holdKey);
      ui += link("Remove", { remove: i });
      ui += link(held ? "Allow" : "Hold", { [`hold${held ? 0 : 1}`]: holdKey });
      ui += ` <b>${e(mats.parent.name)}</b> in ${e(mats.parent.getTurf()?.area?.name ?? "")}<br>`;
    });
    if (!conns.length) ui += "Nothing!";
    ui += "</div><div class='statusDisplay'><h2>Access Logs:</h2>";
    const logs = siloAccessLogs.get(this) ?? [];
    const len = logs.length;
    const numPages = 1 + Math.floor((len - 1) / 30);
    const page = Math.max(1, Math.min(numPages, this.logPage));
    if (numPages > 1) for (let i = 1; i <= numPages; i++) ui += i === page ? `<span class='linkOff'>${i}</span>` : link(String(i), { page: i });
    ui += "<ol>";
    any = false;
    for (let i = (page - 1) * 30 + 1; i <= Math.min(page * 30, len); i++) {
      ui += `<li value=${len + 1 - i}>${logs[i - 1].formatted}</li>`;
      any = true;
    }
    if (!any) ui += "<li>Nothing!</li>";
    ui += "</ol></div>";
    return { html: ui };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (params.remove !== undefined) {
      const mats = [...this.connected][Number(params.remove)];
      if (mats) {
        mats.disconnectFrom(this);
        this.connected.delete(mats);
        this.updateUsrDialog();
        return true;
      }
    } else if (params.hold1 !== undefined) {
      this.holdKeys.add(String(params.hold1));
      this.updateUsrDialog();
      return true;
    } else if (params.hold0 !== undefined) {
      this.holdKeys.delete(String(params.hold0));
      this.updateUsrDialog();
      return true;
    } else if (params.ejectsheet !== undefined) {
      const ejectSheet = getMaterialRef(String(params.ejectsheet));
      if (!ejectSheet) return false;
      const count = this.matContainer.retrieveSheets(Number(params.eject_amt), ejectSheet, this.getTurf());
      this.siloLog(this, "ejected", -count, "sheets", new Map([[ejectSheet.path, MINERAL_MATERIAL_AMOUNT]]));
      return true;
    } else if (params.page !== undefined) {
      this.logPage = Number(params.page) || 1;
      this.updateUsrDialog();
      return true;
    }
    return false;
  }

  /** silo_log() */
  siloLog(M: Atom, action: string, amount: number, noun: string, mats: Map<string, number> | Record<string, number>) {
    const paths = matPaths(mats);
    if (!paths.size) return;
    const entry = new OreSiloLog(M, action, amount, noun, paths);
    const logs = siloAccessLogs.get(this);
    if (!logs?.length) siloAccessLogs.set(this, [entry]);
    else if (!logs[0].merge(entry)) logs.unshift(entry);
    this.updateUsrDialog();
    this.flick("silo_active");
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>${e(this.name)} can be linked to techfabs, circuit printers and protolathes with a multitool.</span>`);
    return l;
  }
}

registerType("/obj/machinery/ore_silo", OreSilo);

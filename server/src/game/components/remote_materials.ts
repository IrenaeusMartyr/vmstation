// datums/components/remote_materials.dm: a machine's link to the ore silo's material container, with a local
// container to fall back on. Three possible states: the silo exists and the materials are the silo's; no silo and
// the materials are the machine's own; or neither. Map-loaded machines on the station connect to the default silo
// on the next tick, anything else starts local until a multitool with the silo in its buffer connects it
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { isStationLevel } from "../levels";
import { MaterialContainer } from "./material_container";

/** The materials the silo and a standalone machine both take */
export const SILO_MATERIALS = ["/datum/material/iron", "/datum/material/glass", "/datum/material/silver", "/datum/material/gold", "/datum/material/diamond", "/datum/material/plasma", "/datum/material/uranium", "/datum/material/bananium", "/datum/material/titanium", "/datum/material/bluespace", "/datum/material/plastic"];

/** The silo, as the component sees it */
export interface RemoteSilo {
  name: string;
  destroyed: boolean;
  connected: Set<RemoteMaterials>;
  /** holds: "area/category" keys on hold */
  holdKeys: Set<string>;
  matContainer: MaterialContainer;
  remoteAttackBy(M: Atom, user: Mob, I: Item): boolean;
  siloLog(M: Atom, action: string, amount: number, noun: string, mats: Map<string, number> | Record<string, number>): void;
  updateUsrDialog(): void;
}
/** GLOB.ore_silo_default */
export const oreSilos: { default: RemoteSilo | null } = { default: null };

export class RemoteMaterials {
  silo: RemoteSilo | null = null;
  matContainer: MaterialContainer | null = null;
  localSize = Infinity;

  constructor(
    readonly parent: Atom,
    readonly category: string,
    mapload: boolean,
    readonly allowStandalone = true,
    forceConnect = false,
  ) {
    const T = parent.getTurf();
    if (forceConnect || (mapload && T && isStationLevel(T.z))) parent.addTimer(() => this.lateInitialize(), 0);
    else if (allowStandalone) this.makeLocal();
  }

  lateInitialize() {
    this.silo = oreSilos.default;
    if (this.silo) {
      this.silo.connected.add(this);
      this.matContainer = this.silo.matContainer;
    } else this.makeLocal();
  }

  destroy() {
    if (this.silo) {
      this.silo.connected.delete(this);
      this.silo.updateUsrDialog();
      this.silo = null;
      this.matContainer = null;
    } else if (this.matContainer) this.matContainer.retrieveAll(this.parent.getTurf());
  }

  /** _MakeLocal() */
  private makeLocal() {
    this.silo = null;
    this.matContainer = new MaterialContainer(this.parent, SILO_MATERIALS, this.localSize, false, ["/obj/item/stack"]);
  }

  setLocalSize(size: number) {
    this.localSize = size;
    if (!this.silo && this.matContainer) this.matContainer.maxAmount = size;
  }

  /** disconnect_from(): called if disconnected by ore silo UI or destruction */
  disconnectFrom(oldSilo: RemoteSilo | null) {
    if (!oldSilo || this.silo !== oldSilo) return;
    this.silo = null;
    this.matContainer = null;
    if (this.allowStandalone) this.makeLocal();
  }

  /** OnAttackBy(): sheets go straight to the silo */
  onAttackBy(I: Item, user: Mob) {
    if (this.silo && I.isType("/obj/item/stack")) if (this.silo.remoteAttackBy(this.parent, user, I)) return true;
    return false;
  }

  /** OnMultitool(): a silo in the buffer connects this to it */
  onMultitool(user: Mob, I: Item) {
    if (!I.isType("/obj/item/multitool")) {
      user.toChat(`<span class='warning'>${escapeHtml(I.name)} has no data buffer!</span>`);
      return true;
    }
    const buffer = (I as Item & { buffer?: Atom | null }).buffer;
    if (buffer && !buffer.destroyed && oreSiloLike(buffer)) {
      if (this.silo === buffer) {
        user.toChat(`<span class='notice'>${escapeHtml(this.parent.name)} is already connected to ${escapeHtml(this.silo.name)}.</span>`);
        return true;
      }
      if (this.silo) {
        this.silo.connected.delete(this);
        this.silo.updateUsrDialog();
      } else if (this.matContainer) this.matContainer.retrieveAll();
      this.silo = buffer;
      this.silo.connected.add(this);
      this.silo.updateUsrDialog();
      this.matContainer = this.silo.matContainer;
      user.toChat(`<span class='notice'>You connect ${escapeHtml(this.parent.name)} to ${escapeHtml(this.silo.name)} from the multitool's buffer.</span>`);
      return true;
    }
    return false;
  }

  /** The silo's hold key: the area and the category */
  holdKey() {
    return `${this.parent.getTurf()?.area?.name ?? ""}/${this.category}`;
  }
  onHold() {
    return !!this.silo && this.silo.holdKeys.has(this.holdKey());
  }

  siloLog(M: Atom | null, action: string, amount: number, noun: string, mats: Map<string, number> | Record<string, number>) {
    this.silo?.siloLog(M ?? this.parent, action, amount, noun, mats);
  }

  formatAmount() {
    if (this.matContainer) return `${this.matContainer.totalAmount} / ${this.matContainer.maxAmount === Infinity ? "Unlimited" : this.matContainer.maxAmount} (${this.silo ? "remote" : "local"})`;
    return "0 / 0";
  }
}

const oreSiloLike = (A: Atom): A is Atom & RemoteSilo => A.isType("/obj/machinery/ore_silo") && (A as unknown as Partial<RemoteSilo>).matContainer !== undefined;

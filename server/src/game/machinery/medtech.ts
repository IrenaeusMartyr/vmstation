// The operating computer (patient monitor next to the surgery table). Ported from machinery/computer/Operating.dm
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Computer } from "./computer";

import { openUI, updateUIs, type UIHost } from "../ui";
import { Human } from "../mobs/human";
import { activeOperations, researchedSurgeries, setOperatingComputerSource, surgeryInfo, techSurgeries } from "../medical/surgery";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { resolvedVars } from "../../engine/typetree";

const MENU_OPERATION = 1;
const MENU_SURGERIES = 2;
const HEALTH_THRESHOLD_DEAD = -100;
const CARDINALS = [1, 2, 4, 8];

/** Operating.dm: monitors the patient on the table next to it and holds the advanced procedures it was taught */
export class OperatingComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/operating";
  uiKind = "operating";
  uiSize: [number, number] = [350, 470];
  advancedSurgeries = new Set<string>();
  menu = MENU_OPERATION;
  private linkedTable: Atom | null = null;
  /** find_table(): the operating table on a cardinal side */
  table(): Atom | null {
    if (this.linkedTable && !this.linkedTable.destroyed && this.linkedTable.getTurf()) return this.linkedTable;
    this.linkedTable = null;
    for (const d of CARDINALS) {
      const t = this.getTurf()?.getStep(d);
      const table = t?.contents.find((c) => c.isType("/obj/structure/table/optable"));
      if (table && !operatingComputers.some((c) => c !== this && c.linkedTable === table)) {
        this.linkedTable = table;
        break;
      }
    }
    return this.linkedTable;
  }
  override initialize() {
    super.initialize();
    operatingComputers.push(this);
    this.table();
  }
  override destroy() {
    const i = operatingComputers.indexOf(this);
    if (i >= 0) operatingComputers.splice(i, 1);
    super.destroy();
  }
  /** table.check_patient(): the first person on the table, if they're resting */
  patient(): Human | null {
    const t = this.table()?.getTurf();
    const h = t?.contents.find((c): c is Human => c instanceof Human);
    return h && h.resting ? h : null;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/disk/surgery")) {
      user.visibleMessage(`${e(user.name)} begins to load the ${e(item.name)} in the ${e(this.name)}...`, `You begin to load a surgery protocol from the ${e(item.name)}...`, "You hear the chatter of a floppy drive.");
      void user.doAfter(10, this).then((ok) => {
        if (!ok) return;
        for (const p of surgeryDiskContents(item)) this.advancedSurgeries.add(p);
        updateUIs(this);
      });
      return true;
    }
    return super.attackBy(item, user);
  }
  /** sync_surgeries(): every surgery design the station has researched */
  syncSurgeries() {
    for (const p of researchedSurgeries()) this.advancedSurgeries.add(p);
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const table = this.table();
    const data: Record<string, unknown> = { table: !!table };
    if (!table) return data;
    data.menu = this.menu;
    data.surgeries = [...this.advancedSurgeries].map((p) => surgeryInfo(p));
    const p = this.patient();
    data.patient = null;
    if (p) {
      const stat = p.stat === Stat.Dead ? ["Dead", "bad"] : p.stat === Stat.Unconscious ? ["Unconscious", "average"] : p.stat === Stat.SoftCrit ? ["Conscious", "average"] : ["Conscious", "good"];
      data.patient = { stat: stat[0], statstate: stat[1], health: p.health, bloodType: p.bloodType, maxHealth: p.maxHealth, minHealth: HEALTH_THRESHOLD_DEAD, bruteLoss: p.getBruteLoss(), fireLoss: p.getFireLoss(), toxLoss: p.toxLoss, oxyLoss: p.oxyLoss };
      const procs = activeOperations(p);
      if (procs.length) data.procedures = procs;
    }
    return data;
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "change_menu") this.menu = Number(params.menu) === MENU_SURGERIES ? MENU_SURGERIES : MENU_OPERATION;
    else if (action === "sync") this.syncSurgeries();
    return true;
  }
}
const operatingComputers: OperatingComputer[] = [];
setOperatingComputerSource(() => operatingComputers);

/** /obj/item/disk/surgery: the procedures it carries (the debug disk has every one that needs tech) */
export function surgeryDiskContents(disk: Item): string[] {
  if (disk.isType("/obj/item/disk/surgery/debug")) return techSurgeries();
  const v = resolvedVars(disk.type).surgeries;
  return Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : (x as { $type?: string })?.$type ?? "")).filter(Boolean) : [];
}

/** tools.dm surgical_processor: a medical cyborg's copy of the operating computer's procedures */
export class SurgicalProcessorItem extends Item {
  override type = "/obj/item/surgical_processor";
  advancedSurgeries = new Set<string>();
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof Item && target.isType("/obj/item/disk/surgery")) {
      user.toChat(`<span class='notice'>You load the surgery protocol from ${e(target.name)} into ${e(this.name)}.</span>`);
      void user.doAfter(10, target).then((ok) => ok && surgeryDiskContents(target).forEach((p) => this.advancedSurgeries.add(p)));
      return;
    }
    if (target instanceof OperatingComputer) {
      user.toChat(`<span class='notice'>You copy surgery protocols from ${e(target.name)} into ${e(this.name)}.</span>`);
      void user.doAfter(10, target).then((ok) => ok && target.advancedSurgeries.forEach((p) => this.advancedSurgeries.add(p)));
    }
  }
}

/** tools.dm organ_storage: lets medical cyborgs carry one organ or body part */
export class OrganStorage extends Item {
  override type = "/obj/item/organ_storage";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Item)) return;
    if (this.contents.length) return void user.toChat(`<span class='notice'>${e(this.name)} already has something inside it.</span>`);
    if (!target.isType("/obj/item/organ") && !target.isType("/obj/item/bodypart")) return void user.toChat(`<span class='notice'>${e(this.name)} can only hold body parts!</span>`);
    user.visibleMessage(`${e(user.name)} puts ${e(target.name)} into ${e(this.name)}.`, `<span class='notice'>You put ${e(target.name)} inside ${e(this.name)}.</span>`);
    this.iconState = "evidence";
    this.desc = `An organ storage container holding ${target.name}.`;
    if (target.loc instanceof Mob) target.loc.unequip(target, true);
    target.forceMove(this);
    this.updateIcon();
  }
  override attackSelf(user: Mob) {
    const inside = this.contents[0] as Item | undefined;
    if (!inside) return void user.toChat(`<span class='notice'>There's nothing in ${e(this.name)}.</span>`);
    user.visibleMessage(`${e(user.name)} dumps ${e(inside.name)} from ${e(this.name)}.`, `<span class='notice'>You dump ${e(inside.name)} from ${e(this.name)}.</span>`);
    const v = resolvedVars(this.type);
    this.iconState = String(v.iconState ?? "evidenceobj");
    this.desc = String(v.desc ?? "");
    inside.forceMove(user.getTurf());
    this.updateIcon();
  }
  override buildOverlays() {
    const inside = this.contents[0] as Item | undefined;
    return inside ? [{ icon: inside.icon, state: inside.iconState, layer: 0.1 }, { icon: "icons/obj/storage", state: "evidence", layer: 0.2 }] : [];
  }
}

registerType("/obj/machinery/computer/operating", OperatingComputer);
registerType("/obj/item/surgical_processor", SurgicalProcessorItem);
registerType("/obj/item/organ_storage", OrganStorage);

// Exosuit equipment (mecha_equipment.dm). DO NOT ADD MECHA PARTS TO THE GAME WITH THE DEFAULT "SPRITE ME" SPRITE!
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { dirTo } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { log, LogCategory } from "../../log";
import { keyName, locName } from "../investigate";
import { href, sendByjax, type Topicable } from "../browse";
import { playSoundLocal } from "../../engine/sound";
import { MechaPart } from "./mecha_parts";
import type { Mecha } from "./mecha";

/** range bitflags */
export const MECHA_MELEE = 1;
export const MECHA_RANGED = 2;

/** /obj/item/mecha_parts/mecha_equipment */
export class MechEquipment extends MechaPart implements Topicable {
  override type = "/obj/item/mecha_parts/mecha_equipment";
  /** cooldown after use */
  equipCooldown = 0;
  /** whether the equipment is ready for use. (or deactivated/activated for static stuff) */
  equipReady = 1;
  energyDrain = 0;
  chassis: Mecha | null = null;
  /** bitflags */
  range = MECHA_MELEE;
  salvageable = 1;
  /** Set to 0 for passive equipment such as mining scanner or armor plates */
  selectable = 1;
  /** Controls if equipment can be used to attack by a pacifist. */
  harmful = false;
  destroySound = "sound/mecha/critdestr.ogg";

  /** update_chassis_page() */
  updateChassisPage() {
    const c = this.chassis;
    if (c) {
      sendByjax(c.occupant, "exosuit.browser", "eq_list", c.getEquipmentList());
      sendByjax(c.occupant, "exosuit.browser", "equipment_menu", c.getEquipmentMenu(), "dropdowns");
      return 1;
    }
    return undefined;
  }

  /** update_equip_info() */
  updateEquipInfo() {
    const c = this.chassis;
    if (c) {
      sendByjax(c.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
      return 1;
    }
    return undefined;
  }

  override destroy() {
    const c = this.chassis;
    if (c) {
      const at = c.equipment.indexOf(this);
      if (at >= 0) c.equipment.splice(at, 1);
      if (c.selected === this) c.selected = null;
      this.updateChassisPage();
      this.logMessage(`${this.name} is destroyed.`);
      if (c.occupant) {
        c.occupantMessage(`<span class='danger'>${e(this.name)} is destroyed!</span>`);
        playSoundLocal(c.occupant, c, this.destroySound, 50);
      }
      this.chassis = null;
    }
    super.destroy();
  }

  override tryAttachPart(user: Mob, M: Mecha): boolean {
    if (this.canAttach(M)) {
      if (!user.dropItem(this)) return false;
      this.attach(M);
      user.visibleMessage(`${e(user.name)} attaches ${e(this.name)} to ${e(M.name)}.`, `<span class='notice'>You attach ${e(this.name)} to ${e(M.name)}.</span>`);
      return true;
    }
    user.toChat(`<span class='warning'>You are unable to attach ${e(this.name)} to ${e(M.name)}!</span>`);
    return false;
  }

  /** get_equip_info() */
  getEquipInfo(): string | null {
    const c = this.chassis;
    if (!c) return null;
    let txt = `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp;`;
    if (c.selected === this) txt += `<b>${e(this.name)}</b>`;
    else if (this.selectable) txt += `<a ${href(c, { select_equip: this.id })}>${e(this.name)}</a>`;
    else txt += e(this.name);
    return txt;
  }

  /** is_ranged(): add a distance restricted equipment. Why not? */
  isRanged() {
    return this.range & MECHA_RANGED;
  }

  isMelee() {
    return this.range & MECHA_MELEE;
  }

  /** action_checks() */
  actionChecks(target: Atom | null): boolean {
    const c = this.chassis;
    if (!target) return false;
    if (!c) return false;
    if (!this.equipReady) return false;
    if (this.energyDrain && !c.hasCharge(this.energyDrain)) return false;
    if (c.isCurrentlyEjecting) return false;
    if (c.equipmentDisabled) {
      c.occupant?.toChat("<span=warn>Error -- Equipment control unit is unresponsive.</span>");
      return false;
    }
    return true;
  }

  /** action() */
  action(_target: Atom, _params?: Record<string, unknown>): unknown {
    return 0;
  }

  /** start_cooldown() */
  startCooldown() {
    this.setReadyState(0);
    this.chassis!.usePower(this.energyDrain);
    this.addTimer(() => this.setReadyState(1), this.equipCooldown);
  }

  /** do_after_cooldown() */
  async doAfterCooldown(target: Atom): Promise<boolean | undefined> {
    const c = this.chassis;
    if (!c) return undefined;
    const C = c.loc;
    this.setReadyState(0);
    c.usePower(this.energyDrain);
    const done = await c.occupant!.doAfter(this.equipCooldown, target);
    this.setReadyState(1);
    if (!this.chassis || this.chassis.loc !== C || this !== this.chassis.selected || !(dirTo(this.chassis.x, this.chassis.y, target.x, target.y) & this.chassis.dir)) return false;
    return done;
  }

  /** do_after_mecha() */
  async doAfterMecha(target: Atom, delay: number): Promise<boolean | undefined> {
    const c = this.chassis;
    if (!c) return undefined;
    const C = c.loc;
    const done = await c.occupant!.doAfter(delay, target);
    if (!this.chassis || this.chassis.loc !== C || this !== this.chassis.selected || !(dirTo(this.chassis.x, this.chassis.y, target.x, target.y) & this.chassis.dir)) return false;
    return done;
  }

  /** can_attach() */
  canAttach(M: Mecha): boolean {
    return M.equipment.length < M.maxEquip;
  }

  /** attach() */
  attach(M: Mecha) {
    M.equipment.push(this);
    this.chassis = M;
    this.forceMove(M);
    this.logMessage(`${this.name} initialized.`);
    this.updateChassisPage();
  }

  /** detach() */
  detach(moveto: Atom | null = null) {
    const c = this.chassis!;
    moveto = moveto ?? c.getTurf();
    if (moveto && this.forceMove(moveto)) {
      const at = c.equipment.indexOf(this);
      if (at >= 0) c.equipment.splice(at, 1);
      if (c.selected === this) c.selected = null;
      this.updateChassisPage();
      this.logMessage(`${this.name} removed from equipment.`);
      this.chassis = null;
      this.setReadyState(1);
    }
  }

  /** Topic() */
  topic(_usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    if (hrefList.detach) this.detach();
  }

  /** set_ready_state() */
  setReadyState(state: number) {
    this.equipReady = state;
    if (this.chassis) sendByjax(this.chassis.occupant, "exosuit.browser", String(this.id), this.getEquipInfo());
  }

  /** occupant_message() */
  occupantMessage(message: string) {
    this.chassis?.occupantMessage(`<span data-icon='${e(this.icon)}' data-state='${e(this.iconState)}'></span> ${message}`);
  }

  /** log_message(): through the chassis when attached */
  logMessage(message: string) {
    if (this.chassis) this.chassis.logMessage(`ATTACHMENT: ${this.name} ${message}`);
    else log(LogCategory.Mecha, `${keyName(this)} ${message} ${locName(this)}`);
  }

  /** rearm(): used for reloading weapons/tools etc. that use some form of resource */
  rearm(): unknown {
    return 0;
  }

  needsRearm(): unknown {
    return 0;
  }
}

registerType("/obj/item/mecha_parts/mecha_equipment", MechEquipment);

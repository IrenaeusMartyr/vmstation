// Exosuit equipment (mecha/equipment/mecha_equipment.dm): attached to a mech, selected from its stats window or with
// the cycle button, used by clicking. Melee tools work on what's next to the mech, ranged ones at a distance; each
// has a cooldown and an energy cost drawn from the mech's cell
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import type { Mecha } from "./mecha";

export const MECHA_MELEE = 1;
export const MECHA_RANGED = 2;

export class MechEquipment extends Item {
  override type = "/obj/item/mecha_parts/mecha_equipment";
  equipCooldown = 0;
  equipReady = true;
  energyDrain = 0;
  chassis: Mecha | null = null;
  range = MECHA_MELEE;
  salvageable = true;
  selectable = true;
  harmful = false;
  destroySound = "sound/mecha/critdestr.ogg";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.equipCooldown = Number(v.equipCooldown ?? 0);
    this.energyDrain = Number(v.energyDrain ?? 0);
    this.range = Number(v.range ?? MECHA_MELEE);
    this.salvageable = v.salvageable !== 0 && v.salvageable !== false;
    this.selectable = v.selectable !== 0 && v.selectable !== false;
    this.harmful = !!v.harmful;
  }
  isRanged() {
    return !!(this.range & MECHA_RANGED);
  }
  isMelee() {
    return !!(this.range & MECHA_MELEE);
  }
  /** action_checks() */
  actionChecks(target: Atom | null) {
    const c = this.chassis;
    if (!target || !c || !this.equipReady) return false;
    if (this.energyDrain && !c.hasCharge(this.energyDrain)) return false;
    if (c.isCurrentlyEjecting) return false;
    if (c.equipmentDisabled) {
      c.occupant?.toChat("<span class='warning'>Error -- Equipment control unit is unresponsive.</span>");
      return false;
    }
    return true;
  }
  /** action(): what using it on a target does. True if it did something (starts the cooldown) */
  action(_target: Atom, _params?: Record<string, unknown>): boolean | Promise<boolean> {
    return false;
  }
  /** start_cooldown() */
  startCooldown() {
    this.setReady(false);
    this.chassis?.usePower(this.energyDrain);
    this.addTimer(() => this.setReady(true), this.equipCooldown);
  }
  /** do_after_cooldown(): the tool takes a moment, and the mech has to stay put facing the target */
  async doAfterCooldown(target: Atom) {
    const c = this.chassis;
    if (!c?.occupant) return false;
    const loc = c.loc;
    this.setReady(false);
    c.usePower(this.energyDrain);
    const ok = await c.occupant.doAfter(this.equipCooldown, target);
    this.setReady(true);
    return ok && this.stillAimed(target, loc);
  }
  async doAfterMecha(target: Atom, delay: number) {
    const c = this.chassis;
    if (!c?.occupant) return false;
    const loc = c.loc;
    const ok = await c.occupant.doAfter(delay, target);
    return ok && this.stillAimed(target, loc);
  }
  stillAimed(target: Atom, loc: Atom | null) {
    const c = this.chassis;
    return !!c && c.loc === loc && c.selected === this && c.facing(target);
  }
  setReady(ready: boolean) {
    this.equipReady = ready;
    this.chassis?.refreshStats();
  }
  /** can_attach() */
  canAttach(m: Mecha) {
    return m.equipment.length < m.maxEquip;
  }
  /** try_attach_part() */
  tryAttach(user: Mob, m: Mecha) {
    if (!this.canAttach(m)) {
      user.toChat(`<span class='warning'>You are unable to attach ${escapeHtml(this.name)} to ${escapeHtml(m.name)}!</span>`);
      return false;
    }
    if (!user.dropItem(this)) return false;
    this.attach(m);
    user.visibleMessage(`${escapeHtml(user.name)} attaches ${escapeHtml(this.name)} to ${escapeHtml(m.name)}.`, `<span class='notice'>You attach ${escapeHtml(this.name)} to ${escapeHtml(m.name)}.</span>`);
    return true;
  }
  attach(m: Mecha) {
    m.equipment.push(this);
    this.chassis = m;
    this.forceMove(m);
    m.refreshStats();
  }
  detach(to?: Atom | null) {
    const c = this.chassis;
    if (!c) return;
    this.forceMove(to ?? c.getTurf());
    c.equipment = c.equipment.filter((e) => e !== this);
    if (c.selected === this) c.selected = null;
    this.chassis = null;
    this.equipReady = true;
    c.refreshStats();
  }
  /** get_equip_info(): its line in the stats window */
  equipInfo() {
    const c = this.chassis;
    const dot = `<span style="color:${this.equipReady ? "#0f0" : "#f00"};">*</span>&nbsp;`;
    if (!c) return "";
    if (c.selected === this) return `${dot}<b>${escapeHtml(this.name)}</b>`;
    if (this.selectable) return `${dot}<a href='#' data-act='select' data-p='${escapeHtml(JSON.stringify({ eq: this.id }))}'>${escapeHtml(this.name)}</a>`;
    return `${dot}${escapeHtml(this.name)}`;
  }
  occupantMessage(msg: string) {
    this.chassis?.occupantMessage(msg);
  }
  /** Reloading tools that use up something (ammo, foam, cable) */
  rearm() {
    return false;
  }
  needsRearm() {
    return false;
  }
  override destroy() {
    const c = this.chassis;
    if (c) {
      c.equipment = c.equipment.filter((e) => e !== this);
      if (c.selected === this) c.selected = null;
      c.occupantMessage(`<span class='danger'>${escapeHtml(this.name)} is destroyed!</span>`);
      c.occupant?.client?.sendSound({ file: this.destroySound.replace(/\.ogg$/, ""), volume: 50 });
      this.chassis = null;
      c.refreshStats();
    }
    super.destroy();
  }
}

registerType("/obj/item/mecha_parts/mecha_equipment", MechEquipment);

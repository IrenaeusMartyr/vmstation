// The defibrillator mount, from game/machinery/defibrillator_mount.dm: holds a defibrillator on the wall and
// recharges it from the station's power. Grab the paddles with an empty hand (they snap back if you walk off);
// an ID with medical, security or command access locks the clamps, and in red alert any ID will.
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import { NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery } from "../machinery/machinery";
import { Defibrillator } from "./medical";
import { security, SEC_LEVELS } from "../announce";
import { Carbon } from "../mobs/human";

/** what a revive costs, so what counts as "powered" */
const REVIVE_COST = 1000;
const redAlert = () => SEC_LEVELS.indexOf(security.level) >= SEC_LEVELS.indexOf("red");

export class DefibMount extends Machinery {
  override type = "/obj/machinery/defibrillator_mount";
  defib: Defibrillator | null = null;
  /** with a defib loaded, it can't be removed until the clamps are unlocked */
  clampsLocked = false;

  override initialize() {
    super.initialize();
    if (this.type === "/obj/machinery/defibrillator_mount/loaded") this.defib = world.spawn<Defibrillator>("/obj/item/defibrillator/loaded", this);
    this.updateIcon();
  }
  override destroy() {
    this.defib?.qdel();
    this.defib = null;
    super.destroy();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.defib) {
      l.push("<span class='notice'>There is a defib unit hooked up. Alt-click to remove it.</span>");
      l.push(redAlert() ? "<span class='notice'>Due to a security situation, its locking clamps can be toggled by swiping any ID.</span>" : `<span class='notice'>Its locking clamps can be ${this.clampsLocked ? "dis" : ""}engaged by swiping an ID with access.</span>`);
    }
    return l;
  }
  override process(seconds: number) {
    const r = super.process(seconds);
    const cell = this.defib?.cell;
    if (cell && cell.charge < cell.maxcharge && this.isOperational()) {
      this.usePowerOnce(200);
      // 90% efficiency, slightly better than the cell charger's 87.5%
      cell.give(180);
      this.updateIcon();
    }
    // the paddles snap back if their holder walks away from the mount
    const paddles = this.defib?.paddles;
    const holder = paddles && paddles.loc !== this.defib ? paddles.holder : null;
    if (holder && !holder.adjacent(this)) this.defib!.retractPaddles();
    return r;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const d = this.defib;
    if (!d) return o;
    o.push({ icon: this.icon, state: "defib" });
    if (d.cell && d.cell.charge >= REVIVE_COST) {
      o.push({ icon: this.icon, state: d.safety ? "online" : "emagged" });
      o.push({ icon: this.icon, state: `charge${Math.ceil((d.cell.charge / d.cell.maxcharge) * 4) * 25}` });
    }
    if (this.clampsLocked) o.push({ icon: this.icon, state: "clamps" });
    return o;
  }
  getCell() {
    return this.defib?.cell ?? null;
  }
  override attackHand(user: Mob) {
    if (!this.defib) return user.toChat("<span class='warning'>There's no defibrillator unit loaded!</span>"), true;
    const p = this.defib.paddles;
    if (!p) return true;
    if (p.loc !== this.defib) return user.toChat(`<span class='warning'>${p.holder === user ? "You are already" : "Someone else is"} holding ${e(this.defib.name)}'s paddles!</span>`), true;
    if (user.putInHands(p, false)) this.defib.on = true;
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item instanceof Defibrillator) {
      if (this.defib) return user.toChat(`<span class='warning'>There's already a defibrillator in ${e(this.name)}!</span>`), true;
      if (item.itemFlags & NODROP || !user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand!</span>`), true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} hooks up ${e(item.name)} to ${e(this.name)}!</span>`, `<span class='notice'>You press ${e(item.name)} into the mount, and it clicks into place.</span>`);
      this.playSound("sound/machines/click.ogg", 50, true);
      this.defib = item;
      this.updateIcon();
      return true;
    }
    if (this.defib && item === this.defib.paddles) {
      this.defib.retractPaddles();
      return true;
    }
    const id = (item as Item & { getId?(): (Item & { access: number[] }) | null }).getId?.();
    if (id) {
      // anyone can toggle the clamps in red alert
      if (this.checkAccessList(id.access) || redAlert()) {
        if (!this.defib) return user.toChat("<span class='warning'>You can't engage the clamps on a defibrillator that isn't there.</span>"), true;
        this.clampsLocked = !this.clampsLocked;
        user.toChat(`<span class='notice'>Clamps ${this.clampsLocked ? "" : "dis"}engaged.</span>`);
        this.updateIcon();
      } else user.toChat("<span class='warning'>Insufficient access.</span>");
      return true;
    }
    if (item.isTool("multitool")) {
      if (!this.defib) return user.toChat("<span class='warning'>There isn't any defibrillator to clamp in!</span>"), true;
      if (!this.clampsLocked) return user.toChat(`<span class='warning'>${e(this.name)}'s clamps are disengaged!</span>`), true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} presses ${e(item.name)} into ${e(this.name)}'s ID slot...</span>`, `<span class='notice'>You begin overriding the clamps on ${e(this.name)}...</span>`);
      this.playSound("sound/machines/click.ogg", 50, true);
      if (!(await user.doAfter(100, this)) || !this.clampsLocked) return true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} pulses ${e(item.name)}, and ${e(this.name)}'s clamps slide up.</span>`, `<span class='notice'>You override the locking clamps on ${e(this.name)}!</span>`);
      this.playSound("sound/machines/locktoggle.ogg", 50, true);
      this.clampsLocked = false;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  altClick(user: Mob) {
    if (!(user instanceof Carbon) || !user.adjacent(this) || user.incapacitated()) return false;
    if (!this.defib) return user.toChat("<span class='warning'>It'd be hard to remove a defib unit from a mount that has none.</span>"), true;
    if (this.clampsLocked) return user.toChat(`<span class='warning'>You try to tug out ${e(this.defib.name)}, but the mount's clamps are locked tight!</span>`), true;
    if (!user.putInHands(this.defib, false)) return user.toChat("<span class='warning'>You need a free hand!</span>"), true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unhooks ${e(this.defib.name)} from ${e(this.name)}.</span>`, `<span class='notice'>You slide out ${e(this.defib.name)} from ${e(this.name)} and unhook the charging cables.</span>`);
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.defib = null;
    this.updateIcon();
    return true;
  }
}
registerType("/obj/machinery/defibrillator_mount", DefibMount);

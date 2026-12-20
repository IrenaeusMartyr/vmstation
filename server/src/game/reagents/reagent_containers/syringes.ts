// Syringes, from modules/reagents/reagent_containers/syringes.dm: drawing blood from the living (through their
// transfer_blood_to()) or solution from anything drawable, injecting the living or anything injectable, switching
// mode in hand, monkeys sometimes taking it badly, and the fill and draw/inject overlays.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import type { Mob } from "../../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { Living } from "../../mobs/living";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import type { Reagents } from "../holder";
import { ReagentContainer } from "./reagent_container";
import { log, LogCategory, logCombat } from "../../../log";
import { keyName } from "../../investigate";
import { prob } from "../../util";

export enum SyringeMode {
  Draw = 0,
  Inject = 1,
}

/** MONKEY_SYRINGE_RETALIATION_PROB: the chance a monkey turns on whoever syringed it */
const MONKEY_SYRINGE_RETALIATION_PROB = 20;

/** round(x, 5): to the nearest multiple */
const roundTo = (x: number, to: number) => Math.floor(x / to + 0.5) * to;

export class Syringe extends ReagentContainer {
  override type = "/obj/item/reagent_containers/syringe";
  override amountPerTransferFromThis = 5;
  override possibleTransferAmounts: number[] = [];
  override volume = 15;
  override reagentFlags: number = ReagentFlag.Transparent;
  mode = SyringeMode.Draw;
  /** needed for delayed drawing of blood */
  busy = false;
  /** does it pierce through thick clothes when shot with syringe gun */
  projPiercing = 0;

  override initialize() {
    super.initialize();
    // syringe starts in inject mode if its already got something inside
    if (this.listReagents) {
      this.mode = SyringeMode.Inject;
      this.updateIcon();
    }
  }
  onReagentChange() {
    this.updateIcon();
  }
  override pickup(user: Mob) {
    super.pickup(user);
    this.updateIcon();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.updateIcon();
  }
  override attackSelf(_user: Mob) {
    this.mode = this.mode === SyringeMode.Draw ? SyringeMode.Inject : SyringeMode.Draw;
    this.updateIcon();
  }
  override attackHand(user: Mob): boolean {
    const r = super.attackHand(user);
    this.updateIcon();
    return r;
  }
  override attackPaw(user: Mob): boolean {
    return this.attackHand(user);
  }
  override attackBy(_I: Item, _user: Mob): boolean {
    return false;
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (this.busy || !proximity) return;
    const other = (target as Atom & { reagents?: Reagents | null }).reagents;
    if (!other) return;
    let L: Living | null = null;
    if (target instanceof Living) {
      L = target;
      if (!L.canInject(user, true)) return;
    }
    // chance of monkey retaliation
    if (target.isType("/mob/living/carbon/monkey") && prob(MONKEY_SYRINGE_RETALIATION_PROB)) (target as Living & { retaliate(l: Living): void }).retaliate(user as Living);

    if (this.mode === SyringeMode.Draw) {
      if (this.reagents.total >= this.reagents.maxVolume) {
        user.toChat("<span class='notice'>The syringe is full.</span>");
        return;
      }
      if (L) {
        const drawnAmount = this.reagents.maxVolume - this.reagents.total;
        if (target !== user) {
          target.visibleMessage(`<span class='danger'>${e(user.name)} is trying to take a blood sample from ${e(target.name)}!</span>`, `<span class='userdanger'>${e(user.name)} is trying to take a blood sample from you!</span>`);
          this.busy = true;
          const living = L;
          if (!(await user.doMob(target, 3000, { extraChecks: () => living.canInject(user, true) }))) {
            this.busy = false;
            return;
          }
          if (this.reagents.total >= this.reagents.maxVolume) return;
        }
        this.busy = false;
        if (L.transferBloodTo(this, drawnAmount)) user.visibleMessage(`${e(user.name)} takes a blood sample from ${e(L.name)}.`);
        else user.toChat(`<span class='warning'>You are unable to draw any blood from ${e(L.name)}!</span>`);
      } else {
        if (!other.total) {
          user.toChat(`<span class='warning'>${e(target.name)} is empty!</span>`);
          return;
        }
        if (!target.isDrawable(user)) {
          user.toChat(`<span class='warning'>You cannot directly remove reagents from ${e(target.name)}!</span>`);
          return;
        }
        const trans = other.transferTo(this.reagents, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
        user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${trans} units of the solution. It now contains ${this.reagents.total} units.</span>`);
      }
      if (this.reagents.total >= this.reagents.maxVolume) {
        this.mode = this.mode === SyringeMode.Draw ? SyringeMode.Inject : SyringeMode.Draw;
        this.updateIcon();
      }
      return;
    }

    // Always log attemped injections for admins
    const contained = this.reagents.logList();
    logCombat(user, target, "attempted to inject", this, `which had ${contained}`);
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return;
    }
    // only checks on non-living mobs, due to how can_inject() handles
    if (!L && !target.isInjectable(user)) {
      user.toChat(`<span class='warning'>You cannot directly fill ${e(target.name)}!</span>`);
      return;
    }
    if (other.total >= other.maxVolume) {
      user.toChat(`<span class='notice'>${e(target.name)} is full.</span>`);
      return;
    }
    if (L) {
      if (!L.canInject(user, true)) return;
      if (L !== user) {
        L.visibleMessage(`<span class='danger'>${e(user.name)} is trying to inject ${e(L.name)}!</span>`, `<span class='userdanger'>${e(user.name)} is trying to inject you!</span>`);
        const living = L;
        if (!(await user.doMob(L, 3000, { extraChecks: () => living.canInject(user, true) }))) return;
        if (!this.reagents.total) return;
        if (other.total >= other.maxVolume) return;
        L.visibleMessage(`<span class='danger'>${e(user.name)} injects ${e(L.name)} with the syringe!`, `<span class='userdanger'>${e(user.name)} injects you with the syringe!</span>`);
      }
      if (L !== user) logCombat(user, L, "injected", this, `which had ${contained}`);
      else log(LogCategory.Attack, `${keyName(L)} injected themselves (${contained}) with ${this.name}`);
    }
    this.reagents.transferTo(other, this.amountPerTransferFromThis, 1, true, false, ReagentMethod.Inject, true, false, user);
    user.toChat(`<span class='notice'>You inject ${this.amountPerTransferFromThis} units of the solution. The syringe now contains ${this.reagents.total} units.</span>`);
    if (this.reagents.total <= 0 && this.mode === SyringeMode.Inject) {
      this.mode = SyringeMode.Draw;
      this.updateIcon();
    }
  }

  /** The rounded fill the icon and inhand are named for */
  private roundedVol(): number {
    if (!this.reagents?.total) return 0;
    return Math.max(1, Math.min(15, roundTo((this.reagents.total / this.volume) * 15, 5)));
  }
  override updateIconState() {
    const rounded = this.roundedVol();
    this.iconState = String(rounded);
    this.itemState = `syringe_${rounded}`;
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const rounded = this.roundedVol();
    if (rounded) o.push({ icon: "icons/obj/reagentfillings", state: `syringe${rounded}`, color: this.reagents.mixColor() });
    if (this.loc?.isType("/mob")) o.push({ icon: this.icon, state: this.mode === SyringeMode.Draw ? "draw" : "inject" });
    return o;
  }
}

registerType("/obj/item/reagent_containers/syringe", Syringe);

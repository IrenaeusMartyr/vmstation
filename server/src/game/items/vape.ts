// The e-cigarette (cigs_lighters.dm /obj/item/clothing/mask/vape). Fill it with anything (nicotine to start), wear it
// and it doses you a little at a time. Unscrew the cap to refill or overclock it with a multitool for clouds of
// vapour; emag it for bigger clouds and a small chance of it blowing up in your mouth
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { cloud, dose } from "../reagents/special";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { explosion } from "../explosion";
import { doSparks } from "../effects/effects";
import { pick, prob } from "../util";

const e = escapeHtml;
const REAGENTS_METABOLISM = 0.4;
const OPENCONTAINER = (1 << 2) | (1 << 3) | (1 << 4);

export class Vape extends Clothing {
  override type = "/obj/item/clothing/mask/vape";
  chemVolume = 100;
  vapetime = 0;
  screw = false;
  superMode = false;
  reagents!: Reagents;
  reagentFlags = 0;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.chemVolume, this);
    this.reagents.noReact = true;
    this.reagents.add("/datum/reagent/drug/nicotine", 50);
    if (!this.iconState) {
      const c = pick(["red", "blue", "black", "white", "green", "purple", "yellow", "orange"]);
      this.iconState = `${c}_vape`;
      this.itemState = `${c}_vape`;
    }
  }
  override buildOverlays(): Overlay[] {
    if (!this.screw) return [];
    return [{ icon: this.icon, state: this.emagged ? "vapeopen_high" : this.superMode ? "vapeopen_med" : "vapeopen_low", layer: 0.1 }];
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      this.screw = !this.screw;
      user.toChat(`<span class='notice'>You ${this.screw ? "open" : "close"} the cap on ${e(this.name)}.</span>`);
      if (this.screw) this.reagentFlags |= OPENCONTAINER;
      else this.reagentFlags &= ~OPENCONTAINER;
      this.updateIcon();
      return true;
    }
    if (item.isTool("multitool")) {
      if (this.screw && !this.emagged) {
        this.superMode = !this.superMode;
        user.toChat(`<span class='notice'>You ${this.superMode ? "increase" : "decrease"} the voltage of ${e(this.name)}.</span>`);
        this.updateIcon();
      } else if (this.screw && this.emagged) user.toChat(`<span class='warning'>${e(this.name)} can't be modified!</span>`);
      return true;
    }
    // Pouring in a refill with the cap off
    const src = (item as Item & { reagents?: Reagents; amountPerTransferFromThis?: number }).reagents;
    if (this.screw && src?.total) {
      const n = src.transferTo(this.reagents, (item as Item & { amountPerTransferFromThis?: number }).amountPerTransferFromThis ?? 10);
      if (n) user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${Math.round(n)} units of the contents of ${e(item.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (!this.screw) {
      user?.toChat("<span class='warning'>You need to open the cap to do that!</span>");
      return false;
    }
    if (this.emagged) {
      user?.toChat(`<span class='warning'>${e(this.name)} is already emagged!</span>`);
      return false;
    }
    this.emagged = true;
    this.superMode = false;
    user?.toChat(`<span class='warning'>You maximize the voltage of ${e(this.name)}.</span>`);
    doSparks(5, this);
    this.updateIcon();
    return true;
  }
  override attackSelf(user: Mob) {
    if (this.reagents.total > 0) {
      user.toChat(`<span class='notice'>You empty ${e(this.name)} of all reagents.</span>`);
      this.reagents.clear();
    }
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_mask") return;
    if (this.screw) return user.toChat("<span class='warning'>You need to close the cap first!</span>");
    user.toChat("<span class='notice'>You start puffing on the vape.</span>");
    this.reagents.noReact = false;
    SSobj.processing.add(this);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.reagents.noReact = true;
    SSobj.processing.delete(this);
  }
  wearer(): Carbon | null {
    return this.loc instanceof Human && this.loc.slots.wear_mask === this ? this.loc : null;
  }
  /** hand_reagents(): a puff's worth into the mouth */
  handReagents() {
    const c = this.wearer();
    if (!this.reagents.total) return;
    if (c) {
      const fraction = Math.min(REAGENTS_METABOLISM / this.reagents.total, 1);
      this.reagents.reaction(c, ReagentMethod.Ingest, fraction);
      const into = (c as Carbon & { reagents?: Reagents }).reagents;
      if (!into || !this.reagents.transferTo(into, REAGENTS_METABOLISM)) this.reagents.removeAll(REAGENTS_METABOLISM);
      if (this.reagents.amount("/datum/reagent/fuel")) {
        c.fireStacks = 2;
        c.igniteMob();
      }
      const plasma = this.reagents.amount("/datum/reagent/toxin/plasma");
      if (plasma) {
        // reagents_explosion: the plasma goes up
        const power = Math.round(plasma / 2.5);
        explosion(this, Math.floor(power / 4), Math.floor(power / 2), power, 0);
        this.qdel();
      }
      return;
    }
    this.reagents.removeAll(REAGENTS_METABOLISM);
  }
  process() {
    const m = this.loc;
    if (m instanceof Living && m.fireStacks > 0) m.igniteMob();
    this.vapetime++;
    if (!this.reagents.total) {
      if (m instanceof Living) m.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
      return PROCESS_KILL;
    }
    const t = this.getTurf();
    // The fat clouds
    if ((this.superMode || this.emagged) && this.vapetime > 3 && t) {
      const range = this.emagged ? 4 : 1;
      const carry = new Reagents(24, this);
      this.reagents.copy().transferTo(carry, 24);
      cloud(t, range, "/obj/effect/particle_effect/smoke/chem", 6);
      dose(carry, t, range, "breathe in the vapour");
      this.vapetime = 0;
      if (this.emagged && prob(5) && m instanceof Living) {
        this.playSound("sound/effects/pop_expl.ogg", 50, false);
        m.applyDamage(20, "burn", "head");
        m.paralyze(300);
        doSparks(5, this);
        m.toChat(`<span class='userdanger'>${e(this.name)} suddenly explodes in your mouth!</span>`);
        this.qdel();
        return PROCESS_KILL;
      }
    }
    this.handReagents();
    return undefined;
  }
}

registerType("/obj/item/clothing/mask/vape", Vape);
void world;

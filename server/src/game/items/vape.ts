// The e-cigarette (cigs_lighters.dm /obj/item/clothing/mask/vape). Fill it with anything (nicotine to start), wear it
// and it doses you a little at a time. Unscrew the cap to refill or overclock it with a multitool for clouds of
// vapour; emag it for bigger clouds and a small chance of it blowing up in your mouth
import { escapeHtml } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Clothing } from "./items";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { reagentsExplosion } from "../reagents/special";
import { SmokeMachineSpread } from "../effects/smoke";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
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
  /** OPENCONTAINER while the cap is off: containers pour into it */
  get acceptsReagents(): boolean {
    return this.screw;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      this.screw = !this.screw;
      user.toChat(`<span class='notice'>You ${this.screw ? "open" : "close"} the cap on ${e(this.name)}.</span>`);
      if (this.screw) this.reagentFlags |= OPENCONTAINER;
      else this.reagentFlags &= ~OPENCONTAINER;
      this.updateIcon();
    }
    if (item.isTool("multitool")) {
      // also kinky
      if (this.screw && !this.emagged) {
        this.superMode = !this.superMode;
        user.toChat(`<span class='notice'>You ${this.superMode ? "increase" : "decrease"} the voltage of ${e(this.name)}.</span>`);
        this.updateIcon();
      }
      if (this.screw && this.emagged) user.toChat(`<span class='warning'>${e(this.name)} can't be modified!</span>`);
      else return super.attackBy(item, user);
    }
    return true;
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
  /** hand_reagents(): a puff's worth into the mouth, which reacts at once, making them a little more dangerous than
   *  cigarettes. Fuel sets the vaper alight and plasma goes off */
  handReagents() {
    const c = this.wearer();
    if (!this.reagents.total) return;
    if (c) {
      const fraction = Math.min(REAGENTS_METABOLISM / this.reagents.total, 1);
      this.reagents.reaction(c, ReagentMethod.Ingest, fraction);
      const into = (c as Carbon & { reagents?: Reagents }).reagents;
      if (!into || !this.reagents.transferTo(into, REAGENTS_METABOLISM)) this.reagents.removeAny(REAGENTS_METABOLISM);
      if (this.reagents.amount("/datum/reagent/fuel")) {
        // HOT STUFF
        c.fireStacks = 2;
        c.igniteMob();
      }
      // the plasma explodes when exposed to fire
      const plasma = this.reagents.amount("/datum/reagent/toxin/plasma");
      if (plasma) {
        reagentsExplosion(Math.round(plasma / 2.5), this.getTurf() ?? this, 0, false);
        this.qdel();
      }
      return;
    }
    this.reagents.removeAny(REAGENTS_METABOLISM);
  }
  process() {
    const M = this.loc;
    if (M instanceof Living) M.igniteMob();
    this.vapetime++;
    if (!this.reagents.total) {
      // it's reusable so it won't unequip when empty
      if (M instanceof Mob) {
        M.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
        return PROCESS_KILL;
      }
      return undefined;
    }
    // open flame removed because vapes are a closed system, they wont light anything on fire
    // Time to start puffing those fat vapes, yo
    if (this.superMode && this.vapetime > 3) {
      new SmokeMachineSpread().setUpMachine(this.reagents, 1, 24, this.loc).start();
      this.vapetime = 0;
    }
    if (this.emagged && this.vapetime > 3) {
      new SmokeMachineSpread().setUpMachine(this.reagents, 4, 24, this.loc).start();
      this.vapetime = 0;
      // small chance for the vape to break and deal damage if it's emagged
      if (prob(5) && M instanceof Living) {
        this.getTurf()?.playSound("sound/effects/pop_expl.ogg", 50, false);
        M.applyDamage(20, "burn", "head");
        M.paralyze(300);
        doSparks(5, this);
        M.toChat(`<span class='userdanger'>${e(this.name)} suddenly explodes in your mouth!</span>`);
        this.qdel();
        return PROCESS_KILL;
      }
    }
    if (this.reagents.total) this.handReagents();
    return undefined;
  }
}

registerType("/obj/item/clothing/mask/vape", Vape);

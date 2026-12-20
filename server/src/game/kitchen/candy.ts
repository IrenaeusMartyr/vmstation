// The lollipop and the gumball (food/snacks_other.dm), and the cyborg treat fabricator's copies of them that vanish
// after two minutes unless someone picks them up. A lollipop worn in the mouth is sucked down over time
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { ThrownThing } from "../../engine/movable";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { Snack } from "../reagents/containers";
import { ReagentMethod, REAGENTS_METABOLISM } from "../reagents/reagent";
import type { Reagents } from "../reagents/holder";
import { randomRgb } from "../util";

/** How long a fabricated treat lasts on the floor, in milliseconds */
const CYBORG_TREAT_LIFETIME = 120000;

export class Lollipop extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/lollipop";
  /** head: the coloured candy on the stick */
  head: Overlay = { icon: "icons/obj/lollipop", state: "lollipop_head" };
  headcolor = "#000000";
  succDur = 180;
  succInt = 10000;
  nextSucc = 0;

  override initialize() {
    super.initialize();
    this.changeHeadColor(randomRgb());
  }

  /** handle_reagents(): in a carbon's mouth the candy is ingested; otherwise it just wears away */
  handleReagents() {
    const R = this.reagents;
    if (!R.total) return;
    const C = this.loc as (Mob & { getSlot?(s: string): unknown; reagents?: Reagents | null }) | null;
    if (C?.isType("/mob/living/carbon") && C.getSlot?.("wear_mask") === this) {
      // if it's in the human/monkey mouth, transfer reagents to the mob
      const fraction = Math.min(REAGENTS_METABOLISM / R.total, 1);
      R.reaction(C, ReagentMethod.Ingest, fraction);
      if (!C.reagents || !R.transferTo(C.reagents, REAGENTS_METABOLISM)) R.removeAny(REAGENTS_METABOLISM);
      return;
    }
    R.removeAny(REAGENTS_METABOLISM);
  }

  process() {
    if (this.loc?.isType("/mob/living/carbon")) {
      if (this.succDur < 1) {
        this.qdel();
        return undefined;
      }
      this.succDur--;
      if (this.reagents?.total && this.nextSucc <= world.time) {
        this.handleReagents();
        this.nextSucc = world.time + this.succInt;
      }
    }
    return undefined;
  }

  /** Sucked on only while worn as a mask */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_mask") SSobj.processing.add(this);
    else SSobj.processing.delete(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** change_head_color() */
  changeHeadColor(C: string) {
    this.headcolor = C;
    this.addedOverlays = this.addedOverlays.filter((o) => o !== this.head);
    this.head = { ...this.head, color: C };
    this.addOverlay(this.head);
  }

  /** throw_impact(): it won't fly as hard again */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const r = super.throwImpact(hitAtom, TT);
    this.throwSpeed = 1;
    this.throwforce = 0;
    return r;
  }
}

/** The fabricator's lollipop: gone in two minutes unless someone takes it */
export class CyborgLollipop extends Lollipop {
  override type = "/obj/item/reagent_containers/food/snacks/lollipop/cyborg";
  spamchecking = true;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.spamcheck(), CYBORG_TREAT_LIFETIME);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.spamchecking = false;
  }
  spamcheck() {
    if (this.spamchecking) this.qdel();
  }
}

export class Gumball extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/gumball";
  override initialize() {
    super.initialize();
    this.color = randomRgb();
  }
}

/** The fabricator's gumball: gone in two minutes unless someone takes it */
export class CyborgGumball extends Gumball {
  override type = "/obj/item/reagent_containers/food/snacks/gumball/cyborg";
  spamchecking = true;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.spamcheck(), CYBORG_TREAT_LIFETIME);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.spamchecking = false;
  }
  spamcheck() {
    if (this.spamchecking) this.qdel();
  }
}

registerType("/obj/item/reagent_containers/food/snacks/lollipop", Lollipop);
registerType("/obj/item/reagent_containers/food/snacks/lollipop/cyborg", CyborgLollipop);
registerType("/obj/item/reagent_containers/food/snacks/gumball", Gumball);
registerType("/obj/item/reagent_containers/food/snacks/gumball/cyborg", CyborgGumball);

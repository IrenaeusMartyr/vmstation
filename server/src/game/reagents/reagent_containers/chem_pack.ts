// The chem pack, from modules/reagents/reagent_containers/chem_pack.dm: an open IV bag that alt-click seals (only
// drawable and injectable then, for sabotage or ghetto use), unless a clumsy hand spills it over its owner.
import type { Mob } from "../../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { Carbon } from "../../mobs/human";
import { Living } from "../../mobs/living";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer } from "./reagent_container";
import { prob } from "../../util";

export class ChemPack extends ReagentContainer {
  override type = "/obj/item/reagent_containers/chem_pack";
  override volume = 100;
  override reagentFlags: number = ReagentFlag.OpenContainer;
  override spillable = true;
  sealed = false;

  onReagentChange() {
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const v = Math.min(Math.floor((this.reagents?.total ?? 0) / this.volume * 10), 10);
    if (v > 0) o.push({ icon: "icons/obj/reagentfillings", state: `chempack${v}`, color: this.reagents.mixColor() });
    return o;
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, true) || this.sealed) return;
    if (user instanceof Carbon && user.hasTrait(Trait.Clumsy) && prob(50)) {
      user.toChat("<span class='warning'>Uh... whoops! You accidentally spill the content of the bag onto yourself.</span>");
      this.splashReagents(user);
      return;
    }
    this.reagents.flags = ReagentFlag.None;
    // To allow for sabotage or ghetto use.
    this.reagentFlags = ReagentFlag.Drawable | ReagentFlag.Injectable;
    this.reagents.flags = this.reagentFlags;
    this.spillable = false;
    this.sealed = true;
    user.toChat("<span class='notice'>You seal the bag.</span>");
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.sealed ? "<span class='notice'>The bag is sealed shut.</span>" : "<span class='notice'>Alt-click to seal it.</span>");
    return l;
  }

  override attackSelf(user: Mob) {
    if (this.sealed) return;
    super.attackSelf(user);
  }
}

registerType("/obj/item/reagent_containers/chem_pack", ChemPack);

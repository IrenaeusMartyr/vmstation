// Bottles, from modules/reagents/reagent_containers/bottle.dm: small glass containers with their own fill levels,
// the stocked chemical and culture bottles (the cultures through spawned_disease) and the traitor's poison bottle
// with three units of something extra.
import { registerType } from "../../../engine/registry";
import type { Overlay } from "@vmstation/shared";
import { pick } from "../../util";
import { GlassContainer } from "./glass";

/** bottle/update_icon()'s fill levels */
function bottleFillState(base: string, percent: number): string {
  if (percent <= 9) return `${base}-10`;
  if (percent <= 29) return `${base}25`;
  if (percent <= 49) return `${base}50`;
  if (percent <= 69) return `${base}75`;
  return `${base}100`;
}

export class Bottle extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/bottle";
  override possibleTransferAmounts = [5, 10, 15, 25, 30];
  override volume = 30;
  override initialize() {
    super.initialize();
    if (!this.iconState) this.iconState = "bottle";
    this.updateIcon();
  }
  onReagentChange() {
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.reagents?.total) return o;
    const percent = Math.floor((this.reagents.total / this.volume) * 100);
    o.push({ icon: "icons/obj/reagentfillings", state: bottleFillState(this.iconState, percent), color: this.reagents.mixColor() });
    return o;
  }
}

/** The traitor's poison bottle: three units of one of six poisons besides */
export class TraitorBottle extends Bottle {
  override type = "/obj/item/reagent_containers/glass/bottle/traitor";
  extraReagent: string | null = null;
  override initialize() {
    super.initialize();
    this.extraReagent = pick(["/datum/reagent/toxin/polonium", "/datum/reagent/toxin/histamine", "/datum/reagent/toxin/formaldehyde", "/datum/reagent/toxin/venom", "/datum/reagent/toxin/fentanyl", "/datum/reagent/toxin/cyanide"]);
    this.reagents.add(this.extraReagent, 3);
  }
}

registerType("/obj/item/reagent_containers/glass/bottle", Bottle);
registerType("/obj/item/reagent_containers/glass/bottle/traitor", TraitorBottle);

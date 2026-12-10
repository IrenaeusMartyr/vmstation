// Recurring extracts (crossbreeding/recurring.dm): a normal extract wrapped around a core that gives it a new use
// every few seconds, until it's used up its last one and the light inside dies out.
import { escapeHtml as e } from "../../../engine/atom";
import { registerType } from "../../../engine/registry";
import { pathOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { SSobj } from "../../../controllers/subsystems";
import type { SlimeExtract } from "../xenobiology";
import { SlimeCross } from "./corecross";

/** /obj/item/slimecross/recurring */
class RecurringExtract extends SlimeCross {
  override type = "/obj/item/slimecross/recurring";
  extractType: unknown = null;
  private extract: SlimeExtract | null = null;
  private cooldown = 0;
  /** In sets of 2 seconds */
  maxCooldown = 5;

  override initialize() {
    super.initialize();
    if (!this.extractType) return;
    const extract = world.spawn<SlimeExtract>(pathOf(this.extractType)!, this.loc);
    this.extract = extract;
    this.visibleMessage(`<span class='notice'>${e(this.name)} wraps a layer of goo around itself!</span>`);
    extract.name = this.name;
    extract.desc = this.desc;
    extract.icon = this.icon;
    extract.iconState = this.iconState;
    extract.color = this.color;
    extract.recurring = true;
    this.forceMove(extract);
    SSobj.processing.add(this);
  }

  process() {
    const extract = this.extract!;
    if (this.cooldown > 0) this.cooldown--;
    else if (extract.uses < 10 && extract.uses > 0) {
      extract.uses++;
      this.cooldown = this.maxCooldown;
    } else if (extract.uses <= 0) {
      extract.visibleMessage(`<span class='warning'>The light inside ${e(extract.name)} flickers and dies out.</span>`);
      extract.desc = "A tiny, inert core, bleeding dark, cerulean-colored goo.";
      extract.iconState = "prismatic";
      this.qdel();
    }
  }

  override destroy() {
    super.destroy();
    SSobj.processing.delete(this);
  }
}

registerType("/obj/item/slimecross/recurring", RecurringExtract);

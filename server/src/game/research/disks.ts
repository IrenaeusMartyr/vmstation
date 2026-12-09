// Disks for transporting design datums (designs.dm and research_disk.dm), with the golem shell disk
// (lavaland_ruin_code.dm) and the necropolis modkit discs (necropolis_chests.dm), which carry their own new design
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { pathOf } from "../../engine/typetree";
import { rand } from "../util";
import { AdminTechweb, Design, Techweb } from "./techweb";

/** /obj/item/disk/design_disk */
export class DesignDisk extends Item {
  override type = "/obj/item/disk/design_disk";
  blueprints: (Design | null)[] = [];
  maxBlueprints = 1;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    for (let i = 0; i < this.maxBlueprints; i++) this.blueprints.push(null);
  }
}

/** A gift from the Liberator. */
export class GolemShellDisk extends DesignDisk {
  override type = "/obj/item/disk/design_disk/golem_shell";
  override initialize() {
    super.initialize();
    this.blueprints[0] = Design.fromType("/datum/design/golem_shell");
  }
}

/** A design disc containing the design for a unique kinetic accelerator modkit. */
export class ModkitDisc extends DesignDisk {
  override type = "/obj/item/disk/design_disk/modkit_disc";
  override initialize() {
    super.initialize();
    const modkitDesign = pathOf(initial(this.type, "modkitDesign")) ?? "/datum/design/unique_modkit";
    this.blueprints[0] = Design.fromType(modkitDesign);
  }
}

/** /obj/item/disk/tech_disk: a techweb of its own */
export class TechDisk extends Item {
  override type = "/obj/item/disk/tech_disk";
  storedResearch!: Techweb;
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
    this.storedResearch = new Techweb();
  }
}

/** A debug item for research */
export class DebugTechDisk extends TechDisk {
  override type = "/obj/item/disk/tech_disk/debug";
  override initialize() {
    super.initialize();
    this.storedResearch = new AdminTechweb();
  }
}

registerType("/obj/item/disk/design_disk", DesignDisk);
registerType("/obj/item/disk/design_disk/golem_shell", GolemShellDisk);
registerType("/obj/item/disk/design_disk/modkit_disc", ModkitDisc);
registerType("/obj/item/disk/tech_disk", TechDisk);
registerType("/obj/item/disk/tech_disk/debug", DebugTechDisk);

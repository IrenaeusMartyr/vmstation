// More structures: paper frame walls and doors
// (window.dm, mineral_doors.dm), the puddle (watercloset.dm), and the geyser that a reinforced plunger starts (lavaland/geyser.dm).
import type { Obj } from "../../engine/obj";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "./structures";
import { MineralDoor, ignite } from "./furniture";
import { Reagents } from "../reagents/holder";
import { SSfluids } from "../plumbing/plumbing";
import { initial } from "../../engine/typetree";
import { rand } from "../util";

async function patchWithPaper(o: MineralDoor, item: Item, user: Mob) {
  user.visibleMessage(`${e(user.name)} starts to patch the holes in ${e(o.name)}.`, `<span class='notice'>You start patching some of the holes in ${e(o.name)}!</span>`);
  if (!(await user.doAfter(2000, o))) return;
  o.objIntegrity = Math.min(o.objIntegrity + 4, o.maxIntegrity);
  item.qdel();
  user.visibleMessage(`${e(user.name)} patches some of the holes in ${e(o.name)}.`, `<span class='notice'>You patch some of the holes in ${e(o.name)}!</span>`);
  o.updateIcon();
}

export class PaperFrameDoor extends MineralDoor {
  override type = "/obj/structure/mineral_door/paperframe";
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.objIntegrity < this.maxIntegrity) l.push("<span class='info'>It looks a bit damaged, you may be able to fix it with some <b>paper</b>.</span>");
    return l;
  }
  override async attackBy(item: Item, user: Mob) {
    // BURN IT ALL DOWN JIM
    if (item.heat > 0) return ignite(this, item.heat), true;
    if (user.intent !== "harm" && item.isType("/obj/item/paper") && this.objIntegrity < this.maxIntegrity) {
      await patchWithPaper(this, item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** No digging and no welding: a crowbar pries it apart */
  override async pickaxeDoor() {
    return false;
  }
  override async welderAct() {
    return true;
  }
  override crowbarDeconstructs() {
    return true;
  }
}

/** The geyser: a reinforced plunger gets it going, and it keeps filling with oil (or worse) */
export class Geyser extends Structure {
  override type = "/obj/structure/geyser";
  eruptingState: string | null = null;
  activated = false;
  reagentId = "/datum/reagent/oil";
  /** how much it adds every two seconds */
  potency = 2;
  maxVolume = 500;
  startVolume = 50;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    if (this.type === "/obj/structure/geyser/random") this.reagentId = rand(1, 3) <= 2 ? "/datum/reagent/oil" : "/datum/reagent/clf3";
  }
  /** The soup overlay's colour, mixed from what it started with */
  private soupColor: string | null = null;
  startChemming() {
    this.activated = true;
    this.reagents = new Reagents(this.maxVolume, this, ReagentFlag.Drainable);
    this.reagents.add(this.reagentId, this.startVolume);
    // Its main function is to be plumbed, so use SSfluids
    SSfluids.processing.add(this);
    if (this.eruptingState) this.iconState = this.eruptingState;
    else this.soupColor = this.reagents.mixColor?.() ?? null;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    if (!this.activated || this.eruptingState) return [];
    return [{ icon: "icons/obj/lavaland/terrain", state: `${initial(this.type, "iconState") ?? "geyser"}_soup`, color: this.soupColor ?? undefined }];
  }
  process() {
    if (this.activated && this.reagents && this.reagents.total <= this.reagents.maxVolume) this.reagents.add(this.reagentId, this.potency);
  }
  /** plunger_act(): only a reinforced one is strong enough, and it only starts once */
  override async plungerAct(P: Item, user: Mob, reinforced: boolean): Promise<boolean> {
    if (!reinforced) {
      user.toChat(`<span class='warning'>The ${e(P.name)} isn't strong enough!</span>`);
      return false;
    }
    if (this.activated) {
      user.toChat(`<span class='warning'>The ${e(this.name)} is already active!</span>`);
      return false;
    }
    user.toChat(`<span class='notice'>You start vigorously plunging ${e(this.name)}!</span>`);
    if ((await user.doAfter(50 * (P as Plunger).plungeMod, this)) && !this.activated) this.startChemming();
    return false;
  }
  override destroy() {
    SSfluids.processing.delete(this);
    super.destroy();
  }
}

/** /obj/item/plunger: plunger_act() on whatever it's used on */
export class Plunger extends Item {
  override type = "/obj/item/plunger";
  /** Scales the time it takes to plunge something */
  plungeMod = 1;
  /** Strong enough for heavy duty work like geysers */
  reinforced = false;

  override attackObj(O: Obj, user: Mob) {
    void Promise.resolve(O.plungerAct(this, user, this.reinforced)).then((plunged) => {
      if (!plunged && !O.destroyed && !this.destroyed) super.attackObj(O, user);
    });
  }
}

registerType("/obj/structure/mineral_door/paperframe", PaperFrameDoor);
registerType("/obj/structure/geyser", Geyser);
registerType("/obj/item/plunger", Plunger);

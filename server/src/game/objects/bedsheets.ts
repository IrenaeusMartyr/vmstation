// Bedsheets and linen bins (bedsheet_bin.dm)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf } from "../../engine/typetree";
import { Structure } from "./structures";
import { newStack } from "../items/items";
import { addFingerprint, transferFingerprints } from "../forensics";
import { Living } from "../mobs/living";
import { pick, prob } from "../util";

const ABOVE_MOB_LAYER = 4.1;
const WEIGHT_CLASS_BULKY = 4;
const RANDOM_SHEET = "/obj/item/bedsheet/random";
const DORMS_SHEET = "/obj/item/bedsheet/dorms";
const DORM_COLOURS: readonly string[] = [
  "/obj/item/bedsheet", "/obj/item/bedsheet/blue", "/obj/item/bedsheet/green", "/obj/item/bedsheet/grey", "/obj/item/bedsheet/orange",
  "/obj/item/bedsheet/purple", "/obj/item/bedsheet/red", "/obj/item/bedsheet/yellow", "/obj/item/bedsheet/brown", "/obj/item/bedsheet/black",
];
const DORM_SPECIALS: readonly string[] = ["/obj/item/bedsheet/patriot", "/obj/item/bedsheet/rainbow", "/obj/item/bedsheet/ian", "/obj/item/bedsheet/cosmos", "/obj/item/bedsheet/nanotrasen"];

/** /obj/item/bedsheet */
export class Bedsheet extends Item {
  override type = "/obj/item/bedsheet";
  /** dream_messages: what sleeping under it puts in your dreams */
  dreamMessages: string[] = ["white"];

  override initialize() {
    super.initialize();
    // The random ones become a real sheet: any at all, or for the dorms a plain colour four times in five
    const path = this.isType(RANDOM_SHEET)
      ? pick(["/obj/item/bedsheet", ...subtypesOf("/obj/item/bedsheet")].filter((p) => p !== RANDOM_SHEET))
      : this.isType(DORMS_SHEET) ? pick(prob(80) ? DORM_COLOURS : DORM_SPECIALS) : null;
    if (!path) return;
    world.spawn(path, this.loc);
    this.addTimer(() => this.qdel(), 0);
  }

  /** attack(): a sheet does for drapes, starting or cancelling a procedure; with none to start, it hits them */
  override attack(M: Mob, user: Mob) {
    if (!(M instanceof Living)) return super.attack(M, user);
    void Living.initiateSurgery(this, M, user).then((started) => {
      if (!started && !this.destroyed && user.holds(this)) super.attack(M, user);
    });
  }

  /** attack_self(): over you, or smoothed out beneath you again */
  override attackSelf(user: Mob) {
    // No telekinetic grabbing
    if (!user.canReach(this) || !user.dropItemToGround(this)) return;
    const uncovered = initial<number>(this.type, "layer")!;
    if (this.layer === uncovered) {
      this.layer = ABOVE_MOB_LAYER;
      user.toChat(`<span class='notice'>You cover yourself with ${escapeHtml(this.name)}.</span>`);
      this.pixelX = 0;
      this.pixelY = 0;
    } else {
      this.layer = uncovered;
      user.toChat(`<span class='notice'>You smooth ${escapeHtml(this.name)} out beneath you.</span>`);
    }
    addFingerprint(this, user);
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (!item.isTool("wirecutter") && !item.sharpness) return super.attackBy(item, user, params);
    const cloth = newStack("/obj/item/stack/sheet/cloth", this.getTurf(), 3);
    if (cloth) {
      transferFingerprints(this, cloth);
      addFingerprint(cloth, user);
    }
    this.qdel();
    user.toChat(`<span class='notice'>You tear ${escapeHtml(this.name)} up.</span>`);
    return true;
  }
}

/** /obj/structure/bedsheetbin: the linen bin, with room for one small thing among the sheets */
export class BedsheetBin extends Structure {
  override type = "/obj/structure/bedsheetbin";
  amount = 10;
  /** The sheets put in by hand, the last in first out. The rest are made as they're taken */
  sheets: Item[] = [];
  hidden: Item | null = null;

  override examine(user: Mob): string[] {
    const lines = super.examine(user);
    if (this.amount < 1) lines.push("There are no bed sheets in the bin.");
    else if (this.amount === 1) lines.push("There is one bed sheet in the bin.");
    else lines.push(`There are ${this.amount} bed sheets in the bin.`);
    return lines;
  }
  override updateIconState() {
    this.iconState = this.amount === 0 ? "linenbin-empty" : this.amount <= 5 ? "linenbin-half" : "linenbin-full";
  }
  /** fire_act(): the sheets go up first */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    if (this.amount) {
      this.amount = 0;
      this.updateIcon();
    }
    return super.fireAct(exposedTemperature, exposedVolume);
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof Bedsheet) {
      if (!user.transferItemTo(item, this)) return false;
      this.sheets.push(item);
      this.amount++;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return false;
    }
    if (item.isTool("wrench")) {
      void this.defaultUnfastenWrench(user, item, 500);
      return false;
    }
    if (item.isTool("screwdriver")) {
      void this.disassemble(item, user);
      return false;
    }
    // There have to be sheets to hide it among, and nothing else hidden there
    if (this.amount && !this.hidden && item.wClass < WEIGHT_CLASS_BULKY) {
      if (!user.transferItemTo(item, this)) {
        user.toChat(`<span class='warning'>${escapeHtml(item.name)} is stuck to your hand, you cannot hide it among the sheets!</span>`);
        return false;
      }
      this.hidden = item;
      user.toChat(`<span class='notice'>You hide ${escapeHtml(item.name)} among the sheets.</span>`);
    }
    return false;
  }
  private async disassemble(tool: Item, user: Mob) {
    if (this.flags1 & NODECONSTRUCT_1) return;
    if (this.amount) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be empty first!</span>`);
    if (!(await tool.useTool(this, user, 500, 50))) return;
    user.toChat(`<span class='notice'>You disassemble ${escapeHtml(this.name)}.</span>`);
    newStack("/obj/item/stack/rods", this.loc, 2);
    this.qdel();
  }

  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  /** The next sheet, and whatever was hidden among them */
  private takeSheet(): { sheet: Item; hidden: Item | null } | null {
    if (this.amount < 1) return null;
    this.amount--;
    const sheet = this.sheets.pop() ?? world.spawn<Item>("/obj/item/bedsheet", this.loc);
    sheet.forceMove(this.dropLocation());
    const hidden = this.hidden;
    this.hidden = null;
    hidden?.forceMove(this.dropLocation());
    this.updateIcon();
    return { sheet, hidden };
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (user instanceof Living && !user.mobilityItem) return false;
    const taken = this.takeSheet();
    if (taken) {
      user.putInHands(taken.sheet);
      user.toChat(`<span class='notice'>You take ${escapeHtml(taken.sheet.name)} out of ${escapeHtml(this.name)}.</span>`);
      if (taken.hidden) user.toChat(`<span class='notice'>${escapeHtml(taken.hidden.name)} falls out of ${escapeHtml(taken.sheet.name)}!</span>`);
    }
    addFingerprint(this, user);
    return false;
  }
  override attackTk(user: Mob) {
    const taken = this.takeSheet();
    if (taken) user.toChat(`<span class='notice'>You telekinetically remove ${escapeHtml(taken.sheet.name)} from ${escapeHtml(this.name)}.</span>`);
    addFingerprint(this, user);
  }
}

registerType("/obj/item/bedsheet", Bedsheet);
registerType("/obj/structure/bedsheetbin", BedsheetBin);

// False walls (game/objects/structures/false_walls.dm): they look like the wall they're named for and slide open when
// pushed. The uranium and plasma ones are in mineral_objects.ts, the brass one in antag/clock_furniture.ts
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { airUpdate } from "../atmos/air";
import { newStack } from "../items/items";
import { Living } from "../mobs/living";
import { Structure } from "./structures";

/** How long it takes to slide open or shut */
const SLIDE_TIME = 500;

export class FalseWall extends Structure {
  override type = "/obj/structure/falsewall";
  override density = true;
  protected override _opacity = true;
  /** What it gives back when taken apart, and how much */
  mineral = "/obj/item/stack/sheet/metal";
  mineralAmount = 2;
  /** The wall it becomes when its bolts are tightened */
  walltype = "/turf/closed/wall";
  girderType = "/obj/structure/girder/displaced";
  opening = false;
  /** The smoothing it goes back to when shut */
  private shutSmoothing = 0;

  override initialize() {
    this.shutSmoothing = this.smooth;
    super.initialize();
    airUpdate(this);
  }

  // ---- opening ----
  override attackHand(user: Mob): boolean {
    if (this.opening) return false;
    if (super.attackHand(user)) return true;
    this.opening = true;
    this.updateIcon();
    // Stop people from using this as a shield
    if (!this.density && this.getTurf()?.contents.some((c) => c instanceof Living)) {
      this.opening = false;
      return false;
    }
    this.addTimer(() => this.toggleOpen(), SLIDE_TIME);
    return false;
  }
  /** toggle_open() */
  toggleOpen() {
    if (this.destroyed) return;
    this.density = !this.density;
    this.opacity = this.density;
    this.opening = false;
    this.updateIcon();
    airUpdate(this);
  }
  /** update_icon(): joined up with the walls around it only while it's shut */
  override updateIcon() {
    const shut = this.density && !this.opening;
    this.smooth = shut ? this.shutSmoothing : 0;
    if (!shut) this.smoothCorners = null;
    else if (!this.smoothCorners) world.queueSmooth(this);
    super.updateIcon();
  }
  override updateIconState() {
    if (this.opening) this.iconState = this.density ? "fwall_opening" : "fwall_closing";
    else if (!this.density) this.iconState = "fwall_open";
    else this.iconState = String(initial(this.type, "iconState") ?? "");
  }

  // ---- taking it apart ----
  /** ChangeToWall() */
  changeToWall(): Turf | null {
    const T = this.getTurf()?.placeOnTop(this.walltype) ?? null;
    this.qdel();
    return T;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.opening) {
      user.toChat("<span class='warning'>You must wait until the door has stopped moving!</span>");
      return false;
    }
    if (W.toolBehaviour === "screwdriver") {
      this.tightenBolts(user);
      return false;
    }
    if (W.toolBehaviour === "welder") return this.weldApart(W, user);
    if (W.isType("/obj/item/pickaxe/drill/jackhammer")) {
      W.playToolSound(this);
      this.dismantle(user);
      return false;
    }
    return super.attackBy(W, user, params);
  }
  private tightenBolts(user: Mob) {
    if (!this.density) return user.toChat("<span class='warning'>You can't reach, close it first!</span>");
    const T = this.getTurf();
    if (!T || T.density) return user.toChat(`<span class='warning'>${e(this.name)} is blocked!</span>`);
    if (!T.isType("/turf/open/floor")) return user.toChat(`<span class='warning'>${e(this.name)} bolts must be tightened on the floor!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} tightens some bolts on the wall.</span>`, "<span class='notice'>You tighten the bolts on the wall.</span>");
    this.changeToWall();
  }
  private async weldApart(W: Item, user: Mob): Promise<boolean> {
    if ((await W.useTool(this, user, 0, 50)) && !this.destroyed) this.dismantle(user);
    return false;
  }
  /** dismantle() */
  protected dismantle(user: Mob, tool: Item | null = null) {
    user.visibleMessage(`${e(user.name)} dismantles the false wall.`, "<span class='notice'>You dismantle the false wall.</span>");
    if (tool) tool.playToolSound(this, 100);
    else this.playSound("sound/items/welder.ogg", 100, true);
    this.deconstruct(true);
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (disassembled) world.spawn(this.girderType, this.loc);
      if (this.mineralAmount) newStack(this.mineral, this.loc, this.mineralAmount);
    }
    this.qdel();
  }

  /** get_dumping_location(): nothing is dumped through it */
  override getDumpingLocation(): Atom | null {
    return null;
  }
  /** examine_status(): so you can't detect false walls by examining them */
  protected override examineStatus(user: Mob): string | null {
    user.toChat("<span class='notice'>The outer plating is <b>welded</b> firmly in place.</span>");
    return null;
  }
  ratvarAct(_awakened: boolean) {
    world.spawn("/obj/structure/falsewall/brass", this.loc);
    this.qdel();
  }
}

class ReinforcedFalseWall extends FalseWall {
  override type = "/obj/structure/falsewall/reinforced";

  protected override examineStatus(user: Mob): string | null {
    user.toChat("<span class='notice'>The outer <b>grille</b> is fully intact.</span>");
    return null;
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    await super.attackBy(W, user, params);
    if (W.toolBehaviour === "wirecutter" && !this.destroyed) this.dismantle(user, W);
    return false;
  }
}

registerType("/obj/structure/falsewall", FalseWall);
registerType("/obj/structure/falsewall/reinforced", ReinforcedFalseWall);

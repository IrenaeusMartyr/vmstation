// Girders (game/objects/structures/girders.dm): the frame a wall is plated onto, the reinforced and displaced ones, and
// the bronze wall gear. The runed girder is in antag/cult_structures.ts
import type { Item } from "../../engine/item";
import { PASSGRILLE, type Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { escapeHtml as e } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { addFingerprint, addHiddenprint, transferFingerprints } from "../forensics";
import { newStack, Stack } from "../items/items";
import type { Rcd } from "../items/rcd";
import { RcdMode, type RcdVals } from "../rcd_defines";
import { pick, prob } from "../util";
import { Structure } from "./structures";

const METAL = "/obj/item/stack/sheet/metal";
const PLASTEEL = "/obj/item/stack/sheet/plasteel";
const RODS = "/obj/item/stack/rods";
const BRONZE = "/obj/item/stack/tile/bronze";
const JACKHAMMER = "/obj/item/pickaxe/drill/jackhammer";

export const enum GirderState {
  Normal = 0,
  ReinfStruts = 1,
  Reinf = 2,
  Displaced = 3,
  Disassembled = 4,
}

export class Girder extends Structure {
  override type = "/obj/structure/girder";
  override density = true;
  state: GirderState = GirderState.Normal;
  /** Percentage chance that a projectile passes through the girder */
  girderpasschance = 20;
  /** Whether the girder can be moved around by wrenching it */
  canDisplace = true;

  override examine(user: Mob) {
    const l = super.examine(user);
    switch (this.state) {
      case GirderState.Reinf:
        l.push("<span class='notice'>The support struts are <b>screwed</b> in place.</span>");
        break;
      case GirderState.ReinfStruts:
        l.push("<span class='notice'>The support struts are <i>unscrewed</i> and the inner <b>grille</b> is intact.</span>");
        break;
      case GirderState.Normal:
        if (this.canDisplace) l.push("<span class='notice'>The bolts are <b>wrenched</b> in place.</span>");
        break;
      case GirderState.Displaced:
        l.push(`<span class='notice'>The bolts are <i>loosened</i>, but the <b>screws</b> are holding ${e(this.name)} together.</span>`);
        break;
    }
    return l;
  }

  /** CanPass(): whatever slips through grilles, and shots, get by some of the time */
  override canPass(mover: Movable) {
    return !!(mover.passFlags & PASSGRILLE || mover.isType("/obj/item/projectile")) && prob(this.girderpasschance);
  }

  // ---- plating ----
  /** The girder becomes something else, which keeps its fingerprints */
  protected becomes(path: string) {
    transferFingerprints(this, world.spawn(path, this.loc));
    this.qdel();
  }
  /** PlaceOnTop(): the wall goes up over the floor */
  protected becomesWall(path: string) {
    const T = this.getTurf();
    if (T) transferFingerprints(this, T.placeOnTop(path));
    this.qdel();
  }
  /** Waits, then takes the sheets if there are still enough of them */
  protected async plate(S: Stack, user: Mob, time: number, amount: number): Promise<boolean> {
    return (await user.doAfter(time, this)) && !this.destroyed && !S.destroyed && S.getAmount() >= amount && S.use(amount);
  }
  private async buildFalseWall(S: Stack, user: Mob, path: string, short: string, start: string | null, done: string) {
    if (S.getAmount() < 2) return void user.toChat(`<span class='warning'>${short}</span>`);
    if (start) user.toChat(`<span class='notice'>${start}</span>`);
    if (!(await this.plate(S, user, 2000, 2))) return;
    user.toChat(`<span class='notice'>${done} Push on it to open or close the passage.</span>`);
    this.becomes(path);
  }
  private async buildWall(S: Stack, user: Mob, path: string, amount: number, short: string) {
    if (S.getAmount() < amount) return void user.toChat(`<span class='warning'>${short}</span>`);
    user.toChat("<span class='notice'>You start adding plating...</span>");
    if (!(await this.plate(S, user, 4000, amount))) return;
    user.toChat("<span class='notice'>You add the plating.</span>");
    this.becomesWall(path);
  }
  private async reinforce(S: Stack, user: Mob) {
    if (this.state === GirderState.Reinf) {
      user.toChat("<span class='notice'>You start finalizing the reinforced wall...</span>");
      if (!(await this.plate(S, user, 5000, 1))) return;
      user.toChat("<span class='notice'>You fully reinforce the wall.</span>");
      this.becomesWall("/turf/closed/wall/r_wall");
      return;
    }
    user.toChat("<span class='notice'>You start reinforcing the girder...</span>");
    if (!(await this.plate(S, user, 6000, 1))) return;
    user.toChat("<span class='notice'>You reinforce the girder.</span>");
    this.becomes("/obj/structure/girder/reinforced");
  }
  private async addSheets(S: Stack, user: Mob) {
    const T = this.loc;
    if (T?.isType("/turf/closed/wall")) return void user.toChat("<span class='warning'>There is already a wall present!</span>");
    if (!T?.isType("/turf/open/floor")) return void user.toChat("<span class='warning'>A floor must be present to build a false wall!</span>");
    if (T.contents.some((c) => c.isType("/obj/structure/falsewall"))) return void user.toChat("<span class='warning'>There is already a false wall present!</span>");
    const displaced = this.state === GirderState.Displaced;
    if (S.isType(RODS)) {
      return displaced
        ? this.buildFalseWall(S, user, "/obj/structure/falsewall/iron", "You need at least two rods to create a false wall!", "You start building a reinforced false wall...", "You create a false wall.")
        : this.buildWall(S, user, "/turf/closed/wall/mineral/iron", 5, "You need at least five rods to add plating!");
    }
    if (S.isType(METAL)) {
      return displaced
        ? this.buildFalseWall(S, user, "/obj/structure/falsewall", "You need two sheets of metal to create a false wall!", "You start building a false wall...", "You create a false wall.")
        : this.buildWall(S, user, "/turf/closed/wall", 2, "You need two sheets of metal to finish a wall!");
    }
    if (S.isType(PLASTEEL)) {
      return displaced
        ? this.buildFalseWall(S, user, "/obj/structure/falsewall/reinforced", "You need at least two sheets to create a false wall!", "You start building a reinforced false wall...", "You create a reinforced false wall.")
        : this.reinforce(S, user);
    }
    const M = S.isType("/obj/item/stack/sheet") ? S.sheettype : null;
    if (M && M !== "runed") {
      return displaced
        ? this.buildFalseWall(S, user, `/obj/structure/falsewall/${M}`, "You need at least two sheets to create a false wall!", null, "You create a false wall.")
        : this.buildWall(S, user, `/turf/closed/wall/mineral/${M}`, 2, "You need at least two sheets to add plating!");
    }
    if (S.isType("/obj/item/stack/sheet")) addHiddenprint(this, user);
  }

  // ---- tools ----
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    addFingerprint(this, user);
    if (W.isType("/obj/item/gun/energy/plasmacutter")) {
      user.toChat("<span class='notice'>You start slicing apart the girder...</span>");
      if (await W.useTool(this, user, 4000, 100)) {
        user.toChat("<span class='notice'>You slice apart the girder.</span>");
        addFingerprint(newStack(METAL, this.loc, 2), user);
        this.qdel();
      }
      return false;
    }
    if (W.isType(JACKHAMMER)) {
      user.toChat("<span class='notice'>You smash through the girder!</span>");
      newStack(METAL, this.getTurf(), 1);
      W.playToolSound(this);
      this.qdel();
      return false;
    }
    if (W instanceof Stack) {
      await this.addSheets(W, user);
      return false;
    }
    // Simple pipes and bends fit into it
    if (W.isType("/obj/item/pipe")) {
      if (user.transferItemTo(W, this.dropLocation()!)) user.toChat(`<span class='notice'>You fit the pipe into ${e(this.name)}.</span>`);
      return false;
    }
    return super.attackBy(W, user, params);
  }
  override async screwdriverAct(user: Mob, tool: Item): Promise<boolean> {
    if (await super.screwdriverAct(user, tool)) return true;
    const was = this.state;
    const turned = async () => (await tool.useTool(this, user, 4000, 100)) && !this.destroyed && this.state === was;
    switch (was) {
      case GirderState.Displaced:
        user.visibleMessage(`<span class='warning'>${e(user.name)} disassembles the girder.</span>`, "<span class='notice'>You start to disassemble the girder...</span>", "You hear clanking and banging noises.");
        if (await turned()) {
          this.state = GirderState.Disassembled;
          user.toChat("<span class='notice'>You disassemble the girder.</span>");
          addFingerprint(newStack(METAL, this.loc, 2), user);
          this.qdel();
        }
        return true;
      case GirderState.Reinf:
        user.toChat("<span class='notice'>You start unsecuring support struts...</span>");
        if (await turned()) {
          user.toChat("<span class='notice'>You unsecure the support struts.</span>");
          this.state = GirderState.ReinfStruts;
        }
        return true;
      case GirderState.ReinfStruts:
        user.toChat("<span class='notice'>You start securing support struts...</span>");
        if (await turned()) {
          user.toChat("<span class='notice'>You secure the support struts.</span>");
          this.state = GirderState.Reinf;
        }
        return true;
    }
    return false;
  }
  override async wirecutterAct(user: Mob, tool: Item): Promise<boolean> {
    if (this.state !== GirderState.ReinfStruts) return super.wirecutterAct(user, tool);
    user.toChat("<span class='notice'>You start removing the inner grille...</span>");
    if ((await tool.useTool(this, user, 4000, 100)) && !this.destroyed) {
      user.toChat("<span class='notice'>You remove the inner grille.</span>");
      newStack(PLASTEEL, this.getTurf(), 1);
      this.becomes("/obj/structure/girder");
    }
    return true;
  }
  override async wrenchAct(user: Mob, tool: Item): Promise<boolean> {
    if (this.state === GirderState.Displaced) {
      if (!this.loc?.isType("/turf/open/floor")) user.toChat("<span class='warning'>A floor must be present to secure the girder!</span>");
      user.toChat("<span class='notice'>You start securing the girder...</span>");
      if ((await tool.useTool(this, user, 4000, 100)) && !this.destroyed) {
        user.toChat("<span class='notice'>You secure the girder.</span>");
        this.becomes("/obj/structure/girder");
      }
      return true;
    }
    if (this.state === GirderState.Normal && this.canDisplace) {
      user.toChat("<span class='notice'>You start unsecuring the girder...</span>");
      if ((await tool.useTool(this, user, 4000, 100)) && !this.destroyed) {
        user.toChat("<span class='notice'>You unsecure the girder.</span>");
        this.becomes("/obj/structure/girder/displaced");
      }
      return true;
    }
    return super.wrenchAct(user, tool);
  }

  // ---- the end of it ----
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn(pick([RODS, METAL]), this.loc);
    this.qdel();
  }
  ratvarAct(_awakened: boolean) {
    world.spawn(`/obj/structure/destructible/clockwork/wall_gear${this.anchored ? "" : "/displaced"}`, this.loc);
    this.qdel();
  }
  narsieAct() {
    world.spawn("/obj/structure/girder/cult", this.loc);
    this.qdel();
  }

  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    switch (rcd.mode) {
      case RcdMode.FloorWall:
        return { mode: RcdMode.FloorWall, delay: 2000, cost: 8 };
      case RcdMode.Deconstruct:
        return { mode: RcdMode.Deconstruct, delay: 2000, cost: 13 };
    }
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    switch (passedMode) {
      case RcdMode.FloorWall:
        user.toChat("<span class='notice'>You finish a wall.</span>");
        this.getTurf()?.placeOnTop("/turf/closed/wall");
        this.qdel();
        return true;
      case RcdMode.Deconstruct:
        user.toChat("<span class='notice'>You deconstruct the girder.</span>");
        this.qdel();
        return true;
    }
    return false;
  }
}

/** A girder that holds together without bolts: a welder slices it apart, a jackhammer smashes it, and sheets of its own
 *  material make it a wall */
export abstract class BoltlessGirder extends Girder {
  protected abstract readonly material: string;
  /** How much of it a welder leaves */
  protected abstract readonly sliced: number;

  private remains(amount: number) {
    transferFingerprints(this, newStack(this.material, this.dropLocation(), amount));
  }
  /** What the welder's user is told it's slicing */
  protected slicingName() {
    return "the girder";
  }
  protected abstract layPlating(S: Stack, user: Mob): Promise<void>;

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    addFingerprint(this, user);
    if (W.toolBehaviour === "welder") {
      if (!W.toolStartCheck(user, 0)) return false;
      user.toChat(`<span class='notice'>You start slicing apart ${this.slicingName()}...</span>`);
      if ((await W.useTool(this, user, 4000, 50)) && !this.destroyed) {
        user.toChat(`<span class='notice'>You slice apart ${this.slicingName()}.</span>`);
        this.remains(this.sliced);
        this.qdel();
      }
      return false;
    }
    if (W.isType(JACKHAMMER)) {
      user.toChat("<span class='notice'>Your jackhammer smashes through the girder!</span>");
      this.remains(2);
      W.playToolSound(this);
      this.qdel();
      return false;
    }
    if (W instanceof Stack && W.isType(this.material)) {
      await this.layPlating(W, user);
      return false;
    }
    return super.attackBy(W, user, params);
  }
}

class BronzeGirder extends BoltlessGirder {
  override type = "/obj/structure/girder/bronze";
  protected override readonly material = BRONZE;
  protected override readonly sliced = 2;
  protected override slicingName() {
    return e(this.name);
  }
  protected override async layPlating(B: Stack, user: Mob) {
    if (B.getAmount() < 2) return void user.toChat("<span class='warning'>You need at least two bronze sheets to build a bronze wall!</span>");
    user.visibleMessage(`<span class='notice'>${e(user.name)} begins plating ${e(this.name)} with bronze...</span>`, "<span class='notice'>You begin constructing a bronze wall...</span>");
    if (!(await this.plate(B, user, 5000, 2))) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} plates ${e(this.name)} with bronze!</span>`, "<span class='notice'>You construct a bronze wall.</span>");
    this.getTurf()?.placeOnTop("/turf/closed/wall/mineral/bronze");
    this.qdel();
  }
}

registerType("/obj/structure/girder", Girder);
registerType("/obj/structure/girder/bronze", BronzeGirder);

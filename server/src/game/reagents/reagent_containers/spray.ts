// Spray bottles, from modules/reagents/reagent_containers/spray.dm: filled fifty units at a time from something
// drainable, spraying a chem puff that drifts toward the target touching what it passes (or a stream that hits
// one standing mob), switched between spray and stream in hand, its reach shortened by heavy or mixed reagents;
// pepperspray, the water flowers, chem sprayers (three puffs abreast), the regenerating janitor and
// cyborg sprayers, and the medical bottle's reskins. The chem puff itself is from game/objects/effects/decals/misc.dm.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import type { Item } from "../../../engine/item";
import { CLICK_CD_RANGE, NOBLUDGEON, type Mob } from "../../../engine/mob";
import { PASSGRILLE, PASSTABLE, distance } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { dirTo, turnDir, FLY_LAYER } from "@vmstation/shared";
import { SSfastprocess } from "../../../controllers/subsystems";
import { Living } from "../../mobs/living";
import { Decal } from "../../effects/effects";
import { Reagents } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { ReagentContainer } from "./reagent_container";
import { log, LogCategory, logCombat } from "../../../log";
import { areaCoord, keyName } from "../../investigate";
import { prompts } from "../../input";
import { pick } from "../../util";

/** /obj/effect/decal/chempuff: the drifting cloud a spray bottle puts out */
export class ChemPuff extends Decal {
  override type = "/obj/effect/decal/chempuff";
  override passFlags = PASSTABLE | PASSGRILLE;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.layer = FLY_LAYER;
  }
  override blobAct(_B: Atom | null): unknown {
    return undefined;
  }
}

export class Spray extends ReagentContainer {
  override type = "/obj/item/reagent_containers/spray";
  override itemFlags = NOBLUDGEON;
  override reagentFlags: number = ReagentFlag.OpenContainer;
  /** whether we use the more focused mode */
  streamMode = 0;
  /** the range of tiles the sprayer will reach. */
  currentRange = 3;
  /** the range of tiles the sprayer will reach when in spray mode. */
  sprayRange = 3;
  /** the range of tiles the sprayer will reach when in stream mode. */
  streamRange = 1;
  /** the amount of reagents transfered when in stream mode. */
  streamAmount = 10;
  canFillFromContainer = true;
  override amountPerTransferFromThis = 5;
  override volume = 250;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50, 100];
  /** initial(amount_per_transfer_from_this) and initial(spray_range), as the type has them */
  private initialAmount = 0;
  private initialSprayRange = 0;

  override initialize() {
    this.initialAmount = this.amountPerTransferFromThis;
    this.initialSprayRange = this.sprayRange;
    super.initialize();
  }

  override afterAttack(A: Atom, user: Mob, _proximity?: boolean) {
    if (A.isType("/obj/structure/sink") || A.isType("/obj/structure/janitorialcart") || A.isType("/obj/machinery/hydroponics")) return;
    const other = (A as Atom & { reagents?: Reagents | null }).reagents;
    if (A.isDrainable() && !A.isRefillable() && distance(this, A) <= 1 && this.canFillFromContainer && other) {
      if (!other.total) {
        user.toChat(`<span class='warning'>${e(A.name)} is empty.</span>`);
        return;
      }
      if (this.reagents.holderFull()) {
        user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`);
        return;
      }
      // transfer 50u , using the spray's transfer amount would take too long to refill
      const trans = other.transferTo(this.reagents, 50, 1, true, false, null, true, false, user);
      user.toChat(`<span class='notice'>You fill ${e(this.name)} with ${trans} units of the contents of ${e(A.name)}.</span>`);
      return;
    }
    if (this.reagents.total < this.amountPerTransferFromThis) {
      user.toChat("<span class='warning'>Not enough left!</span>");
      return;
    }
    this.spray(A, user);
    this.loc?.playSound("sound/effects/spray2.ogg", 50, true, -6);
    user.changeNextMove(CLICK_CD_RANGE * 2);
    const from = A.getTurf(), to = user.getTurf();
    if (from && to) user.newtonianMove(dirTo(from.x, from.y, to.x, to.y));
    const T = this.getTurf();
    const contained = this.reagents.logList();
    logCombat(user, T, "sprayed", this, `which had ${contained}`);
    log(LogCategory.Game, `${keyName(user)} fired ${contained} from a ${this.name} at ${areaCoord(T)}.`);
  }

  /** spray(): a puff of this bottle's transfer amount, thinned over its range unless it's a stream */
  spray(A: Atom, user: Mob | null) {
    const range = Math.max(Math.min(this.currentRange, distance(this, A)), 1);
    const D = world.spawn<ChemPuff>("/obj/effect/decal/chempuff", this.getTurf());
    D.reagents = new Reagents(this.amountPerTransferFromThis, D);
    // how many turf, mob or dense objet we can react with before we consider the chem puff consumed
    let puffReagentLeft = range;
    if (this.streamMode) {
      this.reagents.transferTo(D.reagents, this.amountPerTransferFromThis);
      puffReagentLeft = 1;
    } else this.reagents.transferTo(D.reagents, this.amountPerTransferFromThis, 1 / range);
    D.color = D.reagents.mixColor();
    const waitStep = Math.max(Math.floor(200 + 3 / range), 200);
    void this.doSpray(A, waitStep, D, range, puffReagentLeft, user);
  }

  /** do_spray(): the puff drifts a tile at a time, wetting what it finds */
  async doSpray(A: Atom, waitStep: number, D: ChemPuff, range: number, puffReagentLeft: number, user: Mob | null) {
    const R = D.reagents!;
    let rangeLeft = range;
    for (let i = 0; i < range; i++) {
      rangeLeft--;
      D.stepTowards(A);
      await new Promise<void>((r) => D.addTimer(r, waitStep));
      if (D.destroyed) return;
      const here = D.getTurf();
      for (const T of here ? [...here.contents] : []) {
        // we ignore the puff itself and stuff below the floor
        if (T === D || T.invisibility) continue;
        if (puffReagentLeft <= 0) break;
        if (this.streamMode) {
          if (T instanceof Living) {
            if (!T.lying || !rangeLeft) {
              R.reaction(T, ReagentMethod.Vapor);
              puffReagentLeft -= 1;
              // looks like more copypasta but now the reagents are in a different place fuck you old coder
              const contained = R.logList();
              logCombat(user, T, "sprayed with", this, `which had ${contained}`);
            }
          } else if (!rangeLeft) R.reaction(T, ReagentMethod.Vapor);
        } else {
          R.reaction(T, ReagentMethod.Vapor);
          if (T.isType("/mob")) puffReagentLeft -= 1;
        }
      }
      if (puffReagentLeft > 0 && (!this.streamMode || !rangeLeft)) {
        if (here) R.reaction(here, ReagentMethod.Vapor);
        puffReagentLeft -= 1;
      }
      // we used all the puff so we delete it.
      if (puffReagentLeft <= 0) {
        D.qdel();
        return;
      }
    }
    D.qdel();
  }

  override attackSelf(user: Mob) {
    this.streamMode = this.streamMode ? 0 : 1;
    if (this.streamMode) {
      this.amountPerTransferFromThis = this.streamAmount;
      this.currentRange = this.streamRange;
    } else {
      this.amountPerTransferFromThis = this.initialAmount;
      this.currentRange = this.sprayRange;
    }
    user.toChat(`<span class='notice'>You switch the nozzle setting to ${this.streamMode ? '"stream"' : '"spray"'}. You'll now use ${this.amountPerTransferFromThis} units per use.</span>`);
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const hotness = I.isHot();
    if (hotness && this.reagents) {
      this.reagents.exposeTemperature(hotness);
      user.toChat(`<span class='notice'>You heat ${e(this.name)} with ${e(I.name)}!</span>`);
    }
    return super.attackBy(I, user, params);
  }

  /** The Empty Spray Bottle verb */
  contextVerbs(user: Mob) {
    return this.loc === user ? [{ name: "empty", label: "Empty Spray Bottle" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "empty" && this.loc === user) void this.empty(user);
  }
  /** verb/empty() */
  async empty(usr: Mob) {
    if (usr.incapacitated()) return;
    if ((await prompts.alert(usr, "Are you sure you want to empty that?", "Empty Bottle:", ["Yes", "No"])) !== "Yes") return;
    if (usr.loc?.isTurf() && this.loc === usr) {
      usr.toChat(`<span class='notice'>You empty ${e(this.name)} onto the floor.</span>`);
      this.reagents.reaction(usr.loc);
      this.reagents.clear();
    }
  }

  /** on_reagent_change(): heavy reagents, and each extra one, shorten the spray */
  onReagentChange() {
    let totalReagentWeight = 0;
    let amountOfReagents = 0;
    for (const R of this.reagents.list) {
      totalReagentWeight += R.reagentWeight;
      amountOfReagents++;
    }
    // don't bother if the container is empty - DIV/0
    if (totalReagentWeight && amountOfReagents) {
      const averageReagentWeight = totalReagentWeight / amountOfReagents;
      // spray distance between 3 and 5 tiles rounded down; extra reagents lose a tile
      this.sprayRange = Math.max(3, Math.min(5, Math.floor(this.initialSprayRange / averageReagentWeight - (amountOfReagents - 1))));
    } else this.sprayRange = this.initialSprayRange;
    if (this.streamMode === 0) this.currentRange = this.sprayRange;
  }
}

/** pepperspray */
export class Pepperspray extends Spray {
  override type = "/obj/item/reagent_containers/spray/pepper";
  /** Fix pepperspraying yourself */
  override afterAttack(A: Atom, user: Mob, proximity?: boolean) {
    if (A.loc === user) return;
    super.afterAttack(A, user, proximity);
  }
}

/** water flower */
export class WaterFlower extends Spray {
  override type = "/obj/item/reagent_containers/spray/waterflower";
  /** Don't allow changing how much the flower sprays */
  override attackSelf(_user: Mob) {}
}

/** The cyborg's water flower, refilling itself */
export class CyborgWaterFlower extends WaterFlower {
  override type = "/obj/item/reagent_containers/spray/waterflower/cyborg";
  override canFillFromContainer = false;
  generateAmount = 5;
  generateType = "/datum/reagent/water";
  lastGenerate = 0;
  /** milliseconds */
  generateDelay = 1000;
  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  process() {
    if (world.time < this.lastGenerate + this.generateDelay) return;
    this.lastGenerate = world.time;
    this.generateReagents();
  }
  override async empty(usr: Mob) {
    usr.toChat("<span class='warning'>You can not empty this!</span>");
  }
  generateReagents() {
    this.reagents.add(this.generateType, this.generateAmount);
  }
}

/** chemsprayer */
export class ChemSprayer extends Spray {
  override type = "/obj/item/reagent_containers/spray/chemsprayer";
  override streamMode = 1;
  override currentRange = 7;
  override sprayRange = 4;
  override streamRange = 7;
  override amountPerTransferFromThis = 10;
  override volume = 600;
  /** Make it so the bioterror spray doesn't spray yourself when you click your inventory items */
  override afterAttack(A: Atom, user: Mob, proximity?: boolean) {
    if (A.loc === user) return;
    super.afterAttack(A, user, proximity);
  }
  /** Three puffs: at the target and a tile either side of it */
  override spray(A: Atom, user: Mob | null) {
    const T = A.getTurf();
    const here = this.getTurf();
    if (!T || !here) return;
    const direction = dirTo(here.x, here.y, T.x, T.y);
    const T1 = T.getStep(turnDir(direction, 90));
    const T2 = T.getStep(turnDir(direction, -90));
    // intialize sprays
    for (const target of [T, T1, T2]) {
      if (this.reagents.total < 1) return;
      super.spray(target ?? T, user);
    }
  }
}

/** The janitor's chem sprayer, regenerating space cleaner */
export class JanitorChemSprayer extends ChemSprayer {
  override type = "/obj/item/reagent_containers/spray/chemsprayer/janitor";
  generateAmount = 50;
  generateType = "/datum/reagent/space_cleaner";
  lastGenerate = 0;
  /** milliseconds */
  generateDelay = 1000;
  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  process() {
    if (world.time < this.lastGenerate + this.generateDelay) return;
    this.lastGenerate = world.time;
    this.reagents.add(this.generateType, this.generateAmount);
  }
}

/** The suspicious spray bottle, in one of eight colours */
export class SyndicateSpray extends Spray {
  override type = "/obj/item/reagent_containers/spray/syndicate";
  override initialize() {
    super.initialize();
    this.iconState = pick(["sprayer_sus_1", "sprayer_sus_2", "sprayer_sus_3", "sprayer_sus_4", "sprayer_sus_5", "sprayer_sus_6", "sprayer_sus_7", "sprayer_sus_8"]);
  }
}

/** The medical spray bottle, reskinned red, yellow or blue */
export class MedicalSpray extends Spray {
  override type = "/obj/item/reagent_containers/spray/medical";
  override altClick(user: Mob) {
    if (this.uniqueReskin && !this.currentSkin && user instanceof Living && user.canUseTopic(this, true, true)) void this.reskinObj(user);
  }
  override async reskinObj(M: Mob) {
    await super.reskinObj(M);
    if (this.iconState === "sprayer_med_red" || this.iconState === "sprayer_med_yellow" || this.iconState === "sprayer_med_blue") this.itemState = this.iconState;
    this.updateIcon();
  }
}

registerType("/obj/effect/decal/chempuff", ChemPuff);
registerType("/obj/item/reagent_containers/spray", Spray);
registerType("/obj/item/reagent_containers/spray/pepper", Pepperspray);
registerType("/obj/item/reagent_containers/spray/waterflower", WaterFlower);
registerType("/obj/item/reagent_containers/spray/waterflower/cyborg", CyborgWaterFlower);
registerType("/obj/item/reagent_containers/spray/chemsprayer", ChemSprayer);
registerType("/obj/item/reagent_containers/spray/chemsprayer/janitor", JanitorChemSprayer);
registerType("/obj/item/reagent_containers/spray/syndicate", SyndicateSpray);
registerType("/obj/item/reagent_containers/spray/medical", MedicalSpray);

// The chem dispenser, from modules/reagents/chemistry/machinery/chem_dispenser.dm: chemicals made from the charge of
// the cell among its parts (recharged every fifth process from the grid), dispensed into the loaded container by
// that container's own transfer amounts, recorded recipes, the femto-manipulator's extra reagents and the emag's,
// an EMP spraying a few random chemicals around; the soda and booze dispensers (rotatable, the beaker sitting where
// they face), the mutagen and botanical dispensers, the fully upgraded and abductor ones.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { ABSTRACT, type Item } from "../../../engine/item";
import { Intent, type Mob } from "../../../engine/mob";
import { PASSTABLE } from "../../../engine/movable";
import { NODECONSTRUCT_1 } from "../../../engine/obj";
import { initial } from "../../../engine/typetree";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import type { Overlay } from "@vmstation/shared";
import { NORTH, EAST, WEST, turnDir } from "@vmstation/shared";
import { Machinery } from "../../machinery/machinery";
import { componentParts } from "../../machinery/construction";
import { Cell } from "../../power/cell";
import { Living } from "../../mobs/living";
import { Reagents, REAGENTS, reagentName } from "../holder";
import { ReagentContainer } from "../reagent_containers/reagent_container";
import { chemSplash } from "../chem_splash";
import { prompts } from "../../input";
import { pickListReplacements } from "../../strings";
import { pick, prob, rand, strippedInput, own } from "../../util";
import type { UIHost } from "../../ui";

/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** userkey(): lowercase letters and digits only */
import { userkey } from "../../util";
export { userkey };

/** translate_legacy_chem_id() */
export function translateLegacyChemId(id: string): string {
  switch (id) {
    case "sacid":
      return "sulphuricacid";
    case "facid":
      return "fluorosulfuricacid";
    case "co2":
      return "carbondioxide";
    case "mine_salve":
      return "minerssalve";
    default:
      return userkey(id);
  }
}

let name2reagentMap: Map<string, string> | null = null;
/** GLOB.name2reagent: each reagent by userkey(name) */
export function name2reagent(name: string): string | undefined {
  if (!name2reagentMap) {
    name2reagentMap = new Map();
    for (const R of REAGENTS.values()) if (R.name) name2reagentMap.set(userkey(R.name), R.type);
  }
  return name2reagentMap.get(name);
}

/** sortList(list, cmp_reagents_asc): by name */
export const sortReagents = (list: string[]) => [...list].sort((a, b) => (reagentName(a) < reagentName(b) ? -1 : reagentName(a) > reagentName(b) ? 1 : 0));

const ratingOf = (I: Item) => Number((I as Item & { rating?: number }).rating ?? initial(I.type, "rating")) || 1;

/** A fully upgraded machine's parts: two bluespace bins, a quadratic capacitor, a femto-manipulator, glass and a bluespace cell */
export const FULL_UPGRADE_PARTS = ["/obj/item/stock_parts/matter_bin/bluespace", "/obj/item/stock_parts/matter_bin/bluespace", "/obj/item/stock_parts/capacitor/quadratic", "/obj/item/stock_parts/manipulator/femto", "/obj/item/stack/sheet/glass", "/obj/item/stock_parts/cell/bluespace"];

export class ChemDispenser extends Machinery implements UIHost {
  override type = "/obj/machinery/chem_dispenser";
  cell: Cell | null = null;
  powerefficiency = 0.1;
  amount = 30;
  rechargeAmount = 10;
  rechargeCounter = 0;
  workingState: string | null = "dispenser_working";
  nopowerState: string | null = "dispenser_nopower";
  hasPanelOverlay = true;
  beaker: ReagentContainer | null = null;
  dispensableReagents: string[] = [];
  /** these become available once the manipulator has been upgraded to tier 4 (femto) */
  upgradeReagents: string[] | null = [];
  emaggedReagents: string[] | null = [];
  recordingRecipe: Record<string, number> | null = null;
  savedRecipes: Record<string, Record<string, number>> = {};
  uiKind = "chemdispenser";
  uiSize: [number, number] = [565, 550];
  /** initial(icon_state) and initial(recharge_amount) */
  private baseIconState = "";
  private initialRechargeAmount = 10;
  /** The beaker overlay's offset, kept between updates as the original keeps beaker_overlay */
  protected beakerOffset: [number, number] | null = null;

  override initialize() {
    this.baseIconState = this.iconState;
    this.initialRechargeAmount = this.rechargeAmount;
    this.dispensableReagents = sortReagents(this.dispensableReagents);
    if (this.emaggedReagents) this.emaggedReagents = sortReagents(this.emaggedReagents);
    if (this.upgradeReagents) this.upgradeReagents = sortReagents(this.upgradeReagents);
    super.initialize();
    this.updateIcon();
  }

  override destroy() {
    this.beaker?.qdel();
    this.beaker = null;
    this.cell?.qdel();
    this.cell = null;
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.panelOpen) l.push(`<span class='notice'>${e(this.name)}'s maintenance hatch is open!</span>`);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads:\nRecharging <b>${this.rechargeAmount}</b> power units per interval.\nPower efficiency increased by <b>${Math.round(this.powerefficiency * 1000 - 100)}%</b>.</span>`);
    return l;
  }

  override process() {
    if (this.rechargeCounter >= 4) {
      if (!this.isOperational()) return undefined;
      const usedpower = this.cell?.give(this.rechargeAmount) ?? 0;
      if (usedpower) this.usePowerOnce(250 * this.rechargeAmount);
      this.rechargeCounter = 0;
      return undefined;
    }
    this.rechargeCounter++;
    return undefined;
  }

  /** display_beaker(): low and to the left */
  displayBeaker(): Overlay {
    this.beakerOffset ??= [-8, -4];
    return { icon: this.icon, state: "disp_beaker", px: this.beakerOffset[0], py: this.beakerOffset[1] };
  }

  /** work_animation() */
  workAnimation() {
    if (this.workingState) this.flick(this.workingState);
  }

  override powerChange() {
    super.powerChange();
    this.iconState = this.nopowerState && !this.powered() ? this.nopowerState : this.baseIconState || this.iconState;
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.hasPanelOverlay && this.panelOpen) o.push({ icon: this.icon, state: `${this.baseIconState}_panel-o` });
    if (this.beaker) o.push(this.displayBeaker());
    return o;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) {
      user?.toChat(`<span class='warning'>${e(this.name)} has no functional safeties to emag.</span>`);
      return false;
    }
    user?.toChat(`<span class='notice'>You short out ${e(this.name)}'s safeties.</span>`);
    // add the emagged reagents to the dispensable ones
    this.addDispensable(this.emaggedReagents);
    this.emagged = true;
    return true;
  }

  /** dispensable_reagents |= list */
  protected addDispensable(list: string[] | null) {
    for (const R of list ?? []) if (!this.dispensableReagents.includes(R)) this.dispensableReagents.push(R);
  }

  override exAct(severity: number, target?: Atom) {
    if (severity < 3) super.exAct(severity, target);
  }

  override contentsExplosion(severity: number, target?: Atom) {
    super.contentsExplosion(severity, target);
    this.beaker?.exAct(severity, target);
  }

  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A === this.beaker) {
      this.beaker = null;
      this.updateIcon();
    }
  }

  uiAutoUpdate(user: Mob) {
    // to not ruin the immersion by constantly changing the fake chemicals
    return !(user instanceof Living && user.hallucination);
  }

  uiData(user: Mob) {
    const cell = this.cell;
    const beakerContents = this.beaker?.reagents?.list.map((R) => ({ name: R.name, volume: R.volume })) ?? [];
    const isHallucinating = user instanceof Living && !!user.hallucination;
    const chemicals: { title: string; id: string }[] = [];
    for (const re of this.dispensableReagents) {
      const temp = REAGENTS.get(re);
      if (!temp) continue;
      let chemname = temp.name;
      if (isHallucinating && prob(5)) chemname = pickListReplacements("hallucination.json", "chemicals");
      chemicals.push({ title: chemname, id: userkey(temp.name) });
    }
    return {
      amount: this.amount,
      // To prevent NaN in the UI.
      energy: cell?.charge ? cell.charge * this.powerefficiency : "0",
      maxEnergy: (cell?.maxcharge ?? 0) * this.powerefficiency,
      isBeakerLoaded: this.beaker ? 1 : 0,
      beakerContents,
      beakerCurrentVolume: this.beaker ? beakerContents.reduce((a, R) => a + R.volume, 0) : null,
      beakerMaxVolume: this.beaker ? this.beaker.volume : null,
      beakerTransferAmounts: this.beaker ? this.beaker.possibleTransferAmounts : null,
      chemicals,
      recipes: this.savedRecipes,
      recordingRecipe: this.recordingRecipe,
    };
  }

  /** dispense into the beaker: as much as asked, the cell allows and fits; false when the cell can't */
  private dispenseInto(reagent: string, want: number): boolean {
    const R = this.beaker!.reagents;
    const free = R.maxVolume - R.total;
    const actual = Math.min(want, (this.cell?.charge ?? 0) * this.powerefficiency * 10, free);
    if (!this.cell?.use(actual / this.powerefficiency)) {
      this.say("Not enough energy to complete operation!");
      return false;
    }
    R.add(reagent, actual);
    return true;
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "amount": {
        if (!this.isOperational() || !this.beaker || this.beaker.destroyed) return false;
        const target = Number(params.target);
        if (!this.beaker.possibleTransferAmounts.includes(target)) return false;
        this.amount = target;
        this.workAnimation();
        return true;
      }
      case "dispense": {
        if (!this.isOperational() || !this.cell || this.cell.destroyed) return false;
        const reagentName = String(params.reagent ?? "");
        if (!this.recordingRecipe) {
          const reagent = name2reagent(reagentName);
          if (this.beaker && reagent && this.dispensableReagents.includes(reagent)) {
            if (!this.dispenseInto(reagent, this.amount)) return false;
            this.workAnimation();
          }
        } else this.recordingRecipe[reagentName] = (this.recordingRecipe[reagentName] ?? 0) + this.amount;
        return true;
      }
      case "remove": {
        if (!this.isOperational() || this.recordingRecipe) return false;
        const amount = Number(params.amount);
        if (!this.beaker || !this.beaker.possibleTransferAmounts.includes(amount)) return false;
        this.beaker.reagents.removeAll(amount);
        this.workAnimation();
        return true;
      }
      case "eject":
        this.replaceBeaker(user);
        return true;
      case "dispense_recipe": {
        if (!this.isOperational() || !this.cell || this.cell.destroyed) return false;
        const chemicalsToDispense = own(this.savedRecipes, params.recipe);
        if (!chemicalsToDispense || !Object.keys(chemicalsToDispense).length) return false;
        for (const key of Object.keys(chemicalsToDispense)) {
          const reagent = name2reagent(translateLegacyChemId(key));
          const dispenseAmount = chemicalsToDispense[key];
          if (!reagent || !this.dispensableReagents.includes(reagent)) return false;
          if (!this.recordingRecipe) {
            if (!this.beaker) return false;
            const R = this.beaker.reagents;
            const actual = Math.min(dispenseAmount, this.cell.charge * this.powerefficiency * 10, R.maxVolume - R.total);
            if (actual) {
              if (!this.dispenseInto(reagent, dispenseAmount)) return false;
              this.workAnimation();
            }
          } else this.recordingRecipe[key] = (this.recordingRecipe[key] ?? 0) + dispenseAmount;
        }
        return true;
      }
      case "clear_recipes": {
        if (!this.isOperational()) return false;
        if ((await prompts.alert(user, "Clear all recipes?", "", ["Yes", "No"])) === "Yes") this.savedRecipes = {};
        return true;
      }
      case "record_recipe":
        if (!this.isOperational()) return false;
        this.recordingRecipe = {};
        return true;
      case "save_recording": {
        if (!this.isOperational()) return false;
        const name = strippedInput(await prompts.text(user, "What do you want to name this recipe?", "Name", MAX_NAME_LEN, "Recipe"), MAX_NAME_LEN);
        if (!(user instanceof Living) || !user.canUseTopic(this, !user.isType("/mob/living/silicon"))) return false;
        if (name && this.savedRecipes[name] && (await prompts.alert(user, `"${name}" already exists, do you want to overwrite it?`, "", ["Yes", "No"])) === "No") return false;
        if (name && this.recordingRecipe) {
          for (const reagent of Object.keys(this.recordingRecipe)) {
            const reagentId = name2reagent(translateLegacyChemId(reagent));
            if (!reagentId || !this.dispensableReagents.includes(reagentId)) {
              this.visibleMessage(`<span class='warning'>${e(this.name)} buzzes.</span>`, undefined, "<span class='italics'>You hear a faint buzz.</span>");
              user.toChat(`<span class ='danger'>${e(this.name)} cannot find <b>${e(reagent)}</b>!</span>`);
              this.playSound("sound/machines/buzz-two.ogg", 50, true);
              return false;
            }
          }
          this.savedRecipes[name] = this.recordingRecipe;
          this.recordingRecipe = null;
          return true;
        }
        return false;
      }
      case "cancel_recording":
        if (!this.isOperational()) return false;
        this.recordingRecipe = null;
        return true;
    }
    return false;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (I.isTool("wrench") && !(this.flags1 & NODECONSTRUCT_1)) return this.defaultUnfastenWrench(user, I).then(() => true);
    if (this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) {
      this.updateIcon();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    if (I instanceof ReagentContainer && !(I.itemFlags & ABSTRACT) && I.isOpenContainer()) {
      // no afterattack
      if (!user.transferItemTo(I, this)) return true;
      this.replaceBeaker(user, I);
      user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}.</span>`);
      this.updateUsrDialog();
      this.updateIcon();
      return true;
    }
    if (user.intent !== Intent.Harm && !I.isType("/obj/item/card/emag")) user.toChat(`<span class='warning'>You can't load ${e(I.name)} into ${e(this.name)}!</span>`);
    return super.attackBy(I, user, params);
  }

  override getCell() {
    return this.cell;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    const cell = this.cell;
    if (!cell) return;
    const R: Reagents[] = [];
    const total = Math.min(rand(7, 15), Math.floor(cell.charge * this.powerefficiency));
    const Q = new Reagents(total * 10);
    if (this.beaker?.reagents) R.push(this.beaker.reagents);
    for (let i = 1; i <= total; i++) Q.add(pick(this.dispensableReagents), 10);
    R.push(Q);
    const T = this.getTurf();
    if (T) chemSplash(T, 3, R);
    if (this.beaker?.reagents) this.beaker.reagents.removeAll(this.beaker.reagents.total);
    cell.use(total / this.powerefficiency);
    cell.empAct(severity);
    this.workAnimation();
    this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, spraying chemicals everywhere!</span>`);
  }

  /** RefreshParts() */
  refreshParts() {
    this.rechargeAmount = this.initialRechargeAmount;
    let newpowereff = 0.0666666;
    for (const P of componentParts(this)) {
      if (P instanceof Cell) this.cell = P;
      else if (P.isType("/obj/item/stock_parts/matter_bin")) newpowereff += 0.0166666666 * ratingOf(P);
      else if (P.isType("/obj/item/stock_parts/capacitor")) this.rechargeAmount *= ratingOf(P);
      else if (P.isType("/obj/item/stock_parts/manipulator") && ratingOf(P) > 3) this.addDispensable(this.upgradeReagents);
    }
    this.powerefficiency = Math.round(newpowereff * 100) / 100;
  }

  /** replace_beaker(): the old one comes out (into the hands of whoever's beside it), the new one goes in */
  replaceBeaker(user: Mob | null, newBeaker: ReagentContainer | null = null): boolean {
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      const siliconOrAdminGhost = !!user && (user.isType("/mob/living/silicon") || (user.isType("/mob/dead/observer") && user.hasUnlimitedAccess()));
      if (user && user.adjacent(this) && !siliconOrAdminGhost) user.putInHands(this.beaker);
    }
    this.beaker = newBeaker;
    this.updateIcon();
    return true;
  }

  onDeconstruction() {
    this.cell = null;
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      this.beaker = null;
    }
  }

  override altClick(user: Mob) {
    super.altClick(user);
    if (user instanceof Living && user.canUseTopic(this, true, false, true)) this.replaceBeaker(user);
  }
}

/** The soda dispenser: alt-click turns it clockwise when unanchored, and the beaker sits on the side it faces */
export class DrinksDispenser extends ChemDispenser {
  override type = "/obj/machinery/chem_dispenser/drinks";
  override hasPanelOverlay = false;
  override amount = 10;
  override workingState: string | null = null;
  override nopowerState: string | null = null;
  override passFlags = PASSTABLE;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click to rotate it clockwise.</span>");
    return l;
  }

  /** simple_rotation (ROTATION_ALTCLICK | ROTATION_CLOCKWISE), heard before the dispenser's own alt-click */
  override altClick(user: Mob) {
    if (!this.anchored && user instanceof Living && user.canUseTopic(this, true, true)) {
      this.dir = turnDir(this.dir, -90);
      user.toChat(`<span class='notice'>You rotate ${e(this.name)}.</span>`);
    }
    super.altClick(user);
  }

  /** setDir(): the beaker needs to be re-positioned if we rotate */
  override get dir() {
    return super.dir;
  }
  override set dir(v: number) {
    const old = super.dir;
    super.dir = v;
    if (super.dir !== old && this.beaker) {
      this.beakerOffset = null;
      this.updateIcon();
    }
  }

  override displayBeaker(): Overlay {
    if (!this.beakerOffset) {
      switch (this.dir) {
        case NORTH:
          this.beakerOffset = [rand(-9, 9), 4];
          break;
        case EAST:
          this.beakerOffset = [4, rand(-5, 5)];
          break;
        case WEST:
          this.beakerOffset = [-4, rand(-5, 5)];
          break;
        // SOUTH
        default:
          this.beakerOffset = [rand(-9, 9), -8];
      }
    }
    return { icon: this.icon, state: "disp_beaker", px: this.beakerOffset[0], py: this.beakerOffset[1] };
  }
}

/** The fully upgraded dispensers: emagged, undeconstructable, with the best parts */
function fullUpgrade(D: ChemDispenser, board: string, emagged: boolean) {
  if (emagged) (D as unknown as { addDispensable(l: string[] | null): void }).addDispensable(D.emaggedReagents);
  Machinery.setComponentParts(D, [board, ...FULL_UPGRADE_PARTS].map((t) => world.spawn<Item>(t, null)));
  D.refreshParts();
}

export class FullUpgradeChemDispenser extends ChemDispenser {
  override type = "/obj/machinery/chem_dispenser/fullupgrade";
  override initialize() {
    super.initialize();
    fullUpgrade(this, "/obj/item/circuitboard/machine/chem_dispenser", true);
  }
}
export class FullUpgradeDrinksDispenser extends DrinksDispenser {
  override type = "/obj/machinery/chem_dispenser/drinks/fullupgrade";
  override initialize() {
    super.initialize();
    fullUpgrade(this, "/obj/item/circuitboard/machine/chem_dispenser/drinks", true);
  }
}
export class FullUpgradeBoozeDispenser extends DrinksDispenser {
  override type = "/obj/machinery/chem_dispenser/drinks/beer/fullupgrade";
  override initialize() {
    super.initialize();
    fullUpgrade(this, "/obj/item/circuitboard/machine/chem_dispenser/drinks/beer", true);
  }
}
/** The botanical and abductor dispensers come fully upgraded but not emagged */
export class UpgradedChemDispenser extends ChemDispenser {
  override type = "/obj/machinery/chem_dispenser/mutagensaltpeter";
  override initialize() {
    super.initialize();
    fullUpgrade(this, "/obj/item/circuitboard/machine/chem_dispenser", false);
  }
}
export class AbductorChemDispenser extends ChemDispenser {
  override type = "/obj/machinery/chem_dispenser/abductor";
  override hasPanelOverlay = false;
  override workingState: string | null = null;
  override nopowerState: string | null = null;
  override initialize() {
    super.initialize();
    fullUpgrade(this, "/obj/item/circuitboard/machine/chem_dispenser", false);
  }
}

registerType("/obj/machinery/chem_dispenser", ChemDispenser);
registerType("/obj/machinery/chem_dispenser/drinks", DrinksDispenser);
registerType("/obj/machinery/chem_dispenser/fullupgrade", FullUpgradeChemDispenser);
registerType("/obj/machinery/chem_dispenser/drinks/fullupgrade", FullUpgradeDrinksDispenser);
registerType("/obj/machinery/chem_dispenser/drinks/beer/fullupgrade", FullUpgradeBoozeDispenser);
registerType("/obj/machinery/chem_dispenser/mutagensaltpeter", UpgradedChemDispenser);
registerType("/obj/machinery/chem_dispenser/abductor", AbductorChemDispenser);

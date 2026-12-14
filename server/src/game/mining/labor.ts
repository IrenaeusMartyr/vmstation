// The labor camp. Ported from modules/mining/laborcamp/{laborstacker,laborshuttle}.dm: prisoners smelt ore and feed
// the sheets to the camp's stacking machine, which counts what they are worth. The claim console moves those points
// onto the prisoner's ID, and once the quota is met it sends them home on the labor shuttle (alone) and tells
// security over the radio. The points checker reads an ID's progress; the one-way console only calls the shuttle
// out to the camp
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { NODROP, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { MineralMachine, StackingMachine } from "./processing";
import { ShuttleConsole } from "../shuttle/console";
import { SSshuttle } from "../shuttle/emergency";
import { docks } from "../shuttle/shuttle";
import { Living } from "../mobs/living";
import type { Radio } from "../radio";
import { FREQ_SECURITY } from "../communications";
import type { UIHost } from "../ui";
import { Stat } from "../../engine/mob";
import { Stack } from "../items/items";

const e = escapeHtml;
type PrisonerId = Item & { points?: number; goal?: number; registeredName?: string | null };
const isPrisonerId = (i: unknown): i is PrisonerId => !!i && (i as Item).isType?.("/obj/item/card/id/prisoner");

const pointValue = (path: string) => Number((resolvedVars(path) as { pointValue?: number }).pointValue ?? 0);
/** GLOB.labor_sheet_values: what each kind of sheet is worth, cheapest first (no x/fifty subtypes) */
let sheetValues: { ore: string; value: number }[] | null = null;
function laborSheetValues() {
  if (!sheetValues) {
    sheetValues = [];
    for (const p of subtypesOf("/obj/item/stack/sheet")) {
      const v = resolvedVars(p) as { pointValue?: number; mergeType?: unknown; name?: string };
      const merge = typeof v.mergeType === "string" ? v.mergeType : (v.mergeType as { $type?: string } | null)?.$type;
      if (!v.pointValue || (merge && merge !== p)) continue;
      sheetValues.push({ ore: String(v.name ?? p), value: v.pointValue });
    }
    sheetValues.sort((a, b) => a.value - b.value);
  }
  return sheetValues;
}

/** /obj/machinery/mineral/stacking_machine/laborstacker: the prisoner collection unit, a stacking machine that keeps
 * score. A sheet swung at it scores too, though it only hits the machine */
export class LaborStacker extends StackingMachine {
  override type = "/obj/machinery/mineral/stacking_machine/laborstacker";
  override forceConnect = true;
  /** The unclaimed value of ore stacked */
  points = 0;
  override processSheet(inp: Stack) {
    this.points += pointValue(inp.type) * inp.amount;
    super.processSheet(inp);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof Stack && I.isType("/obj/item/stack/sheet") && !(I.itemFlags & NODROP)) this.points += pointValue(I.type) * I.amount;
    return super.attackBy(I, user, params);
  }
}

/** /obj/machinery/mineral/labor_claim_console: claims the stacker's points onto a prisoner's ID, and sends them home */
export class LaborClaimConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/labor_claim_console";
  uiKind = "labor_claim_console";
  uiSize: [number, number] = [450, 475];
  stackingMachine: LaborStacker | null = null;
  machinedir = 2;
  doorTag = "prisonshuttle";
  radio: Radio | null = null;
  override initialize() {
    super.initialize();
    this.machinedir = this.machinedirOf(2);
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false;
    this.locateStackingMachine();
  }
  /** locate_stacking_machine(): there must be one, or the console goes */
  locateStackingMachine() {
    const m = this.getTurf()?.getStep(this.machinedir)?.contents.find((c) => c instanceof StackingMachine) as StackingMachine | undefined;
    this.stackingMachine = (m as LaborStacker | undefined) ?? null;
    if (m) m.console = this;
    else this.qdel();
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>PZZTTPFFFT</span>");
    return true;
  }
  private idOf(user: Mob): PrisonerId | null {
    const id = (user as Mob & { getIdcard?(handFirst?: boolean): unknown }).getIdcard?.(true) ?? null;
    return isPrisonerId(id) ? id : null;
  }
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    const data: Record<string, unknown> = {};
    let canGoHome = false;
    data.emagged = this.emagged ? 1 : 0;
    if (this.emagged) canGoHome = true;
    data.status_info = "No Prisoner ID detected.";
    const P = this.idOf(user);
    if (P) {
      data.id_points = P.points ?? 0;
      if ((P.points ?? 0) >= (P.goal ?? 0)) {
        canGoHome = true;
        data.status_info = "Goal met!";
      } else data.status_info = `You are ${(P.goal ?? 0) - (P.points ?? 0)} points away.`;
    }
    if (this.stackingMachine) data.unclaimed_points = this.stackingMachine.points;
    data.ores = laborSheetValues();
    data.can_go_home = canGoHome;
    return data;
  }
  /** ui_act(): moving the shuttle never checks the goal itself */
  uiAct(user: Mob, action: string) {
    switch (action) {
      case "claim_points": {
        const P = this.idOf(user);
        if (P) {
          if (!this.stackingMachine) return false; // runtimes
          P.points = (P.points ?? 0) + this.stackingMachine.points;
          this.stackingMachine.points = 0;
          user.toChat("<span class='notice'>Points transferred.</span>");
        } else user.toChat("<span class='notice'>No valid id for point transfer detected.</span>");
        break;
      }
      case "move_shuttle":
        if (!aloneInArea(this.getTurf()?.area ?? null, user)) user.toChat("<span class='warning'>Prisoners are only allowed to be released while alone.</span>");
        else {
          switch (SSshuttle.moveShuttle("laborcamp", "laborcamp_home", true)) {
            case 1:
              user.toChat("<span class='notice'>Shuttle not found.</span>");
              break;
            case 2:
              user.toChat("<span class='notice'>Shuttle already at station.</span>");
              break;
            case 3:
              user.toChat("<span class='notice'>No permission to dock could be granted.</span>");
              break;
            default:
              if (!this.emagged && this.radio) {
                this.radio.setFrequency(FREQ_SECURITY);
                this.radio.talkInto(this, "A prisoner has returned to the station. Minerals and Prisoner ID card ready for retrieval.", FREQ_SECURITY);
              }
              user.toChat("<span class='notice'>Shuttle received message and will be sent shortly.</span>");
          }
        }
        break;
      default:
        return false;
    }
    return true;
  }
}

/** alone_in_area(): no other living carbon in the area */
export function aloneInArea(theArea: Atom | null, mustBeAlone: Mob, checkType = "/mob/living/carbon"): boolean {
  for (const C of world.instancesOf(Living)) {
    if (C.stat === Stat.Dead || !C.isType(checkType) || C === mustBeAlone) continue;
    if (theArea && C.getTurf()?.area === theArea) return false;
  }
  return true;
}

/** /obj/machinery/mineral/labor_points_checker: swipe a prisoner ID to see where you stand */
export class LaborPointsChecker extends MineralMachine {
  override type = "/obj/machinery/mineral/labor_points_checker";
  /** attack_hand(): a look at it, unless blind (whose examine is this touch, tgstation#52727) */
  override attackHand(user: Mob) {
    if (super.attackHand(user) || user.isBlind()) return true;
    user.examinate(this);
    return true;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (!I.isType("/obj/item/card/id")) return super.attackBy(I, user, params);
    if (isPrisonerId(I)) {
      user.toChat(`<span class='notice'><B>ID: ${e(I.registeredName ?? "")}</B></span>`);
      user.toChat(`<span class='notice'>Points Collected:${I.points ?? 0}</span>`);
      user.toChat(`<span class='notice'>Point Quota: ${I.goal ?? 0}</span>`);
      user.toChat("<span class='notice'>Collect points by bringing smelted minerals to the Labor Shuttle stacking machine. Reach your quota to earn your release.</span>");
    } else user.toChat("<span class='warning'>Error: Invalid ID</span>");
    return true;
  }
}

/** The prisoner's one-way console: it only calls the shuttle out to the camp */
export class LaborOneWayConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/labor/one_way";
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "move") {
      const M = this.shuttle();
      if (!M) {
        user.toChat("<span class='warning'>Cannot locate shuttle!</span>");
        return false;
      }
      // The dock is compared by its name ("labor camp"), so this never stops anyone
      const S = M.currentDock ? docks.get(M.currentDock) : undefined;
      if (S?.name === "laborcamp_away") {
        user.toChat("<span class='warning'>Shuttle is already at the outpost!</span>");
        return false;
      }
    }
    return super.uiAct(user, action, params);
  }
}

registerType("/obj/machinery/mineral/stacking_machine/laborstacker", LaborStacker);
registerType("/obj/machinery/mineral/labor_claim_console", LaborClaimConsole);
registerType("/obj/machinery/mineral/labor_points_checker", LaborPointsChecker);
registerType("/obj/machinery/computer/shuttle/labor/one_way", LaborOneWayConsole);

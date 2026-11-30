// The labor camp. Ported from modules/mining/laborcamp/{laborstacker,laborshuttle}.dm: prisoners smelt ore and feed
// the sheets to the camp's stacking machine, which counts what they are worth. The claim console moves those points
// onto the prisoner's ID, and once the quota is met it sends them home on the labor shuttle (alone) and tells
// security over the radio. The points checker reads an ID's progress; the one-way console only calls the shuttle
// out to the camp
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { MineralMachine, StackingMachine } from "./processing";
import { ShuttleConsole } from "../shuttle/console";
import { SSshuttle } from "../shuttle/emergency";
import { docks } from "../shuttle/shuttle";
import { Living } from "../mobs/living";
import { broadcast, FREQS, type Radio } from "../radio";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Stat } from "../../engine/mob";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const link = (label: string, act: string) => `<a href='#' data-act='${act}'>${label}</a>`;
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

/** The prisoner collection unit: a stacking machine that keeps score */
export class LaborStacker extends StackingMachine {
  override type = "/obj/machinery/mineral/stacking_machine/laborstacker";
  points = 0;
  override process() {
    const t = this.inputTurf();
    if (t) for (const s of t.contents) if (s.isType("/obj/item/stack/sheet")) this.points += pointValue(s.type) * ((s as Item & { amount?: number }).amount ?? 1);
    super.process();
  }
  /** Hand-fed sheets count too, and go in with the rest */
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/sheet")) {
      const amount = (item as Item & { amount?: number }).amount ?? 1;
      if (!user.unequip(item)) return true;
      this.points += pointValue(item.type) * amount;
      this.stacks.set(item.type, (this.stacks.get(item.type) ?? 0) + amount);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

export class LaborClaimConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/labor_claim_console";
  uiKind = "tgui_page";
  uiSize: [number, number] = [450, 475];
  doorTag = "prisonshuttle";
  radio: Radio | null = null;
  override initialize() {
    super.initialize();
    this.machinedir = Number((resolvedVars(this.type) as { machinedir?: number }).machinedir ?? 2);
    this.radio = world.spawn<Radio>("/obj/item/radio", null);
    this.radio.forceMove(this);
  }
  stacker(): LaborStacker | null {
    return this.getTurf()?.getStep(this.machinedir)?.contents.find((c): c is LaborStacker => c instanceof LaborStacker) ?? null;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    user?.toChat("<span class='warning'>PZZTTPFFFT</span>");
    return true;
  }
  idOf(user: Mob) {
    return (user as Mob & { getIdCard?(): unknown }).getIdCard?.() ?? null;
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData(user: Mob) {
    let canGoHome = this.emagged;
    let status = "No Prisoner ID detected.";
    const id = this.idOf(user);
    let dat = "";
    if (isPrisonerId(id)) {
      const pts = id.points ?? 0;
      const goal = id.goal ?? 0;
      if (pts >= goal) {
        canGoHome = true;
        status = "Goal met!";
      } else status = `You are ${goal - pts} points away.`;
      dat += `<b>ID points:</b> ${pts}<br>`;
    }
    dat = `<b>Status:</b> ${e(status)}<br>${dat}`;
    if (this.emagged) dat += "<span class='bad'>Release controls unlocked.</span><br>";
    const s = this.stacker();
    dat += `<b>Unclaimed points:</b> ${s?.points ?? 0} ${link("Claim points", "claim_points")}<br><br>`;
    dat += canGoHome ? link("Move shuttle", "move_shuttle") : "<span class='linkOff'>Move shuttle</span>";
    dat += "<br><br><b>Point values</b><br>" + laborSheetValues().map((v) => `${e(v.ore)}: ${v.value}`).join("<br>");
    return { html: dat };
  }
  uiAct(user: Mob, action: string) {
    if (action === "claim_points") {
      const id = this.idOf(user);
      const s = this.stacker();
      if (isPrisonerId(id) && s) {
        id.points = (id.points ?? 0) + s.points;
        s.points = 0;
        user.toChat("<span class='notice'>Points transferred.</span>");
      } else user.toChat("<span class='notice'>No valid id for point transfer detected.</span>");
    } else if (action === "move_shuttle") {
      const id = this.idOf(user);
      if (!this.emagged && !(isPrisonerId(id) && (id.points ?? 0) >= (id.goal ?? 0))) return false;
      this.moveShuttle(user);
    } else return false;
    updateUIs(this);
    return true;
  }
  /** Prisoners are only released while alone */
  aloneInArea(user: Mob) {
    const area = this.getTurf()?.area;
    if (!area) return true;
    for (const a of world.atoms.values()) {
      if (!(a instanceof Living) || a === user || a.stat === Stat.Dead || !a.client) continue;
      if (a.getTurf()?.area === area) return false;
    }
    return true;
  }
  moveShuttle(user: Mob) {
    if (!this.aloneInArea(user)) return user.toChat("<span class='warning'>Prisoners are only allowed to be released while alone.</span>");
    const sh = SSshuttle.shuttles.get("laborcamp") ?? [...SSshuttle.shuttles.values()].find((s) => s.currentDock?.startsWith("laborcamp"));
    if (!sh) return user.toChat("<span class='notice'>Shuttle not found.</span>");
    if (sh.currentDock === "laborcamp_home") return user.toChat("<span class='notice'>Shuttle already at station.</span>");
    if (!docks.has("laborcamp_home")) return user.toChat("<span class='notice'>No permission to dock could be granted.</span>");
    log(LogCategory.Game, `${user.ckey} sent the labor shuttle home${this.emagged ? " (emagged console)" : ""}`);
    if (!this.emagged && this.radio) broadcast(this.radio, this, "A prisoner has returned to the station. Minerals and Prisoner ID card ready for retrieval.", "galactic_common", FREQS.Security);
    user.toChat("<span class='notice'>Shuttle received message and will be sent shortly.</span>");
    this.addTimer(() => {
      SSshuttle.moveToTransit(sh);
      this.addTimer(() => SSshuttle.moveToDock(sh, "laborcamp_home"), 100);
    }, 50);
  }
}

/** The points checker: swipe a prisoner ID to see where you stand */
export class LaborPointsChecker extends MineralMachine {
  override type = "/obj/machinery/mineral/labor_points_checker";
  override attackHand(user: Mob) {
    for (const l of this.examine(user)) user.toChat(l);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (!item.isType("/obj/item/card/id")) return super.attackBy(item, user);
    if (!isPrisonerId(item)) return user.toChat("<span class='warning'>Error: Invalid ID</span>"), true;
    user.toChat(`<span class='notice'><B>ID: ${e(item.registeredName ?? "Unknown")}</B></span>`);
    user.toChat(`<span class='notice'>Points Collected:${item.points ?? 0}</span>`);
    user.toChat(`<span class='notice'>Point Quota: ${item.goal ?? 0}</span>`);
    user.toChat("<span class='notice'>Collect points by bringing smelted minerals to the Labor Shuttle stacking machine. Reach your quota to earn your release.</span>");
    return true;
  }
}

/** The prisoner's one-way console: it only calls the shuttle out to the camp */
export class LaborOneWayConsole extends ShuttleConsole {
  override type = "/obj/machinery/computer/shuttle/labor/one_way";
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "move" && this.shuttle()?.currentDock === "laborcamp_away") {
      user.toChat("<span class='warning'>Shuttle is already at the outpost!</span>");
      return false;
    }
    return super.uiAct(user, action, params);
  }
}

registerType("/obj/machinery/mineral/stacking_machine/laborstacker", LaborStacker);
registerType("/obj/machinery/mineral/labor_claim_console", LaborClaimConsole);
registerType("/obj/machinery/mineral/labor_points_checker", LaborPointsChecker);
registerType("/obj/machinery/computer/shuttle/labor/one_way", LaborOneWayConsole);

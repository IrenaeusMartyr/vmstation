// The Rapid Piping Device, ported from game/objects/items/RPD.dm, with the pipe recipe lists (the pipe_info datums)
// shared by the pipe dispensers. It builds atmos fittings and meters, disposal pipe segments, transit tube parts,
// fluid ducts and conveyor belts in front of you, can wrench what it builds down straight away, paints pipes, and
// destroys loose fittings. The plumber's and belt variants are locked to their own category.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { turnDir, NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { openUI, type UIHost } from "../ui";
import { doSparks } from "../effects/effects";
import { addFingerprint } from "../forensics";
import { LayerManifold } from "../atmos/pipes";
import { PipeItem, PipeMeterItem, PIPE_STRAIGHT, PIPE_BENDABLE, PIPE_TRINARY, PIPE_TRIN_M, PIPE_UNARY, PIPE_ONEDIR, PIPE_UNARY_FLIPPABLE } from "../atmos/construction";
import { Pipe, PIPING_LAYER_DEFAULT, PIPING_LAYER_MIN, PIPING_LAYER_MAX } from "../atmos/atmosmachinery";
import { prompts } from "../input";
import { own } from "../util";

export const ATMOS_CATEGORY = 0;
export const DISPOSALS_CATEGORY = 1;
export const TRANSIT_CATEGORY = 2;
export const PLUMBING_CATEGORY = 3;
export const BELT_CATEGORY = 4;
const BUILD_MODE = 1;
const WRENCH_MODE = 2;
const DESTROY_MODE = 4;
const PAINT_MODE = 8;
const DUCT_LAYER_DEFAULT = 4;

/** GLOB.pipe_paint_colors */
export const PIPE_PAINT_COLORS: Record<string, string> = {
  amethyst: "#822BFF",
  blue: "#0000FF",
  brown: "#B26438",
  cyan: "#00FFF9",
  dark: "#454545",
  green: "#1EFF00",
  grey: "#FFFFFF",
  orange: "#FF8119",
  purple: "#8000B6",
  red: "#FF0000",
  violet: "#400080",
  yellow: "#FFC600",
};

/** /datum/pipe_info */
export interface PipeInfo {
  kind: "pipe" | "meter" | "disposal" | "transit" | "plumbing" | "plumbing_multilayer" | "belts" | "belt_switch";
  name: string;
  id: string;
  iconState: string;
  dirtype: number;
}
/** A typepath var from the typetree ({ $type } or a string) */
const pathVar = (type: string, v: string): string | null => {
  const raw = initial(type, v) as unknown;
  if (!raw) return null;
  return typeof raw === "object" ? String((raw as { $type?: string }).$type ?? "") || null : String(raw);
};
const rpdTypeOf = (constructionType: string | null) => Number(initial(constructionType ?? "/obj/item/pipe", "RPDType") ?? PIPE_BENDABLE);
function pipeInfo(name: string, path: string): PipeInfo {
  return { kind: "pipe", name, id: path, iconState: String(initial(path, "pipeState") ?? ""), dirtype: rpdTypeOf(pathVar(path, "constructionType")) };
}
const meterInfo = (name: string): PipeInfo => ({ kind: "meter", name, id: "", iconState: "meter", dirtype: PIPE_ONEDIR });
function disposalInfo(name: string, path: string, dt = PIPE_UNARY): PipeInfo {
  let icon = String(initial(path, "iconState") ?? "");
  if (path.startsWith("/obj/structure/disposalpipe")) icon = `con${icon}`;
  return { kind: "disposal", name, id: path, iconState: icon, dirtype: dt };
}
function transitInfo(name: string, path: string, dt = PIPE_UNARY): PipeInfo {
  let icon = String(initial(path, "iconState") ?? "");
  if (dt === PIPE_UNARY_FLIPPABLE) icon = `${icon}_preview`;
  return { kind: "transit", name, id: path, iconState: icon, dirtype: dt };
}

/** GLOB.atmos_pipe_recipes and friends: category -> recipes */
export const ATMOS_PIPE_RECIPES: Record<string, PipeInfo[]> = {
  Pipes: [
    pipeInfo("Pipe", "/obj/machinery/atmospherics/pipe/simple"),
    pipeInfo("Manifold", "/obj/machinery/atmospherics/pipe/manifold"),
    pipeInfo("Manual Valve", "/obj/machinery/atmospherics/components/binary/valve"),
    pipeInfo("Digital Valve", "/obj/machinery/atmospherics/components/binary/valve/digital"),
    pipeInfo("4-Way Manifold", "/obj/machinery/atmospherics/pipe/manifold4w"),
    pipeInfo("Layer Manifold", "/obj/machinery/atmospherics/pipe/layer_manifold"),
  ],
  Devices: [
    pipeInfo("Connector", "/obj/machinery/atmospherics/components/unary/portables_connector"),
    pipeInfo("Unary Vent", "/obj/machinery/atmospherics/components/unary/vent_pump"),
    pipeInfo("Gas Pump", "/obj/machinery/atmospherics/components/binary/pump"),
    pipeInfo("Passive Gate", "/obj/machinery/atmospherics/components/binary/passive_gate"),
    pipeInfo("Volume Pump", "/obj/machinery/atmospherics/components/binary/volume_pump"),
    pipeInfo("Scrubber", "/obj/machinery/atmospherics/components/unary/vent_scrubber"),
    pipeInfo("Injector", "/obj/machinery/atmospherics/components/unary/outlet_injector"),
    meterInfo("Meter"),
    pipeInfo("Gas Filter", "/obj/machinery/atmospherics/components/trinary/filter"),
    pipeInfo("Gas Mixer", "/obj/machinery/atmospherics/components/trinary/mixer"),
  ],
  "Heat Exchange": [
    pipeInfo("Pipe", "/obj/machinery/atmospherics/pipe/heat_exchanging/simple"),
    pipeInfo("Manifold", "/obj/machinery/atmospherics/pipe/heat_exchanging/manifold"),
    pipeInfo("4-Way Manifold", "/obj/machinery/atmospherics/pipe/heat_exchanging/manifold4w"),
    pipeInfo("Junction", "/obj/machinery/atmospherics/pipe/heat_exchanging/junction"),
    pipeInfo("Heat Exchanger", "/obj/machinery/atmospherics/components/unary/heat_exchanger"),
  ],
};
export const DISPOSAL_PIPE_RECIPES: Record<string, PipeInfo[]> = {
  "Disposal Pipes": [
    disposalInfo("Pipe", "/obj/structure/disposalpipe/segment", PIPE_BENDABLE),
    disposalInfo("Junction", "/obj/structure/disposalpipe/junction", PIPE_TRIN_M),
    disposalInfo("Y-Junction", "/obj/structure/disposalpipe/junction/yjunction"),
    disposalInfo("Sort Junction", "/obj/structure/disposalpipe/sorting/mail", PIPE_TRIN_M),
    disposalInfo("Trunk", "/obj/structure/disposalpipe/trunk"),
    disposalInfo("Bin", "/obj/machinery/disposal/bin", PIPE_ONEDIR),
    disposalInfo("Outlet", "/obj/structure/disposaloutlet"),
    disposalInfo("Chute", "/obj/machinery/disposal/deliveryChute"),
  ],
};
export const TRANSIT_TUBE_RECIPES: Record<string, PipeInfo[]> = {
  "Transit Tubes": [
    transitInfo("Straight Tube", "/obj/structure/c_transit_tube", PIPE_STRAIGHT),
    transitInfo("Straight Tube with Crossing", "/obj/structure/c_transit_tube/crossing", PIPE_STRAIGHT),
    transitInfo("Curved Tube", "/obj/structure/c_transit_tube/curved", PIPE_UNARY_FLIPPABLE),
    transitInfo("Diagonal Tube", "/obj/structure/c_transit_tube/diagonal", PIPE_STRAIGHT),
    transitInfo("Diagonal Tube with Crossing", "/obj/structure/c_transit_tube/diagonal/crossing", PIPE_STRAIGHT),
    transitInfo("Junction", "/obj/structure/c_transit_tube/junction", PIPE_UNARY_FLIPPABLE),
  ],
  "Station Equipment": [
    transitInfo("Through Tube Station", "/obj/structure/c_transit_tube/station", PIPE_STRAIGHT),
    transitInfo("Terminus Tube Station", "/obj/structure/c_transit_tube/station/reverse", PIPE_UNARY),
    transitInfo("Transit Tube Pod", "/obj/structure/c_transit_tube_pod", PIPE_ONEDIR),
  ],
};
export const CONVEYOR_BELT_RECIPES: Record<string, PipeInfo[]> = {
  "Conveyor belts": [
    { kind: "belts", name: "Conveyor Belt", id: "/obj/item/conveyor_construct", iconState: String(initial("/obj/machinery/conveyor", "iconState") ?? "conveyor0"), dirtype: PIPE_UNARY },
    { kind: "belt_switch", name: "Conveyor Belt Switch", id: "/obj/item/conveyor_switch_construct", iconState: String(initial("/obj/item/conveyor_switch_construct", "iconState") ?? "switch-off"), dirtype: PIPE_ONEDIR },
  ],
};
export const FLUID_DUCT_RECIPES: Record<string, PipeInfo[]> = {
  "Fluid Ducts": [
    { kind: "plumbing", name: "Duct", id: "/obj/machinery/duct", iconState: String(initial("/obj/machinery/duct", "iconState") ?? ""), dirtype: PIPE_ONEDIR },
    { kind: "plumbing_multilayer", name: "Duct Layer-Manifold", id: "/obj/machinery/duct/multilayered", iconState: String(initial("/obj/machinery/duct/multilayered", "iconState") ?? ""), dirtype: PIPE_STRAIGHT },
  ],
};

const DIR_NAMES: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west", 5: "northeast", 6: "southeast", 9: "northwest", 10: "southwest" };
/** get_preview(): the directions a recipe can be built in, in rows of two */
export function getPreview(info: PipeInfo, selectedDir: number) {
  let dirs: [number, string][] = [];
  switch (info.dirtype) {
    case PIPE_STRAIGHT:
    case PIPE_BENDABLE:
      dirs = [[1, "Vertical"], [4, "Horizontal"]];
      if (info.dirtype === PIPE_BENDABLE) dirs.push([9, "West to North"], [5, "North to East"], [10, "South to West"], [6, "East to South"]);
      break;
    case PIPE_TRINARY:
      dirs = [[1, "West South East"], [4, "North West South"], [2, "East North West"], [8, "South East North"]];
      break;
    case PIPE_TRIN_M:
      dirs = [[1, "North East South"], [4, "East South West"], [2, "South West North"], [8, "West North East"], [6, "West South East"], [5, "South East North"], [9, "East North West"], [10, "North West South"]];
      break;
    case PIPE_UNARY:
      dirs = [[1, "North"], [4, "East"], [2, "South"], [8, "West"]];
      break;
    case PIPE_ONEDIR:
      dirs = [[2, info.name]];
      break;
    case PIPE_UNARY_FLIPPABLE:
      dirs = [[1, "North"], [5, "North Flipped"], [4, "East"], [6, "East Flipped"], [2, "South"], [10, "South Flipped"], [8, "West"], [9, "West Flipped"]];
      break;
  }
  return dirs.map(([dir, dirName]) => ({ selected: dir === selectedDir, dir, dirName, iconState: info.iconState, flipped: (info.dirtype === PIPE_TRIN_M || info.dirtype === PIPE_UNARY_FLIPPABLE) && [5, 6, 9, 10].includes(dir) }));
}

const RECIPES_BY_CATEGORY: Record<number, Record<string, PipeInfo[]>> = {
  [ATMOS_CATEGORY]: ATMOS_PIPE_RECIPES,
  [DISPOSALS_CATEGORY]: DISPOSAL_PIPE_RECIPES,
  [TRANSIT_CATEGORY]: TRANSIT_TUBE_RECIPES,
  [PLUMBING_CATEGORY]: FLUID_DUCT_RECIPES,
  [BELT_CATEGORY]: CONVEYOR_BELT_RECIPES,
};
const first = (r: Record<string, PipeInfo[]>) => Object.values(r)[0][0];
const CATEGORY_NAMES = ["Atmospherics", "Disposals", "Transit Tubes", "Plumbing", "Conveyor Belts"];
const MAKE_PIPE_WHITELIST = ["/obj/structure/lattice", "/obj/structure/girder", "/obj/item/pipe", "/obj/structure/window", "/obj/structure/grille"];

/** /obj/item/pipe_dispenser */
export class RPD extends Item implements UIHost {
  override type = "/obj/item/pipe_dispenser";
  working = 0;
  pDir = 1;
  pFlipped = false;
  paintColor = "grey";
  atmosBuildSpeed = 5;
  disposalBuildSpeed = 5;
  transitBuildSpeed = 5;
  plumbingBuildSpeed = 5;
  beltBuildSpeed = 5;
  destroySpeed = 5;
  paintSpeed = 5;
  category = ATMOS_CATEGORY;
  pipingLayer = PIPING_LAYER_DEFAULT;
  ductingLayer = DUCT_LAYER_DEFAULT;
  beltId = "255";
  recipe: PipeInfo = first(ATMOS_PIPE_RECIPES);
  mode = BUILD_MODE | PAINT_MODE | DESTROY_MODE | WRENCH_MODE;
  /** Can't change category (the plumber's and belt variants) */
  locked = false;
  uiKind = "tgui_page";
  uiSize: [number, number] = [300, 550];

  override initialize() {
    super.initialize();
    this.recipe = first(RECIPES_BY_CATEGORY[this.category] ?? ATMOS_PIPE_RECIPES);
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiCanUse(user: Mob) {
    return this.loc === user || user.adjacent(this);
  }
  uiData() {
    const link = (act: string, label: string, params: Record<string, unknown> = {}, selected = false) => `<a href='#' class='${selected ? "linkOn" : ""}' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    let html = "";
    if (!this.locked) html += `<div class='line'>${CATEGORY_NAMES.map((n, i) => (i === PLUMBING_CATEGORY || i === BELT_CATEGORY ? "" : link("category", n, { category: i }, this.category === i))).join(" ")}</div>`;
    const modes: [number, string][] = [[BUILD_MODE, "Build"], [WRENCH_MODE, "Wrench"], [DESTROY_MODE, "Destroy"], [PAINT_MODE, "Paint"]];
    html += `<div class='line'>Modes: ${modes.map(([n, label]) => link("mode", label, { mode: n }, !!(this.mode & n))).join(" ")}</div>`;
    if (this.category === ATMOS_CATEGORY) {
      html += `<div class='line'>Color: ${Object.keys(PIPE_PAINT_COLORS).map((c) => link("color", `<span style='color:${PIPE_PAINT_COLORS[c]}'>${c}</span>`, { paint_color: c }, c === this.paintColor)).join(" ")}</div>`;
      html += `<div class='line'>Layer: ${[1, 2, 3].map((l) => link("piping_layer", String(l), { piping_layer: l }, l === this.pipingLayer)).join(" ")}</div>`;
    }
    if (this.category === PLUMBING_CATEGORY) html += `<div class='line'>Layer: ${[1, 2, 4, 8, 16].map((l) => link("ducting_layer", String(l), { ducting_layer: l }, l === this.ductingLayer)).join(" ")}</div>`;
    if (this.category === BELT_CATEGORY) html += `<div class='line'>Belt ID: ${link("belt_id", e(this.beltId))}</div>`;
    html += `<div class='line'>${getPreview(this.recipe, this.pDir)
      .map((p) => link("setdir", e(p.dirName), { dir: p.dir, flipped: p.flipped ? 1 : 0 }, p.selected))
      .join(" ")}</div>`;
    const recipes = RECIPES_BY_CATEGORY[this.category] ?? {};
    for (const [cat, list] of Object.entries(recipes)) {
      html += `<h3>${e(cat)}</h3><div class='line'>${list.map((info, i) => link("pipe_type", e(info.name), { category: cat, pipe_type: i + 1 }, info === this.recipe)).join(" ")}</div>`;
    }
    return { html: `<div class='statusDisplay'>${html}<div class='clearBoth'></div></div>` };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!user.adjacent(this) && this.loc !== user) return false;
    let playEffect = true;
    switch (action) {
      case "color":
        if (String(params.paint_color) in PIPE_PAINT_COLORS) this.paintColor = String(params.paint_color);
        break;
      case "category":
        if (this.locked) return false;
        this.category = Number(params.category);
        this.recipe = first(RECIPES_BY_CATEGORY[this.category] ?? ATMOS_PIPE_RECIPES);
        this.pDir = 1;
        playEffect = false;
        break;
      case "piping_layer":
        this.pipingLayer = Math.max(PIPING_LAYER_MIN, Math.min(PIPING_LAYER_MAX, Number(params.piping_layer) || PIPING_LAYER_DEFAULT));
        playEffect = false;
        break;
      case "ducting_layer":
        this.ductingLayer = Number(params.ducting_layer) || DUCT_LAYER_DEFAULT;
        playEffect = false;
        break;
      case "pipe_type": {
        const all = { ...DISPOSAL_PIPE_RECIPES, ...ATMOS_PIPE_RECIPES, ...TRANSIT_TUBE_RECIPES, ...FLUID_DUCT_RECIPES, ...CONVEYOR_BELT_RECIPES };
        const r = own<readonly unknown[]>(all, params.category)?.[Number(params.pipe_type) - 1] as (typeof all)[string][number] | undefined;
        if (!r) return false;
        this.recipe = r;
        this.pDir = 1;
        break;
      }
      case "setdir":
        this.pDir = Number(params.dir) || 1;
        this.pFlipped = !!Number(params.flipped);
        playEffect = false;
        break;
      case "mode": {
        const n = Number(params.mode);
        if (n === 2 && !(this.mode & 1) && !(this.mode & 2)) this.mode |= 3;
        else if (this.mode & n) this.mode &= ~n;
        else this.mode |= n;
        break;
      }
      case "belt_id": {
        const newId = await prompts.text(user, this.name, "Select a belt id (0-255):", 3);
        if (newId !== null && Number.isFinite(Number(newId))) this.beltId = String(Math.max(0, Math.min(255, Number(newId))));
        playEffect = false;
        break;
      }
      default:
        return false;
    }
    if (playEffect) {
      doSparks(5, false, this);
      this.playSound("sound/effects/pop.ogg", 50, false);
    }
    return true;
  }

  activate() {
    this.playSound("sound/items/deconstruct.ogg", 50, true);
  }

  /** pre_attack(): build, wrench, paint or destroy at the clicked spot. Decides now whether the click is ours */
  override preAttack(A: Atom, user: Mob): boolean {
    if (!this.handlesClick(A, user)) return false;
    void this.rpdAct(A, user);
    return true;
  }
  private destroyable(A: Atom) {
    return (this.mode & DESTROY_MODE && A.isType("/obj/item/pipe")) || ["/obj/structure/disposalconstruct", "/obj/structure/c_transit_tube", "/obj/structure/c_transit_tube_pod", "/obj/item/pipe_meter", "/obj/item/conveyor_switch_construct", "/obj/item/conveyor_construct"].some((p) => A.isType(p));
  }
  private handlesClick(A: Atom, user: Mob) {
    if (!user.isAdvancedToolUser() || A.isType("/turf/open/space/transit")) return false;
    if (this.destroyable(A)) return true;
    if (this.category === BELT_CATEGORY && (A.isType("/obj/machinery/conveyor") || A.isType("/obj/machinery/conveyor_switch"))) return true;
    if (this.mode & PAINT_MODE && ((A instanceof Pipe && !(A instanceof LayerManifold)) || (A instanceof PipeItem && A.pipeType.includes("/obj/machinery/atmospherics/pipe") && !A.pipeType.includes("layer_manifold")))) return true;
    if (!(this.mode & BUILD_MODE)) return false;
    return (A.isTurf() || MAKE_PIPE_WHITELIST.some((p) => A.isType(p))) && !!A.getTurf();
  }
  private async rpdAct(A: Atom, user: Mob): Promise<boolean> {
    const queuedType = this.recipe.id;
    const queuedDir = this.pDir;
    const queuedFlipped = this.pFlipped;
    const canMakePipe = A.isTurf() || MAKE_PIPE_WHITELIST.some((p) => A.isType(p));
    // The original's precedence: destroy mode only gates loose fittings; the other loose parts are always destroyed
    if (this.destroyable(A)) {
      user.toChat("<span class='notice'>You start destroying a pipe...</span>");
      this.playSound("sound/machines/click.ogg", 50, true);
      if (await user.doAfter(this.destroySpeed, A)) {
        this.activate();
        A.qdel();
      }
      return true;
    }
    if (this.category === BELT_CATEGORY && (A.isType("/obj/machinery/conveyor") || A.isType("/obj/machinery/conveyor_switch"))) {
      user.toChat(`<span class='notice'>You sync the ${e(this.name)}'s ID.</span>`);
      this.beltId = String((A as Atom & { mapId?: unknown }).mapId ?? this.beltId);
      return true;
    }
    if (this.mode & PAINT_MODE) {
      if (A instanceof Pipe && !(A instanceof LayerManifold)) {
        user.toChat(`<span class='notice'>You start painting ${e(A.name)} ${this.paintColor}...</span>`);
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.paintSpeed, A)) {
          A.paint(PIPE_PAINT_COLORS[this.paintColor]);
          user.visibleMessage(`<span class='notice'>${e(user.name)} paints ${e(A.name)} ${this.paintColor}.</span>`, `<span class='notice'>You paint ${e(A.name)} ${this.paintColor}.</span>`);
        }
        return true;
      }
      if (A instanceof PipeItem && A.pipeType.includes("/obj/machinery/atmospherics/pipe") && !A.pipeType.includes("layer_manifold")) {
        user.toChat(`<span class='notice'>You start painting ${e(A.name)} ${this.paintColor}...</span>`);
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.paintSpeed, A)) {
          A.color = PIPE_PAINT_COLORS[this.paintColor];
          user.visibleMessage(`<span class='notice'>${e(user.name)} paints ${e(A.name)} ${this.paintColor}.</span>`, `<span class='notice'>You paint ${e(A.name)} ${this.paintColor}.</span>`);
        }
        return true;
      }
    }
    if (!(this.mode & BUILD_MODE)) return false;
    if (!canMakePipe) return false;
    const T = A.getTurf();
    if (!T) return false;
    switch (this.category) {
      case ATMOS_CATEGORY: {
        this.playSound("sound/machines/click.ogg", 50, true);
        if (this.recipe.kind === "meter") {
          user.toChat("<span class='notice'>You start building a meter...</span>");
          if (await user.doAfter(this.atmosBuildSpeed, A)) {
            this.activate();
            const PM = world.spawn<PipeMeterItem>("/obj/item/pipe_meter", T);
            PM.setAttachLayer(this.pipingLayer);
            if (this.mode & WRENCH_MODE) await PM.wrenchAct(user, this);
          }
        } else {
          user.toChat("<span class='notice'>You start building a pipe...</span>");
          if (await user.doAfter(this.atmosBuildSpeed, A)) {
            this.activate();
            const itemType = pathVar(queuedType, "constructionType") ?? "/obj/item/pipe";
            const P = world.spawn<PipeItem>(itemType, T, { pipeType: queuedType, dir: queuedDir });
            P.dir = queuedDir;
            if (queuedFlipped && P.isType("/obj/item/pipe/trinary/flippable")) P.flipped = queuedFlipped;
            P.update();
            addFingerprint(P, user);
            P.setPipingLayer(this.pipingLayer);
            if (queuedType.includes("/obj/machinery/atmospherics/pipe") && !queuedType.includes("layer_manifold")) P.color = PIPE_PAINT_COLORS[this.paintColor];
            if (this.mode & WRENCH_MODE) await P.wrenchAct(user, this);
          }
        }
        return true;
      }
      case DISPOSALS_CATEGORY: {
        if (T.isType("/turf/closed")) return void user.toChat(`<span class='warning'>${e(this.name)}'s error light flickers; there's something in the way!</span>`), true;
        user.toChat("<span class='notice'>You start building a disposals pipe...</span>");
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.disposalBuildSpeed, T)) {
          const C = world.spawn<Atom & { canPlace?(): boolean; wrenchAct?(u: Mob, t: Item): unknown; pipeType: string; flipped?: boolean }>("/obj/structure/disposalconstruct", T, { pipeType: queuedType, dir: queuedDir, flipped: queuedFlipped });
          C.dir = queuedDir;
          if (C.canPlace && !C.canPlace()) {
            user.toChat("<span class='warning'>There's not enough room to build that here!</span>");
            C.qdel();
            return true;
          }
          this.activate();
          addFingerprint(C, user);
          C.updateIcon();
          if (this.mode & WRENCH_MODE) await C.wrenchAct?.(user, this);
        }
        return true;
      }
      case TRANSIT_CATEGORY: {
        if (T.isType("/turf/closed")) return void user.toChat(`<span class='warning'>${e(this.name)}'s error light flickers; there's something in the way!</span>`), true;
        user.toChat("<span class='notice'>You start building a transit tube...</span>");
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.transitBuildSpeed, T)) {
          this.activate();
          if (queuedType === "/obj/structure/c_transit_tube_pod") {
            const pod = world.spawn<Atom & { wrenchAct?(u: Mob, t: Item): unknown }>("/obj/structure/c_transit_tube_pod", T);
            addFingerprint(pod, user);
            if (this.mode & WRENCH_MODE) await pod.wrenchAct?.(user, this);
          } else {
            const tube = world.spawn<Atom & { wrenchAct?(u: Mob, t: Item): unknown; simpleRotateFlip?(): void }>(queuedType, T);
            tube.dir = queuedDir;
            if (queuedFlipped) {
              tube.dir = turnDir(queuedDir, -45);
              tube.simpleRotateFlip?.();
            }
            addFingerprint(tube, user);
            if (this.mode & WRENCH_MODE) await tube.wrenchAct?.(user, this);
          }
        }
        return true;
      }
      case PLUMBING_CATEGORY: {
        if (T.isType("/turf/closed")) return void user.toChat(`<span class='warning'>${e(this.name)}'s error light flickers; there's something in the way!</span>`), true;
        user.toChat("<span class='notice'>You start building a fluid duct...</span>");
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.plumbingBuildSpeed, T)) {
          // new queued_p_type(A, no_anchor = TRUE, color, ducting_layer, force_connects)
          const vars: Record<string, unknown> = { noAnchor: true, colorOfDuct: PIPE_PAINT_COLORS[this.paintColor], layerOfDuct: this.ductingLayer };
          if (this.recipe.kind === "plumbing_multilayer") vars.forceConnects = queuedDir === EAST ? EAST + WEST : NORTH + SOUTH;
          const D = world.spawn<Atom & { wrenchAct?(u: Mob, t: Item): unknown }>(queuedType, T, vars);
          addFingerprint(D, user);
          if (this.mode & WRENCH_MODE) await D.wrenchAct?.(user, this);
        }
        return true;
      }
      case BELT_CATEGORY: {
        if (T.isType("/turf/closed")) return void user.toChat(`<span class='warning'>${e(this.name)}'s error light flickers; there's something in the way!</span>`), true;
        user.toChat("<span class='notice'>You start building a conveyor belt...</span>");
        this.playSound("sound/machines/click.ogg", 50, true);
        if (await user.doAfter(this.beltBuildSpeed, T)) {
          this.activate();
          const D = world.spawn<Atom & { mapId: unknown; build?(T: Turf, u: Mob, dir?: number): unknown }>(queuedType, T);
          D.mapId = this.beltId;
          if (this.mode & WRENCH_MODE) {
            if (this.recipe.kind === "belt_switch") D.build?.(T, user);
            else D.build?.(T, user, queuedDir);
          }
          addFingerprint(D, user);
        }
        return true;
      }
    }
    return false;
  }
}

/** pipe_dispenser/plumbing: the Plumberinator */
export class Plumberinator extends RPD {
  override type = "/obj/item/pipe_dispenser/plumbing";
  override category = PLUMBING_CATEGORY;
  override locked = true;
}
/** pipe_dispenser/belt: the Rapid Belt Device */
export class RapidBeltDevice extends RPD {
  override type = "/obj/item/pipe_dispenser/belt";
  override category = BELT_CATEGORY;
  override locked = true;
}

registerType("/obj/item/pipe_dispenser", RPD);
registerType("/obj/item/pipe_dispenser/plumbing", Plumberinator);
registerType("/obj/item/pipe_dispenser/belt", RapidBeltDevice);

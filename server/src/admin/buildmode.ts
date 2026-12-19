// modules/buildmode: build mode. The client's clicks go to the mode instead of the mob: basic building, advanced
// placing of any type, filling a region, copying, area painting, variable editing, throwing, explosions and the map
// generators, chosen with the screen buttons in the top left along with the build direction, help and quit.
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../engine/atom";
import { Mob, type ClickIntercept, type ClickParams } from "../engine/mob";
import { Movable } from "../engine/movable";
import { Obj } from "../engine/obj";
import { Turf } from "../engine/turf";
import type { Area } from "../engine/area";
import { create } from "../engine/registry";
import { isSubtype, resolvedVars, typeExists } from "../engine/typetree";
import { world } from "../engine/world";
import type { Player } from "../net/player";
import { log, LogCategory } from "../log";
import { prompts } from "../game/input";
import { addVerb } from "../game/verbs";
import { messageAdminsHtml } from "../game/announce";
import { keyName, areaCoord } from "../game/investigate";
import { explosion } from "../game/explosion";
import { duplicateObject } from "../game/machinery/holodeck";
import { changeArea } from "../game/items/blueprints";
import { block, isReloadingMap, mapGeneratorTypes, newMapGenerator, ReloadStationMapGenerator } from "../game/procedural_mapping";
import { R_BUILD } from "./rights";
import { pickClosestPath, vvEditVar, vvGetValue, vvVarnameLockcheck } from "./view_variables";

const enum SwitchState {
  None = 0,
  Mode = 1,
  Dir = 2,
}
const NORTH = 1;
const SOUTH = 2;
const EAST = 4;
const WEST = 8;
const NORTHWEST = 9;
const DIR_NAMES: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west", 9: "northwest" };
const BUILDMODE_ICON = "icons/misc/buildmode";
/** INFINITY for ScrapeAway(): down to the level's bottom */
const SCRAPE_ALL = 1000;
/** CHANGETURF_DEFER_CHANGE */
const CHANGETURF_DEFER_CHANGE = 1;

const coord = (A: Atom) => `(${A.x},${A.y},${A.z})`;
const logBuild = (c: Player, text: string) => log(LogCategory.Admin, `Build Mode: ${c.mob ? keyName(c.mob) : c.userkey} ${text}`);

/** /datum/buildmode_mode */
abstract class BuildmodeMode {
  abstract readonly key: string;
  /** would corner selection work better as a component? */
  protected useCornerSelection = false;
  protected preview: [Atom, Overlay][] = [];
  protected cornerA: Turf | null = null;
  protected cornerB: Turf | null = null;
  constructor(protected readonly BM: Buildmode) {}

  enterMode() {}
  exitMode() {}
  destroy() {
    this.deselectRegion();
  }
  getButtonIconstate() {
    return `buildmode_${this.key}`;
  }
  abstract showHelp(c: Player): void;
  async changeSettings(c: Player): Promise<void> {
    c.toChat("<span class='warning'>There is no configuration available for this mode</span>");
  }
  reset() {
    this.deselectRegion();
  }
  protected clearPreview() {
    for (const [A] of this.preview) this.BM.holder.images.delete(A);
  }
  protected showPreview() {
    for (const [A, I] of this.preview) this.BM.holder.images.set(A, [...(this.BM.holder.images.get(A) ?? []), I]);
  }
  /** select_tile(): green for the first corner, blue for the second */
  protected selectTile(T: Turf | null, corner: "A" | "B"): Turf | null {
    if (!T) return null;
    this.clearPreview();
    this.preview.push([T, { icon: "icons/turf/overlays", state: corner === "A" ? "greenOverlay" : "blueOverlay", layer: 100 }]);
    this.showPreview();
    return T;
  }
  /** highlight_region() */
  protected highlightRegion(region: Turf[]) {
    this.clearPreview();
    for (const t of region) this.preview.push([t, { icon: "icons/turf/overlays", state: "redOverlay", layer: 100 }]);
    this.showPreview();
  }
  /** deselect_region() */
  protected deselectRegion() {
    this.clearPreview();
    this.preview = [];
    this.cornerA = null;
    this.cornerB = null;
  }
  async handleClick(c: Player, params: ClickParams, object: Atom): Promise<void> {
    const leftClick = params.button === "left";
    if (!this.useCornerSelection) return;
    if (leftClick) {
      if (!this.cornerA) {
        this.cornerA = this.selectTile(object.getTurf(), "A");
        return;
      }
      if (this.cornerA && !this.cornerB) {
        this.cornerB = this.selectTile(object.getTurf(), "B");
        c.toChat("<span class='boldwarning'>Region selected, if you're happy with your selection left click again, otherwise right click.</span>");
        return;
      }
      await this.handleSelectedArea(c, params);
      this.deselectRegion();
    } else {
      c.toChat("<span class='notice'>Region selection canceled!</span>");
      this.deselectRegion();
    }
  }
  protected async handleSelectedArea(_c: Player, _params: ClickParams): Promise<void> {}
}

const help = (c: Player, lines: string[]) => {
  c.toChat("<span class='notice'>***********************************************************</span>");
  for (const l of lines) c.toChat(l ? `<span class='notice'>${e(l)}</span>` : "");
  c.toChat("<span class='notice'>***********************************************************</span>");
};

/** pick a typepath as change_settings() does: text2path(), else pick_closest_path(); areas refused */
async function chooseObjholder(c: Player, defaultPath: string, notAllowed: string, noneSelected: string): Promise<string | null> {
  if (!c.mob) return null;
  const targetPath = await prompts.text(c.mob, "Typepath", "Enter typepath:", 256, defaultPath);
  if (targetPath === null) return null;
  let objholder: string | null = typeExists(targetPath) ? targetPath : null;
  if (!objholder) {
    objholder = await pickClosestPath(c, targetPath);
    if (!objholder) {
      await prompts.alert(c.mob, noneSelected, "", ["OK"]);
      return null;
    }
    if (isSubtype(objholder, "/area")) {
      await prompts.alert(c.mob, notAllowed, "", ["OK"]);
      return null;
    }
  }
  return objholder;
}

/** /datum/buildmode_mode/basic */
class BasicMode extends BuildmodeMode {
  readonly key = "basic";
  showHelp(c: Player) {
    help(c, ["Left Mouse Button        = Construct / Upgrade", "Right Mouse Button       = Deconstruct / Delete / Downgrade", "Left Mouse Button + ctrl = R-Window", "Left Mouse Button + alt  = Airlock", "", "Use the button in the upper left corner to", "change the direction of built objects."]);
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    const leftClick = params.button === "left";
    const rightClick = params.button === "right";
    if (object instanceof Turf && leftClick && !params.alt && !params.ctrl) {
      const T = object;
      if (T.isType("/turf/open/space")) T.placeOnTop("/turf/open/floor/plating");
      else if (T.isType("/turf/open/floor/plating")) T.placeOnTop("/turf/open/floor/plasteel");
      else if (T.isType("/turf/open/floor")) T.placeOnTop("/turf/closed/wall");
      else if (T.isType("/turf/closed/wall")) T.placeOnTop("/turf/closed/wall/r_wall");
      logBuild(c, `built ${T.name} at ${areaCoord(T)}`);
      return;
    } else if (rightClick) {
      logBuild(c, `deleted ${object.name} at ${areaCoord(object)}`);
      if (object instanceof Turf) object.scrapeAway();
      else if (object instanceof Obj) object.qdel();
      return;
    } else if (object instanceof Turf && params.alt && leftClick) {
      logBuild(c, `built an airlock at ${areaCoord(object)}`);
      world.spawn("/obj/machinery/door/airlock", object);
    } else if (object instanceof Turf && params.ctrl && leftClick) {
      const window = world.spawn<Obj>(this.BM.buildDir === NORTHWEST ? "/obj/structure/window/reinforced/fulltile" : "/obj/structure/window/reinforced", object);
      window.dir = this.BM.buildDir;
      logBuild(c, `built a window at ${areaCoord(object)}`);
    }
  }
}

/** /datum/buildmode_mode/advanced */
class AdvancedMode extends BuildmodeMode {
  readonly key = "advanced";
  private objholder: string | null = null;
  showHelp(c: Player) {
    help(c, ["Right Mouse Button on buildmode button = Set object type", "Left Mouse Button + alt on turf/obj    = Copy object type", "Left Mouse Button on turf/obj          = Place objects", "Right Mouse Button                     = Delete objects", "", "Use the button in the upper left corner to", "change the direction of built objects."]);
  }
  override async changeSettings(c: Player) {
    this.objholder = await chooseObjholder(c, "/obj/structure/closet", "That path is not allowed.", "No path was selected");
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    const leftClick = params.button === "left";
    if (leftClick && params.alt) {
      if (object instanceof Turf || object instanceof Obj || object instanceof Mob) {
        this.objholder = object.type;
        c.toChat(`<span class='notice'>${e(String(resolvedVars(object.type).name ?? object.name))} (${object.type}) selected.</span>`);
      } else c.toChat(`<span class='notice'>${e(String(resolvedVars(object.type).name ?? object.name))} is not a turf, object, or mob! Please select again.</span>`);
    } else if (leftClick) {
      if (this.objholder && isSubtype(this.objholder, "/turf")) {
        const T = object.getTurf();
        if (!T) return;
        logBuild(c, `modified ${T.name} in ${areaCoord(object)} to ${this.objholder}`);
        T.changeTurf(this.objholder);
      } else if (this.objholder !== null) {
        const T = object.getTurf();
        if (!T) return;
        const A = world.spawn(this.objholder, T);
        A.dir = this.BM.buildDir;
        logBuild(c, `modified ${A.name}'s ${coord(A)} dir to ${this.BM.buildDir}`);
      } else c.toChat("<span class='warning'>Select object type first.</span>");
    } else if (params.button === "right") {
      if (object instanceof Obj) {
        logBuild(c, `deleted ${object.name} at ${areaCoord(object)}`);
        object.qdel();
      }
    }
  }
}

/** /datum/buildmode_mode/fill */
class FillMode extends BuildmodeMode {
  readonly key = "fill";
  protected override useCornerSelection = true;
  private objholder: string | null = null;
  showHelp(c: Player) {
    help(c, ["Left Mouse Button on turf/obj/mob      = Select corner", "Left Mouse Button + Alt on turf/obj/mob = Delete region", "Right Mouse Button on buildmode button = Select object type"]);
  }
  override async changeSettings(c: Player) {
    this.objholder = await chooseObjholder(c, "/obj/structure/closet", "Area paths are not supported for this mode, use the area edit mode instead.", "No path has been selected.");
    this.deselectRegion();
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (this.objholder === null) {
      c.toChat("<span class='warning'>Select an object type first.</span>");
      this.deselectRegion();
      return;
    }
    await super.handleClick(c, params, object);
  }
  protected override async handleSelectedArea(c: Player, params: ClickParams) {
    if (params.button !== "left" || !this.cornerA || !this.cornerB) return;
    // rectangular
    if (params.alt) {
      const deletionArea = block(this.cornerA, this.cornerB);
      for (const T of deletionArea) {
        for (const AM of [...T.contents]) if (AM instanceof Movable) AM.qdel();
        // extreme haircut
        world.turfAt(T.x, T.y, T.z)?.scrapeAway(SCRAPE_ALL, CHANGETURF_DEFER_CHANGE);
      }
      for (const T of deletionArea) world.turfAt(T.x, T.y, T.z)?.afterChange(0);
      logBuild(c, `deleted turfs from ${areaCoord(this.cornerA)} through ${areaCoord(this.cornerB)}`);
    } else {
      for (const T of block(this.cornerA, this.cornerB)) {
        if (isSubtype(this.objholder!, "/turf")) T.placeOnTop(this.objholder);
        else world.spawn(this.objholder!, T).dir = this.BM.buildDir;
      }
      logBuild(c, `with path ${this.objholder}, filled the region from ${areaCoord(this.cornerA)} through ${areaCoord(this.cornerB)}`);
    }
  }
}

/** /datum/buildmode_mode/copy */
class CopyMode extends BuildmodeMode {
  readonly key = "copy";
  private stored: Movable | null = null;
  showHelp(c: Player) {
    help(c, ["Left Mouse Button on obj/turf/mob   = Spawn a Copy of selected target", "Right Mouse Button on obj/mob = Select target to copy"]);
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (params.button === "left") {
      const T = object.getTurf();
      if (this.stored && !this.stored.destroyed) {
        duplicateObject(this.stored, T, false, false);
        logBuild(c, `copied ${this.stored.name} to ${areaCoord(object)}`);
      }
    } else if (params.button === "right") {
      // No copying turfs for now.
      if (object instanceof Movable) {
        c.toChat(`<span class='notice'>${e(object.name)} set as template.</span>`);
        this.stored = object;
      }
    }
  }
}

/** /datum/buildmode_mode/area_edit */
class AreaEditMode extends BuildmodeMode {
  readonly key = "areaedit";
  private storedarea: Area | null = null;
  /** areaimage: yellow over every turf of the stored area */
  private colored: Turf[] = [];
  override enterMode() {
    this.colorArea();
  }
  override exitMode() {
    // de-color the area
    this.uncolorArea();
  }
  private uncolorArea() {
    for (const T of this.colored) this.BM.holder.images.delete(T);
    this.colored = [];
  }
  private colorArea() {
    this.uncolorArea();
    if (!this.storedarea) return;
    for (const T of this.storedarea.turfs) {
      this.BM.holder.images.set(T, [{ icon: "icons/turf/areas", state: "yellow", layer: 100 }]);
      this.colored.push(T);
    }
  }
  showHelp(c: Player) {
    help(c, ["Left Mouse Button on obj/turf/mob  = Paint area", "Right Mouse Button on obj/turf/mob = Select area to paint", "Right Mouse Button on buildmode button = Create new area"]);
  }
  override async changeSettings(c: Player) {
    if (!c.mob) return;
    const targetPath = await prompts.text(c.mob, "Typepath", "Enter typepath:", 256, "/area");
    if (!targetPath || !(targetPath === "/area" || isSubtype(targetPath, "/area"))) return;
    const areaname = await prompts.text(c.mob, "Area name", "Enter area name:", 256, "Area");
    if (!areaname) return;
    const A = create<Area>(targetPath);
    world.register(A);
    world.areas.set(`${targetPath}#${A.id}`, A);
    A.powerEquip = false;
    A.powerLight = false;
    A.powerEnviron = false;
    A.alwaysUnpowered = false;
    A.name = areaname;
    A.initialize();
    this.storedarea = A;
    // color our area
    this.colorArea();
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (params.button === "left") {
      if (!this.storedarea) return c.toChat("<span class='warning'>Configure or select the area you want to paint first!</span>");
      const T = object.getTurf();
      if (T && T.area !== this.storedarea) {
        logBuild(c, `added ${areaCoord(T)} to ${this.storedarea.name}`);
        changeArea(T, this.storedarea);
        this.colorArea();
      }
    } else if (params.button === "right") {
      const T = object.getTurf();
      if (!T) return;
      this.storedarea = T.area;
      this.colorArea();
    }
  }
}

/** /datum/buildmode_mode/varedit */
class VareditMode extends BuildmodeMode {
  readonly key = "edit";
  private varholder: string | null = null;
  private valueholder: unknown = null;
  showHelp(c: Player) {
    help(c, ["Right Mouse Button on buildmode button = Select var(type) & value", "Left Mouse Button on turf/obj/mob      = Set var(type) & value", "Right Mouse Button on turf/obj/mob     = Reset var's value"]);
  }
  override reset() {
    super.reset();
    this.varholder = null;
    this.valueholder = null;
  }
  override async changeSettings(c: Player) {
    if (!c.mob) return;
    this.varholder = await prompts.text(c.mob, "Name", "Enter variable name:", 256, "name");
    if (!this.varholder || !vvVarnameLockcheck(c, this.varholder)) return;
    const tempValue = await vvGetValue(c);
    if (tempValue.class === null) {
      this.reset();
      c.toChat("<span class='notice'>Variable unset.</span>");
      return;
    }
    this.valueholder = tempValue.value;
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    const varholder = this.varholder;
    if (varholder === null) return c.toChat("<span class='warning'>Choose a variable to modify first.</span>");
    const initialName = e(String(resolvedVars(object.type).name ?? object.name));
    if (params.button === "left") {
      if (!(varholder in object)) return c.toChat(`<span class='warning'>${initialName} does not have a var called '${e(varholder)}'</span>`);
      if (vvEditVar(object, varholder, this.valueholder) === false) return c.toChat("<span class='warning'>Your edit was rejected by the object.</span>");
      logBuild(c, `modified ${object.name}'s ${varholder} to ${String(this.valueholder)}`);
    }
    if (params.button === "right") {
      if (!(varholder in object)) return c.toChat(`<span class='warning'>${initialName} does not have a var called '${e(varholder)}'</span>`);
      const resetValue = resolvedVars(object.type)[varholder] ?? null;
      if (vvEditVar(object, varholder, resetValue) === false) return c.toChat("<span class='warning'>Your edit was rejected by the object.</span>");
      logBuild(c, `modified ${object.name}'s ${varholder} to ${String(resetValue)}`);
    }
  }
}

/** /datum/buildmode_mode/throwing */
class ThrowingMode extends BuildmodeMode {
  readonly key = "throw";
  private throwAtom: Movable | null = null;
  showHelp(c: Player) {
    help(c, ["Left Mouse Button on turf/obj/mob      = Select", "Right Mouse Button on turf/obj/mob     = Throw"]);
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (params.button === "left") {
      if (object instanceof Turf || !(object instanceof Movable)) return;
      this.throwAtom = object;
      c.toChat(`Selected object '${e(object.name)}'`);
    }
    if (params.button === "right" && this.throwAtom) {
      this.throwAtom.throwAt(object, 10, 1, c.mob);
      logBuild(c, `threw ${this.throwAtom.name} at ${object.name} (${areaCoord(object)})`);
    }
  }
}

/** /datum/buildmode_mode/boom */
class BoomMode extends BuildmodeMode {
  readonly key = "boom";
  private devastation = -1;
  private heavy = -1;
  private light = -1;
  private flash = -1;
  private flames = -1;
  showHelp(c: Player) {
    help(c, ["Mouse Button on obj  = Kaboom", 'NOTE: Using the "Config/Launch Supplypod" verb allows you to do this in an IC way (i.e., making a cruise missile come down from the sky and explode wherever you click!)']);
  }
  override async changeSettings(c: Player) {
    if (!c.mob) return;
    const ask = async (text: string) => (await prompts.num(c.mob!, "Input", text)) ?? -1;
    this.devastation = await ask("Range of total devastation. -1 to none");
    this.heavy = await ask("Range of heavy impact. -1 to none");
    this.light = await ask("Range of light impact. -1 to none");
    this.flash = await ask("Range of flash. -1 to none");
    this.flames = await ask("Range of flames. -1 to none");
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (params.button !== "left") return;
    explosion(object, this.devastation, this.heavy, this.light, this.flash, false, true, this.flames);
    logBuild(c, `caused an explosion(dev=${this.devastation}, hvy=${this.heavy}, lgt=${this.light}, flash=${this.flash}, flames=${this.flames}) at ${areaCoord(object)}`);
  }
}

/** /datum/buildmode_mode/mapgen */
class MapgenMode extends BuildmodeMode {
  readonly key = "mapgen";
  protected override useCornerSelection = true;
  private generatorPath: string | null = null;
  showHelp(c: Player) {
    help(c, ["Left Mouse Button on turf/obj/mob      = Select corner", "Right Mouse Button on buildmode button = Select generator"]);
  }
  override async changeSettings(c: Player) {
    if (!c.mob) return;
    const options = new Map<string, string>();
    for (const path of mapGeneratorTypes()) {
      const G = newMapGenerator(path);
      if (G) options.set(G.buildmodeName, path);
    }
    const type = await prompts.choose(c.mob, "Type: Select Generator Type", [...options.keys()]);
    if (!type) return;
    this.generatorPath = options.get(type)!;
    this.deselectRegion();
  }
  override async handleClick(c: Player, params: ClickParams, object: Atom) {
    if (this.generatorPath === null) {
      c.toChat("<span class='warning'>Select generator type first.</span>");
      this.deselectRegion();
      return;
    }
    await super.handleClick(c, params, object);
  }
  protected override async handleSelectedArea(c: Player, params: ClickParams) {
    if (params.button !== "left" || !c.mob) return;
    const G = newMapGenerator(this.generatorPath!);
    if (!G) return;
    if (G instanceof ReloadStationMapGenerator && isReloadingMap()) {
      c.toChat("<span class='boldwarning'>You are already reloading an area! Please wait for it to fully finish loading before trying to load another!</span>");
      this.deselectRegion();
      return;
    }
    G.defineRegion(this.cornerA, this.cornerB, true);
    this.highlightRegion(G.turfs());
    const confirm = await prompts.alert(c.mob, "Are you sure you want to run the map generator?", "Run generator", ["Yes", "No"]);
    if (confirm === "Yes") G.generate();
    logBuild(c, `ran the map generator '${G.buildmodeName}' in the region from ${this.cornerA ? areaCoord(this.cornerA) : ""} to ${this.cornerB ? areaCoord(this.cornerB) : ""}`);
  }
}

/** subtypesof(/datum/buildmode_mode), in their path order */
const MODES: readonly { key: string; make: (BM: Buildmode) => BuildmodeMode }[] = [
  { key: "advanced", make: (BM) => new AdvancedMode(BM) },
  { key: "areaedit", make: (BM) => new AreaEditMode(BM) },
  { key: "basic", make: (BM) => new BasicMode(BM) },
  { key: "boom", make: (BM) => new BoomMode(BM) },
  { key: "copy", make: (BM) => new CopyMode(BM) },
  { key: "fill", make: (BM) => new FillMode(BM) },
  { key: "mapgen", make: (BM) => new MapgenMode(BM) },
  { key: "throw", make: (BM) => new ThrowingMode(BM) },
  { key: "edit", make: (BM) => new VareditMode(BM) },
];

/** A screen_loc of whole and fractional tiles from NORTH and WEST, as the client reads it */
function gridLoc(down: number, right: number) {
  const dTiles = Math.ceil(down);
  const rTiles = Math.floor(right);
  return `NORTH-${dTiles}:${Math.round((dTiles - down) * 32)},WEST+${rTiles}:${Math.round((right - rTiles) * 32)}`;
}

/** /datum/buildmode */
export class Buildmode implements ClickIntercept {
  buildDir = SOUTH;
  mode: BuildmodeMode;
  private switchState = SwitchState.None;
  private readonly switchWidth = 5;

  constructor(readonly holder: Player) {
    this.mode = new BasicMode(this);
    this.holder.clickIntercept = this;
    this.createButtons();
    this.mode.enterMode();
  }

  quit() {
    this.mode.exitMode();
    this.closeSwitchstates();
    for (const id of [...this.holder.screen.keys()]) if (id.startsWith("buildmode")) this.holder.screen.delete(id);
    if (this.holder.clickIntercept === this) this.holder.clickIntercept = null;
    this.mode.destroy();
    this.holder.queueHud();
  }

  /** create_buttons() */
  private createButtons() {
    const S = this.holder.screen;
    S.set("buildmode_mode", { id: "buildmode_mode", icon: BUILDMODE_ICON, state: this.mode.getButtonIconstate(), loc: "NORTH,WEST", name: "Toggle Mode", clickable: true, click: (c, mods) => {
      if (mods.button === "right") void this.mode.changeSettings(c);
      else this.toggleModeswitch();
      this.updateButtons();
    } });
    S.set("buildmode_help", { id: "buildmode_help", icon: BUILDMODE_ICON, state: "buildhelp", loc: "NORTH,WEST+1", name: "Buildmode Help", clickable: true, click: (c) => this.mode.showHelp(c) });
    S.set("buildmode_bdir", { id: "buildmode_bdir", icon: BUILDMODE_ICON, state: "build", loc: "NORTH,WEST+2", name: "Change Dir", clickable: true, dir: this.buildDir, click: () => {
      this.toggleDirswitch();
      this.updateButtons();
    } });
    S.set("buildmode_quit", { id: "buildmode_quit", icon: BUILDMODE_ICON, state: "buildquit", loc: "NORTH,WEST+3", name: "Quit Buildmode", clickable: true, click: () => this.quit() });
    this.holder.queueHud();
  }

  /** build_options_grid(): the switching buttons in a nice offset grid, because going "click click click ah hell" sucks */
  private optionsGrid<T>(elements: readonly T[], make: (thing: T, loc: string, i: number) => void) {
    elements.forEach((thing, posIdx) => {
      const x = posIdx % this.switchWidth;
      const y = Math.floor(posIdx / this.switchWidth);
      // extra .5 for a nice offset look
      make(thing, gridLoc(1 + 0.5 + y * 1.5, 0.5 + x * 1.5), posIdx);
    });
  }

  private updateButtons() {
    const modeButton = this.holder.screen.get("buildmode_mode");
    if (modeButton) modeButton.state = this.mode.getButtonIconstate();
    const dirButton = this.holder.screen.get("buildmode_bdir");
    if (dirButton) dirButton.dir = this.buildDir;
    this.holder.queueHud();
  }

  private closeSwitchstates() {
    if (this.switchState === SwitchState.Mode) this.closeModeswitch();
    else if (this.switchState === SwitchState.Dir) this.closeDirswitch();
  }
  private toggleModeswitch() {
    if (this.switchState === SwitchState.Mode) this.closeModeswitch();
    else {
      this.closeSwitchstates();
      this.openModeswitch();
    }
  }
  private openModeswitch() {
    this.switchState = SwitchState.Mode;
    this.optionsGrid(MODES, (M, loc, i) => {
      this.holder.screen.set(`buildmode_modeswitch${i}`, { id: `buildmode_modeswitch${i}`, icon: BUILDMODE_ICON, state: `buildmode_${M.key}`, loc, name: M.key, clickable: true, click: () => this.changeMode(M.make) });
    });
    this.holder.queueHud();
  }
  private closeModeswitch() {
    this.switchState = SwitchState.None;
    for (const id of [...this.holder.screen.keys()]) if (id.startsWith("buildmode_modeswitch")) this.holder.screen.delete(id);
    this.holder.queueHud();
  }
  private toggleDirswitch() {
    if (this.switchState === SwitchState.Dir) this.closeDirswitch();
    else {
      this.closeSwitchstates();
      this.openDirswitch();
    }
  }
  private openDirswitch() {
    this.switchState = SwitchState.Dir;
    this.optionsGrid([SOUTH, EAST, WEST, NORTH, NORTHWEST], (dir, loc, i) => {
      this.holder.screen.set(`buildmode_dirswitch${i}`, { id: `buildmode_dirswitch${i}`, icon: BUILDMODE_ICON, state: "build", loc, name: DIR_NAMES[dir], dir, clickable: true, click: () => this.changeDir(dir) });
    });
    this.holder.queueHud();
  }
  private closeDirswitch() {
    this.switchState = SwitchState.None;
    for (const id of [...this.holder.screen.keys()]) if (id.startsWith("buildmode_dirswitch")) this.holder.screen.delete(id);
    this.holder.queueHud();
  }

  /** change_mode() */
  private changeMode(make: (BM: Buildmode) => BuildmodeMode) {
    this.mode.exitMode();
    this.mode.destroy();
    this.closeSwitchstates();
    this.mode = make(this);
    this.mode.enterMode();
    this.updateButtons();
  }

  /** change_dir() */
  private changeDir(newdir: number) {
    this.buildDir = newdir;
    this.closeDirswitch();
    this.updateButtons();
    return true;
  }

  /** InterceptClickOn(): no doing underlying actions */
  interceptClickOn(user: Mob, params: ClickParams, object: Atom): boolean {
    if (user.client) void this.mode.handleClick(user.client, params, object);
    return true;
  }
}

/** togglebuildmode() */
export function togglebuildmode(M: Mob, usr: Mob | null = M) {
  const C = M.client;
  if (!C) return;
  const usrName = usr ? keyName(usr) : C.userkey;
  if (C.clickIntercept instanceof Buildmode) {
    C.clickIntercept.quit();
    log(LogCategory.Admin, `${usrName} has left build mode.`);
  } else {
    new Buildmode(C);
    messageAdminsHtml(`${e(usrName)} has entered build mode.`);
    log(LogCategory.Admin, `${usrName} has entered build mode.`);
  }
}

addVerb({ name: "togglebuildmode", label: "Toggle Build Mode", category: "Event", rights: R_BUILD, run: (p, a) => {
  const M = a.id !== undefined ? world.get<Mob>(Number(a.id)) : p.mob;
  if (M instanceof Mob) togglebuildmode(M, p.mob);
} });

void NORTH;
void EAST;
void WEST;

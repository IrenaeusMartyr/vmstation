// The station blueprints (game/objects/items/blueprints.dm, with create_area() and detect_room() from
// __HELPERS/areas.dm): tell you which area you're in, rename it, make a new area of an airtight room (or add the room to
// one next to it), show the wire colour legend, and lay the structural data (the pipes, cables and wiring that were
// there when the round began) over your view.
import { ALL_DIRS, CARDINALS, turnAround, type Appearance } from "@vmstation/shared";
import { escapeHtml, ColourPriority, type Atom } from "../../engine/atom";
import type { Area } from "../../engine/area";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Obj, ON_BLUEPRINTS } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { applyVars, create, registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Effect } from "../effects/effects";
import { Living } from "../mobs/living";
import { atmosCanPass } from "../atmos/air";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { stationName } from "../station_name";
import { openUI, closeUIFor, type UIHost } from "../ui";
import { strippedInput } from "../util";
import { wireColorDirectory, wireNameDirectory, WIRE_DUD_PREFIX } from "../wires";
import { log, LogCategory } from "../../log";
import type { Player } from "../../net/player";

const e = escapeHtml;

/** AREA_* */
enum AreaKind {
  Station = 1,
  Space = 2,
  Special = 3,
}

const BP_MAX_ROOM_SIZE = 300;
const MAX_NAME_LEN = 42;
/** Areas the blueprints won't touch */
const SPECIALS = ["/area/shuttle", "/area/centcom", "/area/asteroid", "/area/tdome", "/area/wizard_station", "/area/hilbertshotel", "/area/hilbertshotelstorage"];

/** A link to one of the blueprints' own Topic() actions */
const link = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${JSON.stringify(p).replace(/'/g, "&#39;")}'>${label}</a>`;

// ---- blueprint_data: what each turf showed on the blueprints when the round began ----
/** turf.blueprint_data, by place, so it survives the turf being changed */
const blueprintData = new Map<string, Appearance[]>();
const placeKey = (T: Turf) => `${T.x},${T.y},${T.z}`;

/** add_blueprints(): a see-through copy of the thing's appearance */
function addBlueprints(T: Turf, AM: Atom) {
  const { invisible: _invisible, light: _light, lights: _lights, opaque: _opaque, ...look } = AM.appearance();
  const image: Appearance = { ...look, dir: AM.dir, alpha: 128, mouseOpacity: 0 };
  const list = blueprintData.get(placeKey(T));
  if (list) list.push(image);
  else blueprintData.set(placeKey(T), [image]);
}

// add_blueprints_preround(): everything on the blueprints that's there before the round starts, once the wires have
// connected up (SSicon_smooth's blueprint_queue)
world.events.on("roundStart", () => {
  for (const O of world.instancesOf(Obj)) {
    if (O.objFlags & ON_BLUEPRINTS && O.loc?.isTurf()) addBlueprints(O.loc, O);
  }
});

/** An image of the blueprints, seen only by the client looking at them */
class BlueprintImage extends Effect {
  override type = "/obj/effect/overlay";
  viewing: Player | null = null;
  look: Appearance | null = null;
  visibleTo(m: Mob) {
    return !!this.viewing && m.client === this.viewing;
  }
  override appearance(): Appearance {
    return this.look ?? super.appearance();
  }
  singularityPull() {}
}

/** detect_room(): the turfs of an atmos-isolated space, or null if it reaches anything in breakIfFound */
function detectRoom(origin: Turf, breakIfFound: (T: Turf) => boolean, maxSize = Infinity): Turf[] | null {
  if (origin.blocksAir) return [origin];
  const found = new Map<Turf, number>();
  const checked = new Map<Turf, number>();
  const queue: Turf[] = [origin];
  while (queue.length) {
    const sourceT = queue.shift()!;
    const dirFlags = checked.get(sourceT) ?? 0;
    for (const dir of ALL_DIRS) {
      if (found.size > maxSize) return null;
      // This means we've checked this dir before, probably from the other turf
      if (dirFlags & dir) continue;
      const checkT = sourceT.getStep(dir);
      if (!checkT) continue;
      checked.set(sourceT, (checked.get(sourceT) ?? 0) | dir);
      checked.set(checkT, (checked.get(checkT) ?? 0) | turnAround(dir));
      found.set(sourceT, (found.get(sourceT) ?? 0) | dir);
      found.set(checkT, (found.get(checkT) ?? 0) | turnAround(dir));
      if (breakIfFound(checkT)) return null;
      if (!(CARDINALS as readonly number[]).includes(dir) || checkT.blocksAir || !atmosCanPass(sourceT, checkT)) continue;
      // Since checkT is connected, add it to the list to be processed
      queue.push(checkT);
    }
  }
  return [...found.keys()];
}

/** A turf joining another area (newA.contents += thing; change_area()) */
function changeArea(T: Turf, newA: Area) {
  const old = T.area;
  if (old === newA) return;
  const i = old.turfs.indexOf(T);
  if (i >= 0) old.turfs.splice(i, 1);
  T.area = newA;
  newA.turfs.push(T);
  T.changed();
}

/** firedoor.CalculateAffectingAreas() for each of the area's firedoors */
function recalculateFiredoors(A: Area) {
  // a copy: each door takes itself out of its areas' lists and puts itself back
  for (const FD of [...((A as Area & { firedoors?: Set<Atom & { calculateAffectingAreas(): void }> }).firedoors ?? [])]) FD.calculateAffectingAreas();
}

/** create_area() */
async function createArea(creator: Mob) {
  const origin = creator.getTurf();
  if (!origin) return false;
  // Passed into detect_room as break_if_found
  const fails = (T: Turf) => T.isType("/turf/open/space") || T.area.isType("/area/shuttle");
  const turfs = detectRoom(origin, fails, BP_MAX_ROOM_SIZE * 2);
  if (!turfs) {
    creator.toChat("<span class='warning'>The new area must be completely airtight and not a part of a shuttle.</span>");
    return false;
  }
  if (turfs.length > BP_MAX_ROOM_SIZE) {
    creator.toChat(`<span class='warning'>The room you're in is too big. It is ${turfs.length >= BP_MAX_ROOM_SIZE * 2 ? "more than 100" : (turfs.length / BP_MAX_ROOM_SIZE - 1) * 100}% larger than allowed.</span>`);
    return false;
  }
  const areas = new Map<string, Area | null>([["New Area", null]]);
  for (const T of turfs) {
    const place = T.area;
    // Ignore these areas and dont let people expand them. They can expand into them though
    if (place.type === "/area/space") continue;
    // No expanding powerless rooms etc
    if (!place.requiresPower || place.noteleport || place.hidden) continue;
    areas.set(place.name, place);
  }
  const choice = await prompts.choose(creator, "Choose an area to expand or make a new area.", [...areas.keys()]);
  if (choice === null || !areas.has(choice)) {
    creator.toChat("<span class='warning'>No choice selected. The area remains undefined.</span>");
    return false;
  }
  const oldA = origin.area;
  let newA = areas.get(choice) ?? null;
  if (!newA) {
    const str = strippedInput(await prompts.text(creator, "Blueprint Editing", "New area name:", MAX_NAME_LEN), MAX_NAME_LEN);
    // cancel
    if (!str) return false;
    if (str.length > 50) {
      creator.toChat("<span class='warning'>The given name is too long. The area remains undefined.</span>");
      return false;
    }
    newA = create<Area>("/area");
    world.register(newA);
    world.areas.set(`/area#${newA.id}`, newA);
    newA.initialize();
    newA.setup(str);
    newA.hasGravity = oldA.hasGravity;
  }
  for (const T of turfs) changeArea(T, newA);
  recalculateFiredoors(oldA);
  creator.toChat(`<span class='notice'>You have created a new area, named ${e(newA.name)}. It is now weather proof, and constructing an APC will allow it to be powered.</span>`);
  return true;
}

/** set_area_machinery_title() */
function setAreaMachineryTitle(A: Area, title: string, oldtitle: string) {
  // or replacetext goes to infinite loop
  if (!oldtitle) return;
  for (const T of A.turfs) {
    for (const M of T.contents) {
      if (M.isType("/obj/machinery/airalarm") || M.isType("/obj/machinery/power/apc") || M.isType("/obj/machinery/atmospherics/components/unary/vent_scrubber") || M.isType("/obj/machinery/atmospherics/components/unary/vent_pump") || M.isType("/obj/machinery/door")) {
        M.name = M.name.split(oldtitle).join(title);
        M.changed();
      }
    }
  }
}

/** rename_area() */
export function renameArea(A: Area, newName: string) {
  const prevname = A.name;
  setAreaMachineryTitle(A, newName, prevname);
  A.name = newName;
  recalculateFiredoors(A);
  return true;
}

/** /obj/item/areaeditor */
export class AreaEditor extends Item implements UIHost {
  override type = "/obj/item/areaeditor";
  fluffnotice = "Nobody's gonna read this stuff!";
  inUse = false;
  uiKind = "browse";
  uiWindowKey = "blueprints";
  uiSize: [number, number] = [700, 500];

  /** attack_self(): the page's heading (only the blueprints show it) */
  override attackSelf(user: Mob): unknown {
    addFingerprint(this, user);
    return undefined;
  }
  protected pageHead(user: Mob) {
    let dat = `<h2>${e(stationName())} ${e(this.name)}</h2><small>${e(this.fluffnotice)}</small><hr>`;
    switch (this.getAreaType(user)) {
      case AreaKind.Space:
        dat += `<p>According to the ${e(this.name)}, you are now in an unclaimed territory.</p>`;
        break;
      case AreaKind.Special:
        dat += `<p>This place is not noted on the ${e(this.name)}.</p>`;
        break;
    }
    dat += `<p>${link("Create or modify an existing area", { create_area: 1 })}</p>`;
    return dat;
  }

  /** get_area_type() */
  getAreaType(user: Mob, A: Area | null = null) {
    A ??= user.getTurf()?.area ?? null;
    if (!A || A.outdoors) return AreaKind.Space;
    for (const type of SPECIALS) if (A.isType(type)) return AreaKind.Special;
    return AreaKind.Station;
  }

  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    return { html: this.pageHead(user) };
  }
  uiAutoUpdate() {
    return false;
  }
  uiCanUse(user: Mob) {
    return this.loc === user;
  }

  /** Topic(): true when it closed the window or did nothing else */
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action !== "topic") return false;
    if (!(user instanceof Living) || !user.canUseTopic(this) || user !== this.loc) {
      closeUIFor(user, this);
      return false;
    }
    if (params.create_area) {
      if (this.inUse) return false;
      this.inUse = true;
      await createArea(user);
      this.inUse = false;
    }
    return true;
  }

  /** edit_area() */
  async editArea(user: Mob) {
    const A = user.getTurf()?.area;
    if (!A) return false;
    const prevname = A.name;
    const str = strippedInput(await prompts.text(user, "Area Creation", "New area name:", MAX_NAME_LEN), MAX_NAME_LEN);
    // cancel
    if (!str || str === prevname) return false;
    if (str.length > 50) {
      user.toChat("<span class='warning'>The given name is too long.  The area's name is unchanged.</span>");
      return false;
    }
    renameArea(A, str);
    user.toChat(`<span class='notice'>You rename the '${e(prevname)}' to '${e(str)}'.</span>`);
    log(LogCategory.Game, `${user.ckey ?? user.name} has renamed ${prevname} to ${str}`);
    return true;
  }
}

/** /obj/item/areaeditor/blueprints */
export class Blueprints extends AreaEditor {
  override type = "/obj/item/areaeditor/blueprints";
  private showing: BlueprintImage[] = [];
  private viewing: Player | null = null;
  /** Viewing the wire legend: false, true for the list of devices, or the holder type of the wireset shown */
  legend: boolean | string = false;

  override destroy() {
    this.clearViewer(null);
    super.destroy();
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    openUI(user, this);
    return undefined;
  }

  override uiData(user: Mob) {
    let dat = this.pageHead(user);
    if (!this.legend) {
      const A = user.getTurf()?.area;
      if (A && this.getAreaType(user) === AreaKind.Station) {
        dat += `<p>According to the ${e(this.name)}, you are now in <b>"${e(A.name)}"</b>.</p>`;
        dat += `<p>${link("Change area name", { edit_area: 1 })}</p>`;
      }
      dat += `<p>${link("View wire colour legend", { view_legend: 1 })}</p>`;
      if (!this.viewing) dat += `<p>${link("View structural data", { view_blueprints: 1 })}</p>`;
      else {
        dat += `<p>${link("Refresh structural data", { refresh: 1 })}</p>`;
        dat += `<p>${link("Hide structural data", { hide_blueprints: 1 })}</p>`;
      }
    } else if (this.legend === true) {
      dat += link("&lt;&lt; Back", { exit_legend: 1 });
      dat += this.viewWireDevices();
    } else {
      // legend is a wireset
      dat += link("&lt;&lt; Back", { view_legend: 1 });
      dat += this.viewWireSet(this.legend);
    }
    return { html: dat };
  }

  override async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action !== "topic") return false;
    const handled = await super.uiAct(user, action, params);
    if (!handled) return false;
    if (params.edit_area) {
      if (this.getAreaType(user) !== AreaKind.Station) return true;
      if (this.inUse) return true;
      this.inUse = true;
      await this.editArea(user);
      this.inUse = false;
    }
    if (params.exit_legend) this.legend = false;
    if (params.view_legend) this.legend = true;
    if (params.view_wireset) this.legend = String(params.view_wireset);
    if (params.view_blueprints) this.setViewer(user, "<span class='notice'>You flip the blueprints over to view the complex information diagram.</span>");
    if (params.hide_blueprints) this.clearViewer(user, "<span class='notice'>You flip the blueprints over to view the simple information diagram.</span>");
    if (params.refresh) {
      this.clearViewer(user);
      this.setViewer(user);
    }
    return true;
  }

  /** set_viewer(): the images of every turf in view */
  setViewer(user: Mob, message = "") {
    const client = user.client;
    if (!client) return;
    if (this.viewing) this.clearViewer(null);
    this.viewing = client;
    const T = user.getTurf();
    if (T) {
      for (const TT of world.turfsInRange(T, client.viewRange)) {
        for (const look of blueprintData.get(placeKey(TT)) ?? []) {
          const I = new BlueprintImage();
          applyVars(I, resolvedVars(I.type));
          I.viewing = client;
          I.look = look;
          I.name = look.name ?? "";
          I.mouseOpacity = 0;
          world.register(I);
          I.setLoc(TT, false);
          I.initialize();
          this.showing.push(I);
        }
      }
    }
    if (message) user.toChat(message);
  }

  /** clear_viewer() */
  clearViewer(user: Mob | null, message = "") {
    this.viewing = null;
    for (const I of this.showing.splice(0)) I.qdel();
    if (message) user?.toChat(message);
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.clearViewer(null);
    this.legend = false;
  }

  /** view_wire_devices() */
  private viewWireDevices() {
    let message = "<br>You examine the wire legend.<br>";
    for (const wireset of wireColorDirectory.keys()) message += `<br>${link(e(wireNameDirectory.get(wireset) ?? ""), { view_wireset: wireset })}`;
    message += "</p>";
    return message;
  }

  /** view_wire_set() */
  private viewWireSet(wireset: string) {
    const colors = wireColorDirectory.get(wireset);
    if (!colors) return "";
    let message = `<p><b>${e(wireNameDirectory.get(wireset) ?? "")}:</b>`;
    for (const [Col, wireName] of colors) {
      // don't show duds
      if (!wireName.includes(WIRE_DUD_PREFIX)) message += `<p><span style='color: ${Col}'>${Col}</span>: ${e(wireName)}</p>`;
    }
    message += "</p>";
    return message;
  }
}

/** /obj/item/areaeditor/blueprints/slime: cerulean prints, spent on the first area edit whatever was typed */
class SlimeBlueprints extends Blueprints {
  override type = "/obj/item/areaeditor/blueprints/slime";

  override async editArea(user: Mob) {
    const edited = await super.editArea(user);
    const A = this.getTurf()?.area;
    if (A) {
      for (const T of A.turfs) {
        T.removeAtomColour(ColourPriority.Washable);
        T.addAtomColour("#2956B2", ColourPriority.Fixed);
      }
      A.xenobiologyCompatible = true;
    }
    this.qdel();
    return edited;
  }
}

registerType("/obj/item/areaeditor", AreaEditor);
registerType("/obj/item/areaeditor/blueprints", Blueprints);
registerType("/obj/item/areaeditor/blueprints/slime", SlimeBlueprints);

// wall frames: hold one against a wall to mount it. Ported (simplified) from objects/items/wallframe.dm and
// the build stages of the things they make: apcs (electronics, 10 cable, screwdriver), air/fire alarms
// (electronics, 5 cable, screwdriver), cameras (weld, 2 cable, screwdriver), light fixtures (1 cable,
// screwdriver), intercoms (screwdriver). The simple ones (cabinets, newscasters, flashers...) go straight up
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists, subtypesOf } from "../../engine/typetree";
import { Structure } from "./structures";
import { Stack } from "../items/items";
import { log, LogCategory } from "../../log";

interface Need {
  label: string;
  match(i: Item): boolean;
  /** Stacks: how many get used */
  amount?: number;
  /** Tools stay in your hand */
  tool?: boolean;
}
const electronics = (p: string, label: string): Need => ({ label, match: (i) => i.isType(p) });
const cable = (n: number): Need => ({ label: `${n} cable`, match: (i) => i.isType("/obj/item/stack/cable_coil"), amount: n });
const screw: Need = { label: "a screwdriver", match: (i) => i.isTool("screwdriver"), tool: true };
const weld: Need = { label: "a lit welder", match: (i) => i.isTool("welder") && !!(i as Item & { welding?: boolean }).welding, tool: true };

/** frame result -> [what it finally becomes, build steps]. Anything not here gets built straight away */
const BUILDS: Record<string, [string, Need[]]> = {
  "/obj/machinery/power/apc": ["/obj/machinery/power/apc", [electronics("/obj/item/electronics/apc", "power control board"), cable(10), screw]],
  "/obj/structure/camera_assembly": ["/obj/machinery/camera", [weld, cable(2), screw]],
  "/obj/structure/light_construct": ["/obj/machinery/light", [cable(1), screw]],
  "/obj/structure/light_construct/small": ["/obj/machinery/light/small", [cable(1), screw]],
  "/obj/item/radio/intercom/unscrewed": ["/obj/item/radio/intercom", [screw]],
};

/** Something half built on a wall */
export class WallBuild extends Structure {
  override type = "/obj/structure/light_construct";
  result = "";
  steps: Need[] = [];
  buildStep = 0;
  override initialize() {
    super.initialize();
    // Mapped light construct frames know what they are already
    if (!this.result) {
      const b = BUILDS[this.type];
      if (b) [this.result, this.steps] = [b[0], b[1]];
    }
  }
  setup(frameResult: string) {
    const b = BUILDS[frameResult];
    if (!b) return;
    [this.result, this.steps] = [b[0], b[1]];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const next = this.steps[this.buildStep];
    if (next) l.push(`<span class='notice'>It needs ${next.label} next.</span>`);
    return l;
  }
  override async attackBy(item: Item, user: Mob) {
    const need = this.steps[this.buildStep];
    if (item.isTool("wrench") && this.buildStep === 0) {
      // Take the frame back down
      const frame = Object.entries(frameOf()).find(([, r]) => r === this.result)?.[0];
      if (frame && typeExists(frame)) world.spawn(frame, this.getTurf());
      user.toChat(`<span class='notice'>You detach ${escapeHtml(this.name)} from the wall.</span>`);
      this.qdel();
      return true;
    }
    if (!need || !need.match(item)) return super.attackBy(item, user);
    if (need.amount) {
      const st = item as Stack;
      if (st.amount < need.amount) return user.toChat(`<span class='warning'>You need ${need.label}!</span>`), true;
      if (!(await user.doAfter(20, this)) || !st.use(need.amount)) return true;
    } else if (need.tool) {
      if (!(await item.useTool(this, user, 10, 50))) return true;
    } else {
      if (!user.isHolding(item)) return true;
      user.unequip(item, true);
      item.qdel();
    }
    this.buildStep++;
    user.toChat(`<span class='notice'>You ${need.tool ? "work on" : `add ${need.label} to`} ${escapeHtml(this.name)}.</span>`);
    if (this.buildStep >= this.steps.length) this.finish(user);
    return true;
  }
  finish(user: Mob) {
    const t = this.getTurf();
    if (!t || !typeExists(this.result)) return;
    const m = world.spawn(this.result, t, { dir: this.dir });
    m.dir = this.dir;
    m.pixelX = this.pixelX;
    m.pixelY = this.pixelY;
    // A fresh apc needs its terminal under it to plug into the grid
    if (this.result === "/obj/machinery/power/apc" && typeExists("/obj/machinery/power/terminal") && !t.contents.some((c) => c.isType("/obj/machinery/power/terminal"))) {
      const term = world.spawn("/obj/machinery/power/terminal", t);
      (m as Atom & { terminal?: Atom }).terminal = term;
      (term as Atom & { master?: Atom }).master = m;
    }
    user.toChat(`<span class='notice'>You finish ${escapeHtml(m.name)}.</span>`);
    log(LogCategory.Game, `${user.ckey} built ${this.result} at ${t.x},${t.y},${t.z}`);
    this.qdel();
  }
}

/** frame item -> what it finally makes (from the original result_path), so a half-built thing can drop its frame */
let FRAME_OF: Record<string, string> | null = null;
function frameOf(): Record<string, string> {
  if (FRAME_OF) return FRAME_OF;
  FRAME_OF = {};
  for (const p of subtypesOf("/obj/item/wallframe")) {
    const r = initial<{ $type?: string } | string>(p, "resultPath");
    const res = typeof r === "string" ? r : r?.$type;
    if (res) FRAME_OF[p] = BUILDS[res]?.[0] ?? res;
  }
  return FRAME_OF;
}

export class Wallframe extends Item {
  override type = "/obj/item/wallframe";
  resultPath: unknown = null;
  pixelShift: number | null = null;
  result() {
    return String((this.resultPath as { $type?: string } | null)?.$type ?? this.resultPath ?? "");
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isTurf() || !target.isType("/turf/closed/wall")) return;
    const here = user.getTurf();
    const wall = target as Turf;
    if (!here) return;
    const dx = wall.x - here.x, dy = wall.y - here.y;
    if (Math.abs(dx) + Math.abs(dy) !== 1) return user.toChat("<span class='warning'>You need to be right next to the wall, facing it straight on.</span>");
    const res = this.result();
    if (!res || !typeExists(res)) return;
    const toWall = dy > 0 ? 1 : dy < 0 ? 2 : dx > 0 ? 4 : 8;
    if (here.contents.some((c) => (c as Atom & { mountedOn?: number }).mountedOn === toWall && c.type === res)) return user.toChat("<span class='warning'>There's already one on that wall.</span>");
    const shift = this.pixelShift ?? 26;
    const ndir = { 1: 2, 2: 1, 4: 8, 8: 4 }[toWall]!; // Original: faces away from the wall
    const px = toWall === 4 ? shift : toWall === 8 ? -shift : 0;
    const py = toWall === 1 ? shift : toWall === 2 ? -shift : 0;
    let made: Atom;
    if (BUILDS[res]) {
      const w = world.spawn<WallBuild>("/obj/structure/light_construct", here);
      w.setup(res);
      w.name = `${String(initial(BUILDS[res][0], "name") ?? "machine")} frame`;
      w.icon = String(initial(res, "icon") ?? w.icon);
      w.iconState = String(initial(res, "iconState") ?? w.iconState);
      made = w;
    } else made = world.spawn(res, here, { dir: ndir, built: true });
    // Air and fire alarms come up as an empty casing (Initialize(mapload, dir, building)) and build themselves
    if ("buildstage" in made) Object.assign(made, { buildstage: 0, panelOpen: true });
    // a flasher frame keeps its channel id
    const frameId = (this as unknown as { mapId?: unknown }).mapId;
    if (made.isType("/obj/machinery/flasher") && frameId != null) (made as Atom & { mapId?: unknown }).mapId = frameId;
    made.dir = ndir;
    made.pixelX = px;
    made.pixelY = py;
    (made as Atom & { mountedOn?: number }).mountedOn = toWall;
    made.updateIcon();
    this.afterAttach(made);
    user.toChat(`<span class='notice'>You attach ${escapeHtml(this.name)} to the wall.</span>`);
    this.playSound("sound/machines/click.ogg", 75, true);
    if (user.isHolding(this)) user.unequip(this, true);
    this.qdel();
  }
  /** Original after_attach: hand anything we were carrying over to the thing on the wall */
  afterAttach(_made: Atom) {}
}

registerType("/obj/item/wallframe", Wallframe);
registerType("/obj/structure/light_construct", WallBuild);
registerType("/obj/structure/camera_assembly", WallBuild);

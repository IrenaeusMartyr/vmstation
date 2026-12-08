// The windoor assembly, from game/objects/structures/windoor_assembly.dm. Five reinforced glass makes the frame;
// plasteel makes it secure; rotate or flip it to face and open the way you want; wrench it down, wire it, add
// airlock electronics (and a name with a pen), and pry it into the frame with a crowbar.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { turnDir } from "@vmstation/shared";
import { Structure } from "../objects/structures";
import { Stack } from "../items/items";
import { Windoor } from "./doors";
import { AirlockElectronics } from "./door_assembly";
import { registerUI } from "../ui";

const FULLTILE_WINDOW_DIR = 5;

/** valid_window_location(): nothing else on this edge of the tile */
export function validWindowLocation(t: Turf | null, dir: number, ignore: unknown = null) {
  if (!t) return false;
  for (const o of t.contents) {
    if (o === ignore) continue;
    if (o.isType("/obj/machinery/door/window") && (o.dir === dir || dir === FULLTILE_WINDOW_DIR)) return false;
    if (o instanceof WindoorAssembly && (o.dir === dir || dir === FULLTILE_WINDOW_DIR)) return false;
    if (o.isType("/obj/structure/window") && (o.dir === dir || o.dir === FULLTILE_WINDOW_DIR || (o as Structure & { fulltile?: boolean }).fulltile || dir === FULLTILE_WINDOW_DIR)) return false;
  }
  return true;
}

export class WindoorAssembly extends Structure {
  override type = "/obj/structure/windoor_assembly";
  override anchored = false;
  override density = false;
  electronics: AirlockElectronics | null = null;
  createdName: string | null = null;
  /** does the windoor open to the left or the right? */
  facing: "l" | "r" = "l";
  secure = false;
  /** how far along: "01" built, "02" wired */
  state: "01" | "02" = "01";

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `${this.facing}_${this.secure ? "secure_" : ""}windoor_assembly${this.state}`;
  }
  private rename() {
    const s = this.secure ? "secure " : "";
    if (this.state === "02") this.name = this.electronics ? "near finished windoor assembly" : `${s}wired windoor assembly`;
    else this.name = `${s}${this.anchored ? "anchored " : ""}windoor assembly`;
  }

  override async attackBy(item: Item, user: Mob) {
    const say = (m: string) => user.toChat(`<span class='notice'>${m}</span>`);
    const r = await this.attackStep(item, user, say);
    this.updateIcon();
    return r;
  }
  private async attackStep(item: Item, user: Mob, say: (m: string) => void): Promise<boolean> {
    if (this.state === "01") {
      if (item.isTool("welder") && !this.anchored) {
        user.visibleMessage(`${e(user.name)} disassembles the windoor assembly.`, "<span class='notice'>You start to disassemble the windoor assembly...</span>");
        if (!(await item.useTool(this, user, 40, 50))) return true;
        say("You disassemble the windoor assembly.");
        world.spawn("/obj/item/stack/sheet/rglass", this.getTurf(), { amount: 5 });
        if (this.secure) world.spawn("/obj/item/stack/rods", this.getTurf(), { amount: 4 });
        this.qdel();
        return true;
      }
      if (item.isTool("wrench") && !this.anchored) {
        const clash = () => this.getTurf()?.contents.some((c) => c.isType("/obj/machinery/door/window") && c.dir === this.dir);
        if (clash()) return user.toChat("<span class='warning'>There is already a windoor in that location!</span>"), true;
        user.visibleMessage(`${e(user.name)} secures the windoor assembly to the floor.`, "<span class='notice'>You start to secure the windoor assembly to the floor...</span>");
        if (!(await item.useTool(this, user, 40, 100)) || this.anchored) return true;
        if (clash()) return user.toChat("<span class='warning'>There is already a windoor in that location!</span>"), true;
        say("You secure the windoor assembly.");
        this.anchored = true;
        this.rename();
        return true;
      }
      if (item.isTool("wrench") && this.anchored) {
        user.visibleMessage(`${e(user.name)} unsecures the windoor assembly to the floor.`, "<span class='notice'>You start to unsecure the windoor assembly to the floor...</span>");
        if (!(await item.useTool(this, user, 40, 100)) || !this.anchored) return true;
        say("You unsecure the windoor assembly.");
        this.anchored = false;
        this.rename();
        return true;
      }
      if (item instanceof Stack && item.isType("/obj/item/stack/sheet/plasteel") && !this.secure) {
        if (item.amount < 2) return user.toChat("<span class='warning'>You need more plasteel to do this!</span>"), true;
        say("You start to reinforce the windoor with plasteel...");
        if (!(await user.doAfter(40, this)) || this.secure || item.amount < 2) return true;
        item.use(2);
        say("You reinforce the windoor.");
        this.secure = true;
        this.rename();
        return true;
      }
      if (item instanceof Stack && item.isType("/obj/item/stack/cable_coil") && this.anchored) {
        user.visibleMessage(`${e(user.name)} wires the windoor assembly.`, "<span class='notice'>You start to wire the windoor assembly...</span>");
        if (!(await user.doAfter(40, this)) || !this.anchored || this.state !== "01") return true;
        if (!item.use(1)) return user.toChat("<span class='warning'>You need more cable to do this!</span>"), true;
        say("You wire the windoor.");
        this.state = "02";
        this.rename();
        return true;
      }
      return super.attackBy(item, user);
    }
    // state "02"
    if (item.isTool("wirecutter")) {
      user.visibleMessage(`${e(user.name)} cuts the wires from the airlock assembly.`, "<span class='notice'>You start to cut the wires from airlock assembly...</span>");
      if (!(await item.useTool(this, user, 40, 100)) || this.state !== "02") return true;
      say("You cut the windoor wires.");
      world.spawn("/obj/item/stack/cable_coil", user.getTurf(), { amount: 1 });
      this.state = "01";
      this.rename();
      return true;
    }
    if (item instanceof AirlockElectronics) {
      if (!user.transferItemTo(item, this)) return true;
      item.playSound("sound/items/screwdriver.ogg", 100, true);
      user.visibleMessage(`${e(user.name)} installs the electronics into the airlock assembly.`, "<span class='notice'>You start to install electronics into the airlock assembly...</span>");
      if (!(await user.doAfter(40, this)) || this.electronics || this.destroyed) {
        item.forceMove(this.getTurf());
        return true;
      }
      say("You install the airlock electronics.");
      this.electronics = item;
      this.rename();
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (!this.electronics) return true;
      user.visibleMessage(`${e(user.name)} removes the electronics from the airlock assembly.`, "<span class='notice'>You start to uninstall electronics from the airlock assembly...</span>");
      if (!(await item.useTool(this, user, 40, 100)) || !this.electronics) return true;
      say("You remove the airlock electronics.");
      this.electronics.forceMove(this.getTurf());
      this.electronics = null;
      this.rename();
      return true;
    }
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `textinput:windoorname${this.id}`, kind: "textinput", title: this.name, width: 320, height: 180, data: { ui: "windoorassembly", action: "name", arg: "text", extra: { assembly: this.id }, prompt: "Enter the name for the door.", text: this.createdName ?? "", maxLength: 42 } });
      return true;
    }
    if (item.isTool("crowbar")) {
      if (!this.electronics) return user.toChat("<span class='warning'>The assembly is missing electronics!</span>"), true;
      user.visibleMessage(`${e(user.name)} pries the windoor into the frame.`, "<span class='notice'>You start prying the windoor into the frame...</span>");
      if (!(await item.useTool(this, user, 40, 100)) || !this.electronics) return true;
      say("You finish the windoor.");
      this.finish();
      return true;
    }
    return super.attackBy(item, user);
  }

  finish() {
    const el = this.electronics!;
    const side = this.facing === "l" ? "left" : "right";
    const door = world.spawn<Windoor>(this.secure ? "/obj/machinery/door/window/brigdoor" : "/obj/machinery/door/window", this.getTurf());
    door.baseState = this.secure ? `${side}secure` : side;
    door.dir = this.dir;
    door.density = false;
    if (el.oneAccess) door.reqOneAccess = [...el.accesses];
    else door.reqAccess = [...el.accesses];
    (door as Windoor & { electronics?: Item }).electronics = el;
    el.forceMove(door);
    if (this.createdName) door.name = this.createdName;
    this.qdel();
    door.close();
    door.updateIcon();
  }

  /** simple_rotation: only unanchored, and only onto a free edge */
  rotate(user: Mob, clockwise: boolean) {
    if (this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} cannot be rotated while it is fastened to the floor!</span>`);
    const target = turnDir(this.dir, clockwise ? -90 : 90);
    if (!validWindowLocation(this.getTurf(), target, this)) return user.toChat(`<span class='warning'>${e(this.name)} cannot be rotated in that direction!</span>`);
    this.dir = target;
    this.updateIcon();
  }
  /** flip(): slide to the left or the right */
  flip(user: Mob) {
    this.facing = this.facing === "l" ? "r" : "l";
    user.toChat(`<span class='notice'>The windoor will now slide to the ${this.facing === "l" ? "left" : "right"}.</span>`);
    this.updateIcon();
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.rotate(user, true);
    return true;
  }
  contextVerbs() {
    return [
      { name: "flip", label: "Flip Windoor Assembly" },
      { name: "rotcw", label: "Rotate Clockwise" },
      { name: "rotccw", label: "Rotate Counter-Clockwise" },
    ];
  }
  runContextVerb(user: Mob, name: string) {
    if (!user.adjacent(this) || user.incapacitated()) return;
    if (name === "flip") this.flip(user);
    else if (name === "rotcw") this.rotate(user, true);
    else if (name === "rotccw") this.rotate(user, false);
  }
}
registerType("/obj/structure/windoor_assembly", WindoorAssembly);

registerUI("windoorassembly", (p, _action, params) => {
  const a = world.get(Number(params.assembly));
  const u = p.mob;
  if (!(a instanceof WindoorAssembly) || !u || (!u.adjacent(a) && a.loc !== u)) return;
  const t = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if (t) a.createdName = t;
});

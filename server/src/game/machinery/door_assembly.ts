// Airlock assemblies and airlock electronics (game/objects/structures/door_assembly.dm, door_assembly_types.dm,
// game/machinery/doors/airlock_electronics.dm). An assembly is wrenched down, wired, given programmed electronics and
// screwed shut to become its airlock type. Glass panes make it a glass airlock (reinforced glass also heat-proofs
// it), two mineral sheets turn it into that mineral's assembly, a pen names it, and a welder takes the glass or
// plating back out or, unsecured, the whole thing apart. Each step can be undone with the matching tool.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "../objects/structures";
import { Stack } from "../items/items";
import { Door } from "./doors";
import { Airlock } from "./airlock";
import { ACCESS_NAMES } from "../access";
import { regions } from "./idconsole";
import { prompts } from "../input";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { rand } from "../util";

const e = escapeHtml;

export const AIRLOCK_ASSEMBLY_NEEDS_WIRES = 0;
export const AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS = 1;
export const AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER = 2;
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** A typetree type value ({$type} or a string) as a path, if the type exists */
function pathOf(v: unknown): string | null {
  const p = typeof v === "string" ? v : (v as { $type?: string } | null)?.$type;
  return p && typeExists(p) ? p : null;
}

/** /obj/item/electronics/airlock: the access an airlock built with it will need, and its unrestricted sides */
export class AirlockElectronics extends Item implements UIHost {
  override type = "/obj/item/electronics/airlock";
  accesses: number[] = [];
  /** one_access: any one of the accesses opens it, rather than all of them */
  oneAccess = 0;
  /** unres_sides: sides of the airlock that open regardless of access */
  unresSides = 0;
  uiKind = "browse";
  uiSize: [number, number] = [975, 420];

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Has a neat <i>selection menu</i> for modifying airlock access levels.</span>");
    return l;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  /** hands_state */
  uiCanUse(user: Mob) {
    return this.loc === user && !user.incapacitated();
  }
  uiTitle() {
    return this.name;
  }
  /** ui_data(): every region's accesses, which are required, the access mode and the unrestricted sides */
  uiData() {
    const a = (act: string, label: string, p: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let html = `<b>Access required:</b> ${a("one_access", this.oneAccess ? "One" : "All")} ${a("clear", "Clear")}<br>`;
    const sides: [number, string][] = [[1, "North"], [4, "East"], [2, "South"], [8, "West"]];
    html += `<b>Unrestricted access from:</b> ${sides.map(([d, n]) => a("direc_set", this.unresSides & d ? `<b>${n}</b>` : n, { unres_direction: d })).join(" ")}<br><br>`;
    html += "<table><tr>";
    for (const r of regions()) {
      html += `<td valign='top'><b>${e(r.name)}</b><br>`;
      for (const id of r.access) html += `${a("set", this.accesses.includes(id) ? `<b>${e(ACCESS_NAMES[id] ?? String(id))}</b>` : e(ACCESS_NAMES[id] ?? String(id)), { access: id })}<br>`;
      html += "</td>";
    }
    html += "</tr></table>";
    return { html };
  }
  /** ui_act() */
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "clear":
        this.accesses = [];
        this.oneAccess = 0;
        return true;
      case "one_access":
        this.oneAccess = this.oneAccess ? 0 : 1;
        return true;
      case "set": {
        const access = Number(params.access);
        this.accesses = this.accesses.includes(access) ? this.accesses.filter((x) => x !== access) : [...this.accesses, access];
        return true;
      }
      case "direc_set":
        // XOR: toggles only the side that was clicked
        this.unresSides ^= Number(params.unres_direction);
        return true;
    }
    return false;
  }
}

/** /obj/structure/door_assembly */
export class DoorAssembly extends Structure {
  override type = "/obj/structure/door_assembly";
  override anchored = false;
  override density = true;
  overlaysFile = "icons/obj/doors/airlocks/station/overlays.dmi";
  state = AIRLOCK_ASSEMBLY_NEEDS_WIRES;
  baseName = "airlock";
  mineral: string | null = null;
  electronics: AirlockElectronics | null = null;
  /** airlock_type / glass_type: what it becomes (typetree values; see airlockPath() and glassPath()) */
  airlockType: unknown = null;
  glassType: unknown = null;
  /** Whether glass is installed */
  glass: boolean | number = false;
  createdName: string | null = null;
  /** heat_proof_finished: reinforced glass makes the finished airlock heat-proof */
  heatProofFinished: boolean | number = false;
  /** previous_assembly: the assembly it was before mineral plating went on */
  previousAssembly: unknown = "/obj/structure/door_assembly";
  /** noglass: airlocks with no glass version, which can't take sheets */
  noglass = false;
  materialType: unknown = "/obj/item/stack/sheet/metal";
  materialAmt = 4;

  airlockPath() {
    return pathOf(this.airlockType) ?? "/obj/machinery/door/airlock";
  }
  glassPath() {
    return pathOf(this.glassType) ?? "/obj/machinery/door/airlock/glass";
  }

  override initialize() {
    super.initialize();
    this.glass = !!this.glass;
    this.heatProofFinished = !!this.heatProofFinished;
    this.updateIcon();
    this.updateName();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    const doorname = this.createdName ? `, written on it is '${e(this.createdName)}'` : "";
    switch (this.state) {
      case AIRLOCK_ASSEMBLY_NEEDS_WIRES:
        l.push(this.anchored ? "<span class='notice'>The anchoring bolts are <b>wrenched</b> in place, but the maintenance panel lacks <i>wiring</i>.</span>" : "<span class='notice'>The assembly is <b>welded together</b>, but the anchoring bolts are <i>unwrenched</i>.</span>");
        break;
      case AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS:
        l.push("<span class='notice'>The maintenance panel is <b>wired</b>, but the circuit slot is <i>empty</i>.</span>");
        break;
      case AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER:
        l.push("<span class='notice'>The circuit is <b>connected loosely</b> to its slot, but the maintenance panel is <i>unscrewed and open</i>.</span>");
        break;
    }
    if (!this.mineral && !this.glass && !this.noglass) l.push(`<span class='notice'>There is a small <i>paper</i> placard on the assembly${doorname}. There are <i>empty</i> slots for glass windows and mineral covers.</span>`);
    else if (!this.mineral && this.glass && !this.noglass) l.push(`<span class='notice'>There is a small <i>paper</i> placard on the assembly${doorname}. There are <i>empty</i> slots for mineral covers.</span>`);
    else if (this.mineral && !this.glass && !this.noglass) l.push(`<span class='notice'>There is a small <i>paper</i> placard on the assembly${doorname}. There are <i>empty</i> slots for glass windows.</span>`);
    else l.push(`<span class='notice'>There is a small <i>paper</i> placard on the assembly${doorname}.</span>`);
    return l;
  }

  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    const handled = await this.handleTool(W, user);
    if (!handled) return super.attackBy(W, user);
    if (!this.destroyed) {
      this.updateName();
      this.updateIcon();
    }
    return true;
  }

  /** The body of attackby(); false when nothing here handles the item */
  private async handleTool(W: Item, user: Mob): Promise<boolean> {
    if (W.isType("/obj/item/pen")) {
      const t = (await prompts.text(user, this.name, "Enter the name for the door.", MAX_NAME_LEN))?.replace(/[<>]/g, "").trim().slice(0, MAX_NAME_LEN);
      if (!t) return true;
      if (!user.adjacent(this) && this.loc !== user) return true;
      this.createdName = t;
      return true;
    }
    if (W.isTool("welder") && (this.mineral || this.glass || !this.anchored)) {
      if (!W.toolStartCheck(user, 0)) return true;
      if (this.mineral) {
        const mineralPath = `/obj/item/stack/sheet/mineral/${this.mineral}`;
        user.visibleMessage(`${e(user.name)} welds the ${e(this.mineral)} plating off the airlock assembly.`, `You start to weld the ${e(this.mineral)} plating off the airlock assembly...`);
        if (await W.useTool(this, user, 40, 50)) {
          user.toChat(`<span class='notice'>You weld the ${e(this.mineral)} plating off.</span>`);
          world.spawn(mineralPath, this.loc, { amount: 2 });
          const PA = world.spawn<DoorAssembly>(pathOf(this.previousAssembly) ?? "/obj/structure/door_assembly", this.loc);
          this.transferAssemblyVars(this, PA);
        }
      } else if (this.glass) {
        user.visibleMessage(`${e(user.name)} welds the glass panel out of the airlock assembly.`, "You start to weld the glass panel out of the airlock assembly...");
        if (await W.useTool(this, user, 40, 50)) {
          user.toChat("<span class='notice'>You weld the glass panel out.</span>");
          if (this.heatProofFinished) {
            world.spawn("/obj/item/stack/sheet/rglass", this.getTurf());
            this.heatProofFinished = false;
          } else world.spawn("/obj/item/stack/sheet/glass", this.getTurf());
          this.glass = false;
        }
      } else if (!this.anchored) {
        user.visibleMessage(`<span class='warning'>${e(user.name)} disassembles the airlock assembly.</span>`, "You start to disassemble the airlock assembly...");
        if (await W.useTool(this, user, 40, 50)) {
          user.toChat("<span class='notice'>You disassemble the airlock assembly.</span>");
          this.deconstruct(true);
        }
      }
      return true;
    }
    if (W.isTool("wrench")) {
      if (!this.anchored) {
        // Only one real door per tile
        const doorCheck = !this.loc?.contents.some((D) => D instanceof Door && !(D as Door & { subDoor?: boolean }).subDoor);
        if (doorCheck) {
          user.visibleMessage(`${e(user.name)} secures the airlock assembly to the floor.`, "<span class='notice'>You start to secure the airlock assembly to the floor...</span>", "<span class='italics'>You hear wrenching.</span>");
          if (await W.useTool(this, user, 40, 100)) {
            if (this.anchored) return true;
            user.toChat("<span class='notice'>You secure the airlock assembly.</span>");
            this.anchored = true;
          }
        } else user.toChat("There is another door here!");
      } else {
        user.visibleMessage(`${e(user.name)} unsecures the airlock assembly from the floor.`, "<span class='notice'>You start to unsecure the airlock assembly from the floor...</span>", "<span class='italics'>You hear wrenching.</span>");
        if (await W.useTool(this, user, 40, 100)) {
          if (!this.anchored) return true;
          user.toChat("<span class='notice'>You unsecure the airlock assembly.</span>");
          this.anchored = false;
        }
      }
      return true;
    }
    if (W.isType("/obj/item/stack/cable_coil") && this.state === AIRLOCK_ASSEMBLY_NEEDS_WIRES && this.anchored) {
      if (!W.toolStartCheck(user, 1)) return true;
      user.visibleMessage(`${e(user.name)} wires the airlock assembly.`, "<span class='notice'>You start to wire the airlock assembly...</span>");
      if (await W.useTool(this, user, 40, 50, 1)) {
        if (this.state !== AIRLOCK_ASSEMBLY_NEEDS_WIRES) return true;
        this.state = AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS;
        user.toChat("<span class='notice'>You wire the airlock assembly.</span>");
      }
      return true;
    }
    if (W.isTool("wirecutter") && this.state === AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS) {
      user.visibleMessage(`${e(user.name)} cuts the wires from the airlock assembly.`, "<span class='notice'>You start to cut the wires from the airlock assembly...</span>");
      if (await W.useTool(this, user, 40, 100)) {
        if (this.state !== AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS) return true;
        user.toChat("<span class='notice'>You cut the wires from the airlock assembly.</span>");
        world.spawn("/obj/item/stack/cable_coil", user.getTurf(), { amount: 1 });
        this.state = AIRLOCK_ASSEMBLY_NEEDS_WIRES;
      }
      return true;
    }
    if (W instanceof AirlockElectronics && this.state === AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS) {
      W.playToolSound(this, 100);
      user.visibleMessage(`${e(user.name)} installs the electronics into the airlock assembly.`, "<span class='notice'>You start to install electronics into the airlock assembly...</span>");
      if (await user.doAfter(40, this)) {
        if (this.state !== AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS) return true;
        if (!user.transferItemTo(W, this)) return true;
        user.toChat("<span class='notice'>You install the airlock electronics.</span>");
        this.state = AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER;
        this.electronics = W;
      }
      return true;
    }
    if (W.isTool("crowbar") && this.state === AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER) {
      user.visibleMessage(`${e(user.name)} removes the electronics from the airlock assembly.`, "<span class='notice'>You start to remove electronics from the airlock assembly...</span>");
      if (await W.useTool(this, user, 40, 100)) {
        if (this.state !== AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER) return true;
        user.toChat("<span class='notice'>You remove the airlock electronics.</span>");
        this.state = AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS;
        const ae = this.electronics ?? world.spawn<AirlockElectronics>("/obj/item/electronics/airlock", this.loc);
        this.electronics = null;
        ae.forceMove(this.loc);
      }
      return true;
    }
    if (W instanceof Stack && W.isType("/obj/item/stack/sheet") && (!this.glass || !this.mineral)) {
      const G = W;
      if (G.amount < 1) return true;
      if (this.noglass) {
        user.toChat(`<span class='warning'>You cannot add ${e(G.name)} to ${e(this.name)}!</span>`);
        return true;
      }
      if (!this.glass && (G.isType("/obj/item/stack/sheet/rglass") || G.isType("/obj/item/stack/sheet/glass"))) {
        this.playSound("sound/items/crowbar.ogg", 100, true);
        user.visibleMessage(`${e(user.name)} adds ${e(G.name)} to the airlock assembly.`, `<span class='notice'>You start to install ${e(G.name)} into the airlock assembly...</span>`);
        if (await user.doAfter(40, this)) {
          if (G.amount < 1 || this.glass) return true;
          if (G.type === "/obj/item/stack/sheet/rglass") {
            user.toChat(`<span class='notice'>You install ${e(G.name)} windows into the airlock assembly.</span>`);
            // Reinforced glass makes the airlock heat-proof
            this.heatProofFinished = true;
          } else user.toChat("<span class='notice'>You install regular glass windows into the airlock assembly.</span>");
          G.use(1);
          this.glass = true;
        }
        return true;
      }
      if (!this.mineral) {
        const M = (G as Stack & { sheettype?: string | null }).sheettype;
        if (G.isType("/obj/item/stack/sheet/mineral") && M) {
          if (G.amount >= 2) {
            this.playSound("sound/items/crowbar.ogg", 100, true);
            user.visibleMessage(`${e(user.name)} adds ${e(G.name)} to the airlock assembly.`, `<span class='notice'>You start to install ${e(G.name)} into the airlock assembly...</span>`);
            if (await user.doAfter(40, this)) {
              if (G.amount < 2 || this.mineral) return true;
              user.toChat(`<span class='notice'>You install ${e(M)} plating into the airlock assembly.</span>`);
              G.use(2);
              const MA = world.spawn<DoorAssembly>(`/obj/structure/door_assembly/door_assembly_${M}`, this.loc);
              this.transferAssemblyVars(this, MA, true);
            }
          } else user.toChat("<span class='warning'>You need at least two sheets add a mineral cover!</span>");
          return true;
        }
      }
      user.toChat(`<span class='warning'>You cannot add ${e(G.name)} to ${e(this.name)}!</span>`);
      return true;
    }
    if (W.isTool("screwdriver") && this.state === AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER) {
      user.visibleMessage(`${e(user.name)} finishes the airlock.`, "<span class='notice'>You start finishing the airlock...</span>");
      if (await W.useTool(this, user, 40, 100)) {
        if (this.loc && this.state === AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER) this.finish(user);
      }
      return true;
    }
    return false;
  }

  /** The screwdriver's last step: the airlock is made with the electronics' access */
  finish(user: Mob) {
    const electronics = this.electronics ?? world.spawn<AirlockElectronics>("/obj/item/electronics/airlock", this);
    user.toChat("<span class='notice'>You finish the airlock.</span>");
    const door = world.spawn<Airlock>(this.glass ? this.glassPath() : this.airlockPath(), this.loc, { dir: this.dir });
    door.dir = this.dir;
    door.unresSides = electronics.unresSides;
    door.electronics = electronics;
    door.heatProof = !!this.heatProofFinished;
    door.securityLevel = 0;
    if (electronics.oneAccess) {
      door.reqOneAccess = [...electronics.accesses];
      door.reqAccess = [];
    } else {
      door.reqAccess = [...electronics.accesses];
      door.reqOneAccess = [];
    }
    door.name = this.createdName || this.baseName;
    door.previousAirlock = pathOf(this.previousAssembly) ?? "/obj/structure/door_assembly";
    door.assemblytype = this.type;
    electronics.forceMove(door);
    door.updateIcon();
    log(LogCategory.Game, `${user.userkey} built ${door.name} at ${door.x},${door.y},${door.z}`);
    this.electronics = null;
    this.qdel();
  }

  override updateIconState() {
    this.iconState = "construction";
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (!this.glass) o.push({ icon: this.icon, state: "fill_construction" });
    else o.push({ icon: this.overlaysFile, state: "glass_construction" });
    o.push({ icon: this.overlaysFile, state: `panel_c${this.state + 1}` });
    return o;
  }

  /** update_name() */
  updateName() {
    let name = "";
    if (this.state === AIRLOCK_ASSEMBLY_NEEDS_WIRES) {
      if (this.anchored) name = "secured ";
    } else if (this.state === AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS) name = "wired ";
    else if (this.state === AIRLOCK_ASSEMBLY_NEEDS_SCREWDRIVER) name = "near finished ";
    this.name = `${name}${this.heatProofFinished ? "heat-proofed " : ""}${this.glass ? "window " : ""}${this.baseName} assembly`;
  }

  /** transfer_assembly_vars(): the assembly becomes another kind, keeping its progress */
  transferAssemblyVars(source: DoorAssembly, target: DoorAssembly, previous = false) {
    target.glass = source.glass;
    target.heatProofFinished = source.heatProofFinished;
    target.createdName = source.createdName;
    target.state = source.state;
    target.anchored = source.anchored;
    if (previous) target.previousAssembly = source.type;
    if (this.electronics) {
      target.electronics = source.electronics;
      source.electronics?.forceMove(target);
      source.electronics = null;
    }
    target.updateIcon();
    target.updateName();
    source.qdel();
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const T = this.getTurf();
      if (!disassembled) this.materialAmt = rand(2, 4);
      world.spawn(pathOf(this.materialType) ?? "/obj/item/stack/sheet/metal", T, { amount: this.materialAmt });
      if (this.glass) {
        if (disassembled) world.spawn(this.heatProofFinished ? "/obj/item/stack/sheet/rglass" : "/obj/item/stack/sheet/glass", T);
        else world.spawn("/obj/item/shard", T);
      }
      if (this.mineral) world.spawn(`/obj/item/stack/sheet/mineral/${this.mineral}`, T, { amount: 2 });
    }
    this.qdel();
  }
}

/**
 * airlock/deconstruct(): the airlock goes back to a wired assembly of its kind, keeping its glass, heat-proofing and
 * name; the electronics come out (made from its access if it had none), unless it was emagged.
 */
export function deconstructAirlock(D: Airlock, disassembled: boolean, user: Mob | null) {
  if (!(D.flags1 & NODECONSTRUCT_1)) {
    const A = world.spawn<DoorAssembly>(pathOf(D.assemblytype) ?? "/obj/structure/door_assembly", D.loc);
    A.heatProofFinished = D.heatProof;
    A.anchored = true;
    A.glass = D.glass;
    A.state = AIRLOCK_ASSEMBLY_NEEDS_ELECTRONICS;
    A.createdName = D.name;
    A.previousAssembly = D.previousAirlock;
    A.updateName();
    A.updateIcon();
    if (!disassembled) A.objIntegrity = A.maxIntegrity * 0.5;
    else if (D.emagged) user?.toChat("<span class='warning'>You discard the damaged electronics.</span>");
    else {
      user?.toChat("<span class='notice'>You remove the airlock electronics.</span>");
      let ae = D.electronics as AirlockElectronics | null;
      if (!ae) {
        ae = world.spawn<AirlockElectronics>("/obj/item/electronics/airlock", D.loc);
        if (D.reqOneAccess?.length) {
          ae.oneAccess = 1;
          ae.accesses = [...D.reqOneAccess];
        } else ae.accesses = [...(D.reqAccess ?? [])];
      } else {
        D.electronics = null;
        ae.forceMove(D.loc);
      }
    }
  }
  D.qdel();
}

registerType("/obj/structure/door_assembly", DoorAssembly);
registerType("/obj/item/electronics/airlock", AirlockElectronics);

world.events.on("airlockDeconstruct", (D: Airlock, disassembled: boolean, user: Mob | null) => deconstructAirlock(D, disassembled, user));

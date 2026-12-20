// The camera assembly. Ported from game/machinery/camera/camera_assembly.dm.
//
// Built from a wall frame: weld it to the wall, wire it with two lengths of cable, optionally fit upgrades (plasma for
// EMP shielding, an analyzer for X-ray, a proximity sensor for motion), then screw it shut and name its networks. The
// finished camera keeps the assembly inside it, so taking the camera apart gives it back.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Structure } from "../objects/structures";
import { NODECONSTRUCT_1 } from "./construction";
import { prompts } from "../input";
import { rand } from "../util";

export const STATE_WRENCHED = 1;
export const STATE_WELDED = 2;
export const STATE_WIRED = 3;
export const STATE_FINISHED = 4;

const e = escapeHtml;

/** The parts of a camera the assembly talks to */
interface CameraLike extends Atom {
  assembly: CameraAssembly | null;
  network: string[];
  cTag: string | null;
  removeXRay?(ignoreMalfUpgrades?: boolean): void;
  removeEmpProof?(ignoreMalfUpgrades?: boolean): void;
  removeMotion?(): void;
  takeAssembly?(CA: CameraAssembly): void;
}

/** /obj/structure/camera_assembly */
export class CameraAssembly extends Structure {
  override type = "/obj/structure/camera_assembly";
  override maxIntegrity = 150;
  xrayModule: Item | null = null;
  /** Set while the malf AI's camera upgrade firmware provides X-ray, hidden from user-facing checks */
  malfXrayFirmwareActive = false;
  /** So the malf upgrade comes back once the normal part is removed */
  malfXrayFirmwarePresent = false;
  empModule: Item | null = null;
  malfEmpFirmwareActive = false;
  malfEmpFirmwarePresent = false;
  proxyModule: Item | null = null;
  state = STATE_WRENCHED;
  /** Initialize(mapload, ndir, building) */
  building = false;

  override examine(user: Mob) {
    const l = super.examine(user);
    // Upgrades
    let hasUpgrades = false;
    if (this.empModule) {
      l.push("It has electromagnetic interference shielding installed.");
      hasUpgrades = true;
    } else if (this.state === STATE_WIRED) l.push("<span class='info'>It can be shielded against electromagnetic interference with some <b>plasma</b>.</span>");
    if (this.xrayModule) {
      l.push("It has an X-ray photodiode installed.");
      hasUpgrades = true;
    } else if (this.state === STATE_WIRED) l.push("<span class='info'>It can be upgraded with an X-ray photodiode with an <b>analyzer</b>.</span>");
    if (this.proxyModule) {
      l.push("It has a proximity sensor installed.");
      hasUpgrades = true;
    } else if (this.state === STATE_WIRED) l.push("<span class='info'>It can be upgraded with a <b>proximity sensor</b>.</span>");
    // Construction state
    switch (this.state) {
      case STATE_WRENCHED:
        l.push("<span class='info'>You can secure it in place with a <b>welder</b>, or removed with a <b>wrench</b>.</span>");
        break;
      case STATE_WELDED:
        l.push("<span class='info'>You can add <b>wires</b> to it, or <b>unweld</b> it from the wall.</span>");
        break;
      case STATE_WIRED:
        if (hasUpgrades) l.push("<span class='info'>You can remove the contained upgrades with a <b>crowbar</b>.</span>");
        l.push("<span class='info'>You can complete it with a <b>screwdriver</b>, or <b>unwire</b> it to start removal.</span>");
        break;
    }
    return l;
  }

  override updateIconState() {
    this.iconState = `${this.xrayModule ? "xray" : ""}camera_assembly`;
  }

  /** handle_atom_del(): an upgrade part was deleted */
  override handleAtomDel(A: Atom) {
    const C = this.loc?.isType("/obj/machinery/camera") ? (this.loc as CameraLike) : null;
    if (A === this.xrayModule) {
      this.xrayModule = null;
      this.updateIcon();
      if (this.malfXrayFirmwarePresent) this.malfXrayFirmwareActive = this.malfXrayFirmwarePresent;
      C?.removeXRay?.(this.malfXrayFirmwarePresent);
    } else if (A === this.empModule) {
      this.empModule = null;
      if (this.malfEmpFirmwarePresent) this.malfEmpFirmwareActive = this.malfEmpFirmwarePresent;
      C?.removeEmpProof?.(this.malfEmpFirmwarePresent);
    } else if (A === this.proxyModule) {
      // The original clears emp_module here
      this.empModule = null;
      C?.removeMotion?.();
    }
  }

  override destroy() {
    this.xrayModule?.qdel();
    this.empModule?.qdel();
    this.proxyModule?.qdel();
    this.xrayModule = this.empModule = this.proxyModule = null;
    super.destroy();
  }

  /** drop_upgrade() */
  dropUpgrade(I: Item) {
    I.forceMove(this.getTurf());
    if (I === this.xrayModule) {
      this.xrayModule = null;
      if (this.malfXrayFirmwarePresent) this.malfXrayFirmwareActive = this.malfXrayFirmwarePresent;
      this.updateIcon();
    } else if (I === this.empModule) {
      this.empModule = null;
      if (this.malfEmpFirmwarePresent) this.malfEmpFirmwareActive = this.malfEmpFirmwarePresent;
    } else if (I === this.proxyModule) this.proxyModule = null;
  }

  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    switch (this.state) {
      case STATE_WRENCHED:
        if (W.isTool("welder")) {
          if (await this.weld(W, user)) {
            user.toChat(`<span class='notice'>You weld ${e(this.name)} securely into place.</span>`);
            this.anchored = true;
            this.state = STATE_WELDED;
          }
          return true;
        }
        break;
      case STATE_WELDED:
        if (W.isType("/obj/item/stack/cable_coil")) {
          if ((W as Item & { use(n: number): boolean }).use(2)) {
            user.toChat(`<span class='notice'>You add wires to ${e(this.name)}.</span>`);
            this.state = STATE_WIRED;
          } else user.toChat("<span class='warning'>You need two lengths of cable to wire a camera!</span>");
          return true;
        }
        if (W.isTool("welder")) {
          if (await this.weld(W, user)) {
            user.toChat(`<span class='notice'>You unweld ${e(this.name)} from its place.</span>`);
            this.state = STATE_WRENCHED;
            this.anchored = true;
          }
          return true;
        }
        break;
      case STATE_WIRED:
        // Upgrades
        if (W.isType("/obj/item/stack/sheet/mineral/plasma")) {
          if (this.empModule) {
            user.toChat(`<span class='warning'>${e(this.name)} already contains a ${e(this.empModule.name)}!</span>`);
            return true;
          }
          // Only one sheet, not the whole stack
          if (!(await W.useTool(this, user, 0, 0, 1))) return true;
          this.empModule = world.spawn<Item>("/obj/item/stack/sheet/mineral/plasma", null);
          this.empModule.loc = this;
          // The malf AI's firmware is incompatible with the new part
          if (this.malfXrayFirmwareActive) this.malfXrayFirmwareActive = false;
          user.toChat(`<span class='notice'>You attach ${e(W.name)} into ${e(this.name)}'s inner circuits.</span>`);
          return true;
        }
        if (W.isType("/obj/item/analyzer")) {
          if (this.xrayModule) {
            user.toChat(`<span class='warning'>${e(this.name)} already contains a ${e(this.xrayModule.name)}!</span>`);
            return true;
          }
          if (!user.transferItemTo(W, this)) return true;
          user.toChat(`<span class='notice'>You attach ${e(W.name)} into ${e(this.name)}'s inner circuits.</span>`);
          this.xrayModule = W;
          if (this.malfXrayFirmwareActive) this.malfXrayFirmwareActive = false;
          this.updateIcon();
          return true;
        }
        if (W.isType("/obj/item/assembly/prox_sensor")) {
          if (this.proxyModule) {
            user.toChat(`<span class='warning'>${e(this.name)} already contains a ${e(this.proxyModule.name)}!</span>`);
            return true;
          }
          if (!user.transferItemTo(W, this)) return true;
          user.toChat(`<span class='notice'>You attach ${e(W.name)} into ${e(this.name)}'s inner circuits.</span>`);
          this.proxyModule = W;
          return true;
        }
        break;
    }
    return super.attackBy(W, user, params);
  }

  /** crowbar_act(): take an upgrade back out */
  override async crowbarAct(user: Mob, tool: Item) {
    if (this.state !== STATE_WIRED) return false;
    const droppable = [this.xrayModule, this.empModule, this.proxyModule].filter((x): x is Item => !!x);
    if (!droppable.length) return true;
    const names = droppable.map((d, i) => `${i + 1}. ${d.name}`);
    const choice = await prompts.choose(user, "Select a part to remove:", names);
    const picked = choice ? droppable[names.indexOf(choice)] : null;
    if (!picked || user.incapacitated() || !user.adjacent(this)) return true;
    user.toChat(`<span class='notice'>You remove ${e(picked.name)} from ${e(this.name)}.</span>`);
    this.dropUpgrade(picked);
    tool.playToolSound(this);
    return true;
  }

  /** screwdriver_act(): finish the camera and name its networks */
  override async screwdriverAct(user: Mob, tool: Item) {
    if (this.state !== STATE_WIRED) return false;
    tool.playToolSound(this);
    const input = (await prompts.text(user, "Set Network", "Which networks would you like to connect this camera to? Separate networks with a comma. No Spaces!\nFor example: SS13,Security,Secret ", 100))?.replace(/[<>]/g, "").trim();
    if (!input) {
      user.toChat("<span class='warning'>No input found, please hang up and try your call again!</span>");
      return true;
    }
    const tempnetwork = input.split(",").filter((s) => s.length).map((s) => s.toLowerCase());
    if (tempnetwork.length < 1) {
      user.toChat("<span class='warning'>No network found, please hang up and try your call again!</span>");
      return true;
    }
    this.state = STATE_FINISHED;
    const T = this.getTurf();
    const C = world.spawn<CameraLike>("/obj/machinery/camera", T);
    this.forceMove(C);
    C.takeAssembly?.(this);
    C.assembly = this;
    C.dir = this.dir;
    C.network = tempnetwork;
    C.cTag = `${T?.area.name ?? "Unknown"} (${rand(1, 999)})`;
    return true;
  }

  /** wirecutter_act(): take the wires back out */
  override wirecutterAct(user: Mob, I: Item) {
    if (this.state !== STATE_WIRED) return false;
    const coil = world.spawn<Item & { amount: number; updateIcon(): void }>("/obj/item/stack/cable_coil", this.getTurf());
    coil.amount = 2;
    coil.updateIcon();
    I.playToolSound(this);
    user.toChat("<span class='notice'>You cut the wires from the circuits.</span>");
    this.state = STATE_WELDED;
    return true;
  }

  /** wrench_act(): take it off the wall, upgrades and all */
  override wrenchAct(user: Mob, I: Item) {
    if (this.state !== STATE_WRENCHED) return false;
    I.playToolSound(this);
    user.toChat(`<span class='notice'>You detach ${e(this.name)} from its place.</span>`);
    world.spawn("/obj/item/wallframe/camera", this.getTurf());
    if (this.xrayModule) this.dropUpgrade(this.xrayModule);
    if (this.empModule) this.dropUpgrade(this.empModule);
    if (this.proxyModule) this.dropUpgrade(this.proxyModule);
    this.qdel();
    return true;
  }

  /** weld(): three units of fuel */
  async weld(W: Item, user: Mob) {
    if (!W.toolStartCheck(user, 3)) return false;
    user.toChat(`<span class='notice'>You start to weld ${e(this.name)}...</span>`);
    return W.useTool(this, user, 2000, 50, 3);
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.getTurf());
    this.qdel();
  }
}

registerType("/obj/structure/camera_assembly", CameraAssembly);

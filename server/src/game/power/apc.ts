// The Area Power Controller. Ported from modules/power/apc.dm and datums/wires/apc.dm.
//
// One APC per area. It draws from the grid through the terminal under it, runs the area's three power channels
// (equipment, lighting, environment; each off, on, or automatic) and keeps a cell charged for when the grid can't
// cover the area. As the cell runs down, automatic channels switch off in turn: equipment below 30%, lighting below
// 15%, everything when it is empty. The cover can be opened to change the cell, and the APC is built from a wall
// frame, a power control board and ten lengths of cable.
import type { Rcd } from "../items/rcd";
import { RCD_UPGRADE_SIMPLE_CIRCUITS, type RcdVals } from "../rcd_defines";
import { TimerFlag, type TimerId } from "../../engine/datum";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import type { Atom } from "../../engine/atom";
import { POWER_EQUIP, POWER_LIGHT, POWER_ENVIRON, POWER_STATIC_EQUIP, POWER_STATIC_LIGHT, POWER_STATIC_ENVIRON } from "../../engine/area";
import { escapeHtml } from "../../engine/atom";
import { EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { BROKEN, MAINT, Machinery, NOPOWER } from "../machinery/machinery";
import { NODECONSTRUCT_1 } from "../machinery/construction";
import { PowerMachine, Terminal, CableCoil, getCableNode, electrocuteMob, displayPower, CELLRATE, CHARGELEVEL } from "./power";
import { Cell } from "./cell";
import { Wires, WIRE_POWER1, WIRE_POWER2, WIRE_IDSCAN, WIRE_AI, isWireTool } from "../wires";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { doSparks } from "../effects/effects";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { prob, clamp } from "../util";
import { distance } from "../../engine/movable";
import type { Silicon } from "../mobs/silicon";

// update_state
const UPSTATE_CELL_IN = 1 << 0;
const UPSTATE_OPENED1 = 1 << 1;
const UPSTATE_OPENED2 = 1 << 2;
const UPSTATE_MAINT = 1 << 3;
const UPSTATE_BROKE = 1 << 4;
const UPSTATE_BLUESCREEN = 1 << 5;
const UPSTATE_WIREEXP = 1 << 6;
const UPSTATE_ALLGOOD = 1 << 7;
const APC_RESET_EMP = "emp";
// update_overlay
const APC_UPOVERLAY_CHARGEING0 = 1 << 0;
const APC_UPOVERLAY_CHARGEING1 = 1 << 1;
const APC_UPOVERLAY_CHARGEING2 = 1 << 2;
const APC_UPOVERLAY_EQUIPMENT0 = 1 << 3;
const APC_UPOVERLAY_EQUIPMENT1 = 1 << 4;
const APC_UPOVERLAY_EQUIPMENT2 = 1 << 5;
const APC_UPOVERLAY_LIGHTING0 = 1 << 6;
const APC_UPOVERLAY_LIGHTING1 = 1 << 7;
const APC_UPOVERLAY_LIGHTING2 = 1 << 8;
const APC_UPOVERLAY_ENVIRON0 = 1 << 9;
const APC_UPOVERLAY_ENVIRON1 = 1 << 10;
const APC_UPOVERLAY_ENVIRON2 = 1 << 11;
const APC_UPOVERLAY_LOCKED = 1 << 12;
const APC_UPOVERLAY_OPERATING = 1 << 13;

export const APC_ELECTRONICS_MISSING = 0;
/** Installed but not secured */
export const APC_ELECTRONICS_INSTALLED = 1;
/** Installed and secured */
export const APC_ELECTRONICS_SECURED = 2;

export const APC_COVER_CLOSED = 0;
export const APC_COVER_OPENED = 1;
export const APC_COVER_REMOVED = 2;

export const APC_NOT_CHARGING = 0;
export const APC_CHARGING = 1;
export const APC_FULLY_CHARGED = 2;

const LIGHT_COLOR_RED = "#FA8282";
const LIGHT_COLOR_GREEN = "#64C864";
const LIGHT_COLOR_BLUE = "#6496FA";
const ABOVE_LIGHTING_PLANE = 16;

/** GLOB.apcs_list */
export const apcsList = new Set<Apc>();

/** The parts of an AI the APC deals with. The malfunction module and the AI fill these in */
export interface MalfAI extends Mob {
  malfPicker?: { processingTime: number } | null;
  parent?: MalfAI | null;
  shunted?: boolean;
  canShunt?: boolean;
  malfhacking?: TimerId | null;
  malfhack?: Apc | null;
  connectedRobots?: Set<Mob> | Mob[];
  laws?: unknown;
  malfhacked?(apc: Apc): void;
  cancelCamera?(): void;
  throwAlert?(id: string, type: string): { target?: Atom } | null;
}

/** /datum/wires/apc */
export class ApcWires extends Wires {
  override holderType = "/obj/machinery/power/apc";
  override properName = "APC";
  constructor(public A: Apc) {
    super(A, [WIRE_POWER1, WIRE_POWER2, WIRE_IDSCAN, WIRE_AI]);
    this.addDuds(6);
    this.setup();
  }
  override interactable() {
    return this.A.panelOpen && !this.A.opened;
  }
  override getStatus() {
    const A = this.A;
    return [`The interface light is ${A.locked ? "red" : "green"}.`, `The short indicator is ${A.shorted ? "lit" : "off"}.`, `The AI connection light is ${!A.aidisabled ? "on" : "off"}.`];
  }
  override onPulse(wire: string) {
    const A = this.A;
    switch (wire) {
      case WIRE_POWER1:
      case WIRE_POWER2:
        // Short for a long while
        if (!A.shorted) {
          A.shorted = 1;
          A.addTimer(() => A.reset(wire), 1200);
        }
        break;
      case WIRE_IDSCAN:
        // Unlock for a little while
        A.locked = false;
        A.addTimer(() => A.reset(wire), 300);
        break;
      case WIRE_AI:
        // Disable AI control for a very short time
        if (!A.aidisabled) {
          A.aidisabled = 1;
          A.addTimer(() => A.reset(wire), 10);
        }
        break;
    }
  }
  override onCut(wire: string, mend: boolean, user: Mob | null) {
    const A = this.A;
    switch (wire) {
      case WIRE_POWER1:
      case WIRE_POWER2:
        // Short out
        if (mend && !this.isCut(WIRE_POWER1) && !this.isCut(WIRE_POWER2)) {
          A.shorted = 0;
          if (user) A.shock(user, 50);
        } else {
          A.shorted = 1;
          if (user) A.shock(user, 50);
        }
        break;
      case WIRE_AI:
        // Disable AI control
        A.aidisabled = mend ? 0 : 1;
        break;
    }
  }
}

/** /obj/machinery/power/apc */
export class Apc extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/apc";
  override usePower = 0;
  override maxIntegrity = 200;
  override integrityFailure = 50;
  lonRange = 1.5;
  area: Area | null = null;
  areastring: string | null = null;
  cell: Cell | null = null;
  /** Initial cell charge, in percent */
  startCharge = 90;
  /** The cell the APC starts with. It sets the charge rates and capacity */
  cellType: string | null = "/obj/item/stock_parts/cell/upgraded";
  opened = APC_COVER_CLOSED;
  shorted = 0;
  lighting = 3;
  equipment = 3;
  environ = 3;
  operating = true;
  charging = APC_NOT_CHARGING;
  chargemode = 1;
  chargecount = 0;
  locked = true;
  coverlocked = true;
  aidisabled = 0;
  tdir = 0;
  terminal: Terminal | null = null;
  lastusedLight = 0;
  lastusedEquip = 0;
  lastusedEnviron = 0;
  lastusedTotal = 0;
  mainStatus = 0;
  malfhack = 0;
  malfai: MalfAI | null = null;
  hasElectronics = APC_ELECTRONICS_MISSING;
  /** Used by the Blackout malf module */
  overload = 1;
  /** How many times it has been hit, used for aliens */
  beenhit = 0;
  occupier: MalfAI | null = null;
  /** Is an AI being transferred out of us? */
  transferInProgress = false;
  /** A clockwork integration cog siphoning power */
  integrationCog: Item | null = null;
  longtermpower = 10;
  autoName = false;
  failureTimer = 0;
  forceUpdate = 0;
  emergencyLights = false;
  nightshiftLights = false;
  lastNightshiftSwitch = 0;
  updateState = -1;
  updateOverlay = -1;
  iconUpdateNeeded = false;
  /** The power flow control console that has this APC open remotely */
  remoteControl: { operator: Mob | null; destroyed?: boolean; canInteract?(user: Mob): boolean } | null = null;
  wires: ApcWires | null = null;
  /** New(loc, ndir, building): built from a wall frame rather than mapped */
  building = false;

  uiKind = "apc";
  uiSize: [number, number] = [535, 515];

  getCell() {
    return this.cell;
  }

  /** connect_to_network(): the APC doesn't connect directly; it goes through its terminal */
  override connectToNetwork() {
    if (this.terminal) this.terminal.connectToNetwork();
    return false;
  }

  override initialize() {
    // New(): an APC starts with engineering access and its armour, offset into the wall it faces
    const reqAccessUnset = !this.reqAccess || !this.reqAccess.length;
    if (reqAccessUnset) this.reqAccess = [ACCESS.engine_equip];
    if (!this.armor) this.armor = { melee: 20, bullet: 20, laser: 10, energy: 100, bomb: 30, bio: 100, rad: 100, fire: 90, acid: 50 };
    // The typetree sets powernet to 0 so that APCs aren't found as powernet nodes
    this.powernet = null;
    super.initialize();
    apcsList.add(this);
    this.wires = new ApcWires(this);
    this.tdir = this.dir;
    this.dir = 2;
    switch (this.tdir) {
      case 1:
        this.pixelY = 23;
        break;
      case 2:
        this.pixelY = -23;
        break;
      case 4:
        this.pixelX = 24;
        break;
      case 8:
        this.pixelX = -25;
        break;
    }
    if (this.building) {
      this.area = this.getTurf()?.area ?? null;
      this.opened = APC_COVER_OPENED;
      this.operating = false;
      this.name = `${this.area?.name ?? "Unknown"} APC`;
      this.stat |= MAINT;
      this.updateIcon();
      this.addTimer(() => this.update(), 5);
      if (this.area) this.area.apc = this;
      return;
    }
    // Initialize(mapload): mapped APCs start secured, with a cell and a terminal
    if (!world.mapload) return;
    this.hasElectronics = APC_ELECTRONICS_SECURED;
    if (this.cellType) {
      this.cell = world.spawn<Cell>(this.cellType, null);
      this.cell.loc = this;
      this.cell.charge = (this.startCharge * this.cell.maxcharge) / 100;
    }
    const A = this.getTurf()?.area ?? null;
    if (this.areastring) {
      this.area = world.areas.get(this.areastring) ?? A;
    } else this.area = A;
    if (this.area) this.area.apc = this;
    if (this.autoName) this.name = `${this.area?.name ?? "Unknown"} APC`;
    this.updateIcon();
    this.makeTerminal();
    this.addTimer(() => this.update(), 5);
  }

  override destroy() {
    apcsList.delete(this);
    if (this.malfai && this.operating && this.malfai.malfPicker) this.malfai.malfPicker.processingTime = clamp(this.malfai.malfPicker.processingTime - 10, 0, 1000);
    if (this.area) {
      this.area.powerLight = false;
      this.area.powerEquip = false;
      this.area.powerEnviron = false;
      this.area.powerChange();
      if (this.area.apc === this) this.area.apc = null;
    }
    if (this.occupier) this.malfvacate(true);
    this.wires?.destroy();
    this.wires = null;
    if (this.cell) {
      this.cell.qdel();
      this.cell = null;
    }
    if (this.terminal) this.disconnectTerminal();
    super.destroy();
  }

  /** handle_atom_del(): the cell was deleted from inside us */
  override handleAtomDel(A: Atom) {
    if (A === this.cell) {
      this.cell = null;
      this.updateIcon();
      updateUIs(this);
    }
  }

  /** make_terminal(): a terminal on our turf, which the wires attach to */
  makeTerminal() {
    this.terminal = world.spawn<Terminal>("/obj/machinery/power/terminal", this.getTurf());
    this.terminal.dir = this.tdir;
    this.terminal.master = this;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & BROKEN) return l;
    if (this.opened) {
      if (this.hasElectronics && this.terminal) l.push(`The cover is ${this.opened === APC_COVER_REMOVED ? "removed" : "open"} and the power cell is ${this.cell ? "installed" : "missing"}.`);
      else l.push(`It's ${!this.terminal ? "not" : ""} wired up.\nThe electronics are${!this.hasElectronics ? "n't" : ""} installed.`);
      if (user.adjacent(this) && this.integrationCog) l.push(`<span class='warning'>${escapeHtml(this.name)}'s innards have been replaced by strange brass machinery!</span>`);
    } else {
      if (this.stat & MAINT) l.push("The cover is closed. Something is wrong with it. It doesn't work.");
      else if (this.malfhack) l.push("The cover is broken. It may be hard to force it open.");
      else l.push("The cover is closed.");
    }
    if (this.integrationCog && isServantOfRatvar(user)) l.push("<span class='brass'>There is an integration cog installed!</span>");
    l.push(`<span class='notice'>Alt-Click the APC to ${this.locked ? "unlock" : "lock"} the interface.</span>`);
    if (user.isType("/mob/living/silicon")) l.push(`<span class='notice'>Ctrl-Click the APC to switch the breaker ${this.operating ? "off" : "on"}.</span>`);
    return l;
  }

  // ---- icon ----

  /** update_icon(): the base state, the indicator overlays and the screen's glow */
  override updateIcon() {
    const update = this.checkUpdates();
    if (!update) {
      this.iconUpdateNeeded = false;
      return;
    }
    if (update & 1) {
      const s = this.updateState;
      if (s & UPSTATE_ALLGOOD) this.iconState = "apc0";
      else if (s & (UPSTATE_OPENED1 | UPSTATE_OPENED2)) {
        const basestate = `apc${this.cell ? "2" : "1"}`;
        if (s & UPSTATE_OPENED1) this.iconState = s & (UPSTATE_MAINT | UPSTATE_BROKE) ? "apcmaint" : basestate;
        else if (s & UPSTATE_OPENED2) this.iconState = s & UPSTATE_BROKE || this.malfhack ? `${basestate}-b-nocover` : `${basestate}-nocover`;
      } else if (s & UPSTATE_BROKE) this.iconState = "apc-b";
      else if (s & UPSTATE_BLUESCREEN) this.iconState = "apcemag";
      else if (s & UPSTATE_WIREEXP) this.iconState = "apcewires";
      else if (s & UPSTATE_MAINT) this.iconState = "apc0";
    }
    super.updateIcon();
    // And separately, the lighting
    if (this.updateState & UPSTATE_ALLGOOD) {
      this.lightColor = this.charging === APC_NOT_CHARGING ? LIGHT_COLOR_RED : this.charging === APC_CHARGING ? LIGHT_COLOR_BLUE : LIGHT_COLOR_GREEN;
      this.lightRange = this.lonRange;
    } else if (this.updateState & UPSTATE_BLUESCREEN) {
      this.lightColor = LIGHT_COLOR_BLUE;
      this.lightRange = this.lonRange;
    } else this.lightRange = 0;
    this.iconUpdateNeeded = false;
  }

  override updateIconState() {}

  override buildOverlays(): Overlay[] {
    if (!(this.updateState & UPSTATE_ALLGOOD) || this.stat & (BROKEN | MAINT)) return [];
    const o: Overlay[] = [
      { icon: this.icon, state: `apcox-${this.locked ? 1 : 0}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE },
      { icon: this.icon, state: `apco3-${this.charging}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE },
    ];
    if (this.operating) {
      o.push({ icon: this.icon, state: `apco0-${this.equipment}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
      o.push({ icon: this.icon, state: `apco1-${this.lighting}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
      o.push({ icon: this.icon, state: `apco2-${this.environ}`, layer: 0.1, plane: ABOVE_LIGHTING_PLANE });
    }
    return o;
  }

  /** check_updates(): 0 if nothing changed, 1 if the icon state needs updating, 2 if the overlays do, 3 for both */
  checkUpdates() {
    const lastUpdateState = this.updateState;
    const lastUpdateOverlay = this.updateOverlay;
    let state = 0;
    let overlay = 0;
    if (this.cell) state |= UPSTATE_CELL_IN;
    if (this.stat & BROKEN) state |= UPSTATE_BROKE;
    if (this.stat & MAINT) state |= UPSTATE_MAINT;
    if (this.opened) {
      if (this.opened === APC_COVER_OPENED) state |= UPSTATE_OPENED1;
      if (this.opened === APC_COVER_REMOVED) state |= UPSTATE_OPENED2;
    } else if (this.objFlags & EMAGGED || this.malfai) state |= UPSTATE_BLUESCREEN;
    else if (this.panelOpen) state |= UPSTATE_WIREEXP;
    if (state <= 1) state |= UPSTATE_ALLGOOD;
    if (this.operating) overlay |= APC_UPOVERLAY_OPERATING;
    if (state & UPSTATE_ALLGOOD) {
      if (this.locked) overlay |= APC_UPOVERLAY_LOCKED;
      overlay |= [APC_UPOVERLAY_CHARGEING0, APC_UPOVERLAY_CHARGEING1, APC_UPOVERLAY_CHARGEING2][this.charging] ?? 0;
      overlay |= [APC_UPOVERLAY_EQUIPMENT0, APC_UPOVERLAY_EQUIPMENT1, APC_UPOVERLAY_EQUIPMENT2][this.equipment] ?? 0;
      overlay |= [APC_UPOVERLAY_LIGHTING0, APC_UPOVERLAY_LIGHTING1, APC_UPOVERLAY_LIGHTING2][this.lighting] ?? 0;
      overlay |= [APC_UPOVERLAY_ENVIRON0, APC_UPOVERLAY_ENVIRON1, APC_UPOVERLAY_ENVIRON2][this.environ] ?? 0;
    }
    this.updateState = state;
    this.updateOverlay = overlay;
    let results = 0;
    if (lastUpdateState === state && lastUpdateOverlay === overlay) return 0;
    if (lastUpdateState !== state) results += 1;
    if (lastUpdateOverlay !== overlay) results += 2;
    return results;
  }

  /** queue_icon_update(): used in process() so that the icon isn't updated too often */
  queueIconUpdate() {
    this.iconUpdateNeeded = true;
  }

  // ---- tools ----

  override crowbarAct(user: Mob, W: Item): boolean | Promise<boolean> {
    if (this.opened) {
      if (this.hasElectronics === APC_ELECTRONICS_INSTALLED) {
        if (this.terminal) {
          user.toChat("<span class='warning'>Disconnect the wires first!</span>");
          return true;
        }
        W.playToolSound(this);
        user.toChat("<span class='notice'>You attempt to remove the power control board...</span>");
        return (async () => {
          if (!(await W.useTool(this, user, 50))) return true;
          if (this.hasElectronics !== APC_ELECTRONICS_INSTALLED) return true;
          this.hasElectronics = APC_ELECTRONICS_MISSING;
          if (this.stat & BROKEN) {
            user.visibleMessage(`${escapeHtml(user.name)} has broken the power control board inside ${escapeHtml(this.name)}!`, "<span class='notice'>You break the charred power control board and remove the remains.</span>", "<span class='italics'>You hear a crack.</span>");
          } else if (this.objFlags & EMAGGED) {
            this.objFlags &= ~EMAGGED;
            user.visibleMessage(`${escapeHtml(user.name)} has discarded an emagged power control board from ${escapeHtml(this.name)}!`, "<span class='notice'>You discard the emagged power control board.</span>");
          } else if (this.malfhack) {
            user.visibleMessage(`${escapeHtml(user.name)} has discarded a strangely programmed power control board from ${escapeHtml(this.name)}!`, "<span class='notice'>You discard the strangely programmed board.</span>");
            this.malfai = null;
            this.malfhack = 0;
          } else {
            user.visibleMessage(`${escapeHtml(user.name)} has removed the power control board from ${escapeHtml(this.name)}!`, "<span class='notice'>You remove the power control board.</span>");
            world.spawn("/obj/item/electronics/apc", this.getTurf());
          }
          return true;
        })();
      } else if (this.integrationCog) {
        user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts prying ${escapeHtml(this.integrationCog.name)} from ${escapeHtml(this.name)}...</span>`, `<span class='notice'>You painstakingly start tearing ${escapeHtml(this.integrationCog.name)} out of ${escapeHtml(this.name)}'s guts...</span>`);
        W.playToolSound(this);
        return (async () => {
          if (await W.useTool(this, user, 100)) {
            user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} destroys ${escapeHtml(this.integrationCog?.name ?? "the cog")} in ${escapeHtml(this.name)}!</span>`, `<span class='notice'>${escapeHtml(this.integrationCog?.name ?? "The cog")} comes free with a clank and snaps in two as the machinery returns to normal!</span>`);
            this.playSound("sound/items/deconstruct.ogg", 50, true);
            this.integrationCog?.qdel();
            this.integrationCog = null;
          }
          return true;
        })();
      } else if (this.opened !== APC_COVER_REMOVED) {
        this.opened = APC_COVER_CLOSED;
        // Closing the cover relocks it
        this.coverlocked = true;
        this.updateIcon();
        return true;
      }
    } else if (!(this.stat & BROKEN)) {
      if (this.coverlocked && !(this.stat & MAINT)) user.toChat("<span class='warning'>The cover is locked and cannot be opened!</span>");
      else if (this.panelOpen) user.toChat("<span class='warning'>Exposed wires prevents you from opening it!</span>");
      else {
        this.opened = APC_COVER_OPENED;
        this.updateIcon();
      }
    }
    return true;
  }

  override screwdriverAct(user: Mob, W: Item): boolean {
    if (this.opened) {
      if (this.cell) {
        user.visibleMessage(`${escapeHtml(user.name)} removes ${escapeHtml(this.cell.name)} from ${escapeHtml(this.name)}!`, `<span class='notice'>You remove ${escapeHtml(this.cell.name)}.</span>`);
        this.cell.forceMove(user.getTurf());
        this.cell.updateIcon();
        this.cell = null;
        this.charging = APC_NOT_CHARGING;
        this.updateIcon();
        return true;
      }
      switch (this.hasElectronics) {
        case APC_ELECTRONICS_INSTALLED:
          this.hasElectronics = APC_ELECTRONICS_SECURED;
          this.stat &= ~MAINT;
          W.playToolSound(this);
          user.toChat("<span class='notice'>You screw the circuit electronics into place.</span>");
          break;
        case APC_ELECTRONICS_SECURED:
          this.hasElectronics = APC_ELECTRONICS_INSTALLED;
          this.stat |= MAINT;
          W.playToolSound(this);
          user.toChat("<span class='notice'>You unfasten the electronics.</span>");
          break;
        default:
          user.toChat("<span class='warning'>There is nothing to secure!</span>");
          return true;
      }
      this.updateIcon();
    } else if (this.objFlags & EMAGGED) {
      user.toChat("<span class='warning'>The interface is broken!</span>");
    } else {
      this.panelOpen = !this.panelOpen;
      user.toChat(`The wires have been ${this.panelOpen ? "exposed" : "unexposed"}`);
      this.updateIcon();
    }
    return true;
  }

  override wirecutterAct(user: Mob, W: Item) {
    if (this.terminal && this.opened) {
      void this.terminal.dismantle(user, W);
      return true;
    }
    return false;
  }

  override async welderAct(user: Mob, W: Item) {
    if (!(this.opened && !this.hasElectronics && !this.terminal)) return false;
    if (!W.toolStartCheck(user, 3)) return true;
    user.visibleMessage(`${escapeHtml(user.name)} welds ${escapeHtml(this.name)}.`, "<span class='notice'>You start welding the APC frame...</span>", "<span class='italics'>You hear welding.</span>");
    if (await W.useTool(this, user, 50, 50, 3)) {
      if (this.stat & BROKEN || this.opened === APC_COVER_REMOVED) {
        world.spawn("/obj/item/stack/sheet/metal", this.getTurf());
        user.visibleMessage(`${escapeHtml(user.name)} has cut ${escapeHtml(this.name)} apart with ${escapeHtml(W.name)}.`, "<span class='notice'>You disassembled the broken APC frame.</span>");
      } else {
        world.spawn("/obj/item/wallframe/apc", this.getTurf());
        user.visibleMessage(`${escapeHtml(user.name)} has cut ${escapeHtml(this.name)} from the wall with ${escapeHtml(W.name)}.`, "<span class='notice'>You cut the APC frame from the wall.</span>");
      }
      this.qdel();
    }
    return true;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (user.isType("/mob/living/silicon") && !user.adjacent(this)) return this.attackHand(user);
    if (W instanceof Cell && this.opened) {
      if (this.cell) {
        user.toChat("<span class='warning'>There is a power cell already installed!</span>");
        return true;
      }
      if (this.stat & MAINT) {
        user.toChat("<span class='warning'>There is no connector for your power cell!</span>");
        return true;
      }
      if (!user.transferItemTo(W, this)) return true;
      this.cell = W;
      user.visibleMessage(`${escapeHtml(user.name)} has inserted the power cell to ${escapeHtml(this.name)}!`, "<span class='notice'>You insert the power cell.</span>");
      this.chargecount = 0;
      this.updateIcon();
      return true;
    }
    if ((W as Item & { getId?(): unknown }).getId?.()) {
      this.togglelock(user);
      return true;
    }
    if (W instanceof CableCoil && this.opened) return this.wireFrame(W, user);
    if (W.isType("/obj/item/electronics/apc") && this.opened) return this.insertBoard(W, user);
    if (W.isType("/obj/item/electroadaptive_pseudocircuit") && this.opened) return this.pseudocircuit(W, user);
    if (W.isType("/obj/item/wallframe/apc") && this.opened) return this.repairFrame(W, user);
    if (W.isType("/obj/item/clockwork/integration_cog") && isServantOfRatvar(user)) return this.installCog(W, user);
    if (this.panelOpen && !this.opened && isWireTool(W)) {
      this.wires?.interact(user);
      return true;
    }
    return super.attackBy(W, user, params);
  }

  private async wireFrame(C: CableCoil, user: Mob) {
    const hostTurf = this.getTurf();
    if (!hostTurf) return true;
    if (hostTurf.intact) {
      user.toChat("<span class='warning'>You must remove the floor plating in front of the APC first!</span>");
      return true;
    }
    if (this.terminal) {
      user.toChat("<span class='warning'>This APC is already wired!</span>");
      return true;
    }
    if (!this.hasElectronics) {
      user.toChat("<span class='warning'>There is nothing to wire!</span>");
      return true;
    }
    if (C.amount < 10) {
      user.toChat("<span class='warning'>You need ten lengths of cable for APC!</span>");
      return true;
    }
    user.visibleMessage(`${escapeHtml(user.name)} adds cables to the APC frame.`, "<span class='notice'>You start adding cables to the APC frame...</span>");
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    if (!(await user.doAfter(20, this))) return true;
    if (C.destroyed || C.amount < 10) return true;
    if (C.amount >= 10 && !this.terminal && this.opened && this.hasElectronics) {
      const N = getCableNode(hostTurf as Turf);
      if (prob(50) && electrocuteMob(user, N, N ?? this, 1, true)) {
        doSparks(5, true, this);
        return true;
      }
      C.use(10);
      user.toChat("<span class='notice'>You add cables to the APC frame.</span>");
      this.makeTerminal();
      this.terminal!.connectToNetwork();
    }
    return true;
  }

  private async insertBoard(W: Item, user: Mob) {
    if (this.hasElectronics) {
      user.toChat(`<span class='warning'>There is already a board inside the ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    if (this.stat & BROKEN) {
      user.toChat("<span class='warning'>You cannot put the board inside, the frame is damaged!</span>");
      return true;
    }
    user.visibleMessage(`${escapeHtml(user.name)} inserts the power control board into ${escapeHtml(this.name)}.`, "<span class='notice'>You start to insert the power control board into the frame...</span>");
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    if (await user.doAfter(10, this)) {
      if (!this.hasElectronics) {
        this.hasElectronics = APC_ELECTRONICS_INSTALLED;
        this.locked = false;
        user.toChat("<span class='notice'>You place the power control board inside the frame.</span>");
        W.qdel();
      }
    }
    return true;
  }

  private async pseudocircuit(W: Item, user: Mob) {
    const P = W as Item & { adaptCircuit?(user: Mob, cost: number): boolean };
    if (!this.hasElectronics) {
      if (this.stat & BROKEN) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s frame is too damaged to support a circuit.</span>`);
        return true;
      }
      if (!P.adaptCircuit?.(user, 50)) return true;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a circuit and places it into ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You adapt a power control board and click it into place in ${escapeHtml(this.name)}'s guts.</span>`);
      this.hasElectronics = APC_ELECTRONICS_INSTALLED;
      this.locked = false;
    } else if (!this.cell) {
      if (this.stat & MAINT) {
        user.toChat("<span class='warning'>There's no connector for a power cell.</span>");
        return true;
      }
      if (!P.adaptCircuit?.(user, 500)) return true;
      this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/crap/empty", null);
      this.cell.loc = this;
      this.chargecount = 0;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a weak power cell and places it into ${escapeHtml(this.name)}.</span>`, `<span class='warning'>Your ${escapeHtml(P.name)} whirrs with strain as you create a weak power cell and place it into ${escapeHtml(this.name)}!</span>`);
      this.updateIcon();
    } else user.toChat(`<span class='warning'>${escapeHtml(this.name)} has both electronics and a cell.</span>`);
    return true;
  }

  private async repairFrame(W: Item, user: Mob) {
    // There is nothing to repair
    if (!(this.stat & BROKEN || this.opened === APC_COVER_REMOVED || this.objIntegrity < this.maxIntegrity)) {
      user.toChat("<span class='warning'>You found no reason for repairing this APC</span>");
      return true;
    }
    // The cover is the only thing broken: no need to remove the electronics to replace it
    if (!(this.stat & BROKEN) && this.opened === APC_COVER_REMOVED) {
      user.visibleMessage(`${escapeHtml(user.name)} replaces missing APC's cover.`, "<span class='notice'>You begin to replace APC's cover...</span>");
      if (await user.doAfter(20, this)) {
        user.toChat("<span class='notice'>You replace missing APC's cover.</span>");
        W.qdel();
        this.opened = APC_COVER_OPENED;
        this.updateIcon();
      }
      return true;
    }
    if (this.hasElectronics) {
      user.toChat("<span class='warning'>You cannot repair this APC until you remove the electronics still inside!</span>");
      return true;
    }
    user.visibleMessage(`${escapeHtml(user.name)} replaces the damaged APC frame with a new one.`, "<span class='notice'>You begin to replace the damaged APC frame...</span>");
    if (await user.doAfter(50, this)) {
      user.toChat("<span class='notice'>You replace the damaged APC frame with a new one.</span>");
      W.qdel();
      this.stat &= ~BROKEN;
      this.objIntegrity = this.maxIntegrity;
      if (this.opened === APC_COVER_REMOVED) this.opened = APC_COVER_OPENED;
      this.updateIcon();
    }
    return true;
  }

  private async installCog(W: Item, user: Mob) {
    if (this.integrationCog) {
      user.toChat("<span class='warning'>This APC already has a cog.</span>");
      return true;
    }
    if (!this.opened) {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} slices ${escapeHtml(this.name)}'s cover lock, and it swings wide open!</span>`, `<span class='alloy'>You slice ${escapeHtml(this.name)}'s cover lock apart with ${escapeHtml(W.name)}, and the cover swings open.</span>`);
      this.opened = APC_COVER_OPENED;
      this.updateIcon();
      return true;
    }
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} presses ${escapeHtml(W.name)} into ${escapeHtml(this.name)}!</span>`, `<span class='alloy'>You hold ${escapeHtml(W.name)} in place within ${escapeHtml(this.name)}, and it slowly begins to warm up...</span>`);
    this.playSound("sound/machines/click.ogg", 50, true);
    if (!(await user.doAfter(70, this))) return true;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} installs ${escapeHtml(W.name)} in ${escapeHtml(this.name)}!</span>`, "<span class='alloy'>Replicant alloy rapidly covers the APC's innards, replacing the machinery.</span><br><span class='brass'>This APC will now passively provide power for the cult!</span>");
    user.playSound("sound/machines/clockcult/integration_cog_install.ogg", 50, true);
    if (!user.transferItemTo(W, this)) return true;
    this.integrationCog = W;
    world.events.emit("integrationCogInstalled", W, this);
    this.playSound("sound/machines/clockcult/steam_whoosh.ogg", 50, false);
    this.opened = APC_COVER_CLOSED;
    this.locked = false;
    this.updateIcon();
    return true;
  }

  /** rcd_vals(): an RCD with the simple circuits upgrade can make a board or a weak cell */
  override rcdVals(user: Mob, rcd: Rcd): RcdVals | false {
    if (!(rcd.upgrade & RCD_UPGRADE_SIMPLE_CIRCUITS)) return false;
    if (!this.hasElectronics) {
      if (this.stat & BROKEN) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s frame is too damaged to support a circuit.</span>`);
        return false;
      }
      return { mode: RCD_UPGRADE_SIMPLE_CIRCUITS, delay: 20, cost: 1 };
    } else if (!this.cell) {
      if (this.stat & MAINT) {
        user.toChat("<span class='warning'>There's no connector for a power cell.</span>");
        return false;
      }
      return { mode: RCD_UPGRADE_SIMPLE_CIRCUITS, delay: 50, cost: 10 };
    }
    user.toChat(`<span class='warning'>${escapeHtml(this.name)} has both electronics and a cell.</span>`);
    return false;
  }

  /** rcd_act() */
  override rcdAct(user: Mob, rcd: Rcd, passedMode: number) {
    if (passedMode !== RCD_UPGRADE_SIMPLE_CIRCUITS) return false;
    if (!this.hasElectronics) {
      if (this.stat & BROKEN) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s frame is too damaged to support a circuit.</span>`);
        return false;
      }
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a circuit and places it into ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You adapt a power control board and click it into place in ${escapeHtml(this.name)}'s guts.</span>`);
      this.hasElectronics = APC_ELECTRONICS_INSTALLED;
      this.locked = true;
      return true;
    } else if (!this.cell) {
      if (this.stat & MAINT) {
        user.toChat("<span class='warning'>There's no connector for a power cell.</span>");
        return false;
      }
      this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/crap/empty", null);
      this.cell.loc = this;
      this.chargecount = 0;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a weak power cell and places it into ${escapeHtml(this.name)}.</span>`, `<span class='warning'>Your ${escapeHtml(rcd.name)} whirrs with strain as you create a weak power cell and place it into ${escapeHtml(this.name)}!</span>`);
      this.updateIcon();
      return true;
    }
    user.toChat(`<span class='warning'>${escapeHtml(this.name)} has both electronics and a cell.</span>`);
    return false;
  }

  override altClick(user: Mob) {
    // canUseTopic(): able to act, and next to it unless a silicon
    if (user.incapacitated() || (!user.isType("/mob/living/silicon") && !user.adjacent(this)) || !this.loc?.isTurf()) return true;
    this.togglelock(user);
    return true;
  }

  /** togglelock() */
  togglelock(user: Mob) {
    if (this.objFlags & EMAGGED) user.toChat("<span class='warning'>The interface is broken!</span>");
    else if (this.opened) user.toChat("<span class='warning'>You must close the cover to swipe an ID card!</span>");
    else if (this.panelOpen) user.toChat("<span class='warning'>You must close the panel!</span>");
    else if (this.stat & (BROKEN | MAINT)) user.toChat("<span class='warning'>Nothing happens!</span>");
    else if (this.allowed(user) && !this.wires?.isCut(WIRE_IDSCAN) && !this.malfhack) {
      this.locked = !this.locked;
      user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the APC interface.</span>`);
      this.updateIcon();
      updateUIs(this);
    } else user.toChat("<span class='warning'>Access denied.</span>");
  }

  /** toggle_nightshift_lights(): about ten seconds between flips */
  toggleNightshiftLights(user: Mob | null) {
    if (this.lastNightshiftSwitch > world.time - 100) {
      user?.toChat(`<span class='warning'>${escapeHtml(this.name)}'s night lighting circuit breaker is still cycling!</span>`);
      return;
    }
    this.lastNightshiftSwitch = world.time;
    this.setNightshift(!this.nightshiftLights);
  }

  /** run_obj_armor(): weak melee hits don't hurt an intact APC (or a hacked one) */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<PowerMachine["takeDamage"]>[2] = "melee", sound = true): number {
    if (flag === "melee" && amount < 10 && (!(this.stat & BROKEN) || this.malfai)) return 0;
    return super.takeDamage(amount, damageType, flag, sound);
  }

  override objBreak() {
    if (!(this.flags1 & NODECONSTRUCT_1)) this.setBroken();
  }

  override deconstruct(_disassembled = true) {
    if (this.flags1 & NODECONSTRUCT_1) return;
    if (!(this.stat & BROKEN)) this.setBroken();
    if (this.opened !== APC_COVER_REMOVED) {
      this.opened = APC_COVER_REMOVED;
      this.coverlocked = false;
      this.visibleMessage("<span class='warning'>The APC cover is knocked down!</span>");
      this.updateIcon();
    }
  }

  override emagAct(user: Mob | null) {
    if (this.objFlags & EMAGGED || this.malfhack) return false;
    if (this.opened) user?.toChat("<span class='warning'>You must close the cover to swipe an ID card!</span>");
    else if (this.panelOpen) user?.toChat("<span class='warning'>You must close the panel first!</span>");
    else if (this.stat & (BROKEN | MAINT)) user?.toChat("<span class='warning'>Nothing happens!</span>");
    else {
      this.flick("apc-spark");
      this.playSound("sparks", 75, true);
      this.objFlags |= EMAGGED;
      this.locked = false;
      user?.toChat("<span class='notice'>You emag the APC interface.</span>");
      this.updateIcon();
      return true;
    }
    return false;
  }

  /** attack_hand(): take the cell out of an open APC, otherwise use the interface */
  override attackHand(user: Mob): boolean {
    if (this.opened && !user.isType("/mob/living/silicon")) {
      if (this.cell) {
        user.visibleMessage(`${escapeHtml(user.name)} removes ${escapeHtml(this.cell.name)} from ${escapeHtml(this.name)}!`, `<span class='notice'>You remove ${escapeHtml(this.cell.name)}.</span>`);
        const C = this.cell;
        this.cell = null;
        C.forceMove(this.getTurf());
        user.putInHands(C);
        C.updateIcon();
        this.charging = APC_NOT_CHARGING;
        this.updateIcon();
      }
      return true;
    }
    // No board, no interface
    if (this.stat & MAINT && !this.opened) return true;
    openUI(user, this);
    return true;
  }

  override attackAI(user: Mob) {
    openUI(user, this);
    return true;
  }

  /** AICtrlClick(): the breaker */
  override aiCtrlClick(user: Mob) {
    if (this.canUse(user, true)) this.toggleBreaker(user);
  }

  /** BorgCtrlClick(): a cyborg in wireless range flips the breaker as the AI does */
  override borgCtrlClick(user: Mob) {
    if (distance(this, user) <= (user as Silicon).interactionRange) this.aiCtrlClick(user);
    else super.borgCtrlClick(user);
  }

  // ---- the interface ----

  uiCanUse(user: Mob) {
    if (this.remoteControl && !this.remoteControl.destroyed && user === this.remoteControl.operator) return true;
    if (user.hasUnlimitedAccess() && (user.isType("/mob/living/silicon") || user.isType("/mob/dead"))) return true;
    if (user.isType("/mob/dead")) return false;
    return !user.incapacitated() && user.adjacent(this);
  }

  uiData(user: Mob) {
    const silicon = user.hasUnlimitedAccess() || (!!this.remoteControl && this.remoteControl.operator === user);
    const ch = (title: string, key: string, status: number, load: number) => ({ title, powerLoad: displayPower(load), status, topicParams: { auto: { [key]: 3 }, on: { [key]: 2 }, off: { [key]: 1 } } });
    return {
      locked: this.locked && !(this.integrationCog && isServantOfRatvar(user)),
      failTime: this.failureTimer,
      isOperating: this.operating,
      externalPower: this.mainStatus,
      powerCellStatus: this.cell ? this.cell.percent() : null,
      chargeMode: this.chargemode,
      chargingStatus: this.charging,
      totalLoad: displayPower(this.lastusedTotal),
      coverLocked: this.coverlocked,
      siliconUser: silicon,
      malfStatus: this.getMalfStatus(user),
      emergencyLights: !this.emergencyLights,
      nightshiftLights: this.nightshiftLights,
      powerChannels: [ch("Equipment", "eqp", this.equipment, this.lastusedEquip), ch("Lighting", "lgt", this.lighting, this.lastusedLight), ch("Environment", "env", this.environ, this.lastusedEnviron)],
    };
  }

  /** get_malf_status(): 0 not a malf AI, 1 not hacked, 2 hacked by the user, 3 the user is shunted here, 4 shunted elsewhere */
  getMalfStatus(malf: Mob): number {
    const M = malf as MalfAI;
    if (malf.isType("/mob/living/silicon/ai") && M.malfPicker) {
      if (this.malfai === (M.parent ?? M)) {
        if (this.occupier === M) return 3;
        if (malf.loc?.isType("/obj/machinery/power/apc")) return 4;
        return 2;
      }
      return 1;
    }
    return 0;
  }

  /** report() */
  report() {
    return `${this.area?.name ?? "Unknown"} : ${this.equipment}/${this.lighting}/${this.environ} (${this.lastusedEquip + this.lastusedLight + this.lastusedEnviron}) : ${this.cell ? this.cell.percent() : "N/C"} (${this.charging})`;
  }

  /** update(): set the area's channels from ours */
  update() {
    const A = this.area;
    if (!A) return;
    if (this.operating && !this.shorted && !this.failureTimer) {
      A.powerLight = this.lighting > 1;
      A.powerEquip = this.equipment > 1;
      A.powerEnviron = this.environ > 1;
    } else {
      A.powerLight = false;
      A.powerEquip = false;
      A.powerEnviron = false;
    }
    A.powerChange();
  }

  /** can_use(): admin ghosts always can; silicons can't while the AI wire is cut, or when a malf AI that isn't theirs hacked it */
  canUse(user: Mob, loud = false) {
    if (user.isType("/mob/dead") && user.hasUnlimitedAccess()) return true;
    if (user.hasUnlimitedAccess() && user.isType("/mob/living/silicon")) {
      const malf = this.malfai;
      const isAi = user.isType("/mob/living/silicon/ai");
      const isRobot = user.isType("/mob/living/silicon/robot");
      const robots = malf?.connectedRobots;
      const robotIsMalfs = isRobot && !!robots && (robots instanceof Set ? robots.has(user) : robots.includes(user));
      if (this.aidisabled || (this.malfhack && malf && ((isAi && malf !== user && malf !== (user as MalfAI).parent) || robotIsMalfs))) {
        if (!loud) user.toChat(`<span class='danger'>${escapeHtml(this.name)} has eee disabled!</span>`);
        return false;
      }
    }
    return true;
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const silicon = user.hasUnlimitedAccess() || (!!this.remoteControl && this.remoteControl.operator === user);
    if (!this.canUse(user, true) || (this.locked && !silicon && !this.failureTimer && !(this.integrationCog && isServantOfRatvar(user)))) return false;
    switch (action) {
      case "lock":
        if (user.hasUnlimitedAccess()) {
          if (this.objFlags & EMAGGED || this.stat & (BROKEN | MAINT)) user.toChat("The APC does not respond to the command.");
          else {
            this.locked = !this.locked;
            this.updateIcon();
          }
        }
        break;
      case "cover":
        this.coverlocked = !this.coverlocked;
        break;
      case "breaker":
        this.toggleBreaker(user);
        break;
      case "toggle_nightshift":
        this.toggleNightshiftLights(user);
        break;
      case "charge":
        this.chargemode = this.chargemode ? 0 : 1;
        if (!this.chargemode) {
          this.charging = APC_NOT_CHARGING;
          this.updateIcon();
        }
        break;
      case "channel":
        if (params.eqp !== undefined) this.equipment = this.setsubsystem(Number(params.eqp));
        else if (params.lgt !== undefined) this.lighting = this.setsubsystem(Number(params.lgt));
        else if (params.env !== undefined) this.environ = this.setsubsystem(Number(params.env));
        this.updateIcon();
        this.update();
        break;
      case "overload":
        if (user.hasUnlimitedAccess()) this.overloadLighting();
        break;
      case "hack":
        if (this.getMalfStatus(user)) this.malfhackBy(user as MalfAI);
        break;
      case "occupy":
        if (this.getMalfStatus(user)) this.malfoccupy(user as MalfAI);
        break;
      case "deoccupy":
        if (this.getMalfStatus(user)) this.malfvacate();
        break;
      case "reboot":
        this.failureTimer = 0;
        this.updateIcon();
        this.update();
        break;
      case "emergency_lighting":
        this.emergencyLights = !this.emergencyLights;
        for (const L of this.lightsInArea()) {
          // A light with an override set on creation keeps it
          if (!L.initialNoEmergency) {
            L.noEmergency = this.emergencyLights;
            void L.update(false);
          }
        }
        break;
      default:
        return false;
    }
    return true;
  }

  /** toggle_breaker() */
  toggleBreaker(user: Mob) {
    if (!this.isOperational() || this.failureTimer) return;
    this.operating = !this.operating;
    log(LogCategory.Game, `${user.userkey ?? user.name} turned ${this.operating ? "on" : "off"} the ${this.name} at ${this.x},${this.y},${this.z}`);
    this.update();
    this.updateIcon();
  }

  /** The APC's own power doesn't depend on its area: it is operational unless broken or unbuilt */
  override powerChange() {}

  // ---- malfunctioning AI ----

  /** malfhack(): a malf AI begins overriding the APC; it takes a minute */
  malfhackBy(malf: MalfAI) {
    if (!malf.isType("/mob/living/silicon/ai")) return;
    if (this.getMalfStatus(malf) !== 1) return;
    if (malf.malfhacking) {
      malf.toChat("You are already hacking an APC.");
      return;
    }
    malf.toChat("Beginning override of APC systems. This takes some time, and you cannot perform other actions during the process.");
    malf.malfhack = this;
    malf.malfhacking = malf.addTimer(() => malf.malfhacked?.(this), 600, TimerFlag.Stoppable);
    const A = malf.throwAlert?.("hackingapc", "/obj/screen/alert/hackingapc");
    if (A) A.target = this;
  }

  /** malfoccupy(): shunt the AI's core processes into this APC */
  malfoccupy(malf: MalfAI) {
    if (!malf.isType("/mob/living/silicon/ai")) return;
    if (malf.loc?.isType("/obj/machinery/power/apc")) {
      malf.toChat("<span class='warning'>You must evacuate your current APC first!</span>");
      return;
    }
    if (!malf.canShunt) {
      malf.toChat("<span class='warning'>You cannot shunt!</span>");
      return;
    }
    if (this.z !== world.stationZ) return;
    world.events.emit("malfShunt", malf, this);
  }

  /** malfvacate(): return the shunted AI to its core, or kill it if the core is gone */
  malfvacate(forced = false) {
    const occupier = this.occupier;
    if (!occupier) return;
    if (occupier.parent && occupier.parent.stat !== Stat.Dead) {
      world.events.emit("malfReturn", occupier, occupier.parent, this);
      return;
    }
    occupier.toChat("<span class='danger'>Primary core damaged, unable to return core processes.</span>");
    if (forced) {
      occupier.forceMove(this.getTurf());
      (occupier as unknown as { death(gibbed?: boolean): void }).death();
      (occupier as unknown as { gib?(): void }).gib?.();
      world.events.emit("malfCoreLost", occupier);
    }
  }

  /** transfer_ai(AI_TRANS_TO_CARD): card a shunted AI out of the APC */
  async transferAi(interaction: number, user: Mob, _AI: Mob | null, card: Item & { ai: Mob | null; updateIcon(): void }) {
    if (card.ai) {
      user.toChat(`<span class='warning'>${escapeHtml(card.name)} is already occupied!</span>`);
      return;
    }
    const occupier = this.occupier;
    if (!occupier) {
      user.toChat(`<span class='warning'>There's nothing in ${escapeHtml(this.name)} to transfer!</span>`);
      return;
    }
    if (!(occupier as Mob & { mind?: unknown }).mind || !occupier.client) {
      user.toChat(`<span class='warning'>${escapeHtml(occupier.name)} is either inactive or destroyed!</span>`);
      return;
    }
    if (occupier.parent && occupier.parent.stat === Stat.Conscious) {
      user.toChat(`<span class='warning'>${escapeHtml(occupier.name)} is refusing all attempts at transfer!</span>`);
      return;
    }
    if (this.transferInProgress) {
      user.toChat("<span class='warning'>There's already a transfer in progress!</span>");
      return;
    }
    if (interaction !== 1 || occupier.stat) return;
    const T = user.getTurf();
    if (!T) return;
    this.transferInProgress = true;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} slots ${escapeHtml(card.name)} into ${escapeHtml(this.name)}...</span>`, "<span class='notice'>Transfer process initiated. Sending request for AI approval...</span>");
    this.playSound("sound/machines/click.ogg", 50, true);
    occupier.client?.sendSound({ file: "sound/misc/notice2", volume: 100 });
    const answer = await prompts.alert(occupier, `${user.name} is attempting to transfer you to a ${card.name}. Do you consent to this?`, "APC Transfer", ["Yes - Transfer Me", "No - Keep Me Here"]);
    if (answer === "No - Keep Me Here") {
      user.toChat("<span class='danger'>AI denied transfer request. Process terminated.</span>");
      this.playSound("sound/machines/buzz-sigh.ogg", 50, true);
      this.transferInProgress = false;
      return;
    }
    if (user.getTurf() !== T) {
      user.toChat("<span class='danger'>Location changed. Process terminated.</span>");
      occupier.toChat(`<span class='warning'>${escapeHtml(user.name)} moved away! Transfer canceled.</span>`);
      this.transferInProgress = false;
      return;
    }
    user.toChat(`<span class='notice'>AI accepted request. Transferring stored intelligence to ${escapeHtml(card.name)}...</span>`);
    occupier.toChat(`<span class='notice'>Transfer starting. You will be moved to ${escapeHtml(card.name)} shortly.</span>`);
    if (!(await user.doAfter(50, this))) {
      occupier.toChat(`<span class='warning'>${escapeHtml(user.name)} was interrupted! Transfer canceled.</span>`);
      this.transferInProgress = false;
      return;
    }
    if (!this.occupier || card.destroyed) {
      this.transferInProgress = false;
      return;
    }
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} transfers ${escapeHtml(occupier.name)} to ${escapeHtml(card.name)}!</span>`, `<span class='notice'>Transfer complete! ${escapeHtml(occupier.name)} is now stored in ${escapeHtml(card.name)}.</span>`);
    occupier.toChat(`<span class='notice'>Transfer complete! You've been stored in ${escapeHtml(user.name)}'s ${escapeHtml(card.name)}.</span>`);
    occupier.forceMove(card);
    card.ai = occupier;
    card.updateIcon();
    if (occupier.parent) occupier.parent.shunted = false;
    occupier.cancelCamera?.();
    this.occupier = null;
    this.transferInProgress = false;
  }

  // ---- power ----

  override surplus() {
    return this.terminal ? this.terminal.surplus() : 0;
  }
  override addLoad(amount: number) {
    if (this.terminal?.powernet) this.terminal.addLoad(amount);
  }
  override avail() {
    return this.terminal ? this.terminal.avail() : 0;
  }

  override process() {
    if (this.iconUpdateNeeded) this.updateIcon();
    if (this.stat & (BROKEN | MAINT)) return undefined;
    const A = this.area;
    if (!A || !A.requiresPower) return undefined;
    if (this.failureTimer) {
      this.update();
      this.queueIconUpdate();
      this.failureTimer--;
      this.forceUpdate = 1;
      return undefined;
    }
    this.lastusedLight = A.usage(POWER_STATIC_LIGHT) + A.usage(POWER_LIGHT);
    this.lastusedEquip = A.usage(POWER_EQUIP) + A.usage(POWER_STATIC_EQUIP);
    this.lastusedEnviron = A.usage(POWER_ENVIRON) + A.usage(POWER_STATIC_ENVIRON);
    A.clearUsage();
    this.lastusedTotal = this.lastusedLight + this.lastusedEquip + this.lastusedEnviron;
    // Store the states to update the icon if anything changes
    const lastLt = this.lighting;
    const lastEq = this.equipment;
    const lastEn = this.environ;
    const lastCh = this.charging;
    const excess = this.surplus();
    if (!this.avail()) this.mainStatus = 0;
    else if (excess < 0) this.mainStatus = 1;
    else this.mainStatus = 2;
    const cell = this.cell;
    if (cell && !this.shorted) {
      // Draw power from the cell as before to power the area, clamped to what is left in the cell
      const cellused = Math.min(cell.charge, CELLRATE * this.lastusedTotal);
      cell.use(cellused);
      if (excess > this.lastusedTotal) {
        // With power to spare, recharge the cell by the same amount just used
        cell.give(cellused);
        this.addLoad(cellused / CELLRATE);
      } else if (cell.charge / CELLRATE + excess >= this.lastusedTotal) {
        // Can we draw enough from the cell and the grid to cover the last usage? Recharge with what we can
        cell.charge = Math.min(cell.maxcharge, cell.charge + CELLRATE * excess);
        this.addLoad(excess);
        this.charging = APC_NOT_CHARGING;
      } else {
        // Not enough power to run the last tick. This turns everything off while there is still some charge left
        this.charging = APC_NOT_CHARGING;
        this.chargecount = 0;
        this.equipment = autoset(this.equipment, 0);
        this.lighting = autoset(this.lighting, 0);
        this.environ = autoset(this.environ, 0);
      }
      // Let the APC operate as normal if the cell can charge
      if (this.charging && this.longtermpower < 10) this.longtermpower += 1;
      else if (this.longtermpower > -10) this.longtermpower -= 2;
      // Set the channels depending on how much charge is left
      if (cell.charge <= 0) {
        this.equipment = autoset(this.equipment, 0);
        this.lighting = autoset(this.lighting, 0);
        this.environ = autoset(this.environ, 0);
        A.poweralert(false, this);
      } else if (cell.percent() < 15 && this.longtermpower < 0) {
        // Below 15%, lighting and equipment go off
        this.equipment = autoset(this.equipment, 2);
        this.lighting = autoset(this.lighting, 2);
        this.environ = autoset(this.environ, 1);
        A.poweralert(false, this);
      } else if (cell.percent() < 30 && this.longtermpower < 0) {
        // Below 30%, equipment goes off
        this.equipment = autoset(this.equipment, 2);
        this.lighting = autoset(this.lighting, 1);
        this.environ = autoset(this.environ, 1);
        A.poweralert(false, this);
      } else {
        this.equipment = autoset(this.equipment, 1);
        this.lighting = autoset(this.lighting, 1);
        this.environ = autoset(this.environ, 1);
        A.poweralert(true, this);
        if (cell.percent() > 75) A.poweralert(true, this);
      }
      // Now trickle-charge the cell
      if (this.chargemode && this.charging === APC_CHARGING && this.operating) {
        if (excess > 0) {
          // The charge is capped to a percentage per second
          const ch = Math.min(excess * CELLRATE, cell.maxcharge * CHARGELEVEL);
          this.addLoad(ch / CELLRATE);
          cell.give(ch);
        } else {
          this.charging = APC_NOT_CHARGING;
          this.chargecount = 0;
        }
      }
      // Show the cell as fully charged if it is
      if (cell.charge >= cell.maxcharge) {
        cell.charge = cell.maxcharge;
        this.charging = APC_FULLY_CHARGED;
      }
      if (this.chargemode) {
        if (!this.charging) {
          if (excess > cell.maxcharge * CHARGELEVEL) this.chargecount++;
          else this.chargecount = 0;
          if (this.chargecount === 10) {
            this.chargecount = 0;
            this.charging = APC_CHARGING;
          }
        }
      } else {
        this.charging = APC_NOT_CHARGING;
        this.chargecount = 0;
      }
    } else {
      // No cell: switch everything off
      this.charging = APC_NOT_CHARGING;
      this.chargecount = 0;
      this.equipment = autoset(this.equipment, 0);
      this.lighting = autoset(this.lighting, 0);
      this.environ = autoset(this.environ, 0);
      A.poweralert(false, this);
    }
    // Update the icon and the area's power if anything changed
    if (lastLt !== this.lighting || lastEq !== this.equipment || lastEn !== this.environ || this.forceUpdate) {
      this.forceUpdate = 0;
      this.queueIconUpdate();
      this.update();
    } else if (lastCh !== this.charging) this.queueIconUpdate();
    updateUIs(this);
    return undefined;
  }

  /** reset(): a pulsed wire's effect wears off, or the EMP's */
  reset(wire: string) {
    switch (wire) {
      case WIRE_IDSCAN:
        this.locked = true;
        break;
      case WIRE_POWER1:
      case WIRE_POWER2:
        if (!this.wires?.isCut(WIRE_POWER1) && !this.wires?.isCut(WIRE_POWER2)) this.shorted = 0;
        break;
      case WIRE_AI:
        if (!this.wires?.isCut(WIRE_AI)) this.aidisabled = 0;
        break;
      case APC_RESET_EMP:
        this.equipment = 3;
        this.environ = 3;
        this.updateIcon();
        this.update();
        break;
    }
  }

  override empAct(severity: number) {
    this.cell?.empAct(severity);
    this.occupier?.empAct(severity);
    this.lighting = 0;
    this.equipment = 0;
    this.environ = 0;
    this.updateIcon();
    this.update();
    this.addTimer(() => this.reset(APC_RESET_EMP), 600);
  }

  override blobAct() {
    this.setBroken();
  }

  override disconnectTerminal() {
    if (this.terminal) {
      this.terminal.master = null;
      this.terminal = null;
    }
  }

  override canTerminalDismantle() {
    return !!this.opened;
  }

  /** set_broken() */
  setBroken() {
    if (this.malfai && this.operating && this.malfai.malfPicker) this.malfai.malfPicker.processingTime = clamp(this.malfai.malfPicker.processingTime - 10, 0, 1000);
    this.stat |= BROKEN;
    this.operating = false;
    if (this.occupier) this.malfvacate(true);
    this.updateIcon();
    this.update();
  }

  /** overload_lighting(): blow every light in the area */
  overloadLighting() {
    if (!this.operating || this.shorted) return;
    if (this.cell && this.cell.charge >= 20) {
      this.cell.use(20);
      void this.breakLights();
    }
  }

  /** break_lights() */
  async breakLights() {
    for (const L of this.lightsInArea()) {
      L.on = true;
      L.breakLightTube();
      L.on = false;
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  /** shock() */
  shock(user: Mob, prb: number) {
    if (!prob(prb)) return false;
    doSparks(5, true, this);
    if (user.isType("/mob/living/carbon/alien")) return false;
    return !!electrocuteMob(user, this, this, 1, true);
  }

  /** setsubsystem(): a channel setting from the interface. With no charge, only off or automatic-off are possible */
  setsubsystem(val: number) {
    if (this.cell && this.cell.charge > 0) return val === 1 ? 0 : val;
    if (val === 3) return 1;
    return 0;
  }

  /** energy_fail(): the grid check event. Areas with critical machines or an AI are spared */
  energyFail(duration: number) {
    const A = this.area;
    if (!A) return;
    for (const T of A.turfs) for (const M of T.contents) if (M instanceof Machinery && M.criticalMachine) return;
    for (const AI of world.mobs) if (AI.isType("/mob/living/silicon/ai") && AI.getTurf()?.area === A) return;
    this.failureTimer = Math.max(this.failureTimer, Math.round(duration));
  }

  /** set_nightshift(): every light in the area that allows it follows */
  setNightshift(on: boolean) {
    this.nightshiftLights = on;
    for (const L of this.lightsInArea()) {
      if (L.nightshiftAllowed) {
        L.nightshiftEnabled = this.nightshiftLights;
        void L.update(false);
      }
    }
  }

  /** The light fixtures in our area */
  lightsInArea(): LightLike[] {
    const out: LightLike[] = [];
    for (const T of this.area?.turfs ?? []) for (const L of T.contents) if (L.isType("/obj/machinery/light")) out.push(L as unknown as LightLike);
    return out;
  }
}

/** The parts of a light fixture the APC drives */
interface LightLike {
  on: boolean;
  noEmergency: boolean;
  initialNoEmergency: boolean;
  nightshiftAllowed: boolean;
  nightshiftEnabled: boolean;
  update(trigger?: boolean): void | Promise<void>;
  breakLightTube(skipSoundAndSparks?: boolean): void;
}

/** autoset(): val 0 = off, 1 = off (auto), 2 = on, 3 = on (auto); on 0 = off, 1 = on, 2 = auto-off */
export function autoset(val: number, on: number) {
  if (on === 0) {
    // If on, return off; if auto-on, return auto-off
    if (val === 2) return 0;
    if (val === 3) return 1;
  } else if (on === 1) {
    // If auto-off, return auto-on
    if (val === 1) return 3;
  } else if (on === 2) {
    // If auto-on, return auto-off
    if (val === 3) return 1;
  }
  return val;
}

function isServantOfRatvar(user: Mob) {
  const out = { servant: false };
  world.events.emit("isServantOfRatvar", user, out);
  return out.servant;
}

/** /obj/machinery/power/apc/auto_name and its directional subtypes set their pixel offsets in New() */
registerType("/obj/machinery/power/apc", Apc);
void NOPOWER;

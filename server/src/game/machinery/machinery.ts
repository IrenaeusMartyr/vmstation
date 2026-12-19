// /obj/machinery - things that use power and do stuff every couple seconds
import { createHash } from "node:crypto";
import { Obj, NODECONSTRUCT_1, TESLA_MACHINE_EXPLOSIVE, TESLA_OBJ_DAMAGE, INDESTRUCTIBLE, ON_FIRE } from "../../engine/obj";
import { CLICK_CD_MELEE, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { initial } from "../../engine/typetree";
import { COMBAT_MESSAGE_RANGE, escapeHtml, EmpProtect } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { SSmachines, SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import type { PowerChannel } from "../../engine/area";
import { world } from "../../engine/world";
import { openUI, closeAllFor, updateUIs, type UIHost } from "../ui";
import { prob, capitalize } from "../util";
import { turnDir } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { Living, MobSize } from "../mobs/living";

// stat flags, same as the original
export const BROKEN = 1;
export const NOPOWER = 2;
export const MAINT = 4;
export const EMPED = 8;

// use_power
export const NO_POWER_USE = 0;
export const IDLE_POWER_USE = 1;
export const ACTIVE_POWER_USE = 2;

const CHANNELS: PowerChannel[] = ["equip", "equip", "light", "environ"]; // Original numbering: EQUIP=1 LIGHT=2 ENVIRON=3

/** What exchange_parts() needs of the RPED (obj/item/storage/part_replacer, in construction.ts) */
export interface PartReplacerLike {
  worksFromDistance: boolean;
  contents: Atom[];
  handleItemInsertion(I: Item, preventWarning: boolean, user: Mob | null): boolean;
  playRpedSound(): void;
}

/** interaction_flags_machine */
export const INTERACT_MACHINE_OPEN = 1;
export const INTERACT_MACHINE_OFFLINE = 2;
export const INTERACT_MACHINE_WIRES_IF_OPEN = 4;
export const INTERACT_MACHINE_ALLOW_SILICON = 8;
export const INTERACT_MACHINE_OPEN_SILICON = 16;
export const INTERACT_MACHINE_REQUIRES_SILICON = 32;
export const INTERACT_MACHINE_SET_MACHINE = 64;

/** What a machine without any armour of its own gets */
const DEFAULT_ARMOR = { melee: 25, bullet: 10, laser: 10, energy: 0, bomb: 0, bio: 0, rad: 0, fire: 50, acid: 70 };

export class Machinery extends Obj {
  override type = "/obj/machinery";
  override anchored = true;
  /** The original `id` var (buttons, shutters, brig doors, timers, flashers link up by it). Renamed so it doesn't fight our atom ids */
  mapId: string | number | null = null;
  stat = 0;
  usePower = IDLE_POWER_USE;
  idlePowerUsage = 0;
  activePowerUsage = 0;
  /** 1 = equip, 2 = light, 3 = environ (original numbers so the typetree works) */
  powerChannel = 1;
  panelOpen = false;
  /** critical_machine: exempts its area from the grid check, and an airlock from the grey tide */
  criticalMachine = false;
  /** state_open: an occupant machine's door is open */
  stateOpen = false;
  /** occupant_typecache: what can_be_occupant() takes; null for anything living */
  occupantTypecache: readonly string[] | null = null;
  /** What's inside us (cryo, sleeper, cloner) */
  occupant: Movable | null = null;
  /** circuit board this was built from */
  circuit: string | null = null;
  /** what the board was set to (circuitboard settings), kept so deconstructing gives the same board back */
  circuitState: unknown = null;
  speedProcess = false;

  /** interaction_flags_machine: who may use it, and when (INTERACT_MACHINE_*) */
  interactionFlagsMachine = INTERACT_MACHINE_WIRES_IF_OPEN | INTERACT_MACHINE_ALLOW_SILICON | INTERACT_MACHINE_OPEN_SILICON | INTERACT_MACHINE_SET_MACHINE;

  override initialize() {
    this.armor ??= { ...DEFAULT_ARMOR };
    super.initialize();
    // circuit.apply_default_parts(): a machine with a board gets its default parts, then RefreshParts()
    if (this.circuit?.startsWith("/obj/item/circuitboard/machine")) (this as Machinery & { refreshParts?(): void }).refreshParts?.();
    if (!this.speedProcess) SSmachines.processing.add(this);
    else SSfastprocess.processing.add(this);
    this.powerChange();
  }

  override destroy() {
    SSmachines.processing.delete(this);
    SSfastprocess.processing.delete(this);
    closeAllFor(this);
    this.dropContents();
    super.destroy();
  }

  /** adjust_item_drop_location(): a place in a 3x3 grid inside the tile, always the same one for a name */
  adjustItemDropLocation(AM: Atom) {
    const md5 = createHash("md5").update(AM.name).digest("hex");
    const slot = [...md5].reduce((sum, digit) => sum + parseInt(digit, 16), 0) % 9;
    AM.pixelX = -8 + (slot % 3) * 8;
    AM.pixelY = -8 + Math.floor(slot / 3) * 8;
  }

  /** open_machine(): the door opens, and whatever's inside comes out unless told otherwise */
  openMachine(drop = true) {
    this.stateOpen = true;
    this.density = false;
    if (drop) this.dropContents();
    this.updateIcon();
    this.updateUsrDialog();
  }

  /** dropContents(): everything (or the subset) onto our tile; the occupant is gone either way */
  dropContents(subset: readonly Atom[] | null = null) {
    const T = this.getTurf();
    for (const A of [...this.contents]) {
      if (subset && !subset.includes(A)) continue;
      A.forceMove(T);
      if (A instanceof Living) A.updateMobility();
    }
    this.occupant = null;
  }

  /** can_be_occupant() */
  canBeOccupant(am: Atom): boolean {
    return this.occupantTypecache ? this.occupantTypecache.some((t) => am.isType(t)) : am instanceof Living;
  }

  /** close_machine(): the door shuts on the target, or the first thing on our tile that fits and isn't buckled or large */
  closeMachine(target: Movable | null = null) {
    this.stateOpen = false;
    this.density = true;
    if (!target) {
      for (const am of this.loc?.contents ?? []) {
        if (!this.canBeOccupant(am)) continue;
        const AM = am as Movable;
        if (AM.buckledMobs.length) continue;
        if (AM instanceof Living && (AM.buckledTo || AM.mobSize >= MobSize.Large)) continue;
        target = AM;
      }
    }
    if (target && !target.buckledMobs.length && (!(target instanceof Living) || !target.buckledTo)) {
      this.occupant = target;
      target.forceMove(this);
    }
    this.updateUsrDialog();
    this.updateIcon();
  }

  /** updateUsrDialog(): the window anyone has open on us */
  updateUsrDialog() {
    if ((this as unknown as UIHost).uiKind) updateUIs(this as unknown as Machinery & UIHost);
  }

  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    if (thing === this.occupant) this.occupant = null;
  }

  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A !== this.occupant) return;
    this.occupant = null;
    this.updateIcon();
    this.updateUsrDialog();
  }

  override contentsExplosion(severity: number, target?: Atom) {
    this.occupant?.exAct(severity, target);
  }

  /** default_pry_open(): a crowbar opens an unpowered machine's door */
  defaultPryOpen(user: Mob | null, I: Item): boolean {
    const ok = !(this.stateOpen || this.panelOpen || this.isOperational() || this.flags1 & NODECONSTRUCT_1) && I.toolBehaviour === "crowbar";
    if (ok) {
      I.playToolSound(this, 50);
      this.visibleMessage(`<span class='notice'>${escapeHtml(user?.name ?? "")} pries open the ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You pry open the ${escapeHtml(this.name)}.</span>`);
      this.openMachine();
    }
    return ok;
  }

  /** default_deconstruction_screwdriver(): the maintenance hatch, with its icon states */
  defaultDeconstructionScrewdriver(user: Mob, iconStateOpen: string, iconStateClosed: string, I: Item): boolean {
    if (this.flags1 & NODECONSTRUCT_1 || I.toolBehaviour !== "screwdriver") return false;
    I.playToolSound(this, 50);
    this.panelOpen = !this.panelOpen;
    this.iconState = this.panelOpen ? iconStateOpen : iconStateClosed;
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    return true;
  }

  /** default_change_direction_wrench(): turned a quarter clockwise (turn(dir, -90)) with the panel open */
  defaultChangeDirectionWrench(user: Mob, I: Item): boolean {
    if (!this.panelOpen || I.toolBehaviour !== "wrench") return false;
    I.playToolSound(this, 50);
    this.dir = turnDir(this.dir, 90);
    user.toChat(`<span class='notice'>You rotate ${escapeHtml(this.name)}.</span>`);
    return true;
  }

  get channel(): PowerChannel {
    return CHANNELS[this.powerChannel] ?? "equip";
  }

  /** Is the area this machine is in powered on our channel */
  powered(chan: PowerChannel = this.channel): boolean {
    if (!this.loc) return false;
    if (!this.usePower) return true;
    const area = this.getTurf()?.area;
    if (!area) return false;
    return area.powered(chan);
  }

  /** The apc flipped. Recheck NOPOWER */
  powerChange() {
    const had = !(this.stat & NOPOWER);
    if (this.powered()) this.stat &= ~NOPOWER;
    else this.stat |= NOPOWER;
    if (had !== !(this.stat & NOPOWER)) this.updateIcon();
  }

  /** use_power(): add to the area's usage on a channel (defaults to the machine's own) */
  usePowerOnce(amount: number, chan: PowerChannel = this.channel) {
    this.getTurf()?.area.usePower(amount, chan);
  }

  /** auto_use_power(): SSmachines charges every processing machine its idle or active draw after process() */
  autoUsePower() {
    if (!this.powered(this.channel)) return false;
    if (this.usePower === IDLE_POWER_USE) this.usePowerOnce(this.idlePowerUsage, this.channel);
    else if (this.usePower >= ACTIVE_POWER_USE) this.usePowerOnce(this.activePowerUsage, this.channel);
    return true;
  }

  isOperational() {
    return !(this.stat & (NOPOWER | BROKEN | MAINT));
  }

  /** Called every 2 seconds by SSmachines. A machine that doesn't process stops being processed (PROCESS_KILL), as in the original */
  process(_seconds: number): unknown {
    return PROCESS_KILL;
  }

  override objBreak() {
    if (this.stat & BROKEN || this.flags1 & NODECONSTRUCT_1) return;
    this.stat |= BROKEN;
    this.updateIcon();
  }

  /** tesla_act(): the bounce, then an explosive bolt usually blows it up and a damaging one burns it and may EMP it */
  override teslaAct(power: number, teslaFlags: number, shockedObjects: Set<Atom>) {
    super.teslaAct(power, teslaFlags, shockedObjects);
    if (prob(85) && teslaFlags & TESLA_MACHINE_EXPLOSIVE) Obj.explosion(this, 1, 2, 4, null, false, false, 2, false, false);
    if (teslaFlags & TESLA_OBJ_DAMAGE) {
      this.takeDamage(power / 2000, "burn", "energy");
      if (prob(40)) this.empAct(2);
    }
  }

  /** emp_act(): a powered, working machine draws a surge of power */
  override empAct(severity: number): number | void {
    const protection = super.empAct(severity) ?? 0;
    if (this.usePower && !this.stat && !(protection & EmpProtect.Self)) {
      this.usePowerOnce(7500 / severity);
      world.spawn("/obj/effect/temp_visual/emp", this.loc);
    }
    return protection;
  }

  /**
   * exchange_parts(): with the panel open (or from a distance with the bluespace RPED) each part is swapped for the
   * first better one of its kind in the RPED. The kind found for the last part carries over to the next when that one
   * matches none of the board's requirements
   */
  exchangeParts(user: Mob, W: PartReplacerLike): boolean {
    if (this.flags1 & NODECONSTRUCT_1 && !W.worksFromDistance) return false;
    if (!this.circuit) return false;
    let shouldplaysound = false;
    const componentParts = Machinery.componentPartsOf(this);
    if (this.panelOpen || W.worksFromDistance) {
      const req = Object.keys(this.circuitRequirements());
      let P: string | null = null;
      if (W.worksFromDistance) user.toChat(this.displayParts(user));
      for (const A of [...componentParts]) {
        for (const D of req) {
          if (A.isType(D)) {
            P = D;
            break;
          }
        }
        for (const B of [...W.contents]) {
          if (!(B instanceof Item) || !P || !B.isType(P) || !A.isType(P)) continue;
          if (B.getPartRating() <= A.getPartRating()) continue;
          const SA = A as Item & { getAmount?(): number };
          const SB = B as Item & { use?(n: number): boolean; mergeType?: string };
          if (B.isType("/obj/item/stack")) {
            const usedAmt = SA.getAmount?.() ?? 1;
            if (!SB.use?.(usedAmt)) continue; // if we don't have the exact amount to replace we don't
            const SN = world.spawn<Item>(SB.mergeType ?? B.type, null, { amount: usedAmt });
            componentParts.push(SN);
          } else {
            B.forceMove(this);
            componentParts.push(B);
            B.forceMove(null);
          }
          W.handleItemInsertion(A, false, null);
          componentParts.splice(componentParts.indexOf(A), 1);
          user.toChat(`<span class='notice'>${capitalize(A.name)} replaced with ${escapeHtml(B.name)}.</span>`);
          shouldplaysound = true; // Only play the sound when parts are actually replaced!
          break;
        }
      }
      (this as Machinery & { refreshParts?(): void }).refreshParts?.();
    } else user.toChat(this.displayParts(user));
    if (shouldplaysound) W.playRpedSound();
    return true;
  }

  /** The requirements of the board this was built on, kept by construction.ts */
  static circuitRequirementsOf: (m: Machinery) => Record<string, number> = () => ({});
  circuitRequirements() {
    return Machinery.circuitRequirementsOf(this);
  }

  /** display_parts(): the board first, then each part */
  displayParts(_user: Mob): string {
    const out = ["<span class='notice'>It contains the following parts:</span>"];
    if (this.circuit) {
      const name = String(initial(this.circuit, "name") ?? "circuit board");
      out.push(`<span class='notice'><span data-icon='${escapeHtml(String(initial(this.circuit, "icon") ?? ""))}' data-state='${escapeHtml(String(initial(this.circuit, "iconState") ?? ""))}'></span> ${/^[aeiou]/i.test(name) ? "An" : "A"} ${escapeHtml(name)}.</span>`);
    }
    for (const C of Machinery.componentPartsOf(this)) out.push(`<span class='notice'>${C.iconHtml()} ${capitalize(C.aName())}.</span>`);
    return out.join("");
  }

  /** component_parts, kept by construction.ts */
  static componentPartsOf: (m: Machinery) => Item[] = () => [];
  /** Replaces component_parts (the fully upgraded subtypes' Initialize), set by construction.ts */
  static setComponentParts: (m: Machinery, parts: Item[]) => void = () => {};

  /** Set by construction.ts: what deconstruct() leaves behind of a machine built from parts, its frame, board and parts */
  static spawnFrameAndParts: (m: Machinery, disassembled: boolean, user: Mob | null) => void = () => {};

  /** deconstruct(): taken apart, or smashed, which leaves a half broken frame */
  override deconstruct(disassembled = true, user: Mob | null = null) {
    if (this.destroyed) return;
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      (this as Machinery & { onDeconstruction?(): void }).onDeconstruction?.();
      Machinery.spawnFrameAndParts(this, disassembled, user);
    }
    this.qdel();
  }

  /** default_deconstruction_crowbar(): a crowbar through the open panel takes the machine apart */
  defaultDeconstructionCrowbar(user: Mob, I: Item, ignorePanel = false): boolean {
    if (!(this.panelOpen || ignorePanel) || this.flags1 & NODECONSTRUCT_1 || I.toolBehaviour !== "crowbar") return false;
    I.playToolSound(this, 50);
    this.deconstruct(true, user);
    return true;
  }

  /** Machines built on a machine board come apart with a crowbar once the panel is open */
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.circuit?.startsWith("/obj/item/circuitboard/machine") && this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.crowbarAct(user, I);
  }

  /** Open the panel */
  override screwdriverAct(user: Mob, tool: Item): boolean | Promise<boolean> {
    if (!this.circuit || this.flags1 & NODECONSTRUCT_1) return false;
    this.panelOpen = !this.panelOpen;
    tool.playSound("sound/items/screwdriver.ogg", 50, true);
    user.toChat(`<span class='notice'>You ${this.panelOpen ? "open" : "close"} the maintenance hatch of ${escapeHtml(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }

  /** can_interact(): powered and whole unless it works offline, and with its panel shut unless that doesn't matter */
  canInteract(user: Mob): boolean {
    const flags = this.interactionFlagsMachine;
    const silicon = user.isType("/mob/living/silicon") || (user.isType("/mob/dead") && user.hasUnlimitedAccess());
    const offline = flags & INTERACT_MACHINE_OFFLINE || (this as { uiWorksUnpowered?: boolean }).uiWorksUnpowered;
    if (this.stat & (NOPOWER | BROKEN) && !offline) return false;
    if (this.panelOpen && !(flags & INTERACT_MACHINE_OPEN) && !(silicon && flags & INTERACT_MACHINE_OPEN_SILICON)) return false;
    return !!(silicon ? flags & INTERACT_MACHINE_ALLOW_SILICON : !(flags & INTERACT_MACHINE_REQUIRES_SILICON));
  }

  /** attack_paw(): a monkey uses machines like anyone else, or smashes against them */
  override attackPaw(user: Mob): boolean {
    if (super.attackPaw(user)) return true;
    if (user.intent !== "harm") return this.attackHand(user);
    user.changeNextMove(CLICK_CD_MELEE);
    user.doAttackAnimation(this, null, "punch");
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} smashes against the ${escapeHtml(this.name)} with its paws.</span>`, undefined, undefined, null, COMBAT_MESSAGE_RANGE);
    this.takeDamage(4, "brute", "melee", true);
    return true;
  }

  /** _try_interact(): the machine's window, if this user can use it (an airlock's is the AI's alone) */
  override attackHand(user: Mob): boolean {
    if ((this as unknown as UIHost).uiKind) {
      if (!this.canInteract(user)) return false;
      return openUI(user, this as unknown as Machinery & UIHost);
    }
    return super.attackHand(user);
  }

  override attackAI(user: Mob) {
    if (!(this.interactionFlagsMachine & INTERACT_MACHINE_ALLOW_SILICON)) return false;
    return this.attackHand(user);
  }

  /** Helper: beep and refuse */
  deny(user: Mob, msg = "Access denied.") {
    this.playSound("sound/machines/terminal_prompt_deny.ogg", 30, true);
    user.toChat(`<span class='warning'>${msg}</span>`);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & BROKEN) l.push("<span class='notice'>It looks broken and non-functional.</span>");
    if (!(this.resistanceFlags & INDESTRUCTIBLE)) {
      if (this.resistanceFlags & ON_FIRE) l.push("<span class='warning'>It's on fire!</span>");
      const healthpercent = (this.objIntegrity / this.maxIntegrity) * 100;
      if (healthpercent >= 50 && healthpercent <= 99) l.push("It looks slightly damaged.");
      else if (healthpercent >= 25 && healthpercent < 50) l.push("It appears heavily damaged.");
      else if (healthpercent < 25) l.push("<span class='warning'>It's falling apart!</span>");
    }
    if (user.researchScanner && Machinery.componentPartsOf(this).length) l.push(this.displayParts(user));
    if (this.panelOpen) l.push("<span class='notice'>Its maintenance panel is open.</span>");
    return l;
  }
}

registerType("/obj/machinery", Machinery);

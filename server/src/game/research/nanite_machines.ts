// The nanite lab: program disks, the program hub (download researched programs onto disks), the programmer
// (set codes/timers/settings on a disk), the cloud controller (backups hosts sync to), the chamber + its console
// (inject nanites, install/uninstall programs), the public chamber, remotes and the scanner.
// Ported from modules/research/nanites/*.dm
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Stat, CLICK_CD_BREAKOUT, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { openUI, updateUIs, type UIHost } from "../ui";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { NaniteProgram, TimerType, TIMER_NAMES, addNanites, naniteOf, cloudBackups, createBackup, naniteDesigns, relaySignal, relayComm } from "./nanites";
import { SSresearch } from "./techweb";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { addFingerprint } from "../forensics";
import { displayTimeText } from "../util";

const DEFAULT_DISK = "nanite program disk";
const num = (v: unknown, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));

// ---- disks ----
export class NaniteDisk extends Item {
  override type = "/obj/item/disk/nanite_program";
  program: NaniteProgram | null = null;
  programType: unknown = null;
  override initialize() {
    super.initialize();
    const p = (this.programType as { $type?: string } | null)?.$type ?? (typeof this.programType === "string" ? this.programType : null);
    if (p && typeExists(p)) this.program = new NaniteProgram(p);
  }
  setProgram(p: NaniteProgram | null) {
    this.program = p;
    // Names are intentionally all the same - track your nanites, or use a hand labeler
    this.name = p ? `${DEFAULT_DISK} [${p.name}]` : String(initial(this.type, "name") ?? DEFAULT_DISK);
  }
}

/** Shared disk slot for the consoles */
abstract class DiskHolder extends Machinery implements UIHost {
  disk: NaniteDisk | null = null;
  abstract uiKind: string;
  uiSize: [number, number] = [480, 560];
  override attackBy(item: Item, user: Mob) {
    if (item instanceof NaniteDisk) {
      if (!user.transferItemTo(item, this)) return true;
      if (this.disk) this.eject(user);
      this.disk = item;
      user.toChat(`<span class='notice'>You insert ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }
  eject(user: Mob | null) {
    if (!this.disk) return;
    const d = this.disk;
    this.disk = null;
    d.forceMove(this.getTurf());
    if (user && user.adjacent(this)) user.putInHands(d);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  abstract uiData(user: Mob): unknown;
  abstract uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | void;
}

// ---- program hub: print researched programs onto disks ----
export class NaniteProgramHub extends DiskHolder {
  override type = "/obj/machinery/nanite_program_hub";
  uiKind = "nanitehub";
  uiData() {
    const have = SSresearch.scienceTech.researchedDesigns;
    const cats: Record<string, { id: string; name: string; desc: string }[]> = {};
    for (const d of naniteDesigns.values()) if (have.has(d.id)) (cats[d.category] ??= []).push({ id: d.id, name: d.name, desc: d.desc });
    return { disk: this.disk ? { name: this.disk.name, program: this.disk.program?.name ?? null } : null, categories: cats };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") return this.eject(user), true;
    if (!this.disk) return false;
    if (action === "download") {
      const d = naniteDesigns.get(String(params.id));
      if (!d || !SSresearch.scienceTech.researchedDesigns.has(d.id)) return false;
      this.disk.setProgram(new NaniteProgram(d.program));
      this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
      return true;
    }
    if (action === "clear") {
      this.disk.setProgram(null);
      return true;
    }
    return false;
  }
}

/** Edits a program's codes/timers/settings. Shared by the programmer and the cloud controller's detail view */
function editProgram(p: NaniteProgram, action: string, params: Record<string, unknown>): boolean {
  switch (action) {
    case "toggle_active":
      p.activated = !p.activated;
      return true;
    case "set_code": {
      const c = num(params.value, 0, 9999);
      const which = String(params.which);
      if (which === "activation") p.activationCode = c;
      else if (which === "deactivation") p.deactivationCode = c;
      else if (which === "kill") p.killCode = c;
      else if (which === "trigger" && p.canTrigger) p.triggerCode = c;
      else return false;
      return true;
    }
    case "set_extra":
      return p.setExtra(String(params.name), params.value);
    case "set_activation_delay":
      p.activationDelay = num(params.value, 0, 1800);
      return true;
    case "set_timer":
      p.timer = num(params.value, 0, 3600);
      return true;
    case "set_timer_type": {
      const t = Number(Object.keys(TIMER_NAMES).find((k) => TIMER_NAMES[Number(k)] === params.value));
      if (!t || (t === TimerType.Trigger && !p.canTrigger)) return false;
      p.timerType = t as TimerType;
      return true;
    }
  }
  return false;
}

// ---- programmer ----
export class NaniteProgrammer extends DiskHolder {
  override type = "/obj/machinery/nanite_programmer";
  uiKind = "naniteprogrammer";
  uiData() {
    return { disk: this.disk ? { name: this.disk.name, program: this.disk.program ? this.disk.program.data(4) : null, timerTypes: Object.values(TIMER_NAMES) } : null };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") return this.eject(user), true;
    const p = this.disk?.program;
    if (!p) return false;
    const ok = editProgram(p, action, params);
    if (ok) this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
    return ok;
  }
}

// ---- cloud controller ----
export class NaniteCloudController extends Computer implements UIHost {
  override type = "/obj/machinery/computer/nanite_cloud_controller";
  uiKind = "nanitecloud";
  uiSize: [number, number] = [520, 600];
  disk: NaniteDisk | null = null;
  owned = new Set<number>();
  view = 0;
  // Same disk slot as the other nanite consoles, but this one's a computer (screen + keyboard)
  override attackBy(item: Item, user: Mob) {
    return DiskHolder.prototype.attackBy.call(this as unknown as DiskHolder, item, user);
  }
  eject(user: Mob | null) {
    DiskHolder.prototype.eject.call(this as unknown as DiskHolder, user);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const b = this.view ? cloudBackups.get(this.view) : null;
    return {
      disk: this.disk ? { name: this.disk.name, program: this.disk.program?.name ?? null } : null,
      backups: [...this.owned].filter((id) => cloudBackups.has(id)).sort((a, b) => a - b),
      view: b ? this.view : 0,
      programs: b ? b.programs.map((p, i) => ({ id: i, ...p.data(4) })) : [],
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "eject":
        this.eject(user);
        return true;
      case "set_view":
        this.view = num(params.view, 0, 100);
        return true;
      case "create_backup": {
        const id = num(params.id, 1, 100);
        if (!createBackup(id)) return user.toChat("<span class='warning'>Cloud ID already registered.</span>"), false;
        this.owned.add(id);
        this.view = id;
        this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
        investigateLog(this, `${keyName(user)} created a new nanite cloud backup with id #${id}`, InvestigateSubject.Nanites);
        return true;
      }
      case "delete_backup":
        if (!this.owned.has(this.view)) return false;
        cloudBackups.delete(this.view);
        this.owned.delete(this.view);
        investigateLog(this, `${keyName(user)} deleted the nanite cloud backup #${this.view}`, InvestigateSubject.Nanites);
        this.view = 0;
        return true;
      case "upload_program": {
        const b = cloudBackups.get(this.view);
        if (!b || !this.disk?.program || !this.owned.has(this.view)) return false;
        b.addProgram(this.disk.program.copy());
        this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
        investigateLog(this, `${keyName(user)} uploaded program ${this.disk.program.name} to cloud #${this.view}`, InvestigateSubject.Nanites);
        return true;
      }
      case "remove_program": {
        const b = cloudBackups.get(this.view);
        const p = b?.programs[num(params.id, 0, 99)];
        if (!b || !p || !this.owned.has(this.view)) return false;
        p.remove();
        investigateLog(this, `${keyName(user)} deleted program ${p.name} from cloud #${this.view}`, InvestigateSubject.Nanites);
        return true;
      }
    }
    return false;
  }
  override qdel() {
    // backups live on the controller that made them
    for (const id of this.owned) cloudBackups.delete(id);
    super.qdel();
  }
}

// ---- the chamber (nanite_chamber.dm) ----
export class NaniteChamber extends Machinery {
  override type = "/obj/machinery/nanite_chamber";
  locked = false;
  breakoutTime = 1200;
  scanLevel = 0;
  busy = false;
  busyIconState = "";
  busyMessage = "";
  messageCooldown = 0;

  /** RefreshParts() */
  refreshParts() {
    this.scanLevel = 0;
    for (const P of Machinery.componentPartsOf(this)) if (P.isType("/obj/item/stock_parts/scanning_module")) this.scanLevel += Number(initial(P.type, "rating")) || 1;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Scanning module has been upgraded to level <b>${this.scanLevel}</b>.</span>`);
    return l;
  }

  /** set_busy() */
  setBusy(status: boolean, message = "", workingIcon = "") {
    this.busy = status;
    this.busyMessage = message;
    this.busyIconState = workingIcon;
    this.updateIcon();
    for (const c of world.inRange(this, 1)) if (c instanceof NaniteChamberControl) updateUIs(c);
  }

  /** The steps each operation goes through, locked shut, before it completes */
  private operate(steps: [number, string, string][], end: number, complete: () => void) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (this.stat & MAINT || this.panelOpen) return;
    if (!this.occupant || this.busy) return;
    const lockedState = this.locked;
    this.locked = true;
    for (const [t, message, icon] of steps) {
      const go = () => this.setBusy(true, message, `nanite_chamber_${icon}`);
      if (t) this.addTimer(go, t);
      else go();
    }
    this.addTimer(() => {
      this.locked = lockedState;
      this.setBusy(false);
      if (!this.occupant) return;
      complete();
    }, end);
  }

  /** inject_nanites() and complete_injection() */
  injectNanites() {
    this.operate([[0, "Initializing injection protocol...", "raising"], [20, "Analyzing host bio-structure...", "active"], [40, "Priming nanites...", "active"], [70, "Injecting...", "active"], [110, "Activating nanites...", "falling"]], 130, () => {
      if (this.occupant instanceof Living) addNanites(this.occupant, 100);
    });
  }

  /** install_program() and complete_installation() */
  installProgram(NP: NaniteProgram) {
    this.operate([[0, "Initializing installation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Installing program...", "falling"]], 55, () => {
      const n = this.occupant instanceof Living ? naniteOf(this.occupant) : null;
      n?.addProgram(NP.copy());
    });
  }

  /** uninstall_program() and complete_uninstallation() */
  uninstallProgram(NP: NaniteProgram) {
    this.operate([[0, "Initializing uninstallation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Uninstalling program...", "falling"]], 55, () => NP.remove());
  }

  override buildOverlays(): Overlay[] {
    if (this.stat & MAINT || this.panelOpen) return [{ icon: this.icon, state: "maint" }];
    if (this.stat & (NOPOWER | BROKEN)) return [];
    if (this.busy || this.locked) return [{ icon: this.icon, state: "red" }, ...(this.locked ? [{ icon: this.icon, state: "bolted" }] : [])];
    return [{ icon: this.icon, state: "green" }];
  }

  override updateIconState() {
    // running and someone in there
    if (this.occupant) return void (this.iconState = this.busy ? this.busyIconState : "nanite_chamber_occupied");
    this.iconState = `nanite_chamber${this.stateOpen ? "_open" : ""}`;
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** toggle_open() */
  toggleOpen(user: Mob) {
    if (this.panelOpen) return void user.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.closeMachine();
    if (this.locked) return void user.toChat("<span class='notice'>The bolts are locked down, securing the door shut.</span>");
    this.openMachine();
  }

  containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    if (this.busy) return;
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
    user.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the door of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${escapeHtml(this.name)}.</span>`);
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked || this.busy) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.openMachine();
    })();
  }

  override closeMachine(user: Movable | null = null): boolean {
    if (!this.stateOpen) return false;
    super.closeMachine(user);
    return true;
  }

  override openMachine(): boolean {
    if (this.stateOpen) return false;
    super.openMachine();
    return true;
  }

  relaymove(user: Mob) {
    if (user.stat || this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
  }

  /** attackby(): the panel with nobody inside, then prying it open, then taking it apart */
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.occupant || !this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return false;
    this.updateIcon();
    return true;
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }

  /** interact() */
  override attackHand(user: Mob) {
    this.toggleOpen(user);
    return true;
  }

  /** MouseDrop_T() */
  async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false) || !this.adjacent(target) || !user.adjacent(target) || !(target instanceof Carbon)) return false;
    if (this.closeMachine(target)) log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} inserted ${target.userkey ?? "npc"}/${target.name} into ${this.name}.`);
    addFingerprint(this, user);
    return true;
  }
}

// ---- the chamber console ----
export class NaniteChamberControl extends Computer implements UIHost {
  override type = "/obj/machinery/computer/nanite_chamber_control";
  disk: NaniteDisk | null = null;
  uiKind = "nanitechamber";
  uiSize: [number, number] = [520, 600];
  chamber(): NaniteChamber | null {
    const here = this.getTurf();
    for (const d of [1, 2, 4, 8]) {
      const c = here?.getStep(d)?.contents.find((x): x is NaniteChamber => x instanceof NaniteChamber);
      if (c) return c;
    }
    return null;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof NaniteDisk) {
      if (!user.transferItemTo(item, this)) return true;
      if (this.disk) this.ejectDisk(user);
      this.disk = item;
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user);
  }
  ejectDisk(user: Mob | null) {
    if (!this.disk) return;
    const d = this.disk;
    this.disk = null;
    d.forceMove(this.getTurf());
    if (user?.adjacent(this)) user.putInHands(d);
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const c = this.chamber();
    const occ = c?.occupant ?? null;
    const n = occ instanceof Living ? naniteOf(occ) : null;
    return {
      disk: this.disk ? { name: this.disk.name, program: this.disk.program?.name ?? null } : null,
      chamber: c ? { locked: c.locked, busy: c.busy, message: c.busyMessage, open: c.stateOpen } : null,
      occupant: occ ? { name: occ.name, nanites: n && c ? n.data(c.scanLevel) : null, compatible: occ instanceof Carbon } : null,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const c = this.chamber();
    const occ = c?.occupant instanceof Living ? c.occupant : null;
    const n = occ ? naniteOf(occ) : null;
    switch (action) {
      case "eject":
        this.ejectDisk(user);
        return true;
      case "toggle_lock":
        if (!c || c.busy) return false;
        c.locked = !c.locked;
        c.updateIcon();
        return true;
      case "set_safety":
        if (!n || c?.busy) return false;
        n.safety = num(params.value, 0, 500);
        investigateLog(occ!, `'s nanites' safety threshold was set to ${n.safety} by ${keyName(user)} via ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
        return true;
      case "set_cloud":
        if (!n || c?.busy) return false;
        n.cloudId = num(params.value, 0, 100);
        investigateLog(occ!, `'s nanites' cloud id was set to ${n.cloudId} by ${keyName(user)} via ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
        return true;
      case "nanite_injection":
        if (!c || !occ || n) return false;
        this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
        c.injectNanites();
        log(LogCategory.Attack, `${user.userkey} injected ${occ.userkey ?? "npc"}/${occ.name} with nanites via ${this.name}`);
        investigateLog(occ, `was injected with nanites by ${keyName(user)} via ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
        return true;
      case "add_program":
        if (!c || !n || !this.disk?.program) return false;
        this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
        c.installProgram(this.disk.program);
        investigateLog(occ!, `had program of type ${this.disk.program.path} installed by ${keyName(user)} via ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
        return true;
      case "remove_program": {
        const p = n?.programs[num(params.id, 0, 99)];
        if (!c || !p) return false;
        this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
        c.uninstallProgram(p);
        investigateLog(occ!, `had program of type ${p.path} uninstalled by ${keyName(user)} via ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
        return true;
      }
    }
    return false;
  }
}

// ---- the public chamber (public_chamber.dm): walk in, get nanites on its cloud ----
export class PublicNaniteChamber extends Machinery {
  override type = "/obj/machinery/public_nanite_chamber";
  cloudId = 1;
  locked = false;
  breakoutTime = 1200;
  busy = false;
  busyIconState = "";
  messageCooldown = 0;

  /** set_busy() */
  setBusy(status: boolean, workingIcon = "") {
    this.busy = status;
    this.busyIconState = workingIcon;
    this.updateIcon();
  }

  /** inject_nanites() */
  injectNanites(attacker: Living | null) {
    if (this.stat & (NOPOWER | BROKEN)) return;
    if (this.stat & MAINT || this.panelOpen) return;
    if (!this.occupant || this.busy) return;
    const lockedState = this.locked;
    this.locked = true;
    this.setBusy(true, "nanite_chamber_raising");
    this.addTimer(() => this.setBusy(true, "nanite_chamber_active"), 20);
    this.addTimer(() => this.setBusy(true, "nanite_chamber_falling"), 60);
    this.addTimer(() => this.completeInjection(lockedState, attacker), 80);
  }

  /** complete_injection() */
  completeInjection(lockedState: boolean, attacker: Living | null) {
    this.locked = lockedState;
    this.setBusy(false);
    const occupant = this.occupant;
    if (!(occupant instanceof Living)) return;
    if (attacker) {
      investigateLog(occupant, `was injected with nanites by ${keyName(attacker)} using ${this.name} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
      log(LogCategory.Attack, `${attacker.userkey ?? "npc"}/${attacker.name} injected ${occupant.userkey ?? "npc"}/${occupant.name} with nanites via ${this.name}`);
    }
    addNanites(occupant, 75, this.cloudId);
  }

  override buildOverlays(): Overlay[] {
    if (this.stat & MAINT || this.panelOpen) return [{ icon: this.icon, state: "maint" }];
    if (this.stat & (NOPOWER | BROKEN)) return [];
    if (this.busy || this.locked) return [{ icon: this.icon, state: "red" }, ...(this.locked ? [{ icon: this.icon, state: "bolted" }] : [])];
    return [{ icon: this.icon, state: "green" }];
  }

  override updateIconState() {
    if (this.occupant) return void (this.iconState = this.busy ? this.busyIconState : "nanite_chamber_occupied");
    this.iconState = `nanite_chamber${this.stateOpen ? "_open" : ""}`;
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** toggle_open(): shutting it with a click goes through close_machine(null, user) */
  toggleOpen(user: Mob) {
    if (this.panelOpen) return void user.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.closeMachine(null, user instanceof Living ? user : null);
    if (this.locked) return void user.toChat("<span class='notice'>The bolts are locked down, securing the door shut.</span>");
    this.openMachine();
  }

  containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    if (this.busy) return;
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
    user.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the door of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${escapeHtml(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${escapeHtml(this.name)}.</span>`);
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked || this.busy) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
      this.openMachine();
    })();
  }

  /** close_machine(): three seconds for whoever was shoved in to get out before the injection starts */
  override closeMachine(user: Movable | null = null, attacker: Living | null = null): boolean {
    if (!this.stateOpen) return false;
    super.closeMachine(user);
    this.addTimer(() => this.tryInjectNanites(attacker), 30);
    return true;
  }

  /** try_inject_nanites(): organic or undead occupants without nanites */
  tryInjectNanites(attacker: Living | null) {
    const L = this.occupant;
    if (!(L instanceof Living) || naniteOf(L)) return;
    if (L.mobBiotypes.includes("organic") || L.mobBiotypes.includes("undead")) this.injectNanites(attacker);
  }

  override openMachine(): boolean {
    if (this.stateOpen) return false;
    super.openMachine();
    return true;
  }

  relaymove(user: Mob) {
    if (user.stat || this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
  }

  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.occupant || !this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return false;
    this.updateIcon();
    return true;
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }

  override attackHand(user: Mob) {
    this.toggleOpen(user);
    return true;
  }

  async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false) || !this.adjacent(target) || !user.adjacent(target) || !(target instanceof Carbon)) return false;
    if (this.closeMachine(target, user)) log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} inserted ${target.userkey ?? "npc"}/${target.name} into ${this.name}.`);
    addFingerprint(this, user);
    return true;
  }
}

// ---- remotes ----
const MODES = ["Off", "Local", "Targeted", "Area", "Relay"];
export class NaniteRemote extends Item implements UIHost {
  override type = "/obj/item/nanite_remote";
  locked = false;
  remoteMode = "Off";
  code = 0;
  relayCode = 0;
  commCode = 0;
  commMessage = "";
  saved: { id: number; name: string; code: number; mode: string; relayCode: number; commCode?: number; commMessage?: string }[] = [];
  lastId = 0;
  uiKind = "naniteremote";
  uiSize: [number, number] = [420, 520];
  get comm() {
    return this.isType("/obj/item/nanite_remote/comm");
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.emagged) o.push({ icon: this.icon, state: "nanite_remote_emagged" });
    if (this.locked) o.push({ icon: this.icon, state: "nanite_remote_locked" });
    return o;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  override altClick(user: Mob) {
    if (!this.locked) return false;
    if (this.emagged || user.getAccess().includes(ACCESS.robotics) || user.hasUnlimitedAccess()) {
      this.locked = false;
      user.toChat(`<span class='notice'>You unlock ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
    } else user.toChat("<span class='warning'>Access denied.</span>");
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.locked = false;
    user?.toChat(`<span class='warning'>You override ${escapeHtml(this.name)}'s ID lock.</span>`);
    this.updateIcon();
    return true;
  }
  signal(m: Living, source: string) {
    const n = naniteOf(m);
    if (!n) return;
    if (this.comm) n.receiveComm(this.commCode, this.commMessage, source);
    else n.receiveSignal(this.code, source);
  }
  override afterAttack(target: Atom, user: Mob) {
    const src = `${user.userkey ?? user.name}`;
    switch (this.remoteMode) {
      case "Local":
        user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)}, signaling the nanites in your bloodstream.</span>`);
        if (user instanceof Living) this.signal(user, src);
        break;
      case "Targeted":
        if (target instanceof Living && Math.max(Math.abs(target.x - user.x), Math.abs(target.y - user.y)) <= 7) {
          user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)}, signaling the nanites inside ${escapeHtml(target.name)}.</span>`);
          this.signal(target, src);
        }
        break;
      case "Area":
        user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)}, signaling the nanites inside every host around you.</span>`);
        for (const m of world.mobsInView(user, 7)) if (m instanceof Living) this.signal(m, src);
        break;
      case "Relay":
        user.toChat(`<span class='notice'>You activate ${escapeHtml(this.name)}, signaling all connected relay nanites.</span>`);
        if (this.comm) relayComm(this.commCode, this.relayCode, this.commMessage, src);
        else relaySignal(this.code, this.relayCode, src);
        break;
    }
  }
  uiData() {
    return { locked: this.locked, mode: this.remoteMode, modes: MODES, code: this.code, relayCode: this.relayCode, comm: this.comm, commCode: this.commCode, commMessage: this.commMessage, saved: this.saved };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.locked) return false;
    switch (action) {
      case "set_code":
        this.code = num(params.value, 0, 9999);
        return true;
      case "set_relay_code":
        this.relayCode = num(params.value, 0, 9999);
        return true;
      case "set_comm_code":
        this.commCode = num(params.value, 0, 9999);
        return true;
      case "set_message":
        this.commMessage = String(params.value ?? "").replace(/[<>]/g, "").slice(0, 1024);
        return true;
      case "select_mode":
        if (!MODES.includes(String(params.mode))) return false;
        this.remoteMode = String(params.mode);
        return true;
      case "save": {
        const name = String(params.name ?? "").replace(/[<>]/g, "").trim().slice(0, 32);
        if (!name) return false;
        this.saved.push({ id: ++this.lastId, name, code: this.code, mode: this.remoteMode, relayCode: this.relayCode, ...(this.comm ? { commCode: this.commCode, commMessage: this.commMessage } : {}) });
        return true;
      }
      case "load": {
        const s = this.saved.find((x) => x.id === Number(params.id));
        if (!s) return false;
        Object.assign(this, { code: s.code, remoteMode: s.mode, relayCode: s.relayCode });
        if (this.comm) Object.assign(this, { commCode: s.commCode ?? 0, commMessage: s.commMessage ?? "" });
        return true;
      }
      case "remove_save":
        this.saved = this.saved.filter((x) => x.id !== Number(params.id));
        return true;
      case "lock":
        if (!user.getAccess().includes(ACCESS.robotics) && !this.emagged && !user.hasUnlimitedAccess()) return user.toChat("<span class='warning'>Access denied.</span>"), false;
        this.locked = true;
        this.updateIcon();
        return true;
    }
    return false;
  }
}

// ---- scanner ----
export class NaniteScanner extends Item {
  override type = "/obj/item/nanite_scanner";
  override attack(target: Mob, user: Mob) {
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} analyzes ${escapeHtml(target.name)}'s nanites.</span>`, `<span class='notice'>You analyze ${escapeHtml(target.name)}'s nanites.</span>`);
    addFingerprint(this, user);
    const n = target instanceof Living ? naniteOf(target) : null;
    if (!n || !n.scan(user, true)) user.toChat("<span class='info'>No nanites detected in the subject.</span>");
  }
}

registerType("/obj/item/disk/nanite_program", NaniteDisk);
registerType("/obj/machinery/nanite_program_hub", NaniteProgramHub);
registerType("/obj/machinery/nanite_programmer", NaniteProgrammer);
registerType("/obj/machinery/computer/nanite_cloud_controller", NaniteCloudController);
registerType("/obj/machinery/nanite_chamber", NaniteChamber);
registerType("/obj/machinery/computer/nanite_chamber_control", NaniteChamberControl);
registerType("/obj/machinery/public_nanite_chamber", PublicNaniteChamber);
registerType("/obj/item/nanite_remote", NaniteRemote);
registerType("/obj/item/nanite_scanner", NaniteScanner);

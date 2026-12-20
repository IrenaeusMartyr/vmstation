// The nanite lab: program disks, the program hub (downloads researched programs onto disks), the programmer (sets a
// disk's codes, timers and settings), the cloud controller (backups that hosts sync to), the chamber and its console,
// the public chamber, remotes and the scanner. Ported from modules/research/nanites/*.dm
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Stat, CLICK_CD_BREAKOUT, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, pathOf, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { Circuitboard, type BoardState } from "../machinery/construction";
import { prompts } from "../input";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { addNanites, cloudBackups, getCloudBackup, makeProgram, naniteCommSignal, naniteCompatible, naniteDesigns, naniteOf, Nanites, naniteSignal, promptCode, promptNumber, relays, TimerType, TIMER_NAMES, type CloudBackup, type NaniteProgram } from "./nanites";
import { SSresearch } from "./techweb";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { addFingerprint } from "../forensics";
import { clamp, displayTimeText } from "../util";

const e = escapeHtml;

// ---- disks (program_disks.dm) ----
/** Names are intentionally all the same: track your nanites, or use a hand labeler */
export class NaniteDisk extends Item {
  override type = "/obj/item/disk/nanite_program";
  programType: unknown = null;
  program: NaniteProgram | null = null;
  override initialize() {
    super.initialize();
    const type = pathOf(this.programType);
    if (type && typeExists(type)) this.program = makeProgram(type);
  }
  setProgram(program: NaniteProgram | null) {
    this.program?.qdel();
    this.program = program;
    const name = String(initial(this.type, "name"));
    this.name = program ? `${name} [${program.name}]` : name;
  }
}

/** What a disk slot needs: the consoles' are machines, the hijacker's an item */
interface DiskHolder extends Atom {
  disk: NaniteDisk | null;
}
function insertDisk(holder: DiskHolder & UIHost, disk: NaniteDisk, user: Mob) {
  if (holder.disk) ejectDisk(holder, user);
  if (!user.transferItemTo(disk, holder)) return;
  user.toChat(`<span class='notice'>You insert ${e(disk.name)} into ${e(holder.name)}</span>`);
  holder.disk = disk;
  updateUIs(holder);
}
function ejectDisk(holder: DiskHolder & UIHost, user: Mob | null) {
  const disk = holder.disk;
  if (!disk) return;
  holder.disk = null;
  if (!(user instanceof Living) || !holder.adjacent(user) || !user.putInActiveHand(disk)) disk.forceMove(holder.getTurf());
  updateUIs(holder);
}
/** The "Program Disk" part of a console's window */
const diskData = (disk: NaniteDisk | null) => (disk ? { program: disk.program?.uiData() ?? null } : null);

/** The consoles that aren't computers */
abstract class NaniteConsole extends Machinery implements UIHost {
  disk: NaniteDisk | null = null;
  abstract uiKind: string;
  abstract uiData(user: Mob): unknown;
  abstract uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean>;
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof NaniteDisk)) return super.attackBy(item, user);
    if (insertDisk(this, item, user), this.disk === item) this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    return true;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
}
/** And those that are */
abstract class NaniteComputer extends Computer implements UIHost {
  disk: NaniteDisk | null = null;
  abstract uiKind: string;
  abstract uiData(user: Mob): unknown;
  abstract uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean>;
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof NaniteDisk)) return super.attackBy(item, user);
    if (insertDisk(this, item, user), this.disk === item) this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
    return true;
  }
  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    openUI(user, this);
    return true;
  }
}

// ---- the program hub (nanite_program_hub.dm) ----
const HUB_CATEGORIES = ["Utility Nanites", "Medical Nanites", "Sensor Nanites", "Augmentation Nanites", "Suppression Nanites", "Weaponized Nanites"];
export class NaniteProgramHub extends NaniteConsole {
  override type = "/obj/machinery/nanite_program_hub";
  uiKind = "nanitehub";
  uiSize: [number, number] = [500, 700];
  /** One of HUB_CATEGORIES, or the list of them */
  currentCategory = "Main";
  detailView = false;

  /** set_autoupdate(FALSE): to avoid making the whole program list every second */
  uiAutoUpdate() {
    return false;
  }
  uiData() {
    const researched = SSresearch.scienceTech.researchedDesigns;
    const main = this.currentCategory === "Main";
    return {
      disk: diskData(this.disk),
      detailView: this.detailView,
      category: this.currentCategory,
      categories: main ? HUB_CATEGORIES : [],
      programs: main ? [] : [...naniteDesigns.values()].filter((D) => researched.has(D.id) && D.category.includes(this.currentCategory)).map(({ id, name, desc }) => ({ id, name, desc })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "eject":
        ejectDisk(this, user);
        return true;
      case "download": {
        const design = naniteDesigns.get(String(params.program_id));
        if (!this.disk || !design || !SSresearch.scienceTech.researchedDesigns.has(design.id)) return false;
        this.disk.setProgram(makeProgram(design.programType));
        this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
        return true;
      }
      case "set_category":
        if (params.category !== "Main" && !HUB_CATEGORIES.includes(String(params.category))) return false;
        this.currentCategory = String(params.category);
        return true;
      case "toggle_details":
        this.detailView = !this.detailView;
        return true;
      case "clear":
        if (this.disk?.program) this.disk.setProgram(null);
        return true;
    }
    return false;
  }
}

// ---- the programmer (nanite_programmer.dm) ----
const CODES = { activation: "activationCode", deactivation: "deactivationCode", kill: "killCode", trigger: "triggerCode" } as const;
/** The programmer's window and the hijacker's, which is the same: the edits of the program on the holder's disk */
async function editProgram(holder: DiskHolder, user: Mob, action: string, params: Record<string, unknown>, typed: () => void): Promise<boolean> {
  const program = holder.disk?.program;
  if (!program) return false;
  /** Whether the disk is still in there once the question has been answered */
  const still = () => holder.disk?.program === program;
  switch (action) {
    case "toggle_active":
      typed();
      // Not the activation procs, since it isn't in a mob
      program.activated = !program.activated;
      if (program.activated) program.activationDelay = 0;
      return true;
    case "set_code": {
      const code = await promptCode(user, holder.name, "Set code (0000-9999):", 0);
      const target = CODES[params.target_code as keyof typeof CODES];
      if (code === null || !target || !still()) return false;
      typed();
      program[target] = code;
      return true;
    }
    case "set_extra_setting": {
      const setting = String(params.target_setting);
      if (!program.extraSettings.includes(setting)) return false;
      await program.setExtraSetting(user, setting);
      typed();
      return true;
    }
    case "set_activation_delay": {
      const delay = await prompts.num(user, holder.name, "Set activation delay in seconds (0-1800):", program.activationDelay);
      if (delay === null || !still()) return false;
      typed();
      program.activationDelay = clamp(Math.round(delay), 0, 1800);
      if (program.activationDelay) program.activated = false;
      return true;
    }
    case "set_timer": {
      const timer = await prompts.num(user, holder.name, "Set timer in seconds (10-3600):", program.timer);
      if (timer === null || !still()) return false;
      typed();
      program.timer = timer ? clamp(Math.round(timer), 10, 3600) : 0;
      return true;
    }
    case "set_timer_type": {
      const type = await prompts.choose(user, "Timer Effect: Choose the timer effect", Object.values(TIMER_NAMES));
      const picked = [TimerType.Deactivate, TimerType.SelfDelete, TimerType.Trigger, TimerType.Reset].find((t) => TIMER_NAMES[t] === type);
      if (!picked || !still()) return false;
      typed();
      program.timerType = picked;
      return true;
    }
  }
  return false;
}

export class NaniteProgrammer extends NaniteConsole {
  override type = "/obj/machinery/nanite_programmer";
  uiKind = "naniteprogrammer";
  uiSize: [number, number] = [600, 800];
  uiData() {
    return { disk: diskData(this.disk) };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "eject") return editProgram(this, user, action, params, () => this.playSound("terminal_type", 25, false));
    ejectDisk(this, user);
    return true;
  }
}

// ---- the hijacker and the injector (nanite_hijacker.dm, nanite_misc_items.dm) ----
/** The contractor-grade programmer that fits in a hand: the same window, and it imprints the program on its disk onto
 * the nanites of whoever it's pointed at, at any distance. Its name is a disguise */
export class NaniteHijacker extends Item implements UIHost {
  override type = "/obj/item/nanite_hijacker";
  disk: NaniteDisk | null = null;
  uiKind = "naniteprogrammer";
  uiSize: [number, number] = [420, 800];

  uiTitle() {
    return "Internal Nanite Programmer";
  }
  uiData() {
    return { disk: diskData(this.disk) };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "eject") return editProgram(this, user, action, params, () => {});
    ejectDisk(this, user);
    return true;
  }
  uiCanUse(user: Mob) {
    return user.isHolding(this) && !user.incapacitated();
  }

  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return false;
    ejectDisk(this, null);
    return true;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.disk) l.push(`<span class='notice'>Alt-click ${e(this.name)} to eject the disk.</span>`);
    return l;
  }

  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof NaniteDisk)) return super.attackBy(item, user);
    insertDisk(this, item, user);
    return true;
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  override afterAttack(target: Atom, user: Mob, _proximity: boolean) {
    const program = this.disk?.program;
    if (!program || !(target instanceof Living)) return;
    const nanites = naniteOf(target);
    if (!nanites) user.toChat(`<span class='notice'>You don't detect any nanites in ${e(target.name)}.</span>`);
    else if (nanites.addProgram(program.copy())) user.toChat(`<span class='notice'>You insert the currently loaded program into ${e(target.name)}'s nanites.</span>`);
    else user.toChat(`<span class='warning'>You try to insert the currently loaded program into ${e(target.name)}'s nanites, but the installation fails.</span>`);
  }
}

/** Nanites for whoever uses it in hand */
export class NaniteInjector extends Item {
  override type = "/obj/item/nanite_injector";
  override attackSelf(user: Mob) {
    if (user instanceof Living) addNanites(user, 150);
  }
}

// ---- the cloud controller (nanite_cloud_controller.dm) ----
export class NaniteCloudController extends NaniteComputer {
  override type = "/obj/machinery/computer/nanite_cloud_controller";
  uiKind = "nanitecloud";
  uiSize: [number, number] = [600, 800];
  /** 0 is the main menu, any other number is the page of the backup with that ID */
  currentView = 0;

  override destroy() {
    // rip backups
    for (const backup of this.backups()) this.deleteBackup(backup);
    ejectDisk(this, null);
    super.destroy();
  }

  private backups() {
    return cloudBackups.filter((backup) => backup.storage === this);
  }
  private getBackup(cloudId: number) {
    return this.backups().find((backup) => backup.cloudId === cloudId) ?? null;
  }
  private deleteBackup(backup: CloudBackup) {
    const i = cloudBackups.indexOf(backup);
    if (i >= 0) cloudBackups.splice(i, 1);
    backup.nanites.qdel();
  }
  private generateBackup(cloudId: number, user: Mob) {
    if (getCloudBackup(cloudId, true)) return user.toChat("<span class='warning'>Cloud ID already registered.</span>");
    cloudBackups.push({ cloudId, nanites: new Nanites(null), storage: this });
    investigateLog(this, `${keyName(user)} created a new nanite cloud backup with id #${cloudId}`, InvestigateSubject.Nanites);
  }

  uiData() {
    const backup = this.getBackup(this.currentView);
    return {
      disk: diskData(this.disk),
      currentView: this.currentView,
      cloudBackups: this.currentView ? [] : this.backups().map(({ cloudId }) => cloudId),
      cloudPrograms: backup?.nanites.programs.map((P, i) => ({ id: i + 1, ...P.uiData() })) ?? null,
    };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const prompt = () => this.playSound("sound/machines/terminal_prompt.ogg", 50, false);
    const backup = this.getBackup(this.currentView);
    switch (action) {
      case "eject":
        ejectDisk(this, user);
        return true;
      case "set_view":
        this.currentView = Number(params.view) || 0;
        return true;
      case "create_backup": {
        const cloudId = await promptNumber(user, this.name, "Choose a cloud ID (1-100):", 1, 100);
        if (cloudId === null || this.destroyed) return false;
        prompt();
        this.generateBackup(cloudId, user);
        return true;
      }
      case "delete_backup":
        if (!backup) return false;
        prompt();
        this.deleteBackup(backup);
        investigateLog(this, `${keyName(user)} deleted the nanite cloud backup #${this.currentView}`, InvestigateSubject.Nanites);
        return true;
      case "upload_program":
        if (!backup || !this.disk?.program) return false;
        prompt();
        backup.nanites.addProgram(this.disk.program.copy());
        investigateLog(this, `${keyName(user)} uploaded program ${escapeHtml(this.disk.program.name)} to cloud #${this.currentView}`, InvestigateSubject.Nanites);
        return true;
      case "remove_program": {
        const P = backup?.nanites.programs[Number(params.program_id) - 1];
        if (!P) return false;
        prompt();
        investigateLog(this, `${keyName(user)} deleted program ${escapeHtml(P.name)} from cloud #${this.currentView}`, InvestigateSubject.Nanites);
        P.qdel();
        return true;
      }
    }
    return false;
  }
}

// ---- the chambers (nanite_chamber.dm, public_chamber.dm) ----
const CHAMBER_STATE = "nanite_chamber";
/** What the two chambers have in common: the bolts, the door, and getting in and out of it */
abstract class BaseNaniteChamber extends Machinery {
  locked = false;
  breakoutTime = 120000;
  busy = false;
  busyIconState = "";
  messageCooldown = 0;

  protected ready() {
    return !(this.stat & (NOPOWER | BROKEN | MAINT)) && !this.panelOpen && !!this.occupant && !this.busy;
  }

  override buildOverlays(): Overlay[] {
    if (this.stat & MAINT || this.panelOpen) return [{ icon: this.icon, state: "maint" }];
    if (this.stat & (NOPOWER | BROKEN)) return [];
    if (this.busy || this.locked) return [{ icon: this.icon, state: "red" }, ...(this.locked ? [{ icon: this.icon, state: "bolted" }] : [])];
    return [{ icon: this.icon, state: "green" }];
  }
  override updateIconState() {
    // Running and someone in there
    if (this.occupant) this.iconState = this.busy ? this.busyIconState : `${CHAMBER_STATE}_occupied`;
    else this.iconState = `${CHAMBER_STATE}${this.stateOpen ? "_open" : ""}`;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  /** toggle_open() */
  toggleOpen(user: Mob) {
    if (this.panelOpen) return void user.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.shut(user);
    if (this.locked) return void user.toChat("<span class='notice'>The bolts are locked down, securing the door shut.</span>");
    this.openMachine();
  }
  protected shut(_user: Mob) {
    this.closeMachine();
  }

  containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    if (this.busy) return;
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = world.time + CLICK_CD_BREAKOUT;
    user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the door of ${e(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${e(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${e(this.name)}.</span>`);
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked || this.busy) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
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
    if (!user.stat && !this.locked) return void this.openMachine();
    if (this.messageCooldown > world.time) return;
    this.messageCooldown = world.time + 5000;
    user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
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
  override async mouseDrop(target: Atom, user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true, false) || !this.adjacent(target) || !user.adjacent(target) || !(target instanceof Carbon)) return false;
    if (this.putInside(target, user)) log(LogCategory.Attack, `${keyName(user)} inserted ${keyName(target)} into ${this.name}.`);
    addFingerprint(this, user);
    return true;
  }
  protected putInside(target: Carbon, _user: Living) {
    return this.closeMachine(target);
  }
}

export class NaniteChamber extends BaseNaniteChamber {
  override type = "/obj/machinery/nanite_chamber";
  scanLevel = 0;
  busyMessage = "";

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
    for (const console of world.inRange(this, 1)) if (console instanceof NaniteChamberControl) updateUIs(console);
  }

  /** The steps each operation goes through, locked shut, before it completes */
  private operate(steps: [number, string, string][], end: number, complete: (occupant: Living) => void) {
    if (!this.ready()) return;
    const lockedState = this.locked;
    this.locked = true;
    for (const [delay, message, icon] of steps) {
      const step = () => this.setBusy(true, message, `${CHAMBER_STATE}_${icon}`);
      if (delay) this.addTimer(step, delay);
      else step();
    }
    this.addTimer(() => {
      this.locked = lockedState;
      this.setBusy(false);
      if (this.occupant instanceof Living) complete(this.occupant);
    }, end);
  }

  /** inject_nanites() and complete_injection() */
  injectNanites() {
    this.operate([[0, "Initializing injection protocol...", "raising"], [20, "Analyzing host bio-structure...", "active"], [40, "Priming nanites...", "active"], [70, "Injecting...", "active"], [110, "Activating nanites...", "falling"]], 13000, (occupant) => void addNanites(occupant, 100));
  }
  /** install_program() and complete_installation() */
  installProgram(NP: NaniteProgram) {
    this.operate([[0, "Initializing installation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Installing program...", "falling"]], 5500, (occupant) => void naniteOf(occupant)?.addProgram(NP.copy()));
  }
  /** uninstall_program() and complete_uninstallation() */
  uninstallProgram(NP: NaniteProgram) {
    this.operate([[0, "Initializing uninstallation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Uninstalling program...", "falling"]], 5500, () => NP.qdel());
  }
}

// ---- the chamber console (nanite_chamber_computer.dm) ----
export class NaniteChamberControl extends NaniteComputer {
  override type = "/obj/machinery/computer/nanite_chamber_control";
  uiKind = "nanitechamber";
  uiSize: [number, number] = [550, 800];
  private foundChamber: NaniteChamber | null = null;

  /** The chamber it controls: whichever it found next to it, until that's gone */
  chamber(): NaniteChamber | null {
    if (this.foundChamber && !this.foundChamber.destroyed) return this.foundChamber;
    this.foundChamber = null;
    for (const dir of [1, 2, 4, 8]) for (const A of this.getTurf()?.getStep(dir)?.contents ?? []) if (A instanceof NaniteChamber) this.foundChamber = A;
    return this.foundChamber;
  }

  uiData() {
    const disk = diskData(this.disk);
    const chamber = this.chamber();
    if (!chamber) return { disk, status: "No chamber detected." };
    const occupant = chamber.occupant;
    if (!(occupant instanceof Living)) return { disk, status: "No occupant detected." };
    if (!naniteCompatible(occupant)) return { disk, status: "Occupant not compatible with nanites." };
    if (chamber.busy) return { disk, status: chamber.busyMessage };
    return { disk, status: null, scanLevel: chamber.scanLevel, locked: chamber.locked, occupantName: occupant.name, nanites: naniteOf(occupant)?.uiData(chamber.scanLevel) ?? null };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") {
      ejectDisk(this, user);
      return true;
    }
    const chamber = this.chamber();
    const occupant = chamber?.occupant;
    if (!chamber || chamber.busy || !(occupant instanceof Living)) return false;
    const nanites = naniteOf(occupant);
    const record = (what: string) => investigateLog(occupant, `${what} by ${keyName(user)} via ${escapeHtml(this.name)} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
    const prompt = () => this.playSound("sound/machines/terminal_prompt.ogg", 25, false);
    switch (action) {
      case "toggle_lock":
        chamber.locked = !chamber.locked;
        chamber.updateIcon();
        return true;
      case "set_safety": {
        const threshold = await promptNumber(user, this.name, "Set safety threshold (0-500):", 0, 500);
        if (threshold === null || chamber.occupant !== occupant) return false;
        naniteOf(occupant)?.setSafety(threshold);
        this.playSound("terminal_type", 25, false);
        record(`'s nanites' safety threshold was set to ${threshold}`);
        return true;
      }
      case "set_cloud": {
        const cloudId = await promptNumber(user, this.name, "Set cloud ID (1-100, 0 to disable):", 0, 100);
        if (cloudId === null || chamber.occupant !== occupant) return false;
        naniteOf(occupant)?.setCloud(cloudId);
        this.playSound("terminal_type", 25, false);
        record(`'s nanites' cloud id was set to ${cloudId}`);
        return true;
      }
      case "nanite_injection":
        prompt();
        chamber.injectNanites();
        log(LogCategory.Attack, `${keyName(user)} injected ${keyName(occupant)} with nanites via ${this.name}`);
        record("was injected with nanites");
        return true;
      case "add_program": {
        const program = this.disk?.program;
        if (!program) return false;
        prompt();
        chamber.installProgram(program);
        record(`had program of type ${program.type} installed`);
        return true;
      }
      case "remove_program": {
        const program = nanites?.programs[Number(params.program_id) - 1];
        if (!program) return false;
        prompt();
        chamber.uninstallProgram(program);
        record(`had program of type ${program.type} uninstalled`);
        return true;
      }
    }
    return false;
  }
}

// ---- the public chamber (public_chamber.dm): walk in, get nanites on its cloud ----
/** The public chamber's board: a multitool sets the cloud its nanites sync with */
export class PublicNaniteChamberBoard extends Circuitboard {
  override type = "/obj/item/circuitboard/machine/public_nanite_chamber";
  cloudId = 1;

  override saveState(): BoardState {
    return { ...super.saveState(), cloudId: this.cloudId };
  }
  override loadState(s: BoardState | undefined) {
    super.loadState(s);
    this.cloudId = s?.cloudId ?? this.cloudId;
  }
  override async multitoolAct(user: Mob, _I: Item) {
    const cloud = await prompts.num(user, "Cloud ID", "Set the public nanite chamber's Cloud ID (1-100).", this.cloudId);
    if (cloud !== null) this.cloudId = clamp(Math.round(cloud), 1, 100);
    return true;
  }
  override examine(user: Mob) {
    return [...super.examine(user), `Cloud ID is currently set to ${this.cloudId}.`];
  }
}

export class PublicNaniteChamber extends BaseNaniteChamber {
  override type = "/obj/machinery/public_nanite_chamber";
  cloudId = 1;

  refreshParts() {
    this.cloudId = (this.circuitState as BoardState | null)?.cloudId ?? 1;
  }

  /** set_busy() */
  setBusy(status: boolean, workingIcon = "") {
    this.busy = status;
    this.busyIconState = workingIcon;
    this.updateIcon();
  }

  /** inject_nanites() */
  injectNanites(attacker: Living | null) {
    if (!this.ready()) return;
    const lockedState = this.locked;
    this.locked = true;
    this.setBusy(true, `${CHAMBER_STATE}_raising`);
    this.addTimer(() => this.setBusy(true, `${CHAMBER_STATE}_active`), 2000);
    this.addTimer(() => this.setBusy(true, `${CHAMBER_STATE}_falling`), 6000);
    this.addTimer(() => this.completeInjection(lockedState, attacker), 8000);
  }
  /** complete_injection() */
  completeInjection(lockedState: boolean, attacker: Living | null) {
    this.locked = lockedState;
    this.setBusy(false);
    const occupant = this.occupant;
    if (!(occupant instanceof Living)) return;
    if (attacker) {
      investigateLog(occupant, `was injected with nanites by ${keyName(attacker)} using ${escapeHtml(this.name)} at ${areaCoord(this)}.`, InvestigateSubject.Nanites);
      log(LogCategory.Attack, `${keyName(attacker)} injected ${keyName(occupant)} with nanites via ${this.name}`);
    }
    addNanites(occupant, 75, this.cloudId);
  }

  /** close_machine(): three seconds for whoever was shoved in to get out before the injection starts */
  override closeMachine(user: Movable | null = null, attacker: Living | null = null): boolean {
    if (!super.closeMachine(user)) return false;
    this.addTimer(() => this.tryInjectNanites(attacker), 3000);
    return true;
  }
  protected override shut(user: Mob) {
    this.closeMachine(null, user instanceof Living ? user : null);
  }
  protected override putInside(target: Carbon, user: Living) {
    return this.closeMachine(target, user);
  }

  /** try_inject_nanites(): occupants that can host nanites and have none */
  tryInjectNanites(attacker: Living | null) {
    const occupant = this.occupant;
    if (occupant instanceof Living && !naniteOf(occupant) && naniteCompatible(occupant)) this.injectNanites(attacker);
  }
}

// ---- remotes (nanite_remote.dm) ----
const REMOTE_MODES = ["Off", "Local", "Targeted", "Area", "Relay"] as const;
type RemoteMode = (typeof REMOTE_MODES)[number];
interface SavedSetting {
  id: number;
  name: string;
  code: number;
  mode: RemoteMode;
  relayCode: number;
  message?: string;
}

export class NaniteRemote extends Item implements UIHost {
  override type = "/obj/item/nanite_remote";
  /** Can be locked, so it can be given to users with a set code and mode */
  locked = false;
  mode: RemoteMode = "Off";
  savedSettings: SavedSetting[] = [];
  private lastId = 0;
  code = 0;
  relayCode = 0;
  uiKind = "naniteremote";
  uiSize: [number, number] = [420, 800];

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.locked) l.push("<span class='notice'>Alt-click to unlock.</span>");
    return l;
  }
  override buildOverlays(): Overlay[] {
    const overlays: Overlay[] = [];
    if (this.emagged) overlays.push({ icon: this.icon, state: "nanite_remote_emagged" });
    if (this.locked) overlays.push({ icon: this.icon, state: "nanite_remote_locked" });
    return overlays;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return false;
    if (!this.locked) return false;
    if (this.allowed(user)) {
      user.toChat(`<span class='notice'>You unlock ${e(this.name)}.</span>`);
      this.locked = false;
      this.updateIcon();
    } else user.toChat("<span class='warning'>Access denied.</span>");
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    user?.toChat(`<span class='warning'>You override ${e(this.name)}'s ID lock.</span>`);
    this.emagged = true;
    this.locked = false;
    this.updateIcon();
    return true;
  }

  protected signalMob(M: Living, source: string) {
    naniteSignal(M, this.code, source);
  }
  protected signalRelay(source: string) {
    for (const N of [...relays]) N.relaySignal(this.code, this.relayCode, source);
  }
  override afterAttack(target: Atom, user: Mob) {
    const source = keyName(user);
    const activate = (signaling: string) => user.toChat(`<span class='notice'>You activate ${e(this.name)}, signaling ${signaling}.</span>`);
    switch (this.mode) {
      case "Local":
        activate("the nanites in your bloodstream");
        if (user instanceof Living) this.signalMob(user, source);
        break;
      case "Targeted": {
        const here = this.getTurf();
        if (!(target instanceof Living) || !here || target.z !== here.z || Math.max(Math.abs(target.x - here.x), Math.abs(target.y - here.y)) > 7) return;
        activate(`the nanites inside ${e(target.name)}`);
        this.signalMob(target, source);
        break;
      }
      case "Area":
        activate("the nanites inside every host around you");
        for (const M of world.mobsInView(user, 7)) if (M instanceof Living) this.signalMob(M, source);
        break;
      case "Relay":
        activate("all connected relay nanites");
        this.signalRelay(source);
        break;
    }
  }

  uiCanUse(user: Mob) {
    return user.isHolding(this) && !user.incapacitated();
  }
  uiData(): Record<string, unknown> {
    return { code: this.code, relayCode: this.relayCode, mode: this.mode, locked: this.locked, savedSettings: this.savedSettings.map(({ id, name }) => ({ id, name })) };
  }
  protected currentSetting(): Omit<SavedSetting, "id" | "name"> {
    return { code: this.code, mode: this.mode, relayCode: this.relayCode };
  }
  protected loadSetting(setting: SavedSetting) {
    this.code = setting.code;
    this.mode = setting.mode;
    this.relayCode = setting.relayCode;
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    // Loading a saved setting is all a locked one can do
    if (action === "load") {
      const setting = this.savedSettings.find(({ id }) => id === Number(params.save_id));
      if (setting) this.loadSetting(setting);
      return true;
    }
    if (this.locked) return false;
    switch (action) {
      case "set_code":
        this.code = (await promptCode(user, this.name, "Set code (0000-9999):", 0)) ?? this.code;
        return true;
      case "set_relay_code":
        this.relayCode = (await promptCode(user, this.name, "Set relay code (0000-9999):", 0)) ?? this.relayCode;
        return true;
      case "save": {
        const name = await prompts.text(user, "Set Name", "Set the setting name", 15);
        if (!name) return false;
        this.savedSettings.push({ id: ++this.lastId, name, ...this.currentSetting() });
        return true;
      }
      case "remove_save":
        this.savedSettings = this.savedSettings.filter(({ id }) => id !== Number(params.save_id));
        return true;
      case "select_mode": {
        const mode = REMOTE_MODES.find((m) => m === params.mode);
        if (!mode) return false;
        this.mode = mode;
        return true;
      }
      case "lock":
        if (!this.emagged) {
          this.locked = true;
          this.updateIcon();
        }
        return true;
    }
    return false;
  }
}

/** Sends text messages to the programs that listen for its communication code */
export class NaniteCommRemote extends NaniteRemote {
  override type = "/obj/item/nanite_remote/comm";
  commCode = 0;
  commMessage = "";

  protected override signalMob(M: Living) {
    naniteCommSignal(M, this.commCode, this.commMessage);
  }
  protected override signalRelay() {
    for (const N of [...relays]) N.relayCommSignal(this.commCode, this.relayCode, this.commMessage);
  }
  override uiData() {
    return { ...super.uiData(), comm: true, commCode: this.commCode, commMessage: this.commMessage };
  }
  protected override currentSetting() {
    return { code: this.commCode, mode: this.mode, relayCode: this.relayCode, message: this.commMessage };
  }
  protected override loadSetting(setting: SavedSetting) {
    this.commCode = setting.code;
    this.mode = setting.mode;
    this.relayCode = setting.relayCode;
    this.commMessage = setting.message ?? "";
  }
  override async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "set_comm_code" && !this.locked) {
      this.commCode = (await promptCode(user, this.name, "Set comm code (0000-9999):", 0)) ?? this.commCode;
      return true;
    }
    if (action === "set_message" && !this.locked) {
      const message = await prompts.text(user, "Set Message", "Set the message (Max 300 characters):", 300);
      if (message) this.commMessage = message;
      return true;
    }
    return super.uiAct(user, action, params);
  }
}

// ---- scanner ----
export class NaniteScanner extends Item {
  override type = "/obj/item/nanite_scanner";
  override attack(target: Mob, user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} analyzes ${e(target.name)}'s nanites.</span>`, `<span class='notice'>You analyze ${e(target.name)}'s nanites.</span>`);
    addFingerprint(this, user);
    const n = target instanceof Living ? naniteOf(target) : null;
    if (!n || !n.scan(user, true)) user.toChat("<span class='info'>No nanites detected in the subject.</span>");
  }
}

registerType("/obj/item/disk/nanite_program", NaniteDisk);
registerType("/obj/machinery/nanite_program_hub", NaniteProgramHub);
registerType("/obj/machinery/nanite_programmer", NaniteProgrammer);
registerType("/obj/item/nanite_hijacker", NaniteHijacker);
registerType("/obj/item/nanite_injector", NaniteInjector);
registerType("/obj/item/circuitboard/machine/public_nanite_chamber", PublicNaniteChamberBoard);
registerType("/obj/machinery/computer/nanite_cloud_controller", NaniteCloudController);
registerType("/obj/machinery/nanite_chamber", NaniteChamber);
registerType("/obj/machinery/computer/nanite_chamber_control", NaniteChamberControl);
registerType("/obj/machinery/public_nanite_chamber", PublicNaniteChamber);
registerType("/obj/item/nanite_remote", NaniteRemote);
registerType("/obj/item/nanite_remote/comm", NaniteCommRemote);
registerType("/obj/item/nanite_scanner", NaniteScanner);

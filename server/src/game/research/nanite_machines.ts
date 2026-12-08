// The nanite lab: program disks, the program hub (download researched programs onto disks), the programmer
// (set codes/timers/settings on a disk), the cloud controller (backups hosts sync to), the chamber + its console
// (inject nanites, install/uninstall programs), the public chamber, remotes and the scanner.
// Ported from modules/research/nanites/*.dm
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Computer } from "../machinery/computer";
import { OccupantMachine } from "../medical/medical";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { openUI, updateUIs, type UIHost } from "../ui";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { NaniteProgram, TimerType, TIMER_NAMES, addNanites, naniteOf, cloudBackups, createBackup, naniteDesigns, relaySignal, relayComm } from "./nanites";
import { researchedDesignIds } from "./research";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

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
    const have = researchedDesignIds();
    const cats: Record<string, { id: string; name: string; desc: string }[]> = {};
    for (const d of naniteDesigns.values()) if (have.has(d.id)) (cats[d.category] ??= []).push({ id: d.id, name: d.name, desc: d.desc });
    return { disk: this.disk ? { name: this.disk.name, program: this.disk.program?.name ?? null } : null, categories: cats };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") return this.eject(user), true;
    if (!this.disk) return false;
    if (action === "download") {
      const d = naniteDesigns.get(String(params.id));
      if (!d || !researchedDesignIds().has(d.id)) return false;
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

// ---- the chamber ----
export class NaniteChamber extends OccupantMachine {
  override type = "/obj/machinery/nanite_chamber";
  busy = false;
  busyMessage = "";
  busyIcon = "";
  locked = false;
  override updateIconState() {
    if (this.busy && this.busyIcon) return void (this.iconState = this.busyIcon);
    this.iconState = this.stateOpen ? "nanite_chamber_open" : "nanite_chamber_occupied";
  }
  override buildOverlays(): Overlay[] {
    if (this.stat & MAINT || this.panelOpen) return [{ icon: this.icon, state: "maint" }];
    if (this.stat & (NOPOWER | BROKEN)) return [];
    if (this.busy || this.locked) return [{ icon: this.icon, state: "red" }, ...(this.locked ? [{ icon: this.icon, state: "bolted" }] : [])];
    return [{ icon: this.icon, state: "green" }];
  }
  setBusy(on: boolean, message = "", icon = "") {
    this.busy = on;
    this.busyMessage = message;
    this.busyIcon = icon;
    this.updateIcon();
    for (const c of world.inRange(this, 1)) if (c instanceof NaniteChamberControl) updateUIs(c);
  }
  /** a sequence of busy messages, then done() */
  private sequence(steps: [number, string, string][], end: number, done: () => void) {
    if (this.stat & (NOPOWER | BROKEN | MAINT) || this.panelOpen || !this.occupant || this.busy) return;
    const wasLocked = this.locked;
    this.locked = true;
    for (const [t, msg, icon] of steps) this.addTimer(() => this.setBusy(true, msg, icon ? `nanite_chamber_${icon}` : ""), t);
    this.addTimer(() => {
      this.locked = wasLocked;
      this.setBusy(false);
      if (this.occupant) done();
    }, end);
  }
  injectNanites() {
    this.sequence([[0, "Initializing injection protocol...", "raising"], [20, "Analyzing host bio-structure...", "active"], [40, "Priming nanites...", "active"], [70, "Injecting...", "active"], [110, "Activating nanites...", "falling"]], 130, () => {
      if (this.occupant instanceof Carbon) addNanites(this.occupant, 100);
    });
  }
  installProgram(p: NaniteProgram) {
    const copy = p.copy();
    this.sequence([[0, "Initializing installation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Installing program...", "falling"]], 55, () => {
      const n = this.occupant instanceof Living ? naniteOf(this.occupant) : null;
      n?.addProgram(copy);
    });
  }
  uninstallProgram(p: NaniteProgram) {
    this.sequence([[0, "Initializing uninstallation protocol...", "raising"], [20, "Connecting to nanite framework...", "active"], [35, "Uninstalling program...", "falling"]], 55, () => p.remove());
  }
  override attackHand(user: Mob) {
    if (this.locked || this.busy) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is locked!</span>`), true;
    if (this.stateOpen && !this.occupant) this.closeWith(null);
    else this.open();
    return true;
  }
  override open() {
    if (this.locked || this.busy) return;
    super.open();
  }
  override relaymove(user: Mob) {
    if (this.locked || this.busy) return void user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
    super.relaymove(user);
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
      occupant: occ ? { name: occ.name, nanites: n ? n.data(4) : null, compatible: occ instanceof Carbon } : null,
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
        log(LogCategory.Attack, `${user.ckey} injected ${occ.ckey ?? "npc"}/${occ.name} with nanites via ${this.name}`);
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

// ---- the public chamber: walk in, get nanites on its cloud ----
export class PublicNaniteChamber extends OccupantMachine {
  override type = "/obj/machinery/public_nanite_chamber";
  cloudId = 1;
  busy = false;
  override updateIconState() {
    this.iconState = this.busy ? "nanite_chamber_active" : this.stateOpen ? "nanite_chamber_open" : "nanite_chamber_occupied";
  }
  override closeWith(m: Living | null) {
    super.closeWith(m);
    if (m instanceof Carbon && !naniteOf(m)) {
      this.busy = true;
      this.updateIcon();
      this.addTimer(() => {
        this.busy = false;
        if (this.occupant === m) addNanites(m, 75, this.cloudId);
        this.open();
      }, 80);
    }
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
    const src = `${user.ckey ?? user.name}`;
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

// Nanites. Ported from datums/components/nanites.dm (the swarm in a host, or in a cloud backup),
// modules/research/nanites/nanite_programs.dm (the base program), controllers/subsystem/processing/nanites.dm
// and the nanite program designs. The programs themselves are in nanite_programs/, the machines in nanite_machines.ts.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { Datum } from "../../engine/datum";
import { Subsystem, Master } from "../../controllers/master";
import { applyVars } from "../../engine/registry";
import { subtypesOf, typeExists, resolvedVars, parentOf, pathOf } from "../../engine/typetree";
import { Living } from "../mobs/living";
import type { Reagents } from "../reagents/holder";
import { prompts } from "../input";
import { clamp, pick, prob, rand } from "../util";
import { investigateLog, InvestigateSubject } from "../investigate";

export const NANITE_SYNC_DELAY = 30000;
export const NANITE_PROGRAM_LIMIT = 20;
export enum TimerType { Deactivate = 1, SelfDelete, Trigger, Reset }
export const TIMER_NAMES: Record<TimerType, string> = { [TimerType.Deactivate]: "Deactivate", [TimerType.SelfDelete]: "Self-Delete", [TimerType.Trigger]: "Trigger", [TimerType.Reset]: "Reset Activation Timer" };
const NANITE_EMP_IMMUNE = 2;
const PROGRAM_ROOT = "/datum/nanite_program";

/** SSnanites.nanite_monitored_mobs: hosts whose nanites report to the suit sensor network */
export const monitored = new Set<Living>();
/** SSnanites.nanite_relays */
export const relays = new Set<NaniteRelay>();
export interface NaniteRelay {
  relaySignal(code: number, relayCode: number, source: string): void;
  relayCommSignal(commCode: number, relayCode: number, message: string): void;
}

/** input() for a number, kept within the program's bounds. Null when it's cancelled */
export async function promptNumber(user: Mob, title: string, prompt: string, min: number, max: number): Promise<number | null> {
  const value = await prompts.num(user, title, prompt);
  return value === null ? null : clamp(Math.round(value), min, max);
}
/** The same for a signal code, communication code or relay channel */
export const promptCode = (user: Mob, title: string, prompt: string, min = 1) => promptNumber(user, title, prompt, min, 9999);

const programClasses = new Map<string, new (type: string) => NaniteProgram>();
export const registerProgram = (path: string, cls: new (type: string) => NaniteProgram) => void programClasses.set(`${PROGRAM_ROOT}/${path}`, cls);
/** new program_type */
export function makeProgram(type: string): NaniteProgram {
  let cls: (new (type: string) => NaniteProgram) | undefined;
  for (let p: string | null = type; p && !cls; p = parentOf(p)) cls = programClasses.get(p);
  const program = new (cls ?? NaniteProgram)(type);
  applyVars(program, resolvedVars(type));
  return program;
}

/** /datum/nanite_program */
export class NaniteProgram extends Datum {
  name = "Generic Nanite Program";
  desc = "Warn a coder if you can read this.";
  nanites: Nanites | null = null;
  hostMob: Living | null = null;
  /** Amount of nanites used while active */
  useRate = 0;
  /** If there can be more than one copy in the same nanites */
  unique = true;
  /** If the nanites have a trigger function (used for the programming UI) */
  canTrigger = false;
  /** Amount of nanites required to trigger */
  triggerCost = 0;
  /** Milliseconds required between each trigger activation */
  triggerCooldown = 5000;
  nextTrigger = 0;
  /** Counts up while active. Used for the timer and the activation delay */
  timerCounter = 0;
  programFlags = 0;
  /** If the nanites have an on/off-style effect, it's tracked by this var */
  passiveEnabled = false;
  /** What this can turn into if it glitches: simpler, negative, and roughly affecting the same parts of the body */
  rogueTypes: unknown[] = [];

  // ---- customizable ----
  /** If false, the program won't process, disables passive effects, can't trigger and doesn't consume nanites */
  activated = true;
  /** Seconds before the program self-activates */
  activationDelay = 0;
  /** Seconds before the timer effect activates. Starts counting after the activation delay */
  timer = 0;
  timerType = TimerType.Deactivate;
  // Signal codes [1-9999], ignored at 0
  activationCode = 0;
  deactivationCode = 0;
  killCode = 0;
  triggerCode = 0;
  /** The titles the programmer's UI shows, for setExtraSetting() and getExtraSetting() */
  extraSettings: string[] = [];

  constructor(type: string) {
    super();
    this.type = type;
  }

  /** The host, for a program that's in one */
  get host(): Living {
    return this.hostMob!;
  }
  protected get hostReagents(): Reagents | null {
    return (this.hostMob as (Living & { reagents?: Reagents | null }) | null)?.reagents ?? null;
  }

  override destroy() {
    if (this.hostMob) {
      if (this.activated) this.deactivate();
      if (this.passiveEnabled) this.disablePassiveEffect();
      this.onMobRemove();
    }
    if (this.nanites) this.nanites.programs = this.nanites.programs.filter((p) => p !== this);
    super.destroy();
  }

  copy(): NaniteProgram {
    const target = makeProgram(this.type);
    this.copyProgramming(target);
    return target;
  }
  copyProgramming(target: NaniteProgram, copyActivated = true) {
    if (copyActivated) target.activated = this.activated;
    target.activationDelay = this.activationDelay;
    target.timer = this.timer;
    target.timerType = this.timerType;
    target.activationCode = this.activationCode;
    target.deactivationCode = this.deactivationCode;
    target.killCode = this.killCode;
    target.triggerCode = this.triggerCode;
    if (target.type === this.type || target.type.startsWith(`${this.type}/`)) this.copyExtraSettingsTo(target as this);
  }
  async setExtraSetting(_user: Mob, _setting: string): Promise<void> {}
  getExtraSetting(_setting: string): string | number | null {
    return null;
  }
  protected copyExtraSettingsTo(_target: this) {}

  onAdd(nanites: Nanites) {
    this.nanites = nanites;
    if (nanites.hostMob) this.onMobAdd();
  }
  onMobAdd() {
    this.hostMob = this.nanites!.hostMob;
    // Apply activation effects if it starts active
    if (this.activated) this.activate();
  }
  onMobRemove() {}

  toggle() {
    if (this.activated) this.deactivate();
    else this.activate();
  }
  activate() {
    this.activated = true;
    this.timerCounter = this.activationDelay;
  }
  deactivate() {
    if (this.passiveEnabled) this.disablePassiveEffect();
    this.activated = false;
  }

  onProcess() {
    this.timerCounter++;
    if (this.activationDelay) {
      if (this.activated && this.timerCounter < this.activationDelay) this.deactivate();
      else if (!this.activated && this.timerCounter >= this.activationDelay) this.activate();
    }
    if (!this.activated) return;
    if (this.timer && this.timerCounter > this.timer) {
      if (this.timerType === TimerType.Deactivate) return this.deactivate();
      if (this.timerType === TimerType.SelfDelete) return this.qdel();
      if (this.canTrigger && this.timerType === TimerType.Trigger) {
        this.trigger();
        this.timerCounter = this.activationDelay;
      } else if (this.timerType === TimerType.Reset) this.timerCounter = 0;
    }
    if (this.checkConditions() && this.consumeNanites(this.useRate)) {
      if (!this.passiveEnabled) this.enablePassiveEffect();
      this.activeEffect();
    } else if (this.passiveEnabled) this.disablePassiveEffect();
  }
  /** If false, disables active and passive effects, but doesn't consume nanites */
  checkConditions(): boolean {
    return true;
  }
  /** Constantly procs as long as the program is active */
  activeEffect() {}
  /** Procs once when the program activates */
  enablePassiveEffect() {
    this.passiveEnabled = true;
  }
  /** Procs once when the program deactivates */
  disablePassiveEffect() {
    this.passiveEnabled = false;
  }
  trigger(_commMessage?: string): boolean {
    if (!this.activated || world.time < this.nextTrigger || !this.consumeNanites(this.triggerCost)) return false;
    this.nextTrigger = world.time + this.triggerCooldown;
    return true;
  }
  consumeNanites(amount: number, force = false) {
    return this.nanites!.consumeNanites(amount, force);
  }

  onEmp(severity: number) {
    if (this.programFlags & NANITE_EMP_IMMUNE) return;
    if (prob(80 / severity)) this.softwareError();
  }
  /** Either immunity flag protects from shocks */
  onShock(_shockDamage: number) {
    if (this.programFlags) return;
    if (prob(10)) this.softwareError();
    else if (prob(33)) this.qdel();
  }
  onMinorShock() {
    if (!this.programFlags && prob(10)) this.softwareError();
  }
  onDeath(_gibbed: boolean) {}
  /** COMSIG_MOVABLE_HEAR on the host: the message as it was said */
  onHear(_message: string) {}

  softwareError(type = rand(1, 5)) {
    switch (type) {
      case 1:
        // Kill switch
        return this.qdel();
      case 2:
        this.activationCode = this.deactivationCode = this.killCode = this.triggerCode = 0;
        return;
      case 3:
        return this.toggle();
      case 4:
        if (this.canTrigger) this.trigger();
        return;
      case 5: {
        // The program is scrambled and does something different, if there's anything left for it to decay into
        const rogueType = this.rogueTypes.length ? pathOf(pick(this.rogueTypes)) : null;
        if (!rogueType) return;
        this.nanites!.addProgram(makeProgram(rogueType), this);
        this.qdel();
      }
    }
  }

  receiveSignal(code: number, source: string) {
    const was = (what: string) => investigateLog(this.host, `'s ${escapeHtml(this.name)} nanite program was ${what} by ${source} with code ${code}.`, InvestigateSubject.Nanites);
    if (this.activationCode && code === this.activationCode && !this.activated) {
      this.activate();
      was("activated");
    } else if (this.deactivationCode && code === this.deactivationCode && this.activated) {
      this.deactivate();
      was("deactivated");
    }
    if (this.canTrigger && this.triggerCode && code === this.triggerCode) {
      this.trigger();
      was("triggered");
    }
    if (this.killCode && code === this.killCode) {
      was("deleted");
      this.qdel();
    }
  }

  /** What a console with this much scanning shows of it: nanite_ui_data()'s levels, all of it at 4 */
  uiData(scanLevel = 4) {
    const d: Record<string, unknown> = { name: this.name, desc: this.desc };
    if (scanLevel >= 2) Object.assign(d, { activated: this.activated, useRate: this.useRate, canTrigger: this.canTrigger, triggerCost: this.triggerCost, triggerCooldown: this.triggerCooldown / 1000 });
    if (scanLevel >= 3) Object.assign(d, { activationDelay: this.activationDelay, timer: this.timer, timerType: TIMER_NAMES[this.timerType], extraSettings: this.extraSettings.map((name) => ({ name, value: this.getExtraSetting(name) })) });
    if (scanLevel >= 4) Object.assign(d, { activationCode: this.activationCode, deactivationCode: this.deactivationCode, killCode: this.killCode, triggerCode: this.triggerCode });
    return d;
  }
}



const hosts = new WeakMap<Living, Nanites>();
export const naniteOf = (M: Living) => hosts.get(M) ?? null;
/** Whether a body can sustain nanites */
export const naniteCompatible = (M: Living) => M.mobBiotypes.includes("organic") || M.mobBiotypes.includes("undead");

/** /datum/component/nanites: in a host, or (without one) in a cloud backup */
export class Nanites extends Datum {
  hostMob: Living | null;
  /** Amount of nanites in the system, used as fuel for nanite programs */
  naniteVolume: number;
  maxNanites = 500;
  /** Nanites generated per second */
  regenRate = 0.5;
  /** How low nanites will get before they stop processing/triggering */
  safetyThreshold = 50;
  /** 0 if not connected to the cloud, 1-100 to set a determined cloud backup to draw from */
  cloudId: number;
  nextSync = 0;
  programs: NaniteProgram[] = [];
  maxPrograms = NANITE_PROGRAM_LIMIT;
  /** Does not appear on HUDs and health scans, and does not display the program list on nanite scans */
  stealth = false;

  constructor(host: Living | null, amount = 100, cloud = 0) {
    super();
    this.hostMob = host;
    this.naniteVolume = amount;
    this.cloudId = cloud;
    if (!host) return;
    hosts.set(host, this);
    SSnanites.processing.add(this);
    if (this.cloudId) this.cloudSync();
    host.changed();
  }

  override destroy() {
    SSnanites.processing.delete(this);
    for (const NP of [...this.programs]) NP.qdel();
    const host = this.hostMob;
    this.hostMob = null;
    if (host) {
      hosts.delete(host);
      host.changed();
    }
    super.destroy();
  }

  process() {
    const bar = this.naniteBar();
    this.adjustNanites(this.regenRate);
    for (const NP of [...this.programs]) if (!NP.destroyed && !this.destroyed) NP.onProcess();
    if (this.destroyed) return;
    if (bar !== this.naniteBar()) this.hostMob!.changed();
    if (this.cloudId && world.time > this.nextSync) {
      this.cloudSync();
      this.nextSync = world.time + NANITE_SYNC_DELAY;
    }
  }

  /** set_nanite_bar(): the diagnostic HUD's nanite gauge, null for none */
  naniteBar(): string | null {
    return this.stealth ? null : `nanites${clamp(Math.ceil((this.naniteVolume / this.maxNanites) * 10) * 10, 10, 100)}`;
  }

  /** sync(): the same programs as the source, with the same programming (except activation status) */
  sync(source: Nanites, fullOverwrite = true, copyActivation = false) {
    const toRemove = new Set(this.programs);
    const toAdd = [...source.programs];
    for (const NP of this.programs) {
      const i = toAdd.findIndex((SNP) => SNP.type === NP.type);
      if (i < 0) continue;
      toRemove.delete(NP);
      const [SNP] = toAdd.splice(i, 1);
      SNP.copyProgramming(NP, copyActivation);
    }
    if (fullOverwrite) for (const NP of toRemove) NP.qdel();
    for (const SNP of toAdd) this.addProgram(SNP.copy());
  }
  cloudSync() {
    if (!this.cloudId) return;
    const backup = getCloudBackup(this.cloudId);
    if (backup) this.sync(backup.nanites);
  }

  /** add_program(): false when there's no more room */
  addProgram(newProgram: NaniteProgram, sourceProgram: NaniteProgram | null = null): boolean {
    for (const NP of [...this.programs]) if (NP.unique && NP.type === newProgram.type) NP.qdel();
    if (this.programs.length >= this.maxPrograms) return false;
    sourceProgram?.copyProgramming(newProgram);
    this.programs.push(newProgram);
    newProgram.onAdd(this);
    return true;
  }

  consumeNanites(amount: number, force = false) {
    if (!force && this.safetyThreshold && this.naniteVolume - amount < this.safetyThreshold) return false;
    this.adjustNanites(-amount);
    return this.naniteVolume > 0;
  }
  adjustNanites(amount: number) {
    this.naniteVolume = clamp(this.naniteVolume + amount, 0, this.maxNanites);
    // Oops we ran out
    if (this.naniteVolume <= 0) this.qdel();
  }
  setCloud(amount: number) {
    this.cloudId = clamp(amount, 0, 100);
  }
  setSafety(amount: number) {
    this.safetyThreshold = clamp(amount, 0, this.maxNanites);
  }

  private eachProgram(act: (NP: NaniteProgram) => void) {
    for (const NP of [...this.programs]) if (!NP.destroyed) act(NP);
  }
  onEmp(severity: number) {
    // Lose 10-40% of nanites, then 5-50 more
    this.naniteVolume *= rand(60, 90) / 100;
    this.adjustNanites(-rand(5, 50));
    if (prob(40 / severity)) this.cloudId = 0;
    this.eachProgram((NP) => NP.onEmp(severity));
  }
  onShock(shockDamage: number) {
    // Lose 20-55% of nanites, then 5-50 more
    this.naniteVolume *= rand(45, 80) / 100;
    this.adjustNanites(-rand(5, 50));
    this.eachProgram((NP) => NP.onShock(shockDamage));
  }
  onMinorShock() {
    this.adjustNanites(-rand(5, 15));
    this.eachProgram((NP) => NP.onMinorShock());
  }
  onDeath(gibbed: boolean) {
    this.eachProgram((NP) => NP.onDeath(gibbed));
  }
  onHear(message: string) {
    this.eachProgram((NP) => NP.onHear(message));
  }
  receiveSignal(code: number, source = "an unidentified source") {
    this.eachProgram((NP) => NP.receiveSignal(code, source));
  }
  receiveCommSignal(commCode: number, commMessage: string, commSource = "an unidentified source") {
    this.eachProgram((NP) => (NP as NaniteProgram & { receiveCommSignal?(code: number, message: string, source: string): void }).receiveCommSignal?.(commCode, commMessage, commSource));
  }

  /** nanite_scan(): true if it told the user of any */
  scan(user: Mob, fullScan: boolean): boolean {
    const volume = `Saturation: ${Number(this.naniteVolume.toPrecision(6))}/${this.maxNanites}`;
    if (!fullScan) {
      if (this.stealth) return false;
      user.toChat("<span class='notice'><b>Nanites Detected</b></span>");
      user.toChat(`<span class='notice'>${volume}</span>`);
      return true;
    }
    const info = (text: string) => user.toChat(`<span class='info'>${text}</span>`);
    info("NANITES DETECTED");
    info("================");
    info(volume);
    info(`Safety Threshold: ${this.safetyThreshold}`);
    info(`Cloud ID: ${this.cloudId || "Disabled"}`);
    info("================");
    info("Program List:");
    if (this.stealth) user.toChat("<span class='alert'>%#$ENCRYPTED&amp;^@</span>");
    else for (const NP of this.programs) info(`<b>${escapeHtml(NP.name)}</b> | ${NP.activated ? "Active" : "Inactive"}`);
    return true;
  }

  /** nanite_ui_data() */
  uiData(scanLevel: number) {
    return {
      naniteVolume: Number(this.naniteVolume.toPrecision(6)), regenRate: this.regenRate, safetyThreshold: this.safetyThreshold, cloudId: this.cloudId,
      programs: this.programs.map((NP, i) => ({ id: i + 1, ...NP.uiData(scanLevel) })),
    };
  }
}

/** AddComponent(/datum/component/nanites, amount, cloud): more of them if there are some, none in what can't host them */
export function addNanites(M: Living, amount = 100, cloud = 0): Nanites | null {
  const have = hosts.get(M);
  if (have) {
    have.adjustNanites(amount);
    return have;
  }
  return naniteCompatible(M) ? new Nanites(M, amount, cloud) : null;
}

// ---- cloud backups (nanite_cloud_controller.dm, processing/nanites.dm) ----
/** /datum/nanite_cloud_backup, stored on the controller that made it */
export interface CloudBackup {
  cloudId: number;
  nanites: Nanites;
  storage: { destroyed: boolean; stat: number };
}
export const cloudBackups: CloudBackup[] = [];
const NOPOWER_OR_BROKEN = 3;
/** check_hardware() */
const checkHardware = (backup: CloudBackup) => !backup.storage.destroyed && !(backup.storage.stat & NOPOWER_OR_BROKEN);
/** get_cloud_backup(): one controller without power takes down every cloud after it, unless forced */
export function getCloudBackup(cloudId: number, force = false): CloudBackup | null {
  for (const backup of cloudBackups) {
    if (!force && !checkHardware(backup)) return null;
    if (backup.cloudId === cloudId) return backup;
  }
  return null;
}

// ---- research (designs/nanite_designs.dm) ----
export interface NaniteDesign {
  id: string;
  name: string;
  desc: string;
  programType: string;
  category: string[];
}
export const naniteDesigns = new Map<string, NaniteDesign>();
export function loadNaniteDesigns() {
  for (const path of subtypesOf("/datum/design/nanites")) {
    const v = resolvedVars(path);
    const programType = pathOf(v.programType);
    if (typeof v.id !== "string" || !programType || !typeExists(programType)) continue;
    naniteDesigns.set(v.id, { id: v.id, name: String(v.name ?? v.id), desc: String(v.desc ?? ""), programType, category: Array.isArray(v.category) ? v.category.map(String) : [] });
  }
  return naniteDesigns.size;
}

/** SSnanites */
class NaniteSubsystem extends Subsystem {
  override name = "Nanites";
  override wait = 1000;
  override priority = 15;
  processing = new Set<Nanites>();
  override fire() {
    for (const N of [...this.processing]) {
      if (!N.hostMob || N.hostMob.destroyed) N.qdel();
      else N.process();
    }
  }
}
export const SSnanites = Master.add(new NaniteSubsystem());

// ---- the host's signals ----
world.events.on("empAct", (M: Living, severity: number) => hosts.get(M)?.onEmp(severity));
// COMSIG_LIVING_ELECTROCUTE_ACT: sent at the start of every electrocute_act()
world.events.on("electrocuteAct", (M: Living, shockDamage: number) => hosts.get(M)?.onShock(shockDamage));
world.events.on("minorShock", (M: Living) => hosts.get(M)?.onMinorShock());
world.events.on("mobDeath", (M: Living, gibbed = false) => hosts.get(M)?.onDeath(gibbed));
// check_viable_biotype(): the body no longer sustains nanites
world.events.on("speciesGain", (M: Living) => void (!naniteCompatible(M) && hosts.get(M)?.qdel()));
world.events.on("movableHear", (M: Mob, message: string) => void (M instanceof Living && hosts.get(M)?.onHear(message)));
// check_access(): the first subdermal ID among the programs
world.events.on("mobAllowed", (M: Mob, O: Obj, out: { granted: boolean }) => {
  const program = M instanceof Living ? hosts.get(M)?.programs.find((NP) => NP.type === `${PROGRAM_ROOT}/triggered/access`) : null;
  if (program?.activated && O.checkAccessList((program as NaniteProgram & { access: number[] }).access)) out.granted = true;
});
world.events.on("naniteScan", (M: Living, user: Mob, fullScan: boolean) => void hosts.get(M)?.scan(user, fullScan));
// COMSIG_NANITE_SIGNAL and COMSIG_NANITE_COMM_SIGNAL
export const naniteSignal = (M: Atom, code: number, source: string) => void (M instanceof Living && hosts.get(M)?.receiveSignal(code, source));
export const naniteCommSignal = (M: Atom, commCode: number, message: string) => void (M instanceof Living && hosts.get(M)?.receiveCommSignal(commCode, message));

// Assemblies (code/modules/assembly: assembly.dm, holder.dm, signaler.dm, igniter.dm, timer.dm, proximity.dm).
// Small devices that do one thing when activated and pass a pulse on. Two unsecured assemblies screw together into
// a holder, where one going off activates the other; an attachable assembly can be wired into a door or machine
// (wires.ts), or fitted to a bomb, grenade or transfer valve, which then hears its pulses. Signalers talk over
// SSradio by frequency and code, timers count down and go off, proximity sensors go off when something moves near
// them once armed, and igniters spark and heat their tile.
import { playSoundLocal } from "../../engine/sound";
import { logBomber } from "../bomber_log";
import { resolvedVars } from "../../engine/typetree";
import { logSignaler } from "../../admin/secrets_logs";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { addFingerprint } from "../forensics";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { openUI, updateUIs, type UIHost } from "../ui";
import { doSparks } from "../effects/effects";
import { ProximityMonitor } from "../effects/proximity";
import { SSradio, Signal, RADIO_SIGNALER, type RadioFrequency } from "../radio_frequency";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";
import { Living } from "../mobs/living";
import { setSuicide, suicideLog } from "../mobs/suicide";
import { pTheir, pThem, pThey, pTheyre, theName } from "../util";


/** Something an assembly (or assembly holder) is fitted to, which hears its pulses (the holder's master) */
export interface PulseTarget {
  assemblyPulsed(device: Item, from: Assembly): void;
}

export const WIRE_RECEIVE = 1 << 0;
export const WIRE_PULSE = 1 << 1;
export const WIRE_PULSE_SPECIAL = 1 << 2;
export const WIRE_RADIO_RECEIVE = 1 << 3;
export const WIRE_RADIO_PULSE = 1 << 4;
/** ASSEMBLY_BEEP_VOLUME */
const ASSEMBLY_BEEP_VOLUME = 5;
export const FREQ_SIGNALER = 1457;
export const DEFAULT_SIGNALER_CODE = 30;

/** format_frequency(): 1457 as "145.7" */
const formatFrequency = (f: number) => (f / 10).toFixed(1);

/** /obj/item/assembly */
export class Assembly extends Item implements UIHost {
  override type = "/obj/item/assembly";
  /** is_position_sensitive: has its own icon for each side of a holder */
  isPositionSensitive = false;
  secured = true;
  /** The overlays that show on the holder too */
  attachedOverlays: string[] = [];
  /** The holder it is in (assembly_holder), named apart from the mob holding it */
  pair: AssemblyHolder | null = null;
  /** wire_type: which pulses it takes and gives */
  wireType = WIRE_RECEIVE | WIRE_PULSE;
  /** attachable: whether it can be attached to wires */
  attachable = false;
  /** The wires it is attached to, if any (wires.ts) */
  connected: { pulseAssembly(S: Item): boolean } | null = null;
  /** next_activate: spam control, in milliseconds of world.time */
  nextActivate = 0;
  uiKind = "assembly";
  uiSize: [number, number] = [300, 220];

  /** get_part_rating() */
  override getPartRating() {
    return 1;
  }
  onAttach() {}
  /** on_detach(): out of the holder, onto the floor */
  onDetach(): boolean {
    if (!this.pair) return false;
    this.forceMove(this.pair.getTurf());
    this.pair = null;
    return true;
  }
  /** holder_movement() */
  holderMovement(): boolean {
    if (!this.pair) return false;
    this.dir = this.pair.dir;
    return true;
  }
  /** is_secured() */
  isSecured(user: Mob): boolean {
    if (!this.secured) {
      user.toChat(`<span class='warning'>The ${escapeHtml(this.name)} is unsecured!</span>`);
      return false;
    }
    return true;
  }
  /** pulsed(): another assembly acting on this one; radio says where it came from */
  pulsed(radio = false): boolean {
    if (this.wireType & WIRE_RECEIVE) queueMicrotask(() => this.activate());
    if (radio && this.wireType & WIRE_RADIO_RECEIVE) queueMicrotask(() => this.activate());
    return true;
  }
  /** pulse(): this device acting on another: its wire, or the other side of its holder (and the holder's master) */
  pulse(radio = false): boolean {
    void radio;
    if (this.connected && this.wireType) {
      this.connected.pulseAssembly(this);
      return true;
    }
    if (this.pair && this.wireType & WIRE_PULSE) this.pair.processActivation(this, true, false);
    if (this.pair && this.wireType & WIRE_PULSE_SPECIAL) this.pair.processActivation(this, false, true);
    // Fitted straight to a device (a transfer valve, a tank bomb, a chem grenade): it is the holder here
    if (!this.pair && this.loc && (this.loc as Partial<PulseTarget>).assemblyPulsed) (this.loc as unknown as PulseTarget).assemblyPulsed(this, this);
    world.events.emit("assemblyPulse", this);
    return true;
  }
  /** activate(): what the device does; false while cooling down or unsecured */
  activate(): boolean {
    if (this.destroyed || !this.secured || this.nextActivate > world.time) return false;
    this.nextActivate = world.time + 3000;
    return true;
  }
  /** toggle_secure() */
  toggleSecure(): boolean {
    this.secured = !this.secured;
    this.updateIcon();
    return this.secured;
  }
  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (W instanceof Assembly) {
      const A = W;
      if (!A.secured && !this.secured) {
        const holder = world.spawn<AssemblyHolder>("/obj/item/assembly_holder", this.getTurf());
        holder.assemble(this, A, user);
        user.toChat(`<span class='notice'>You attach and secure ${escapeHtml(A.name)} to ${escapeHtml(this.name)}!</span>`);
      } else user.toChat("<span class='warning'>Both devices must be in attachable mode to be attached together.</span>");
      return true;
    }
    if (W.isTool("screwdriver")) {
      user.toChat(this.toggleSecure() ? `<span class='notice'>${escapeHtml(this.name)} is ready!</span>` : `<span class='notice'>${escapeHtml(this.name)} can now be attached!</span>`);
      return true;
    }
    return super.attackBy(W, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>${escapeHtml(this.name)} ${this.secured ? "is secured and ready to be used!" : "can be attached to other things."}</span>`);
    return l;
  }
  override attackSelf(user: Mob) {
    if (!user) return;
    openUI(user, this);
  }
  uiData(_user: Mob): unknown {
    return { kind: "none" };
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean | void {}
  /** canUseTopic(BE_CLOSE) */
  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user.adjacent(this) || this.isInside(user));
  }
  isInside(m: Mob) {
    for (let l = this.loc; l; l = l.loc) if (l === m) return true;
    return false;
  }
  /** The triple beep heard by those in range */
  beep(hearingRange: number) {
    this.audibleMessage("*beep* *beep* *beep*", hearingRange);
    const T = this.getTurf();
    if (!T) return;
    for (const m of world.mobsInView(T, hearingRange)) playSoundLocal(m, T, "sound/machines/triple_beep.ogg", ASSEMBLY_BEEP_VOLUME, true);
  }
  /** update_icon(): its own overlays, and the holder's */
  override updateIcon() {
    super.updateIcon();
    this.pair?.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return this.attachedOverlays.map((state) => ({ icon: this.icon, state }));
  }
}

// ---- signaler.dm ----

/** /obj/item/assembly/signaler */
export class Signaler extends Assembly {
  override type = "/obj/item/assembly/signaler";
  override attachable = true;
  /** wires: the original sets this (not wire_type) to the radio flags, and receive_signal() checks it */
  wires = WIRE_RECEIVE | WIRE_PULSE | WIRE_RADIO_PULSE | WIRE_RADIO_RECEIVE;
  code = DEFAULT_SIGNALER_CODE;
  frequency = FREQ_SIGNALER;
  delay = 0;
  radioConnection: RadioFrequency | null = null;
  hearingRange = 1;
  /** Whoever swallowed it: the next signal kills them */
  suicider: Living | null = null;

  override initialize() {
    super.initialize();
    this.setFrequency(this.frequency);
  }
  /** suicide_act(): eaten, it waits for a signal */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} eats ${theName(escapeHtml(this.name))}! If it is signaled, ${pThey(user)} will die!</span>`);
    this.playSound("sound/items/eatfood.ogg", 50, true);
    user.unequip(this, true);
    this.forceMove(user);
    if (user instanceof Living) this.suicider = user;
    return SuicideDamage.ManualNonlethal;
  }
  /** manual_suicide() */
  manualSuicide(user: Living) {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)}'s ${escapeHtml(this.name)} receives a signal, killing ${pThem(user)} instantly!</span>`);
    // It sends an electrical pulse to their heart, killing them. Or something
    user.adjustOxyLoss(200);
    user.death(false);
    setSuicide(user, true);
    suicideLog(user);
  }
  override destroy() {
    SSradio.removeObject(this, this.frequency);
    super.destroy();
  }
  override activate() {
    if (!super.activate()) return false;
    this.signal();
    return true;
  }
  override attackBy(W: Item, user: Mob) {
    if (W instanceof Signaler) {
      const signaler2 = W;
      if (this.secured && signaler2.secured) {
        this.code = signaler2.code;
        this.setFrequency(signaler2.frequency);
        user.toChat(`You transfer the frequency and code of ${escapeHtml(signaler2.name)} to ${escapeHtml(this.name)}`);
      }
    }
    return super.attackBy(W, user);
  }
  /** signal(): posts the code on its frequency; the last signalers are logged */
  signal(user: Mob | null = null) {
    if (!this.radioConnection) return;
    this.radioConnection.postSignal(this, new Signal({ code: this.code }));
    const T = this.getTurf();
    if (user && T) {
      logSignaler(`${user.userkey ?? user.name} used ${this.name} @ location (${T.x},${T.y},${T.z}) : ${formatFrequency(this.frequency)}/${this.code}`);
      log(LogCategory.Game, `${user.userkey} signaled ${formatFrequency(this.frequency)}/${this.code} at ${T.x},${T.y},${T.z}`);
    }
  }
  /** receive_signal(): the right code pulses it and it beeps */
  receiveSignal(signal: Signal): boolean {
    if (!signal || signal.data.code !== this.code) return false;
    if (!(this.wires & WIRE_RADIO_RECEIVE)) return false;
    if (this.suicider) this.manualSuicide(this.suicider);
    this.pulse(true);
    this.beep(this.hearingRange);
    return true;
  }
  /** set_frequency() */
  setFrequency(newFrequency: number) {
    SSradio.removeObject(this, this.frequency);
    this.frequency = newFrequency;
    this.radioConnection = SSradio.addObject(this, this.frequency, RADIO_SIGNALER);
  }
  override uiData(user: Mob) {
    if (!this.secured) return { kind: "none", unsecured: true, user: user.id };
    return { kind: "signaler", frequency: this.frequency, code: this.code };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.isSecured(user)) return false;
    if (action === "send") queueMicrotask(() => this.signal(user));
    // sanitize_frequency(): between 120.1 and 159.9, odd tenths only
    else if (action === "freq") {
      let f = Math.round(Number(params.value) || FREQ_SIGNALER);
      f = Math.max(1201, Math.min(1599, f));
      if (f % 2 === 0) f += 1;
      this.setFrequency(f);
    } else if (action === "code") this.code = Math.max(1, Math.min(100, Math.round(Number(params.value) || 1)));
    else return false;
    return true;
  }
}

/** /obj/item/assembly/signaler/cyborg: part of the cyborg, so it can't be taken apart */
export class CyborgSignaler extends Signaler {
  override type = "/obj/item/assembly/signaler/cyborg";
  override attackBy() {
    return false;
  }
  override async screwdriverAct() {
    return false;
  }
}

/** /obj/item/assembly/signaler/receiver: a signaler with an off switch that pulsing it flips */
export class Receiver extends Signaler {
  override type = "/obj/item/assembly/signaler/receiver";
  on = false;
  /** toggle_safety() */
  toggleSafety() {
    this.on = !this.on;
  }
  override activate() {
    this.toggleSafety();
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The radio receiver is ${this.on ? "on" : "off"}.</span>`);
    return l;
  }
  override receiveSignal(signal: Signal) {
    if (!this.on) return false;
    return super.receiveSignal(signal);
  }
}

// ---- igniter.dm ----

/** /obj/item/assembly/igniter */
export class Igniter extends Assembly {
  override type = "/obj/item/assembly/igniter";
  override heat = 1000;
  override activate() {
    if (!super.activate()) return false;
    const location = this.getTurf();
    if (location) world.events.emit("hotspotExpose", location, 1000, 1000);
    doSparks(2, false, this);
    return true;
  }
  override attackSelf(_user: Mob) {
    this.activate();
  }
  /** ignition_effect(): a spark and it catches */
  override ignitionEffect(A: Atom, user: Mob): string {
    const out = `<span class='notice'>${escapeHtml(user.name)} fiddles with ${escapeHtml(this.name)}, and manages to light ${escapeHtml(A.name)}.</span>`;
    this.activate();
    addFingerprint(this, user);
    return out;
  }
}

// ---- timer.dm ----

/** /obj/item/assembly/timer: counts down a second at a time, then pulses; it can loop */
export class Timer extends Assembly {
  override type = "/obj/item/assembly/timer";
  override attachable = true;
  timing = false;
  time = 5;
  savedTime = 5;
  loop = false;
  hearingRange = 3;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The timer is ${this.timing ? `counting down from ${this.time}` : `set for ${this.time} seconds`}.</span>`);
    return l;
  }
  /** suicide_act(): started, and the time running out kills its holder whatever happens to the timer */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)} looks at the timer and decides ${pTheir(user)} fate! It looks like ${pTheyre(user)} going to commit suicide!</span>`);
    this.activate();
    if (user instanceof Living) {
      this.addTimer(() => {
        user.visibleMessage(`<span class='suicide'>${escapeHtml(user.name)}'s time is up!</span>`);
        user.adjustOxyLoss(200);
        user.death(false);
      }, this.time * 1000);
    }
    return SuicideDamage.Manual;
  }
  override activate() {
    if (!super.activate()) return false;
    this.timing = !this.timing;
    this.updateIcon();
    return true;
  }
  override toggleSecure() {
    this.secured = !this.secured;
    if (this.secured) SSobj.processing.add(this);
    else {
      this.timing = false;
      SSobj.processing.delete(this);
    }
    this.updateIcon();
    return this.secured;
  }
  /** timer_end() */
  timerEnd() {
    if (!this.secured || this.nextActivate > world.time) return false;
    this.pulse(false);
    this.beep(this.hearingRange);
    if (this.loop) this.timing = true;
    this.updateIcon();
    return true;
  }
  process() {
    if (!this.timing) return;
    this.time--;
    if (this.time <= 0) {
      this.timing = false;
      this.timerEnd();
      this.time = this.savedTime;
    }
    updateUIs(this);
  }
  override updateIcon() {
    this.attachedOverlays = this.timing ? ["timer_timing"] : [];
    super.updateIcon();
  }
  override uiData(user: Mob) {
    if (!this.secured) return { kind: "none", unsecured: true, user: user.id };
    return { kind: "timer", timing: this.timing, time: this.time, loop: this.loop };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.isSecured(user)) return false;
    switch (action) {
      case "toggle":
        this.timing = !this.timing;
        if (this.timing && this.pair?.loc?.isType("/obj/item/transfer_valve")) logBomber(user, "activated a", this, `attachment on ${this.pair.loc.name}`);
        this.updateIcon();
        break;
      case "loop":
        this.loop = !this.loop;
        break;
      case "tp":
        this.time = Math.min(Math.max(Math.round(this.time + Number(params.value)), 1), 600);
        this.savedTime = this.time;
        break;
      case "time":
        this.time = this.savedTime = Math.min(Math.max(Math.round(Number(params.value) || 1), 1), 600);
        break;
      default:
        return false;
    }
    return true;
  }
}

// ---- proximity.dm ----

/** /obj/item/assembly/prox_sensor: once armed, anything moving within its range sets it off */
export class ProxSensor extends Assembly {
  override type = "/obj/item/assembly/prox_sensor";
  override attachable = true;
  scanning = false;
  timing = false;
  time = 10;
  sensitivity = 1;
  hearingRange = 3;
  proximityMonitor: ProximityMonitor | null = null;

  override initialize() {
    super.initialize();
    this.proximityMonitor = new ProximityMonitor(this, 0);
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    super.destroy();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The proximity sensor is ${this.timing ? "arming" : this.scanning ? "armed" : "disarmed"}.</span>`);
    return l;
  }
  override activate() {
    if (!super.activate()) return false;
    // Only the flag: the monitor keeps watching its range
    if (!this.scanning) this.timing = !this.timing;
    else this.scanning = false;
    this.updateIcon();
    return true;
  }
  override onDetach(): boolean {
    if (!super.onDetach()) return false;
    this.proximityMonitor?.setHost(this, this);
    return true;
  }
  override toggleSecure() {
    this.secured = !this.secured;
    if (!this.secured) {
      if (this.scanning) {
        // toggle_scan() refuses once unsecured, so the sensor stays armed
        this.toggleScan(false);
        this.proximityMonitor?.setHost(this, this);
      }
      this.timing = false;
      SSobj.processing.delete(this);
    } else {
      SSobj.processing.add(this);
      if (this.loc) this.proximityMonitor?.setHost(this.loc, this);
    }
    this.updateIcon();
    return this.secured;
  }
  /** HasProximity() */
  override hasProximity(AM: Movable) {
    if (AM.isType("/obj/effect/beam")) return;
    this.sense();
  }
  /** sense() */
  sense(): boolean {
    if (!this.scanning || !this.secured || this.nextActivate > world.time) return false;
    this.pulse(false);
    this.beep(this.hearingRange);
    this.nextActivate = world.time + 3000;
    return true;
  }
  process() {
    if (!this.timing) return;
    this.time--;
    if (this.time <= 0) {
      this.timing = false;
      this.toggleScan(true);
      this.time = 10;
    }
    updateUIs(this);
  }
  /** toggle_scan(): the proximity monitor watches its sensitivity range while scanning */
  toggleScan(scan: boolean) {
    if (!this.secured) return false;
    this.scanning = scan;
    this.proximityMonitor?.setRange(this.scanning ? this.sensitivity : 0);
    this.updateIcon();
    return true;
  }
  /** sensitivity_change(): changing the range while armed checks it straight away */
  sensitivityChange(value: number) {
    const sense = Math.min(Math.max(this.sensitivity + value, 0), 5);
    this.sensitivity = sense;
    if (this.scanning && this.proximityMonitor?.setRange(sense)) this.sense();
  }
  override updateIcon() {
    this.attachedOverlays = [];
    if (this.timing) this.attachedOverlays.push("prox_timing");
    if (this.scanning) this.attachedOverlays.push("prox_scanning");
    super.updateIcon();
  }
  override uiData(user: Mob) {
    if (!this.secured) return { kind: "none", unsecured: true, user: user.id };
    return { kind: "prox", timing: this.timing, scanning: this.scanning, time: this.time, sensitivity: this.sensitivity };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.isSecured(user)) return false;
    switch (action) {
      case "sense":
        this.sensitivityChange(params.value === "up" ? 1 : -1);
        break;
      case "scan":
        this.toggleScan(!this.scanning);
        break;
      case "arm":
        this.timing = !this.timing;
        this.updateIcon();
        break;
      case "tp":
        this.time = Math.min(Math.max(Math.round(this.time + Number(params.value)), 0), 600);
        break;
      case "time":
        this.time = Math.min(Math.max(Math.round(Number(params.value) || 0), 0), 600);
        break;
      default:
        return false;
    }
    return true;
  }
}

// ---- holder.dm ----

/** /obj/item/assembly_holder: two assemblies screwed together */
export class AssemblyHolder extends Item {
  override type = "/obj/item/assembly_holder";
  left: Assembly | null = null;
  right: Assembly | null = null;

  /** assemble() */
  assemble(A: Assembly, A2: Assembly, user: Mob | null) {
    this.attach(A, user);
    this.attach(A2, user);
    this.name = `${A.name}-${A2.name} assembly`;
    SSblackbox.recordFeedback(FeedbackType.Tally, "assembly_made", 1, `${resolvedVars(A.type).name}-${resolvedVars(A2.type).name}`);
    this.updateIcon();
  }
  /** attach() */
  attach(A: Assembly, user: Mob | null) {
    if (user?.held.includes(A)) user.transferItemTo(A, this);
    else A.forceMove(this);
    A.pair = this;
    A.toggleSecure();
    if (!this.left) this.left = A;
    else this.right = A;
    A.holderMovement();
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.left) {
      o.push({ icon: this.icon, state: `${this.left.iconState}_left` });
      for (const O of this.left.attachedOverlays) o.push({ icon: this.icon, state: `${O}_l` });
    }
    if (this.right) {
      if (this.right.isPositionSensitive) {
        o.push({ icon: this.icon, state: `${this.right.iconState}_right` });
        for (const O of this.right.attachedOverlays) o.push({ icon: this.icon, state: `${O}_r` });
      } else {
        // The left-hand sprite, mirrored
        o.push({ icon: this.icon, state: `${this.right.iconState}_left`, flipX: true } as Overlay);
        for (const O of this.right.attachedOverlays) o.push({ icon: this.icon, state: `${O}_l`, flipX: true } as Overlay);
      }
    }
    return o;
  }
  override updateIcon() {
    super.updateIcon();
    // The master it is fitted to shows it
    (this.loc as (Atom & { assemblyPulsed?: unknown; updateIcon?(): void }) | null)?.assemblyPulsed && (this.loc as Atom).updateIcon();
  }
  override crossed(AM: Movable, old: Atom | null) {
    this.left?.crossed(AM, old);
    this.right?.crossed(AM, old);
  }
  /** on_found(): a mousetrap in it goes off on whoever finds it */
  onFound(finder: Mob): boolean {
    let r = false;
    for (const A of [this.left, this.right]) r = !!(A as Assembly & { onFound?(f: Mob): boolean } | null)?.onFound?.(finder) || r;
    return r;
  }
  /** setDir(): the parts turn with it */
  setDir(d: number) {
    this.dir = d;
    this.left?.holderMovement();
    this.right?.holderMovement();
  }
  override attackBy(W: Item, user: Mob): boolean | Promise<boolean> {
    if (W.isTool("screwdriver")) {
      user.toChat(`<span class='notice'>You disassemble ${escapeHtml(this.name)}!</span>`);
      if (this.left) {
        this.left.onDetach();
        this.left = null;
      }
      if (this.right) {
        this.right.onDetach();
        this.right = null;
      }
      this.qdel();
      return true;
    }
    return super.attackBy(W, user);
  }
  override async attackSelf(user: Mob) {
    if (!this.left || !this.right) {
      user.toChat("<span class='danger'>Assembly part missing!</span>");
      return;
    }
    // Two of the same kind would share a window, so the user picks a side
    if (this.left.isType(this.right.type)) {
      const { prompts } = await import("../input");
      const side = await prompts.alert(user, "Which side would you like to use?", "", ["Left", "Right"]);
      if (side === "Left") this.left.attackSelf(user);
      else if (side === "Right") this.right.attackSelf(user);
      return;
    }
    this.left.attackSelf(user);
    this.right.attackSelf(user);
  }
  /** process_activation(): one side went off; the other side is pulsed, and the master hears it */
  processActivation(D: Assembly | null, normal = true, special = true): boolean {
    if (!D) return false;
    if (normal && this.right && this.left) {
      if (this.right !== D) this.right.pulsed(false);
      if (this.left !== D) this.left.pulsed(false);
    }
    void special;
    // master.receive_signal(): what the holder is fitted to (a tank, a grenade, a transfer valve)
    const master = this.loc as (Partial<PulseTarget> & Atom) | null;
    if (master?.assemblyPulsed) master.assemblyPulsed(this, D);
    return true;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const a of [this.left, this.right]) if (a) l.push(...a.examine(user).slice(1));
    return l;
  }
}

registerType("/obj/item/assembly", Assembly);
registerType("/obj/item/assembly/signaler", Signaler);
registerType("/obj/item/assembly/signaler/cyborg", CyborgSignaler);
registerType("/obj/item/assembly/signaler/receiver", Receiver);
registerType("/obj/item/assembly/igniter", Igniter);
registerType("/obj/item/assembly/timer", Timer);
registerType("/obj/item/assembly/prox_sensor", ProxSensor);
registerType("/obj/item/assembly_holder", AssemblyHolder);

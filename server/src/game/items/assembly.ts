// Assemblies: signalers, igniters, timers, proximity sensors, and the holder that pairs two of them up.
// Ported (simplified) from modules/assembly/*.dm. signal a door wire, rig a timer to an igniter, strap the
// lot to a plasma tank... you know the drill. Please don't bomb the bar
import { logSignaler } from "../../admin/secrets_logs";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { doSparks } from "../effects/effects";
import { log, LogCategory } from "../../log";

/** Something an assembly (or assembly holder) can be plugged into */
export interface PulseTarget {
  assemblyPulsed(device: Item, from: Assembly): void;
}

export const FREQ_SIGNALER = 1457;
export const DEFAULT_SIGNALER_CODE = 30;

export class Assembly extends Item implements UIHost {
  override type = "/obj/item/assembly";
  /** secured = ready to use. Unsecured (screwdriver) = can be attached to stuff */
  secured = true;
  /** The assembly_holder we're in, if any (not `holder`, that's the mob holding us) */
  pair: AssemblyHolder | null = null;
  /** Original 3 second cooldown between activations, so you can't machine gun it */
  nextActivate = 0;
  uiKind = "assembly";
  uiSize: [number, number] = [300, 220];

  /** Do your thing. Returns false if on cooldown or not ready */
  activate(): boolean {
    if (this.destroyed || !this.secured || Date.now() < this.nextActivate) return false;
    this.nextActivate = Date.now() + 3000;
    return true;
  }
  /** We went off: tell whatever we're attached to */
  pulse() {
    // Whatever we're plugged into (a door wire, a transfer valve, a tank bomb) gets the pulse
    if (this.pair) this.pair.processActivation(this);
    else if (this.loc && (this.loc as Partial<PulseTarget>).assemblyPulsed) (this.loc as unknown as PulseTarget).assemblyPulsed(this, this);
    world.events.emit("assemblyPulse", this);
  }
  toggleSecure() {
    this.secured = !this.secured;
    this.updateIcon();
    return this.secured;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      user.toChat(this.toggleSecure() ? `<span class='notice'>${escapeHtml(this.name)} is ready!</span>` : `<span class='notice'>${escapeHtml(this.name)} can now be attached!</span>`);
      return true;
    }
    if (item instanceof Assembly) {
      if (this.secured || item.secured) {
        user.toChat("<span class='warning'>Both devices must be in attachable mode to be attached together.</span>");
        return true;
      }
      const h = world.spawn<AssemblyHolder>("/obj/item/assembly_holder", this.getTurf());
      const inHand = user.isHolding(this);
      h.assemble(this, item, user);
      if (inHand) user.putInHand(h, user.activeHand);
      user.toChat(`<span class='notice'>You attach and secure ${escapeHtml(item.name)} to ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>${escapeHtml(this.name)} ${this.secured ? "is secured and ready to be used!" : "can be attached to other things."}</span>`);
    return l;
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  uiData(_user: Mob): unknown {
    return { kind: "none" };
  }
  uiAct(_user: Mob, _action: string, _params: Record<string, unknown>): boolean | void {}
  uiCanUse(user: Mob) {
    return !user.incapacitated() && (user.adjacent(this) || this.getTurf() === user.getTurf() || this.isInside(user));
  }
  isInside(m: Mob) {
    for (let l = this.loc; l; l = l.loc) if (l === m) return true;
    return false;
  }
  beep() {
    this.audibleMessage("*beep* *beep* *beep*", 1);
    this.playSound("sound/machines/triple_beep.ogg", 15, true);
  }
}

// ---- signaler ----
const byFreq = new Map<number, Set<Signaler>>();

export class Signaler extends Assembly {
  override type = "/obj/item/assembly/signaler";
  code = DEFAULT_SIGNALER_CODE;
  frequency = FREQ_SIGNALER;
  override initialize() {
    super.initialize();
    this.setFrequency(this.frequency);
  }
  setFrequency(f: number) {
    byFreq.get(this.frequency)?.delete(this);
    this.frequency = Math.max(1201, Math.min(1599, Math.round(f)));
    if (!byFreq.has(this.frequency)) byFreq.set(this.frequency, new Set());
    byFreq.get(this.frequency)!.add(this);
  }
  override qdel() {
    byFreq.get(this.frequency)?.delete(this);
    super.qdel();
  }
  override activate() {
    if (!super.activate()) return false;
    this.signal();
    return true;
  }
  signal(user?: Mob | null) {
    const t = this.getTurf();
    if (user) {
      log(LogCategory.Game, `${user.ckey} signaled ${(this.frequency / 10).toFixed(1)}/${this.code} at ${t?.x},${t?.y},${t?.z}`);
      logSignaler(`${user.ckey ?? user.name} used ${this.name} @ location (${t?.x},${t?.y},${t?.z}) : ${(this.frequency / 10).toFixed(1)}/${this.code}`);
    }
    for (const s of [...(byFreq.get(this.frequency) ?? [])]) if (s !== this && !s.destroyed && s.code === this.code) s.receive();
  }
  receive() {
    if (this.isType("/obj/item/assembly/signaler/receiver") && !(this as unknown as Receiver).on) return;
    this.pulse();
    this.beep();
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Signaler && !(item instanceof Assembly && item.isType("/obj/item/assembly/signaler/anomaly"))) {
      if (this.secured && item.secured) {
        this.code = item.code;
        this.setFrequency(item.frequency);
        user.toChat(`You transfer the frequency and code of ${escapeHtml(item.name)} to ${escapeHtml(this.name)}`);
        return true;
      }
    }
    return super.attackBy(item, user);
  }
  override uiData() {
    return { kind: "signaler", frequency: this.frequency, code: this.code };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "send") this.signal(user);
    else if (action === "freq") this.setFrequency(Number(params.value) || FREQ_SIGNALER);
    else if (action === "code") this.code = Math.max(1, Math.min(100, Math.round(Number(params.value) || 1)));
    else return false;
    return true;
  }
}

/** grenade-embedded signaler: has an off switch. pulse it to toggle */
export class Receiver extends Signaler {
  override type = "/obj/item/assembly/signaler/receiver";
  on = false;
  override activate() {
    this.on = !this.on;
    return true;
  }
}

// ---- igniter ----
export class Igniter extends Assembly {
  override type = "/obj/item/assembly/igniter";
  override heat = 1000;
  override activate() {
    if (!super.activate()) return false;
    const t = this.getTurf();
    if (t) world.events.emit("heatSource", t, 1000);
    doSparks(2, this);
    // Strapped to a tank? That's a tank bomb, and this is the moment of truth
    const tank = this.pair?.loc as (Partial<{ ignite(): void }> & object) | null | undefined;
    if (tank?.ignite) tank.ignite();
    return true;
  }
  override attackSelf(user: Mob) {
    void user;
    this.activate();
  }
}

// ---- timer ----
export class Timer extends Assembly {
  override type = "/obj/item/assembly/timer";
  timing = false;
  time = 5;
  savedTime = 5;
  loop = false;
  override activate() {
    if (!super.activate()) return false;
    this.timing = !this.timing;
    if (this.timing) SSobj.processing.add(this);
    this.updateIcon();
    return true;
  }
  process() {
    if (!this.timing) return PROCESS_KILL;
    this.time -= 1; // SSobj fires once a second
    if (this.time > 0) return;
    this.timing = this.loop;
    this.time = this.savedTime;
    this.pulse();
    this.beep();
    this.updateIcon();
    updateUIs(this);
    if (!this.timing) return PROCESS_KILL;
  }
  override buildOverlays(): Overlay[] {
    return this.timing ? [{ icon: this.icon, state: "timer_timing" }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The timer is ${this.timing ? `counting down from ${this.time}` : `set for ${this.time} seconds`}.</span>`);
    return l;
  }
  override uiData() {
    return { kind: "timer", timing: this.timing, time: this.time, loop: this.loop };
  }
  override uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "toggle") {
      this.timing = !this.timing;
      if (this.timing) {
        SSobj.processing.add(this);
        log(LogCategory.Game, `${user.ckey} started a timer (${this.time}s) at ${this.x},${this.y},${this.z}`);
      }
      this.updateIcon();
    } else if (action === "time") {
      this.time = this.savedTime = Math.max(1, Math.min(600, Math.round(Number(params.value) || 1)));
    } else if (action === "loop") this.loop = !this.loop;
    else return false;
    return true;
  }
}

// ---- proximity sensor ----
export class ProxSensor extends Assembly {
  override type = "/obj/item/assembly/prox_sensor";
  scanning = false;
  timing = false;
  time = 10;
  sensitivity = 1;
  override activate() {
    if (!super.activate()) return false;
    this.timing = !this.timing;
    SSobj.processing.add(this);
    this.updateIcon();
    return true;
  }
  process() {
    if (this.timing) {
      if (--this.time <= 0) {
        this.timing = false;
        this.time = 10;
        this.scanning = true;
        this.updateIcon();
        updateUIs(this);
      }
      return;
    }
    if (!this.scanning) return PROCESS_KILL;
    // Anyone walking around in range sets it off. Don't stand next to your own mine
    const t = this.getTurf();
    if (!t) return;
    for (const m of world.mobsInView(t, this.sensitivity)) {
      if (!(m instanceof Living) || this.isInside(m) || Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) > this.sensitivity) continue;
      this.sense();
      break;
    }
  }
  sense() {
    if (!this.secured || !this.scanning || Date.now() < this.nextActivate) return;
    this.nextActivate = Date.now() + 3000;
    this.pulse();
    this.beep();
  }
  override crossed(thing: Movable) {
    if (thing instanceof Living) this.sense();
  }
  override buildOverlays(): Overlay[] {
    return this.timing ? [{ icon: this.icon, state: "prox_timing" }] : this.scanning ? [{ icon: this.icon, state: "prox_scanning" }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The proximity sensor is ${this.timing ? "arming" : this.scanning ? "armed" : "disarmed"}.</span>`);
    return l;
  }
  override uiData() {
    return { kind: "prox", timing: this.timing, scanning: this.scanning, time: this.time, sensitivity: this.sensitivity };
  }
  override uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "scan") {
      this.scanning = !this.scanning;
      if (this.scanning) SSobj.processing.add(this);
    } else if (action === "arm") {
      this.timing = !this.timing;
      if (this.timing) SSobj.processing.add(this);
    } else if (action === "time") this.time = Math.max(1, Math.min(600, Math.round(Number(params.value) || 1)));
    else if (action === "sense") this.sensitivity = Math.max(0, Math.min(5, this.sensitivity + (params.value === "up" ? 1 : -1)));
    else return false;
    this.updateIcon();
    return true;
  }
}

// ---- the holder: two assemblies stuck together ----
export class AssemblyHolder extends Item {
  override type = "/obj/item/assembly_holder";
  left: Assembly | null = null;
  right: Assembly | null = null;
  assemble(a: Assembly, b: Assembly, user: Mob | null) {
    this.attach(a, user);
    this.attach(b, user);
    this.name = `${a.name}-${b.name} assembly`;
    this.updateIcon();
  }
  attach(a: Assembly, user: Mob | null) {
    if (user?.isHolding(a)) user.transferItemTo(a, this);
    else a.forceMove(this);
    a.pair = this;
    a.toggleSecure();
    if (!this.left) this.left = a;
    else this.right = a;
  }
  /** One side went off: the other side does its thing */
  processActivation(from: Assembly) {
    const other = from === this.left ? this.right : this.left;
    other?.activate();
    // The tank (or whatever) we're strapped to might care too
    if (this.loc && (this.loc as Partial<PulseTarget>).assemblyPulsed) (this.loc as unknown as PulseTarget).assemblyPulsed(this, from);
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.left) o.push({ icon: this.icon, state: `${this.left.iconState}_left` });
    if (this.right) o.push({ icon: this.icon, state: `${this.right.iconState}_right` });
    return o;
  }
  override crossed(thing: Movable, old: import("../../engine/atom").Atom | null) {
    this.left?.crossed(thing, old);
    this.right?.crossed(thing, old);
  }
  override attackSelf(user: Mob) {
    // Open whichever part has a window worth seeing
    for (const a of [this.left, this.right]) if (a && !(a instanceof Igniter)) return openUI(user, a);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      // Pop it apart
      const t = this.getTurf();
      for (const a of [this.left, this.right]) if (a) {
        a.pair = null;
        a.forceMove(t);
        a.secured = false;
        a.updateIcon();
      }
      this.left = this.right = null;
      user.toChat(`<span class='notice'>You disassemble ${escapeHtml(this.name)}!</span>`);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const a of [this.left, this.right]) if (a) l.push(...a.examine(user).slice(1));
    return l;
  }
}

registerType("/obj/item/assembly", Assembly);
registerType("/obj/item/assembly/signaler", Signaler);
registerType("/obj/item/assembly/signaler/receiver", Receiver);
registerType("/obj/item/assembly/igniter", Igniter);
registerType("/obj/item/assembly/timer", Timer);
registerType("/obj/item/assembly/prox_sensor", ProxSensor);
registerType("/obj/item/assembly_holder", AssemblyHolder);

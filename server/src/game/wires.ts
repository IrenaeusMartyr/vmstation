// Machine wiring, ported from datums/wires/_wires.dm. A holder (an air alarm, a vending machine...) has a set of
// named wires behind randomised colours. Wire colours are shared by every holder of the same type for the round,
// unless the set is randomized per instance. Cutting a wire calls on_cut(), mending it calls on_cut() with mend,
// and pulsing it with a multitool calls on_pulse(). Assemblies (signalers) can be clipped onto wires and pulse
// them when triggered. EMPs pulse a few wires at random.
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import type { Item } from "../engine/item";
import { openUI, type UIHost } from "./ui";
import { pick, prob, shuffle } from "./util";

export const WIRE_DUD_PREFIX = "__dud";
export const WIRE_ACTIVATE = "Activate";
export const WIRE_AI = "AI Connection";
export const WIRE_ALARM = "Alarm";
export const WIRE_AVOIDANCE = "Avoidance";
export const WIRE_BACKUP1 = "Auxiliary Power 1";
export const WIRE_BACKUP2 = "Auxiliary Power 2";
export const WIRE_BEACON = "Beacon";
export const WIRE_BOLTS = "Bolts";
export const WIRE_BOOM = "Boom";
export const WIRE_CAMERA = "Camera";
export const WIRE_CONTRABAND = "Contraband";
export const WIRE_DELAY = "Delay";
export const WIRE_DISABLE = "Disable";
export const WIRE_DISARM = "Disarm";
export const WIRE_HACK = "Hack";
export const WIRE_IDSCAN = "ID Scan";
export const WIRE_INTERFACE = "Interface";
export const WIRE_LAWSYNC = "AI Law Synchronization";
export const WIRE_LIGHT = "Bolt Lights";
export const WIRE_LIMIT = "Limiter";
export const WIRE_LOADCHECK = "Load Check";
export const WIRE_LOCKDOWN = "Lockdown";
export const WIRE_MOTOR1 = "Motor 1";
export const WIRE_MOTOR2 = "Motor 2";
export const WIRE_OPEN = "Open";
export const WIRE_PANIC = "Panic Siphon";
export const WIRE_POWER = "Power";
export const WIRE_POWER1 = "Main Power 1";
export const WIRE_POWER2 = "Main Power 2";
export const WIRE_PROCEED = "Proceed";
export const WIRE_RX = "Receive";
export const WIRE_RESET_MODULE = "Reset Module";
export const WIRE_SAFETY = "Safety";
export const WIRE_SHOCK = "High Voltage Ground";
export const WIRE_SIGNAL = "Signal";
export const WIRE_SPEAKER = "Speaker";
export const WIRE_STRENGTH = "Strength";
export const WIRE_THROW = "Throw";
export const WIRE_TIMING = "Timing";
export const WIRE_TX = "Transmit";
export const WIRE_UNBOLT = "Unbolt";
export const WIRE_ZAP = "High Voltage Circuit";
export const WIRE_ZAP1 = "High Voltage Circuit 1";
export const WIRE_ZAP2 = "High Voltage Circuit 2";

const MAXIMUM_EMP_WIRES = 3;
const POSSIBLE_COLORS = ["blue", "brown", "crimson", "cyan", "gold", "grey", "green", "magenta", "orange", "pink", "purple", "red", "silver", "violet", "white", "yellow"];
/** GLOB.wire_color_directory and wire_name_directory: colours shared by every holder of a type */
export const wireColorDirectory = new Map<string, Map<string, string>>();
export const wireNameDirectory = new Map<string, string>();

type Assembly = Item & { attachable?: boolean; connected?: Wires | null; onFound?(user: Mob): boolean };

/** is_wire_tool(): wirecutters, multitools and attachable assemblies open the wiring */
export function isWireTool(I: Item | null | undefined) {
  if (!I) return false;
  if (I.isTool("wirecutter") || I.isTool("multitool")) return true;
  return I.isType("/obj/item/assembly") && !!(I as Assembly).attachable;
}

/** /datum/wires */
export class Wires {
  /** The holder's type, so colours are common to all holders of it */
  holderType = "";
  /** The name shown in station blueprints */
  properName = "Unknown";
  wires: string[] = [];
  cutWires: string[] = [];
  /** colour -> wire */
  colors = new Map<string, string>();
  /** colour -> attached assembly */
  assemblies = new Map<string, Assembly>();
  /** Every instance gets its own colours (and the blueprints can't reveal them) */
  randomize = false;

  constructor(
    public holder: Atom,
    wires: string[] = [],
  ) {
    this.wires = [...wires];
  }

  /** New(): pick colours, or reuse the ones this holder type already has */
  setup() {
    if (this.randomize) this.randomizeColors();
    else {
      const known = wireColorDirectory.get(this.holderType);
      if (!known) {
        this.randomizeColors();
        wireColorDirectory.set(this.holderType, this.colors);
        wireNameDirectory.set(this.holderType, this.properName);
      } else this.colors = known;
    }
    return this;
  }

  destroy() {
    this.assemblies.clear();
  }

  addDuds(duds: number) {
    while (duds) {
      const dud = `${WIRE_DUD_PREFIX}${--duds}`;
      if (this.wires.includes(dud)) continue;
      this.wires.push(dud);
    }
  }

  randomizeColors() {
    const mine = [...POSSIBLE_COLORS];
    for (const wire of shuffle([...this.wires])) {
      const c = pick(mine);
      mine.splice(mine.indexOf(c), 1);
      this.colors.set(c, wire);
    }
  }
  shuffleWires() {
    this.colors = new Map();
    this.randomizeColors();
  }
  repair() {
    this.cutWires = [];
  }
  getWire(color: string) {
    return this.colors.get(color) ?? null;
  }
  getColorOfWire(wireType: string) {
    for (const [color, w] of this.colors) if (w === wireType) return color;
    return null;
  }
  getAttached(color: string) {
    return this.assemblies.get(color) ?? null;
  }
  isAttached(color: string) {
    return this.assemblies.has(color);
  }
  isCut(wire: string | null) {
    return !!wire && this.cutWires.includes(wire);
  }
  isColorCut(color: string) {
    return this.isCut(this.getWire(color));
  }
  isAllCut() {
    return this.cutWires.length === this.wires.length;
  }
  isDud(wire: string | null) {
    return !!wire && wire.startsWith(WIRE_DUD_PREFIX);
  }
  isDudColor(color: string) {
    return this.isDud(this.getWire(color));
  }

  cut(wire: string | null, user: Mob | null = null) {
    if (!wire) return;
    if (this.isCut(wire)) {
      this.cutWires.splice(this.cutWires.indexOf(wire), 1);
      this.onCut(wire, true, user);
    } else {
      this.cutWires.push(wire);
      this.onCut(wire, false, user);
    }
  }
  cutColor(color: string, user: Mob | null = null) {
    this.cut(this.getWire(color), user);
  }
  cutRandom() {
    this.cut(pick(this.wires));
  }
  cutAll() {
    for (const wire of [...this.wires]) this.cut(wire);
  }
  pulse(wire: string | null, user: Mob | null = null) {
    if (!wire || this.isCut(wire)) return;
    this.onPulse(wire, user);
  }
  pulseColor(color: string, user: Mob | null = null) {
    this.pulse(this.getWire(color), user);
  }
  /** An attached assembly went off: pulse the wire it's on */
  pulseAssembly(S: Assembly) {
    for (const [color, A] of this.assemblies) {
      if (A === S) {
        this.pulseColor(color);
        return true;
      }
    }
    return false;
  }
  attachAssembly(color: string, S: Assembly) {
    if (!S || !S.isType("/obj/item/assembly") || !S.attachable || this.isAttached(color)) return null;
    this.assemblies.set(color, S);
    S.forceMove(this.holder);
    S.connected = this;
    return S;
  }
  detachAssembly(color: string) {
    const S = this.getAttached(color);
    if (!S) return null;
    this.assemblies.delete(color);
    S.connected = null;
    S.forceMove(this.holder.getTurf());
    return S;
  }
  empPulse() {
    let remaining = MAXIMUM_EMP_WIRES;
    for (const wire of shuffle([...this.wires])) {
      if (!prob(33)) continue;
      this.pulse(wire);
      if (!--remaining) break;
    }
  }

  // Overridden per holder
  interactable(_user: Mob) {
    return true;
  }
  getStatus(): string[] {
    return [];
  }
  onCut(_wire: string, _mend: boolean, _user: Mob | null) {}
  onPulse(_wire: string, _user: Mob | null) {}

  /** interact(): open the wiring panel; an attached assembly may be noticed */
  interact(user: Mob) {
    if (!this.interactable(user)) return;
    openUI(user, this.uiHost());
    for (const A of this.assemblies.values()) if (A.onFound?.(user)) return;
  }

  /** The window lives on the holder, as a second window next to the holder's own */
  private host: (Atom & UIHost) | null = null;
  uiHost(): Atom & UIHost {
    if (this.host) return this.host;
    const W = this;
    const host = Object.create(this.holder) as Atom & UIHost & { uiWindowKey: string };
    Object.assign(host, {
      uiWindowKey: "wires",
      uiKind: "airlock_wires",
      uiSize: [350, 150 + this.wires.length * 30],
      uiTitle: () => `${W.holder.name} wires`,
      uiCanUse: (user: Mob) => W.interactable(user) && !user.incapacitated() && user.adjacent(W.holder),
      uiData: (user: Mob) => W.uiData(user),
      uiAct: (user: Mob, action: string, params: Record<string, unknown>) => W.uiAct(user, action, params),
    });
    this.host = host;
    return host;
  }

  uiData(user: Mob) {
    // Admin ghosts and abductor multitools see what each wire does; blueprints do too, unless the wires are randomized
    const reveal = (user.isType("/mob/dead") && user.hasUnlimitedAccess()) || user.held.some((h) => h?.isType("/obj/item/multitool/abductor")) || (!this.randomize && user.held.some((h) => h?.isType("/obj/item/areaeditor/blueprints")));
    return {
      wires: [...this.colors.keys()].map((color) => ({
        color,
        wire: reveal && !this.isDudColor(color) ? this.getWire(color) : null,
        cut: this.isColorCut(color),
        attached: this.isAttached(color),
        signaler: this.isAttached(color),
      })),
      status: this.getStatus(),
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.interactable(user)) return false;
    const target = String(params.wire ?? params.color ?? "");
    const adminGhost = user.isType("/mob/dead") && user.hasUnlimitedAccess();
    const holding = (tool: string) => user.held.find((h) => h?.isTool(tool)) ?? null;
    switch (action) {
      case "cut": {
        const I = holding("wirecutter");
        if (!I && !adminGhost) return void user.toChat("<span class='warning'>You need wirecutters!</span>"), false;
        I?.playSound("sound/items/wirecutter.ogg", 20, true);
        this.cutColor(target, user);
        return true;
      }
      case "pulse": {
        const I = holding("multitool");
        if (!I && !adminGhost) return void user.toChat("<span class='warning'>You need a multitool!</span>"), false;
        I?.playSound("sound/weapons/empty.ogg", 20, true);
        this.pulseColor(target, user);
        return true;
      }
      case "attach": {
        if (this.isAttached(target)) {
          const I = this.detachAssembly(target);
          if (I) user.putInHand(I, user.activeHand);
          return !!I;
        }
        const I = user.getActiveHeld() as Assembly | null;
        if (!I?.isType("/obj/item/assembly")) return false;
        if (!I.attachable) return void user.toChat("<span class='warning'>You need an attachable assembly!</span>"), false;
        if (!user.unequip(I)) return false;
        if (!this.attachAssembly(target, I)) I.forceMove(user.getTurf());
        return true;
      }
    }
    return false;
  }
}

/** /datum/wires/explosive: every dud wire sets it off when cut or pulsed */
export abstract class ExplosiveWires extends Wires {
  override randomize = true; // Prevents wires from showing up on blueprints

  constructor(holder: Atom, wires: string[] = [], dudsNumber = 2) {
    super(holder, wires);
    this.addDuds(dudsNumber); // Duds also explode here.
    this.setup();
  }
  override onPulse(_wire: string, _user: Mob | null) {
    this.explode();
  }
  override onCut(_wire: string, _mend: boolean, _user: Mob | null) {
    this.explode();
  }
  abstract explode(): void;
}

/** attempt_wire_interaction(): open the wires if the holder has them and the user can reach it */
export function attemptWireInteraction(holder: Atom & { wires?: Wires | null }, user: Mob) {
  if (!holder.wires) return false;
  if (!user.adjacent(holder)) return false;
  holder.wires.interact(user);
  return true;
}

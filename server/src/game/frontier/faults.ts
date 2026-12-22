// Things that go wrong aboard (a departure, docs/2026-12-21-frontier.md). A ship with people on her wears: every few
// minutes a joint weeps, a junction shorts or something moves into the ducting, on a wall somewhere, and a shell that
// gets through starts one as often as not. Each takes a little off some part of the ship until somebody walks there
// with the right tools, and twice as much once it has been left five minutes. Looking at one says what it wants next.
import { EAST, NORTH, SOUTH, WEST } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { OpenTurf } from "../turfs/turfs";
import { hotspotExpose } from "../atmos/air";
import { doSparks } from "../effects/effects";
import { Carbon } from "../mobs/human";
import { CableCoil } from "../power/power";
import { Structure } from "../objects/structures";
import { pick, prob, rand } from "../util";
import { hands, jolt, kept, plantOf } from "./plant";
import { note, plantHooks, tellShip, type ShipState, type SystemId } from "./systems";

export const FAULT = "/obj/structure/ship_fault";
export const FAULT_ICONS = "icons/vm/space/ship_faults";

/** One thing to do to it: a tool, a length of cable or a bare hand */
interface Step {
  with: "wrench" | "screwdriver" | "wirecutter" | "crowbar" | "welder" | "multitool" | "cable" | "hand";
  /** What it wants, on looking; and what doing it looks like */
  wants: string;
  does: string;
}
interface FaultKind {
  id: string;
  name: string;
  desc: string;
  /** What the ship says when it starts */
  says: string;
  /** What it takes a part of, and how much */
  hits: SystemId | "units" | "coolant" | "air" | "pests";
  part: number;
  steps: Step[];
  sound: string;
}
export const FAULTS: FaultKind[] = [
  {
    id: "coolant", name: "weeping coolant joint", desc: "Blue rime, growing while you look at it. The tank is emptying itself into the wall.", says: "coolant pressure is dropping", hits: "coolant", part: 0.12, sound: "sound/effects/spray3.ogg",
    steps: [{ with: "wrench", wants: "The collar wants backing off with a <b>wrench</b>.", does: "backs off the collar" }, { with: "hand", wants: "The seal is out. Seat it again by <b>hand</b>.", does: "seats the seal" }, { with: "wrench", wants: "Now nip the collar up with the <b>wrench</b>.", does: "nips up the collar" }],
  },
  {
    id: "short", name: "shorted junction", desc: "A junction box with its door blown open, spitting. Rubber gloves, unless you like surprises.", says: "something is eating power", hits: "units", part: 1, sound: "sparks",
    steps: [{ with: "wirecutter", wants: "The burnt run wants <b>cutting</b> out.", does: "cuts out the burnt run" }, { with: "cable", wants: "It wants two lengths of <b>cable</b>.", does: "runs new cable" }, { with: "screwdriver", wants: "Close it up with a <b>screwdriver</b>.", does: "closes the box" }],
  },
  {
    id: "bearing", name: "hot bearing", desc: "A pump behind a plate, running dry. It has a voice, and it is getting higher.", says: "a feed pump is running hot", hits: "engines", part: 0.2, sound: "sound/effects/clang.ogg",
    steps: [{ with: "crowbar", wants: "Get the plate off with a <b>crowbar</b>.", does: "levers off the plate" }, { with: "wrench", wants: "The race wants easing with a <b>wrench</b>.", does: "eases the race" }],
  },
  {
    id: "breaker", name: "tripped breaker", desc: "A row of breakers, one of them hanging out by its spring.", says: "the gun rams have dropped out", hits: "guns", part: 0.25, sound: "sound/machines/terminal_off.ogg",
    steps: [{ with: "multitool", wants: "Find the bad one with a <b>multitool</b>.", does: "goes along the row with a multitool" }, { with: "hand", wants: "Throw it back over by <b>hand</b>.", does: "throws the breaker" }],
  },
  {
    id: "relay", name: "chattering relay", desc: "A relay that can't make its mind up, several times a second.", says: "the sensors are seeing double", hits: "sensors", part: 0.25, sound: "sound/machines/terminal_prompt.ogg",
    steps: [{ with: "screwdriver", wants: "The cover comes off with a <b>screwdriver</b>.", does: "takes off the cover" }, { with: "multitool", wants: "Set its throw with a <b>multitool</b>.", does: "sets the relay" }],
  },
  {
    id: "emitter", name: "shield emitter out of true", desc: "One of the hull emitters, leaning. The air near it tastes of pennies.", says: "there is a thin place in the shields", hits: "shields", part: 0.25, sound: "sound/effects/empulse.ogg",
    steps: [{ with: "crowbar", wants: "Lean on it with a <b>crowbar</b> until it stands straight.", does: "levers the emitter straight" }, { with: "welder", wants: "Tack it there with a <b>welder</b>.", does: "tacks the emitter down" }],
  },
  {
    id: "seal", name: "perished hull seal", desc: "A whistle with nobody attached to it. Put a hand near and it pulls.", says: "we are losing air", hits: "air", part: 0.02, sound: "sound/effects/space_wind.ogg",
    steps: [{ with: "crowbar", wants: "Dig the old seal out with a <b>crowbar</b>.", does: "digs out the old seal" }, { with: "welder", wants: "Run a bead round it with a <b>welder</b>.", does: "runs a bead round the seam" }],
  },
  {
    id: "vermin", name: "nest in the ducting", desc: "A loose grille, with a nest behind it made of insulation and somebody's sock.", says: "something is moving in the ducting", hits: "pests", part: 0, sound: "sound/effects/mousesqueek.ogg",
    steps: [{ with: "screwdriver", wants: "Take the grille down with a <b>screwdriver</b>.", does: "takes down the grille" }, { with: "hand", wants: "Clear the nest out by <b>hand</b>.", does: "clears out the nest" }, { with: "screwdriver", wants: "Put the grille back with the <b>screwdriver</b>.", does: "puts the grille back" }],
  },
];
defineType(FAULT, "/obj/structure", { name: "fault", desc: "Something has gone wrong here.", icon: FAULT_ICONS, iconState: "short", anchored: true, density: false, layer: 3.4, maxIntegrity: 100000, resistanceFlags: 64 | 32 | 16 | 2 });

/** Seconds a fault is left before it is worse */
const FESTERS = 3000;
const AT_ONCE = 3;
const open = new Map<ShipState, Set<ShipFault>>();
export const faultsOf = (st: ShipState): ShipFault[] => [...(open.get(st) ?? [])].filter((F) => !F.destroyed);

export class ShipFault extends Structure {
  override type = FAULT;
  kind: FaultKind = FAULTS[0];
  st: ShipState | null = null;
  stage = 0;
  worse = false;
  worseAt = 0;
  private busy = false;

  setUp(st: ShipState, kind: FaultKind, wall: number) {
    this.st = st;
    this.kind = kind;
    this.name = kind.name;
    this.desc = kind.desc;
    this.worseAt = world.time + FESTERS;
    [this.pixelX, this.pixelY] = wall === NORTH ? [0, 24] : wall === SOUTH ? [0, -20] : wall === EAST ? [22, 0] : [-22, 0];
    this.iconState = kind.id;
    this.updateIcon();
    if (!open.has(st)) open.set(st, new Set());
    open.get(st)!.add(this);
  }
  get needs(): Step {
    return this.kind.steps[Math.min(this.stage, this.kind.steps.length - 1)];
  }
  override examine(user: Mob): string[] {
    return [...super.examine(user), `<span class='notice'>${this.needs.wants}</span>`, ...(this.worse ? ["<span class='warning'>It has been left too long, and has got worse.</span>"] : [])];
  }
  /** Bare hands on a live junction */
  private bites(user: Mob): boolean {
    if (this.kind.id !== "short" || this.stage > 1 || !(user instanceof Carbon)) return false;
    const gloves = (user as unknown as { slots?: { gloves?: { siemensCoefficient?: number } | null } }).slots?.gloves;
    if (gloves && gloves.siemensCoefficient === 0) return false;
    if (!prob(gloves ? 25 : 45)) return false;
    doSparks(4, false, this);
    user.electrocuteAct(this.worse ? 18 : 10, this, 1, true);
    return true;
  }
  override attackHand(user: Mob): boolean {
    if (this.needs.with !== "hand") user.toChat(`<span class='notice'>${this.needs.wants}</span>`);
    else void this.carryOn(user, () => user.doAfter(25, this));
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const S = this.needs;
    if (S.with === "cable" && item instanceof CableCoil) {
      if (item.amount < 2) return user.toChat("<span class='warning'>It wants two lengths of cable.</span>"), true;
      return this.carryOn(user, async () => (await user.doAfter(25, this)) && item.use(2));
    }
    if (item.toolBehaviour && item.toolBehaviour === S.with) return this.carryOn(user, () => item.useTool(this, user, 25, 40, S.with === "welder" ? 1 : 0));
    // Anything else that is a tool gets told what would be better; anything that isn't is somebody hitting a wall
    if (item.toolBehaviour || item instanceof CableCoil) return user.toChat(`<span class='notice'>${S.wants}</span>`), true;
    return super.attackBy(item, user, params);
  }
  private async carryOn(user: Mob, work: () => Promise<unknown>): Promise<boolean> {
    if (this.busy || this.destroyed) return true;
    if (this.bites(user)) return true;
    this.busy = true;
    const S = this.needs;
    const done = await work();
    this.busy = false;
    if (!done || this.destroyed) return true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} ${S.does}.</span>`);
    this.stage++;
    if (this.stage < this.kind.steps.length) user.toChat(`<span class='notice'>${this.needs.wants}</span>`);
    else this.mended(user.name);
    return true;
  }
  mended(by: string) {
    const st = this.st;
    if (this.destroyed) return;
    this.playSound("sound/vm/space/fault_fixed.ogg", 45);
    if (st) {
      note(st, `${this.kind.name[0].toUpperCase()}${this.kind.name.slice(1)} put right by ${by}.`);
      const P = plantOf(st);
      if (P) P.mended++;
    }
    this.qdel();
  }
  override destroy() {
    if (this.st) open.get(this.st)?.delete(this);
    this.st = null;
    super.destroy();
  }
}
registerType(FAULT, ShipFault);

/** Deck beside a bulkhead with nothing on either, and which side the bulkhead is */
function place(st: ShipState): [Turf, number] | null {
  const all = st.S.shuttle.turfs();
  for (let i = 0; i < 120; i++) {
    const T = pick(all);
    if (!T?.isType("/turf/open/floor") || T.isBlocked() || T.contents.some((c) => c.isType("/obj/machinery") || c.isType("/obj/structure") || c.isType("/obj/effect/landmark/crew_start"))) continue;
    for (const d of [NORTH, NORTH, EAST, WEST, SOUTH]) {
      const W = T.getStep(d);
      if (W?.density && W.isType("/turf/closed") && all.includes(W)) return [T, d];
    }
  }
  return null;
}
/** Starts one. The kinds that would hit nothing aboard a cutter aren't dealt to her */
export function startFault(st: ShipState, id: string | null = null): ShipFault | null {
  const here = faultsOf(st);
  const kinds = FAULTS.filter((K) => (id ? K.id === id : !here.some((F) => F.kind === K)) && (st.spec.flagship || (K.hits !== "coolant" && K.hits !== "pests")));
  if (!kinds.length || (!id && here.length >= AT_ONCE)) return null;
  const spot = place(st);
  if (!spot) return null;
  const K = pick(kinds);
  const F = world.spawn<ShipFault>(FAULT, spot[0]);
  F.setUp(st, K, spot[1]);
  F.playSound(K.sound, 50, true);
  const where = room(st, spot[0]);
  note(st, `${where}: ${K.name}.`, true);
  tellShip(st, `<span class='warning'>${e(K.says[0].toUpperCase() + K.says.slice(1))}: ${e(K.name)}, ${e(where)}.</span>`, "sound/vm/space/fault.ogg", 35);
  if (K.id === "vermin") for (let i = 0; i < 2; i++) world.spawn("/mob/living/simple_animal/mouse", spot[0]);
  return F;
}

const next = new WeakMap<ShipState, number>();
/** A second of a ship's wear */
export function tickFaults(st: ShipState) {
  if (!kept(st)) return;
  const n = hands(st);
  let due = next.get(st);
  // Nothing in the first eight minutes, while they find out where the doors are
  if (due === undefined) next.set(st, (due = world.time + 4800));
  if (world.time >= due && n) {
    startFault(st);
    // Fewer hands, fewer faults; and a cutter has less to go wrong
    const [a, b] = !st.spec.flagship ? [14, 20] : n > 4 ? [5, 8] : n > 2 ? [7, 10] : [10, 14];
    next.set(st, world.time + rand(a, b) * 600);
  }
  for (const F of faultsOf(st)) {
    if (!F.worse && world.time >= F.worseAt) {
      F.worse = true;
      F.iconState = `${F.kind.id}_worse`;
      F.updateIcon();
      const T = F.getTurf();
      note(st, `${room(st, T) || "Somewhere"}: the ${F.kind.name} is getting worse.`, true);
      tellShip(st, `<span class='danger'>The ${e(F.kind.name)} in ${e(room(st, T) || "the ship")} is getting worse.</span>`, "sound/vm/space/fault.ogg", 45);
      if (F.kind.id === "short") T && hotspotExpose(T, 700, 80);
      if (F.kind.id === "vermin") {
        F.worseAt = Infinity;
        startFault(st, pick(["short", "relay", "breaker"]));
      }
    }
    const k = F.worse ? 2 : 1;
    if (F.kind.hits === "coolant") {
      const P = plantOf(st);
      if (P) P.coolant = Math.max(0, P.coolant - F.kind.part * k);
    } else if (F.kind.hits === "air") {
      const T = F.getTurf();
      if (T instanceof OpenTurf) T.air?.removeRatio(F.kind.part * k * 3);
    }
    if (prob(3)) F.playSound(F.kind.sound, 30, true);
    if (F.kind.id === "short" && prob(6)) doSparks(2, false, F);
  }
}
const part = (st: ShipState, hits: string) => faultsOf(st).reduce((m, F) => m + (F.kind.hits === hits ? F.kind.part * (F.worse ? 2 : 1) : 0), 0);
plantHooks.trim = (st, id) => Math.max(0.3, 1 - part(st, id));
plantHooks.shorts = (st) => part(st, "units");
plantHooks.jolt = (st) => {
  jolt(st);
  if (kept(st) && prob(30)) startFault(st);
};
/** For the engineering station */
/** The room without the ship's name in front: everybody hearing it is aboard her */
function room(_st: ShipState, T: Turf | null | undefined) {
  return (T?.area.name ?? "").replace(/^[^:]+: /, "");
}
export const faultLines = (st: ShipState) => faultsOf(st).map((F) => ({ name: F.kind.name, where: room(st, F.getTurf()), wants: F.needs.with === "hand" ? "a hand" : F.needs.with === "cable" ? "cable" : F.needs.with === "wirecutter" ? "wirecutters" : `a ${F.needs.with}`, worse: F.worse }));
export function clearFaults() {
  open.clear();
}

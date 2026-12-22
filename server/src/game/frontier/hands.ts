// Somebody with work to do (a departure, docs/2026-12-21-frontier.md): what the hired hands (hires.ts) and the townsfolk
// (towns.ts) have in common. They find their way to a thing, take their time over it, and say something now and then.
import type { Atom } from "../../engine/atom";
import { findPath } from "../../engine/path";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { pick, prob } from "../util";
import { FrontierHand } from "./rivals";

const cheb = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
type Place = { x: number; y: number; z: number; getTurf(): Turf | null };

export abstract class Worker extends FrontierHand {
  /** What an examine says they are about */
  doing = "";
  protected way: Turf[] = [];
  protected job: (() => void) | null = null;
  private dest: Turf | null = null;
  private stuck = 0;
  private busyTill = 0;
  private saidAt = 0;
  private tries = 0;
  /** What they have found no way to, and when to look again: there is other work meanwhile */
  private noWay = new WeakMap<object, number>();
  protected readonly near = (A: object) => world.time >= (this.noWay.get(A) ?? 0);
  /** How quick they are at it, one being usual */
  get pace() {
    return 1;
  }
  protected get fighting() {
    return false;
  }
  line(from: string[], odds = 100) {
    if (this.stat || world.time < this.saidAt || !prob(odds)) return;
    this.saidAt = world.time + 150;
    this.say(pick(from));
  }
  /** Puts down whatever they were about */
  drop() {
    this.way = [];
    this.dest = null;
    this.job = null;
  }
  /** Still at something that takes a while; when it is finished, it is done here */
  protected atIt(): boolean {
    if (!this.job) return false;
    if (world.time < this.busyTill) return true;
    const done = this.job;
    this.job = null;
    done();
    return true;
  }
  /** On the way to somewhere. True once they are beside it */
  protected reach(A: Place, within = 1): boolean {
    const T = A.getTurf();
    const from = this.getTurf();
    if (!T || !from || T.z !== from.z) return false;
    if (cheb(from, T) <= within) {
      this.way = [];
      this.dest = null;
      return true;
    }
    if (this.dest !== T || !this.way.length) {
      // Not again at once, when there was no way last time
      if (this.dest === T && world.time < this.stuck) return false;
      this.dest = T;
      const passThrough = (c: Atom) => c.isType("/obj/structure/mineral_door") || (c.isType("/obj/machinery/door") && (c as unknown as { allowed(m: unknown): boolean }).allowed(this));
      const opts = { minDist: within, maxNodes: 2500, passThrough };
      // By the decks if they can, and over the outside if there is nothing left of the decks
      this.way = findPath(this, from, T, { ...opts, bars: (t) => t.isType("/turf/open/space") }) ?? findPath(this, from, T, opts) ?? [];
      if (!this.way.length) {
        this.stuck = world.time + 100;
        this.noWay.set(A, world.time + 600);
      }
    }
    return false;
  }
  /** Something that takes a while, done standing still */
  protected work(seconds: number, doing: string, then: () => void) {
    this.doing = doing;
    this.busyTill = world.time + (seconds * 10) / this.pace;
    this.job = then;
  }
  /** Walks: six steps between one turn and the next */
  protected walkOn() {
    if (!this.way.length) return;
    for (let i = 0; i < 6; i++) this.addTimer(() => {
      const T = this.way[0];
      if (!T || this.stat || this.pulledBy || this.fighting) return;
      // A door on a latch, which only opens for people with somebody behind their eyes
      const D = T.contents.find((c) => c.density && c.isType("/obj/structure/mineral_door")) as (Atom & { isSwitchingStates: boolean; open(): Promise<void>; close(): Promise<void> }) | undefined;
      if (D) {
        // And shut after them: they weren't born in a barn, whatever Dob says
        if (!D.isSwitchingStates) void D.open().then(() => D.addTimer(() => void D.close(), 40));
        return;
      }
      if (this.getTurf() === T || (this.stepTo(T) && this.getTurf() === T)) this.way.shift();
      else if (++this.tries > 8) {
        this.tries = 0;
        this.way = [];
      }
    }, 1 + i * 3);
  }
}

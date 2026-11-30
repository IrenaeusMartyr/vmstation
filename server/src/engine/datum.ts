import { isSubtype } from "./typetree";

// The mother of all things. Every object in the game is a datum.
// In DM you had /datum. Here you have Datum. Revolutionary stuff

let nextId = 1;

export class Datum {
  /** Unique id, also used over the network to refer to atoms */
  readonly id = nextId++;
  /** The original type path, like "/obj/item/toy/waterballoon". used for istype checks and map data */
  type = "/datum";
  /** true once qdel'd. if you're holding a ref to something and this is true, LET GO */
  destroyed = false;
  /** timers we started, cleaned up on destroy so nothing fires on a ghost object */
  private timers: NodeJS.Timeout[] = [];

  /** Called right after spawning + vars applied. Like Initialize() in tg */
  initialize(): void {}

  /** Clean up refs here. Call super.destroy() at the end please */
  destroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.length = 0;
  }

  /** Queue delete. Don't reuse the object after this */
  qdel() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destroy();
  }

  /** addtimer() but less cursed. Time is in deciseconds like everything else in ss13 */
  addTimer(fn: () => void, deciseconds: number) {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t);
      if (!this.destroyed) fn();
    }, deciseconds * 100);
    this.timers.push(t);
    return t;
  }

  /** istype(). Checks the original type path tree so map types work too */
  isType(base: string): boolean {
    return this.type === base || isSubtype(this.type, base);
  }

  toString() {
    return `${this.type}#${this.id}`;
  }
}

import { isSubtype } from "./typetree";

// the mother of all things. every object in the game is a datum.
// in DM you had /datum. here you have Datum. revolutionary stuff

let nextId = 1;

export class Datum {
  /** unique id, also used over the network to refer to atoms */
  readonly id = nextId++;
  /** the original type path, like "/obj/item/toy/waterballoon". used for istype checks and map data */
  type = "/datum";
  /** true once qdel'd. if you're holding a ref to something and this is true, LET GO */
  destroyed = false;
  /** timers we started, cleaned up on destroy so nothing fires on a ghost object */
  private timers: NodeJS.Timeout[] = [];

  /** called right after spawning + vars applied. like Initialize() in tg */
  initialize(): void {}

  /** clean up refs here. call super.destroy() at the end please */
  destroy(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.length = 0;
  }

  /** queue delete. don't reuse the object after this */
  qdel() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.destroy();
  }

  /** addtimer() but less cursed. time is in deciseconds like everything else in ss13 */
  addTimer(fn: () => void, deciseconds: number) {
    const t = setTimeout(() => {
      this.timers = this.timers.filter((x) => x !== t);
      if (!this.destroyed) fn();
    }, deciseconds * 100);
    this.timers.push(t);
    return t;
  }

  /** istype(). checks the original type path tree so map types work too */
  isType(base: string): boolean {
    return this.type === base || isSubtype(this.type, base);
  }

  toString() {
    return `${this.type}#${this.id}`;
  }
}

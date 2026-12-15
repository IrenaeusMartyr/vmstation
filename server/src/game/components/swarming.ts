// The swarming component (datums/components/swarming.dm): things that swarm spread out over each other's tiles by a
// random offset when they meet, and go back again when the last of the others leaves
import type { Movable } from "../../engine/movable";
import { rand } from "../util";

const swarms = new WeakMap<Movable, Swarming>();

/** /datum/component/swarming. Its parent passes on what crosses and uncrosses it */
export class Swarming {
  private readonly offsetX: number;
  private readonly offsetY: number;
  private isSwarming = false;
  private readonly swarmMembers = new Set<Swarming>();

  constructor(private readonly parent: Movable, maxX = 24, maxY = 24) {
    this.offsetX = rand(-maxX, maxX);
    this.offsetY = rand(-maxY, maxY);
    swarms.set(parent, this);
  }

  /** join_swarm() */
  joinSwarm(AM: Movable) {
    const other = swarms.get(AM);
    if (!other) return;
    this.swarm();
    this.swarmMembers.add(other);
    other.swarm();
    other.swarmMembers.add(this);
  }

  /** leave_swarm() */
  leaveSwarm(AM: Movable) {
    const other = swarms.get(AM);
    if (!other || !this.swarmMembers.has(other)) return;
    this.swarmMembers.delete(other);
    if (!this.swarmMembers.size) this.unswarm();
    other.swarmMembers.delete(this);
    if (!other.swarmMembers.size) other.unswarm();
  }

  private swarm() {
    if (this.isSwarming) return;
    this.isSwarming = true;
    this.parent.pixelX += this.offsetX;
    this.parent.pixelY += this.offsetY;
  }

  private unswarm() {
    if (!this.isSwarming) return;
    this.isSwarming = false;
    this.parent.pixelX -= this.offsetX;
    this.parent.pixelY -= this.offsetY;
  }

  /** Destroy() */
  dispose() {
    for (const other of this.swarmMembers) {
      other.swarmMembers.delete(this);
      if (!other.swarmMembers.size) other.unswarm();
    }
    this.swarmMembers.clear();
    swarms.delete(this.parent);
  }
}

// Mapper step triggers and bump teleporters. Ported from game/objects/effects/step_triggers.dm and bump_teleporter.dm.
//
// Invisible markers that do something to whatever crosses them: show a message, fling it along a line of tiles until
// a stopper, teleport it to fixed or random coordinates (the fancy one with sparks and smoke), or play a sound.
import { registerType } from "../../engine/registry";
import { globalProc } from "../../engine/datum";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { SOUTH } from "@vmstation/shared";
import { Effect, doSparks } from "./effects";
import { SmokeSpread } from "./smoke";
import { Observer } from "../mobs/observer";
import { Living } from "../mobs/living";
import { playSoundLocal } from "../../engine/sound";
import { rand } from "../util";

/** sleep(): a world-clock wait that outlives the trigger being deleted */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => globalProc.addTimer(resolve, ms));
}

/** /obj/effect/step_trigger */
export class StepTrigger extends Effect {
  override type = "/obj/effect/step_trigger";
  affectGhosts = 0;
  /** Stops throwers */
  stopper = 1;
  mobsOnly = false;
  /** Trigger() */
  trigger(_A: Movable): unknown {
    return 0;
  }
  override crossed(H: Movable, oldLoc: Atom | null) {
    super.crossed(H, oldLoc);
    if (!H) return;
    if (H instanceof Observer && !this.affectGhosts) return;
    if (!(H instanceof Mob) && this.mobsOnly) return;
    this.trigger(H);
  }
}

/** Sends a message to the mob that steps on it, once unless told otherwise */
export class StepTriggerMessage extends StepTrigger {
  override type = "/obj/effect/step_trigger/message";
  message: string | null = null;
  once = 1;
  override mobsOnly = true;
  override trigger(M: Movable) {
    if (!(M instanceof Mob) || !M.client) return;
    M.toChat(`<span class='info'>${this.message ?? ""}</span>`);
    if (this.once) this.qdel();
  }
}

/** Tosses things in a direction, a tile every `speed` milliseconds, until it has gone `tiles` or reaches a stopper */
export class StepTriggerThrower extends StepTrigger {
  override type = "/obj/effect/step_trigger/thrower";
  direction = SOUTH;
  /** 0: forever until it hits a stopper */
  tiles = 3;
  /** Mobs can't move while they're being flung */
  immobilize = 1;
  /** Delay between steps */
  speed = 100;
  /** The thing faces the way it's flung */
  facedir = 0;
  /** Only teleporters stop it */
  nostop = 0;
  affecting: Movable[] = [];
  override trigger(A: Movable) {
    if (!A || !(A instanceof Movable)) return;
    void this.fling(A);
  }
  private async fling(AM: Movable) {
    let curtiles = 0;
    let stopthrow = false;
    // orange(2, src)
    const here = this.getTurf();
    if (here) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dy = -2; dy <= 2; dy++) {
          for (const T of world.turfAt(here.x + dx, here.y + dy, here.z)?.contents ?? []) {
            if (T !== this && T instanceof StepTriggerThrower && T.affecting.includes(AM)) return;
          }
        }
      }
    }
    if (AM instanceof Living && this.immobilize) AM.mobilityMoveCleared = true;
    this.affecting.push(AM);
    while (AM && !stopthrow) {
      if (this.tiles && curtiles >= this.tiles) break;
      if (AM.z !== this.z) break;
      curtiles++;
      await sleep(this.speed);
      // Calculate if we should stop the process
      const next = AM.getTurf()?.getStep(this.direction);
      for (const T of next?.contents ?? []) {
        if (!this.nostop) {
          if (T instanceof StepTrigger && T.stopper && T !== this) stopthrow = true;
        } else if (T instanceof StepTriggerTeleporter && T.stopper) stopthrow = true;
      }
      if (AM) {
        const predir = AM.dir;
        AM.step(this.direction, true);
        if (!this.facedir) AM.dir = predir;
      }
    }
    this.affecting = this.affecting.filter((x) => x !== AM);
    if (AM instanceof Living) {
      if (this.immobilize) AM.mobilityMoveCleared = false;
      AM.updateMobility();
    }
  }
}

/** Stops things thrown by a thrower and does nothing else */
export class StepTriggerStopper extends StepTrigger {
  override type = "/obj/effect/step_trigger/stopper";
}

/** Instant teleporter to fixed coordinates; a zero anywhere means no teleport */
export class StepTriggerTeleporter extends StepTrigger {
  override type = "/obj/effect/step_trigger/teleporter";
  teleportX = 0;
  teleportY = 0;
  teleportZ = 0;
  override trigger(A: Movable) {
    if (!this.teleportX || !this.teleportY || !this.teleportZ) return;
    A.forceMove(world.turfAt(this.teleportX, this.teleportY, this.teleportZ));
  }
}

/** Teleports to somewhere between the coordinates and the offsets, which are the upper bounds */
export class StepTriggerTeleporterRandom extends StepTriggerTeleporter {
  override type = "/obj/effect/step_trigger/teleporter/random";
  teleportXOffset = 0;
  teleportYOffset = 0;
  teleportZOffset = 0;
  override trigger(A: Movable) {
    if (!this.teleportX || !this.teleportY || !this.teleportZ) return;
    if (!this.teleportXOffset || !this.teleportYOffset || !this.teleportZOffset) return;
    const T = world.turfAt(rand(this.teleportX, this.teleportXOffset), rand(this.teleportY, this.teleportYOffset), rand(this.teleportZ, this.teleportZOffset));
    if (T) A.forceMove(T);
  }
}

/** Teleports along this z-level with sparks and smoke at either end, deleting itself once its uses run out */
export class StepTriggerTeleportFancy extends StepTrigger {
  override type = "/obj/effect/step_trigger/teleport_fancy";
  locationx = 0;
  locationy = 0;
  /** 0 for infinite uses */
  uses = 1;
  entersparks = 0;
  exitsparks = 0;
  entersmoke = 0;
  exitsmoke = 0;
  override trigger(M: Movable) {
    const dest = world.turfAt(this.locationx, this.locationy, this.z);
    // M.Move(dest): a jump that the destination can refuse
    const from = M.loc;
    if (dest && from && !dest.blockerFor(M, from.getTurf())) M.forceMove(dest);
    if (this.entersparks) doSparks(4, true, this);
    if (this.exitsparks && dest) doSparks(4, true, dest);
    if (this.entersmoke) new SmokeSpread().setUp(4, this).start();
    if (this.exitsmoke) new SmokeSpread().setUp(4, dest).start();
    this.uses--;
    if (this.uses === 0) this.qdel();
  }
}

/** Plays a sound to the area, or only to the one who stepped on it */
export class StepTriggerSoundEffect extends StepTrigger {
  override type = "/obj/effect/step_trigger/sound_effect";
  sound: string | null = null;
  volume = 100;
  /** Whether the frequency of the sound varies */
  freqVary = 1;
  /** Turfs beyond world.view it carries */
  extraRange = 0;
  happensOnce = 0;
  /** Only the one who triggered it hears it */
  triggererOnly = 0;
  override trigger(A: Movable) {
    const T = A.getTurf();
    if (!T) return;
    if (this.triggererOnly && A instanceof Mob) {
      if (this.sound) playSoundLocal(A, T, this.sound, this.volume, !!this.freqVary);
    } else T.playSound(this.sound, this.volume, !!this.freqVary, this.extraRange);
    if (this.happensOnce) this.qdel();
  }
}

/** /obj/effect/bump_teleporter: a mob walking into it comes out at the one whose id is its target */
export class BumpTeleporter extends Effect {
  override type = "/obj/effect/bump_teleporter";
  /** id: this teleporter's */
  mapId: string | null = null;
  /** id_target: the teleporter this one sends you to */
  idTarget: string | null = null;
  static allTeleporters: BumpTeleporter[] = [];
  override initialize() {
    super.initialize();
    BumpTeleporter.allTeleporters.push(this);
  }
  override destroy() {
    BumpTeleporter.allTeleporters = BumpTeleporter.allTeleporters.filter((x) => x !== this);
    super.destroy();
  }
  override bumpedBy(AM: Movable) {
    if (!(AM instanceof Mob)) return;
    if (!this.idTarget) return;
    // Teleport to the location with the right id
    for (const BT of BumpTeleporter.allTeleporters) if (BT.mapId === this.idTarget) AM.forceMove(BT.loc);
  }
}

registerType("/obj/effect/step_trigger", StepTrigger);
registerType("/obj/effect/step_trigger/message", StepTriggerMessage);
registerType("/obj/effect/step_trigger/thrower", StepTriggerThrower);
registerType("/obj/effect/step_trigger/stopper", StepTriggerStopper);
registerType("/obj/effect/step_trigger/teleporter", StepTriggerTeleporter);
registerType("/obj/effect/step_trigger/teleporter/random", StepTriggerTeleporterRandom);
registerType("/obj/effect/step_trigger/teleport_fancy", StepTriggerTeleportFancy);
registerType("/obj/effect/step_trigger/sound_effect", StepTriggerSoundEffect);
registerType("/obj/effect/bump_teleporter", BumpTeleporter);

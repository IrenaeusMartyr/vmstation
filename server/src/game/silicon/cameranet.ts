// The AI camera net. Ported from modules/mob/living/silicon/ai/freelook/cameranet.dm and chunk.dm.
//
// The map is split into 16x16 chunks. Each chunk knows which of its turfs a working camera can see; the rest are
// obscured and show static to the AI. Chunks are only kept up to date while an AI eye is near them: a chunk that
// changes while nobody watches is flagged and refreshed when an eye comes back.
import { Datum, TimerFlag } from "../../engine/datum";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";

export const CHUNK_SIZE = 16;
/** UPDATE_BUFFER: 2.5 seconds (in deciseconds) between updates of a watched chunk */
const UPDATE_BUFFER = 25;

export const USE_STATIC_NONE = 0;
export const USE_STATIC_TRANSPARENT = 1;
export const USE_STATIC_OPAQUE = 2;

/** A camera, as the net sees it */
export interface NetCamera extends Atom {
  canUse(): boolean;
  canSee(): Turf[];
}

/** An AI eye, as the net sees it (/mob/camera/aiEye) */
export interface NetEye extends Atom {
  visibleCameraChunks: Set<CameraChunk>;
  staticVisibilityRange: number;
  useStatic: number;
}

/** The eyes using USE_STATIC_TRANSPARENT, whose viewers get cameranet.obscured_transparent */
export const transparentStaticEyes = new Set<NetEye & { getViewerMob(): Atom | null }>();

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
const floorChunk = (n: number) => n & ~(CHUNK_SIZE - 1);
function dist(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** /datum/camerachunk */
/** /datum/camerachunk */
export class CameraChunk extends Datum {
  obscuredTurfs = new Set<Turf>();
  visibleTurfs = new Set<Turf>();
  cameras = new Set<NetCamera>();
  turfs = new Set<Turf>();
  seenby = new Set<NetEye>();
  changed = false;

  constructor(
    public x: number,
    public y: number,
    public z: number,
  ) {
    super();
    this.x = floorChunk(x);
    this.y = floorChunk(y);
    const cx = this.x + CHUNK_SIZE / 2, cy = this.y + CHUNK_SIZE / 2;
    for (const c of cameranet.cameras) {
      if (c.z !== z || dist(c, { x: cx, y: cy }) > CHUNK_SIZE) continue;
      if (c.canUse()) this.cameras.add(c);
    }
    const lvl = world.level(z);
    const maxx = lvl?.width ?? 0, maxy = lvl?.height ?? 0;
    for (let tx = Math.max(this.x, 1); tx <= Math.min(this.x + CHUNK_SIZE - 1, maxx); tx++) {
      for (let ty = Math.max(this.y, 1); ty <= Math.min(this.y + CHUNK_SIZE - 1, maxy); ty++) {
        const t = world.turfAt(tx, ty, z);
        if (t) this.turfs.add(t);
      }
    }
    for (const c of this.cameras) {
      if (!c.canUse()) continue;
      for (const t of c.canSee()) if (this.turfs.has(t)) this.visibleTurfs.add(t);
    }
    for (const t of this.turfs) if (!this.visibleTurfs.has(t)) this.obscuredTurfs.add(t);
  }

  /** add(): an eye starts watching */
  add(eye: NetEye) {
    eye.visibleCameraChunks.add(this);
    this.seenby.add(eye);
    if (this.changed) this.update();
  }

  /** remove(): an eye stops watching */
  remove(eye: NetEye) {
    eye.visibleCameraChunks.delete(this);
    this.seenby.delete(eye);
  }

  /** visibilityChanged(): something changed on one of our visible turfs */
  visibilityChanged(loc: Turf) {
    if (!this.visibleTurfs.has(loc)) return;
    this.hasChanged();
  }

  /** hasChanged(): update soon if watched, otherwise flag it for when an eye arrives */
  hasChanged(updateNow = false) {
    if (this.seenby.size || updateNow) {
      this.addTimer(() => this.update(), UPDATE_BUFFER, TimerFlag.Unique, "update");
    } else this.changed = true;
  }

  /** update(): gather the turfs the cameras can see */
  update() {
    const fresh = new Set<Turf>();
    const point = { x: this.x + CHUNK_SIZE / 2, y: this.y + CHUNK_SIZE / 2 };
    for (const c of this.cameras) {
      if (c.destroyed || !c.canUse()) continue;
      if (dist(point, c) > CHUNK_SIZE + CHUNK_SIZE / 2) continue;
      for (const t of c.canSee()) if (this.turfs.has(t)) fresh.add(t);
    }
    this.visibleTurfs = fresh;
    this.obscuredTurfs = new Set([...this.turfs].filter((t) => !fresh.has(t)));
    this.changed = false;
  }
}

/** /datum/cameranet */
class CameraNet {
  name = "Camera Net";
  /** Every camera on the map, working or not */
  cameras = new Set<NetCamera>();
  chunks = new Map<string, CameraChunk>();

  /** chunkGenerated() */
  chunkGenerated(x: number, y: number, z: number) {
    return this.chunks.get(key(floorChunk(x), floorChunk(y), z)) ?? null;
  }

  /** getCameraChunk(): the chunk at x, y, z, made if needed */
  getCameraChunk(x: number, y: number, z: number) {
    const k = key(floorChunk(x), floorChunk(y), z);
    let c = this.chunks.get(k);
    if (!c) this.chunks.set(k, (c = new CameraChunk(x, y, z)));
    return c;
  }

  /** visibility(): stream the chunks around the eyes that moved */
  visibility(movedEyes: NetEye[]) {
    for (const eye of movedEyes) {
      const visible = new Set<CameraChunk>();
      const T = eye.getTurf();
      if (T) {
        const lvl = world.level(T.z);
        const r = eye.staticVisibilityRange;
        const x1 = floorChunk(Math.max(0, T.x - r));
        const y1 = floorChunk(Math.max(0, T.y - r));
        const x2 = floorChunk(Math.min(lvl?.width ?? T.x, T.x + r));
        const y2 = floorChunk(Math.min(lvl?.height ?? T.y, T.y + r));
        for (let x = x1; x <= x2; x += CHUNK_SIZE) for (let y = y1; y <= y2; y += CHUNK_SIZE) visible.add(this.getCameraChunk(x, y, T.z));
      }
      for (const c of [...eye.visibleCameraChunks]) if (!visible.has(c)) c.remove(eye);
      for (const c of visible) if (!eye.visibleCameraChunks.has(c)) c.add(eye);
    }
  }

  /** updateVisibility(): something that blocks sight appeared or went */
  updateVisibility(A: Atom, opacityCheck = true) {
    if (opacityCheck && !A.opacity) return;
    this.majorChunkChange(A, 2);
  }

  /** updateChunk() */
  updateChunk(x: number, y: number, z: number) {
    this.chunkGenerated(x, y, z)?.hasChanged();
  }

  removeCamera(c: NetCamera) {
    this.majorChunkChange(c, 0);
  }

  addCamera(c: NetCamera) {
    if (c.canUse()) this.majorChunkChange(c, 1);
  }

  /** updatePortableCamera(): cyborg cameras can be in any chunk */
  updatePortableCamera(c: NetCamera) {
    if (c.canUse()) this.majorChunkChange(c, 1);
  }

  /** majorChunkChange(): choice 0 removes the camera, 1 adds it, 2 only updates the chunks around it */
  majorChunkChange(c: Atom, choice: number) {
    const T = c.getTurf();
    if (!T) return;
    const lvl = world.level(T.z);
    const x1 = floorChunk(Math.max(0, T.x - CHUNK_SIZE / 2));
    const y1 = floorChunk(Math.max(0, T.y - CHUNK_SIZE / 2));
    const x2 = floorChunk(Math.min(lvl?.width ?? T.x, T.x + CHUNK_SIZE / 2));
    const y2 = floorChunk(Math.min(lvl?.height ?? T.y, T.y + CHUNK_SIZE / 2));
    for (let x = x1; x <= x2; x += CHUNK_SIZE) {
      for (let y = y1; y <= y2; y += CHUNK_SIZE) {
        const chunk = this.chunkGenerated(x, y, T.z);
        if (!chunk) continue;
        if (choice === 0) chunk.cameras.delete(c as NetCamera);
        else if (choice === 1) chunk.cameras.add(c as NetCamera);
        chunk.hasChanged();
      }
    }
  }

  /** checkCameraVis(): is the mob on a turf a camera can see? */
  checkCameraVis(target: Atom) {
    const T = target.getTurf();
    return !!T && this.checkTurfVis(T);
  }

  /** checkTurfVis() */
  checkTurfVis(position: Turf) {
    const chunk = this.chunkGenerated(position.x, position.y, position.z);
    if (!chunk) return false;
    // Update now, whether or not it's watched
    if (chunk.changed) chunk.update();
    return chunk.visibleTurfs.has(position);
  }

  /** Whether a turf shows static (it is in a generated chunk and no camera sees it). /turf/open/ai_visible never does */
  isObscured(T: Turf) {
    const chunk = this.chunkGenerated(T.x, T.y, T.z);
    if (!chunk) return false;
    return chunk.obscuredTurfs.has(T) && !T.isType("/turf/open/ai_visible");
  }
}

/** GLOB.cameranet */
export const cameranet = new CameraNet();

// Things that block sight changing: doors opening and closing, walls going up and coming down
world.events.on("opacityChanged", (A: Atom) => cameranet.updateVisibility(A, false));
world.events.on("turfChanged", (fresh: Turf, old: Turf) => {
  // A changed turf is a new object here: the chunk swaps it in where the old one was
  const chunk = cameranet.chunkGenerated(fresh.x, fresh.y, fresh.z);
  if (chunk && old) {
    for (const set of [chunk.turfs, chunk.visibleTurfs, chunk.obscuredTurfs]) {
      if (set.delete(old)) set.add(fresh);
    }
  }
  cameranet.updateVisibility(fresh, false);
});

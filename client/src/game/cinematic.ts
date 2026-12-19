// obj/screen/cinematic (code/datums/cinematic.dm): station_explosion.dmi over the whole view. The screen shows its
// icon_state ("station_intact" to begin with); a flick() plays a state's animation once, at the dmi's own frame
// delays, over whatever the icon_state is, and a later flick cuts an earlier one short. Drawn on a 2D canvas over the
// map rather than as a WebGL texture: the sheet is 6144px square, past the texture limit of many GPUs (4096), where
// it came out as a black screen. A screen with no icon_state (the cult's null) shows the game through it. Timed by the wall clock, not the game loop, which slows down when frames drop.
import { iconUrl, frameIndex, withMovementStates, type DmiMeta, type StateDef } from "./icons";

export interface CinematicStep {
  /** None: a step that's only a sound or a callback on the server */
  state?: string;
  /** sleep() after the step, in ms */
  ms: number;
  /** flick(): play the state once over the screen; otherwise the screen's icon_state becomes the state */
  flick?: boolean;
}

/** The screen's starting icon_state */
const INITIAL_STATE = "station_intact";
const DECISECOND = 100;

const sheets = new Map<string, Promise<HTMLImageElement | null>>();
const metas = new Map<string, Promise<DmiMeta | null>>();
/** The dmi's json alone: loadIcon() would also make the sheet a WebGL texture, which is the trouble */
function loadMeta(icon: string): Promise<DmiMeta | null> {
  let p = metas.get(icon);
  if (!p) {
    p = fetch(iconUrl(icon, "json")).then((r) => (r.ok ? (r.json() as Promise<DmiMeta>) : null)).then((m) => m && withMovementStates(m)).catch(() => null);
    metas.set(icon, p);
  }
  return p;
}
function loadSheet(icon: string): Promise<HTMLImageElement | null> {
  let p = sheets.get(icon);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = iconUrl(icon, "png");
    });
    sheets.set(icon, p);
  }
  return p;
}

/** Fetch the sheet ahead of time (it's 5MB), so a cinematic starts with the server's sounds and callback */
export function preloadCinematic(icon = "icons/effects/station_explosion") {
  void loadMeta(icon);
  void loadSheet(icon);
}

/** When each frame of a flick starts, from the dmi's delays (deciseconds; 1 when unset) */
function frameStarts(def: StateDef): number[] {
  const starts: number[] = [];
  let at = 0;
  for (let i = 0; i < def.frames; i++) {
    starts.push(at);
    at += (def.delay?.[i] ?? 1) * DECISECOND;
  }
  starts.push(at); // the end
  return starts;
}

/** Plays a cinematic over `host` (the map's container); removed `cleanupMs` after the last step */
export async function playCinematic(host: HTMLElement, icon: string, steps: CinematicStep[], cleanupMs: number) {
  const [meta, sheet] = await Promise.all([loadMeta(icon), loadSheet(icon)]);
  if (!meta || !sheet) return;
  const canvas = document.createElement("canvas");
  canvas.width = meta.width;
  canvas.height = meta.height;
  canvas.style.cssText = "position:absolute; inset:0; width:100%; height:100%; pointer-events:none; z-index:6; image-rendering:pixelated";
  host.append(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;

  let base = INITIAL_STATE;
  let flick: { def: StateDef; starts: number[]; began: number } | null = null;
  const draw = (state: string, frame: number) => {
    const def = meta.states[state];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!def) return;
    blit(ctx, sheet, meta, frameIndex(def, 2, frame));
  };
  // The frame showing now: the flick's while it lasts, else the icon_state's first
  const render = () => {
    if (flick) {
      const t = performance.now() - flick.began;
      const end = flick.starts[flick.starts.length - 1];
      if (t < end) {
        let f = 0;
        while (f + 1 < flick.def.frames && flick.starts[f + 1] <= t) f++;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        blit(ctx, sheet, meta, frameIndex(flick.def, 2, f));
        return;
      }
      flick = null;
    }
    draw(base, 0);
  };
  let running = true;
  const loop = () => {
    if (!running) return;
    render();
    requestAnimationFrame(loop);
  };
  // Background tabs get no animation frames; the timers below still move it on
  const tick = window.setInterval(render, 250);
  requestAnimationFrame(loop);

  let at = 0;
  for (const step of steps) {
    const when = at;
    window.setTimeout(() => {
      if (step.state === undefined) return;
      const def = meta.states[step.state];
      if (step.flick && def) flick = { def, starts: frameStarts(def), began: performance.now() };
      else base = step.state;
      render();
    }, when);
    at += step.ms;
  }
  window.setTimeout(() => {
    running = false;
    window.clearInterval(tick);
    canvas.remove();
  }, at + cleanupMs);
}

function blit(ctx: CanvasRenderingContext2D, sheet: HTMLImageElement, meta: DmiMeta, idx: number) {
  const sx = (idx % meta.columns) * meta.width;
  const sy = Math.floor(idx / meta.columns) * meta.height;
  ctx.drawImage(sheet, sx, sy, meta.width, meta.height, 0, 0, meta.width, meta.height);
}

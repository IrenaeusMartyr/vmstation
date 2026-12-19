// The animated title screen: 20 frames in a 5 wide grid (tools/scripts/art/make_title.py)
import { h } from "./dom";

export const TITLE_ART = "/assets/icons/vm/title.png";
export const TITLE_SIZE = 480;
const COLUMNS = 5;
const FRAMES = 20;
const FRAME_MS = 500;

/** A canvas that plays it while `playing` says so */
export function titleCanvas(attrs: Record<string, string>, playing: () => boolean = () => true): HTMLCanvasElement {
  const canvas = h("canvas", { width: String(TITLE_SIZE), height: String(TITLE_SIZE), "aria-hidden": "true", ...attrs }) as HTMLCanvasElement;
  const ctx = canvas.getContext("2d")!;
  const art = new Image();
  let frame = 0;
  const draw = () => {
    if (!art.naturalWidth || !playing()) return;
    ctx.drawImage(art, (frame % COLUMNS) * TITLE_SIZE, Math.floor(frame / COLUMNS) * TITLE_SIZE, TITLE_SIZE, TITLE_SIZE, 0, 0, TITLE_SIZE, TITLE_SIZE);
    frame = (frame + 1) % FRAMES;
  };
  art.onload = draw;
  art.src = TITLE_ART;
  setInterval(draw, FRAME_MS);
  return canvas;
}

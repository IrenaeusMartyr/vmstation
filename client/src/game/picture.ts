// Painting a /datum/picture: the server sends what everything in frame looked like, and this draws it
import { iconDataUrl } from "./icons";

export interface PictureData {
  w: number;
  h: number;
  atoms: { x: number; y: number; icon: string; state: string; dir: number; color?: string; alpha?: number; px?: number; py?: number; overlays?: { icon: string; state: string; color?: string; dir?: number }[] }[];
}

/** Draws the picture onto a canvas at the given scale, the canvas sized to fit */
export async function paintPicture(canvas: HTMLCanvasElement, p: PictureData, scale: number) {
  canvas.width = p.w * 32 * scale;
  canvas.height = p.h * 32 * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const a of p.atoms) {
    const url = await iconDataUrl(a.icon, a.state, a.dir, a.overlays ?? [], a.color);
    if (!url) continue;
    const img = new Image();
    await new Promise<void>((r) => {
      img.onload = () => r();
      img.onerror = () => r();
      img.src = url;
    });
    ctx.globalAlpha = (a.alpha ?? 255) / 255;
    const x = (a.x * 32 + (a.px ?? 0)) * scale;
    const y = ((p.h - 1 - a.y) * 32 - (a.py ?? 0)) * scale - (img.height - 32) * scale;
    ctx.drawImage(img, x, y, img.width * scale, img.height * scale);
  }
  ctx.globalAlpha = 1;
}

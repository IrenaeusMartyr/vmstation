// Runechat's words as current tgstation draws them (datums/chatmessage.dm and skin.dmf's maptext style): the pixel
// fonts, a one pixel black outline, centred lines wrapped at CHAT_MESSAGE_WIDTH, the emphasis a speaker wraps words
// in (apply_message_emphasis()), and the icons in front: the radio's or the emote's, then the language's. Drawn once
// onto a canvas at one texture pixel to a map pixel, so the map's pixel-art scaling keeps the letters sharp
import type { RunechatPacket } from "@vmstation/shared";

/** CHAT_MESSAGE_WIDTH: the widest a message is, in map pixels */
export const CHAT_MESSAGE_WIDTH = 112;
/** CHAT_MESSAGE_ICON_SIZE: the icons in front of the words, scaled to this square */
const CHAT_MESSAGE_ICON_SIZE = 9;
/** The &nbsp; between the icons and the words */
const ICON_GAP = 3;

/** The fonts the maptext style names, served from client/public/fonts (licences in license.txt there) */
const FONTS: [family: string, file: string][] = [
  ["Grand9K Pixel", "/fonts/Grand9K_Pixel.ttf"],
  ["Spess Font", "/fonts/SpessFont.ttf"],
  ["Pixellari", "/fonts/Pixellari.ttf"],
];
let fontsReady: Promise<void> | null = null;

/** Loads the fonts once. A message drawn before they're in falls back to Verdana */
export function loadRunechatFonts(): Promise<void> {
  fontsReady ??= Promise.all(
    FONTS.map(async ([family, file]) => {
      try {
        const face = new FontFace(family, `url(${file})`);
        document.fonts.add(await face.load());
      } catch {
        // Missing or blocked: the fallback font draws it
      }
    }),
  ).then(() => undefined);
  return fontsReady;
}

/** One stretch of the words drawn the same way */
interface Run {
  text: string;
  italic: boolean;
  bold: boolean;
  underline: boolean;
  small: boolean;
}

/** GLOB.emphasis_types */
const EMPHASIS: Record<string, keyof Omit<Run, "text">> = { "|": "italic", "+": "bold", _: "underline", "^": "small" };
const EMPHASIS_RE = /(\\?[|+_^])(.+?)\1/g;

/** apply_message_emphasis(), into runs of text: a mark before and after makes the words between it; a backslash
 *  before the mark writes the mark */
export function emphasisRuns(text: string): Run[] {
  const runs: Run[] = [];
  const plain = (t: string) => t && runs.push({ text: t, italic: false, bold: false, underline: false, small: false });
  let last = 0;
  for (const m of text.matchAll(EMPHASIS_RE)) {
    plain(text.slice(last, m.index));
    const kind = EMPHASIS[m[1]];
    if (kind) runs.push({ text: m[2], italic: false, bold: false, underline: false, small: false, [kind]: true });
    else {
      const bare = m[1].slice(1);
      plain(`${bare}${m[2]}${bare}`);
    }
    last = m.index! + m[0].length;
  }
  plain(text.slice(last));
  return runs;
}

/** The maptext style's look for the message's classes: the font, its size in pixels, line height, weight and colour */
function baseStyle(classes: readonly string[]) {
  const has = (c: string) => classes.includes(c);
  // .small and .italics: Spess Font 6pt, line-height 1.4; .big: Pixellari 12pt; .reallybig, .extremelybig: 12pt
  let family = "Grand9K Pixel";
  let size = 8;
  let line = 10;
  if (has("small") || has("italics")) {
    family = "Spess Font";
    line = 11;
  }
  if (has("big")) {
    family = "Pixellari";
    size = 16;
    line = 18;
  } else if (has("reallybig") || has("extremelybig")) {
    size = 16;
    line = 18;
  }
  const bold = has("yell") || has("command_headset") || has("clown") || has("hypnophrase");
  const color = has("greentext") ? "#00ff00" : has("redtext") ? "#ff0000" : has("clown") ? "#ff69bf" : has("his_grace") ? "#15d512" : has("hypnophrase") ? "#0d0d0d" : null;
  return { family, size, line, bold, color };
}

/** A picture to put in front of the words: a frame of a loaded icon */
export interface RunechatIcon {
  source: CanvasImageSource;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A word or space laid out on a line */
interface Piece {
  text: string;
  font: string;
  underline: boolean;
  width: number;
}

/**
 * The message drawn: the canvas, and how tall it is. The class colours (greentext, the clown's pink) win over the
 * speaker's, as the inner span's class does over the outer span's colour
 */
export function drawRunechat(pkt: RunechatPacket, icons: RunechatIcon[]): { canvas: HTMLCanvasElement; height: number } {
  const style = baseStyle(pkt.classes);
  const fill = style.color ?? pkt.color ?? "#ffffff";
  const measure = document.createElement("canvas").getContext("2d")!;
  const fontOf = (r: Run) => {
    const size = r.small ? Math.max(6, Math.round(style.size * 0.8)) : style.size;
    return `${r.italic ? "italic " : ""}${r.bold || style.bold ? "bold " : ""}${size}px "${style.family}", Verdana, sans-serif`;
  };
  // Words and the spaces between them, each in its run's font
  const pieces: Piece[] = [];
  for (const r of emphasisRuns(pkt.text)) {
    const font = fontOf(r);
    measure.font = font;
    for (const t of r.text.split(/(\s+)/)) if (t) pieces.push({ text: t, font, underline: r.underline, width: measure.measureText(t).width });
  }
  // The icons take the start of the first line
  const iconWidth = icons.length ? icons.length * (CHAT_MESSAGE_ICON_SIZE + ICON_GAP) : 0;
  const lines: { pieces: Piece[]; width: number }[] = [{ pieces: [], width: iconWidth }];
  for (const p of pieces) {
    let line = lines[lines.length - 1];
    const space = /^\s+$/.test(p.text);
    if (space && !line.pieces.length) continue;
    if (line.width + p.width > CHAT_MESSAGE_WIDTH && line.pieces.length && !space) {
      line = { pieces: [], width: 0 };
      lines.push(line);
    }
    if (space && line.width + p.width > CHAT_MESSAGE_WIDTH) continue;
    // A word wider than the whole line is broken where it runs out
    if (p.width > CHAT_MESSAGE_WIDTH) {
      measure.font = p.font;
      let chunk = "";
      for (const ch of p.text) {
        const w = measure.measureText(chunk + ch).width;
        if (line.width + w > CHAT_MESSAGE_WIDTH && chunk) {
          line.pieces.push({ ...p, text: chunk, width: measure.measureText(chunk).width });
          line = { pieces: [], width: 0 };
          lines.push(line);
          chunk = ch;
        } else chunk += ch;
      }
      if (chunk) {
        const w = measure.measureText(chunk).width;
        line.pieces.push({ ...p, text: chunk, width: w });
        line.width += w;
      }
      continue;
    }
    line.pieces.push(p);
    line.width += p.width;
  }
  for (const l of lines) {
    while (l.pieces.length && /^\s+$/.test(l.pieces[l.pieces.length - 1].text)) l.width -= l.pieces.pop()!.width;
  }
  // One pixel all round for the outline
  const W = CHAT_MESSAGE_WIDTH + 2;
  const height = lines.length * style.line;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = height + 2;
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";
  // The baseline sits this far down a line: most of the font's size, the rest of the line under it
  const baseline = Math.round(style.line - (style.line - style.size) / 2 - style.size * 0.15);
  lines.forEach((l, i) => {
    let x = Math.round((W - l.width) / 2);
    const top = 1 + i * style.line;
    if (i === 0) {
      for (const ic of icons) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(ic.source, ic.x, ic.y, ic.w, ic.h, x, top + Math.round((style.line - CHAT_MESSAGE_ICON_SIZE) / 2), CHAT_MESSAGE_ICON_SIZE, CHAT_MESSAGE_ICON_SIZE);
        x += CHAT_MESSAGE_ICON_SIZE + ICON_GAP;
      }
    }
    for (const p of l.pieces) {
      ctx.font = p.font;
      const y = top + baseline;
      // -dm-text-outline: 1px black
      ctx.fillStyle = "#000000";
      for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) ctx.fillText(p.text, x + dx, y + dy);
      ctx.fillStyle = fill;
      ctx.fillText(p.text, x, y);
      if (p.underline && !/^\s+$/.test(p.text)) {
        ctx.fillStyle = "#000000";
        ctx.fillRect(x - 1, y, p.width + 2, 3);
        ctx.fillStyle = fill;
        ctx.fillRect(x, y + 1, p.width, 1);
      }
      x += p.width;
    }
  });
  return { canvas, height: height + 2 };
}

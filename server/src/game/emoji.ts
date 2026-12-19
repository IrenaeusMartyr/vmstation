// modules/emoji/emoji_parse.dm: :name: in chat becomes the emoji of that name from icons/emoji.dmi
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { gameOptions } from "./gamemodes/game_options";

/** The client's copy of icons/emoji.dmi: a sheet of 16 by 16 icons, with each state's place on it */
const SHEET_JSON = path.join(ROOT, "client/public/assets/icons/emoji.json");
const SHEET_URL = "/assets/icons/emoji.png";

interface Sheet {
  width: number;
  height: number;
  columns: number;
  states: Record<string, { offset: number }>;
}

let sheet: Sheet | null = null;

/** The emoji sheet, read once; an empty one if it can't be */
function emojiSheet(): Sheet {
  if (sheet) return sheet;
  try {
    sheet = JSON.parse(fs.readFileSync(SHEET_JSON, "utf8")) as Sheet;
  } catch {
    sheet = { width: 16, height: 16, columns: 1, states: {} };
  }
  return sheet;
}

/** The goonchat spritesheet's icon_tag(): the emoji drawn from the sheet, or null for no such emoji */
function iconTag(name: string): string | null {
  const s = emojiSheet();
  const state = Object.hasOwn(s.states, name) ? s.states[name] : undefined;
  if (!state) return null;
  const x = (state.offset % s.columns) * s.width;
  const y = Math.floor(state.offset / s.columns) * s.height;
  return `<span class='emoji' title='${name}' style='background-image:url(${SHEET_URL}); background-position:-${x}px -${y}px; width:${s.width}px; height:${s.height}px'></span>`;
}

/** emoji_parse(): every :name: that names an emoji becomes it; anything else between colons is left alone */
export function emojiParse(text: string): string {
  if (!gameOptions.emojis) return text;
  let parsed = "";
  let pos = 0;
  for (;;) {
    let search = text.indexOf(":", pos);
    parsed += text.slice(pos, search === -1 ? undefined : search);
    if (search === -1) break;
    pos = search;
    search = text.indexOf(":", pos + 1);
    if (search === -1) {
      parsed += text.slice(pos);
      break;
    }
    const tag = iconTag(text.slice(pos + 1, search).toLowerCase());
    if (tag) {
      parsed += tag;
      pos = search + 1;
    } else {
      parsed += text.slice(pos, search);
      pos = search;
    }
  }
  return parsed;
}

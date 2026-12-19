// What a pen or a crayon leaves on paper (parsepencode() in modules/paperwork/paper.dm), in the paper's own markup:
// {ink=colour;font}...{/ink} is a pen's, {crayon=colour}...{/crayon} a crayon's, {sign:name} a signature and {field} a
// blank that can be filled in later
import type { Item } from "../../engine/item";
import { stars } from "../speech";

/** A sheet has this many fields to fill in at most */
export const MAX_FIELDS = 15;
export const FIELD = "{field}";

const PEN_FONT = "Verdana";
/** #RRGGBB or a colour's name */
const COLOUR = /^(#[0-9a-f]{3,8}|[a-z]+)$/i;

type WritingTool = Item & { colour?: string; font?: string; paintColor?: string | null };

export const isCrayon = (I: Item | null | undefined): boolean => !!I?.isType("/obj/item/toy/crayon");
export const writesOnPaper = (I: Item | null | undefined): I is WritingTool => isCrayon(I) || !!I?.isType("/obj/item/pen");

/** The tags around what a tool writes; none for a plain black pen */
function inkOf(tool: WritingTool): [open: string, close: string] | null {
  const colour = (c: string | null | undefined, otherwise: string) => (c && COLOUR.test(c) ? c : otherwise);
  if (isCrayon(tool)) return [`{crayon=${colour(tool.paintColor, "black")}}`, "{/crayon}"];
  const ink = colour(tool.colour, "black");
  const font = tool.font ?? PEN_FONT;
  if (ink === "black" && font === PEN_FONT) return null;
  return [`{ink=${ink};${font.replace(/[^\w ]/g, "")}}`, "{/ink}"];
}

/** The ink goes inside a line's heading or bullet mark, which must come first */
function inked(text: string, tool: WritingTool): string {
  const ink = inkOf(tool);
  if (!ink) return text;
  return text.split("\n").map((line) => {
    const [, mark, rest] = /^(#{1,3} |\s*[-*] )?([\s\S]*)$/.exec(line)!;
    return rest.trim() && rest !== "---" ? `${mark ?? ""}${ink[0]}${rest}${ink[1]}` : line;
  }).join("\n");
}

/** parsemarkdown(): %s signs and %f leaves a field, and the marks the Markdown of paper doesn't have */
function shorthand(text: string, crayon: boolean): string {
  let t = text.replace(/%s(?:ign)?(?=\s|$)/gim, "{sign}").replace(/%f(?:ield)?(?=\s|$)/gim, FIELD);
  t = t.replace(/\^([^^\n]+)\^/g, "{size=large}$1{/size}").replace(/\|([^|\n]+)\|/g, "{center}$1{/center}");
  // only a pen can write small
  return crayon ? t.replace(/\(\(|\)\)/g, "") : t.replace(/\(\(([^\n]*?)\)\)/g, "{size=small}$1{/size}");
}

const SIGNATURE = /\{sign:([^}]*)\}/g;

/** Nobody signs for anybody else: a signature that wasn't there before is the writer's own, or only their handwriting */
function foolproof(before: string, after: string, name: string): string {
  const signed = new Map<string, number>();
  for (const [, who] of before.matchAll(SIGNATURE)) signed.set(who, (signed.get(who) ?? 0) + 1);
  const own = name.replace(/[{}]/g, "").slice(0, 40);
  return after.replace(/\{sign\}/g, `{sign:${own}}`).replace(SIGNATURE, (whole, who: string) => {
    const left = signed.get(who) ?? 0;
    if (left > 0) {
      signed.set(who, left - 1);
      return whole;
    }
    return who === own ? whole : who;
  });
}

/** What someone wrote where nothing was */
export function written(text: string, tool: WritingTool, name: string): string {
  return foolproof("", inked(shorthand(text, isCrayon(tool)), tool), name);
}

/** The whole sheet after somebody edited it: what they put in, between what is as it was, is in their ink */
export function rewritten(before: string, after: string, tool: WritingTool, name: string): string {
  let start = 0;
  const shortest = Math.min(before.length, after.length);
  while (start < shortest && before[start] === after[start]) start++;
  let end = 0;
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  // never from inside a tag
  const open = after.lastIndexOf("{", start - 1);
  const close = after.lastIndexOf("}", start - 1);
  const insideTag = open > close;
  const added = after.slice(start, after.length - end);
  if (insideTag || added.includes("{") !== added.includes("}")) return foolproof(before, after, name);
  return foolproof(before, after.slice(0, start) + inked(shorthand(added, isCrayon(tool)), tool) + after.slice(after.length - end), name);
}

/** Fields past the last allowed one are only blanks */
export function limitFields(text: string): string {
  let n = 0;
  return text.replaceAll(FIELD, () => (n++ < MAX_FIELDS ? FIELD : ""));
}

/** addtofield(): text into the field with this number, which stays open for more */
export function addToField(info: string, field: number, text: string): string | null {
  let at = -1;
  for (let i = 0; i <= field; i++) {
    at = info.indexOf(FIELD, at + 1);
    if (at < 0) return null;
  }
  return info.slice(0, at) + text + info.slice(at);
}

/** stars(), leaving the tags whole */
export const starsOnPaper = (info: string) => info.split(/(\{[^}\n]*\})/).map((part, i) => (i % 2 ? part : stars(part))).join("");

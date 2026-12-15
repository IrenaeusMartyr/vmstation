// What the atmospherics windows share: numbers typed in, and clamping
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { prompts } from "../input";
import { canUseUI, type UIHost } from "../ui";

/** input() as num|null in a ui_act(): null when cancelled, or when the user can't use the window any more */
export async function askNumber(user: Mob, host: Atom & UIHost, prompt: string, value: number): Promise<number | null> {
  const answer = await prompts.num(user, host.name, prompt, value);
  return answer === null || !Number.isFinite(answer) || !canUseUI(user, host) ? null : answer;
}
/** A window's amount parameter: "max", "input" (asked for) or a number. null if nothing usable */
export async function askedAmount(user: Mob, host: Atom & UIHost, raw: unknown, max: number, prompt: string, value: number): Promise<number | null> {
  if (raw === "max") return max;
  if (raw === "input") return askNumber(user, host, prompt, value);
  const amount = Number(raw);
  return raw !== undefined && raw !== null && raw !== "" && Number.isFinite(amount) ? amount : null;
}
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

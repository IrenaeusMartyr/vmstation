// Cargo bounties. Centcom wants weird stuff; ship it on the supply shuttle for big money. Ported from
// modules/cargo/bounty*.dm (the item bounties; their wanted types and rewards come straight from the typetree)
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { openUI, type UIHost } from "../ui";
import { departmentBudgets } from "../economy";
import { minorAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, shuffle } from "../util";

export interface Bounty {
  id: string;
  name: string;
  description: string;
  reward: number;
  required: number;
  shipped: number;
  wanted: string[];
  includeSubtypes: boolean;
  claimed: boolean;
  /** Shown first, and worth more */
  highPriority: boolean;
}

export const bounties: Bounty[] = [];

/** new /datum/bounty/item/x: its wanted types and reward from the typetree */
function makeItemBounty(p: string): Bounty | null {
  const v = resolvedVars(p);
  if (!v.name || !Array.isArray(v.wantedTypes)) return null;
  const wanted = (v.wantedTypes as unknown[]).map((w) => String((w as { $type?: string })?.$type ?? w)).filter((w) => typeExists(w));
  if (!wanted.length) return null;
  return { id: p, name: String(v.name), description: String(v.description ?? ""), reward: Number(v.reward ?? 1000), required: Number(v.requiredCount ?? 1), shipped: 0, wanted, includeSubtypes: v.includeSubtypes !== false, claimed: false, highPriority: false };
}

export function setupBounties(n = 12) {
  bounties.length = 0;
  const seen = new Set<string>();
  for (const p of shuffle(subtypesOf("/datum/bounty/item"))) {
    if (bounties.length >= n) break;
    const B = makeItemBounty(p);
    if (!B || seen.has(B.name)) continue;
    seen.add(B.name);
    bounties.push(B);
  }
}

/** random_bounty(): a new bounty of a random type, not yet on the list */
export function randomBounty(): Bounty | null {
  const pool = subtypesOf("/datum/bounty/item");
  return pool.length ? makeItemBounty(pick(pool)) : null;
}

/** mark_high_priority() */
export function markHighPriority(B: Bounty, scaleReward = 2) {
  if (B.highPriority) return;
  B.highPriority = true;
  B.reward = Math.round(B.reward * scaleReward);
}

/** try_add_bounty(): item bounties of the same type aren't compatible */
export function tryAddBounty(B: Bounty | null): boolean {
  if (!B || !B.name || !B.description) return false;
  if (bounties.some((O) => O.id === B.id)) return false;
  bounties.push(B);
  return true;
}
const matches = (b: Bounty, a: Atom) => b.wanted.some((w) => (b.includeSubtypes ? a.isType(w) : a.type === w));

world.events.on("cargoShipped", (a: Atom, out?: { matched: boolean }) => {
  for (const b of bounties) {
    if (b.claimed || b.shipped >= b.required || !matches(b, a)) continue;
    if (out) out.matched = true;
    b.shipped += Math.max(1, Number((a as Atom & { amount?: number }).amount ?? 1));
    if (b.shipped >= b.required) {
      b.claimed = true;
      departmentBudgets.CAR += b.reward;
      minorAnnounce(`Bounty "${b.name}" completed. ${b.reward} credits have been added to the cargo budget.`, "Central Command Bounty Program");
      log(LogCategory.Economy, `bounty ${b.name} completed for ${b.reward}`);
    }
    return;
  }
});
// The export scanner asks without shipping anything
world.events.on("cargoBountyCheck", (a: Atom, out: { matched: boolean }) => {
  if (bounties.some((b) => !b.claimed && b.shipped < b.required && matches(b, a))) out.matched = true;
});
world.events.on("roundStart", () => setupBounties());

export class BountyConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/bounty";
  private lastPrint = 0;
  uiKind = "bounties";
  uiSize: [number, number] = [520, 560];
  override attackHand(user: Mob) {
    if (this.stat) return false;
    if (!bounties.length) setupBounties();
    openUI(user, this);
    return true;
  }
  uiData() {
    return { budget: departmentBudgets.CAR, bounties: bounties.map((b) => ({ name: b.name, description: b.description, reward: b.reward, shipped: b.shipped, required: b.required, claimed: b.claimed })) };
  }
  uiAct(user: Mob, action: string) {
    if (action !== "print" || Date.now() < this.lastPrint + 10_000) return false;
    this.lastPrint = Date.now();
    const p = world.spawn<Item & { info: string; name: string }>("/obj/item/paper", this.getTurf());
    p.name = "paper - Bounties";
    p.info = "**Nanotrasen Cargo Bounties**\n\n" + bounties.map((b) => `**${b.name}** (${b.claimed ? "COMPLETED" : `${b.shipped}/${b.required}`}) - ${b.reward} credits  \n${b.description}`).join("\n\n");
    user.putInHands(p);
    this.playSound("sound/items/poster_being_created.ogg", 50, true);
    return true;
  }
}

registerType("/obj/machinery/computer/bounty", BountyConsole);

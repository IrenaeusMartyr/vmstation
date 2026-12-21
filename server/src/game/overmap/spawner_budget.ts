// The ghost role budget (a departure, docs/2026-12-20-space.md): off the station, how many ghost roles a round has
// is limited by points. Lavaland's spawners are counted first, as its ruins already placed them, and share the points
// with what's left: the planets' settlements and the ships, picked at random until the points run out. A settlement
// that isn't picked is still there, empty; a ship that isn't picked doesn't come. The seed ship (seedship.ts) is
// weighed before any of them, lavaland included: when the points cover its twenty sleepers it comes, and by default
// that is all the points there are.
import { world } from "../../engine/world";
import { settings } from "../../config";
import { MobSpawn } from "../mob_spawn";
import { AshWalkerNest } from "../ghost_roles";
import { info } from "../../log";
import { shuffle } from "../util";

/** One group of off-station roles: what it costs, and what's done if it's picked or not */
export interface RoleGroup {
  id: string;
  cost: number;
  /** Weighed before lavaland and before the rest, against the whole budget (the seed ship) */
  first?: boolean;
  keep(): void;
  drop(): void;
}

/** What spends the budget each round, and what it left */
export const budget = { total: 0, lavaland: 0, picked: [] as string[], dropped: [] as string[] };

/** The spawners a group of spawners on the map costs: a use each, and a permanent one counts double */
export function spawnerCost(list: MobSpawn[]) {
  return list.reduce((n, s) => n + (s.permanent ? 2 : Math.max(1, s.uses)), 0);
}

/** Lavaland's ghost roles: the ruins' sleepers and eggs, and three for each ash walker nest */
export function lavalandCost(levels: number[]) {
  let cost = 0;
  for (const S of world.instancesOf(MobSpawn)) {
    if (!S.ghostUsable || S.roundstart || S.budgetGroup || !levels.includes(S.z)) continue;
    cost += S.permanent ? 2 : Math.max(1, S.uses);
  }
  for (const A of world.instancesOf(AshWalkerNest)) if (levels.includes(A.z)) cost += 3;
  return cost;
}

/** The planets' groups: their spawners, kept or cleared */
export function mapGroups(): RoleGroup[] {
  const byGroup = new Map<string, MobSpawn[]>();
  for (const S of world.instancesOf(MobSpawn)) {
    if (!S.budgetGroup || S.destroyed) continue;
    byGroup.set(S.budgetGroup, [...(byGroup.get(S.budgetGroup) ?? []), S]);
  }
  return [...byGroup].map(([id, list]) => ({
    id,
    cost: spawnerCost(list),
    keep: () => {},
    drop: () => {
      for (const S of list) if (!S.destroyed) S.qdel();
    },
  }));
}

/** Picks the groups: those that go first, then lavaland's cost, then the rest in a random order while the points last */
export function spendBudget(lavalandLevels: number[], groups: RoleGroup[], total = settings.game.ghostRoleBudget, all = settings.game.allGhostRoles) {
  budget.total = total;
  budget.lavaland = lavalandCost(lavalandLevels);
  budget.picked = [];
  budget.dropped = [];
  let left = total;
  const order = [...groups.filter((G) => G.first), null, ...shuffle(groups.filter((G) => !G.first))];
  for (const G of order) {
    // Lavaland's roles are already on the map: they are paid for after whatever goes first, picked or not
    if (!G) {
      left -= budget.lavaland;
      continue;
    }
    // VMSTATION_ALL_GHOST_ROLES (on in .env.testing): nothing is left out, so every planet and ship can be tried
    if (all || G.cost <= left) {
      left -= G.cost;
      budget.picked.push(G.id);
      G.keep();
    } else {
      budget.dropped.push(G.id);
      G.drop();
    }
  }
  info(`ghost role budget ${all ? "off (VMSTATION_ALL_GHOST_ROLES)" : total}: lavaland ${budget.lavaland}, kept ${budget.picked.join(", ") || "nothing"}; left out ${budget.dropped.join(", ") || "nothing"}`);
}

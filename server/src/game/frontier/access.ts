// The doors of the frontier's ships (a departure, docs/2026-12-21-frontier.md): each faction's ships have six accesses
// of their own, and a crew's cards open their own ships' doors and nobody else's. The Free Colonies' are the seed
// ship's (overmap/seedship.ts).
import type { FactionId, PostId } from "./factions";

export type Door = "crew" | "command" | "security" | "medical" | "engineering" | "stores";
const DOORS: readonly Door[] = ["crew", "command", "security", "medical", "engineering", "stores"];
const BASE: Record<FactionId, number> = { settlers: 250, nanotrasen: 260, lizard: 270, syndicate: 280 };
/** Candlewick's own staff doors */
export const CANDLEWICK_ACCESS = 290;

export const access = (faction: FactionId, door: Door) => BASE[faction] + DOORS.indexOf(door);
/** All six of a faction's, by name: `const A = shipAccess("lizard")`, then `A.engineering` */
export const shipAccess = (faction: FactionId) => Object.fromEntries(DOORS.map((d) => [d, access(faction, d)])) as Record<Door, number>;

const OPENS: Record<PostId, Door[]> = {
  captain: ["crew", "command", "security", "medical", "engineering", "stores"],
  mate: ["crew", "command", "security", "medical", "engineering", "stores"],
  helm: ["crew", "command"],
  gunner: ["crew", "command", "security"],
  chief: ["crew", "command", "engineering", "stores"],
  engineer: ["crew", "engineering"],
  surgeon: ["crew", "medical"],
  surveyor: ["crew", "medical"],
  marine: ["crew", "security"],
  quartermaster: ["crew", "stores", "command"],
  hand: ["crew"],
  mind: [...DOORS],
  unit: [...DOORS],
};
export const postAccess = (faction: FactionId, post: PostId) => OPENS[post].map((d) => access(faction, d));

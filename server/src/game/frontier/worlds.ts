// The four worlds the frontier adds to the space branch's (a departure, docs/2026-12-21-frontier.md): Merrow, Gloam,
// Vane and Carrow. Each is drawn in overmap/planet_<name>.ts, which exports its PlanetDef.
import type { PlanetDef } from "../overmap/planet_parts";
import { MERROW } from "../overmap/planet_merrow";
import { GLOAM } from "../overmap/planet_gloam";
import { VANE } from "../overmap/planet_vane";
import { CARROW } from "../overmap/planet_carrow";

export const FRONTIER_PLANETS: PlanetDef[] = [MERROW, GLOAM, VANE, CARROW].filter((P) => P.id);

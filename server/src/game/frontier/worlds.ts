// The places the frontier adds to the space branch's (a departure, docs/2026-12-21-frontier.md): Merrow, Gloam,
// Vane and Carrow, and the Vigil, which is a ship nobody has flown for a long time. Each is drawn in overmap/planet_<name>.ts, which exports its PlanetDef.
import type { PlanetDef } from "../overmap/planet_parts";
import { MERROW } from "../overmap/planet_merrow";
import { GLOAM } from "../overmap/planet_gloam";
import { VANE } from "../overmap/planet_vane";
import { CARROW } from "../overmap/planet_carrow";
import { VIGIL } from "../overmap/planet_vigil";

export const FRONTIER_PLANETS: PlanetDef[] = [MERROW, GLOAM, VANE, CARROW, VIGIL].filter((P) => P.id);

// What the ships drawn for the overmap share (a departure, docs/2026-12-20-space.md): the docking port every one of
// them has, and the list of their templates. Each ship is drawn in a file of its own, in layers (drafting.ts): the
// Lizard Empire's scout in ship_scout.ts, the Syndicate's survey vessel in ship_surveyor.ts and the seed ship in
// seedship.ts. The thrusters burn plasma from the heaters behind them (engines.ts), fed through a fuel port.
import { NORTH, EAST } from "@vmstation/shared";
import type { MapJson } from "../../engine/world";
import { lizardScout } from "./ship_scout";
import { syndicateSurveyor } from "./ship_surveyor";

/** The docking port of every one of them: in the outer door of its lock, on the east side, the ship's bow to the north */
export const PORT = { dir: NORTH, portDirection: EAST, preferredDirection: NORTH, callTime: 150, ignitionTime: 50, movementForce: { KNOCKDOWN: 0, THROW: 0 } };

/** The templates, by the name setup.ts loads them under */
export const SHIP_TEMPLATES: Record<string, () => MapJson> = {
  lizard_scout: lizardScout,
  syndicate_explorer: syndicateSurveyor,
};

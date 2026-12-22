// How far a silicon's say goes. On the station it goes everywhere; a game with more than one crew in it says otherwise
// (frontier/minds.ts)
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";

export const siliconReach = {
  /** Whether it can look at a place through cameras */
  mayLook: (_ai: Mob, _T: Turf): boolean => true,
  /** Whether the machines there will listen to it */
  mayWork: (_s: Mob, _A: Atom): boolean => true,
  /** Whether two places on different levels are on one network */
  oneNetwork: (_ai: Mob, _A: Atom): boolean => false,
  /** Whether a cyborg can be slaved to an AI */
  serves: (_borg: Mob, _ai: Mob): boolean => true,
};

// RCD modes and design disk flags (__DEFINES/construction.dm), and what rcd_vals() answers. Kept apart from the
// RCD itself so turfs, structures and machinery can answer an RCD without loading it.

export enum RcdMode {
  FloorWall = 1,
  Airlock = 2,
  Deconstruct = 3,
  WindowGrille = 4,
  Machine = 8,
  Computer = 16,
}
export const RCD_UPGRADE_FRAMES = 1;
export const RCD_UPGRADE_SIMPLE_CIRCUITS = 2;

/** rcd_vals(): the mode passed on to rcd_act(), the delay in milliseconds and the matter it costs */
export interface RcdVals {
  mode: number;
  delay: number;
  cost: number;
}

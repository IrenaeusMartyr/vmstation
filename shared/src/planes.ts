// Draw ordering. Planes are big buckets, layers sort inside a plane.
// These numbers came from tg's __DEFINES/layers.dm, kept the same so map vars line up
export const PLANE_SPACE = -95;
export const PLANE_FLOOR = -2;
export const PLANE_GAME = -1;
export const PLANE_ABOVE_GAME = 3;
export const PLANE_LIGHTING = 15;
export const PLANE_ABOVE_LIGHTING = 16;
export const PLANE_HUD = 20;

export const SPACE_LAYER = 1.8;
export const TURF_LAYER = 2;
export const BELOW_OPEN_DOOR_LAYER = 2.6;
export const OPEN_DOOR_LAYER = 2.7;
export const TABLE_LAYER = 2.8;
export const BELOW_OBJ_LAYER = 2.9;
export const OBJ_LAYER = 3;
export const CLOSED_DOOR_LAYER = 3.1;
export const ABOVE_OBJ_LAYER = 3.2;
export const LYING_MOB_LAYER = 3.8;
export const MOB_LAYER = 4;
export const ABOVE_MOB_LAYER = 4.1;
export const FLY_LAYER = 5;
export const GHOST_LAYER = 6;

// directions. same bitflag numbers as BYOND because they're actually pretty smart:
// diagonals are just two cardinals OR'd together. NORTH|EAST = NORTHEAST. neat
export const NORTH = 1;
export const SOUTH = 2;
export const EAST = 4;
export const WEST = 8;
export const NORTHEAST = NORTH | EAST;
export const NORTHWEST = NORTH | WEST;
export const SOUTHEAST = SOUTH | EAST;
export const SOUTHWEST = SOUTH | WEST;
export const UP = 16;
export const DOWN = 32;

export const CARDINALS = [NORTH, SOUTH, EAST, WEST] as const;
export const ALL_DIRS = [NORTH, SOUTH, EAST, WEST, NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST] as const;

/** dx/dy for a dir. y goes UP when going north (map coords, not screen coords!!) */
export function dirOffset(dir: number): [number, number] {
  let dx = 0, dy = 0;
  if (dir & NORTH) dy += 1;
  if (dir & SOUTH) dy -= 1;
  if (dir & EAST) dx += 1;
  if (dir & WEST) dx -= 1;
  return [dx, dy];
}

export function turnAround(dir: number): number {
  let out = 0;
  if (dir & NORTH) out |= SOUTH;
  if (dir & SOUTH) out |= NORTH;
  if (dir & EAST) out |= WEST;
  if (dir & WEST) out |= EAST;
  return out;
}

/** rotates a dir by degrees (multiples of 45), positive = clockwise like byond's turn() is NOT. byond is ccw. we do clockwise because its less confusing */
export function turnDir(dir: number, degrees: number): number {
  const order = [NORTH, NORTHEAST, EAST, SOUTHEAST, SOUTH, SOUTHWEST, WEST, NORTHWEST];
  const i = order.indexOf(dir);
  if (i < 0) return dir;
  const steps = Math.round(degrees / 45);
  return order[(((i + steps) % 8) + 8) % 8];
}

/** which way do you have to go from a to b */
export function dirTo(ax: number, ay: number, bx: number, by: number): number {
  let d = 0;
  if (by > ay) d |= NORTH;
  else if (by < ay) d |= SOUTH;
  if (bx > ax) d |= EAST;
  else if (bx < ax) d |= WEST;
  return d;
}

/** DMI files store dirs in this order. needed to find the right frame */
export const DMI_DIR_ORDER = [SOUTH, NORTH, EAST, WEST, SOUTHEAST, SOUTHWEST, NORTHEAST, NORTHWEST];

export function dirName(dir: number): string {
  return ({ 1: "north", 2: "south", 4: "east", 8: "west", 5: "northeast", 9: "northwest", 6: "southeast", 10: "southwest" } as Record<number, string>)[dir] ?? "nowhere";
}

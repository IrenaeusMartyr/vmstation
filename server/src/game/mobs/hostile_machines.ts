// The classes of the machines a hostile mob goes for as it does for mobs (ListTargets(): porta turrets, mechs and
// ocular wardens), added by the files that make them. A module of its own so that none of them imports simple.ts
import type { Atom } from "../../engine/atom";

export const hostileMachineClasses: (abstract new (...args: never[]) => Atom)[] = [];

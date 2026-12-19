// chem_splash.dm: the reactants of a grenade or payload mixed, heated, reacted and splashed over the area
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Reagents } from "./holder";
import { ReagentMethod } from "./reagent";
import { steamSpread } from "../effects/effects";
import { atmosCanPass } from "../atmos/air";

/** chem_splash(): mix, heat, react, and splash what's left over the area */
export function chemSplash(epicenter: Turf, range: number, reactants: Reagents[], extraHeat = 0, threatscale = 1): boolean {
  const total = reactants.reduce((a, r) => a + r.total, 0);
  if (!reactants.length || threatscale <= 0 || total <= 0) return false;
  const holder = new Reagents(total * threatscale, epicenter);
  let temps = 0;
  for (const r of reactants) {
    temps += r.chemTemp;
    holder.noReact = true;
    r.transferTo(holder, r.total, threatscale);
    holder.noReact = false;
  }
  holder.chemTemp = temps / reactants.length + extraHeat;
  holder.handleReactions();
  if (holder.total <= 0 || range < 0) return true;
  // The steam puff, then everything the splash can reach without going round corners
  const steam = steamSpread(10, false, epicenter);
  steam.attach(epicenter);
  steam.start();
  const accessible = new Set<Turf>([epicenter]);
  for (let i = 1; i <= range; i++) {
    const ring = [...world.turfsInRange(epicenter, i)].filter((t) => Math.max(Math.abs(t.x - epicenter.x), Math.abs(t.y - epicenter.y)) === i);
    // Purely diagonal turfs go last
    ring.sort((a, b) => Number(Math.abs(a.x - epicenter.x) === Math.abs(a.y - epicenter.y)) - Number(Math.abs(b.x - epicenter.x) === Math.abs(b.y - epicenter.y)));
    for (const t of ring) {
      if (accessible.has(t)) continue;
      for (const d of [1, 2, 4, 8]) {
        const n = t.getStep(d);
        if (n && accessible.has(n) && atmosCanPass(t, n)) {
          accessible.add(t);
          break;
        }
      }
    }
  }
  for (const t of accessible) {
    if (!world.inView(epicenter, t, range)) continue;
    const things: Atom[] = [t];
    const walk = (a: Atom) => {
      for (const c of a.contents) {
        things.push(c);
        walk(c);
      }
    };
    walk(t);
    for (const a of things) {
      const d = Math.max(1, Math.max(Math.abs(t.x - epicenter.x), Math.abs(t.y - epicenter.y)));
      holder.reaction(a, ReagentMethod.Touch, 0.5 / 2 ** d);
    }
    if (extraHeat >= 300) world.events.emit("hotspotExpose", t, extraHeat * 2, 5);
  }
  return true;
}

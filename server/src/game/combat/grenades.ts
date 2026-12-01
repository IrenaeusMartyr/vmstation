// Grenades that aren't flashbangs. The original had a dozen kinds and they all used to just explode here.
// EMP grenades pulse, smoke grenades smoke, delivery grenades spawn their payload, clusterbangs scatter
// more grenades. Chem grenades are in combat/chem_grenades.ts
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { typeExists, resolvedVars } from "../../engine/typetree";
import { cloud } from "../reagents/special";
import { explosion } from "../explosion";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import type { Grenade } from "./weapons";

/** Returns true if it handled the grenade (so the caller doesn't do the generic boom) */
export function detonateSpecial(g: Grenade): boolean {
  const t = g.getTurf();
  if (!t) return true;
  const is = (p: string) => g.isType(`/obj/item/grenade/${p}`);
  if (is("empgrenade")) {
    for (const n of world.turfsInRange(t, 10)) for (const c of n.contents) c.empAct(Math.hypot(n.x - t.x, n.y - t.y) <= 4 ? 1 : 2);
    g.playSound("sound/effects/empulse.ogg", 80, true);
    return true;
  }
  if (is("smokebomb")) {
    cloud(t, 3, "/obj/effect/particle_effect/smoke", 15);
    g.playSound("sound/effects/smoke.ogg", 60, true);
    return true;
  }
  if (is("syndieminibomb")) {
    explosion(t, 1, 2, 4, 4);
    return true;
  }
  if (is("spawnergrenade")) {
    const st = resolvedVars(g.type).spawnerType as unknown;
    const list = (Array.isArray(st) ? st : [st]).map((x) => (x as { $type?: string })?.$type ?? x).filter((x): x is string => typeof x === "string" && typeExists(x));
    const amount = Number(resolvedVars(g.type).deliveryAmt ?? 8);
    if (list.length) for (let i = 0; i < amount; i++) {
      const spot = pick([...world.turfsInRange(t, 1)].filter((n) => !n.density)) ?? t;
      world.spawn(pick(list), spot);
    }
    return true;
  }
  if (is("clusterbuster")) {
    const payload = ((resolvedVars(g.type).payload as { $type?: string } | undefined)?.$type) ?? "/obj/item/grenade/flashbang/cluster";
    if (typeExists(payload)) {
      const n = 4 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) {
        const spot = pick([...world.turfsInRange(t, 3)].filter((x) => !x.density)) ?? t;
        const sub = world.spawn<Grenade>(payload, spot);
        sub.addTimer(() => sub.destroyed || sub.detonate(), 10 + Math.floor(Math.random() * 20));
      }
    }
    return true;
  }
  log(LogCategory.Game, `${g.type} went off with the generic boom`);
  return false;
}

world.events.on("grenadeDetonate", (g: Grenade, r: { handled: boolean }) => {
  r.handled = detonateSpecial(g);
});

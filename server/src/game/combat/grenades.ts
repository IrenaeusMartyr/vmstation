// grenades that aren't flashbangs. the original had a dozen kinds and they all used to just explode here, oops.
// emp grenades pulse, smoke grenades smoke, delivery grenades spawn their payload, clusterbangs scatter
// more grenades, chem grenades mix their beakers (or their prebuilt payload) and let the chemistry happen
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { typeExists, resolvedVars } from "../../engine/typetree";
import { Reagents } from "../reagents/holder";
import { GlassContainer } from "../reagents/containers";
import { dose, cloud } from "../reagents/special";
import { explosion } from "../explosion";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import type { Grenade } from "./weapons";

/** the prebuilt chem grenade payloads (the original filled their beakers in Initialize) */
const CHEM_PAYLOADS: Record<string, { reagents: Record<string, number>; heat?: number; fire?: boolean }> = {
  cleaner: { reagents: { "/datum/reagent/fluorosurfactant": 40, "/datum/reagent/water": 40, "/datum/reagent/space_cleaner": 10 } },
  ez_clean: { reagents: { "/datum/reagent/fluorosurfactant": 40, "/datum/reagent/water": 40, "/datum/reagent/space_cleaner": 10 } },
  metalfoam: { reagents: { "/datum/reagent/aluminium": 30, "/datum/reagent/fluorosurfactant": 10, "/datum/reagent/toxin/acid/fluacid": 10 } },
  smart_metal_foam: { reagents: { "/datum/reagent/aluminium": 75, "/datum/reagent/smart_foaming_agent": 25, "/datum/reagent/toxin/acid/fluacid": 25 } },
  antiweed: { reagents: { "/datum/reagent/toxin/plantbgone": 40, "/datum/reagent/fluorosurfactant": 10, "/datum/reagent/water": 10 } },
  teargas: { reagents: { "/datum/reagent/consumable/condensedcapsaicin": 60, "/datum/reagent/smoke_powder": 40 }, heat: 400 },
  facid: { reagents: { "/datum/reagent/toxin/acid/fluacid": 80, "/datum/reagent/fluorosurfactant": 10, "/datum/reagent/water": 10 } },
  tuberculosis: { reagents: { "/datum/reagent/smoke_powder": 40, "/datum/reagent/blood": 20 }, heat: 400 },
  incendiary: { reagents: {}, fire: true },
  pyro: { reagents: {}, fire: true },
  clf3: { reagents: { "/datum/reagent/clf3": 80 }, fire: true },
  colorful: { reagents: { "/datum/reagent/colorful_reagent": 40, "/datum/reagent/smoke_powder": 40 }, heat: 400 },
  glitter: { reagents: { "/datum/reagent/smoke_powder": 40 }, heat: 400 },
  holy: { reagents: { "/datum/reagent/water/holywater": 50, "/datum/reagent/fluorosurfactant": 20, "/datum/reagent/water": 20 } },
  cryo: { reagents: { "/datum/reagent/consumable/frostoil": 60, "/datum/reagent/smoke_powder": 30 }, heat: 400 },
  bioterrorfoam: { reagents: { "/datum/reagent/toxin": 30, "/datum/reagent/fluorosurfactant": 20, "/datum/reagent/water": 20 } },
};

function chem(g: Grenade, t: Turf) {
  const holder = new Reagents(1000, g);
  // player made chem grenades: whatever beakers they stuck in
  for (const c of [...g.contents]) if (c instanceof GlassContainer) c.reagents.transferTo(holder, c.reagents.total);
  const key = Object.keys(CHEM_PAYLOADS).find((k) => g.type.endsWith(`/chem_grenade/${k}`) || g.type.includes(`/chem_grenade/${k}/`));
  const payload = key ? CHEM_PAYLOADS[key] : null;
  if (payload) {
    holder.temperature = payload.heat ?? 300;
    holder.noReact = true;
    for (const [r, n] of Object.entries(payload.reagents)) holder.add(r, n);
    holder.noReact = false;
    if (payload.fire) {
      // fire grenades: set the floor on fire around the boom
      for (const n of world.turfsInRange(t, 2)) {
        if (n.density) continue;
        if (typeExists("/obj/effect/hotspot")) world.spawn("/obj/effect/hotspot", n);
        for (const c of n.contents) if (c instanceof Living) {
          c.adjustFireStacks(5);
          c.igniteMob();
        }
      }
    }
  }
  holder.handleReactions();
  // whatever didn't react gets splashed on everyone close
  if (holder.total > 0) {
    cloud(t, 1, "/obj/effect/particle_effect/smoke", 5);
    dose(holder, t, 2, "get splashed by the grenade");
  }
}

/** returns true if it handled the grenade (so the caller doesn't do the generic boom) */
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
  if (is("chem_grenade")) {
    chem(g, t);
    return true;
  }
  log(LogCategory.Game, `${g.type} went off with the generic boom`);
  return false;
}

world.events.on("grenadeDetonate", (g: Grenade, r: { handled: boolean }) => {
  r.handled = detonateSpecial(g);
});

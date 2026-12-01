// zero-g. Ported (simplified) from the original Process_Spacemove + newtonian movement: in space you can't just walk,
// you need something to push off from (a wall, a lattice, a table...). Push off into the void and you drift in
// that direction until you hit something or reach gravity. A jetpack (turned on) lets you fly around properly
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Living } from "./living";
import { Human } from "./human";
import { Tank } from "../atmos/machines";
import { hasGravity } from "../power/gravity";
import { Subsystem, Master } from "../../controllers/master";

export function noGravity(t: Turf | null): boolean {
  if (!t) return false;
  if (t.isType("/turf/open/space") || t.area.type.startsWith("/area/space")) return true;
  // Station decks float when the gravity generator is down (power/gravity.ts)
  return !hasGravity(t);
}

/** Something solid next to you to kick off from */
export function canPushOff(t: Turf): boolean {
  // Original: with gravity, any floor is fine (exterior plating included)
  if (!t.isType("/turf/open/space") && hasGravity(t)) return true;
  const floating = !t.isType("/turf/open/space");
  for (const n of world.neighbours(t, true)) {
    // No gravity on a floor: only walls and dense stuff to grab. In space, any non-space turf will do
    if (n.density || (!floating && !n.isType("/turf/open/space"))) return true;
    if (n.contents.some((c) => c.density || c.isType("/obj/structure/lattice") || c.isType("/obj/structure/grille") || c.isType("/obj/structure/table"))) return true;
  }
  return t.contents.some((c) => c.isType("/obj/structure/lattice"));
}

export class Jetpack extends Tank {
  override type = "/obj/item/tank/jetpack";
  on = false;
  override attackSelf(user: Mob) {
    this.on = !this.on;
    user.toChat(`<span class='notice'>You turn ${this.on ? "on" : "off"} the jetpack.</span>`);
    this.iconState = this.iconState.replace(/-on$/, "") + (this.on ? "-on" : "");
  }
  /** One puff of gas per move */
  thrust(): boolean {
    if (!this.on) return false;
    if (this.air.totalMoles() < 0.005) return false;
    this.air.remove(0.005);
    return true;
  }
}

/** Anything on the back that can thrust: jetpacks, and flight packs (items/flightsuit.ts) while flying */
type Thruster = { on: boolean; thrust(): boolean };
function jetpackOf(m: Mob): Thruster | null {
  // Cyborg ion thrusters (borg/upgrade/thrusters): ionpulse(), a little charge per push
  const borg = m as Mob & { ionpulse?: boolean; cell?: { use(n: number): boolean } | null };
  if (borg.ionpulse) return { on: true, thrust: () => !!borg.cell?.use(10) };
  if (!(m instanceof Human)) return null;
  // Implanted thrusters, when they're on
  const imp = m.contents.find((o) => o.isType("/obj/item/organ/cyberimp/chest/thrusters") && (o as unknown as Thruster).on) as unknown as Thruster | undefined;
  if (imp) return imp;
  // A hardsuit's built-in jetpack comes first when it's switched on
  const built = (m.slots.wear_suit as (Item & { suitJetpack?: SuitJetpack | null }) | null)?.suitJetpack;
  if (built?.on) return built;
  const back = m.slots.back as (typeof m.slots.back & Partial<Thruster>) | null;
  if (back instanceof Jetpack) return back;
  if (back && typeof back.thrust === "function") return back as unknown as Thruster;
  const suit = m.slots.s_store;
  return suit instanceof Jetpack ? suit : null;
}

/** The hardsuit jetpack upgrade (jetpack.dm): thrusters built into the suit, fed by the tank in suit storage */
export class SuitJetpack extends Jetpack {
  override type = "/obj/item/tank/jetpack/suit";
  override attackSelf() {}
  wearer(): Human | null {
    const suit = this.loc;
    const h = suit?.loc;
    return suit?.isType("/obj/item/clothing/suit/space/hardsuit") && h instanceof Human && h.slots.wear_suit === suit ? h : null;
  }
  toggle(user: Mob) {
    if (this.on) return this.turnOff(user);
    if (!this.loc?.isType("/obj/item/clothing/suit/space/hardsuit")) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be connected to a hardsuit!</span>`);
    const h = this.wearer();
    if (!h || h !== user) return;
    if (!h.slots.s_store?.isType("/obj/item/tank/internals")) return user.toChat("<span class='warning'>You need a tank in your suit storage!</span>");
    this.on = true;
    user.toChat("<span class='notice'>You turn the jetpack on.</span>");
  }
  turnOff(user?: Mob) {
    if (!this.on) return;
    this.on = false;
    user?.toChat("<span class='notice'>You turn the jetpack off.</span>");
  }
  override thrust(): boolean {
    if (!this.on) return false;
    const tank = this.wearer()?.slots.s_store as (Item & { air?: { totalMoles(): number; remove(n: number): unknown } }) | null | undefined;
    if (!tank?.isType("/obj/item/tank/internals") || !tank.air || tank.air.totalMoles() < 0.005) {
      this.turnOff(this.wearer() ?? undefined);
      return false;
    }
    tank.air.remove(0.005);
    return true;
  }
}

export const drifting = new Map<Living, number>();

world.events.on("preMove", (m: Mob, dir: number, out: { blocked: boolean }) => {
  if (!(m instanceof Living) || m.isType("/mob/dead") || m.buckledTo) return;
  const t = m.getTurf();
  if (!noGravity(t) || !t) {
    drifting.delete(m);
    return;
  }
  if (jetpackOf(m)?.thrust() || (m as Mob & { species?: { spaceMove?(h: Mob): boolean } }).species?.spaceMove?.(m)) {
    drifting.delete(m);
    return;
  }
  if (!canPushOff(t)) {
    // No handholds: you go where newton says, not where you want
    out.blocked = true;
    return;
  }
  // Pushing off: this step goes ahead, and if it lands you in the void you keep going
  setTimeout(() => {
    const now = m.getTurf();
    if (noGravity(now) && now && !canPushOff(now) && !jetpackOf(m)?.on) drifting.set(m, dir);
  }, 0);
});

export class DriftSubsystem extends Subsystem {
  name = "Drift";
  override wait = 5; // Half a second per tile
  fire() {
    for (const [m, dir] of drifting) {
      const t = m.getTurf();
      if (m.destroyed || !noGravity(t) || m.anchored || m.buckledTo || m.pulledBy) {
        drifting.delete(m);
        continue;
      }
      if (!m.step(dir)) drifting.delete(m); // Bonk
    }
  }
}
export const SSdrift = new DriftSubsystem();
Master.add(SSdrift);

registerType("/obj/item/tank/jetpack", Jetpack);

// paralysed legs (brain trauma paralysis, the Paraplegic quirk): no walking. you can still crawl, and a
// wheelchair (handled before this hook) still moves you
world.events.on("preMove", (m: Mob, _dir: number, out: { blocked: boolean }) => {
  const traits = (m as { traits?: Set<string> }).traits;
  if (traits?.has("paralysis_l_leg") && traits.has("paralysis_r_leg") && !m.buckledTo && !(m as { lying?: boolean }).lying) out.blocked = true;
});

registerType("/obj/item/tank/jetpack/suit", SuitJetpack);

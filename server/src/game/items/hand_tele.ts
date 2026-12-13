// The hand teleporter (game/objects/items/teleportation.dm). It locks on to any teleporter console's target (Active if
// that teleporter is engaged), or a random spot nearby, and opens a portal pair for thirty seconds; three pairs at a
// time. Using it on one of its own portals closes the pair.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Portal, createPortalPair, tryMoveAdjacent, type PortalCreator } from "../effects/portals";
import { getTeleportTurf } from "../effects/teleport";
import { TeleporterConsole } from "../machinery/teleporter";
import { Carbon } from "../mobs/human";
import { getBodypart, BODY_ZONE_HEAD } from "../mobs/bodyparts";
import { isAwayLevel, LevelTrait } from "../levels";
import { addFingerprint } from "../forensics";
import { registerUI } from "../ui";
import { pick, pTheir, pTheyre, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

const e = escapeHtml;

export class HandTele extends Item implements PortalCreator {
  override type = "/obj/item/hand_tele";
  /** Each pair's source portal, to its destination */
  private activePortalPairs = new Map<Portal, Portal>();
  maxPortalPairs = 3;
  /** Whether its portals join the air of their two ends; null leaves it to the portal */
  atmosLinkOverride: boolean | null = null;
  /** The choices offered when it was last used, by name */
  private choices = new Map<string, Atom>();

  override preAttack(target: Atom, user: Mob): boolean {
    if (this.tryDispelPortal(target, user)) {
      return true;
    }
    return super.preAttack(target, user);
  }

  private tryDispelPortal(target: Atom, user: Mob): boolean {
    if (this.isParentOfPortal(target)) {
      target.qdel();
      user.toChat(`<span class='notice'>You dispel ${e(target.name)} with \\the ${e(this.name)}!</span>`);
      return true;
    }
    return false;
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    this.tryDispelPortal(target, user);
    super.afterAttack(target, user, proximity, params);
  }

  /** Whether the teleporter can work from where the user stands */
  private usable(user: Mob): Turf | null {
    const T = user.getTurf();
    if (!T || T.area.noteleport || isAwayLevel(T.z) || !user.loc?.isTurf()) {
      user.toChat(`<span class='notice'>\\The ${e(this.name)} is malfunctioning.</span>`);
      return null;
    }
    return T;
  }

  override attackSelf(user: Mob) {
    const here = this.usable(user);
    if (!here) {
      return;
    }
    this.choices.clear();
    for (const com of world.atoms.values()) {
      if (!(com instanceof TeleporterConsole) || !com.target) {
        continue;
      }
      const A = com.target.getTurf()?.area;
      if (!A || A.noteleport) {
        continue;
      }
      const station = com.powerStation;
      this.choices.set(`${A.name} (${station?.teleporterHub && station.engaged ? "Active" : "Inactive"})`, com.target);
    }
    const L = world.level(here.z);
    const turfs = [...world.turfsInRange(here, 10)].filter((T) => T !== here && L && T.x <= L.width - 8 && T.x >= 8 && T.y <= L.height - 8 && T.y >= 8 && !T.area.noteleport); // putting them at the edge is dumb
    if (turfs.length) {
      this.choices.set("None (Dangerous)", pick(turfs));
    }
    user.client?.openWindow({ id: `picker:htele${this.id}`, kind: "picker", title: "Hand Teleporter", width: 320, height: 320, data: { ui: "handtele", action: "go", arg: "dest", extra: { h: this.id }, prompt: "Please select a teleporter to lock in on.", options: [...this.choices.keys()].map((k) => ({ id: k, name: k })) } });
  }

  /** The rest of attack_self(), once a destination is picked */
  lockIn(user: Mob, choice: string): void {
    const T = this.choices.get(choice);
    if (!T || user.getActiveHeld() !== this || user.incapacitated()) {
      return;
    }
    if (this.activePortalPairs.size >= this.maxPortalPairs) {
      user.toChat(`<span class='notice'>\\The ${e(this.name)} is recharging!</span>`);
      return;
    }
    if (T.getTurf()?.area.noteleport) {
      user.toChat(`<span class='notice'>\\The ${e(this.name)} is malfunctioning.</span>`);
      return;
    }
    const here = this.usable(user);
    if (!here) {
      return;
    }
    user.toChat("<span class='notice'>Locked In.</span>");
    const created = createPortalPair(here, getTeleportTurf(T.getTurf()), this, 300, 1, "/obj/effect/portal", this.atmosLinkOverride);
    if (!created) {
      return;
    }
    const [c1, c2] = created;
    tryMoveAdjacent(c1);
    this.activePortalPairs.set(c1, c2);
    investigateLog(this, `was used by ${keyName(user)} at ${areaCoord(user)} to create a portal pair with destinations ${areaCoord(c1)} and ${areaCoord(c2)}.`, InvestigateSubject.Portal);
    addFingerprint(this, user);
  }

  onPortalDestroy(P: Portal): void {
    // If this portal pair is made by us it'll be erased along with the other portal by the portal
    this.activePortalPairs.delete(P);
  }

  private isParentOfPortal(P: Atom): boolean {
    if (!(P instanceof Portal)) {
      return false;
    }
    return this.activePortalPairs.has(P) || [...this.activePortalPairs.values()].includes(P);
  }

  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    if (user instanceof Carbon) {
      user.visibleMessage(`<span class='suicide'>${e(user.name)} is creating a weak portal and sticking ${pTheir(user)} head through! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      const head = getBodypart(user, BODY_ZONE_HEAD);
      if (head) {
        head.dropLimb();
        const safeLevels = [LevelTrait.Station, LevelTrait.Mining, "space_ruins", "lava_ruins"].flatMap((t) => world.levelsWithTrait(t));
        const L = pick(safeLevels);
        const landing = L ? world.turfAt(rand(1, L.width), rand(1, L.height), L.z) : null;
        if (landing) {
          head.forceMove(landing);
        }
        user.visibleMessage(`<span class='suicide'>The portal snaps closed taking ${e(user.name)}'s head with it!</span>`);
      } else {
        user.visibleMessage(`<span class='suicide'>${e(user.name)} looks even further depressed as they realize they do not have a head...and suddenly dies of shame!</span>`);
      }
    }
    return SuicideDamage.Brute;
  }
}
/** BRUTELOSS: the suicide is brute damage */
const BRUTELOSS = 1;

registerUI("handtele", (p, _a, params) => {
  const h = world.get(Number(params.h));
  const m = p.mob;
  if (h instanceof HandTele && m instanceof Mob) {
    h.lockIn(m, String(params.dest));
  }
});

registerType("/obj/item/hand_tele", HandTele);

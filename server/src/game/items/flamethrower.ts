// The flamethrower (game/objects/items/flamethrower.dm): built from an unsecured welder and a rod, an igniter and a
// screwdriver, fuelled by a plasma tank. Lit, it keeps its own tile hot; fired at range it sprays a line of burning
// plasma along every tile the air can reach, a twentieth of the tank at a time. A bullet may rupture the tank on its
// carrier's back and dump the lot
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, type AttackType } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { assumeAir, getAtmosAdjacentTurfs, hotspotExpose, SSair } from "../atmos/air";
import type { GasMixture } from "../atmos/gas";
import { messageAdminsHtml } from "../announce";
import { log, LogCategory } from "../../log";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import type { Projectile } from "../combat/weapons";
import { Igniter } from "./assembly";
import { Welder } from "./items";
import type { PlasmaTank } from "./tanks";
import { aAn, getLine, prob } from "../util";

const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));

/** /obj/item/flamethrower */
export class Flamethrower extends Item {
  override type = "/obj/item/flamethrower";
  /** whether the igniter is secured */
  status = false;
  /** on or off */
  lit = false;
  /** cooldown */
  operating = false;
  weldtool: Welder | null = null;
  igniter: Igniter | null = null;
  ptank: PlasmaTank | null = null;
  /** for the message_admins() when lit */
  warnedAdmins = false;
  // variables for prebuilt flamethrowers
  createFull = false;
  createWithTank = false;
  igniterType = "/obj/item/assembly/igniter";

  override initialize() {
    super.initialize();
    if (this.createFull) {
      this.weldtool ??= world.spawn<Welder>("/obj/item/weldingtool", this);
      this.weldtool.status = false;
      this.igniter ??= world.spawn<Igniter>(this.igniterType, this);
      this.igniter.secured = false;
      this.status = true;
      if (this.createWithTank) this.ptank = world.spawn<PlasmaTank>("/obj/item/tank/internals/plasma/full", this);
      this.updateIcon();
    }
  }

  override destroy() {
    this.weldtool?.qdel();
    this.igniter?.qdel();
    this.ptank?.qdel();
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** A lit flamethrower keeps the tile it's on (or its holder is on) hot */
  process() {
    if (!this.lit || !this.igniter) return PROCESS_KILL;
    let location: Atom | null = this.loc;
    if (location instanceof Mob && location.isHolding(this)) location = location.loc;
    if (location?.isTurf()) hotspotExpose(location as Turf, 700, 2);
    return undefined;
  }

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.igniter) o.push({ icon: this.icon, state: `+igniter${this.status ? 1 : 0}` });
    if (this.ptank) o.push({ icon: this.icon, state: "+ptank" });
    if (this.lit) o.push({ icon: this.icon, state: "+lit" });
    return o;
  }
  override updateIconState() {
    this.itemState = this.lit ? "flamethrower_1" : "flamethrower_0";
  }
  override updateIcon() {
    super.updateIcon();
    if (this.loc instanceof Mob) this.loc.updateInhands();
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    // too close
    if (proximity) return;
    if (user instanceof Human && !user.canUseGuns(this)) return;
    // Make sure our user is still holding us
    if (user.getActiveHeld() !== this) return;
    const targetTurf = target.getTurf();
    const from = user.getTurf();
    if (!targetTurf || !from) return;
    log(LogCategory.Attack, `${user.userkey ?? "npc"}/${user.name} flamethrowered ${target.name} with ${this.name}`);
    void this.flameTurf(getLine(from, targetTurf));
  }

  override attackBy(W: Item, user: Mob) {
    // Taking this apart
    if (W.toolBehaviour === "wrench" && !this.status) {
      const T = this.getTurf();
      for (const part of [this.weldtool, this.igniter, this.ptank]) if (part && T) part.forceMove(T);
      this.weldtool = null;
      this.igniter = null;
      this.ptank = null;
      if (T) world.spawn("/obj/item/stack/rods", T);
      this.qdel();
      return true;
    }
    if (W.toolBehaviour === "screwdriver" && this.igniter && !this.lit) {
      this.status = !this.status;
      user.toChat(`<span class='notice'>${e(this.igniter.name)} is now ${this.status ? "secured" : "unsecured"}!</span>`);
      this.updateIcon();
      return true;
    }
    if (W instanceof Igniter) {
      if (W.secured || this.igniter) return true;
      if (!user.transferItemTo(W, this)) return true;
      this.igniter = W;
      this.updateIcon();
      return true;
    }
    if (W.isType("/obj/item/tank/internals/plasma")) {
      if (this.ptank) {
        if (user.transferItemTo(W, this)) {
          const T = this.getTurf();
          if (T) this.ptank.forceMove(T);
          this.ptank = W as PlasmaTank;
          user.toChat(`<span class='notice'>You swap the plasma tank in ${e(this.name)}!</span>`);
        }
        return true;
      }
      if (!user.transferItemTo(W, this)) return true;
      this.ptank = W as PlasmaTank;
      this.updateIcon();
      return true;
    }
    return super.attackBy(W, user);
  }

  returnAnalyzableAir(): GasMixture | null {
    return this.ptank ? this.ptank.returnAnalyzableAir() : null;
  }

  override attackSelf(user: Mob) {
    this.toggleIgniter(user);
  }

  override altClick(user: Mob) {
    if (!this.ptank || !(user instanceof Living) || !user.adjacent(this) || user.incapacitated()) return super.altClick(user);
    user.putInHands(this.ptank);
    this.ptank = null;
    user.toChat(`<span class='notice'>You remove the plasma tank from ${e(this.name)}!</span>`);
    this.updateIcon();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.ptank) l.push(`<span class='notice'>The ${e(this.name)} has ${aAn(this.ptank.name)} attached. Alt-click to remove it.</span>`);
    return l;
  }

  toggleIgniter(user: Mob) {
    if (!this.ptank) return void user.toChat("<span class='notice'>Attach a plasma tank first!</span>");
    if (!this.status) return void user.toChat("<span class='notice'>Secure the igniter first!</span>");
    user.toChat(`<span class='notice'>You ${this.lit ? "extinguish" : "ignite"} ${e(this.name)}!</span>`);
    this.lit = !this.lit;
    if (this.lit) {
      SSobj.processing.add(this);
      if (!this.warnedAdmins) {
        messageAdminsHtml(`${e(user.userkey ?? user.name)} has lit a flamethrower.`);
        this.warnedAdmins = true;
      }
    } else SSobj.processing.delete(this);
    this.updateIcon();
  }

  /** CheckParts(): the crafted welder and igniter go inside, both left unsecured, and the igniter counts as secured */
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    this.weldtool = (this.contents.find((a) => a instanceof Welder) as Welder | undefined) ?? null;
    this.igniter = (this.contents.find((a) => a instanceof Igniter) as Igniter | undefined) ?? null;
    if (this.weldtool) this.weldtool.status = false;
    if (this.igniter) this.igniter.secured = false;
    this.status = true;
    this.updateIcon();
  }

  /** flame_turf(): a tenth of a second per tile along the line, stopping where the air doesn't reach */
  async flameTurf(turflist: Turf[]) {
    if (!this.lit || this.operating) return;
    this.operating = true;
    let previousturf = this.getTurf();
    for (const T of turflist) {
      // so we don't burn the tile we be standin on
      if (!previousturf || T === previousturf) continue;
      if (!getAtmosAdjacentTurfs(previousturf, true).includes(T)) break;
      this.defaultIgnite(T);
      await sleep(1);
      previousturf = T;
    }
    this.operating = false;
  }

  /** default_ignite(): a share of the tank, its plasma quintupled, released and set alight */
  defaultIgnite(target: Turf, releaseAmount = 0.05) {
    if (!this.ptank) return;
    const airTransfer = this.ptank.air.removeRatio(releaseAmount);
    const plasma = airTransfer.get("plasma");
    if (plasma) airTransfer.set("plasma", plasma * 5);
    assumeAir(target, airTransfer);
    // Burn it based on transfered gas
    hotspotExpose(target, this.ptank.air.temperature * 2 + 380, 500);
    SSair.addToActive(target, false);
  }

  /** A projectile that does real damage has a one in seven chance of rupturing the tank instead of hitting its carrier */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, _finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (!damage || attackType !== "projectile" || !hitby.isType("/obj/item/projectile") || (hitby as Projectile).damageType === "stamina" || !prob(15)) return false;
    owner.visibleMessage(`<span class='danger'>The ${attackText} hits the fueltank on ${e(owner.name)}'s ${e(this.name)}, rupturing it! What a shot!</span>`);
    const T = owner.getTurf();
    // igniter.ignite_turf(): the original assumes the igniter is there
    if (T) this.defaultIgnite(T, 100);
    this.ptank?.qdel();
    this.ptank = null;
    // It hit the flamethrower, not them
    return true;
  }
}

/** /obj/item/flamethrower/full */
export class FullFlamethrower extends Flamethrower {
  override type = "/obj/item/flamethrower/full";
  override createFull = true;
}
/** /obj/item/flamethrower/full/tank */
export class TankedFlamethrower extends FullFlamethrower {
  override type = "/obj/item/flamethrower/full/tank";
  override createWithTank = true;
}

registerType("/obj/item/flamethrower", Flamethrower);
registerType("/obj/item/flamethrower/full", FullFlamethrower);
registerType("/obj/item/flamethrower/full/tank", TankedFlamethrower);

// Crates (crates_lockers/crates.dm, crates/secure.dm): closets you can walk over, which keep their shipping manifest
// on the outside until it's torn off; secure crates that shrug off weak blows and can blow up when tampered with; and
// private crates, which only their buyer's ID can open
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Closet } from "./structures";
import { Carbon, Human } from "../mobs/human";
import { explosion } from "../explosion";
import type { Account } from "../economy";
import type { Manifest } from "../cargo/exports";
import { log, LogCategory } from "../../log";
import { addFingerprint } from "../forensics";
import { prob } from "../util";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { GasMixture } from "../atmos/gas";
import { airOf } from "../atmos/air";
import type { Tank } from "../items/tanks";

/** DAMAGE_PRECISION */
const DAMAGE_PRECISION = 0.1;

export class Crate extends Closet {
  override type = "/obj/structure/closet/crate";
  /** The shipping manifest stuck to the outside */
  manifest: Manifest | null = null;
  override climbable = true;
  // real fast, because let's be honest stepping into or onto a crate is easy
  override climbTime = 10;
  override canWeldShut = false;

  override initialize() {
    super.initialize();
    if (this.iconState === `${initial<string>(this.type, "iconState")}open`) this.opened = true;
    this.updateIcon();
  }

  /** CanPass(): crates can be walked over like tables, unless you'd be stepping out of a closed one into an open one */
  override canPass(mover: Movable, _target: Turf, _from: Turf | null) {
    if (!mover.isType("/obj/structure/closet")) {
      const locatedcrate = mover.getTurf()?.contents.find((c): c is Crate => c instanceof Crate);
      if (locatedcrate) {
        if (this.opened) return true;
        if (!locatedcrate.opened) return true;
      }
    }
    return !this.density;
  }

  override updateIconState() {
    this.iconState = `${initial<string>(this.type, "iconState") ?? "crate"}${this.opened ? "open" : ""}`;
  }

  override buildOverlays(): Overlay[] {
    return this.manifest ? [{ icon: this.icon, state: "manifest", layer: 0.1 }] : [];
  }

  /** attack_hand(): the closet's toggle, then whatever manifest is left (on a crate that stayed shut) comes off */
  override attackHand(user: Mob) {
    if (!super.attackHand(user)) return false;
    if (this.manifest) this.tearManifest(user);
    return true;
  }

  /** open(): crates stay dense, and the manifest comes off */
  override open(user: Mob | null) {
    if (!super.open(user)) return false;
    // dense_when_open
    this.density = true;
    if (this.manifest) {
      user?.toChat(`<span class='notice'>The manifest is torn off ${e(this.name)}.</span>`);
      this.playSound("sound/items/poster_ripped.ogg", 75, true);
      this.manifest.forceMove(this.getTurf());
      this.manifest = null;
      this.updateIcon();
    }
    return true;
  }

  /** tear_manifest(): into the hand of a human, onto the floor otherwise */
  tearManifest(user: Mob): void {
    if (!this.manifest) return;
    user.toChat(`<span class='notice'>You tear the manifest off of ${e(this.name)}.</span>`);
    this.playSound("sound/items/poster_ripped.ogg", 75, true);
    this.manifest.forceMove(this.loc);
    if (user instanceof Human) user.putInHands(this.manifest);
    this.manifest = null;
    this.updateIcon();
  }
}
registerType("/obj/structure/closet/crate", Crate);

/** /obj/structure/closet/crate/critter: a wooden crate for animals, with an emergency oxygen tank for them to breathe */
export class CritterCrate extends Crate {
  override type = "/obj/structure/closet/crate/critter";
  tank: Tank | null = null;
  override initialize() {
    this.tank = world.spawn<Tank>("/obj/item/tank/internals/emergency_oxygen", null);
    super.initialize();
  }
  override destroy() {
    const T = this.getTurf();
    if (this.tank) {
      this.tank.forceMove(T);
      this.tank = null;
    }
    super.destroy();
  }
  /** update_icon(): the crate keeps its icon state; its door goes over it, and the manifest on a shut one */
  override updateIconState() {}
  override buildOverlays(): Overlay[] {
    if (this.opened) return [{ icon: this.icon, state: "crittercrate_door_open", layer: 0.1 }];
    const out: Overlay[] = [{ icon: this.icon, state: "crittercrate_door", layer: 0.1 }];
    if (this.manifest) out.push({ icon: this.icon, state: "manifest", layer: 0.2 });
    return out;
  }
  /** return_air(): the tank's, or the air around it once the tank is gone */
  returnAir(): GasMixture | null {
    if (this.tank) return this.tank.returnAir();
    const L = this.loc as (Atom & { returnAir?(): GasMixture | null }) | null;
    if (!L) return null;
    return L.isTurf() ? airOf(L as Turf) : (L.returnAir?.() ?? null);
  }
  returnAnalyzableAir(): GasMixture | null {
    return this.tank ? this.tank.returnAnalyzableAir() : null;
  }
}
registerType("/obj/structure/closet/crate/critter", CritterCrate);

export class SecureCrate extends Crate {
  override type = "/obj/structure/closet/crate/secure";
  /** The chance (percent) that any damage sets off the anti-tamper charge */
  tamperproof = 0;

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.broken) o.push({ icon: this.icon, state: "securecrateemag", layer: 0.2 });
    else if (this.locked) o.push({ icon: this.icon, state: "securecrater", layer: 0.2 });
    else o.push({ icon: this.icon, state: "securecrateg", layer: 0.2 });
    return o;
  }

  /** take_damage(): the tamper charge; run_obj_armor(): weak blows don't scratch it */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true): number {
    if (prob(this.tamperproof) && amount >= DAMAGE_PRECISION) {
      this.boom(null);
      return 0;
    }
    if (flag === "melee" && amount < 25) {
      if (sound && !this.destroyed) this.playAttackSound(amount, damageType);
      return 0;
    }
    return super.takeDamage(amount, damageType, flag, sound);
  }

  /** boom(): everything inside is destroyed, and so is the crate */
  boom(user: Mob | null): void {
    if (user) {
      user.toChat("<span class='danger'>The crate's anti-tamper system activates!</span>");
      log(LogCategory.Attack, `${user.userkey} has detonated a ${this.name}`);
    }
    for (const AM of [...this.contents]) AM.qdel();
    explosion(this.getTurf(), 0, 1, 5, 5);
    this.qdel();
  }
}
registerType("/obj/structure/closet/crate/secure", SecureCrate);

/** /obj/structure/closet/crate/secure/owned: bought privately, and opened only by the buyer's ID */
export class OwnedCrate extends SecureCrate {
  override type = "/obj/structure/closet/crate/secure/owned";
  buyerAccount: Account | null = null;
  privacyLock = true;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>It's locked with a privacy lock, and can only be unlocked by the buyer's ID.</span>");
    return l;
  }

  override toggleLock(user: Mob, silent = false) {
    if (!this.privacyLock) return super.toggleLock(user);
    if (this.broken) {
      if (!silent) user.toChat(`<span class='warning'>${e(this.name)} is broken!</span>`);
      return;
    }
    const idCard = user instanceof Human ? user.getIdcard(true) : null;
    if (!idCard) {
      if (!silent) user.toChat("<span class='notice'>No ID detected!</span>");
      return;
    }
    if (!idCard.account) {
      if (!silent) user.toChat("<span class='notice'>No linked bank account detected!</span>");
      return;
    }
    if (idCard.account !== this.buyerAccount?.id) {
      if (!silent) user.toChat("<span class='notice'>Bank account does not match with buyer!</span>");
      return;
    }
    if (user instanceof Carbon) addFingerprint(this, user);
    this.locked = !this.locked;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unlocks ${e(this.name)}'s privacy lock.</span>`, `<span class='notice'>You unlock ${e(this.name)}'s privacy lock.</span>`);
    this.privacyLock = false;
    this.updateIcon();
  }
}
registerType("/obj/structure/closet/crate/secure/owned", OwnedCrate);


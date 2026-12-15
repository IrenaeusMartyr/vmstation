// Crates (crates_lockers/crates.dm and crates/): closets you can walk over, which keep their shipping manifest on the
// outside until it's torn off. Freezers, animal crates, trash bins, the big wooden ones that take a crowbar, secure
// crates that shrug off weak blows and can blow up when tampered with, and private crates only their buyer can open
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Closet } from "./closets";
import { Carbon, Human } from "../mobs/human";
import { explosion } from "../explosion";
import type { Account } from "../economy";
import type { Manifest } from "../cargo/exports";
import { logBomber } from "../../admin/secrets_logs";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { newStack } from "../items/items";
import { Storage } from "../items/storage";
import { recursiveOrganCheck } from "../medical/organs";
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

  override initialize() {
    super.initialize();
    if (this.iconState === `${initial<string>(this.type, "iconState")}open`) this.opened = true;
    if (!this.destroyed) this.updateIcon();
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

  /** update_icon(): the whole crate changes rather than its door, and none of the closet's overlays apply */
  override updateIconState() {
    this.iconState = `${initial<string>(this.type, "iconState")}${this.opened ? "open" : ""}`;
  }
  override buildOverlays(): Overlay[] {
    return this.manifest ? [{ icon: this.icon, state: "manifest", layer: 0.1 }] : [];
  }

  /** attack_hand(): the closet's toggle, then whatever manifest is left (on a crate that stayed shut) comes off */
  override attackHand(user: Mob): boolean {
    if (super.attackHand(user)) return true;
    this.tearManifest(user);
    return false;
  }

  /** open(): the manifest comes off */
  override open(user: Atom | null = null): boolean {
    if (!super.open(user)) return false;
    if (this.manifest) {
      (user as Mob | null)?.toChat?.(`<span class='notice'>The manifest is torn off ${e(this.name)}.</span>`);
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

/** /obj/structure/closet/crate/freezer: the organs in it don't decay. Both ends of a trip are checked with everything in
 * the crate */
export class FreezerCrate extends Crate {
  override type = "/obj/structure/closet/crate/freezer";
  override initialize() {
    super.initialize();
    recursiveOrganCheck(this);
  }
  override destroy() {
    recursiveOrganCheck(this);
    super.destroy();
  }
  override open(user: Atom | null = null): boolean {
    if (this.opened || !this.canOpen(user)) return false;
    recursiveOrganCheck(this);
    return super.open(user);
  }
  override close(user: Atom | null = null): boolean {
    if (!super.close(user)) return false;
    recursiveOrganCheck(this);
    return true;
  }
}
registerType("/obj/structure/closet/crate/freezer", FreezerCrate);

/** crates/bins.dm: the light on it says whether it's empty, in use or full, and a trash bag takes everything out of it */
export class TrashBin extends Crate {
  override type = "/obj/structure/closet/crate/bin";
  override buildOverlays(): Overlay[] {
    const n = this.contents.length;
    return [{ icon: this.icon, state: n === 0 ? "largebing" : n >= this.storageCapacity ? "largebinr" : "largebino", layer: 0.1 }];
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (!(W instanceof Storage) || !W.isType("/obj/item/storage/bag/trash")) return super.attackBy(W, user, params);
    user.toChat("<span class='notice'>You fill the bag.</span>");
    for (const O of [...this.contents]) if (O instanceof Item && W.canInsert(O, user, true)) O.forceMove(W.realLocation());
    W.updateIcon();
    this.doAnimate();
    return true;
  }
  /** do_animate(): the lid flaps */
  private doAnimate() {
    this.playSound(this.openSound, 15, true, -3);
    world.fx({ kind: "flick", id: this.id, state: "animate_largebins", duration: 1300 }, this);
    this.addTimer(() => {
      this.playSound(this.closeSound, 15, true, -3);
      this.updateIcon();
    }, 13);
  }
}
registerType("/obj/structure/closet/crate/bin", TrashBin);

/** crates/large.dm: it has to be pried open, which leaves only planks */
export class LargeCrate extends Crate {
  override type = "/obj/structure/closet/crate/large";
  override attackHand(user: Mob): boolean {
    addFingerprint(this, user);
    if (this.manifest) this.tearManifest(user);
    else user.toChat("<span class='warning'>You need a crowbar to pry this open!</span>");
    return false;
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (!W.isTool("crowbar")) {
      if (user.intent === Intent.Harm) return super.attackBy(W, user, params);
      user.toChat("<span class='warning'>You need a crowbar to pry this open!</span>");
      return false;
    }
    if (this.manifest) this.tearManifest(user);
    user.visibleMessage(`${e(user.name)} pries ${e(this.name)} open.`, `<span class='notice'>You pry open ${e(this.name)}.</span>`, "<span class='italics'>You hear splitting wood.</span>");
    this.playSound("sound/weapons/slashmiss.ogg", 75, true);
    if (this.materialDrop) newStack(this.materialDrop, this.loc, this.materialDropAmount);
    this.dumpContents();
    this.qdel();
    return false;
  }
}
registerType("/obj/structure/closet/crate/large", LargeCrate);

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
    return [...super.buildOverlays(), { icon: this.icon, state: this.broken ? "securecrateemag" : this.locked ? "securecrater" : "securecrateg", layer: 0.2 }];
  }

  /** run_obj_armor(): weak blows don't scratch it */
  override runObjArmor(amount: number, damageType: "brute" | "burn", flag: ArmorType | null, attackDir = 0, armourPenetration = 0): number {
    if (flag === "melee" && amount < 25) return 0;
    return super.runObjArmor(amount, damageType, flag, attackDir, armourPenetration);
  }
  /** take_damage(): the tamper charge */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType | null = "melee", sound = true, attackDir = 0, armourPenetration = 0): number {
    if (!prob(this.tamperproof) || amount < DAMAGE_PRECISION) return super.takeDamage(amount, damageType, flag, sound, attackDir, armourPenetration);
    this.boom(null);
    return 0;
  }

  /** boom(): everything inside is destroyed, and so is the crate */
  boom(user: Mob | null): void {
    if (user) {
      user.toChat("<span class='danger'>The crate's anti-tamper system activates!</span>");
      logBomber(`${user.userkey} has detonated a ${this.name}`);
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
    if (!this.privacyLock) return super.toggleLock(user, silent);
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


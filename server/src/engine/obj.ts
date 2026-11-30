// /obj - things that aren't mobs or turfs. Tables, items, machines, effects, the lot
import { Movable } from "./movable";
import type { Mob } from "./mob";
import type { Item } from "./item";
import { escapeHtml } from "./atom";
import { world } from "./world";
import { Intent } from "./mob";

export type ArmorType = "melee" | "bullet" | "laser" | "energy" | "bomb" | "bio" | "rad" | "fire" | "acid" | "magic";

// Resistance flags from tg's __DEFINES/obj_flags.dm
export const LAVA_PROOF = 1;
export const FIRE_PROOF = 2;
export const FLAMMABLE = 4;
export const ON_FIRE = 8;
export const UNACIDABLE = 16;
export const ACID_PROOF = 32;
export const INDESTRUCTIBLE = 64;
export const FREEZE_PROOF = 128;

// obj_flags
export const EMAGGED = 1;
export const IN_USE = 2;
export const CAN_BE_HIT = 4;
export const BEING_SHOCKED = 8;
export const DANGEROUS_POSSESSION = 16;
export const ON_BLUEPRINTS = 32;
export const UNIQUE_RENAME = 64;
export const USES_TGUI = 128;
export const FROZEN = 256;

export class Obj extends Movable {
  override type = "/obj";

  objFlags = CAN_BE_HIT;
  maxIntegrity = 500;
  objIntegrity = -1;
  integrityFailure = 0;
  armor: Partial<Record<ArmorType, number>> | null = null;
  /** At what brute force do hits even register */
  damageDeflection = 0;
  /** What this is made of, path -> amount. Used by recycling and autolathes */
  materials: Record<string, number> | null = null;
  /** access lists. Strings like "45" from map data or ACCESS_ defines */
  reqAccess: number[] | null = null;
  reqOneAccess: number[] | null = null;
  reqAccessTxt = "0";
  reqOneAccessTxt = "0";
  /** Stuff like "can be used while buckled" */
  interactionFlagsAtom = 0;
  hitSound: string | null = null;
  /** How this thing talks when it talks. "beeps", "states" etc */
  verbSay = "beeps";

  override initialize() {
    super.initialize();
    if (this.objIntegrity < 0) this.objIntegrity = this.maxIntegrity;
    // The map gives us req_access_txt = "1;2;3", turn it into real numbers
    if (!this.reqAccess && this.reqAccessTxt && this.reqAccessTxt !== "0") {
      this.reqAccess = String(this.reqAccessTxt).split(";").map(Number).filter((n) => n > 0);
    }
    if (!this.reqOneAccess && this.reqOneAccessTxt && this.reqOneAccessTxt !== "0") {
      this.reqOneAccess = String(this.reqOneAccessTxt).split(";").map(Number).filter((n) => n > 0);
    }
  }

  /** Objects that talk (machines, defibs, vending machines) */
  say(message: string) {
    this.audibleMessage(`<span class='game say'><span class='name'>${escapeHtml(this.name)}</span> ${this.verbSay}, "${escapeHtml(message)}"</span>`);
  }

  get emagged() {
    return (this.objFlags & EMAGGED) !== 0;
  }
  set emagged(v: boolean) {
    this.objFlags = v ? this.objFlags | EMAGGED : this.objFlags & ~EMAGGED;
  }

  /** Does this access list let you in? */
  checkAccessList(access: number[]): boolean {
    if (this.emagged) return true;
    const req = this.reqAccess ?? [];
    const one = this.reqOneAccess ?? [];
    if (!req.length && !one.length) return true;
    if (req.some((a) => !access.includes(a))) return false;
    if (one.length && !one.some((a) => access.includes(a))) return false;
    return true;
  }

  /** Does `user` have access? Checks their id card. Silicons always do */
  allowed(user: Mob | null): boolean {
    if (!user) return false;
    if (user.hasUnlimitedAccess()) return true;
    return this.checkAccessList(user.getAccess());
  }

  /** Take damage. Returns how much was actually taken */
  takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: ArmorType = "melee", sound = true): number {
    if (this.resistanceFlags & INDESTRUCTIBLE) return 0;
    if (amount < this.damageDeflection && damageType === "brute") return 0;
    const armor = this.armor?.[flag] ?? 0;
    const dealt = Math.max(0, amount * (1 - armor / 100));
    if (dealt <= 0) return 0;
    this.objIntegrity = Math.max(0, this.objIntegrity - dealt);
    if (this.integrityFailure && this.objIntegrity <= this.integrityFailure) this.objBreak();
    if (this.objIntegrity <= 0) this.objDestruction(damageType);
    return dealt;
  }

  repairDamage(amount: number) {
    this.objIntegrity = Math.min(this.maxIntegrity, this.objIntegrity + amount);
  }

  /** Integrity hit integrityFailure. override for "broken but not gone" states */
  objBreak() {}

  /** Integrity hit 0 */
  objDestruction(damageType: string) {
    world.events.emit("objDestroyed", this, damageType);
    this.deconstruct(false);
  }

  /** Take apart nicely (disassembled = true) or explode into bits (false). override to drop parts */
  deconstruct(disassembled = true) {
    this.qdel();
  }

  /** Whacked with an item. Default: take damage if it's got force */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.force > 0 && (this.objFlags & CAN_BE_HIT) && user.intent === Intent.Harm) {
      user.doAttackAnimation(this);
      user.changeNextMove(8);
      this.visibleMessage(`<span class='danger'>${user.name} has hit ${this.name} with ${item.name}!</span>`);
      if (item.hitsound) this.playSound(item.hitsound, 50);
      this.takeDamage(item.force, item.damtype === "fire" ? "burn" : "brute", "melee");
      return true;
    }
    return false;
  }

  override exAct(severity: number) {
    if (this.resistanceFlags & INDESTRUCTIBLE) return;
    if (severity === 1) this.objDestruction("brute");
    else if (severity === 2) this.takeDamage(Math.random() * 60 + 60, "brute", "bomb");
    else this.takeDamage(Math.random() * 30 + 10, "brute", "bomb");
  }
}

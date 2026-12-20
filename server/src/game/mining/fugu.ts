// The wumborian fugu (wumborian_fugu.dm): fragile until it inflates, nearly invincible and dangerous while it's big,
// then deflated and fleeing until it gathers its strength again; and its gland, which does the same for any animal
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { InnateAction } from "../action";
import { AIStatus, SimpleAnimal } from "../mobs/simple";
import { ENVIRONMENT_SMASH_RWALLS, ENVIRONMENT_SMASH_STRUCTURES, ENVIRONMENT_SMASH_WALLS } from "../turfs/turfs";
import { AsteroidMob } from "./mobs";

/** MOB_SIZE_SMALL and MOB_SIZE_LARGE */
const MOB_SIZE_SMALL = 1;
const MOB_SIZE_LARGE = 3;

/** /datum/action/innate/fugu/expand */
export class FuguExpand extends InnateAction {
  override name = "Inflate";
  override desc = "Temporarily increases your size, and makes you significantly more dangerous and tough! Do not bully the fugu!";
  override iconIcon = "icons/mob/actions/actions_animal";
  override buttonIconState = "expand";

  override activate() {
    const F = this.owner;
    if (!(F instanceof Fugu)) return;
    if (F.wumbo) {
      F.toChat("<span class='warning'>YOU'RE ALREADY WUMBO!</span>");
      return;
    }
    if (F.inflateCooldown) {
      F.toChat("<span class='warning'>You need time to gather your strength!</span>");
      return;
    }
    if (F.buffed) {
      F.toChat("<span class='warning'>Something is interfering with your growth!</span>");
      return;
    }
    F.wumbo = 1;
    F.iconState = "Fugu1";
    F.objDamage = 60;
    F.meleeDamageLower = 15;
    F.meleeDamageUpper = 20;
    F.harmIntentDamage = 0;
    F.throwMessage = "is absorbed by the girth of the";
    F.retreatDistance = null;
    F.minimumDistance = 1;
    F.moveToDelay = 600;
    F.environmentSmash = ENVIRONMENT_SMASH_WALLS;
    F.mobSize = MOB_SIZE_LARGE;
    F.speed = 100;
    F.addTimer(() => F.deflate(), 10000);
  }
}

/** /mob/living/simple_animal/hostile/asteroid/fugu */
export class Fugu extends AsteroidMob {
  override type = "/mob/living/simple_animal/hostile/asteroid/fugu";
  wumbo = 0;
  inflateCooldown = 0;
  E: FuguExpand | null = null;

  override initialize() {
    super.initialize();
    this.E = new FuguExpand();
    this.E.grant(this);
  }

  override destroy() {
    this.E?.qdel();
    this.E = null;
    super.destroy();
  }

  override life(seconds: number) {
    if (!this.wumbo) this.inflateCooldown = Math.max(this.inflateCooldown - 100, 0);
    if (this.target && this.aiStatus === AIStatus.On) this.E?.activate();
    super.life(seconds);
  }

  /** adjustHealth(): untouchable while inflated */
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (!forced && this.wumbo) return 0;
    return super.adjustHealth(amount, update, forced);
  }

  override aggro() {
    super.aggro();
    this.E?.activate();
  }

  /** Deflate(): small again, fleeing, and a while before it can inflate again */
  deflate() {
    if (!this.wumbo) return;
    this.walk(0);
    this.wumbo = 0;
    this.iconState = "Fugu0";
    this.objDamage = 0;
    this.meleeDamageLower = 0;
    this.meleeDamageUpper = 0;
    this.harmIntentDamage = 5;
    this.throwMessage = "is avoided by the";
    this.retreatDistance = 9;
    this.minimumDistance = 9;
    this.moveToDelay = 200;
    this.inflateCooldown = 400;
    this.environmentSmash = 0;
    this.mobSize = MOB_SIZE_SMALL;
    this.speed = 0;
  }

  override death(gibbed = false) {
    this.deflate();
    super.death(gibbed);
  }
}

/** /obj/item/fugu_gland: twice the size, half again the health and double the damage for any animal, once */
export class FuguGland extends Item {
  override type = "/obj/item/fugu_gland";
  bannedMobs: string[] | null = null;

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    if (!proximity || !(target instanceof SimpleAnimal)) return;
    const A = target;
    if (A.buffed || this.bannedMobs?.includes(A.type) || A.stat) {
      user.toChat(`<span class='warning'>Something's interfering with ${e(this.name)}'s effects. It's no use.</span>`);
      return;
    }
    A.buffed++;
    A.maxHealth *= 1.5;
    A.health = Math.min(A.maxHealth, A.health * 1.5);
    A.meleeDamageLower = Math.max(A.meleeDamageLower * 2, 10);
    A.meleeDamageUpper = Math.max(A.meleeDamageUpper * 2, 10);
    A.resize *= 2;
    A.environmentSmash |= ENVIRONMENT_SMASH_STRUCTURES | ENVIRONMENT_SMASH_RWALLS;
    user.toChat(`<span class='info'>You increase the size of ${e(A.name)}, giving it a surge of strength!</span>`);
    this.qdel();
  }
}

registerType("/mob/living/simple_animal/hostile/asteroid/fugu", Fugu);
registerType("/obj/item/fugu_gland", FuguGland);

// The odd weapons of game/objects/items/weaponry.dm: the banhammer's bans, the wired rod that takes a glass shard for a
// spear or an igniter for a cattle prod, the switchblade, the chainsaw that has replaced an arm (a real chainsaw again,
// and the arm gone, once it's destroyed), the marble busts worth admiring, the baseball bat that knocks people back
// (home runs from the home run bat, and lasers bounced off the metal one), the flyswatter that splats insects outright,
// the slapper and the extendo-hand
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, NODROP, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { getBodypart } from "../mobs/bodyparts";
import { getEdgeTargetTurf, rand } from "../util";

const EXPLODE_HEAVY = 2;
const IS_SHARP = 1;
const IS_BLUNT = 0;

/** /obj/item/banhammer: help intent only strokes heads and bans people FOR NO REISIN */
export class Banhammer extends Item {
  override type = "/obj/item/banhammer";
  override attack(target: Mob, user: Mob): unknown {
    if (user.zoneSelected === "head") target.visibleMessage(`<span class='danger'>${e(user.name)} are stroking the head of ${e(target.name)} with a bangammer</span>`, `<span class='userdanger'>${e(user.name)} are stroking the head with a bangammer</span>`, "you hear a bangammer stroking a head");
    else target.visibleMessage(`<span class='danger'>${e(target.name)} has been banned FOR NO REISIN by ${e(user.name)}</span>`, `<span class='userdanger'>You have been banned FOR NO REISIN by ${e(user.name)}</span>`, "you hear a banhammer banning someone");
    // keep it at 15% volume so people don't jump out of their skin too much
    this.playSound("sound/effects/adminhelp.ogg", 15);
    if (user.intent !== Intent.Help) return super.attack(target, user);
    return undefined;
  }
}

/** /obj/item/wirerod: a glass shard on the end makes a spear, an igniter a cattle prod */
export class WireRod extends Item {
  override type = "/obj/item/wirerod";
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/shard")) {
      const S = world.spawn<Item>("/obj/item/twohanded/spear", null);
      if (!user.transferItemTo(item, S)) return true;
      S.checkParts([item]);
      this.qdel();
      user.putInHands(S);
      user.toChat("<span class='notice'>You fasten the glass shard to the top of the rod with the cable.</span>");
      return true;
    }
    if (item.isType("/obj/item/assembly/igniter") && !(item.itemFlags & NODROP)) {
      const P = world.spawn<Item>("/obj/item/melee/baton/cattleprod", null);
      user.toChat(`<span class='notice'>You fasten ${e(item.name)} to the top of the rod with the cable.</span>`);
      item.qdel();
      this.qdel();
      user.putInHands(P);
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** /obj/item/switchblade: flick it open for a blade */
export class Switchblade extends Item {
  override type = "/obj/item/switchblade";
  extended = false;
  override attackSelf(_user: Mob) {
    this.extended = !this.extended;
    this.playSound("sound/weapons/batonextend.ogg", 50, true);
    if (this.extended) {
      this.force = 20;
      this.wClass = 3;
      this.throwforce = 23;
      this.iconState = "switchblade_ext";
      this.attackVerb = ["slashed", "stabbed", "sliced", "torn", "ripped", "diced", "cut"];
      this.hitsound = "sound/weapons/bladeslice.ogg";
      this.sharpness = IS_SHARP;
    } else {
      this.force = 3;
      this.wClass = 2;
      this.throwforce = 5;
      this.iconState = "switchblade";
      this.attackVerb = ["stubbed", "poked"];
      this.hitsound = "sound/weapons/genhit.ogg";
      this.sharpness = IS_BLUNT;
    }
  }
}

/** /obj/item/mounted_chainsaw: the arm that became a chainsaw. Destroyed, a real chainsaw falls out and the arm with it */
export class MountedChainsaw extends Item {
  override type = "/obj/item/mounted_chainsaw";
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
  override destroy() {
    world.spawn("/obj/item/twohanded/required/chainsaw", this.getTurf());
    const holder = this.loc;
    const index = holder instanceof Carbon ? holder.held.indexOf(this) : -1;
    const part = index >= 0 ? getBodypart(holder as Carbon, index % 2 ? "r_arm" : "l_arm") : null;
    super.destroy();
    part?.dropLimb();
  }
}

/** /obj/item/statuebust: a priceless ancient marble bust, admired on examination */
export class StatueBust extends Item {
  override type = "/obj/item/statuebust";
  impressiveness = 45;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/statuebust/hippocratic")) this.impressiveness = 50;
  }
}

/** /obj/item/melee/baseball_bat: every hit sends them flying a tile or two; the home run bat charges up for a big one */
export class BaseballBat extends Item {
  override type = "/obj/item/melee/baseball_bat";
  homerunReady = false;
  homerunAble = false;
  override initialize() {
    super.initialize();
    this.homerunAble = this.isType("/obj/item/melee/baseball_bat/homerun");
  }
  override attackSelf(user: Mob) {
    if (!this.homerunAble) return super.attackSelf(user);
    if (this.homerunReady) {
      user.toChat("<span class='notice'>You're already ready to do a home run!</span>");
      return super.attackSelf(user);
    }
    user.toChat("<span class='warning'>You begin gathering strength...</span>");
    this.getTurf()?.playSound("sound/magic/lightning_chargeup.ogg", 65, true);
    void (async () => {
      if (await user.doAfter(9000, this)) {
        user.toChat("<span class='userdanger'>You gather power! Time for a home run!</span>");
        this.homerunReady = true;
      }
    })();
    return super.attackSelf(user);
  }
  override attack(target: Mob, user: Mob): unknown {
    if (user.playerOnHelpIntent) return;
    const out = super.attack(target, user);
    const throwTarget = getEdgeTargetTurf(target, user.dir);
    if (this.homerunReady) {
      user.visibleMessage("<span class='userdanger'>It's a home run!</span>");
      target.throwAt(throwTarget, rand(8, 10), 14, user);
      target.exAct(EXPLODE_HEAVY);
      this.getTurf()?.playSound("sound/weapons/homerun.ogg", 100, true);
      this.homerunReady = false;
    } else if (!target.anchored) target.throwAt(throwTarget, rand(1, 2), 7, user);
    return out;
  }
}

/** /obj/item/melee/baseball_bat/ablative: some day this will reflect thrown items instead of lasers */
export class AblativeBat extends BaseballBat {
  override type = "/obj/item/melee/baseball_bat/ablative";
  override isReflect(): boolean {
    const T = this.getTurf();
    if (rand(1, 2) === 1) T?.playSound("sound/weapons/effects/batreflect1.ogg", 50, true);
    else T?.playSound("sound/weapons/effects/batreflect2.ogg", 50, true);
    return true;
  }
}

/** Things a flyswatter splats outright; flypeople's weakness is their species' */
const STRONG_AGAINST = ["/mob/living/simple_animal/hostile/poison/bees", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/cockroach", "/obj/item/queen_bee"];

/** /obj/item/melee/flyswatter */
export class Flyswatter extends Item {
  override type = "/obj/item/melee/flyswatter";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !STRONG_AGAINST.some((t) => target.isType(t))) return;
    world.spawn("/obj/effect/decal/cleanable/insectguts", target.getTurf());
    user.toChat(`<span class='warning'>You easily splat the ${e(target.name)}.</span>`);
    if (target instanceof Living) target.death(true);
    else target.qdel();
  }
}

/** /obj/item/slapper: this is how real men fight */
export class Slapper extends Item {
  override type = "/obj/item/slapper";
  override attack(target: Mob, user: Mob): unknown {
    if (target instanceof Human) target.species.stopWaggingTail(target);
    user.doAttackAnimation(target);
    target.playSound("sound/weapons/slap.ogg", 50, true, -1);
    user.visibleMessage(`<span class='danger'>${e(user.name)} slaps ${e(target.name)}!</span>`, `<span class='notice'>You slap ${e(target.name)}!</span>`, "You hear a slap.");
    return undefined;
  }
}

/** /obj/item/extendohand: a hand on a spring, for things two tiles away but no closer */
export class ExtendoHand extends Item {
  override type = "/obj/item/extendohand";
  minReach = 2;
  override attack(target: Mob, user: Mob): unknown {
    const T = target.getTurf(), U = user.getTurf();
    const dist = T && U ? Math.max(Math.abs(T.x - U.x), Math.abs(T.y - U.y)) : Infinity;
    if (dist < this.minReach) {
      user.toChat(`<span class='warning'>${e(target.name)} is too close to use ${e(this.name)} on.</span>`);
      return undefined;
    }
    target.attackHand(user);
    return undefined;
  }
}

registerType("/obj/item/banhammer", Banhammer);
registerType("/obj/item/wirerod", WireRod);
registerType("/obj/item/switchblade", Switchblade);
registerType("/obj/item/mounted_chainsaw", MountedChainsaw);
registerType("/obj/item/statuebust", StatueBust);
registerType("/obj/item/melee/baseball_bat", BaseballBat);
registerType("/obj/item/melee/baseball_bat/ablative", AblativeBat);
registerType("/obj/item/melee/flyswatter", Flyswatter);
registerType("/obj/item/slapper", Slapper);
registerType("/obj/item/extendohand", ExtendoHand);

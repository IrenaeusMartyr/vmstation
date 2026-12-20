// Burning extracts (crossbreeding/burning.dm): a unique, primarily offensive effect when filled with 10u plasma
// and activated in-hand.
import { escapeHtml as e } from "../../../engine/atom";
import { ReagentFlag } from "../../reagents/reagent_flags";
import type { Mob } from "../../../engine/mob";
import { factionRef } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { Reagents } from "../../reagents/holder";
import type { ReagentContainer } from "../../reagents/containers";
import { createRandomMob, getRandomFood, HOSTILE_SPAWN } from "../../reagents/slime_reactions";
import { ChemSmokeSpread } from "../../effects/smoke";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../../effects/teleport";
import { atmosSpawnAir } from "../../atmos/air";
import { T0C } from "../../atmos/gas";
import { BODYTEMP_COLD_DAMAGE_LIMIT } from "../../atmos/breathing";
import { TurfWet } from "../../turfs/wet_floor";
import { OpenTurf, Wall } from "../../turfs/turfs";
import { Light } from "../../machinery/lights";
import { Living } from "../../mobs/living";
import { Carbon } from "../../mobs/human";
import { Slime } from "../../mobs/slime";
import { createSpell, mindAddSpell } from "../../spells/spell";
import type { SlimeForm } from "../../spells/wizard_spells2";
import { EXPLODE_HEAVY } from "../../explosion";
import { pThem, pick, prob, rand } from "../../util";
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { SlimeCross, PLASMA } from "./corecross";

/** /obj/item/slimecross/burning */
class BurningExtract extends SlimeCross {
  override type = "/obj/item/slimecross/burning";
  reagents = new Reagents(10, this, ReagentFlag.Injectable | ReagentFlag.Drawable);

  override attackSelf(user: Mob) {
    if (!this.reagents.has(PLASMA, 10)) {
      user.toChat("<span class='warning'>This extract needs to be full of plasma to activate!</span>");
      return;
    }
    this.reagents.remove(PLASMA, 10);
    user.toChat("<span class='notice'>You squeeze the extract, and it absorbs the plasma!</span>");
    this.playSound("sound/effects/bubbles.ogg", 50, true);
    this.playSound("sound/magic/fireball.ogg", 50, true);
    this.doEffect(user);
  }

  /** If, for whatever reason, you don't want to delete the extract, don't call the parent */
  protected doEffect(_user: Mob) {
    this.qdel();
  }
}

class BurningGrey extends BurningExtract {
  override type = "/obj/item/slimecross/burning/grey";
  protected override doEffect(user: Mob) {
    const S = world.spawn<Slime>("/mob/living/simple_animal/slime", user.getTurf(), { colour: "grey" });
    S.visibleMessage(`<span class='danger'>A baby slime emerges from ${e(this.name)}, and it nuzzles ${e(user.name)} before burbling hungrily!</span>`);
    S.friends.set(user, 20); // Gas, gas, gas
    S.bodytemperature = T0C + 400; // We gonna step on the gas.
    S.nutrition = S.hungerNutrition(); // Tonight, we fight!
    super.doEffect(user);
  }
}

class BurningOrange extends BurningExtract {
  override type = "/obj/item/slimecross/burning/orange";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} boils over with a caustic gas!</span>`);
    const R = new Reagents(100);
    R.add("/datum/reagent/consumable/condensedcapsaicin", 100);
    new ChemSmokeSpread().setUpChem(R, 7, user.getTurf()).start();
    super.doEffect(user);
  }
}

class BurningPurple extends BurningExtract {
  override type = "/obj/item/slimecross/burning/purple";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} fills with a bubbling liquid!</span>`);
    world.spawn("/obj/item/slimecrossbeaker/autoinjector/slimestimulant", user.getTurf());
    super.doEffect(user);
  }
}

class BurningBlue extends BurningExtract {
  override type = "/obj/item/slimecross/burning/blue";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} flash-freezes the area!</span>`);
    const T = user.getTurf();
    if (T) {
      for (const O of world.turfsInRange(T, 3)) if (O instanceof OpenTurf) O.makeSlippery(TurfWet.Permafrost, 1000, 500);
      for (const M of world.inRange(T, 5))
        if (M instanceof Carbon && M !== user) {
          M.bodytemperature = BODYTEMP_COLD_DAMAGE_LIMIT + 10; // Not quite cold enough to hurt.
          M.toChat("<span class='danger'>You feel a chill run down your spine, and the floor feels a bit slippery with frost...</span>");
        }
    }
    super.doEffect(user);
  }
}

class BurningMetal extends BurningExtract {
  override type = "/obj/item/slimecross/burning/metal";
  protected override doEffect(user: Mob) {
    const T = user.getTurf();
    if (T)
      for (const W of [...world.turfsInRange(T, 1)])
        if (W instanceof Wall) {
          W.dismantleWall(true);
          W.playSound("sound/effects/break_stone.ogg", 50, true);
        }
    user.visibleMessage(`<span class='danger'>${e(this.name)} pulses violently, and shatters the walls around it!</span>`);
    super.doEffect(user);
  }
}

class BurningYellow extends BurningExtract {
  override type = "/obj/item/slimecross/burning/yellow";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} explodes into an electrical field!</span>`);
    this.getTurf()?.playSound("sound/weapons/zapbang.ogg", 50, true);
    const T = user.getTurf();
    if (T)
      for (const M of [...world.inRange(T, 4)])
        if (M instanceof Living && M !== user) {
          if (M instanceof Carbon) M.electrocuteAct(25, this);
          else M.adjustFireLoss(25);
          M.toChat("<span class='danger'>You feel a sharp electrical pulse!</span>");
        }
    super.doEffect(user);
  }
}

class BurningDarkpurple extends BurningExtract {
  override type = "/obj/item/slimecross/burning/darkpurple";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} sublimates into a cloud of plasma!</span>`);
    const T = user.getTurf();
    if (T) atmosSpawnAir(T, "plasma=60");
    super.doEffect(user);
  }
}

class BurningDarkblue extends BurningExtract {
  override type = "/obj/item/slimecross/burning/darkblue";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} releases a burst of chilling smoke!</span>`);
    const R = new Reagents(100);
    R.add("/datum/reagent/consumable/frostoil", 40);
    // Only carbons have a reagent holder; for anyone else the original runtimes here and the proc goes no further
    if (!(user instanceof Carbon)) return;
    user.reagents.add("/datum/reagent/medicine/cryoxadone", 10);
    new ChemSmokeSpread().setUpChem(R, 7, user.getTurf()).start();
    super.doEffect(user);
  }
}

class BurningSilver extends BurningExtract {
  override type = "/obj/item/slimecross/burning/silver";
  protected override doEffect(user: Mob) {
    const amount = rand(3, 6);
    const turfs: Turf[] = [];
    const T = user.getTurf();
    if (T) for (const O of world.turfsInRange(T, 1)) if (O instanceof OpenTurf) turfs.push(O);
    for (let i = 0; i < amount; i++) {
      const O = world.spawn<ReagentContainer>(getRandomFood(), pick(turfs) ?? null);
      O.reagents.add("/datum/reagent/toxin/slimejelly", 5); // Oh god it burns
      if (prob(50)) O.desc += " It smells strange...";
    }
    user.visibleMessage(`<span class='danger'>${e(this.name)} produces a few pieces of food!</span>`);
    super.doEffect(user);
  }
}

class BurningBluespace extends BurningExtract {
  override type = "/obj/item/slimecross/burning/bluespace";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} sparks, and lets off a shockwave of bluespace energy!</span>`);
    const T = user.getTurf();
    if (T)
      for (const L of [...world.inRange(T, 1)])
        if (L instanceof Living && L !== user) {
          // Somewhere between the effectiveness of fake and real BS crystal
          doTeleport(L, L.getTurf()!, { precision: 6, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
          world.spawn("/obj/effect/particle_effect/sparks", L.getTurf());
          L.getTurf()?.playSound("sparks", 50, true);
        }
    super.doEffect(user);
  }
}

class BurningSepia extends BurningExtract {
  override type = "/obj/item/slimecross/burning/sepia";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} shapes itself into a camera!</span>`);
    world.spawn("/obj/item/camera/rewind", user.getTurf());
    super.doEffect(user);
  }
}

class BurningCerulean extends BurningExtract {
  override type = "/obj/item/slimecross/burning/cerulean";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} produces a potion!</span>`);
    world.spawn("/obj/item/slimepotion/extract_cloner", user.getTurf());
    super.doEffect(user);
  }
}

class BurningPyrite extends BurningExtract {
  override type = "/obj/item/slimecross/burning/pyrite";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} releases a colorful wave of energy, which shatters the lights!</span>`);
    const A = user.getTurf()?.area;
    // Shamelessly copied from the APC effect.
    if (A)
      for (const T of A.turfs)
        for (const L of [...T.contents])
          if (L instanceof Light) {
            L.on = true;
            L.breakLightTube();
            L.on = false;
          }
    super.doEffect(user);
  }
}

class BurningRed extends BurningExtract {
  override type = "/obj/item/slimecross/burning/red";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} pulses a hazy red aura for a moment, which wraps around ${e(user.name)}!</span>`);
    const T = user.getTurf();
    if (T)
      for (const S of world.view(T, 7))
        if (S instanceof Slime) {
          const friendliness = S.friends.get(user);
          S.friends.clear();
          if (friendliness !== undefined) S.friends.set(user, friendliness);
          S.rabid = true;
          S.visibleMessage(`<span class='danger'>The ${e(S.name)} is driven into a dangerous frenzy!</span>`);
        }
    super.doEffect(user);
  }
}

class BurningGreen extends BurningExtract {
  override type = "/obj/item/slimecross/burning/green";
  protected override doEffect(user: Mob) {
    // Hands count from 0 here, so the left ones are the even ones
    const whichHand = user.activeHand % 2 ? "r_hand" : "l_hand";
    if (!(user instanceof Living)) return;
    const L = user;
    const held = L.getActiveHeld(); // This should be itself, but just in case...
    if (held) L.dropItem(held);
    const blade = world.spawn<Item>("/obj/item/melee/arm_blade/slime", user);
    if (!L.putInHands(blade)) {
      blade.qdel();
      user.visibleMessage(`<span class='warning'>${e(this.name)} melts onto ${e(user.name)}'s arm, boiling the flesh horribly!</span>`);
    } else user.visibleMessage(`<span class='danger'>${e(this.name)} sublimates the flesh around ${e(user.name)}'s arm, transforming the bone into a gruesome blade!</span>`);
    user.emote("scream");
    L.applyDamage(30, "burn", whichHand);
    super.doEffect(user);
  }
}

class BurningPink extends BurningExtract {
  override type = "/obj/item/slimecross/burning/pink";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} shrinks into a small, gel-filled pellet!</span>`);
    world.spawn("/obj/item/slimecrossbeaker/pax", user.getTurf());
    super.doEffect(user);
  }
}

class BurningGold extends BurningExtract {
  override type = "/obj/item/slimecross/burning/gold";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} shudders violently, and summons an army for ${e(user.name)}!</span>`);
    // Less than gold normally does, since it's safer and faster.
    for (let i = 1; i <= 3; i++) {
      const T = user.getTurf();
      const S = T ? createRandomMob(T, HOSTILE_SPAWN) : null;
      if (!S) continue;
      const ref = factionRef(user);
      if (!S.faction.includes(ref)) S.faction.push(ref);
      // The bound is rolled again on every pass, as the original's loop condition does
      if (prob(50)) for (let j = 1; j <= rand(1, 3); j++) S.step(pick([NORTH, SOUTH, EAST, WEST]));
    }
    super.doEffect(user);
  }
}

class BurningOil extends BurningExtract {
  override type = "/obj/item/slimecross/burning/oil";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(user.name)} activates ${e(this.name)}. It's going to explode!</span>`, `<span class='danger'>You activate ${e(this.name)}. It crackles in anticipation</span>`);
    this.addTimer(() => this.boom(), 5000);
  }

  private boom() {
    const T = this.getTurf();
    if (T) {
      T.playSound("sound/effects/explosion2.ogg", 200, true);
      for (const M of [...world.inRange(T, 2)])
        if (M instanceof Living) {
          world.spawn("/obj/effect/temp_visual/explosion", M.getTurf());
          M.exAct(EXPLODE_HEAVY);
        }
    }
    this.qdel();
  }
}

class BurningBlack extends BurningExtract {
  override type = "/obj/item/slimecross/burning/black";
  protected override doEffect(user: Mob) {
    if (!(user instanceof Living)) return;
    user.visibleMessage(`<span class='danger'>${e(this.name)} absorbs ${e(user.name)}, transforming ${pThem(user)} into a slime!</span>`);
    const S = createSpell<SlimeForm>("/obj/effect/proc_holder/spell/targeted/shapeshift/slimeform");
    S.removeOnRestore = true;
    mindAddSpell(user, S);
    S.cast([user], user);
    super.doEffect(user);
  }
}

class BurningLightpink extends BurningExtract {
  override type = "/obj/item/slimecross/burning/lightpink";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} lets off a hypnotizing pink glow!</span>`);
    const T = user.getTurf();
    if (T) for (const C of world.view(T, 7)) if (C instanceof Carbon) C.reagents.add("/datum/reagent/pax", 5);
    super.doEffect(user);
  }
}

class BurningAdamantine extends BurningExtract {
  override type = "/obj/item/slimecross/burning/adamantine";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} crystallizes into a large shield!</span>`);
    world.spawn("/obj/item/twohanded/required/adamantineshield", user.getTurf());
    super.doEffect(user);
  }
}

class BurningRainbow extends BurningExtract {
  override type = "/obj/item/slimecross/burning/rainbow";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} flattens into a glowing rainbow blade.</span>`);
    world.spawn("/obj/item/kitchen/knife/rainbowknife", user.getTurf());
    super.doEffect(user);
  }
}

registerType("/obj/item/slimecross/burning", BurningExtract);
registerType("/obj/item/slimecross/burning/grey", BurningGrey);
registerType("/obj/item/slimecross/burning/orange", BurningOrange);
registerType("/obj/item/slimecross/burning/purple", BurningPurple);
registerType("/obj/item/slimecross/burning/blue", BurningBlue);
registerType("/obj/item/slimecross/burning/metal", BurningMetal);
registerType("/obj/item/slimecross/burning/yellow", BurningYellow);
registerType("/obj/item/slimecross/burning/darkpurple", BurningDarkpurple);
registerType("/obj/item/slimecross/burning/darkblue", BurningDarkblue);
registerType("/obj/item/slimecross/burning/silver", BurningSilver);
registerType("/obj/item/slimecross/burning/bluespace", BurningBluespace);
registerType("/obj/item/slimecross/burning/sepia", BurningSepia);
registerType("/obj/item/slimecross/burning/cerulean", BurningCerulean);
registerType("/obj/item/slimecross/burning/pyrite", BurningPyrite);
registerType("/obj/item/slimecross/burning/red", BurningRed);
registerType("/obj/item/slimecross/burning/green", BurningGreen);
registerType("/obj/item/slimecross/burning/pink", BurningPink);
registerType("/obj/item/slimecross/burning/gold", BurningGold);
registerType("/obj/item/slimecross/burning/oil", BurningOil);
registerType("/obj/item/slimecross/burning/black", BurningBlack);
registerType("/obj/item/slimecross/burning/lightpink", BurningLightpink);
registerType("/obj/item/slimecross/burning/adamantine", BurningAdamantine);
registerType("/obj/item/slimecross/burning/rainbow", BurningRainbow);

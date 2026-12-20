// Chilling extracts (crossbreeding/chilling.dm): a unique, primarily defensive effect when filled with 10u plasma
// and activated in-hand.
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { ReagentFlag } from "../../reagents/reagent_flags";
import type { Mob } from "../../../engine/mob";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { Reagents } from "../../reagents/holder";
import { airUpdateTurf } from "../../atmos/air";
import { OpenTurf } from "../../turfs/turfs";
import { Apc } from "../../power/apc";
import { Living } from "../../mobs/living";
import { Carbon, Human } from "../../mobs/human";
import { Slime } from "../../mobs/slime";
import type { Timestop } from "../../effects/timestop";
import { explosion } from "../../explosion";
import { applyStatus, hasStatus, removeStatus } from "../../status_effects";
import { rand } from "../../util";
import { SlimeCross, PLASMA } from "./corecross";

/** /obj/item/slimecross/chilling */
class ChillingExtract extends SlimeCross {
  override type = "/obj/item/slimecross/chilling";
  reagents = new Reagents(10, this, ReagentFlag.Injectable | ReagentFlag.Drawable);

  override attackSelf(user: Mob) {
    if (!this.reagents.has(PLASMA, 10)) {
      user.toChat("<span class='warning'>This extract needs to be full of plasma to activate!</span>");
      return;
    }
    this.reagents.remove(PLASMA, 10);
    user.toChat("<span class='notice'>You squeeze the extract, and it absorbs the plasma!</span>");
    this.playSound("sound/effects/bubbles.ogg", 50, true);
    this.playSound("sound/effects/glassbr1.ogg", 50, true);
    void this.doEffect(user);
  }

  /** If, for whatever reason, you don't want to delete the extract, don't call the parent */
  protected doEffect(_user: Mob): void | Promise<void> {
    this.qdel();
  }
}

class ChillingGrey extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/grey";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} produces a few small, grey cubes</span>`);
    for (let i = 1; i <= 3; i++) world.spawn("/obj/item/barriercube", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingOrange extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/orange";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} shatters, and lets out a jet of heat!</span>`);
    const U = user.getTurf();
    if (U)
      for (const T of [...world.turfsInRange(U, 2)])
        if (T !== U && Math.max(Math.abs(T.x - U.x), Math.abs(T.y - U.y)) > 1) world.spawn("/obj/effect/hotspot", T);
    super.doEffect(user);
  }
}

class ChillingPurple extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/purple";
  protected override doEffect(user: Mob) {
    const A = user.getTurf()!.area;
    if (A.outdoors) {
      user.toChat(`<span class='warning'>${e(this.name)} can't affect such a large area.</span>`);
      return;
    }
    user.visibleMessage(`<span class='notice'>${e(this.name)} shatters, and a healing aura fills the room briefly.</span>`);
    for (const T of A.turfs) for (const C of [...T.contents]) if (C instanceof Carbon) C.reagents.add("/datum/reagent/medicine/regen_jelly", 10);
    super.doEffect(user);
  }
}

class ChillingBlue extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/blue";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} cracks, and spills out a liquid goo, which reforms into a mask!</span>`);
    world.spawn("/obj/item/clothing/mask/nobreath", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingMetal extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/metal";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} melts like quicksilver, and surrounds ${e(user.name)} in a wall!</span>`);
    const U = user.getTurf();
    if (U) for (const T of [...world.turfsInRange(U, 1)]) if (T !== U) world.spawn("/obj/effect/forcefield/slimewall", T);
    super.doEffect(user);
  }
}

class ChillingYellow extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/yellow";
  protected override doEffect(user: Mob) {
    const A = user.getTurf()!.area;
    user.visibleMessage(`<span class='notice'>${e(this.name)} shatters, and a the air suddenly feels charged for a moment.</span>`);
    for (const T of A.turfs)
      for (const C of T.contents)
        if (C instanceof Apc && C.cell) C.cell.charge = Math.min(C.cell.charge + C.cell.maxcharge / 2, C.cell.maxcharge);
    super.doEffect(user);
  }
}

class ChillingDarkpurple extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/darkpurple";
  protected override doEffect(user: Mob) {
    const A = user.getTurf()!.area;
    if (A.outdoors) {
      user.toChat(`<span class='warning'>${e(this.name)} can't affect such a large area.</span>`);
      return;
    }
    // Every open turf has air in the original, so any one of them counts as filtered
    let filtered = false;
    for (const T of A.turfs) {
      if (!(T instanceof OpenTurf)) continue;
      const G = T.air;
      if (G) {
        G.assertGas("plasma");
        G.set("plasma", 0);
        G.garbageCollect();
        airUpdateTurf(T);
      }
      filtered = true;
    }
    if (filtered) user.visibleMessage(`<span class='notice'>Cracks spread throughout ${e(this.name)}, and some air is sucked in!</span>`);
    else user.visibleMessage(`<span class='notice'>${e(this.name)} cracks, but nothing happens.</span>`);
    super.doEffect(user);
  }
}

class ChillingDarkblue extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/darkblue";
  protected override doEffect(user: Mob) {
    if (user instanceof Living) {
      user.visibleMessage(`<span class='notice'>${e(this.name)} freezes over ${e(user.name)}'s entire body!</span>`);
      applyStatus(user, "slime_frozen");
    }
    super.doEffect(user);
  }
}

class ChillingSilver extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/silver";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} crumbles into icy powder, leaving behind several emergency food supplies!</span>`);
    const amount = rand(5, 10);
    for (let i = 1; i <= amount; i++) world.spawn("/obj/item/reagent_containers/food/snacks/rationpack", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingBluespace extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/bluespace";
  private readonly allies = new Set<Living>();
  /** Never set back once charging starts, so a failed charge leaves it unable to link anyone */
  private active = false;

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Living) || this.active) return;
    if (this.allies.has(target)) {
      this.allies.delete(target);
      user.toChat(`<span class='notice'>You unlink ${e(this.name)} with ${e(target.name)}.</span>`);
    } else {
      this.allies.add(target);
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(target.name)}.</span>`);
    }
  }

  protected override async doEffect(user: Mob) {
    if (this.allies.size <= 0) {
      user.toChat(`<span class='warning'>${e(this.name)} is not linked to anyone!</span>`);
      return;
    }
    user.toChat(`<span class='notice'>You feel ${e(this.name)} pulse as it begins charging bluespace energies...</span>`);
    this.active = true;
    for (const M of this.allies) {
      const S = applyStatus(M, "slime_recall");
      // A link already being recalled gets no new effect, and the original runtimes setting its target
      if (!S) return;
      S.data.target = user;
    }
    if (await user.doAfter(10000, this)) {
      user.toChat(`<span class='notice'>${e(this.name)} shatters as it tears a hole in reality, snatching the linked individuals from the void!</span>`);
      for (const M of this.allies) removeStatus(M, "slime_recall");
    } else {
      user.toChat(`<span class='warning'>${e(this.name)} falls dark, dissolving into nothing as the energies fade away.</span>`);
      for (const M of this.allies) {
        const S = hasStatus(M, "slime_recall");
        if (S) {
          S.data.interrupted = true;
          removeStatus(M, "slime_recall");
        }
      }
    }
    super.doEffect(user);
  }
}

class ChillingSepia extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/sepia";
  private readonly allies = new Set<Living>();

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Living)) return;
    if (this.allies.has(target)) {
      this.allies.delete(target);
      user.toChat(`<span class='notice'>You unlink ${e(this.name)} with ${e(target.name)}.</span>`);
    } else {
      this.allies.add(target);
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(target.name)}.</span>`);
    }
  }

  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(this.name)} shatters, freezing time itself!</span>`);
    if (user instanceof Living) this.allies.delete(user); // support class
    const T = world.spawn<Timestop>("/obj/effect/timestop", user.getTurf());
    T.freezerange = 2;
    T.duration = 30000;
    for (const A of this.allies) T.immune.add(A);
    super.doEffect(user);
  }
}

class ChillingCerulean extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/cerulean";
  protected override doEffect(user: Mob) {
    if (user instanceof Living) {
      user.visibleMessage(`<span class='warning'>${e(this.name)} creaks and shifts into a clone of ${e(user.name)}!</span>`);
      applyStatus(user, "slime_cloned");
    }
    super.doEffect(user);
  }
}

class ChillingPyrite extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/pyrite";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} crystallizes into a pair of spectacles!</span>`);
    world.spawn("/obj/item/clothing/glasses/prism_glasses", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingRed extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/red";
  protected override doEffect(user: Mob) {
    let slimesfound = false;
    const U = user.getTurf();
    if (U)
      for (const S of world.view(U, 7))
        if (S instanceof Slime) {
          slimesfound = true;
          S.docile = true;
        }
    if (slimesfound) user.visibleMessage(`<span class='notice'>${e(this.name)} lets out a peaceful ring as it shatters, and nearby slimes seem calm.</span>`);
    else user.visibleMessage(`<span class='notice'>${e(this.name)} lets out a peaceful ring as it shatters, but nothing happens...</span>`);
    super.doEffect(user);
  }
}

class ChillingGreen extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/green";
  protected override doEffect(user: Mob) {
    // Hands count from 0 here, so the left ones are the even ones
    const whichHand = user.activeHand % 2 ? "r_hand" : "l_hand";
    if (!(user instanceof Living)) return;
    const L = user;
    const held = L.getActiveHeld(); // This should be itself, but just in case...
    if (held) L.dropItem(held);
    const gun = world.spawn<Item>("/obj/item/gun/magic/bloodchill", user);
    if (!L.putInHands(gun)) {
      gun.qdel();
      user.visibleMessage(`<span class='warning'>${e(this.name)} flash-freezes ${e(user.name)}'s arm, cracking the flesh horribly!</span>`);
    } else user.visibleMessage(`<span class='danger'>${e(this.name)} chills and snaps off the front of the bone on ${e(user.name)}'s arm, leaving behind a strange, gun-like structure!</span>`);
    user.emote("scream");
    L.applyDamage(30, "burn", whichHand);
    super.doEffect(user);
  }
}

class ChillingPink extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/pink";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} cracks like an egg, and an adorable puppy comes tumbling out!</span>`);
    world.spawn("/mob/living/simple_animal/pet/dog/corgi/puppy/slime", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingGold extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/gold";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} lets off golden light as it melts and reforms into an egg-like device!</span>`);
    world.spawn("/obj/item/capturedevice", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingOil extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/oil";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} begins to shake with muted intensity!</span>`);
    this.addTimer(() => this.boom(), 5000);
  }

  private boom() {
    explosion(this.getTurf(), -1, -1, 10, 0); // Large radius, but mostly light damage, and no flash.
    this.qdel();
  }
}

class ChillingBlack extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/black";
  protected override doEffect(user: Mob) {
    if (user instanceof Human) {
      user.visibleMessage(`<span class='notice'>${e(this.name)} crystallizes along ${e(user.name)}'s skin, turning into metallic scales!</span>`);
      user.setSpecies("/datum/species/golem/random");
    }
    super.doEffect(user);
  }
}

class ChillingLightpink extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/lightpink";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} blooms into a beautiful flower!</span>`);
    world.spawn("/obj/item/clothing/head/peaceflower", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingAdamantine extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/adamantine";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} creaks and breaks as it shifts into a heavy set of armor!</span>`);
    world.spawn("/obj/item/clothing/suit/armor/heavy/adamantine", user.getTurf());
    super.doEffect(user);
  }
}

class ChillingRainbow extends ChillingExtract {
  override type = "/obj/item/slimecross/chilling/rainbow";
  protected override doEffect(user: Mob) {
    const area = user.getTurf()!.area;
    if (area.outdoors) {
      user.toChat(`<span class='warning'>${e(this.name)} can't affect such a large area.</span>`);
      return;
    }
    user.visibleMessage(`<span class='warning'>${e(this.name)} reflects an array of dazzling colors and light, energy rushing to nearby doors!</span>`);
    for (const T of area.turfs) for (const door of [...T.contents]) if (door.isType("/obj/machinery/door/airlock")) world.spawn("/obj/effect/forcefield/slimewall/rainbow", door.loc);
    super.doEffect(user);
  }
}

registerType("/obj/item/slimecross/chilling", ChillingExtract);
registerType("/obj/item/slimecross/chilling/grey", ChillingGrey);
registerType("/obj/item/slimecross/chilling/orange", ChillingOrange);
registerType("/obj/item/slimecross/chilling/purple", ChillingPurple);
registerType("/obj/item/slimecross/chilling/blue", ChillingBlue);
registerType("/obj/item/slimecross/chilling/metal", ChillingMetal);
registerType("/obj/item/slimecross/chilling/yellow", ChillingYellow);
registerType("/obj/item/slimecross/chilling/darkpurple", ChillingDarkpurple);
registerType("/obj/item/slimecross/chilling/darkblue", ChillingDarkblue);
registerType("/obj/item/slimecross/chilling/silver", ChillingSilver);
registerType("/obj/item/slimecross/chilling/bluespace", ChillingBluespace);
registerType("/obj/item/slimecross/chilling/sepia", ChillingSepia);
registerType("/obj/item/slimecross/chilling/cerulean", ChillingCerulean);
registerType("/obj/item/slimecross/chilling/pyrite", ChillingPyrite);
registerType("/obj/item/slimecross/chilling/red", ChillingRed);
registerType("/obj/item/slimecross/chilling/green", ChillingGreen);
registerType("/obj/item/slimecross/chilling/pink", ChillingPink);
registerType("/obj/item/slimecross/chilling/gold", ChillingGold);
registerType("/obj/item/slimecross/chilling/oil", ChillingOil);
registerType("/obj/item/slimecross/chilling/black", ChillingBlack);
registerType("/obj/item/slimecross/chilling/lightpink", ChillingLightpink);
registerType("/obj/item/slimecross/chilling/adamantine", ChillingAdamantine);
registerType("/obj/item/slimecross/chilling/rainbow", ChillingRainbow);

// Consuming extracts (crossbreeding/consuming.dm): eat food, and after enough of it, produce special cookies.
import { escapeHtml as e, ColourPriority } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Turf } from "../../../engine/turf";
import { registerType } from "../../../engine/registry";
import { pathOf, subtypesOf } from "../../../engine/typetree";
import { Trait } from "../../../engine/traits";
import { world } from "../../../engine/world";
import { isCentcomLevel } from "../../levels";
import type { ReagentContainer } from "../../reagents/containers";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../../effects/teleport";
import { adjustOrganLoss } from "../../medical/organs";
import { Living } from "../../mobs/living";
import { Carbon, Human } from "../../mobs/human";
import { applyStatus } from "../../status_effects";
import { pick, prob, rand } from "../../util";
import { SlimeCross } from "./corecross";

const NUTRIMENT = "/datum/reagent/consumable/nutriment";

/** /obj/item/slimecross/consuming */
class ConsumingExtract extends SlimeCross {
  override type = "/obj/item/slimecross/consuming";
  private nutrimentEaten = 0;
  nutrimentRequired = 10;
  /** 1 minute. */
  cooldown = 600;
  private lastProduced = 0;
  /** Number of cookies to spawn */
  cookies = 5;
  cookietype: unknown = "/obj/item/slime_cookie";

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O.isType("/obj/item/reagent_containers/food/snacks")) {
      if (this.lastProduced + this.cooldown > world.time) {
        user.toChat(`<span class='warning'>${e(this.name)} is still digesting after its last meal!</span>`);
        return false;
      }
      const N = (O as ReagentContainer).reagents.get(NUTRIMENT);
      if (N) {
        this.nutrimentEaten += N.volume;
        user.toChat(`<span class='notice'>${e(this.name)} opens up and swallows ${e(O.name)} whole!</span>`);
        O.qdel();
        this.playSound("sound/items/eatfood.ogg", 20, true);
      } else user.toChat(`<span class='warning'>${e(this.name)} burbles unhappily at the offering.</span>`);
      if (this.nutrimentEaten >= this.nutrimentRequired) {
        this.nutrimentEaten = 0;
        user.visibleMessage(`<span class='notice'>${e(this.name)} swells up and produces a small pile of cookies!</span>`);
        this.playSound("sound/effects/splat.ogg", 40, true);
        this.lastProduced = world.time;
        for (let i = 1; i <= this.cookies; i++) {
          const S = this.spawncookie();
          S.pixelX = rand(-5, 5);
          S.pixelY = rand(-5, 5);
        }
      }
      return false;
    }
    return super.attackBy(O, user, params);
  }

  protected spawncookie(): Item {
    return world.spawn<Item>(pathOf(this.cookietype)!, this.getTurf());
  }
}

/** /obj/item/slime_cookie: while this technically acts like food, it's so removed from it that it's its own type */
class SlimeCookie extends Item {
  override type = "/obj/item/slime_cookie";
  /** Mostly words, but a few are a reagent's type, which is what gets said */
  taste: unknown = "error";
  nutrition = 5;

  /** do_effect(): false where the original runtimes, before the cookie is gone */
  protected doEffect(_M: Living, _user: Mob): boolean | void {}

  override async attack(M: Mob, user: Mob) {
    if (!(M instanceof Living)) return super.attack(M, user);
    let fed = false;
    if (M === user) {
      M.visibleMessage(`<span class='notice'>${e(user.name)} eats ${e(this.name)}!</span>`, `<span class='notice'>You eat ${e(this.name)}.</span>`);
      fed = true;
    } else {
      M.visibleMessage(`<span class='danger'>${e(user.name)} tries to force ${e(M.name)} to eat ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} tries to force you to eat ${e(this.name)}!</span>`);
      if (await user.doAfter(20, M)) {
        fed = true;
        M.visibleMessage(`<span class='danger'>${e(user.name)} forces ${e(M.name)} to eat ${e(this.name)}!</span>`, `<span class='warning'>${e(user.name)} forces you to eat ${e(this.name)}.</span>`);
      }
    }
    if (fed) {
      if (!(M instanceof Human) || !M.hasTrait(Trait.Ageusia)) M.toChat(`Tastes like ${pathOf(this.taste) ?? this.taste}.`);
      M.getTurf()?.playSound("sound/items/eatfood.ogg", 20, true);
      if (this.nutrition) {
        // Only carbons have a reagent holder: anyone else runtimes here
        if (!(M instanceof Carbon)) return;
        M.reagents.add(NUTRIMENT, this.nutrition);
      }
      if (this.doEffect(M, user) === false) return;
      this.qdel();
      return;
    }
    return super.attack(M, user);
  }
}

/** A cookie whose whole effect is a status effect on the eater */
abstract class StatusCookie extends SlimeCookie {
  protected abstract readonly status: string;
  protected override doEffect(M: Living) {
    applyStatus(M, this.status);
  }
}

class GreyCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/grey";
}

class OrangeCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/orange";
  protected readonly status = "firecookie";
}

class PurpleCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/purple";
  protected override doEffect(M: Living) {
    M.adjustBruteLoss(-5);
    M.adjustFireLoss(-5);
    M.adjustToxLoss(-5, true, true); // To heal slimepeople.
    M.adjustOxyLoss(-5);
    M.adjustCloneLoss(-5);
    if (M instanceof Carbon) adjustOrganLoss(M, "brain", -5);
  }
}

class BlueCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/blue";
  protected readonly status = "watercookie";
}

class MetalCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/metal";
  protected readonly status = "metalcookie";
}

class YellowCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/yellow";
  protected readonly status = "sparkcookie";
}

class DarkpurpleCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/darkpurple";
  protected readonly status = "toxincookie";
}

class DarkblueCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/darkblue";
  protected override doEffect(M: Living) {
    M.adjustBodytemperature(-110);
    M.extinguish();
  }
}

class SilverCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/silver";
  protected override doEffect(M: Living) {
    if (!(M instanceof Carbon)) return false;
    M.reagents.add("/datum/reagent/consumable/nutriment/stabilized", 10);
  }
}

class BluespaceCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/bluespace";
  protected override doEffect(M: Living) {
    const L = [...(M.getTurf()?.area.turfs ?? [])];
    let target: Turf | null = null;
    while (L.length && !target) {
      const I = rand(0, L.length - 1);
      const T = L[I];
      if (isCentcomLevel(T.z)) {
        L.splice(I, 1);
        continue;
      }
      if (!T.density && !T.contents.some((O) => O.isType("/obj") && O.density)) target = T;
      if (!target) L.splice(I, 1);
    }
    if (target) {
      doTeleport(M, target, { precision: 0, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
      world.spawn("/obj/effect/particle_effect/sparks", M.getTurf());
      M.getTurf()?.playSound("sparks", 50, true);
    }
  }
}

class SepiaCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/sepia";
  protected readonly status = "timecookie";
}

class CeruleanCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/cerulean";
  protected override doEffect(M: Living) {
    if (prob(50)) {
      M.toChat(`<span class='notice'>A piece of ${e(this.name)} breaks off while you chew, and falls to the ground.</span>`);
      const C = world.spawn<CeruleanCookie>("/obj/item/slime_cookie/cerulean", M.getTurf());
      C.taste = `${this.taste} and a sugar cookie`;
    }
  }
}

class PyriteCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/pyrite";
  /** Never anything but white, whatever the dye tasted like */
  colour = "#FFFFFF";

  override initialize() {
    super.initialize();
    let tastemessage = "paint remover";
    switch (rand(1, 7)) {
      case 1:
        tastemessage = "red dye";
        break;
      case 2:
        tastemessage = "orange dye";
        break;
      case 3:
        tastemessage = "yellow dye";
        break;
      case 4:
        tastemessage = "green dye";
        break;
      case 5:
        tastemessage = "blue dye";
        break;
      case 6:
        tastemessage = "indigo dye";
        break;
      case 7:
        tastemessage = "violet dye";
        break;
    }
    this.taste = `${this.taste}${tastemessage}`;
  }

  protected override doEffect(M: Living) {
    M.addAtomColour(this.colour, ColourPriority.Washable);
  }
}

class RedCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/red";
  protected override doEffect(M: Living) {
    world.spawn("/obj/effect/decal/cleanable/blood", M.getTurf());
    M.getTurf()?.playSound("sound/effects/splat.ogg", 10, true);
    if (M instanceof Carbon) (M as Carbon & { bloodVolume: number }).bloodVolume += 25; // Half a vampire drain.
  }
}

class GreenCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/green";
  protected override doEffect(M: Living) {
    if (M instanceof Human) M.vomit(25);
    if (!(M instanceof Carbon)) return false;
    M.reagents.removeAll();
  }
}

class PinkCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/pink";
  protected readonly status = "lovecookie";
}

class GoldCookie extends SlimeCookie {
  override type = "/obj/item/slime_cookie/gold";
  protected override doEffect(M: Living) {
    const held = M.getActiveHeld(); // This should be itself, but just in case...
    if (held) M.dropItem(held);
    const C = world.spawn<Item>("/obj/item/coin/gold", M.getTurf());
    C.getTurf()?.playSound("sound/items/coinflip.ogg", 50, true);
    // put_in_hand() with no hand given turns it away from a carbon (or anyone lying down) and runtimes for anyone
    // else, so the coin stays on the floor
    if (!(M instanceof Carbon) && !M.lying) return false;
  }
}

class OilCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/oil";
  protected readonly status = "tarcookie";
}

class BlackCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/black";
  protected readonly status = "spookcookie";
}

class LightpinkCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/lightpink";
  protected readonly status = "peacecookie";
}

class AdamantineCookie extends StatusCookie {
  override type = "/obj/item/slime_cookie/adamantine";
  protected readonly status = "adamantinecookie";
}

class ConsumingRainbow extends ConsumingExtract {
  override type = "/obj/item/slimecross/consuming/rainbow";
  protected override spawncookie() {
    const S = world.spawn<Item>(pick(subtypesOf("/obj/item/slime_cookie")), this.getTurf());
    S.name = "rainbow cookie";
    S.desc = "A beautiful rainbow cookie, constantly shifting colors in the light.";
    S.iconState = "rainbow";
    return S;
  }
}

registerType("/obj/item/slimecross/consuming", ConsumingExtract);
registerType("/obj/item/slimecross/consuming/rainbow", ConsumingRainbow);
registerType("/obj/item/slime_cookie", SlimeCookie);
registerType("/obj/item/slime_cookie/grey", GreyCookie);
registerType("/obj/item/slime_cookie/orange", OrangeCookie);
registerType("/obj/item/slime_cookie/purple", PurpleCookie);
registerType("/obj/item/slime_cookie/blue", BlueCookie);
registerType("/obj/item/slime_cookie/metal", MetalCookie);
registerType("/obj/item/slime_cookie/yellow", YellowCookie);
registerType("/obj/item/slime_cookie/darkpurple", DarkpurpleCookie);
registerType("/obj/item/slime_cookie/darkblue", DarkblueCookie);
registerType("/obj/item/slime_cookie/silver", SilverCookie);
registerType("/obj/item/slime_cookie/bluespace", BluespaceCookie);
registerType("/obj/item/slime_cookie/sepia", SepiaCookie);
registerType("/obj/item/slime_cookie/cerulean", CeruleanCookie);
registerType("/obj/item/slime_cookie/pyrite", PyriteCookie);
registerType("/obj/item/slime_cookie/red", RedCookie);
registerType("/obj/item/slime_cookie/green", GreenCookie);
registerType("/obj/item/slime_cookie/pink", PinkCookie);
registerType("/obj/item/slime_cookie/gold", GoldCookie);
registerType("/obj/item/slime_cookie/oil", OilCookie);
registerType("/obj/item/slime_cookie/black", BlackCookie);
registerType("/obj/item/slime_cookie/lightpink", LightpinkCookie);
registerType("/obj/item/slime_cookie/adamantine", AdamantineCookie);

// Charged extracts (crossbreeding/charged.dm): an effect related to their normal extract's when filled with 10u
// plasma and activated in-hand.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { resolvedVars, subtypesOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { SSobj } from "../../../controllers/subsystems";
import { Reagents } from "../../reagents/holder";
import { createRandomMob, getRandomDrink, HOSTILE_SPAWN } from "../../reagents/slime_reactions";
import { Living } from "../../mobs/living";
import { Human, speciesIdOf, speciesPath } from "../../mobs/human";
import { allSpecies } from "../../mobs/species";
import { Slime } from "../../mobs/slime";
import type { GolemShellSpawn } from "../../mobs/golems";
import { explosion } from "../../explosion";
import { prompts } from "../../input";
import { pick, pTheir } from "../../util";
import { SlimeCross, PLASMA } from "./corecross";

/** changesource_flags: a species a charged black extract may turn you into */
const SLIME_EXTRACT = 1 << 5;

/** /obj/item/slimecross/charged */
class ChargedExtract extends SlimeCross {
  override type = "/obj/item/slimecross/charged";
  reagents = new Reagents(10, this);

  override attackSelf(user: Mob) {
    if (!this.reagents.has(PLASMA, 10)) {
      user.toChat("<span class='warning'>This extract needs to be full of plasma to activate!</span>");
      return;
    }
    this.reagents.remove(PLASMA, 10);
    user.toChat("<span class='notice'>You squeeze the extract, and it absorbs the plasma!</span>");
    this.playSound("sound/effects/bubbles.ogg", 50, true);
    this.playSound("sound/effects/light_flicker.ogg", 50, true);
    void this.doEffect(user);
  }

  /** If, for whatever reason, you don't want to delete the extract, don't call the parent */
  protected doEffect(_user: Mob): void | Promise<void> {
    this.qdel();
  }
}

/** The charged extracts that just make something and say so */
abstract class ChargedProducer extends ChargedExtract {
  protected abstract readonly product: string;
  /** The message seen as it does, given the extract's escaped name */
  protected abstract readonly message: (src: string) => string;
  protected readonly amount: number | null = null;
  protected override doEffect(user: Mob) {
    world.spawn(this.product, user.getTurf(), this.amount === null ? undefined : { amount: this.amount });
    user.visibleMessage(this.message(e(this.name)));
    super.doEffect(user);
  }
}

const DISTILLS = (src: string) => `<span class='notice'>${src} distills into a potion!</span>`;

class ChargedGrey extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/grey";
  protected readonly product = "/obj/item/slimepotion/slime_reviver";
  protected readonly message = DISTILLS;
}

class ChargedOrange extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/orange";
  protected override doEffect(user: Mob) {
    const U = user.getTurf();
    if (U) for (const T of [...world.turfsInRange(U, 5)]) if (!T.contents.some((c) => c.isType("/obj/effect/hotspot"))) world.spawn("/obj/effect/hotspot", T);
    super.doEffect(user);
  }
}

class ChargedPurple extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/purple";
  protected readonly product = "/obj/item/slimecrossbeaker/omnizine";
  protected readonly message = (src: string) => `<span class='notice'>${src} sparks, and floods with a regenerative solution!</span>`;
}

class ChargedBlue extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/blue";
  protected readonly product = "/obj/item/slimepotion/slime/chargedstabilizer";
  protected readonly message = DISTILLS;
}

class ChargedMetal extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/metal";
  protected override doEffect(user: Mob) {
    world.spawn("/obj/item/stack/sheet/metal", user.getTurf(), { amount: 25 });
    world.spawn("/obj/item/stack/sheet/plasteel", user.getTurf(), { amount: 10 });
    user.visibleMessage(`<span class='notice'>${e(this.name)} grows into a plethora of metals!</span>`);
    super.doEffect(user);
  }
}

class ChargedYellow extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/yellow";
  protected readonly product = "/obj/item/stock_parts/cell/high/slime/hypercharged";
  protected readonly message = (src: string) => `<span class='notice'>${src} sparks violently, and swells with electric power!</span>`;
}

class ChargedDarkpurple extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/darkpurple";
  protected readonly product = "/obj/item/stack/sheet/mineral/plasma";
  protected override readonly amount = 10;
  protected readonly message = (src: string) => `<span class='notice'>${src} produces a large amount of plasma!</span>`;
}

class ChargedDarkblue extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/darkblue";
  protected readonly product = "/obj/item/slimepotion/spaceproof";
  protected readonly message = DISTILLS;
}

class ChargedSilver extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/silver";
  protected override doEffect(user: Mob) {
    world.spawn("/obj/item/reagent_containers/food/snacks/store/cake/slimecake", user.getTurf());
    for (let i = 1; i <= 10; i++) world.spawn(getRandomDrink(), user.getTurf());
    user.visibleMessage(`<span class='notice'>${e(this.name)} produces a party's worth of cake and drinks!</span>`);
    super.doEffect(user);
  }
}

class ChargedBluespace extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/bluespace";
  protected readonly product = "/obj/item/stack/sheet/bluespace_crystal";
  protected override readonly amount = 10;
  protected readonly message = (src: string) => `<span class='notice'>${src} produces several sheets of polycrystal!</span>`;
}

class ChargedSepia extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/sepia";
  protected readonly product = "/obj/item/camera/spooky";
  protected readonly message = (src: string) => `<span class='notice'>${src} flickers in a strange, ethereal manner, and produces a camera!</span>`;
}

class ChargedCerulean extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/cerulean";
  protected readonly product = "/obj/item/slimepotion/enhancer/max";
  protected readonly message = DISTILLS;
}

class ChargedPyrite extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/pyrite";
  protected readonly product = "/obj/item/stack/sheet/mineral/bananium";
  protected override readonly amount = 10;
  protected readonly message = (src: string) => `<span class='warning'>${src} solidifies with a horrifying banana stench!</span>`;
}

class ChargedRed extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/red";
  protected readonly product = "/obj/item/slimepotion/lavaproof";
  protected readonly message = DISTILLS;
}

class ChargedGreen extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/green";
  protected override async doEffect(user: Mob) {
    if (!(user instanceof Human)) {
      user.toChat("<span class='warning'>You must be a humanoid to use this!</span>");
      return;
    }
    const H = user;
    const racechoice = await prompts.choose(H, "Choose your slime subspecies.", subtypesOf("/datum/species/jelly"));
    if (!racechoice) {
      user.toChat("<span class='notice'>You decide not to become a slime for now.</span>");
      return;
    }
    if (!user.canUseTopic(this, true)) return;
    H.setSpecies(speciesIdOf(racechoice));
    H.visibleMessage(`<span class='warning'>${e(H.name)} suddenly shifts form as ${e(this.name)} dissolves into ${pTheir(H)} skin!</span>`);
    super.doEffect(user);
  }
}

class ChargedPink extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/pink";
  protected readonly product = "/obj/item/slimepotion/lovepotion";
  protected readonly message = DISTILLS;
}

class ChargedGold extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/gold";
  maxSpawn = 10;
  private spawned = 0;

  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(this.name)} starts shuddering violently!</span>`);
    this.addTimer(() => SSobj.processing.add(this), 50);
  }

  process() {
    this.visibleMessage(`<span class='warning'>${e(this.name)} lets off a spark, and produces a living creature!</span>`);
    const T = this.getTurf();
    world.spawn("/obj/effect/particle_effect/sparks", T);
    T?.playSound("sparks", 50, true);
    if (T) createRandomMob(T, HOSTILE_SPAWN);
    this.spawned++;
    if (this.spawned >= this.maxSpawn) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} collapses into a puddle of goo.</span>`);
      this.qdel();
    }
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

class ChargedOil extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/oil";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(this.name)} begins to shake with rapidly increasing force!</span>`);
    this.addTimer(() => this.boom(), 50);
  }

  private boom() {
    explosion(this.getTurf(), 2, 3, 4); // Much smaller effect than normal oils, but devastatingly strong where it does hit.
    this.qdel();
  }
}

class ChargedBlack extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/black";
  protected override doEffect(user: Mob) {
    if (!(user instanceof Human)) {
      user.toChat("<span class='warning'>You have to be able to have a species to get your species changed.</span>");
      return;
    }
    const H = user;
    const allowedSpecies = allSpecies().filter((S) => {
      const p = speciesPath(S.id);
      return !!p && Number(resolvedVars(p).changesourceFlags ?? 0) & SLIME_EXTRACT;
    });
    const changed = pick(allowedSpecies);
    if (changed) {
      H.setSpecies(changed.id);
      H.toChat("<span class='danger'>You feel very different!</span>");
    }
    super.doEffect(user);
  }
}

class ChargedLightpink extends ChargedProducer {
  override type = "/obj/item/slimecross/charged/lightpink";
  protected readonly product = "/obj/item/slimepotion/peacepotion";
  protected readonly message = DISTILLS;
}

class ChargedAdamantine extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/adamantine";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(this.name)} produces a fully formed golem shell!</span>`);
    world.spawn<GolemShellSpawn>("/obj/effect/mob_spawn/human/golem/servant", this.getTurf()).setup("adamantine golem", user instanceof Living ? user : null);
    super.doEffect(user);
  }
}

class ChargedRainbow extends ChargedExtract {
  override type = "/obj/item/slimecross/charged/rainbow";
  protected override doEffect(user: Mob) {
    user.visibleMessage(`<span class='warning'>${e(this.name)} swells and splits into three new slimes!</span>`);
    for (let i = 1; i <= 3; i++) world.spawn<Slime>("/mob/living/simple_animal/slime", user.getTurf()).randomColour();
    super.doEffect(user);
  }
}

registerType("/obj/item/slimecross/charged", ChargedExtract);
registerType("/obj/item/slimecross/charged/grey", ChargedGrey);
registerType("/obj/item/slimecross/charged/orange", ChargedOrange);
registerType("/obj/item/slimecross/charged/purple", ChargedPurple);
registerType("/obj/item/slimecross/charged/blue", ChargedBlue);
registerType("/obj/item/slimecross/charged/metal", ChargedMetal);
registerType("/obj/item/slimecross/charged/yellow", ChargedYellow);
registerType("/obj/item/slimecross/charged/darkpurple", ChargedDarkpurple);
registerType("/obj/item/slimecross/charged/darkblue", ChargedDarkblue);
registerType("/obj/item/slimecross/charged/silver", ChargedSilver);
registerType("/obj/item/slimecross/charged/bluespace", ChargedBluespace);
registerType("/obj/item/slimecross/charged/sepia", ChargedSepia);
registerType("/obj/item/slimecross/charged/cerulean", ChargedCerulean);
registerType("/obj/item/slimecross/charged/pyrite", ChargedPyrite);
registerType("/obj/item/slimecross/charged/red", ChargedRed);
registerType("/obj/item/slimecross/charged/green", ChargedGreen);
registerType("/obj/item/slimecross/charged/pink", ChargedPink);
registerType("/obj/item/slimecross/charged/gold", ChargedGold);
registerType("/obj/item/slimecross/charged/oil", ChargedOil);
registerType("/obj/item/slimecross/charged/black", ChargedBlack);
registerType("/obj/item/slimecross/charged/lightpink", ChargedLightpink);
registerType("/obj/item/slimecross/charged/adamantine", ChargedAdamantine);
registerType("/obj/item/slimecross/charged/rainbow", ChargedRainbow);

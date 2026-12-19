// The small critters and the peacekeepers: crabs scuttling sideways (friendly/crab.dm), butterflies in a colour of their
// own that bees leave alone (friendly/butterfly.dm), lizards gulping down butterflies and cockroaches (lizard.dm),
// poisonous retaliators and the snake hunting mice before its enemies (snake.dm), and Nanotrasen's private security
// calling for backup (retaliate/spaceman.dm)
import { escapeHtml, ColourPriority, type Atom } from "../../../engine/atom";
import { Living } from "../living";
import { HostileAnimal, RetaliateAnimal, SimpleAnimal } from "../simple";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { processSpacemove } from "../spacemove";
import { EAST, WEST } from "@vmstation/shared";
import { pick, rand } from "../../util";
import type { Reagents } from "../../reagents/holder";

const BUTTERFLY = "/mob/living/simple_animal/butterfly";
const MOUSE = "/mob/living/simple_animal/mouse";

/** /mob/living/simple_animal/crab: never wanders like the rest, only sideways, east or west */
export class Crab extends SimpleAnimal {
  override type = "/mob/living/simple_animal/crab";
  override life(seconds: number) {
    super.life(seconds);
    // CRAB movement
    if (this.userkey || this.stat || this.destroyed) return;
    // So it only moves if it's not inside a closet, a genetics machine and the like
    if (!this.loc?.isTurf() || this.resting || this.buckledTo) return;
    this.turnsSinceMove++;
    if (this.turnsSinceMove >= this.turnsPerMove) {
      const eastVsWest = pick([EAST, WEST]);
      if (processSpacemove(this, eastVsWest)) {
        this.step(eastVsWest);
        this.turnsSinceMove = 0;
      }
    }
  }
}

/** /mob/living/simple_animal/butterfly: a random colour of its own. Bees leave it alone, a treaty signed at the Beeneeva convention */
export class Butterfly extends SimpleAnimal {
  override type = BUTTERFLY;
  override initialize() {
    super.initialize();
    const hex = () => rand(0, 255).toString(16).padStart(2, "0");
    this.addAtomColour(`#${hex()}${hex()}${hex()}`, ColourPriority.Fixed);
  }
}

/** /mob/living/simple_animal/hostile/lizard: only goes for the things it can eat, and eats them whole */
export class Lizard extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/lizard";
  private static readonly edibles = [BUTTERFLY, "/mob/living/simple_animal/cockroach"];

  private static isEdible(A: Atom | null) {
    return !!A && Lizard.edibles.some((p) => A.isType(p));
  }

  override canAttack(theTarget: Atom | null): boolean {
    if (!theTarget) return false;
    // Target's invisible to us, forget it
    if (this.seeInvisible < theTarget.invisibility) return false;
    return Lizard.isEdible(theTarget);
  }

  /** AttackingTarget(): makes sure player lizards only consume edibles */
  override attackTarget(t: Atom): boolean {
    if (Lizard.isEdible(t)) {
      this.visibleMessage(`${escapeHtml(this.name)} consumes ${escapeHtml(t.name)} in a single gulp`, `<span class='notice'>You consume ${escapeHtml(t.name)} in a single gulp</span>`);
      t.qdel();
      this.target = null;
      this.adjustBruteLoss(-2);
      return true;
    }
    return super.attackTarget(t);
  }
}

/** /mob/living/simple_animal/hostile/retaliate/poison: doses whoever it bites */
export class PoisonRetaliate extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/poison";
  poisonPerBite = 0;
  poisonType = "/datum/reagent/toxin";

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && t instanceof Living && this.poisonPerBite) (t as Living & { reagents?: Reagents | null }).reagents?.add(this.poisonType, this.poisonPerBite);
    return r;
  }
}

/** /mob/living/simple_animal/hostile/retaliate/poison/snake: mice first, its enemies only when there are none */
export class Snake extends PoisonRetaliate {
  override type = "/mob/living/simple_animal/hostile/retaliate/poison/snake";

  /** ListTargets(): oview() of the tasty mice in sight, or else the enemies among the living */
  override listTargets(): Atom[] {
    const from = this.from;
    const T = from.getTurf();
    if (!T) return [];
    const livingMobs: Atom[] = [];
    const mice: Atom[] = [];
    for (const t of world.turfsInRange(T, this.visionRange)) {
      if (!world.inView(from, t, this.visionRange)) continue;
      for (const HM of t.contents) {
        if (HM === from) continue;
        // Yum a tasty mouse
        if (HM.isType(MOUSE)) mice.push(HM);
        if (HM instanceof Living) livingMobs.push(HM);
      }
    }
    // If no tasty mice to chase, chase any living enemies in sight
    if (!mice.length) return livingMobs.filter((L) => this.enemies.has(L));
    return mice;
  }

  override attackTarget(t: Atom): boolean {
    if (t.isType(MOUSE)) {
      this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)} consumes ${escapeHtml(t.name)} in a single gulp!</span>`, `<span class='notice'>You consume ${escapeHtml(t.name)} in a single gulp!</span>`);
      t.qdel();
      this.target = null;
      this.adjustBruteLoss(-2);
      return false;
    }
    return super.attackTarget(t);
  }
}

/** /mob/living/simple_animal/hostile/retaliate/nanotrasenpeace: calls for backup when it turns on you */
export class NanotrasenPeacekeeper extends RetaliateAnimal {
  override type = "/mob/living/simple_animal/hostile/retaliate/nanotrasenpeace";
  override aggro() {
    super.aggro();
    this.summonBackup(15);
    this.say("411 in progress, requesting backup!");
  }
}

registerType("/mob/living/simple_animal/crab", Crab);
registerType(BUTTERFLY, Butterfly);
registerType("/mob/living/simple_animal/hostile/lizard", Lizard);
registerType("/mob/living/simple_animal/hostile/retaliate/poison", PoisonRetaliate);
registerType("/mob/living/simple_animal/hostile/retaliate/poison/snake", Snake);
registerType("/mob/living/simple_animal/hostile/retaliate/nanotrasenpeace", NanotrasenPeacekeeper);

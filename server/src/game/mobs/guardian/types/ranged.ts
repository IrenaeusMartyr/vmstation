// Ranged (guardian/types/ranged.dm): a stream of crystal shards, a scout mode that walks through walls, and
// surveillance snares
import { escapeHtml as e, Atom } from "../../../../engine/atom";
import type { Movable } from "../../../../engine/movable";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { addVerb } from "../../../verb_registry";
import { prompts } from "../../../input";
import { Effect } from "../../../effects/effects";
import { LIGHTING_PLANE_ALPHA_INVISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE, LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE, LIGHTING_PLANE_ALPHA_VISIBLE } from "../../../medical/internal_organs/eyes";
import { rand } from "../../../util";
import { Living, IncorporealMove } from "../../living";
import { Guardian, hasParasites, initialOf } from "../guardian";

/** ENVIRONMENT_SMASH_NONE */
const ENVIRONMENT_SMASH_NONE = 0;

/** /mob/living/simple_animal/hostile/guardian/ranged */
class RangedGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/ranged";
  snares: GuardianSnare[] = [];
  toggle = false;

  override toggleMode() {
    if (this.loc !== this.summoner) {
      this.toChat("<span class='danger'><B>You have to be recalled to toggle modes!</span></B>");
      return;
    }
    if (this.toggle) {
      this.ranged = initialOf<number>(this, "ranged");
      this.meleeDamageLower = initialOf<number>(this, "meleeDamageLower");
      this.meleeDamageUpper = initialOf<number>(this, "meleeDamageUpper");
      this.objDamage = initialOf<number>(this, "objDamage");
      this.environmentSmash = initialOf<number>(this, "environmentSmash");
      this.alpha = 255;
      this.range = initialOf<number>(this, "range");
      this.toChat("<span class='danger'><B>You switch to combat mode.</span></B>");
      this.toggle = false;
    } else {
      this.ranged = 0;
      this.meleeDamageLower = 0;
      this.meleeDamageUpper = 0;
      this.objDamage = 0;
      this.environmentSmash = ENVIRONMENT_SMASH_NONE;
      this.alpha = 45;
      this.range = 255;
      this.toChat("<span class='danger'><B>You switch to scout mode.</span></B>");
      this.toggle = true;
    }
  }

  override shoot(targetedAtom: Atom) {
    const P = super.shoot(targetedAtom);
    if (P instanceof Atom) P.color = this.nameDatum.colour;
    return P;
  }

  override toggleLight() {
    let msg: string;
    switch (this.lightingAlpha) {
      case LIGHTING_PLANE_ALPHA_VISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE;
        msg = "You activate your night vision.";
        break;
      case LIGHTING_PLANE_ALPHA_MOSTLY_VISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE;
        msg = "You increase your night vision.";
        break;
      case LIGHTING_PLANE_ALPHA_MOSTLY_INVISIBLE:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_INVISIBLE;
        msg = "You maximize your night vision.";
        break;
      default:
        this.lightingAlpha = LIGHTING_PLANE_ALPHA_VISIBLE;
        msg = "You deactivate your night vision.";
    }
    this.toChat(`<span class='notice'>${msg}</span>`);
    this.updateSight();
  }

  /** Snare(): an invisible snare that alerts the guardian when living creatures walk over it. Max of 5 */
  snare() {
    if (this.snares.length < 6) {
      const snareLoc = this.loc?.getTurf() ?? null;
      const S = world.spawn<GuardianSnare>("/obj/effect/snare", snareLoc);
      S.spawner = this;
      S.name = `${snareLoc?.area.name ?? ""} snare (${rand(1, 1000)})`;
      if (!this.snares.includes(S)) this.snares.push(S);
      this.toChat("<span class='danger'><B>Surveillance snare deployed!</span></B>");
    } else this.toChat("<span class='danger'><B>You have too many snares deployed. Remove some first.</span></B>");
  }

  /** DisarmSnare() */
  async disarmSnare() {
    const names = this.snares.map((S) => S.name);
    const picked = await prompts.choose(this, "Remove Snare: Pick which snare to remove", names);
    const S = picked === null ? null : this.snares[names.indexOf(picked)];
    if (!S) return;
    this.snares.splice(this.snares.indexOf(S), 1);
    S.qdel();
    this.toChat("<span class='danger'><B>Snare disarmed.</span></B>");
  }

  override manifest(forced = false): boolean {
    if (this.toggle) this.incorporealMove = IncorporealMove.Basic;
    return super.manifest(forced);
  }

  /** Recall(): to stop scout mode from moving when recalled */
  override recall(forced = false): boolean {
    this.incorporealMove = IncorporealMove.None;
    return super.recall(forced);
  }
}

/** /obj/effect/snare */
class GuardianSnare extends Effect {
  override type = "/obj/effect/snare";
  spawner: Guardian | null = null;

  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    const G = this.spawner;
    if (AM instanceof Living && G?.summoner && AM !== G && !G.hasmatchingsummoner(AM)) {
      const msg = `<span class='danger'><B>${e(AM.name)} has crossed surveillance snare, ${e(this.name)}.</span></B>`;
      G.summoner.toChat(msg);
      for (const para of hasParasites(G.summoner)) para.toChat(msg);
    }
  }
}

addVerb({ name: "guardian_snare", label: "Set Surveillance Snare", category: "Guardian", available: (p) => p.mob instanceof RangedGuardian, run: (p) => (p.mob as RangedGuardian).snare() });
addVerb({ name: "guardian_disarmsnare", label: "Remove Surveillance Snare", category: "Guardian", available: (p) => p.mob instanceof RangedGuardian, run: (p) => void (p.mob as RangedGuardian).disarmSnare() });

registerType("/mob/living/simple_animal/hostile/guardian/ranged", RangedGuardian);
registerType("/obj/effect/snare", GuardianSnare);

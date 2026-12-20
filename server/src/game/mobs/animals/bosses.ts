// Boss mobs (hostile/bosses/boss.dm) and their active timed battle, a pool of points regenerating over time that the AI
// spends on its abilities; the paper wizard (paperwizard.dm) summoning its stick men off the page and hiding among
// papercraft copies of itself that hurt everyone around when struck; and the stick men (stickman.dm)
import { CARDINALS } from "@vmstation/shared";
import type { Atom } from "../../../engine/atom";
import { Datum } from "../../../engine/datum";
import { registerType } from "../../../engine/registry";
import { world } from "../../../engine/world";
import { pathOf } from "../../../engine/typetree";
import type { Mob } from "../../../engine/mob";
import { SSobj } from "../../../controllers/subsystems";
import { Action, ActionCheck } from "../../action";
import { TempVisual } from "../../effects/effects";
import { Living } from "../living";
import { HostileAnimal } from "../simple";
import { pick, pickNTake, prob, shuffle } from "../../util";

/** /datum/action/boss: an ability a boss spends its points on, from the AI or its player */
export abstract class BossAction extends Action {
  override checkFlags: number = ActionCheck.Conscious;
  /** Cost of usage for the boss' AI, 1-100 */
  bossCost = 100;
  usageProbability = 100;
  boss: Boss | null = null;
  /** Whether the AI needs a target to use it */
  needsTarget = true;
  /** What the boss says when it triggers */
  sayWhenTriggered = "";

  /** The kind of boss that can use it */
  protected abstract isBossType(boss: Boss): boolean;

  override trigger(): boolean {
    if (!super.trigger()) return false;
    const boss = this.boss;
    if (!boss || !this.isBossType(boss)) return false;
    if (!boss.atb) return false;
    if (boss.atb.points < this.bossCost) return false;
    if (!boss.client && this.needsTarget && !boss.target) return false;
    if (this.sayWhenTriggered) boss.say(this.sayWhenTriggered);
    if (!boss.atb.spend(this.bossCost)) return false;
    return true;
  }
}

/** /datum/boss_active_timed_battle: a point a tick up to a hundred, saved for its dearer abilities as often as not */
export class BossActiveTimedBattle extends Datum {
  abilities: BossAction[] | null = null;
  pointRegenDelay = 500;
  /** Start with 50 so it can use some abilities, but not all at once */
  points = 50;
  nextPointTime = 0;
  chanceToHoldOntoPoints = 50;
  highestCost = 0;
  boss: Boss | null = null;

  constructor() {
    super();
    SSobj.processing.add(this);
  }

  assignAbilities(L: BossAction[] | null): boolean {
    if (!L) return false;
    this.abilities = L;
    for (const AB of L) if (AB.bossCost > this.highestCost) this.highestCost = AB.bossCost;
    return true;
  }

  spend(cost: number): boolean {
    if (cost > this.points) return false;
    this.points = Math.max(0, this.points - cost);
    return true;
  }

  refund(cost: number) {
    this.points = Math.min(this.points + cost, 100);
  }

  process() {
    if (world.time >= this.nextPointTime) {
      this.nextPointTime = world.time + this.pointRegenDelay;
      this.points = Math.min(100, this.points + 1);
    }
    if (!this.abilities) return;
    this.chanceToHoldOntoPoints = this.highestCost * 0.5;
    // Save the points for a better ability, unless they're at the maximum
    if (this.points !== 100 && prob(this.chanceToHoldOntoPoints)) return;
    if (this.boss?.client) return;
    this.abilities = shuffle(this.abilities);
    for (const AB of this.abilities) if (prob(AB.usageProbability) && AB.trigger()) break;
  }

  override destroy() {
    this.abilities = null;
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** /mob/living/simple_animal/hostile/boss */
export class Boss extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/boss";
  atb: BossActiveTimedBattle | null = null;
  pointRegenDelay = 100;
  /** boss_abilities: the paths of its abilities, made into the abilities themselves on Initialize() */
  bossAbilities: (BossAction | unknown)[] = [];

  override initialize() {
    super.initialize();
    this.atb = new BossActiveTimedBattle();
    this.atb.pointRegenDelay = this.pointRegenDelay;
    this.atb.boss = this;
    const abilities: BossAction[] = [];
    for (const ab of this.bossAbilities) {
      const Ctor = BOSS_ACTIONS.get(pathOf(ab) ?? "");
      if (!Ctor) continue;
      const AB = new Ctor();
      AB.boss = this;
      AB.grant(this);
      abilities.push(AB);
    }
    this.bossAbilities = abilities;
    this.atb.assignAbilities(abilities);
  }

  override destroy() {
    this.atb?.qdel();
    this.atb = null;
    for (const AB of this.bossAbilities as BossAction[]) {
      AB.boss = null;
      AB.remove(this);
      AB.qdel();
    }
    this.bossAbilities = [];
    super.destroy();
  }
}

// ---- the paper wizard ----
const PAPER_WIZARD = "/mob/living/simple_animal/hostile/boss/paper_wizard";
const PAPER_WIZARD_COPY = `${PAPER_WIZARD}/copy`;
const MIMIC_LINE = "My craft defines me, you could even say it IS me!";

/** summoned_minions, a static of the summoning ability: how many stick men the wizards have out, counted down as they die */
let summonedMinions = 0;

/** /mob/living/simple_animal/hostile/boss/paper_wizard: Mjor the Creative */
export class PaperWizard extends Boss {
  override type = PAPER_WIZARD;
  copies: PaperWizardCopy[] = [];

  /** adjustHealth(): hit the real one, and the copies go away */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r > 0) {
      this.minimumDistance = 3;
      this.retreatDistance = 3;
      for (const copy of [...this.copies]) copy.qdel();
    }
    return r;
  }
}

/** /mob/living/simple_animal/hostile/boss/paper_wizard/copy: 'tis a ruse! Hit one and everyone about it pays */
export class PaperWizardCopy extends PaperWizard {
  override type = PAPER_WIZARD_COPY;
  original: PaperWizard | null = null;

  override adjustHealth(amount: number, update = true, forced = false): number {
    if (amount <= 0) return super.adjustHealth(amount, update, forced);
    const original = this.original;
    if (original) {
      original.minimumDistance = 3;
      original.retreatDistance = 3;
      original.copies = original.copies.filter((c) => c !== this);
      for (const c of [...original.copies]) c.qdel();
    }
    const T = this.getTurf();
    if (T) {
      for (const t of world.turfsInRange(T, 5)) {
        for (const L of [...t.contents]) {
          if (!(L instanceof Living) || L === original || L.isType(this.type)) continue;
          L.adjustBruteLoss(50);
        }
      }
    }
    this.qdel();
    return 0;
  }

  /** examine(): I see through your ruse! */
  override examine(user: Mob) {
    const out = super.examine(user);
    this.qdel();
    return out;
  }

  override destroy() {
    if (this.original) this.original.copies = this.original.copies.filter((c) => c !== this);
    super.destroy();
  }
}

/** /datum/action/boss/wizard_summon_minions: three stick men jumping off their pages, up to six out at once */
export class WizardSummonMinions extends BossAction {
  override name = "Summon Minions";
  override iconIcon = "icons/mob/actions/actions_minor_antag";
  override buttonIconState = "art_summon";
  override usageProbability = 40;
  override bossCost = 30;
  override needsTarget = false;
  override sayWhenTriggered = "Rise, my creations! Jump off your pages and into this realm!";

  protected isBossType(boss: Boss) {
    return boss instanceof PaperWizard;
  }

  override trigger(): boolean {
    if (!(summonedMinions <= 6 && super.trigger())) return false;
    const boss = this.boss!;
    const minions = ["/mob/living/simple_animal/hostile/stickman", "/mob/living/simple_animal/hostile/stickman/ranged", "/mob/living/simple_animal/hostile/stickman/dog"];
    const directions = [...CARDINALS];
    for (let i = 0; i < 3; i++) {
      const chosen = pickNTake(minions)!;
      const dir = pickNTake(directions)!;
      world.spawn(chosen, boss.getTurf()?.getStep(dir) ?? null, { summonedByWizard: true });
    }
    summonedMinions += 3;
    return true;
  }
}

/** /datum/action/boss/wizard_mimic: copies of itself around its target, and itself hidden among them */
export class WizardMimic extends BossAction {
  override name = "Craft Mimicry";
  override iconIcon = "icons/mob/actions/actions_minor_antag";
  override buttonIconState = "mimic_summon";
  override usageProbability = 30;
  override bossCost = 40;

  protected isBossType(boss: Boss) {
    return boss instanceof PaperWizard;
  }

  override trigger(): boolean {
    if (!super.trigger()) return false;
    const boss = this.boss as PaperWizard;
    let target: Atom | null = null;
    // The AI's target, or for a player, a random threat
    if (!boss.client) target = boss.target;
    else {
      const threats = boss.possibleThreats();
      if (threats.length) target = pick(threats);
    }
    if (!target) {
      boss.atb?.refund(this.bossCost);
      return true;
    }
    const T = target.getTurf();
    const directions = [...CARDINALS];
    for (let i = 0; i < 3; i++) {
      const C = world.spawn<PaperWizardCopy>(PAPER_WIZARD_COPY, T?.getStep(pickNTake(directions)!) ?? null);
      boss.copies.push(C);
      C.original = boss;
      C.say(MIMIC_LINE);
    }
    boss.say(MIMIC_LINE);
    const dest = T?.getStep(pickNTake(directions)!) ?? null;
    if (dest) boss.forceMove(dest);
    // So it doesn't run away and ruin everything
    boss.minimumDistance = 1;
    boss.retreatDistance = 0;
    return true;
  }
}

/** /obj/effect/temp_visual/paperwiz_dying: the gate that takes the wizard, leaving its paper robe and hat */
export class PaperWizardDying extends TempVisual {
  override type = "/obj/effect/temp_visual/paperwiz_dying";
  override initialize() {
    super.initialize();
    this.visibleMessage("<span class='boldannounce'>The wizard cries out in pain as a gate appears behind him, sucking him in!</span>");
    this.playSound("sound/magic/mandswap.ogg", 50, true, 1);
    this.playSound("sound/hallucinations/wail.ogg", 50, true, 1);
  }
  override destroy() {
    const T = this.getTurf();
    if (T) {
      for (const M of world.mobsInView(T, 7)) world.fx({ kind: "shake", duration: 700 }, M);
      this.playSound("sound/magic/summon_magic.ogg", 50, true, 1);
      world.spawn("/obj/effect/temp_visual/paper_scatter", T);
      world.spawn("/obj/item/clothing/suit/wizrobe/paper", T);
      world.spawn("/obj/item/clothing/head/collectable/paper", T);
    }
    super.destroy();
  }
}

/** The boss abilities by their paths */
const BOSS_ACTIONS = new Map<string, new () => BossAction>([
  ["/datum/action/boss/wizard_summon_minions", WizardSummonMinions],
  ["/datum/action/boss/wizard_mimic", WizardMimic],
]);

// ---- stick men ----
/** /mob/living/simple_animal/hostile/stickman: scattering paper as it comes, and off the wizard's count when it dies */
export class Stickman extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/stickman";
  summonedByWizard = false;
  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/temp_visual/paper_scatter", this);
  }
  override death(gibbed = false) {
    super.death(gibbed);
    if (this.summonedByWizard) summonedMinions--;
  }
}

/** The stick men the wizards have out, for testing the summoning cap */
export function wizardMinionsOut() {
  return summonedMinions;
}

registerType("/mob/living/simple_animal/hostile/boss", Boss);
registerType(PAPER_WIZARD, PaperWizard);
registerType(PAPER_WIZARD_COPY, PaperWizardCopy);
registerType("/obj/effect/temp_visual/paperwiz_dying", PaperWizardDying);
registerType("/mob/living/simple_animal/hostile/stickman", Stickman);

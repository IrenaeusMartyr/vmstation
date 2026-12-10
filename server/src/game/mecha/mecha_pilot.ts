// Mecha pilots (simple_animal/hostile/mecha_pilot.dm): syndicate (or Nanotrasen) mobs that drive a mech, spawning in
// one or stealing an empty, charged, healthy one they can see. Inside, they fire ranged equipment from a distance
// or swing melee equipment (or the mech's fists), reload, smoke out crowds, raise the defence shield or overload the
// legs to run when badly hurt, and climb out when the power or the hull is nearly gone, looking for another mech.
import { dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { HostileAnimal } from "../mobs/simple";
import { pathOf } from "../../engine/typetree";
import { Mecha } from "./mecha";
import { MECHA_MELEE, MECHA_RANGED, type MechEquipment } from "./equipment_base";
import { pick, prob } from "../util";

/** The mechs a pilot will steal, or go after on foot (wanted_objects) */
const COMBAT_MECHA = "/obj/mecha/combat";

/** /mob/living/simple_animal/hostile/syndicate/mecha_pilot */
export class MechaPilot extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/syndicate/mecha_pilot";
  spawnMechaType: unknown = "/obj/mecha/combat/marauder/mauler/loaded";
  /** The pilot's mech */
  mecha: Mecha | null = null;
  /** The charge a mech to steal needs (half a battery) */
  requiredMechaCharge = 7500;
  /** The charge at which the pilot abandons its mech */
  mechaChargeEvacuate = 50;
  /** Enough mobs about to smoke them out */
  threatUseMechaSmoke = 5;
  /** Chance to raise the defence shield when badly damaged */
  defenseModeChance = 35;
  /** Chance to smoke out a crowd */
  smokeChance = 20;
  /** Chance to run away */
  retreatChance = 40;
  override initialize() {
    super.initialize();
    // The no_mech pilots go after combat mechs
    if (this.isType("/mob/living/simple_animal/hostile/syndicate/mecha_pilot/no_mech")) this.wantedObjects = [COMBAT_MECHA];
    const path = pathOf(this.spawnMechaType);
    if (!path) return;
    const M = world.spawn<Atom>(path, this.getTurf());
    if (M instanceof Mecha) this.enterMecha(M);
  }

  /** enter_mecha(): in, set up for ranged or melee by its equipment, lights on */
  enterMecha(M: Mecha | null) {
    if (!M) return false;
    // Target was our mech, so it's dropped
    this.target = null;
    M.aimobEnterMech(this);
    this.targetsFrom = M;
    this.allowMovementOnNonTurfs = true;
    const doRanged = !!this.mecha?.equipment.some((ME) => ME.range & MECHA_RANGED);
    this.minimumDistance = doRanged ? 5 : 1;
    this.ranged = doRanged ? 1 : 0;
    this.wantedObjects = [];
    this.searchObjects = 0;
    // An AI mech is an evil thing, so it isn't hidden in the dark
    if (this.mecha) this.mecha.useAction(this, "lights");
    return true;
  }

  /** exit_mecha(): out, and looking for a new mech; one in sight is worth ignoring every mob for */
  exitMecha(M: Mecha | null) {
    if (!M) return false;
    this.mecha?.aimobExitMech(this);
    this.allowMovementOnNonTurfs = false;
    this.targetsFrom = null;
    // Find a new mech
    this.wantedObjects = [COMBAT_MECHA];
    let searchAggressiveness = 2;
    const C = this.validMechaInRange();
    if (C) {
      this.target = C;
      // We can see a mech? Run for it, ignore mobs!
      searchAggressiveness = 3;
    }
    this.searchObjects = searchAggressiveness;
    this.ranged = 0;
    this.minimumDistance = 1;
    // End any lingering movement loops, to prevent the haunted mech
    M.walk(0);
    return true;
  }

  /** is_valid_mecha(): empty, charged and at least half intact */
  isValidMecha(M: Mecha | null): boolean {
    if (!M || M.occupant) return false;
    if (!M.hasCharge(this.requiredMechaCharge)) return false;
    return M.objIntegrity >= M.maxIntegrity * 0.5;
  }

  /** for(var/obj/mecha/combat/C in range(vision_range, src)) if(is_valid_mecha(C)) */
  private validMechaInRange(): Mecha | null {
    const T = this.getTurf();
    if (!T) return null;
    for (const t of world.turfsInRange(T, this.visionRange)) {
      for (const C of t.contents) if (C instanceof Mecha && C.isType(COMBAT_MECHA) && this.isValidMecha(C)) return C;
    }
    return null;
  }

  /** mecha_face_target(): only turning when it has to, the turn being noisy */
  mechaFaceTarget(A: Atom) {
    if (!this.mecha) return;
    const d = dirTo(this.mecha.x, this.mecha.y, A.x, A.y);
    if (d && this.mecha.dir !== d) this.mecha.mechTurn(d);
  }

  /** mecha_reload() */
  mechaReload() {
    for (const ME of this.mecha?.equipment ?? []) if (ME.needsRearm()) ME.rearm();
  }

  /** get_mecha_equip_by_flag(): the equipment of a range that's ready to use */
  getMechaEquipByFlag(flag = MECHA_RANGED): MechEquipment[] {
    return (this.mecha?.equipment ?? []).filter((ME) => ME.range & flag && ME.actionChecks(ME));
  }

  /** OpenFire(): a random ready ranged weapon or tool, so the first isn't favoured forever */
  override openFire(A: Atom) {
    if (!this.mecha) return super.openFire(A);
    this.mechaReload();
    this.mechaFaceTarget(A);
    const possibleWeapons = this.getMechaEquipByFlag(MECHA_RANGED);
    if (!possibleWeapons.length) return;
    const ME = pick(possibleWeapons);
    void Promise.resolve(ME.action(A)).then((done) => done && ME.startCooldown());
  }

  /** AttackingTarget(): in a mech, melee equipment or else its fists; on foot, a mech is stolen if it can be */
  override attackTarget(t: Atom): boolean {
    if (this.mecha) {
      const possibleWeapons = this.getMechaEquipByFlag(MECHA_MELEE);
      if (possibleWeapons.length) {
        const ME = pick(possibleWeapons);
        this.mechaFaceTarget(t);
        void Promise.resolve(ME.action(t)).then((done) => done && ME.startCooldown());
        return false;
      }
      if (this.mecha.meleeCanHit) {
        this.mechaFaceTarget(t);
        t.mechMeleeAttack(this.mecha);
      }
      return false;
    }
    if (t instanceof Mecha) {
      if (this.isValidMecha(t)) {
        this.enterMecha(t);
        return false;
      }
      if (!this.canAttack(t)) {
        this.target = null;
        return false;
      }
    }
    return t.attackAnimal(this);
  }

  /**
   * handle_automated_action(): on foot, a mech it can steal becomes its target; in one, it ejects when the power or
   * the hull is nearly gone, smokes out crowds, and raises the shield or runs when badly hurt
   */
  override handleAutomatedAction(): unknown {
    if (!super.handleAutomatedAction()) return undefined;
    if (!this.mecha) {
      const C = this.validMechaInRange();
      if (C) {
        // Let's nab it
        this.target = C;
        this.minimumDistance = 1;
        this.ranged = 0;
      }
    }
    const M = this.mecha;
    if (!M) return undefined;
    const threatCount = this.possibleThreats().length;
    // Low charge: eject
    if (!M.hasCharge(this.mechaChargeEvacuate)) {
      this.exitMecha(M);
      return undefined;
    }
    // Too much damage: eject
    if (M.objIntegrity < M.maxIntegrity * 0.1) {
      this.exitMecha(M);
      return undefined;
    }
    // Smoke if there are too many targets
    if (threatCount >= this.threatUseMechaSmoke && prob(this.smokeChance) && M.extraActions.includes("smoke") && M.smoke) M.useAction(this, "smoke");
    // Heavy damage: defence power, or retreat
    if (M.objIntegrity < M.maxIntegrity * 0.25) {
      if (prob(this.defenseModeChance)) {
        if (M.extraActions.includes("defense") && !M.defenseMode) {
          M.legOverloadMode = false;
          this.toggleDefense(M, true);
          // Ten seconds of defence, then off
          M.addTimer(() => this.toggleDefense(M, false), 100);
        }
      } else if (prob(this.retreatChance)) {
        // A speed boost if possible
        if (M.extraActions.includes("overload") && !M.legOverloadMode) {
          M.setLegOverload(true);
          // Ten seconds of speed, then off
          M.addTimer(() => M.setLegOverload(false), 100);
        }
        this.retreatDistance = 50;
        this.addTimer(() => (this.retreatDistance = 0), 100);
      }
    }
    return undefined;
  }

  /**
   * CanAttack(): mechs. In one, never our own nor one whose pilot it wouldn't attack; on foot, one to steal or one
   * with a pilot it would attack. Anything else as any hostile mob would
   */
  override canAttack(theTarget: Atom | null): boolean {
    if (theTarget instanceof Mecha) {
      if (this.mecha) {
        if (theTarget === this.mecha || !this.canAttack(theTarget.occupant)) return false;
      } else return this.isValidMecha(theTarget) || (!!theTarget.occupant && this.canAttack(theTarget.occupant));
    }
    return super.canAttack(theTarget);
  }

  /** EscapeConfinement(): a mech is no confinement */
  override escapeConfinement() {
    if (this.mecha && this.loc === this.mecha) return;
    super.escapeConfinement();
  }

  /** Goto(): in a mech, the mech walks there at its own pace */
  override goto(target: Atom, delay: number, minimumDistance: number) {
    if (this.mecha) this.mecha.walkTo(target, minimumDistance, this.mecha.stepIn);
    else super.goto(target, delay, minimumDistance);
  }

  /** mech_defense_mode/Activate(forced_state) */
  private toggleDefense(M: Mecha, forced: boolean) {
    const durand = M as Mecha & { toggleDefense?(forced: boolean): Promise<void> };
    void durand.toggleDefense?.(forced);
  }

  /** Move(): inside the mech, the mech moves */
  override step(dir: number, ignoreAnchored = false): boolean {
    if (this.mecha && this.loc === this.mecha) return this.mecha.relaymove(this, dir) !== undefined;
    return super.step(dir, ignoreAnchored);
  }

  override death(gibbed = false) {
    if (this.mecha) this.mecha.aimobExitMech(this);
    super.death(gibbed);
  }

  override gib(noBrain = false, noOrgans = false, noBodyparts = false) {
    if (this.mecha) this.mecha.aimobExitMech(this);
    super.gib(noBrain, noOrgans, noBodyparts);
  }
}

registerType("/mob/living/simple_animal/hostile/syndicate/mecha_pilot", MechaPilot);

// Mecha pilots (simple_animal/hostile/mecha_pilot.dm): syndicate (or Nanotrasen) mobs that drive a mech, spawning in
// one or stealing an empty, charged, healthy one they can see. Inside, they fire ranged equipment from a distance
// or swing melee equipment (or the mech's fists), reload, smoke out crowds, raise the defence shield or overload the
// legs to run when badly hurt, and climb out when the power or the hull is nearly gone, looking for another mech.
import { dirTo } from "@vmstation/shared";
import type { Atom } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { deltimer, TimerFlag, type TimerId } from "../../engine/datum";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Mecha } from "./mecha";
import { MECHA_MELEE, MECHA_RANGED, type MechEquipment } from "./equipment_base";
import { pick, prob } from "../util";

/** The mechs a pilot will steal, or go after on foot (wanted_objects) */
const COMBAT_MECHA = "/obj/mecha/combat";

/** search_objects: what the pilot looks for besides mechs */
const enum SearchObjects {
  /** Mobs and mechs alike */
  Mobs = 0,
  /** Mechs, ignoring mobs until hurt */
  UntilHurt = 2,
  /** Only mechs, even when attacked */
  Only = 3,
}

/** Deciseconds after being hurt before ignoring mobs again (search_objects_regain_time) */
const SEARCH_OBJECTS_REGAIN_TIME = 30;

const typePath = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));
const dist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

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
  searchObjects: SearchObjects = SearchObjects.Mobs;
  /** initial(search_objects), regained a while after being hurt */
  private initialSearchObjects: SearchObjects = SearchObjects.Mobs;
  private searchObjectsTimer: TimerId | null = null;
  /** The mech it's going for on foot, to steal or to beat on (the original's target, when that's a mech) */
  mechTarget: Mecha | null = null;

  override initialize() {
    super.initialize();
    this.initialSearchObjects = this.searchObjects;
    const path = typePath(this.spawnMechaType);
    if (!path) return;
    const M = world.spawn<Atom>(path, this.getTurf());
    if (M instanceof Mecha) this.enterMecha(M);
  }

  /** enter_mecha(): in, set up for ranged or melee by its equipment, lights on */
  enterMecha(M: Mecha | null) {
    if (!M) return false;
    // The target was the mech, so it's dropped
    this.target = null;
    this.mechTarget = null;
    M.aimobEnterMech(this);
    this.targetsFrom = M;
    const doRanged = !!this.mecha?.equipment.some((ME) => ME.range & MECHA_RANGED);
    this.minimumDistance = doRanged ? 5 : 1;
    this.ranged = doRanged ? 1 : 0;
    this.searchObjects = SearchObjects.Mobs;
    // An AI mech is an evil thing, so it isn't hidden in the dark
    if (this.mecha) this.mecha.useAction(this, "lights");
    return true;
  }

  /** exit_mecha(): out, and looking for a new mech; one in sight is worth ignoring every mob for */
  exitMecha(M: Mecha | null) {
    if (!M) return false;
    this.mecha?.aimobExitMech(this);
    this.targetsFrom = null;
    let searchAggressiveness = SearchObjects.UntilHurt;
    const C = this.visibleValidMecha();
    if (C) {
      this.target = null;
      this.mechTarget = C;
      searchAggressiveness = SearchObjects.Only;
    }
    this.searchObjects = searchAggressiveness;
    this.ranged = 0;
    this.minimumDistance = 1;
    return true;
  }

  /** is_valid_mecha(): empty, charged and at least half intact */
  isValidMecha(M: Mecha | null): boolean {
    if (!M || M.occupant) return false;
    if (!M.hasCharge(this.requiredMechaCharge)) return false;
    return M.objIntegrity >= M.maxIntegrity * 0.5;
  }

  /** for(var/obj/mecha/combat/C in range(vision_range, src)) if(is_valid_mecha(C)) */
  private visibleValidMecha(): Mecha | null {
    const T = this.getTurf();
    if (!T) return null;
    for (const t of world.turfsInRange(T, this.visionRange)) {
      for (const C of t.contents) if (C instanceof Mecha && C.isType(COMBAT_MECHA) && this.isValidMecha(C)) return C;
    }
    return null;
  }

  /** The mechs in ListTargets() it could go after, nearest first */
  private attackableMechs(): Mecha[] {
    const T = this.getTurf();
    if (!T) return [];
    const out: Mecha[] = [];
    for (const t of world.turfsInRange(T, this.visionRange)) {
      if (t !== T && !world.lineOfSight(T, t)) continue;
      for (const C of t.contents) if (C instanceof Mecha && C !== this.mecha && this.canAttack(C)) out.push(C);
    }
    return out.sort((a, b) => dist(this, a) - dist(this, b));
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

  /** A target in a mech is fought through the mech */
  private aimAt(t: Atom): Atom {
    return t.loc instanceof Mecha && t.loc !== this.mecha ? t.loc : t;
  }

  /** OpenFire(): a random ready ranged weapon or tool, so the first isn't favoured forever */
  override openFire(A: Atom) {
    if (!this.mecha) return super.openFire(A);
    const aim = this.aimAt(A);
    this.mechaReload();
    this.mechaFaceTarget(aim);
    const possibleWeapons = this.getMechaEquipByFlag(MECHA_RANGED);
    if (!possibleWeapons.length) return;
    const ME = pick(possibleWeapons);
    void Promise.resolve(ME.action(aim)).then((done) => done && ME.startCooldown());
  }

  /** AttackingTarget(): melee equipment, else the mech's fists */
  override attackTarget(t: Living) {
    if (!this.mecha) return super.attackTarget(t);
    const aim = this.aimAt(t);
    const possibleWeapons = this.getMechaEquipByFlag(MECHA_MELEE);
    if (possibleWeapons.length) {
      const ME = pick(possibleWeapons);
      this.mechaFaceTarget(aim);
      void Promise.resolve(ME.action(aim)).then((done) => done && ME.startCooldown());
      return;
    }
    if (this.mecha.meleeCanHit) {
      this.mechaFaceTarget(aim);
      this.mecha.mechMeleeAttack(aim);
    }
  }

  /** AttackingTarget() on foot at a mech: in, if it can be stolen; otherwise it gets hit */
  private attackMecha(M: Mecha) {
    if (this.isValidMecha(M)) {
      this.enterMecha(M);
      return;
    }
    if (!this.canAttack(M)) {
      this.mechTarget = null;
      return;
    }
    if (Date.now() - this.lastAttack < 1000) return;
    this.lastAttack = Date.now();
    M.attackAnimal(this);
  }

  /**
   * CanAttack(): mechs. In one, not our own nor an empty one or one whose pilot is spared; on foot, one to steal or
   * one with a target in it. Mobs are ignored while it's searching for mechs alone
   */
  override canAttack(theTarget: Atom | null): boolean {
    if (!theTarget || theTarget === this) return false;
    if (theTarget instanceof Mecha) {
      if (!this.mecha) return this.isValidMecha(theTarget) || (!!theTarget.occupant && this.canAttack(theTarget.occupant));
      if (theTarget === this.mecha || !this.canAttack(theTarget.occupant)) return false;
      return this.searchObjects < SearchObjects.UntilHurt || theTarget.isType(COMBAT_MECHA);
    }
    if (this.searchObjects >= SearchObjects.UntilHurt) return false;
    return super.canAttack(theTarget);
  }

  /** PossibleThreats(): the mobs in sight and the mechs it could go after */
  possibleThreats(): Atom[] {
    const mobs = world.mobsInView(this.targetsFrom ?? this, this.visionRange).filter((m): m is Living => m instanceof Living && m !== this && !!m.loc?.isTurf() && m.stat !== Stat.Dead && !(m instanceof SimpleAnimal && m.faction.some((f) => this.faction.includes(f))) && this.canAttack(m));
    return [...mobs, ...this.attackableMechs()];
  }

  /** adjustHealth(): hurt, it stops ignoring mobs for a while, unless it only ever wants mechs */
  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (!this.client && this.stat === Stat.Conscious && this.searchObjects < SearchObjects.Only && r > 0 && this.searchObjects) {
      // More concerned with fight or flight than the mech it was looking at
      this.mechTarget = null;
      this.loseSearchObjects();
    }
    return r;
  }

  /** LoseSearchObjects() */
  loseSearchObjects() {
    this.searchObjects = SearchObjects.Mobs;
    deltimer(this.searchObjectsTimer);
    this.searchObjectsTimer = this.addTimer(() => (this.searchObjects = this.initialSearchObjects), SEARCH_OBJECTS_REGAIN_TIME, TimerFlag.Stoppable);
  }

  /** handle_automated_action(): steal a mech on foot; in one, eject when spent, smoke crowds, shield or run when hurt */
  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious || this.incapacitated()) return;
    if (!this.mecha) return this.onFoot();
    const M = this.mecha;
    super.aiTick();
    if (this.mecha !== M) return;
    const threatCount = this.possibleThreats().length;
    // Low charge, or too much damage: eject
    if (!M.hasCharge(this.mechaChargeEvacuate) || M.objIntegrity < M.maxIntegrity * 0.1) {
      this.exitMecha(M);
      return;
    }
    // Too many targets: smoke
    if (threatCount >= this.threatUseMechaSmoke && prob(this.smokeChance) && M.extraActions.includes("smoke") && M.smoke) M.useAction(this, "smoke");
    // Heavy damage: defence mode, or retreat
    if (M.objIntegrity < M.maxIntegrity * 0.25) {
      if (prob(this.defenseModeChance)) {
        if (M.extraActions.includes("defense") && !M.defenseMode) {
          M.legOverloadMode = false;
          this.toggleDefense(M, true);
          // Ten seconds of defence, then off
          M.addTimer(() => this.toggleDefense(M, false), 100);
        }
      } else if (prob(this.retreatChance)) {
        // A speed boost if it has one, for ten seconds
        if (M.extraActions.includes("overload") && !M.legOverloadMode) {
          M.setLegOverload(true);
          M.addTimer(() => M.setLegOverload(false), 100);
        }
        this.retreatDistance = 50;
        this.addTimer(() => (this.retreatDistance = 0), 100);
      }
    }
  }

  /** On foot: a mech it can steal comes before everything; else the nearest mech or mob it can go after */
  private onFoot() {
    const C = this.visibleValidMecha();
    if (C) {
      // Let's nab it
      this.mechTarget = C;
      this.target = null;
      this.minimumDistance = 1;
      this.ranged = 0;
    }
    const MT = this.mechTarget;
    if (MT && (MT.destroyed || MT.z !== this.z || dist(this, MT) > this.visionRange || !this.canAttack(MT))) this.mechTarget = null;
    if (!this.mechTarget && !this.target) {
      const mech = this.attackableMechs()[0];
      const mob = this.findTarget();
      if (mech && (!mob || dist(this, mech) <= dist(this, mob))) this.mechTarget = mech;
    }
    if (!this.mechTarget) return super.aiTick();
    this.goForMecha(this.mechTarget);
  }

  /** Walking to the mech it wants, and stealing or hitting it once beside it */
  private goForMecha(C: Mecha) {
    if (world.adjacent(this, C)) return this.attackMecha(C);
    if (world.time < this.nextMoveAt) return;
    this.nextMoveAt = world.time + this.moveToDelay;
    this.glideMs = 150;
    this.step(dirTo(this.x, this.y, C.x, C.y));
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

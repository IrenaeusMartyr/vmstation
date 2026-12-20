// Exosuit mining and work tools: mining_tools.dm (the drill, diamond drill and mining scanner, and the turfs' drill_act)
// and work_tools.dm (the hydraulic and kill clamps, the extinguisher, the mounted RCD and the MK-II conversion kit).
import { dirTo, turnDir } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { logCombat } from "../../log";
import { addButchering, getButchering } from "../components/butchering";
import { Living } from "../mobs/living";
import type { Carbon } from "../mobs/human";
import { getBodypart, ranZone, BODY_ZONE_CHEST } from "../mobs/bodyparts";
import { Space, Floor, AsteroidFloor, Wall, RWall, Mineral } from "../turfs/turfs";
import { mineralScanPulse } from "../items/scanners";
import { WaterParticle, stepTowards } from "../items/gear";
import { Reagents } from "../reagents/holder";
import { pick, prob } from "../util";
import { href } from "../browse";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import { Mecha } from "./mecha";
import type { Ripley } from "./ripley";
import type { MechAmmo } from "./weapons";

const DRILL_BASIC = 1;
const DRILL_HARDENED = 2;
/** UNACIDABLE */
const UNACIDABLE = 1 << 4;

const sleep = (ms: number) => new Promise<void>((r) => globalProc.addTimer(r, ms));
const getDist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** /obj/item/mecha_parts/mecha_equipment/drill */
export class MechDrill extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/drill";
  drillDelay = 700;
  drillLevel = DRILL_BASIC;

  override initialize() {
    super.initialize();
    addButchering(this, 5000, 100, 0, null, true);
  }

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    if (target instanceof Space) return undefined;
    if (target instanceof Obj && target.resistanceFlags & UNACIDABLE) return undefined;
    const c = this.chassis!;
    target.visibleMessage(`<span class='warning'>${e(c.name)} starts to drill ${e(target.name)}.</span>`, `<span class='userdanger'>${e(c.name)} starts to drill ${e(target.name)}...</span>`, "<span class='italics'>You hear drilling.</span>");
    if (await this.doAfterCooldown(target)) {
      this.setReadyState(0);
      this.logMessage(`Started drilling ${target.name}`);
      if (target.isTurf()) {
        await drillAct(target as Turf, this);
        this.setReadyState(1);
        return undefined;
      }
      while (await this.doAfterMecha(target, this.drillDelay)) {
        if (target instanceof Living) {
          this.drillMob(target, this.chassis!.occupant!);
          this.playSound("sound/weapons/drill.ogg", 40, true);
        } else if (target instanceof Obj) {
          target.takeDamage(15, "brute", null, false, dirTo(this.chassis!.x, this.chassis!.y, target.x, target.y));
          this.playSound("sound/weapons/drill.ogg", 40, true);
        } else {
          this.setReadyState(1);
          return undefined;
        }
      }
      this.setReadyState(1);
    }
    return undefined;
  }

  /** move_ores(): `locate(clamp) in chassis.equipment && istype(chassis, ripley)` looks in the && of the two, a number, and finds nothing */
  moveOres() {}

  override canAttach(M: Mecha): boolean {
    if (super.canAttach(M)) {
      if (M.isType("/obj/mecha/working") || M.isType("/obj/mecha/combat")) return true;
    }
    return false;
  }

  override attach(M: Mecha) {
    super.attach(M);
    getButchering(this)!.butcheringEnabled = true;
  }

  override detach(moveto: Atom | null = null) {
    super.detach(moveto);
    getButchering(this)!.butcheringEnabled = false;
  }

  /** drill_mob() */
  drillMob(target: Living, user: Mob) {
    const c = this.chassis!;
    target.visibleMessage(`<span class='danger'>${e(c.name)} is drilling ${e(target.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(c.name)} is drilling you with ${e(this.name)}!</span>`);
    logCombat(user, target, "drilled", this.name, `(INTENT: ${String(user.intent).toUpperCase()}) (DAMTYPE: ${this.damtype.toUpperCase()})`);
    if (target.stat === Stat.Dead && target.getBruteLoss() >= 200) {
      logCombat(user, target, "gibbed", this.name);
      const lazyLen = (L: Record<string, number> | null | undefined) => !!L && Object.keys(L).length > 0;
      if (lazyLen(target.butcherResults) || lazyLen(target.guaranteedButcherResults)) getButchering(this)!.butcher(c, target);
      else target.gib();
    } else {
      // drill makes a hole
      const targetPart = (target as Carbon).bodyparts ? getBodypart(target as Carbon, ranZone(BODY_ZONE_CHEST)) : null;
      target.applyDamage(10, "brute", BODY_ZONE_CHEST, target.runArmorCheck(targetPart?.bodyZone ?? null, "melee"));
      // blood splatters
      const splatterDir = dirTo(c.x, c.y, target.x, target.y);
      if (target.isType("/mob/living/carbon/alien")) world.spawn("/obj/effect/temp_visual/dir_setting/bloodsplatter/xenosplatter", target.dropLocation(), { dir: splatterDir });
      else world.spawn("/obj/effect/temp_visual/dir_setting/bloodsplatter", target.dropLocation(), { dir: splatterDir });
      // organs go everywhere
      if (targetPart && prob(10 * this.drillLevel)) targetPart.dismember("brute");
    }
  }
}

/** drill_act(): what each turf does when drilled */
async function drillAct(T: Turf, drill: MechDrill) {
  if (T instanceof RWall) {
    if (drill.drillLevel >= DRILL_HARDENED) {
      if (await drill.doAfterMecha(T, 120 / drill.drillLevel)) {
        drill.logMessage(`Drilled through ${T.name}`);
        T.dismantleWall(true, false);
      }
    } else drill.occupantMessage(`<span class='danger'>${e(T.name)} is too durable to drill through.</span>`);
  } else if (T instanceof Wall) {
    if (await drill.doAfterMecha(T, 60 / drill.drillLevel)) {
      drill.logMessage(`Drilled through ${T.name}`);
      T.dismantleWall(true, false);
    }
  } else if (T instanceof Mineral) {
    const c = drill.chassis!;
    for (const M of world.inRange(c, 1)) {
      if (M instanceof Mineral && dirTo(c.x, c.y, M.x, M.y) & c.dir) M.getsDrilled();
    }
    drill.logMessage(`Drilled through ${T.name}`);
    drill.moveOres();
  } else if (T instanceof AsteroidFloor) {
    const c = drill.chassis!;
    for (const M of world.inRange(c, 1)) {
      if (M instanceof AsteroidFloor && dirTo(c.x, c.y, M.x, M.y) & c.dir && !M.dug) M.getDug();
    }
    drill.logMessage(`Drilled through ${T.name}`);
    drill.moveOres();
  }
}

/** /obj/item/mecha_parts/mecha_equipment/mining_scanner */
export class MechMiningScanner extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/mining_scanner";
  scanningTime = 0;

  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
  }

  process(): unknown {
    if (!this.loc) {
      this.qdel();
      return PROCESS_KILL;
    }
    if (this.loc.isType("/obj/mecha/working") && this.scanningTime <= world.time) {
      const mecha = this.loc as Mecha;
      if (!mecha.occupant) return undefined;
      this.scanningTime = world.time + this.equipCooldown;
      const T = this.getTurf();
      if (T) mineralScanPulse(T);
    }
    return undefined;
  }

  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
}

// ---- work tools ----

/** /obj/item/mecha_parts/mecha_equipment/hydraulic_clamp */
export class MechClamp extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp";
  damForce = 20;
  cargoHolder: Ripley | null = null;

  override canAttach(M: Mecha): boolean {
    if (super.canAttach(M)) {
      if (M.isType("/obj/mecha/working/ripley")) return true;
    }
    return false;
  }

  override attach(M: Mecha) {
    super.attach(M);
    this.cargoHolder = M as Ripley;
  }

  override detach(moveto: Atom | null = null) {
    super.detach(moveto);
    this.cargoHolder = null;
  }

  /** The loading of an obj into the cargo hold, the same for both clamps */
  protected async loadObj(O: Obj, target: Atom) {
    const holder = this.cargoHolder!;
    const c = this.chassis!;
    if (!O.anchored) {
      if (holder.cargo.length < holder.cargoCapacity) {
        c.visibleMessage(`${e(c.name)} lifts ${e(target.name)} and starts to load it into cargo compartment.`);
        O.anchored = true;
        if (await this.doAfterCooldown(target)) {
          holder.cargo.push(O);
          O.forceMove(this.chassis);
          O.anchored = false;
          this.occupantMessage(`<span class='notice'>${e(target.name)} successfully loaded.</span>`);
          this.logMessage(`Loaded ${O.name}. Cargo compartment capacity: ${holder.cargoCapacity - holder.cargo.length}`);
        } else O.anchored = !!initial<boolean>(O.type, "anchored");
      } else this.occupantMessage("<span class='warning'>Not enough room in cargo compartment!</span>");
    } else this.occupantMessage(`<span class='warning'>${e(target.name)} is firmly secured!</span>`);
  }

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    if (!this.cargoHolder) return undefined;
    const c = this.chassis!;
    if (target instanceof Mecha) {
      const M = target;
      let haveAmmo = false;
      for (const box of this.cargoHolder.cargo) {
        if (box.isType("/obj/item/mecha_ammo") && (box as MechAmmo).rounds) {
          haveAmmo = true;
          if (M.ammoResupply(box as MechAmmo, c.occupant!, true)) return undefined;
        }
      }
      if (haveAmmo) c.occupant?.toChat(`No further supplies can be provided to ${e(M.name)}.`);
      else c.occupant?.toChat("No providable supplies found in cargo hold");
      return undefined;
    }
    if (target instanceof Obj) {
      const O = target;
      if (O.isType("/obj/machinery/door/firedoor") || O.isType("/obj/machinery/door/airlock")) {
        await (O as Obj & { tryToCrowbar(I: unknown, user: Mob): unknown }).tryToCrowbar(this, c.occupant!);
        return undefined;
      }
      await this.loadObj(O, target);
    } else if (target instanceof Living) {
      const M = target;
      if (M.stat === Stat.Dead) return undefined;
      const user = c.occupant!;
      if (user.intent === Intent.Harm) {
        M.takeOverallDamage(this.damForce);
        M.adjustOxyLoss(Math.floor(this.damForce / 2));
        M.updateHealth();
        target.visibleMessage(`<span class='danger'>${e(c.name)} squeezes ${e(target.name)}!</span>`, `<span class='userdanger'>${e(c.name)} squeezes you!</span>`, "<span class='italics'>You hear something crack.</span>");
        logCombat(user, M, "attacked", this.name, `(INTENT: ${String(user.intent).toUpperCase()}) (DAMTYPE: ${this.damtype.toUpperCase()})`);
      } else {
        M.stepAway(c);
        this.occupantMessage(`You push ${e(target.name)} out of the way.`);
        c.visibleMessage(`${e(c.name)} pushes ${e(target.name)} out of the way.`);
      }
      return 1;
    }
    return undefined;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill: this is pretty much just for the death-ripley */
export class MechKillClamp extends MechClamp {
  override type = "/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill";
  realClamp = false;

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    if (!this.cargoHolder) return undefined;
    const c = this.chassis!;
    if (target instanceof Obj) await this.loadObj(target, target);
    else if (target instanceof Living) {
      const M = target;
      if (M.stat === Stat.Dead) return undefined;
      const user = c.occupant!;
      if (user.intent === Intent.Harm) {
        if (this.realClamp) {
          M.takeOverallDamage(this.damForce);
          M.adjustOxyLoss(Math.floor(this.damForce / 2));
          M.updateHealth();
          target.visibleMessage(`<span class='danger'>${e(c.name)} destroys ${e(target.name)} in an unholy fury!</span>`, `<span class='userdanger'>${e(c.name)} destroys you in an unholy fury!</span>`);
          logCombat(user, M, "attacked", this.name, `(INTENT: ${String(user.intent).toUpperCase()}) (DAMTYPE: ${this.damtype.toUpperCase()})`);
        } else target.visibleMessage(`<span class='danger'>${e(c.name)} destroys ${e(target.name)} in an unholy fury!</span>`, `<span class='userdanger'>${e(c.name)} destroys you in an unholy fury!</span>`);
      } else if (user.intent === Intent.Disarm) {
        if (this.realClamp) {
          // anything living is taken for a carbon
          const C = target as Carbon;
          let playSound = false;
          let limbsGone = "";
          let affected = getBodypart(C, "l_arm");
          if (affected) {
            affected.dismember(this.damtype);
            playSound = true;
            limbsGone = `, ${affected.name}`;
          }
          affected = getBodypart(C, "r_arm");
          if (affected) {
            affected.dismember(this.damtype);
            playSound = true;
            limbsGone = `${limbsGone}, ${affected.name}`;
          }
          if (playSound) {
            this.playSound(this.damtype === "fire" ? "sound/weapons/sear.ogg" : pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-03.ogg"]), 80, true);
            target.visibleMessage(`<span class='danger'>${e(c.name)} rips ${e(target.name)}'s arms off!</span>`, `<span class='userdanger'>${e(c.name)} rips your arms off!</span>`);
            logCombat(user, M, `dismembered of${limbsGone},`, this.name, `(INTENT: ${String(user.intent).toUpperCase()}) (DAMTYPE: ${this.damtype.toUpperCase()})`);
          }
        } else target.visibleMessage(`<span class='danger'>${e(c.name)} rips ${e(target.name)}'s arms off!</span>`, `<span class='userdanger'>${e(c.name)} rips your arms off!</span>`);
      } else {
        M.stepAway(c);
        target.visibleMessage(`<span class='danger'>${e(c.name)} tosses ${e(target.name)} like a piece of paper!</span>`, `<span class='userdanger'>${e(c.name)} tosses you like a piece of paper!</span>`);
      }
      return 1;
    }
    return undefined;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/extinguisher */
export class MechExtinguisher extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/extinguisher";
  override range = MECHA_MELEE | MECHA_RANGED;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(1000, this);
    this.reagents.add("/datum/reagent/water", 1000);
  }

  /** action(): copypasted from extinguisher */
  override action(target: Atom): unknown {
    const c = this.chassis;
    if (!this.actionChecks(target) || getDist(c!, target) > 3) return undefined;
    if (target.isType("/obj/structure/reagent_dispensers/watertank") && getDist(c!, target) <= 1) {
      (target as Atom & { reagents: Reagents }).reagents.transferTo(this.reagents, 1000);
      this.occupantMessage("<span class='notice'>Extinguisher refilled.</span>");
      c!.playSound("sound/effects/refill.ogg", 50, true, -6);
    } else {
      if (this.reagents.total > 0) {
        c!.playSound("sound/effects/extinguish.ogg", 75, true, -3);
        const direction = dirTo(c!.x, c!.y, target.x, target.y);
        const T = target.getTurf()!;
        const T1 = T.getStep(turnDir(direction, 90));
        const T2 = T.getStep(turnDir(direction, -90));
        const theTargets = [T, T1, T2];
        void this.spray(c!, theTargets);
      }
      return 1;
    }
    return undefined;
  }

  /** the spawn(0) of five particles, one after another */
  private async spray(c: Mecha, theTargets: (Turf | null)[]) {
    for (let a = 0; a < 5; a++) {
      const W = world.spawn<WaterParticle>("/obj/effect/particle_effect/water", c.getTurf());
      if (!W) return;
      const myTarget = pick(theTargets);
      const R = new Reagents(5, W);
      W.reagents = R;
      this.reagents.transferTo(R, 1, 1, true, false, null, true, false, c.occupant);
      for (let b = 0; b < 4; b++) {
        if (W.destroyed) return;
        if (myTarget) stepTowards(W, myTarget);
        if (W.destroyed) return;
        const WTurf = W.getTurf();
        if (WTurf) {
          W.reagents.reaction(WTurf);
          for (const atm of [...WTurf.contents]) W.reagents.reaction(atm);
        }
        if (W.loc === myTarget) break;
        await sleep(200);
      }
    }
  }

  override getEquipInfo(): string | null {
    return `${super.getEquipInfo()} [${this.reagents.total}]`;
  }

  override canAttach(M: Mecha): boolean {
    if (super.canAttach(M)) {
      if (M.isType("/obj/mecha/working")) return true;
    }
    return false;
  }
}

/** GLOB.rcd_list */
export const rcdList = new Set<Atom>();

/** /obj/item/mecha_parts/mecha_equipment/rcd */
export class MechRCD extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/rcd";
  override range = MECHA_MELEE | MECHA_RANGED;
  /** 0 - deconstruct, 1 - wall or floor, 2 - airlock. */
  mode = 0;

  override initialize() {
    super.initialize();
    rcdList.add(this);
  }

  override destroy() {
    rcdList.delete(this);
    super.destroy();
  }

  override async action(target: Atom): Promise<unknown> {
    // >implying these are ever made -Sieve
    if (target.isType("/turf/open/space/transit")) return undefined;
    if (!target.isTurf() && !target.isType("/obj/machinery/door/airlock")) target = target.getTurf()!;
    const c = this.chassis;
    if (!this.actionChecks(target) || getDist(c!, target) > 3) return undefined;
    c!.playSound("sound/machines/click.ogg", 50, true);
    switch (this.mode) {
      case 0:
        if (target instanceof Wall) {
          this.occupantMessage(`Deconstructing ${e(target.name)}...`);
          if (await this.doAfterCooldown(target)) {
            this.chassis!.sparkSystem.start();
            target.scrapeAway();
            target.playSound("sound/items/deconstruct.ogg", 50, true);
          }
        } else if (target instanceof Floor) {
          this.occupantMessage(`Deconstructing ${e(target.name)}...`);
          if (await this.doAfterCooldown(target)) {
            this.chassis!.sparkSystem.start();
            target.scrapeAway();
            target.playSound("sound/items/deconstruct.ogg", 50, true);
          }
        } else if (target.isType("/obj/machinery/door/airlock")) {
          this.occupantMessage(`Deconstructing ${e(target.name)}...`);
          if (await this.doAfterCooldown(target)) {
            this.chassis!.sparkSystem.start();
            target.qdel();
            target.playSound("sound/items/deconstruct.ogg", 50, true);
          }
        }
        break;
      case 1:
        if (target instanceof Space) {
          this.occupantMessage("Building Floor...");
          if (await this.doAfterCooldown(target)) {
            target.placeOnTop("/turf/open/floor/plating");
            target.playSound("sound/items/deconstruct.ogg", 50, true);
            this.chassis!.sparkSystem.start();
          }
        } else if (target instanceof Floor) {
          this.occupantMessage("Building Wall...");
          if (await this.doAfterCooldown(target)) {
            target.placeOnTop("/turf/closed/wall");
            target.playSound("sound/items/deconstruct.ogg", 50, true);
            this.chassis!.sparkSystem.start();
          }
        }
        break;
      case 2:
        if (target instanceof Floor) {
          this.occupantMessage("Building Airlock...");
          if (await this.doAfterCooldown(target)) {
            this.chassis!.sparkSystem.start();
            const T = world.spawn<Atom & { autoclose: boolean }>("/obj/machinery/door/airlock", target);
            T.autoclose = true;
            target.playSound("sound/items/deconstruct.ogg", 50, true);
            target.playSound("sound/effects/sparks2.ogg", 50, true);
          }
        }
        break;
    }
    return undefined;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.mode !== undefined) {
      this.mode = Number(hrefList.mode);
      const base = initial<number>(this.type, "energyDrain") ?? 250;
      switch (this.mode) {
        case 0:
          this.occupantMessage("Switched RCD to Deconstruct.");
          this.energyDrain = base;
          break;
        case 1:
          this.occupantMessage("Switched RCD to Construct.");
          this.energyDrain = 2 * base;
          break;
        case 2:
          this.occupantMessage("Switched RCD to Construct Airlock.");
          this.energyDrain = 2 * base;
          break;
      }
    }
    return undefined;
  }

  override getEquipInfo(): string | null {
    return `${super.getEquipInfo()} [<a ${href(this, { mode: 0 })}>D</a>|<a ${href(this, { mode: 1 })}>C</a>|<a ${href(this, { mode: 2 })}>A</a>]`;
  }
}

/** /obj/item/mecha_parts/mecha_equipment/ripleyupgrade */
export class RipleyUpgrade extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/ripleyupgrade";

  override canAttach(M: Mecha): boolean {
    const say = (s: string) => (this.loc as Mob | null)?.toChat?.(s);
    if (M.type !== "/obj/mecha/working/ripley") {
      say("<span class='warning'>This conversion kit can only be applied to APLU MK-I models.</span>");
      return false;
    }
    if ((M as Ripley).cargo.length) {
      say(`<span class='warning'>${e(M.name)}'s cargo hold must be empty before this conversion kit can be applied.</span>`);
      return false;
    }
    // non-removable upgrade, so lets make sure the pilot or owner has their say.
    if (!M.maintAccess) {
      say(`<span class='warning'>${e(M.name)} must have maintenance protocols active in order to allow this conversion kit.</span>`);
      return false;
    }
    // We're actualy making a new mech and swapping things over, it might get weird if players are involved
    if (M.occupant) {
      say(`<span class='warning'>${e(M.name)} must be unoccupied before this conversion kit can be applied.</span>`);
      return false;
    }
    return true;
  }

  /** attach(): a new MK-II takes the old one's place; the kit itself goes nowhere */
  override attach(M: Mecha) {
    const N = world.spawn<Mecha>("/obj/mecha/working/ripley/mkii", M.getTurf());
    if (!N) return;
    N.cell?.qdel();
    N.cell = null;
    if (M.cell) {
      N.cell = M.cell;
      M.cell.forceMove(N);
      M.cell = null;
    }
    // For the scanning module
    N.stepEnergyDrain = M.stepEnergyDrain;
    // for the capacitor
    N.armor = { ...N.armor, energy: M.armor?.energy ?? 0 };
    for (const E of [...M.contents]) {
      // why is the bay not just a variable change who did this
      if (E.isType("/obj/item/mecha_parts/concealed_weapon_bay")) (E as Movable).forceMove(N);
    }
    // Move the equipment over...
    for (const E of [...M.equipment]) {
      E.detach();
      E.attach(N);
      const at = M.equipment.indexOf(E);
      if (at >= 0) M.equipment.splice(at, 1);
    }
    N.dnaLock = M.dnaLock;
    N.maintAccess = M.maintAccess;
    N.strafe = M.strafe;
    // This is not a repair tool
    N.objIntegrity = M.objIntegrity;
    if (M.name !== "APLU MK-I \"Ripley\"") N.name = M.name;
    M.wreckage = null;
    M.qdel();
    N.getTurf()?.playSound("sound/items/ratchet.ogg", 50, true);
  }
}

registerType("/obj/item/mecha_parts/mecha_equipment/drill", MechDrill);
registerType("/obj/item/mecha_parts/mecha_equipment/mining_scanner", MechMiningScanner);
registerType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp", MechClamp);
registerType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill", MechKillClamp);
registerType("/obj/item/mecha_parts/mecha_equipment/extinguisher", MechExtinguisher);
registerType("/obj/item/mecha_parts/mecha_equipment/rcd", MechRCD);
registerType("/obj/item/mecha_parts/mecha_equipment/ripleyupgrade", RipleyUpgrade);

// Exosuit mining and work tools (mecha/equipment/tools/mining_tools.dm, work_tools.dm):
//  - drills (and the diamond drill) bore through rock and walls (reinforced ones need diamond), dig sand, and grind
//    whoever they're held against, gibbing or butchering the dead; a ripley with a clamp scoops up the ore
//  - the mining scanner pulses for ore every second and a half
//  - the hydraulic clamp loads crates into a ripley's hold, prises doors, hands a mech ammo from the hold, and
//    squeezes people on harm intent (the deathsquad's kill clamp tears arms off)
//  - the extinguisher sprays water three tiles out and refills from a water tank
//  - the mounted RCD deconstructs, builds floors and walls, or builds airlocks
//  - the APLU MK-II conversion kit rebuilds a Ripley as a MK-II
import { getButchering } from "../components/butchering";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent, Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { dirTo } from "@vmstation/shared";
import { Obj } from "../../engine/obj";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { Wall, RWall, Mineral, Space, Floor, AsteroidFloor } from "../turfs/turfs";
import { mineralScanPulse } from "../items/scanners";
import { dismember } from "../mobs/limbs";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { SSobj } from "../../controllers/subsystems";
import { log, LogCategory } from "../../log";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import { Mecha } from "./mecha";
import { ammoResupply, MechAmmo } from "./weapons";
import { pick, prob } from "../util";

const e = escapeHtml;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const DRILL_BASIC = 1;
const DRILL_HARDENED = 2;

export class MechDrill extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/drill";
  drillDelay = 7;
  drillLevel = DRILL_BASIC;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.drillDelay = Number(v.drillDelay ?? 7);
    this.drillLevel = Number(v.drillLevel ?? DRILL_BASIC);
  }
  override canAttach(m: Mecha) {
    return super.canAttach(m) && (m.isType("/obj/mecha/working") || m.isType("/obj/mecha/combat"));
  }
  override attach(m: Mecha) {
    super.attach(m);
    const butchering = getButchering(this);
    if (butchering) butchering.butcheringEnabled = true;
  }
  override detach(to?: Atom | null) {
    super.detach(to);
    const butchering = getButchering(this);
    if (butchering) butchering.butcheringEnabled = false;
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target) || target instanceof Space) return false;
    if (target instanceof Obj && target.resistanceFlags & (1 << 4)) return false; // UNACIDABLE
    target.visibleMessage(`<span class='warning'>${e(c.name)} starts to drill ${e(target.name)}.</span>`);
    if (!(await this.doAfterCooldown(target))) return false;
    this.setReady(false);
    if (target.isTurf()) {
      await this.drillTurf(target);
      this.setReady(true);
      return false;
    }
    while (await this.doAfterMecha(target, this.drillDelay)) {
      if (target instanceof Living) {
        this.drillMob(target);
        this.playSound("sound/weapons/drill.ogg", 40, true);
      } else if (target instanceof Obj) {
        if (target instanceof Mecha) target.mechTakeDamage(15, "brute", "melee", false, dirTo(target.x, target.y, c.x, c.y));
        else target.takeDamage(15, "brute", "melee", false);
        this.playSound("sound/weapons/drill.ogg", 40, true);
      } else break;
      if (target.destroyed) break;
    }
    this.setReady(true);
    return false;
  }
  /** drill_act() on turfs */
  async drillTurf(t: Atom) {
    const c = this.chassis!;
    if (t instanceof RWall) {
      if (this.drillLevel < DRILL_HARDENED) return this.occupantMessage(`<span class='danger'>${e(t.name)} is too durable to drill through.</span>`);
      if (await this.doAfterMecha(t, 120 / this.drillLevel)) t.dismantleWall(true, false);
    } else if (t instanceof Wall) {
      if (await this.doAfterMecha(t, 60 / this.drillLevel)) t.dismantleWall(true, false);
    } else if (t instanceof Mineral || t instanceof AsteroidFloor) {
      for (const n of world.turfsInRange(c.getTurf()!, 1)) {
        if (!(dirTo(c.x, c.y, n.x, n.y) & c.dir)) continue;
        if (n instanceof Mineral) n.gets_drilled(c.occupant);
        else if (n instanceof AsteroidFloor && !n.dug) n.getDug();
      }
      this.moveOres();
    }
  }
  /** move_ores(): a ripley with a clamp scoops up what the drill dug */
  moveOres() {
    const c = this.chassis;
    if (c && c.equipment.some((x) => x.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp")) && c.isType("/obj/mecha/working/ripley")) collectOre(c);
  }
  /** drill_mob() */
  drillMob(target: Living) {
    const c = this.chassis!;
    const user = c.occupant;
    target.visibleMessage(`<span class='danger'>${e(c.name)} is drilling ${e(target.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(c.name)} is drilling you with ${e(this.name)}!</span>`);
    log(LogCategory.Attack, `${user?.ckey} drilled ${target.ckey ?? target.name} with ${this.name}`);
    if (target.stat === Stat.Dead && target.getBruteLoss() >= 200) {
      log(LogCategory.Attack, `${user?.ckey} gibbed ${target.ckey ?? target.name} with ${this.name}`);
      const lazyLen = (L: Record<string, number> | null) => !!L && Object.keys(L).length > 0;
      if (lazyLen(target.butcherResults) || lazyLen(target.guaranteedButcherResults)) getButchering(this)?.butcher(c, target);
      else target.gib();
      return;
    }
    target.applyDamage(10, "brute", "chest");
    world.spawn("/obj/effect/temp_visual/dir_setting/bloodsplatter", target.getTurf(), { dir: dirTo(c.x, c.y, target.x, target.y) });
    if (target instanceof Human && prob(10 * this.drillLevel)) dismember(target, pick(["l_arm", "r_arm", "l_leg", "r_leg"]), "brute");
  }
}

/** The mining scanner: an ore pulse every second and a half while someone's aboard */
export class MechMiningScanner extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/mining_scanner";
  scanningTime = 0;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  process() {
    const m = this.loc;
    if (m instanceof Mecha && m.isType("/obj/mecha/working") && this.scanningTime <= Date.now() && m.occupant) {
      this.scanningTime = Date.now() + this.equipCooldown * 100;
      const t = m.getTurf();
      if (t) mineralScanPulse(t);
    }
    return undefined;
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** collect_ore(): everything loose ore-wise around the ripley goes in the ore box in its hold */
export function collectOre(m: Mecha) {
  const box = m.cargo.find((c) => c.isType("/obj/structure/ore_box"));
  const here = m.getTurf();
  if (!box || !here) return;
  // Within reach, and in front of it (or underneath)
  for (const n of world.turfsInRange(here, 1)) {
    if (n !== here && !(dirTo(m.x, m.y, n.x, n.y) & m.dir)) continue;
    for (const o of [...n.contents]) if (o.isType("/obj/item/stack/ore")) (o as Movable).forceMove(box);
  }
}

export class MechClamp extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp";
  damForce = 20;
  realClamp = true;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.damForce = Number(v.damForce ?? 20);
    this.realClamp = !this.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill") || !!v.realClamp;
  }
  override canAttach(m: Mecha) {
    return super.canAttach(m) && m.isType("/obj/mecha/working/ripley");
  }
  cargoCapacity() {
    return Number(resolvedVars(this.chassis?.type ?? "").cargoCapacity ?? 15);
  }
  isKill() {
    return this.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill");
  }
  override async action(target: Atom) {
    const c = this.chassis;
    const user = c?.occupant;
    if (!c || !user || !this.actionChecks(target)) return false;
    // Handing another mech ammo from the hold
    if (target instanceof Mecha && !this.isKill()) {
      let have = false;
      for (const box of c.cargo) if (box instanceof MechAmmo && box.rounds) {
        have = true;
        if (ammoResupply(target, box, user, true)) return false;
      }
      user.toChat(have ? `No further supplies can be provided to ${e(target.name)}.` : "No providable supplies found in cargo hold");
      return false;
    }
    if (target instanceof Obj) {
      if (!this.isKill() && (target.isType("/obj/machinery/door/firedoor") || target.isType("/obj/machinery/door/airlock"))) {
        await (target as Obj & { crowbarAct?(u: Mob, t: Item): unknown }).crowbarAct?.(user, this);
        return false;
      }
      if (target.anchored) return this.occupantMessage(`<span class='warning'>${e(target.name)} is firmly secured!</span>`), false;
      if (c.cargo.length >= this.cargoCapacity()) return this.occupantMessage("<span class='warning'>Not enough room in cargo compartment!</span>"), false;
      c.visibleMessage(`${e(c.name)} lifts ${e(target.name)} and starts to load it into cargo compartment.`);
      target.anchored = true;
      if (await this.doAfterCooldown(target)) {
        c.cargo.push(target);
        target.forceMove(c);
        target.anchored = false;
        this.occupantMessage(`<span class='notice'>${e(target.name)} successfully loaded.</span>`);
      } else target.anchored = !!resolvedVars(target.type).anchored;
      return false;
    }
    if (!(target instanceof Living) || target.stat === Stat.Dead) return false;
    if (user.intent === Intent.Harm) {
      if (this.realClamp) {
        target.adjustBruteLoss(this.damForce);
        target.adjustOxyLoss(Math.round(this.damForce / 2));
      }
      if (this.isKill()) target.visibleMessage(`<span class='danger'>${e(c.name)} destroys ${e(target.name)} in an unholy fury!</span>`, `<span class='userdanger'>${e(c.name)} destroys you in an unholy fury!</span>`);
      else target.visibleMessage(`<span class='danger'>${e(c.name)} squeezes ${e(target.name)}!</span>`, `<span class='userdanger'>${e(c.name)} squeezes you!</span>`);
      log(LogCategory.Attack, `${user.ckey} squeezed ${target.ckey ?? target.name} with ${this.name}`);
    } else if (this.isKill() && user.intent === Intent.Disarm) {
      if (this.realClamp && target instanceof Human) {
        const had = ["l_arm", "r_arm"].filter((l) => !target.missingLimbs.has(l));
        for (const l of had) dismember(target, l, "brute");
        if (had.length) this.playSound("sound/effects/dismember.ogg", 80, true);
      }
      target.visibleMessage(`<span class='danger'>${e(c.name)} rips ${e(target.name)}'s arms off!</span>`, `<span class='userdanger'>${e(c.name)} rips your arms off!</span>`);
    } else {
      target.step(dirTo(c.x, c.y, target.x, target.y));
      if (this.isKill()) target.visibleMessage(`<span class='danger'>${e(c.name)} tosses ${e(target.name)} like a piece of paper!</span>`, `<span class='userdanger'>${e(c.name)} tosses you like a piece of paper!</span>`);
      else {
        this.occupantMessage(`You push ${e(target.name)} out of the way.`);
        c.visibleMessage(`${e(c.name)} pushes ${e(target.name)} out of the way.`);
      }
    }
    return true;
  }
}

export class MechExtinguisher extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/extinguisher";
  reagents = new Reagents(1000, this);
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(1000, this);
    this.reagents.add("/datum/reagent/water", 1000);
    this.range = MECHA_MELEE | MECHA_RANGED;
  }
  override canAttach(m: Mecha) {
    return super.canAttach(m) && m.isType("/obj/mecha/working");
  }
  override equipInfo() {
    return `${super.equipInfo()} [${Math.round(this.reagents.total)}]`;
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target)) return false;
    const dist = Math.max(Math.abs(c.x - target.x), Math.abs(c.y - target.y));
    if (dist > 3) return false;
    if (target.isType("/obj/structure/reagent_dispensers/watertank") && dist <= 1) {
      (target as Atom & { reagents: Reagents }).reagents.transferTo(this.reagents, 1000);
      this.occupantMessage("<span class='notice'>Extinguisher refilled.</span>");
      c.playSound("sound/effects/refill.ogg", 50, true, -6);
      return true;
    }
    if (this.reagents.total <= 0) return true;
    c.playSound("sound/effects/extinguish.ogg", 75, true, -3);
    const dir = dirTo(c.x, c.y, target.x, target.y);
    const t = target.getTurf()!;
    const side = (d: number) => ({ 1: [8, 4], 2: [4, 8], 4: [1, 2], 8: [2, 1] } as Record<number, number[]>)[d] ?? [1, 2];
    const [a, b] = side(dir & 3 ? dir & 3 : dir);
    const targets = [t, t.getStep(a), t.getStep(b)].filter(Boolean) as Atom[];
    void (async () => {
      for (let i = 0; i < 5; i++) {
        const w = world.spawn<Obj & { reagents?: Reagents }>("/obj/effect/particle_effect/water", c.getTurf());
        const r = new Reagents(5, w);
        w.reagents = r;
        this.reagents.transferTo(r, 1);
        const goal = pick(targets);
        for (let s = 0; s < 4 && !w.destroyed; s++) {
          const next = w.getTurf()?.getStep(dirTo(w.x, w.y, goal.x, goal.y));
          if (next && !next.density) w.forceMove(next);
          const here = w.getTurf();
          if (here) {
            r.reaction(here, ReagentMethod.Touch);
            for (const at of here.contents) r.reaction(at, ReagentMethod.Touch);
          }
          if (w.getTurf() === goal.getTurf()) break;
          await sleep(2);
        }
        w.addTimer(() => w.qdel(), 5);
      }
    })();
    return true;
  }
}

export class MechRCD extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/rcd";
  /** 0 deconstruct, 1 wall or floor, 2 airlock */
  mode = 0;
  override initialize() {
    super.initialize();
    this.range = MECHA_MELEE | MECHA_RANGED;
  }
  override equipInfo() {
    const l = (m: number, t: string) => `<a href='#' data-act='rcd_mode' data-p='${e(JSON.stringify({ eq: this.id, mode: m }))}'>${t}</a>`;
    return `${super.equipInfo()} [${l(0, "D")}|${l(1, "C")}|${l(2, "A")}]`;
  }
  setMode(m: number) {
    this.mode = m;
    const base = Number(resolvedVars(this.type).energyDrain ?? 250);
    this.energyDrain = m ? base * 2 : base;
    this.occupantMessage(["Switched RCD to Deconstruct.", "Switched RCD to Construct.", "Switched RCD to Construct Airlock."][m] ?? "");
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (target.isType("/turf/open/space/transit")) return false;
    if (!target.isTurf() && !target.isType("/obj/machinery/door/airlock")) target = target.getTurf() ?? target;
    if (!c || !this.actionChecks(target) || Math.max(Math.abs(c.x - target.x), Math.abs(c.y - target.y)) > 3) return false;
    c.playSound("sound/machines/click.ogg", 50, true);
    const done = (a: Atom) => {
      world.events.emit("sparks", c);
      a.playSound("sound/items/deconstruct.ogg", 50, true);
    };
    if (this.mode === 0) {
      if (target instanceof Wall || target instanceof Floor) {
        this.occupantMessage(`Deconstructing ${e(target.name)}...`);
        if (await this.doAfterCooldown(target)) {
          const fresh = target.scrapeAway();
          done(fresh);
        }
      } else if (target.isType("/obj/machinery/door/airlock")) {
        this.occupantMessage(`Deconstructing ${e(target.name)}...`);
        if (await this.doAfterCooldown(target)) {
          done(target);
          target.qdel();
        }
      }
    } else if (this.mode === 1) {
      if (target instanceof Space) {
        this.occupantMessage("Building Floor...");
        if (await this.doAfterCooldown(target)) done(target.changeTurf("/turf/open/floor/plating"));
      } else if (target instanceof Floor) {
        this.occupantMessage("Building Wall...");
        if (await this.doAfterCooldown(target)) done(target.changeTurf("/turf/closed/wall"));
      }
    } else if (target instanceof Floor) {
      this.occupantMessage("Building Airlock...");
      if (await this.doAfterCooldown(target)) {
        const door = world.spawn<Atom & { autoclose?: boolean }>("/obj/machinery/door/airlock", target);
        door.autoclose = true;
        done(target);
        target.playSound("sound/effects/sparks2.ogg", 50, true);
      }
    }
    return false;
  }
}
world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  if (action !== "rcd_mode") return;
  const r = m.equipment.find((x) => x.id === Number(params.eq));
  if (r instanceof MechRCD) r.setMode(Number(params.mode));
});

/** The APLU MK-II conversion kit: a new MK-II, with the old one's cell, equipment and settings */
export class RipleyUpgrade extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/ripleyupgrade";
  override canAttach(m: Mecha) {
    const say = (s: string) => (this.loc as Mob | null)?.toChat?.(`<span class='warning'>${s}</span>`);
    if (m.type !== "/obj/mecha/working/ripley") return say("This conversion kit can only be applied to APLU MK-I models."), false;
    if (m.cargo.length) return say(`${e(m.name)}'s cargo hold must be empty before this conversion kit can be applied.`), false;
    if (!m.maintAccess) return say(`${e(m.name)} must have maintenance protocols active in order to allow this conversion kit.`), false;
    if (m.occupant) return say(`${e(m.name)} must be unoccupied before this conversion kit can be applied.`), false;
    return true;
  }
  override attach(m: Mecha) {
    const n = world.spawn<Mecha>("/obj/mecha/working/ripley/mkii", m.getTurf());
    n.cell?.qdel();
    n.cell = m.cell;
    if (m.cell) m.cell.forceMove(n);
    m.cell = null;
    n.stepEnergyDrain = m.stepEnergyDrain;
    n.armor = { ...(n.armor ?? {}), energy: m.armor?.energy ?? 0 };
    for (const c of [...m.contents]) if (c.isType("/obj/item/mecha_parts/concealed_weapon_bay")) (c as Movable).forceMove(n);
    for (const eq of [...m.equipment]) {
      eq.detach();
      eq.attach(n);
    }
    n.dnaLock = m.dnaLock;
    n.maintAccess = m.maintAccess;
    n.strafe = m.strafe;
    n.objIntegrity = m.objIntegrity;
    if (m.name !== String(resolvedVars(m.type).name ?? "")) n.name = m.name;
    m.qdel();
    n.playSound("sound/items/ratchet.ogg", 50, true);
    this.qdel();
  }
}

// Ripleys pick up ore as they walk, with a clamp and an ore box aboard
world.events.on("mechMoved", (o: Mecha) => {
  if (o.isType("/obj/mecha/working/ripley") && o.equipment.some((x) => x instanceof MechClamp)) collectOre(o);
});
void Carbon;

registerType("/obj/item/mecha_parts/mecha_equipment/drill", MechDrill);
registerType("/obj/item/mecha_parts/mecha_equipment/mining_scanner", MechMiningScanner);
registerType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp", MechClamp);
registerType("/obj/item/mecha_parts/mecha_equipment/extinguisher", MechExtinguisher);
registerType("/obj/item/mecha_parts/mecha_equipment/rcd", MechRCD);
registerType("/obj/item/mecha_parts/mecha_equipment/ripleyupgrade", RipleyUpgrade);

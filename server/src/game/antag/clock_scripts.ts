// The clockwork cult's Script tier and the things it makes. Ported from clock_scriptures/scripture_scripts.dm and
// scripture_cyborg.dm, clock_items/replica_fabricator.dm with clock_helpers/fabrication_helpers.dm, ocular_warden.dm,
// judicial_visor.dm, clockwork_armor.dm, clock_weapons/ratvarian_spear.dm and _call_weapon.dm, spatial_gateway.dm
// and wall_gear.dm; plus the clockwork floor, wall and pinion airlock behaviour (misc_floor.dm, airlock_types.dm).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure, Window, Grille } from "../objects/structures";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon, Cyborg } from "../mobs/silicon";
import { SimpleAnimal } from "../mobs/simple";
import { Airlock } from "../machinery/doors";
import { Clothing } from "../items/items";
import { applyStatus, hasStatus } from "../status_effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { pick, prob } from "../util";
import { isCultist } from "./cult";
import {
  clockState, clockObjects, isServant, adjustClockworkPower, hasClockworkPower, displayPower, text2ratvar, clockworkSay, antiMagicSource,
  ClockworkStructure, changeConstructionValue, isReebe, SCRIPTURE_SCRIPT, BELLIGERENT_EYE, VANGUARD_COGWHEEL, GEIS_CAPACITOR,
  HIEROPHANT_ANSIBLE, POWER_FLOOR, POWER_WALL_MINUS_FLOOR, POWER_WALL_TOTAL, POWER_METAL, POWER_ROD, POWER_PLASTEEL, POWER_STANDARD,
  POWER_GEAR, CLOCKCULT_POWER_UNIT, MIN_CLOCKCULT_POWER, OCULAR_WARDEN_EXCLUSION_RANGE, CLOCKWORK_ARMOR_COOLDOWN, RATVARIAN_SPEAR_COOLDOWN,
} from "./clockcult";
import { addScripture, createObject, rangedAbility, ClockworkItem, type Recital } from "./clock_slab";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
function stationish(z: number) {
  const trait = world.level(z)?.trait;
  return z === world.stationZ || trait === "centcom" || trait === "mining";
}

// ---- the replica fabricator ----
interface Fabrication {
  time: number;
  newType: string | null;
  cost: number;
  dir?: number;
  transferName?: boolean;
  noDelete?: boolean;
}
/** fabrication_vals(): what the fabricator does to a thing. false = can't, true = can't (and don't complain) */
export function fabricationVals(target: Atom, user: Mob, fab: ReplicaFabricator): Fabrication | boolean {
  const is = (p: string) => target.isType(p);
  const amount = (target as Atom & { amount?: number }).amount ?? 1;
  const consume = (power: number): Fabrication => {
    if (hasClockworkPower(power)) world.spawn("/obj/effect/temp_visual/ratvar/beam/itemconsume", target.getTurf());
    return { time: 0, newType: null, cost: power };
  };
  // Turfs
  if (target.isTurf()) {
    if (is("/turf/closed/wall/r_wall") || is("/turf/closed/indestructible")) return false;
    if (is("/turf/closed/wall/clockwork")) return { time: 50, newType: "/turf/open/floor/clockwork", cost: -POWER_WALL_MINUS_FLOOR };
    if (is("/turf/closed/wall/mineral/cult")) return { time: 80, newType: "/turf/closed/wall/clockwork", cost: POWER_WALL_TOTAL };
    if (is("/turf/closed/wall/mineral/iron")) return { time: 50, newType: "/turf/closed/wall/clockwork", cost: POWER_WALL_TOTAL - POWER_METAL * 2 - POWER_ROD * 5 };
    if (is("/turf/closed/wall/mineral")) return { time: 50, newType: "/turf/closed/wall/clockwork", cost: POWER_WALL_TOTAL - POWER_METAL * 2 };
    if (is("/turf/closed/wall")) return { time: 50, newType: "/turf/closed/wall/clockwork", cost: POWER_WALL_TOTAL - POWER_METAL * 4 };
    if (is("/turf/open/floor/clockwork")) {
      const t = target as Turf;
      if (t.contents.some((c) => c.isType("/obj/structure/table"))) return false;
      if (t.contents.some((c) => c.isType("/obj/structure/falsewall"))) return user.toChat(`<span class='warning'>There is a false wall in the way, preventing you from fabricating a clockwork wall on ${e(t.name)}.</span>`), true;
      if (t.density || t.contents.some((c) => c.density && !(c instanceof Mob && c === user))) return user.toChat(`<span class='warning'>Something is in the way, preventing you from fabricating a clockwork wall on ${e(t.name)}.</span>`), true;
      let time = 100;
      if (!clockState.ratvarAwakens && fab.speedMultiplier > 0) time /= fab.speedMultiplier;
      return { time, newType: "/turf/closed/wall/clockwork", cost: POWER_WALL_MINUS_FLOOR };
    }
    if (is("/turf/open/floor/plating/asteroid") || is("/turf/open/floor/plating/ashplanet") || is("/turf/open/lava")) return false;
    if (is("/turf/open/floor")) {
      if (is("/turf/open/floor/plasteel")) {
        world.spawn("/obj/item/stack/tile/plasteel", target);
        target.playSound("sound/items/crowbar.ogg", 10, true);
      }
      return { time: 30, newType: "/turf/open/floor/clockwork", cost: POWER_FLOOR };
    }
    return false;
  }
  // False walls
  if (is("/obj/structure/falsewall/reinforced") || is("/obj/structure/falsewall/brass")) return false;
  if (is("/obj/structure/falsewall/iron")) return { time: 50, newType: "/obj/structure/falsewall/brass", cost: POWER_WALL_MINUS_FLOOR - POWER_METAL * 2 - POWER_ROD * 2 };
  if (is("/obj/structure/falsewall")) {
    const mineral = String((target as Atom & { mineral?: string }).mineral ?? "");
    const n = Number((target as Atom & { mineralAmount?: number }).mineralAmount ?? 2);
    return { time: 50, newType: "/obj/structure/falsewall/brass", cost: POWER_WALL_MINUS_FLOOR - POWER_METAL * (mineral.includes("sheet/metal") ? 2 + n : 2) };
  }
  // Raw materials become power
  if (is("/obj/item/stack/tile/plasteel")) {
    let n = amount;
    if (n < 2) return user.toChat("<span class='warning'>You need at least <b>2</b> floor tiles to convert into power.</span>"), true;
    let noDelete = false;
    if (n % 2) {
      n--;
      noDelete = true;
      (target as Atom & { amount: number }).amount -= n;
    }
    return { ...consume(-(n * 12.5)), noDelete };
  }
  if (is("/obj/item/stack/rods")) return consume(-(amount * POWER_ROD));
  if (is("/obj/item/stack/sheet/metal")) return consume(-(amount * POWER_METAL));
  if (is("/obj/item/stack/sheet/plasteel")) return consume(-(amount * POWER_PLASTEEL));
  if (is("/obj/item/stack/tile/brass")) return consume(-(amount * POWER_FLOOR));
  if (is("/obj/item/clockwork/alloy_shards")) {
    const power = is("/obj/item/clockwork/alloy_shards/medium/gear_bit/large") ? CLOCKCULT_POWER_UNIT * 0.08 : is("/obj/item/clockwork/alloy_shards/large") ? CLOCKCULT_POWER_UNIT * 0.06 : is("/obj/item/clockwork/alloy_shards/medium") ? CLOCKCULT_POWER_UNIT * 0.04 : is("/obj/item/clockwork/alloy_shards/small") ? CLOCKCULT_POWER_UNIT * 0.02 : POWER_STANDARD;
    return consume(-power);
  }
  // Doors
  if (is("/obj/machinery/door/airlock/clockwork")) return false;
  if (target instanceof Airlock) return { time: 60, newType: (target as Airlock & { glass?: boolean }).glass ? "/obj/machinery/door/airlock/clockwork/brass" : "/obj/machinery/door/airlock/clockwork", cost: POWER_WALL_TOTAL, dir: target.dir, transferName: true };
  if (is("/obj/machinery/door/window/clockwork")) return false;
  if (is("/obj/machinery/door/window")) return { time: 30, newType: "/obj/machinery/door/window/clockwork", cost: POWER_STANDARD, dir: target.dir, transferName: true };
  // Furniture
  if (is("/obj/structure/table/reinforced/brass")) return false;
  if (is("/obj/structure/table")) return { time: 20, newType: "/obj/structure/table/reinforced/brass", cost: POWER_STANDARD - POWER_ROD * 2 - POWER_METAL };
  if (is("/obj/structure/table_frame/brass")) return false;
  if (is("/obj/structure/table_frame")) return { time: 10, newType: "/obj/structure/table_frame/brass", cost: POWER_FLOOR - POWER_ROD * 2 };
  if (is("/obj/structure/window/reinforced/clockwork")) return false;
  if (target instanceof Window) {
    const t = target.getTurf();
    if (t) for (const g of t.contents) if (g instanceof Grille && !g.isType("/obj/structure/grille/ratvar")) void fab.fabricate(g, user);
    if (target.fulltile) return { time: 30, newType: "/obj/structure/window/reinforced/clockwork/fulltile", cost: POWER_STANDARD - (target.reinf ? POWER_ROD * 2 : 0) };
    return { time: 15, newType: "/obj/structure/window/reinforced/clockwork", cost: POWER_FLOOR - (target.reinf ? POWER_ROD : 0), dir: target.dir };
  }
  if (is("/obj/structure/grille/ratvar")) return false;
  if (target instanceof Grille) return target.broken ? { time: 5, newType: "/obj/structure/grille/ratvar/broken", cost: 0, dir: target.dir } : { time: 15, newType: "/obj/structure/grille/ratvar", cost: 0, dir: target.dir };
  if (is("/obj/structure/lattice/catwalk/clockwork") || is("/obj/structure/lattice/clockwork")) return false;
  if (is("/obj/structure/lattice/catwalk")) return { time: 0, newType: "/obj/structure/lattice/catwalk/clockwork", cost: 0 };
  if (is("/obj/structure/lattice")) return { time: 0, newType: "/obj/structure/lattice/clockwork", cost: 0 };
  if (is("/obj/structure/girder") && !is("/obj/structure/girder/cult")) {
    const state = Number((target as Atom & { state?: number }).state ?? 0);
    return { time: 20, newType: "/obj/structure/destructible/clockwork/wall_gear", cost: POWER_GEAR - POWER_METAL * 2 - (state >= 3 ? POWER_PLASTEEL : 0) };
  }
  // Repairs
  if (target instanceof ClockworkStructure) {
    void fab.repairStructure(target, user);
    return true;
  }
  if (target instanceof Silicon || target.isType("/mob/living/simple_animal/hostile/clockwork")) {
    const l = target as Living;
    if (l.health >= l.maxHealth) return false;
    void fab.healMob(l, user);
    return true;
  }
  return false;
}

export class ReplicaFabricator extends ClockworkItem {
  override type = "/obj/item/clockwork/replica_fabricator";
  speedMultiplier = 1;
  usesPower = true;
  repairing: Atom | null = null;
  debug = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/clockwork/replica_fabricator/scarab")) {
      this.speedMultiplier = 0.5;
      if (this.isType("/obj/item/clockwork/replica_fabricator/scarab/debug")) {
        this.usesPower = false;
        this.debug = true;
      }
    }
    this.ratvarAct();
  }
  ratvarAct() {
    const base = this.isType("/obj/item/clockwork/replica_fabricator/scarab") ? 0.5 : 1;
    this.usesPower = !clockState.ratvarAwakens && !this.debug;
    this.speedMultiplier = clockState.ratvarAwakens ? base * 0.25 : base;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push("<span class='brass'>Can be used to replace walls, floors, tables, windows, windoors, and airlocks with Clockwork variants.</span>");
      out.push("<span class='brass'>Can construct Clockwork Walls on Clockwork Floors and deconstruct Clockwork Walls to Clockwork Floors.</span>");
      if (this.usesPower) {
        out.push(`<span class='alloy'>It can consume floor tiles, rods, metal, and plasteel for power at rates of <b>2:${displayPower(POWER_ROD)}</b>, <b>1:${displayPower(POWER_ROD)}</b>, <b>1:${displayPower(POWER_METAL)}</b>, and <b>1:${displayPower(POWER_PLASTEEL)}</b>, respectively.</span>`);
        out.push(`<span class='alloy'>It can also consume brass sheets for power at a rate of <b>1:${displayPower(POWER_FLOOR)}</b>.</span>`);
        out.push(`<span class='alloy'>Use it in-hand to produce <b>5</b> brass sheets at a cost of <b>${displayPower(POWER_WALL_TOTAL)}</b> power.</span>`);
        out.push(`<span class='alloy'>It has access to <b>${displayPower(clockState.power)}</b> of power.</span>`);
      }
    }
    return out;
  }
  override attackSelf(user: Mob) {
    if (!isServant(user)) return;
    if (this.usesPower) {
      if (!hasClockworkPower(POWER_WALL_TOTAL)) return user.toChat(`<span class='warning'>${e(this.name)} requires <b>${displayPower(POWER_WALL_TOTAL)}</b> of power to produce brass sheets!</span>`);
      adjustClockworkPower(-POWER_WALL_TOTAL);
    }
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    world.spawn("/obj/item/stack/tile/brass", user.getTurf(), { amount: 5 });
    user.toChat(`<span class='brass'>You use ${clockState.power ? "some" : "all"} of ${e(this.name)}'s power to produce <b>5</b> brass sheets. It now has access to <b>${displayPower(clockState.power)}</b> of power.</span>`);
  }
  override preAttack(target: Atom, user: Mob) {
    if (!isServant(user) || target.isType("/obj/item/storage")) return true;
    if (this.isType("/obj/item/clockwork/replica_fabricator/scarab") && !this.debug && !user.isType("/mob/living/simple_animal/drone")) return true;
    void this.fabricate(target, user);
    return true;
  }
  /** fabricate(): convert, consume or repair */
  async fabricate(target: Atom, user: Mob, silent = false): Promise<boolean> {
    if (this.repairing) {
      if (!silent) user.toChat(`<span class='warning'>You are currently repairing ${e(this.repairing.name)} with ${e(this.name)}!</span>`);
      return false;
    }
    const vals = fabricationVals(target, user, this);
    if (typeof vals !== "object") {
      if (vals !== true) {
        if (!target.isTurf()) {
          const t = target.getTurf();
          if (t && t !== target) return this.fabricate(t, user, silent);
        }
        if (!silent) user.toChat(`<span class='warning'>${e(target.name)} cannot be fabricated!</span>`);
      }
      return false;
    }
    if (clockState.ratvarAwakens) vals.cost = 0;
    const y = user.getTurf();
    if (!y || !stationish(y.z) && !isReebe(y.z)) {
      vals.time *= 2;
      if (vals.cost > 0) vals.cost *= 2;
    }
    const type = target.type;
    const checks = (quiet: boolean) => {
      if (target.destroyed || user.destroyed || this.repairing || target.type !== type) return false;
      if (vals.cost > 0 && this.usesPower && !hasClockworkPower(vals.cost)) {
        if (!quiet && vals.newType) user.toChat(`<span class='warning'>You need <b>${displayPower(vals.cost)}</b> power to fabricate ${e(String(target.name))}!</span>`);
        return false;
      }
      return true;
    };
    if (!checks(silent)) return false;
    vals.time *= this.speedMultiplier;
    target.playSound("sound/machines/click.ogg", 50, true);
    const what = vals.newType ? String((await import("../../engine/typetree")).resolvedVars(vals.newType).name ?? "thing") : "";
    if (vals.time) {
      if (!silent) {
        if (vals.newType) user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} starts ripping ${e(target.name)} apart!</span>`, `<span class='brass'>You start fabricating a ${e(what)} from ${e(target.name)}...</span>`, undefined, user);
        else user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} starts consuming ${e(target.name)}!</span>`, `<span class='brass'>Your ${e(this.name)} starts consuming ${e(target.name)}...</span>`, undefined, user);
      }
      if (!(await user.doAfter(vals.time, target)) || !checks(true)) return false;
    }
    if (!silent) {
      if (vals.newType) user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} replaces ${e(target.name)} with a ${e(what)}!</span>`, `<span class='brass'>You fabricate a ${e(what)} from ${e(target.name)}.</span>`, undefined, user);
      else user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} consumes ${e(target.name)}!</span>`, `<span class='brass'>Your ${e(this.name)} consumes ${e(target.name)}.</span>`, undefined, user);
    }
    target.playSound("sound/items/deconstruct.ogg", 50, true);
    if (target.isTurf()) {
      if (vals.newType) (target as Turf).changeTurf(vals.newType);
    } else {
      const t = target.getTurf();
      if (vals.newType && t) {
        const made = world.spawn(vals.newType, t);
        made.dir = vals.dir ?? 2;
        if (vals.transferName) made.name = target.name;
      }
      if (!vals.noDelete) target.qdel();
    }
    if (this.usesPower || vals.cost < 0) adjustClockworkPower(-vals.cost);
    log(LogCategory.Game, `${user.ckey}/${user.name} fabricated ${what || "power"} from ${target.type}`);
    return true;
  }
  /** fabricator_repair_checks(): how much to heal, and whether we can afford it */
  repairStep(target: Atom, user: Mob, quiet: boolean): { heal: number; cost: number } | null {
    if (target.destroyed || user.destroyed) return null;
    let missing = 0;
    if (target instanceof Living) {
      if (!isServant(target)) return quiet || user.toChat(`<span class='warning'>${e(target.name)} does not serve Ratvar!</span>`), null;
      if (target.health >= target.maxHealth) return quiet || user.toChat(`<span class='warning'>${target === user ? "You are" : `${e(target.name)} is`} at maximum health!</span>`), null;
      missing = target.maxHealth - target.health;
    } else if (target instanceof Structure) {
      if (target instanceof ClockworkStructure && !target.canBeRepaired) return quiet || user.toChat(`<span class='warning'>${e(target.name)} cannot be repaired!</span>`), null;
      if (target.objIntegrity >= target.maxIntegrity) return quiet || user.toChat(`<span class='warning'>${e(target.name)} is at maximum integrity!</span>`), null;
      missing = target.maxIntegrity - target.objIntegrity;
    } else return null;
    if (missing <= 0) return null;
    const heal = Math.min(missing, 4);
    const cost = Math.round(heal * MIN_CLOCKCULT_POWER / MIN_CLOCKCULT_POWER) * MIN_CLOCKCULT_POWER;
    if (!clockState.ratvarAwakens && !hasClockworkPower(cost)) {
      if (!quiet) user.toChat(`<span class='warning'>You need at least <b>${displayPower(cost)}</b> power to start repairing ${target === user ? "yourself" : e(target.name)}, and at least <b>${displayPower(missing * MIN_CLOCKCULT_POWER)}</b> to fully repair ${target === user ? "yourself" : "them"}!</span>`);
      return null;
    }
    return { heal, cost };
  }
  async repairStructure(target: Structure, user: Mob) {
    let step = this.repairStep(target, user, false);
    if (!step) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} starts covering ${e(target.name)} in glowing orange energy...</span>`, `<span class='alloy'>You start repairing ${e(target.name)}...</span>`, undefined, user);
    this.repairing = target;
    while (step && (await user.doAfter(step.heal * this.speedMultiplier, target))) {
      target.objIntegrity = Math.min(target.maxIntegrity, target.objIntegrity + step.heal);
      adjustClockworkPower(-step.cost);
      target.playSound("sound/machines/click.ogg", 50, true);
      step = this.repairStep(target, user, true);
    }
    this.repairing = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} stops covering ${e(target.name)} with glowing orange energy.</span>`, `<span class='alloy'>You finish repairing ${e(target.name)}. It is now at <b>${Math.round(target.objIntegrity)}/${target.maxIntegrity}</b> integrity.</span>`, undefined, user);
  }
  async healMob(target: Living, user: Mob) {
    let step = this.repairStep(target, user, false);
    if (!step) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} starts covering ${target === user ? "them" : e(target.name)} in glowing orange energy...</span>`, `<span class='alloy'>You start repairing ${target === user ? "yourself" : e(target.name)}...</span>`, undefined, user);
    this.repairing = target;
    while (step && (await user.doAfter(step.heal * this.speedMultiplier, target))) {
      if (target instanceof SimpleAnimal) target.adjustBruteLoss(-step.heal);
      else {
        let left = step.heal;
        for (const kind of ["brute", "burn", "tox", "oxy"] as const) {
          const have = kind === "brute" ? target.getBruteLoss() : kind === "burn" ? target.getFireLoss() : kind === "tox" ? target.toxLoss : target.oxyLoss;
          const n = Math.min(have, left);
          if (n <= 0) continue;
          if (kind === "brute") target.adjustBruteLoss(-n);
          else if (kind === "burn") target.adjustFireLoss(-n);
          else if (kind === "tox") target.adjustToxLoss(-n);
          else target.adjustOxyLoss(-n);
          left -= n;
        }
      }
      adjustClockworkPower(-step.cost);
      target.playSound("sound/machines/click.ogg", 50, true);
      step = this.repairStep(target, user, true);
    }
    this.repairing = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} stops covering ${target === user ? "them" : e(target.name)} with glowing orange energy.</span>`, `<span class='alloy'>You finish repairing ${target === user ? "yourself" : e(target.name)}.</span>`, undefined, user);
  }
}
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof ReplicaFabricator) o.ratvarAct();
});

// ---- clockwork floors heal servants' toxins; pinion airlocks only open for servants ----
let floorTick = 0;
world.events.on("clockProcess", () => {
  if (++floorTick % 4) return;
  for (const m of world.mobs) {
    if (!(m instanceof Living) || m.stat === Stat.Dead || !m.toxLoss || !isServant(m)) continue;
    const t = m.getTurf();
    if (!t?.isType("/turf/open/floor/clockwork")) continue;
    m.adjustToxLoss(-3);
  }
});
export class ClockworkAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/clockwork";
  /** GEAR_SECURE (0) or GEAR_LOOSE (1) */
  constructionState = 0;
  override initialize() {
    super.initialize();
    this.aiControlDisabled = 1;
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/effect/temp_visual/ratvar/door", t);
      world.spawn("/obj/effect/temp_visual/ratvar/beam/door", t);
    }
    changeConstructionValue(5);
  }
  override destroy() {
    changeConstructionValue(-5);
    super.destroy();
  }
  override hasPower() {
    return true;
  }
  override isElectrified() {
    return false;
  }
  override allowed(user: Mob | null) {
    return !!user && isServant(user);
  }
  override empAct(severity: number) {
    if (prob(80 / severity)) this.open(true);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(this.constructionState === 0 ? "<span class='brass'>The cogwheel is solidly <b>wrenched</b> to the brass around it.</span>" : "<span class='alloy'>The cogwheel has been <i>loosened</i>, but remains <b>connected loosely</b> to the door!</span>");
    return out;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.toolBehaviour === "wrench" || item.toolBehaviour === "crowbar") {
      void this.attemptConstruction(item, user);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  async attemptConstruction(item: Item, user: Mob) {
    if (item.toolBehaviour === "wrench") {
      const loosening = this.constructionState === 0;
      user.visibleMessage(`<span class='notice'>${e(user.name)} begins ${loosening ? "loosening" : "tightening"} ${e(this.name)}'s cogwheel...</span>`, `<span class='notice'>You begin ${loosening ? "loosening" : "tightening"} ${e(this.name)}'s cogwheel${loosening ? "" : " into place"}...</span>`, undefined, user);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      if (!(await user.doAfter(75, this)) || this.constructionState !== (loosening ? 0 : 1)) return;
      this.constructionState = loosening ? 1 : 0;
      user.visibleMessage(`<span class='notice'>${e(user.name)} ${loosening ? "loosens" : "tightens"} ${e(this.name)}'s cogwheel!</span>`, loosening ? `<span class='notice'>${e(this.name)}'s cogwheel pops off and dangles loosely.</span>` : `<span class='notice'>You firmly tighten ${e(this.name)}'s cogwheel into place.</span>`, undefined, user);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      return;
    }
    if (this.constructionState === 0) return user.toChat(`<span class='warning'>${e(this.name)}'s cogwheel is too tightly secured! Your ${e(item.name)} can't reach under it!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} begins slowly lifting off ${e(this.name)}'s cogwheel...</span>`, `<span class='notice'>You slowly begin lifting off ${e(this.name)}'s cogwheel...</span>`, undefined, user);
    if (!(await user.doAfter(75, this)) || this.constructionState !== 1) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} lifts off ${e(this.name)}'s cogwheel, causing it to fall apart!</span>`, `<span class='notice'>You lift off ${e(this.name)}'s cogwheel, causing it to fall apart!</span>`, undefined, user);
    this.deconstruct(true);
  }
  override deconstruct(disassembled = true) {
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    const t = this.getTurf();
    if (t) {
      if (disassembled) world.spawn("/obj/item/stack/tile/brass", t, { amount: 4 });
      else world.spawn("/obj/item/clockwork/alloy_shards", t);
      world.spawn("/obj/item/clockwork/alloy_shards/pinion_lock", t);
    }
    this.qdel();
  }
}

// ---- the massive gear: a girder for clocks ----
export class WallGear extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/wall_gear";
  override constructionValue = 3;
  override unanchoredIcon = "wall_gear";
  override debris: [string, number][] = [["/obj/item/clockwork/alloy_shards/large", 1], ["/obj/item/clockwork/alloy_shards/medium", 4], ["/obj/item/clockwork/alloy_shards/small", 2]];
  override initialize() {
    super.initialize();
    this.climbable = true;
    if (this.isType("/obj/structure/destructible/clockwork/wall_gear/displaced")) this.anchored = false;
    const t = this.getTurf();
    if (t && SSready()) world.spawn("/obj/effect/temp_visual/ratvar/gear", t);
  }
  override empAct() {}
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.toolBehaviour === "wrench") {
      void this.wrenchToggle(user, item);
      return true;
    }
    if (item.toolBehaviour === "screwdriver") {
      if (this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} needs to be unsecured to disassemble it!</span>`), true;
      void (async () => {
        user.visibleMessage(`<span class='warning'>${e(user.name)} starts to disassemble ${e(this.name)}.</span>`, `<span class='notice'>You start to disassemble ${e(this.name)}...</span>`, undefined, user);
        item.playSound("sound/items/screwdriver.ogg", 100, true);
        if (!(await user.doAfter(30, this)) || this.anchored) return;
        user.toChat(`<span class='notice'>You disassemble ${e(this.name)}.</span>`);
        world.spawn("/obj/item/stack/tile/brass", this.getTurf(), { amount: 3 });
        this.qdel();
      })();
      return true;
    }
    if (item.isType("/obj/item/stack/tile/brass")) {
      void this.buildWall(item as Item & { amount: number }, user);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  async buildWall(brass: Item & { amount: number }, user: Mob) {
    const t = this.getTurf();
    if (!t) return;
    if (brass.amount < 1) return user.toChat("<span class='warning'>You need one brass sheet to do this!</span>");
    if (t.isType("/turf/closed/wall")) return user.toChat("<span class='warning'>There is already a wall present!</span>");
    if (!t.isType("/turf/open/floor")) return user.toChat(`<span class='warning'>A floor must be present to build a ${this.anchored ? "" : "false "}wall!</span>`);
    if (t.contents.some((c) => c.isType("/obj/structure/falsewall"))) return user.toChat("<span class='warning'>There is already a false wall present!</span>");
    user.toChat(`<span class='notice'>You start adding ${e(brass.name)} to ${e(this.name)}...</span>`);
    if (!(await user.doAfter(20, this))) return;
    const need = t.isType("/turf/open/floor/clockwork") ? 1 : 2;
    if (brass.amount < need) return user.toChat(`<span class='warning'>You need more brass to make a ${this.anchored ? "" : "false "}wall!</span>`);
    brass.amount -= need;
    if (brass.amount <= 0) brass.qdel();
    else brass.updateIcon();
    if (this.anchored) t.changeTurf("/turf/closed/wall/clockwork");
    else {
      t.changeTurf("/turf/open/floor/clockwork");
      world.spawn("/obj/structure/falsewall/brass", t);
    }
    this.qdel();
  }
}
const SSready = () => true;

// ---- the ocular warden ----
export class OcularWarden extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/ocular_warden";
  override constructionValue = 15;
  override unanchoredIcon = "ocular_warden_unwrenched";
  override breakMessage = "<span class='warning'>The warden's eye gives a glare of utter hate before falling dark!</span>";
  override debris: [string, number][] = [["/obj/item/clockwork/component/belligerent_eye/blind_eye", 1]];
  damagePerTick = 3;
  sightRange = 3;
  target: Atom | null = null;
  idleMessages = [" sulkily glares around.", " lazily drifts from side to side.", " looks around for something to burn.", " slowly turns in circles."];
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='brass'>${this.target ? `<b>It's fixated on ${e(this.target.name)}!</b>` : "Its gaze is wandering aimlessly."}</span>`);
    return out;
  }
  override canUnfasten(user: Mob) {
    if (this.anchored) return true;
    const t = this.getTurf();
    if (t) for (const o of clockObjects) if (o !== this && o instanceof OcularWarden && o.anchored && o.z === this.z && cheb(o, this) <= OCULAR_WARDEN_EXCLUSION_RANGE) {
      user.toChat("<span class='neovgre'>You sense another ocular warden too near this location. Activating this one this close would cause them to fight.</span>");
      return false;
    }
    return true;
  }
  override ratvarAct() {
    super.ratvarAct();
    this.damagePerTick = clockState.ratvarAwakens ? 10 : 3;
    this.sightRange = clockState.ratvarAwakens ? 6 : 3;
  }
  override efficiencyMod() {
    if (clockState.ratvarAwakens) return 2;
    let mod = 1;
    const t = this.target;
    if (t) {
      const dx = t.x - this.x;
      const dy = t.y - this.y;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      for (let i = 1; i < steps; i++) {
        const turf = world.turfAt(this.x + Math.round((dx * i) / steps), this.y + Math.round((dy * i) / steps), this.z);
        if (!turf) continue;
        if (turf.density) mod -= 0.1;
        else if (turf.contents.some((c) => c !== this && c instanceof Structure && c.density)) mod -= 0.1;
      }
      mod -= cheb(this, t) * 0.05;
    }
    return Math.max(mod, 0.1);
  }
  validTargets(): Living[] {
    const out: Living[] = [];
    for (const m of world.mobsInView(this, this.sightRange)) {
      if (!(m instanceof Living) || cheb(m, this) > this.sightRange) continue;
      const bible = m instanceof Human ? [...m.held, m.slots.belt, m.slots.back].find((i) => i?.isType("/obj/item/storage/book/bible")) : null;
      if (bible) {
        m.toChat(`<span class='warning'>Your ${e(bible.name)} bursts into flames!</span>`);
        bible.fireAct?.(1000, 100);
        continue;
      }
      if (isServant(m) || m.isBlind() || antiMagicSource(m) || m.stat !== Stat.Conscious || m.isLying()) continue;
      if (m instanceof Human && m.handcuffed?.isType("/obj/item/restraints/handcuffs/clockwork")) continue;
      if (m instanceof SimpleAnimal) {
        if (m.faction.includes("ratvar") || (!m.ckey && m.faction.includes("neutral"))) continue;
        if (m.isType("/mob/living/simple_animal/hostile/megafauna")) continue;
      } else if (!m.ckey) continue;
      out.push(m);
    }
    return out;
  }
  /** process() on the fast subsystem: burn whoever we see */
  tick() {
    if (!this.anchored) return void this.loseTarget();
    const valid = this.validTargets();
    const t = this.target;
    if (t) {
      if (!valid.includes(t as Living)) this.loseTarget();
      else if (t instanceof Living) {
        t.client?.sendSound({ file: prob(50) ? "sound/machines/clockcult/ocularwarden-dot1.ogg" : "sound/machines/clockcult/ocularwarden-dot2.ogg", volume: 75 * this.efficiencyMod() });
        t.adjustFireLoss((isCultist(t) ? this.damagePerTick * 2 : this.damagePerTick) * this.efficiencyMod());
        if (clockState.ratvarAwakens) {
          t.adjustFireStacks(this.damagePerTick);
          t.igniteMob();
        }
        const tt = t.getTurf();
        if (tt) world.spawn("/obj/effect/temp_visual/ratvar/ocular_warden", tt);
        this.dir = dirTowards(this, t);
      }
    }
    if (!this.target) {
      if (valid.length) {
        const n = pick(valid);
        this.target = n;
        this.playSound("sound/machines/clockcult/ocularwarden-target.ogg", 50, true);
        this.visibleMessage(`<span class='warning'>${e(this.name)} swivels to face ${e(n.name)}!</span>`);
        n.toChat(`<span class='neovgre'>"I SEE YOU!"</span><br><span class='userdanger'>${e(this.name)}'s gaze ${clockState.ratvarAwakens ? "melts you alive" : "burns you"}!</span>`);
      } else if (prob(0.5)) {
        if (prob(50)) this.visibleMessage(`<span class='notice'>${e(this.name)}${pick(this.idleMessages)}</span>`);
        else this.dir = pick([1, 2, 4, 8]);
      }
    }
  }
  loseTarget() {
    if (!this.target) return false;
    this.target = null;
    this.visibleMessage(`<span class='warning'>${e(this.name)} settles and seems almost disappointed.</span>`);
    return true;
  }
}
function dirTowards(from: Atom, to: Atom) {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  return (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || from.dir;
}
world.events.on("clockProcess", () => {
  for (const o of [...clockObjects]) if (o instanceof OcularWarden && !o.destroyed) o.tick();
});

// ---- the judicial visor and its marker ----
export class JudicialVisor extends Clothing {
  override type = "/obj/item/clothing/glasses/judicial_visor";
  active = false;
  recharging = false;
  rechargeCooldown = 300;
  aiming = false;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  wearer(): Human | null {
    const h = this.loc;
    return h instanceof Human && h.slots.glasses === this ? h : null;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "glasses") {
      this.updateStatus(false);
      return;
    }
    this.updateStatus(isServant(user));
    if (isServant(user)) user.addAction({ id: `visor${this.id}`, name: "Smite", icon: CLOCK_ICON, state: "visor", bg: "bg_clock", theme: "clockcult", use: (u) => this.toggleAim(u) });
    if (isCultist(user) && user instanceof Living) {
      user.toChat("<span class='heavy_brass'>\"Consider yourself judged, whelp.\"</span>");
      user.toChat("<span class='userdanger'>You suddenly catch fire!</span>");
      user.adjustFireStacks(5);
      user.igniteMob();
    }
  }
  updateStatus(on: boolean) {
    const h = this.loc;
    if (this.recharging || !(h instanceof Living)) {
      this.iconState = "judicial_visor_0";
      return;
    }
    if (this.active === on) return;
    this.active = on;
    this.iconState = `judicial_visor_${on ? 1 : 0}`;
    if (!isServant(h) || h.stat !== Stat.Conscious) return;
    h.toChat(on ? `<span class='notice'>As you put on ${e(this.name)}, its lens begins to glow, information flashing before your eyes.</span><br><span class='heavy_brass'>Judicial visor active. Use the action button to gain the ability to smite the unworthy.</span>` : `<span class='notice'>As you take off ${e(this.name)}, its lens darkens once more.</span>`);
  }
  override attackSelf(user: Mob) {
    if (isServant(user) && this.wearer() === user) this.toggleAim(user);
  }
  toggleAim(user: Mob) {
    if (this.wearer() !== user || !isServant(user)) return;
    if (this.recharging) return user.toChat(`<span class='warning'>${e(this.name)} is still recharging!</span>`);
    this.aiming = !this.aiming;
    user.toChat(this.aiming ? `<span class='brass'><i>You harness ${e(this.name)}'s power.</i> <b>Left-click to place a judicial marker!</b></span>` : `<span class='brass'>You dispel the power of ${e(this.name)}.</span>`);
  }
  fire(user: Living, target: Atom) {
    this.aiming = false;
    const t = target.getTurf();
    if (!t) return;
    this.recharging = true;
    this.updateStatus(false);
    const cd = clockState.ratvarAwakens ? this.rechargeCooldown * 0.1 : this.rechargeCooldown;
    // Other visors they carry go on a longer cooldown, so nobody juggles them
    for (const o of clockObjects) if (o instanceof JudicialVisor && o !== this && user.holds(o)) {
      o.recharging = true;
      o.updateStatus(false);
      o.addTimer(() => o.recharge(user), cd * 2);
    }
    clockworkSay(user, text2ratvar("Kneel, heathens!"));
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s judicial visor fires a stream of energy at ${e(target.name)}, creating a strange mark!</span>`, `<span class='heavy_brass'>You direct ${e(this.name)}'s power to ${e(target.name)}. You must wait for some time before doing this again.</span>`, undefined, user);
    const marker = world.spawn<JudicialMarker>("/obj/effect/clockwork/judicial_marker", t);
    marker.caster = user;
    log(LogCategory.Attack, `${user.ckey}/${user.name} created a judicial marker at ${t.x},${t.y},${t.z}`);
    this.addTimer(() => this.recharge(user), cd);
  }
  recharge(user: Mob) {
    this.recharging = false;
    if (this.wearer() === user) {
      user.toChat(`<span class='brass'>Your ${e(this.name)} hums. It is ready.</span>`);
      this.active = true;
    } else this.active = false;
    this.iconState = `judicial_visor_${this.active ? 1 : 0}`;
  }
}
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (!(item instanceof JudicialVisor)) return;
  item.aiming = false;
  item.updateStatus(false);
  user.removeAction(`visor${item.id}`);
});
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (result.handled || !(user instanceof Human)) return;
  const v = user.slots.glasses;
  if (!(v instanceof JudicialVisor) || !v.aiming) return;
  result.handled = true;
  if (user.incapacitated()) return void (v.aiming = false);
  if (!user.loc?.isTurf()) return;
  if (cheb(user, target) <= 7 && target.z === user.z) v.fire(user, target);
});

export class JudicialMarker extends Structure {
  override type = "/obj/effect/clockwork/judicial_marker";
  override density = false;
  caster: Mob | null = null;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
    this.lightRange = 1.4;
    this.lightPower = 2;
    this.lightColor = "#FE9C11";
    this.addTimer(() => this.blast(), 0);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  override takeDamage() {
    return 0;
  }
  override exAct() {}
  near(): Living[] {
    const t = this.getTurf();
    if (!t) return [];
    return [...world.mobs].filter((m): m is Living => m instanceof Living && m.z === t.z && cheb(m, t) <= 1);
  }
  /** judicialblast(): belligerent and a stumble now, then the explosion */
  blast() {
    this.playSound("sound/magic/magic_missile.ogg", 50, true);
    world.fx({ kind: "flick", id: this.id, state: "judicial_marker", duration: 1600 }, this);
    for (const c of this.near()) {
      if (!(c instanceof Carbon)) continue;
      const b = applyStatus(c, "belligerent");
      if (b) {
        b.expires = Date.now() + 3000;
        c.paralyze(5);
      }
    }
    this.addTimer(() => {
      this.name = "judicial blast";
      this.layer = 4.5;
      world.fx({ kind: "flick", id: this.id, state: "judicial_explosion", duration: 1300 }, this);
      this.lightColor = "#B451A1";
      this.addTimer(() => this.explode(), 13);
    }, clockState.ratvarApproaches ? 10 : 16);
  }
  explode() {
    this.name = "judicial explosion";
    this.playSound("sound/effects/explosion_distant.ogg", 100, true);
    this.lightRange = 0;
    let judged = 0;
    for (const l of this.near()) {
      if (isServant(l)) continue;
      const anti = antiMagicSource(l);
      if (anti) {
        if (anti instanceof Item) l.visibleMessage(`<span class='warning'>Strange energy flows into ${e(l.name)}'s ${e(anti.name)}!</span>`, `<span class='userdanger'>Your ${e(anti.name)} shields you from ${e(this.name)}!</span>`, undefined, l);
        continue;
      }
      l.paralyze(15);
      if (!isCultist(l)) l.visibleMessage(`<span class='warning'>${e(l.name)} is struck by a judicial explosion!</span>`, `<span class='userdanger'>${l instanceof Silicon ? "ERROR: Motor servos disabled by external source!" : "An unseen force slams you into the ground!"}</span>`, undefined, l);
      else {
        l.visibleMessage(`<span class='warning'>${e(l.name)} is struck by a judicial explosion!</span>`, "<span class='heavy_brass'>\"Keep an eye out, filth.\"</span><br><span class='userdanger'>A burst of heat crushes you against the ground!</span>", undefined, l);
        l.adjustFireStacks(2);
        l.igniteMob();
        l.adjustFireLoss(5);
      }
      judged++;
      if (!l.destroyed) l.adjustBruteLoss(20);
      log(LogCategory.Attack, `${this.caster?.ckey}/${this.caster?.name} struck ${l.ckey ?? "npc"}/${l.name} with a judicial blast`);
    }
    this.caster?.toChat(`<span class='brass'><b>${judged ? `Successfully judged <span class='neovgre'>${judged}</span>` : "Judged no"} heretic${judged === 1 ? "" : "s"}.</b></span>`);
    this.addTimer(() => this.qdel(), 3);
  }
}

// ---- clockwork armor: brass for servants only ----
type ArmorSet = Record<string, number>;
const ARMOR_NORMAL: Record<string, ArmorSet> = {
  head: { melee: 60, bullet: 70, laser: -25, energy: 0, bomb: 60, bio: 0, rad: 0, fire: 100, acid: 100 },
  suit: { melee: 60, bullet: 70, laser: -25, energy: 0, bomb: 60, bio: 0, rad: 0, fire: 100, acid: 100 },
  gloves: { melee: 80, bullet: 70, laser: -25, energy: 0, bomb: 60, bio: 0, rad: 0, fire: 100, acid: 100 },
};
const ARMOR_HERALD: ArmorSet = { melee: 70, bullet: 80, laser: -15, energy: 25, bomb: 70, bio: 0, rad: 0, fire: 100, acid: 100 };
const ARMOR_RATVAR: ArmorSet = { melee: 100, bullet: 100, laser: 100, energy: 100, bomb: 100, bio: 100, rad: 100, fire: 100, acid: 100 };
export class ClockworkArmor extends Clothing {
  piece: "head" | "suit" | "gloves" | "shoes" = "suit";
  override initialize() {
    super.initialize();
    this.piece = this.isType("/obj/item/clothing/head") ? "head" : this.isType("/obj/item/clothing/gloves") ? "gloves" : this.isType("/obj/item/clothing/shoes") ? "shoes" : "suit";
    clockObjects.add(this);
    this.ratvarAct();
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  ratvarAct() {
    if (this.piece === "shoes") {
      this.noslip = !!clockState.ratvarAwakens;
      return;
    }
    const set = clockState.ratvarAwakens ? ARMOR_RATVAR : clockState.ratvarApproaches && this.piece !== "gloves" ? ARMOR_HERALD : ARMOR_NORMAL[this.piece];
    this.armor = { ...set };
    const sealed = !!clockState.ratvarAwakens || (clockState.ratvarApproaches && this.piece !== "gloves");
    this.clothingFlags = sealed ? this.clothingFlags | 4 : this.clothingFlags & ~4;
    this.maxHeatProtectionTemperature = sealed ? 35000 : 0;
    this.minColdProtectionTemperature = sealed ? 2 : 0;
  }
  override mobCanEquip(user: Mob, slot: string) {
    if (!isServant(user)) return false;
    return super.mobCanEquip(user, slot);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    const worn = { head: "head", suit: "wear_suit", gloves: "gloves", shoes: "shoes" }[this.piece];
    if (slot !== worn || isServant(user) || !(user instanceof Living)) return;
    const where = { head: ["it flickers off their head!", "The helmet flickers off your head, leaving only nausea!"], suit: ["it flickers off their body!", "The cuirass flickers off your body, leaving only nausea!"], gloves: ["it flickers off their arms!", "The gauntlets flicker off your arms, leaving only nausea!"], shoes: ["it flickers off their feet!", "The treads flicker off your feet, leaving only nausea!"] }[this.piece];
    if (!isCultist(user)) {
      user.toChat("<span class='heavy_brass'>\"Now now, this is for my servants, not you.\"</span>");
      user.visibleMessage(`<span class='warning'>As ${e(user.name)} puts ${e(this.name)} on, ${where[0]}</span>`, `<span class='warning'>${where[1]}</span>`, undefined, user);
      (user as Living & { vomit?(n?: number): void }).vomit?.(20);
    } else {
      user.emote("scream");
      if (this.piece === "head") {
        user.toChat("<span class='heavy_brass'>\"Do you have a hole in your head? You're about to.\"</span><br><span class='userdanger'>The helmet tries to drive a spike through your head as you scramble to remove it!</span>");
        user.applyDamage(30, "brute", "head");
        user.adjustBrainLoss(30);
      } else if (this.piece === "suit") {
        user.toChat("<span class='heavy_brass'>\"I think this armor is too hot for you to handle.\"</span><br><span class='userdanger'>The cuirass emits a burst of flame as you scramble to get it off!</span>");
        user.applyDamage(15, "burn", "chest");
        user.adjustFireStacks(2);
        user.igniteMob();
      } else if (this.piece === "gloves") {
        user.toChat("<span class='heavy_brass'>\"Did you like having arms?\"</span><br><span class='userdanger'>The gauntlets suddenly squeeze tight, crushing your arms before you manage to get them off!</span>");
        user.applyDamage(7, "brute", "l_arm");
        user.applyDamage(7, "brute", "r_arm");
      } else {
        user.toChat("<span class='heavy_brass'>\"Let's see if you can dance with these.\"</span><br><span class='userdanger'>The treads turn searing hot as you scramble to get them off!</span>");
        user.applyDamage(7, "burn", "l_leg");
        user.applyDamage(7, "burn", "r_leg");
      }
    }
    this.addTimer(() => {
      if (user.holds(this)) {
        user.unequip(this, true);
        this.forceMove(user.getTurf());
      }
    }, 1);
  }
}
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof ClockworkArmor) o.ratvarAct();
});
/** Clockwork Armaments: a full set of brass, every three minutes */
function armaments(user: Mob, state: { cooldown: number }) {
  if (!isServant(user) || !(user instanceof Human)) return;
  if (state.cooldown > Date.now()) return user.toChat(`<span class='warning'>You can't summon your armor again for ${Math.ceil((state.cooldown - Date.now()) / 1000)} seconds!</span>`);
  if (user.incapacitated()) return;
  let n = 0;
  const better = (i: Item) => i instanceof ClockworkArmor || (!clockState.ratvarAwakens && (i.isType("/obj/item/clothing/suit/space") || i.isType("/obj/item/clothing/head/helmet/space") || i.isType("/obj/item/clothing/shoes/magboots")));
  for (const [slot, path] of [["wear_suit", "/obj/item/clothing/suit/armor/clockwork"], ["head", "/obj/item/clothing/head/helmet/clockwork"], ["gloves", "/obj/item/clothing/gloves/clockwork"], ["shoes", "/obj/item/clothing/shoes/clockwork"]] as const) {
    const old = user.slots[slot];
    if (old) {
      if (better(old)) continue;
      user.unequip(old);
      old.forceMove(user.getTurf());
    }
    const piece = world.spawn<Item>(path, user.getTurf());
    if (user.equipToSlot(piece, slot, true)) n++;
    else piece.qdel();
  }
  if (n) {
    user.visibleMessage(`<span class='warning'>Strange armor appears on ${e(user.name)}!</span>`, "<span class='heavy_brass'>A bright shimmer runs down your body, equipping you with Ratvarian armor.</span>", undefined, user);
    user.playSound("sound/magic/clockwork/fellowship_armory.ogg", 15 * n, true);
  }
  state.cooldown = Date.now() + CLOCKWORK_ARMOR_COOLDOWN * 100;
}

// ---- the Ratvarian spear, and calling it to hand ----
export class RatvarianSpear extends ClockworkItem {
  override type = "/obj/item/clockwork/weapon/ratvarian_spear";
  bonusBurn = 5;
  binding: SpearBinding | null = null;
  override initialize() {
    super.initialize();
    this.ratvarAct();
  }
  ratvarAct() {
    if (clockState.ratvarAwakens) {
      this.force = 20;
      this.bonusBurn = 10;
      this.throwforce = 40;
      this.armourPenetration = 50;
    } else {
      this.force = 15;
      this.bonusBurn = 5;
      this.throwforce = 25;
      this.armourPenetration = 10;
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push(`<span class='inathneq_small'>Attacks on living non-Servants will generate <b>${this.bonusBurn}</b> units of vitality.</span>`);
      if (!(user instanceof Cyborg)) out.push("<span class='brass'>Throwing the spear will do massive damage, break the spear, and knock down the target.</span>");
    }
    return out;
  }
  override attack(target: Mob, user: Mob) {
    const r = super.attack(target, user);
    if (target instanceof Living && !target.destroyed && target.stat !== Stat.Dead && !antiMagicSource(target) && !isServant(target)) {
      let bonus = this.bonusBurn;
      if (target instanceof Silicon) {
        target.visibleMessage(`<span class='warning'>${e(target.name)} shudders violently at ${e(this.name)}'s touch!</span>`, "<span class='userdanger'>ERROR: Temperature rising!</span>", undefined, target);
        bonus *= 5;
      } else if (isCultist(target) || target.isType("/mob/living/simple_animal/hostile/construct")) {
        target.toChat(`<span class='userdanger'>Your body flares with agony at ${e(this.name)}'s presence!</span>`);
        bonus *= 3;
      }
      clockState.vitality += target.adjustFireLoss(bonus);
    }
    return r;
  }
  throwImpact(hit: Atom) {
    const t = hit.getTurf();
    if (!(hit instanceof Living)) return;
    if (isServant(hit)) {
      if (hit.putInHands(this)) hit.visibleMessage(`<span class='warning'>${e(hit.name)} catches ${e(this.name)} out of the air!</span>`);
      else hit.visibleMessage(`<span class='warning'>${e(this.name)} bounces off of ${e(hit.name)}, as if repelled by an unseen force!</span>`);
      return;
    }
    if (!antiMagicSource(hit)) {
      hit.paralyze(hit instanceof Silicon || isCultist(hit) ? 100 : 40);
      clockState.vitality += hit.adjustFireLoss(this.bonusBurn * 3);
    }
    this.breakSpear(t);
  }
  breakSpear(t?: Turf | null) {
    t ??= this.getTurf();
    if (t) {
      t.visibleMessage(`<span class='warning'>${e(this.name)} ${pick(["cracks in two and fades away", "snaps in two and dematerializes"])}!</span>`);
      world.spawn("/obj/effect/temp_visual/ratvar/spearbreak", t);
    }
    this.binding?.reset(RATVARIAN_SPEAR_COOLDOWN);
    this.qdel();
  }
}
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof RatvarianSpear) o.ratvarAct();
});
/** call_weapon: summon, recall or dismiss a bound weapon */
export class SpearBinding {
  cooldown = 0;
  weapon: RatvarianSpear | null = null;
  constructor(public owner: Mob) {}
  activate() {
    const o = this.owner;
    if (!isServant(o)) return;
    if (this.cooldown > Date.now()) return o.toChat(`<span class='warning'>Your spear is still reforming! (${Math.ceil((this.cooldown - Date.now()) / 1000)}s)</span>`);
    if (o instanceof Living && o.incapacitated()) return;
    if (!o.held.some((h) => !h)) return o.toChat("<span class='warning'>You need an empty hand to call forth your Ratvarian spear!</span>");
    const w = this.weapon;
    if (w && !w.destroyed) {
      if (w.loc === o || o.holds(w)) {
        o.visibleMessage(`<span class='danger'>${e(o.name)}'s ${e(w.name)} flickers and disappears!</span>`, `<span class='brass'>You dismiss ${e(w.name)}.</span>`, undefined, o);
        this.reset(RATVARIAN_SPEAR_COOLDOWN * 0.5);
        return;
      }
      w.visibleMessage(`<span class='warning'>${e(w.name)} suddenly flickers and disappears!</span>`);
      o.visibleMessage(`<span class='danger'>A ${e(w.name)} suddenly flickers into ${e(o.name)}'s hands!</span>`, `<span class='brass'>You recall ${e(w.name)} to you.</span>`, undefined, o);
      if (w.loc instanceof Mob) w.loc.unequip(w, true);
    } else {
      this.weapon = world.spawn<RatvarianSpear>("/obj/item/clockwork/weapon/ratvarian_spear", o.getTurf());
      this.weapon.binding = this;
      o.visibleMessage(`<span class='warning'>A ${e(this.weapon.name)} materializes in ${e(o.name)}'s hands!</span>`, `<span class='brass'>You call forth your ${e(this.weapon.name)}!</span>`, undefined, o);
    }
    this.weapon!.forceMove(o.getTurf());
    o.putInHands(this.weapon!);
  }
  reset(cooldownDs: number) {
    this.cooldown = Date.now() + cooldownDs * 100;
    const w = this.weapon;
    this.weapon = null;
    if (w && !w.destroyed) {
      if (w.loc instanceof Mob) w.loc.unequip(w, true);
      w.binding = null;
      w.qdel();
    }
  }
}

// ---- spatial gateways ----
export class SpatialGateway extends Structure {
  override type = "/obj/effect/clockwork/spatial_gateway";
  override density = true;
  sender = true;
  bothWays = false;
  lifetime = 25;
  uses = 1;
  linked: SpatialGateway | null = null;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
    this.addTimer(() => this.checkSetup(), 1);
  }
  override destroy() {
    clockObjects.delete(this);
    super.destroy();
  }
  checkSetup() {
    if (!this.linked) return void this.qdel();
    this.addTimer(() => this.destroyed || this.qdel(), this.lifetime);
  }
  setup(b: SpatialGateway, duration: number, uses: number, twoWay = false) {
    if (!duration || !uses) return false;
    this.linked = b;
    b.linked = this;
    if (twoWay) this.bothWays = b.bothWays = true;
    else {
      this.sender = true;
      b.sender = false;
      b.density = false;
    }
    this.lifetime = b.lifetime = duration;
    this.uses = b.uses = uses;
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push(`<span class='brass'>A gateway in reality. It can ${this.bothWays ? "both send and receive objects" : `only ${this.sender ? "send" : "receive"} objects`}.</span>`);
      out.push(`<span class='brass'>It has ${this.uses} use${this.uses === 1 ? "" : "s"} remaining.</span>`);
    }
    return out;
  }
  override takeDamage() {
    return 0;
  }
  override attackGhost(user: Mob) {
    const t = this.linked?.getTurf();
    if (t) user.forceMove(t);
    return true;
  }
  override attackHand(user: Mob) {
    if (!this.uses || !(user instanceof Living)) return false;
    const pulled = user.pulling;
    if (pulled instanceof Living && user.intent === "grab" && !pulled.buckledTo && !pulled.anchored) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} shoves ${e(pulled.name)} into ${e(this.name)}!</span>`, `<span class='danger'>You shove ${e(pulled.name)} into ${e(this.name)}!</span>`, undefined, user);
      user.stopPulling();
      this.pass(pulled);
      return true;
    }
    if (user.incapacitated()) return false;
    user.visibleMessage(`<span class='warning'>${e(user.name)} climbs through ${e(this.name)}!</span>`, `<span class='danger'>You brace yourself and step through ${e(this.name)}...</span>`, undefined, user);
    this.pass(user);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/nullrod")) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} dispels ${e(this.name)} with ${e(item.name)}!</span>`, `<span class='danger'>You close ${e(this.name)} with ${e(item.name)}!</span>`, undefined, user);
      this.linked?.qdel();
      this.qdel();
      return true;
    }
    if (item.isType("/obj/item/clockwork/slab")) return user.toChat("<span class='heavy_brass'>\"I don't think you want to drop your slab into that.\"<br>\"If you really want to, try throwing it.\"</span>"), true;
    if (this.uses && user.unequip(item)) {
      item.forceMove(this.getTurf());
      user.visibleMessage(`<span class='warning'>${e(user.name)} drops ${e(item.name)} into ${e(this.name)}!</span>`, `<span class='danger'>You drop ${e(item.name)} into ${e(this.name)}!</span>`, undefined, user);
      this.pass(item, true);
      return true;
    }
    return false;
  }
  override exAct(severity: number) {
    if (severity !== 1 || !this.uses) return;
    for (const g of [this, this.linked]) {
      if (!g) continue;
      g.uses = 0;
      g.visibleMessage(`<span class='warning'>${e(g.name)} is disrupted!</span>`);
      g.addTimer(() => g.destroyed || g.qdel(), 10);
    }
  }
  override bumpedBy(a: Movable) {
    if (!a.destroyed) this.pass(a);
  }
  pass(a: Movable, noCost = false) {
    const other = this.linked;
    if (!other || other.destroyed) return void this.qdel(), false;
    if (!this.sender) return this.visibleMessage(`<span class='warning'>${e(a.name)} bounces off ${e(this.name)}!</span>`), false;
    if (!this.uses) return false;
    const dest = other.getTurf();
    if (!dest || !doTeleport(a, dest, { forceMove: true, channel: TELEPORT_CHANNEL_CULT })) {
      this.visibleMessage(`<span class='warning'>${e(a.name)} bounces off ${e(this.name)}!</span>`);
      return false;
    }
    if (a instanceof Living) a.toChat(`<span class='warning'><b>You pass through ${e(this.name)} and appear elsewhere!</b></span>`);
    other.visibleMessage(`<span class='warning'>A shape appears in ${e(other.name)} before emerging!</span>`);
    this.playSound("sound/effects/empulse.ogg", 50, true);
    other.playSound("sound/effects/empulse.ogg", 50, true);
    if (!noCost) {
      this.uses = Math.max(0, this.uses - 1);
      other.uses = Math.max(0, other.uses - 1);
    }
    if (!this.uses) {
      this.density = other.density = false;
      this.addTimer(() => {
        if (!this.uses) {
          this.qdel();
          other.qdel();
        }
      }, 10);
    }
    return true;
  }
}
/** procure_gateway(): pick a servant or obelisk, and tear a rift to it */
interface GatewayRequest { invoker: Living; source: Atom; duration: number; uses: number; twoWay: boolean; targets: Map<string, Atom>; resolve(ok: boolean): void }
const gatewayRequests = new Map<Mob, GatewayRequest>();
export function procureGateway(source: Atom, invoker: Living, duration: number, uses: number, twoWay = false): Promise<boolean> {
  const targets = new Map<string, Atom>();
  const isObelisk = (a: Atom) => a.isType("/obj/structure/destructible/clockwork/powered/clockwork_obelisk");
  for (const o of clockObjects) if (isObelisk(o) && cheb(o, invoker) > 1 && o !== source && (o as Structure).anchored && world.level(o.z)?.trait !== "away") targets.set(`${o.getTurf()?.area.name ?? "somewhere"} ${o.name} (${o.id})`, o);
  for (const m of world.mobs) if (m instanceof Living && m.stat === Stat.Conscious && isServant(m) && (m.z !== invoker.z || cheb(m, invoker) > 1) && world.level(m.z)?.trait !== "away") targets.set(`${m.name} (${m.realName ?? m.name}) [${m.id}]`, m);
  if (!targets.size) return invoker.toChat("<span class='warning'>There are no other eligible targets for a Spatial Gateway!</span>"), Promise.resolve(false);
  return new Promise((resolve) => {
    gatewayRequests.get(invoker)?.resolve(false);
    gatewayRequests.set(invoker, { invoker, source, duration, uses, twoWay, targets, resolve });
    invoker.client?.openWindow({ id: "picker:spatialgateway", kind: "picker", title: "Choose a target to form a rift to.", width: 340, height: 360, data: { ui: "spatialgateway", action: "pick", arg: "choice", options: [...targets.keys()].map((k) => ({ id: k, name: k.replace(/ [([]\d+[)\]]$/, "") })) } });
  });
}
export function openGateway(req: GatewayRequest, key: string) {
  gatewayRequests.delete(req.invoker);
  const { invoker, source } = req;
  const target = req.targets.get(key);
  let { duration, uses } = req;
  if (!target || target.destroyed) return invoker.toChat("<span class='warning'>That target no longer exists!</span>"), false;
  if (!isServant(invoker) || invoker.incapacitated() || (source instanceof Item && invoker.getActiveHeld() !== source) || !invoker.canSpeak()) return false;
  if (target instanceof Living) {
    if (!isServant(target)) return invoker.toChat("<span class='warning'>That target is no longer a Servant!</span>"), false;
    if (target.stat !== Stat.Conscious) return invoker.toChat("<span class='warning'>That Servant is no longer conscious!</span>"), false;
  }
  const isObelisk = (a: Atom) => a.isType("/obj/structure/destructible/clockwork/powered/clockwork_obelisk");
  const srcObelisk = isObelisk(source);
  const tgtObelisk = isObelisk(target);
  if (srcObelisk) {
    const so = source as ClockworkStructure & { active?: boolean };
    if (!so.anchored) return invoker.toChat(`<span class='warning'>${e(source.name)} is no longer secured!</span>`), false;
    if (so.active) return invoker.toChat(`<span class='warning'>${e(source.name)} is now sustaining a gateway!</span>`), false;
  }
  if (tgtObelisk) {
    const to = target as ClockworkStructure & { active?: boolean };
    if (!to.anchored) return invoker.toChat(`<span class='warning'>That ${e(target.name)} is no longer secured!</span>`), false;
    if (to.active) return invoker.toChat(`<span class='warning'>That ${e(target.name)} is sustaining a gateway, and cannot receive another!</span>`), false;
    const eff = to.efficiencyMod();
    uses = Math.round(uses * 2 * eff);
    duration = Math.round(duration * 2 * eff);
    to.active = true;
  }
  const step = (a: Atom) => {
    const t = a.getTurf();
    if (!t) return null;
    const d = a.dir;
    return world.turfAt(t.x + (d & 4 ? 1 : d & 8 ? -1 : 0), t.y + (d & 1 ? 1 : d & 2 ? -1 : 0), t.z) ?? t;
  };
  const here = srcObelisk ? source.getTurf() : step(invoker);
  const there = tgtObelisk ? target.getTurf() : step(target);
  if (!here || !there) return false;
  invoker.visibleMessage(`<span class='warning'>The air in front of ${e(invoker.name)} ripples before suddenly tearing open!</span>`, `<span class='brass'>With a word, you rip open a ${req.twoWay ? "two-way" : "one-way"} rift to ${e(key.replace(/ [([]\d+[)\]]$/, ""))}. It will last for ${Math.round(duration / 10)} seconds and has ${uses} use${uses > 1 ? "s" : ""}.</span>`, undefined, invoker);
  const s1 = world.spawn<SpatialGateway>("/obj/effect/clockwork/spatial_gateway", here);
  const s2 = world.spawn<SpatialGateway>("/obj/effect/clockwork/spatial_gateway", there);
  s1.setup(s2, duration, uses, req.twoWay);
  s2.visibleMessage(`<span class='warning'>The air in front of ${e(target.name)} ripples before suddenly tearing open!</span>`);
  return true;
}
registerUI("spatialgateway", (p, _action, params) => {
  const m = p.mob;
  const req = m ? gatewayRequests.get(m) : null;
  if (!req) return;
  req.resolve(openGateway(req, String(params.choice ?? "")));
});

// ---- the Script scripture (scripture_scripts.dm) ----
addScripture({
  id: "replica_fabricator", name: "Replica Fabricator", descname: "Creates Brass and Converts Objects",
  desc: "Forms a device that, when used on certain objects, replaces them with their Ratvarian equivalents. It requires power to function.",
  usageTip: "Clockwork Walls cause nearby Tinkerer's Caches to generate components passively, making this a vital tool. Clockwork Floors heal toxin damage in Servants standing on them.",
  invocations: ["With this device...", "...his presence shall be made known."], channelTime: 20, powerCost: 250, whispered: true,
  tier: SCRIPTURE_SCRIPT, primary: HIEROPHANT_ANSIBLE, sortPriority: 1, important: true, quickbind: true,
  quickbindDesc: "Creates a Replica Fabricator, which can convert various objects to Ratvarian variants.",
  ...createObject({ path: "/obj/item/clockwork/replica_fabricator", spaceAllowed: true, creator: "<span class='brass'>You form a replica fabricator.</span>" }),
});
addScripture({
  id: "ocular_warden", name: "Ocular Warden", descname: "Structure, Turret",
  desc: "Forms an automatic short-range turret which will automatically attack nearby unrestrained non-Servants that can see it.",
  usageTip: "Although powerful, the warden is very fragile and should optimally be placed behind barricades.",
  invocations: ["Guardians of Engine...", "...judge those who would harm us!"], channelTime: 100, powerCost: 250,
  tier: SCRIPTURE_SCRIPT, primary: HIEROPHANT_ANSIBLE, sortPriority: 2, quickbind: true,
  quickbindDesc: "Creates an Ocular Warden, which will automatically attack nearby unrestrained non-Servants that can see it.",
  ...createObject({
    path: "/obj/structure/destructible/clockwork/ocular_warden", onePerTile: true, spaceAllowed: true, putInHands: false,
    creator: "<span class='brass'>You form an ocular warden, which will automatically attack nearby unrestrained non-Servants that can see it.</span>",
    observer: "<span class='warning'>A brass eye takes shape and slowly rises into the air, its red iris glaring!</span>",
    check(r: Recital) {
      for (const o of clockObjects) if (o instanceof OcularWarden && o.z === r.invoker.z && cheb(o, r.invoker) <= OCULAR_WARDEN_EXCLUSION_RANGE) return r.invoker.toChat("<span class='neovgre'>You sense another ocular warden too near this location. Placing another this close would cause them to fight.</span>"), false;
      return true;
    },
  }),
});
addScripture({
  id: "vitality_matrix", name: "Vitality Matrix", descname: "Trap, Damage to Healing",
  desc: "Places a sigil that drains life from any living non-Servants that cross it, producing Vitality. Servants that cross it, however, will be healed using existing Vitality. Dead Servants can be revived by this sigil at a cost of 150 Vitality.",
  usageTip: "The sigil will be consumed upon reviving a Servant.",
  invocations: ["Divinity, siphon their essence...", "...for this shell to consume."], channelTime: 60, powerCost: 1000, whispered: true,
  tier: SCRIPTURE_SCRIPT, primary: HIEROPHANT_ANSIBLE, sortPriority: 3, quickbind: true,
  quickbindDesc: "Creates a Vitality Matrix, which drains non-Servants on it to heal Servants that cross it.",
  ...createObject({
    path: "/obj/effect/clockwork/sigil/vitality", onePerTile: true,
    creator: "<span class='brass'>A vitality matrix appears below you. It will drain life from non-Servants and heal Servants that cross it.</span>",
    check(r: Recital) {
      for (const o of clockObjects) if (o.isType("/obj/effect/clockwork/sigil/vitality") && o.z === r.invoker.z && cheb(o, r.invoker) <= 1) return r.invoker.toChat("<span class='danger'>Vitality matrices placed next to each other could interfere and cause a feedback loop! Move away from the other ones!</span>"), false;
      return true;
    },
  }),
});
addScripture({
  id: "judicial_visor", name: "Judicial Visor", descname: "Delayed Area Knockdown Glasses",
  desc: "Creates a visor that can smite an area, applying Belligerent and briefly stunning. The smote area will explode after 3 seconds.",
  usageTip: "The visor has a thirty-second cooldown once used.",
  invocations: ["Grant me the flames of Engine!"], channelTime: 10, powerCost: 400, whispered: true,
  tier: SCRIPTURE_SCRIPT, primary: BELLIGERENT_EYE, sortPriority: 4, quickbind: true,
  quickbindDesc: "Creates a Judicial Visor, which can smite an area, applying Belligerent and briefly stunning.",
  ...createObject({ path: "/obj/item/clothing/glasses/judicial_visor", spaceAllowed: true, creator: "<span class='brass'>You form a judicial visor, which is capable of smiting a small area.</span>" }),
});
const armamentStates = new WeakMap<Mob, { cooldown: number }>();
const spearBindings = new WeakMap<Mob, SpearBinding>();
export function bindArmaments(m: Mob) {
  const state = { cooldown: 0 };
  armamentStates.set(m, state);
  const binding = new SpearBinding(m);
  spearBindings.set(m, binding);
  m.addAction({ id: "clock_armaments", name: "Clockwork Armaments", icon: CLOCK_ICON, state: "clockwork_armor", bg: "bg_clock", theme: "clockcult", use: (u) => armaments(u, state) });
  m.addAction({ id: "clock_spear", name: "Call Spear", icon: CLOCK_ICON, state: "ratvarian_spear", bg: "bg_clock", theme: "clockcult", use: () => binding.activate() });
}
export function spearBindingOf(m: Mob) {
  return spearBindings.get(m) ?? null;
}
addScripture({
  id: "clockwork_armaments", name: "Clockwork Armaments", descname: "Summonable Armor and Weapons",
  desc: "Allows the invoker to summon clockwork armor and a Ratvarian spear at will. The spear's attacks will generate Vitality, used for healing.",
  usageTip: "Throwing the spear at a mob will do massive damage and knock them down, but break the spear. You will need to wait for 30 seconds before resummoning it.",
  invocations: ["Grant me armaments...", "...from the forge of Armorer!"], channelTime: 20, powerCost: 250, whispered: true,
  tier: SCRIPTURE_SCRIPT, primary: VANGUARD_COGWHEEL, sortPriority: 5, important: true, quickbind: true,
  quickbindDesc: "Permanently binds clockwork armor and a Ratvarian spear to you.",
  check(r) {
    if (r.invoker.actions.some((a) => a.id === "clock_spear")) return r.invoker.toChat("<span class='warning'>You have already bound a Ratvarian spear to yourself!</span>"), false;
    return r.invoker instanceof Human;
  },
  effect(r) {
    r.invoker.visibleMessage(`<span class='warning'>A shimmer of yellow light infuses ${e(r.invoker.name)}!</span>`, "<span class='brass'>You bind clockwork equipment to yourself. Use Clockwork Armaments and Call Spear to summon them.</span>", undefined, r.invoker);
    bindArmaments(r.invoker);
    return true;
  },
});
addScripture({
  id: "spatial_gateway", name: "Spatial Gateway", descname: "Teleport Gate",
  desc: "Tears open a miniaturized gateway in spacetime to any conscious servant that can transport objects or creatures to its destination. Each servant assisting in the invocation adds one additional use and four additional seconds to the gateway's uses and duration.",
  usageTip: "This gateway is strictly one-way and will only allow things through the invoker's portal.",
  invocations: ["Spatial Gateway...", "...activate!"], channelTime: 80, powerCost: 400, multipleInvokers: true, multipleOptional: true,
  tier: SCRIPTURE_SCRIPT, primary: GEIS_CAPACITOR, sortPriority: 6, quickbind: true,
  quickbindDesc: "Allows you to create a one-way Spatial Gateway to a living Servant or Clockwork Obelisk.",
  check(r) {
    if (!r.invoker.loc?.isTurf()) return r.invoker.toChat("<span class='warning'>You must not be inside an object to use this scripture!</span>"), false;
    let others = 0;
    for (const m of world.mobs) if (m instanceof Living && isServant(m) && m.stat === Stat.Conscious && m !== r.invoker) others++;
    for (const o of clockObjects) if (o.isType("/obj/structure/destructible/clockwork/powered/clockwork_obelisk") && (o as Structure).anchored) others++;
    if (!others) return r.invoker.toChat("<span class='warning'>There are no other conscious servants or anchored clockwork obelisks!</span>"), false;
    return true;
  },
  effect(r) {
    let uses = 0;
    let duration = 0;
    for (const m of world.mobsInView(r.invoker, 1)) if (m instanceof Living && cheb(m, r.invoker) <= 1 && m.stat === Stat.Conscious && isServant(m)) {
      uses++;
      duration += 40;
    }
    if (clockState.ratvarAwakens) {
      uses = Math.max(uses, 100);
      duration = Math.max(duration, 100);
    }
    return procureGateway(r.slab, r.invoker, duration, uses);
  },
});

// ---- cyborg-only scripture (scripture_cyborg.dm) ----
const vanguardActive = (m: Living) => (m.stunAbsorption.get("vanguard")?.endTime ?? 0) > Date.now();
addScripture({
  id: "linked_vanguard", name: "Linked Vanguard", descname: "Shared Stun Immunity", hidden: true,
  desc: "Grants Vanguard to the invoker and a target Servant.", usageTip: "",
  invocations: ["Shield us...", "...from darkness!"], channelTime: 30, powerCost: 5,
  tier: SCRIPTURE_SCRIPT, primary: VANGUARD_COGWHEEL, sortPriority: 99, quickbind: false,
  quickbindDesc: "Allows you to grant a Servant and yourself stun immunity, as the Vanguard scripture.<br><b>Click your slab to disable.</b>",
  check(r) {
    if (!clockState.ratvarAwakens && vanguardActive(r.invoker)) return r.invoker.toChat("<span class='warning'>You are already shielded by a Vanguard!</span>"), false;
    return true;
  },
  async effect(r) {
    if (clockState.ratvarAwakens) {
      for (const m of world.mobsInView(r.invoker, 7)) if (m instanceof Living && m.stat !== Stat.Dead && isServant(m)) applyStatus(m, "vanguard");
      return true;
    }
    return rangedAbility({
      overlay: "vanguard", timeout: 50,
      message: "<span class='inathneq_small'><i>You charge the clockwork slab with defensive strength.</i><br><b>Left-click a fellow Servant or yourself to grant Vanguard!<br>Click your slab to cancel.</b></span>",
      click(a, target) {
        const u = a.user;
        if (!(target instanceof Living) || !world.mobsInView(u, 7).includes(target)) return false;
        if (!isServant(target)) return u.toChat(`<span class='inathneq'>"${e(target.name)} does not yet serve Ratvar."</span>`), false;
        if (target.stat === Stat.Dead) return u.toChat(`<span class='inathneq'>"They're dead. ${e(text2ratvar("Oh, child. To have your life cut short..."))}"</span>`), false;
        if (vanguardActive(target)) return u.toChat("<span class='inathneq'>\"They're already shielded by a Vanguard.\"</span>"), false;
        a.successful = true;
        let other: Living = target;
        if (target === u) other = world.mobsInView(u, 7).find((m): m is Living => m instanceof Living && m !== u && m.stat !== Stat.Dead && isServant(m) && !vanguardActive(m)) ?? u;
        applyStatus(other, "vanguard");
        if (other !== u) applyStatus(u, "vanguard");
        clockworkSay(u, text2ratvar("Shield us from darkness!"));
        return true;
      },
    })(r);
  },
});
addScripture({
  id: "judicial_marker", name: "Judicial Marker", descname: "Area Smite", hidden: true,
  desc: "Places a judicial marker at a target location.", usageTip: "",
  invocations: ["May heathens...", "...kneel under our force!"], channelTime: 30, powerCost: 5,
  tier: SCRIPTURE_SCRIPT, primary: BELLIGERENT_EYE, sortPriority: 99, quickbind: false,
  quickbindDesc: "Allows you to smite an area, applying Belligerent and briefly stunning.<br><b>Click your slab to disable.</b>",
  effect: rangedAbility({
    overlay: "judicial", timeout: 50,
    message: "<span class='neovgre_small'><i>You charge the clockwork slab with judicial force.</i><br><b>Left-click a target to place a Judicial Marker!<br>Click your slab to cancel.</b></span>",
    click(a, target) {
      const u = a.user;
      if (target.z !== u.z || cheb(u, target) > 7) return false;
      a.successful = true;
      clockworkSay(u, text2ratvar("Kneel, heathens!"));
      u.visibleMessage(`<span class='warning'>${e(u.name)}'s eyes fire a stream of energy at ${e(target.name)}, creating a strange mark!</span>`, `<span class='heavy_brass'>You direct the judicial force to ${e(target.name)}.</span>`, undefined, u);
      const t = target.getTurf();
      if (t) {
        const marker = world.spawn<JudicialMarker>("/obj/effect/clockwork/judicial_marker", t);
        marker.caster = u;
      }
      return true;
    },
  }),
});

void hasStatus;
void Window;
registerType("/obj/item/clockwork/replica_fabricator", ReplicaFabricator);
registerType("/obj/machinery/door/airlock/clockwork", ClockworkAirlock);
registerType("/obj/structure/destructible/clockwork/wall_gear", WallGear);
registerType("/obj/structure/destructible/clockwork/ocular_warden", OcularWarden);
registerType("/obj/item/clothing/glasses/judicial_visor", JudicialVisor);
registerType("/obj/effect/clockwork/judicial_marker", JudicialMarker);
registerType("/obj/item/clothing/head/helmet/clockwork", ClockworkArmor);
registerType("/obj/item/clothing/suit/armor/clockwork", ClockworkArmor);
registerType("/obj/item/clothing/gloves/clockwork", ClockworkArmor);
registerType("/obj/item/clothing/shoes/clockwork", ClockworkArmor);
registerType("/obj/item/clockwork/weapon/ratvarian_spear", RatvarianSpear);
registerType("/obj/effect/clockwork/spatial_gateway", SpatialGateway);

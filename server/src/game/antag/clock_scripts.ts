// The clockwork cult's Script tier and the things it makes. Ported from clock_scriptures/scripture_scripts.dm and
// scripture_cyborg.dm, clock_items/replica_fabricator.dm with clock_helpers/fabrication_helpers.dm, ocular_warden.dm,
// judicial_visor.dm, clockwork_armor.dm, clock_weapons/ratvarian_spear.dm and _call_weapon.dm, spatial_gateway.dm
// and wall_gear.dm; plus the clockwork floor, wall and pinion airlock behaviour (misc_floor.dm, airlock_types.dm).
import { hostileMachineClasses } from "../mobs/hostile_machines";
import { playSoundLocal } from "../../engine/sound";
import { Helmet } from "../items/uniforms";
import { Effect } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { NODECONSTRUCT_1, ON_FIRE, FAILED_UNFASTEN, SUCCESSFUL_UNFASTEN } from "../../engine/obj";
import { antiMagicCheck } from "../combat/anti_magic";
import { Bible, bibleCheck } from "../religion/religion";
import { CLICK_CD_CLICK_ABILITY, Mob, Stat, type ClickIntercept } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable, ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Window } from "../objects/windows";
import { Grille } from "../objects/grilles";
import { Living } from "../mobs/living";
import { Carbon, Human, isBlockedTurf } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Silicon, Cyborg } from "../mobs/silicon";
import { AIStatus, HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { mechasList, type Mecha } from "../mecha/mecha";
import { SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Airlock } from "../machinery/airlock";
import { Windoor } from "../machinery/doors";
import { Shoes, Gloves, Clothing } from "../items/items";
import { applyStatus } from "../status_effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { aAn, pick, prob, pThem, pTheyre } from "../util";
import { Drone } from "../mobs/drone";
import { Toolbox } from "../items/fancy";
import { SOUTH } from "@vmstation/shared";
import { Stack, newStack } from "../items/items";
import { Trait } from "../../engine/traits";
import { initial, pathOf, resolvedVars } from "../../engine/typetree";
import { ActionCheck, InnateAction, actionsOf } from "../action";
import { isCultist } from "./cult";
import {
  clockState, clockObjects, isServant, adjustClockworkPower, hasClockworkPower, displayPower, text2ratvar, clockworkSay,
  ClockworkStructure, changeConstructionValue, ratvarAct, POWER_FLOOR, POWER_WALL_MINUS_FLOOR, POWER_WALL_TOTAL, POWER_METAL, POWER_ROD, POWER_PLASTEEL, POWER_STANDARD,
  POWER_GEAR, CLOCKCULT_POWER_UNIT, MIN_CLOCKCULT_POWER, OCULAR_WARDEN_EXCLUSION_RANGE, CLOCKWORK_ARMOR_COOLDOWN, RATVARIAN_SPEAR_COOLDOWN,
} from "./clockcult";
import { ClockworkItem } from "./clock_slab";
import { Girder,  GirderState } from "../objects/girders";
import {
  ClockworkScripture, CreateObjectScripture, RangedAbilityScripture, SlabAbility, hasVanguard, registerScripture,
} from "./clock_scripture";
import { globalProc } from "../../engine/datum";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// ---- the replica fabricator (replica_fabricator.dm, fabrication_helpers.dm) ----
/** fabrication_vals()'s list: the time, what it becomes, the power, and how it's placed */
interface Fabrication {
  operationTime: number;
  newObjType: string | null;
  powerCost: number;
  spawnDir: number;
  dirInNew?: boolean;
  transferName?: boolean;
  noTargetDeletion?: boolean;
}
/** How much a fabricator repairs each tick, and each tick takes a tenth of a second a point */
const FABRICATOR_REPAIR_PER_TICK = 4;
const HEALTH_THRESHOLD_DEAD = -100;

/** consume_visual(): a beam where the fabricator eats something, if there's power for it */
function consumeVisual(target: Atom, powerAmount: number) {
  if (hasClockworkPower(powerAmount)) {
    const B = world.spawn("/obj/effect/temp_visual/ratvar/beam/itemconsume", target.getTurf());
    B.pixelX = target.pixelX;
    B.pixelY = target.pixelY;
  }
}
/** fabricator_heal_tick() */
function fabricatorHealTick(L: Living, amount: number) {
  if (L instanceof SimpleAnimal) {
    L.adjustHealth(-amount);
    return;
  }
  L.healOrderedDamage(amount, ["brute", "burn", "tox", "oxy"]);
}
/** The power an alloy shard is worth */
function shardPower(target: Atom) {
  if (target.isType("/obj/item/clockwork/alloy_shards/medium/gear_bit/large")) return -(CLOCKCULT_POWER_UNIT * 0.08);
  if (target.isType("/obj/item/clockwork/alloy_shards/large")) return -(CLOCKCULT_POWER_UNIT * 0.06);
  if (target.isType("/obj/item/clockwork/alloy_shards/medium")) return -(CLOCKCULT_POWER_UNIT * 0.04);
  if (target.isType("/obj/item/clockwork/alloy_shards/small")) return -(CLOCKCULT_POWER_UNIT * 0.02);
  return -POWER_STANDARD;
}

/** fabrication_vals(): what the fabricator does to a thing. false = can't; true = can't, without complaint */
export function fabricationVals(target: Atom, user: Mob, fabricator: ReplicaFabricator, silent: boolean): Fabrication | boolean {
  const is = (p: string) => target.isType(p);
  // Turfs
  if (target.isTurf()) {
    const T = target as Turf;
    if (is("/turf/closed/wall/r_wall")) return false;
    if (is("/turf/closed/wall/clockwork")) return { operationTime: 5000, newObjType: "/turf/open/floor/clockwork", powerCost: -POWER_WALL_MINUS_FLOOR, spawnDir: SOUTH };
    if (is("/turf/closed/wall/mineral/cult")) return { operationTime: 8000, newObjType: "/turf/closed/wall/clockwork", powerCost: POWER_WALL_TOTAL, spawnDir: SOUTH };
    if (is("/turf/closed/wall/mineral/iron")) return { operationTime: 5000, newObjType: "/turf/closed/wall/clockwork", powerCost: POWER_WALL_TOTAL - POWER_METAL * 2 - POWER_ROD * 5, spawnDir: SOUTH };
    if (is("/turf/closed/wall/mineral")) return { operationTime: 5000, newObjType: "/turf/closed/wall/clockwork", powerCost: POWER_WALL_TOTAL - POWER_METAL * 2, spawnDir: SOUTH };
    if (is("/turf/closed/wall")) return { operationTime: 5000, newObjType: "/turf/closed/wall/clockwork", powerCost: POWER_WALL_TOTAL - POWER_METAL * 4, spawnDir: SOUTH };
    if (is("/turf/open/floor/clockwork")) {
      if (T.contents.some((c) => c.isType("/obj/structure/table"))) return false;
      if (T.contents.some((c) => c.isType("/obj/structure/falsewall"))) {
        user.toChat(`<span class='warning'>There is a false wall in the way, preventing you from fabricating a clockwork wall on ${e(T.name)}.</span>`);
        return false;
      }
      if (isBlockedTurf(T, true)) {
        user.toChat(`<span class='warning'>Something is in the way, preventing you from fabricating a clockwork wall on ${e(T.name)}.</span>`);
        return true;
      }
      // Without Ratvar, this always takes ten seconds
      let operationTime = 10000;
      if (!clockState.ratvarAwakens && fabricator.speedMultiplier > 0) operationTime /= fabricator.speedMultiplier;
      return { operationTime, newObjType: "/turf/closed/wall/clockwork", powerCost: POWER_WALL_MINUS_FLOOR, spawnDir: SOUTH };
    }
    if (is("/turf/open/floor/plating/asteroid") || is("/turf/open/floor/plating/ashplanet")) return false;
    if (is("/turf/open/floor")) {
      const F = T as Turf & { floorTile?: string | null; makePlating?(): Turf };
      if (F.floorTile === "/obj/item/stack/tile/plasteel") {
        world.spawn(F.floorTile, T);
        F.makePlating?.();
        T.playSound("sound/items/crowbar.ogg", 10, true);
      }
      return { operationTime: 3000, newObjType: "/turf/open/floor/clockwork", powerCost: POWER_FLOOR, spawnDir: SOUTH };
    }
    return false;
  }
  // False walls
  if (is("/obj/structure/falsewall/reinforced") || is("/obj/structure/falsewall/brass")) return false;
  if (is("/obj/structure/falsewall/iron")) return { operationTime: 5000, newObjType: "/obj/structure/falsewall/brass", powerCost: POWER_WALL_MINUS_FLOOR - POWER_METAL * 2 - POWER_ROD * 2, spawnDir: SOUTH };
  if (is("/obj/structure/falsewall")) {
    const wall = target as Atom & { mineral?: string; mineralAmount?: number };
    let cost = POWER_WALL_MINUS_FLOOR;
    // Four sheets of metal, plus the girder's two; anything else has only the girder
    if (String(wall.mineral ?? "").startsWith("/obj/item/stack/sheet/metal")) cost -= POWER_METAL * (2 + (wall.mineralAmount ?? 2));
    else cost -= POWER_METAL * 2;
    return { operationTime: 5000, newObjType: "/obj/structure/falsewall/brass", powerCost: cost, spawnDir: SOUTH };
  }
  // Raw materials become power
  const amount = (target as Atom & { amount?: number }).amount ?? 1;
  if (is("/obj/item/stack/tile/plasteel")) {
    let amountTemp = amount;
    let noDelete = false;
    if (amountTemp < 2) {
      user.toChat("<span class='warning'>You need at least <b>2</b> floor tiles to convert into power.</span>");
      return true;
    }
    if (amountTemp % 2) {
      amountTemp--;
      noDelete = true;
      (target as Stack).use(amountTemp);
    }
    // Each tile is 12.5 power
    amountTemp *= 12.5;
    consumeVisual(target, amountTemp);
    return { operationTime: 0, newObjType: null, powerCost: -amountTemp, spawnDir: SOUTH, noTargetDeletion: noDelete };
  }
  const consume = (powerAmount: number): Fabrication => {
    consumeVisual(target, powerAmount);
    return { operationTime: 0, newObjType: null, powerCost: powerAmount, spawnDir: SOUTH };
  };
  if (is("/obj/item/stack/rods")) return consume(-(amount * POWER_ROD));
  if (is("/obj/item/stack/sheet/metal")) return consume(-(amount * POWER_METAL));
  if (is("/obj/item/stack/sheet/plasteel")) return consume(-(amount * POWER_PLASTEEL));
  if (is("/obj/item/stack/tile/brass")) return consume(-(amount * POWER_FLOOR));
  if (is("/obj/item/clockwork/alloy_shards")) {
    const vals = consume(shardPower(target));
    // The other shards on the tile go after this one
    if (!silent) for (const S of target.getTurf()?.contents ?? []) if (S !== target && S.isType("/obj/item/clockwork/alloy_shards")) setImmediate(() => void fabricator.fabricate(S, user, true));
    return vals;
  }
  // Doors
  if (is("/obj/machinery/door/airlock/clockwork")) return false;
  if (target instanceof Airlock) return { operationTime: 6000, newObjType: target.glass ? "/obj/machinery/door/airlock/clockwork/brass" : "/obj/machinery/door/airlock/clockwork", powerCost: POWER_WALL_TOTAL, spawnDir: target.dir, transferName: true };
  if (is("/obj/machinery/door/window/clockwork")) return false;
  if (is("/obj/machinery/door/window")) return { operationTime: 3000, newObjType: "/obj/machinery/door/window/clockwork", powerCost: POWER_STANDARD, spawnDir: target.dir, dirInNew: true, transferName: true };
  // Tables
  if (is("/obj/structure/table/reinforced/brass")) return false;
  if (is("/obj/structure/table")) {
    const table = target as Atom & { framestack?: string; framestackamount?: number; buildstack?: string; buildstackamount?: number };
    let cost = POWER_STANDARD;
    if (table.framestack === "/obj/item/stack/rods") cost -= POWER_ROD * (table.framestackamount ?? 0);
    else if (table.framestack === "/obj/item/stack/tile/brass") cost -= POWER_FLOOR * (table.framestackamount ?? 0);
    if (table.buildstack === "/obj/item/stack/sheet/metal") cost -= POWER_METAL * (table.buildstackamount ?? 0);
    else if (table.buildstack === "/obj/item/stack/sheet/plasteel") cost -= POWER_PLASTEEL * (table.buildstackamount ?? 0);
    return { operationTime: 2000, newObjType: "/obj/structure/table/reinforced/brass", powerCost: cost, spawnDir: SOUTH };
  }
  if (is("/obj/structure/table_frame/brass")) return false;
  if (is("/obj/structure/table_frame")) {
    const frame = target as Atom & { framestack?: string; framestackamount?: number };
    let cost = POWER_FLOOR;
    if (frame.framestack === "/obj/item/stack/rods") cost -= POWER_ROD * (frame.framestackamount ?? 0);
    else if (frame.framestack === "/obj/item/stack/tile/brass") cost -= POWER_FLOOR * (frame.framestackamount ?? 0);
    return { operationTime: 1000, newObjType: "/obj/structure/table_frame/brass", powerCost: cost, spawnDir: SOUTH };
  }
  // Windows, and the grilles under them
  if (is("/obj/structure/window/reinforced/clockwork")) return false;
  if (target instanceof Window) {
    let windowType = "/obj/structure/window/reinforced/clockwork";
    let newDir = true;
    let time = 1500;
    let cost = POWER_FLOOR;
    if (target.fulltile) {
      windowType = "/obj/structure/window/reinforced/clockwork/fulltile";
      newDir = false;
      time = 3000;
      cost = POWER_STANDARD;
      if (target.reinf) cost -= POWER_ROD;
    }
    if (target.reinf) cost -= POWER_ROD;
    for (const G of target.getTurf()?.contents ?? []) if (G instanceof Grille) void fabricator.fabricate(G, user);
    return { operationTime: time, newObjType: windowType, powerCost: cost, spawnDir: target.dir, dirInNew: newDir };
  }
  if (is("/obj/structure/grille/ratvar")) return false;
  if (target instanceof Grille) return { operationTime: target.broken ? 500 : 1500, newObjType: target.broken ? "/obj/structure/grille/ratvar/broken" : "/obj/structure/grille/ratvar", powerCost: 0, spawnDir: target.dir };
  // Lattices are left where they are
  if (is("/obj/structure/lattice/catwalk/clockwork")) return false;
  if (is("/obj/structure/lattice/clockwork")) {
    ratvarAct(target);
    return false;
  }
  if (is("/obj/structure/lattice/catwalk")) return { operationTime: 0, newObjType: "/obj/structure/lattice/catwalk/clockwork", powerCost: 0, spawnDir: SOUTH, noTargetDeletion: true };
  if (is("/obj/structure/lattice")) return { operationTime: 0, newObjType: "/obj/structure/lattice/clockwork", powerCost: 0, spawnDir: SOUTH, noTargetDeletion: true };
  // Girders become wall gears
  if (target instanceof Girder) {
    let cost = POWER_GEAR - POWER_METAL * 2;
    if (target.state === GirderState.ReinfStruts || target.state === GirderState.Reinf) cost -= POWER_PLASTEEL;
    return { operationTime: 2000, newObjType: "/obj/structure/destructible/clockwork/wall_gear", powerCost: cost, spawnDir: SOUTH };
  }
  // Clockwork structures are repaired
  if (target instanceof ClockworkStructure) {
    void fabricator.repairStructure(target, user);
    return true;
  }
  // Cogscarabs mend themselves in one go, and a dead one is reactivated
  if (target instanceof Drone && is("/mob/living/simple_animal/drone/cogscarab")) {
    const scarab = target;
    if (scarab.stat === Stat.Dead) {
      if (user instanceof Living) void scarab.tryReactivate(user);
      return true;
    }
    if (scarab.health === scarab.maxHealth) return false;
    if (!scarab.hasTrait(Trait.Godmode)) void fabricator.repairScarab(scarab, user);
    return true;
  }
  // So are converted silicons and clockwork mobs
  if (target instanceof Silicon || is("/mob/living/simple_animal/hostile/clockwork")) {
    const L = target as Living;
    if (L.health === L.maxHealth) return false;
    void fabricator.healMob(L, user);
    return true;
  }
  return false;
}

export class ReplicaFabricator extends ClockworkItem {
  override type = "/obj/item/clockwork/replica_fabricator";
  /** The speed ratio the fabricator operates at */
  speedMultiplier = 1;
  usesPower = true;
  /** What it's currently repairing, if anything */
  repairing: Atom | null = null;
  debug = false;
  ratvarAct() {
    if (clockState.ratvarAwakens) {
      this.usesPower = false;
      this.speedMultiplier = (initial<number>(this.type, "speedMultiplier") ?? 1) * 0.25;
    } else {
      this.usesPower = initial<boolean>(this.type, "usesPower") ?? true;
      this.speedMultiplier = initial<number>(this.type, "speedMultiplier") ?? 1;
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push("<span class='brass'>Can be used to replace walls, floors, tables, windows, windoors, and airlocks with Clockwork variants.</span>\n\n\t\t\t<span class='brass'>Can construct Clockwork Walls on Clockwork Floors and deconstruct Clockwork Walls to Clockwork Floors.</span>");
      if (this.usesPower) out.push(`<span class='alloy'>It can consume floor tiles, rods, metal, and plasteel for power at rates of <b>2:${displayPower(POWER_ROD)}</b>, <b>1:${displayPower(POWER_ROD)}</b>, <b>1:${displayPower(POWER_METAL)}</b>, and <b>1:${displayPower(POWER_PLASTEEL)}</b>, respectively.</span>\n\n\t\t\t<span class='alloy'>It can also consume brass sheets for power at a rate of <b>1:${displayPower(POWER_FLOOR)}</b>.</span>\n\n\t\t\t<span class='alloy'>Use it in-hand to produce <b>5</b> brass sheets at a cost of <b>${displayPower(POWER_WALL_TOTAL)}</b> power.</span>\n\n\t\t\t<span class='alloy'>It has access to <b>${displayPower(clockState.power)}</b> of power.</span>`);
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
    world.spawn("/obj/item/stack/tile/brass", user.loc, { amount: 5 });
    user.toChat(`<span class='brass'>You use ${clockState.power ? "some" : "all"} of ${e(this.name)}'s power to produce <b>5</b> brass sheets. It now has access to <b>${displayPower(clockState.power)}</b> of power.</span>`);
  }
  override preAttack(target: Atom, user: Mob) {
    if (!target || !user || !isServant(user) || target.isType("/obj/item/storage")) return true;
    void this.fabricate(target, user);
    return true;
  }
  /** fabricate(): convert, consume or repair */
  async fabricate(target: Atom | null, user: Mob, silent = false, noTableCheck = false): Promise<boolean> {
    if (!target || !user) return false;
    // A cogscarab's fabricator only works for drones
    if (this.isType("/obj/item/clockwork/replica_fabricator/scarab") && !this.debug && !user.isType("/mob/living/simple_animal/drone")) return false;
    if (this.repairing) {
      if (!silent) user.toChat(`<span class='warning'>You are currently repairing ${e(this.repairing.name)} with ${e(this.name)}!</span>`);
      return false;
    }
    const { x, y, z } = target;
    const vals = fabricationVals(target, user, this, silent);
    // A floor pried up to plating is the same turf, changed
    if (target.isTurf() && target.destroyed) target = world.turfAt(x, y, z) ?? target;
    if (typeof vals !== "object") {
      if (vals !== true) {
        // Not a turf: try the turf instead; the original passes no_table_check along as silent
        if (!target.isTurf()) return this.fabricate(target.getTurf(), user, noTableCheck);
        if (!silent) user.toChat(`<span class='warning'>${e(target.name)} cannot be fabricated!</span>`);
        if (!noTableCheck) return true;
      }
      return false;
    }
    if (clockState.ratvarAwakens) vals.powerCost = 0;
    const Y = user.getTurf();
    const trait = Y ? world.level(Y.z)?.trait : undefined;
    if (!Y || (trait !== "centcom" && Y.z !== world.stationZ && trait !== "mining")) {
      vals.operationTime *= 2;
      if (vals.powerCost > 0) vals.powerCost *= 2;
    }
    const targetType = target.type;
    if (!this.fabricateChecks(vals, target, targetType, user, silent)) return false;
    vals.operationTime *= this.speedMultiplier;
    target.playSound("sound/machines/click.ogg", 50, true);
    const what = vals.newObjType ? (initial<string>(vals.newObjType, "name") ?? "") : "";
    if (vals.operationTime) {
      if (!silent) {
        if (vals.newObjType) user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} starts ripping ${e(target.name)} apart!</span>`, `<span class='brass'>You start fabricating ${aAn(what)} from ${e(target.name)}...</span>`, undefined, user);
        else user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} starts consuming ${e(target.name)}!</span>`, `<span class='brass'>Your ${e(this.name)} starts consuming ${e(target.name)}...</span>`, undefined, user);
      }
      if (!(await user.doAfter(vals.operationTime, target, { extraChecks: () => this.fabricateChecks(vals, target, targetType, user, true) }))) return false;
      if (!silent) {
        if (vals.newObjType) user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} replaces ${e(target.name)} with ${aAn(what)}!</span>`, `<span class='brass'>You fabricate ${aAn(what)} from ${e(target.name)}.</span>`, undefined, user);
        else user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} consumes ${e(target.name)}!</span>`, `<span class='brass'>Your ${e(this.name)} consumes ${e(target.name)}.</span>`, undefined, user);
      }
    } else if (!silent) {
      if (vals.newObjType) user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} rips apart ${e(target.name)}, replacing it with ${aAn(what)}!</span>`, `<span class='brass'>You fabricate ${aAn(what)} from ${e(target.name)}.</span>`, undefined, user);
      else user.visibleMessage(`<span class='warning'>${e(user.name)}'s ${e(this.name)} rapidly consumes ${e(target.name)}!</span>`, `<span class='brass'>Your ${e(this.name)} consumes ${e(target.name)}.</span>`, undefined, user);
    }
    target.playSound("sound/items/deconstruct.ogg", 50, true);
    if (target.isTurf()) {
      (target as Turf).changeTurf(vals.newObjType!);
    } else {
      if (vals.newObjType) {
        const A = world.spawn(vals.newObjType, target.getTurf());
        A.dir = vals.spawnDir;
        if (vals.transferName) A.name = target.name;
      }
      // Some fabrications change the thing without wanting it gone
      if (!vals.noTargetDeletion) target.qdel();
    }
    adjustClockworkPower(-vals.powerCost);
    log(LogCategory.Game, `${user.userkey}/${user.name} fabricated ${what || "power"} from ${targetType}`);
    return noTableCheck;
  }
  /** fabricate_checks(): checked throughout the fabrication */
  fabricateChecks(vals: Fabrication, target: Atom, expectedType: string, user: Mob, silent: boolean) {
    if (target.destroyed || user.destroyed || this.repairing || target.type !== expectedType) return false;
    if (clockState.ratvarAwakens) vals.powerCost = 0;
    if (!hasClockworkPower(vals.powerCost)) {
      if (clockState.power - vals.powerCost < 0 && !silent && vals.newObjType) user.toChat(`<span class='warning'>You need <b>${displayPower(vals.powerCost)}</b> power to fabricate ${aAn(initial<string>(vals.newObjType, "name") ?? "")} from ${e(target.name)}!</span>`);
      return false;
    }
    return true;
  }
  /** fabricator_repair_checks(): how much to heal this cycle, and whether there's power for it */
  repairChecks(target: Atom, user: Mob, silent: boolean): { amountToHeal: number; healingForCycle: number; powerRequired: number } | null {
    if (target.destroyed || user.destroyed) return null;
    let amountToHeal: number;
    if (target instanceof Living) {
      if (!isServant(target)) {
        if (!silent) user.toChat(`<span class='warning'>${e(target.name)} does not serve Ratvar!</span>`);
        return null;
      }
      if (target.health >= target.maxHealth || target.hasTrait(Trait.Godmode)) {
        if (!silent) user.toChat(`<span class='warning'>${target === user ? "You are" : `${e(target.name)} is`} at maximum health!</span>`);
        return null;
      }
      amountToHeal = target.maxHealth - target.health;
    } else if (target instanceof Structure) {
      if (target instanceof ClockworkStructure && !target.canBeRepaired) {
        if (!silent) user.toChat(`<span class='warning'>${e(target.name)} cannot be repaired!</span>`);
        return null;
      }
      if (target.objIntegrity >= target.maxIntegrity) {
        if (!silent) user.toChat(`<span class='warning'>${e(target.name)} is at maximum integrity!</span>`);
        return null;
      }
      amountToHeal = target.maxIntegrity - target.objIntegrity;
    } else return null;
    if (amountToHeal <= 0) return null;
    const healingForCycle = Math.min(amountToHeal, FABRICATOR_REPAIR_PER_TICK);
    const powerRequired = Math.round(healingForCycle * MIN_CLOCKCULT_POWER / MIN_CLOCKCULT_POWER) * MIN_CLOCKCULT_POWER;
    if (!clockState.ratvarAwakens && !hasClockworkPower(powerRequired)) {
      if (!silent) user.toChat(`<span class='warning'>You need at least <b>${displayPower(powerRequired)}</b> power to start repairin${target === user ? "g yourself" : `g ${e(target.name)}`}, and at least <b>${displayPower(Math.round(amountToHeal * MIN_CLOCKCULT_POWER / MIN_CLOCKCULT_POWER) * MIN_CLOCKCULT_POWER)}</b> to fully repair ${target === user ? "yourself" : pThem(target)}!</span>`);
      return null;
    }
    return { amountToHeal, healingForCycle, powerRequired };
  }
  /** A clockwork structure's fabrication_vals(): repair it a little at a time */
  async repairStructure(target: Structure, user: Mob) {
    let repair = this.repairChecks(target, user, false);
    if (!repair) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} starts covering ${e(target.name)} in glowing orange energy...</span>`, `<span class='alloy'>You start repairing ${e(target.name)}...</span>`, undefined, user);
    this.repairing = target;
    while (!this.destroyed && !user.destroyed && !target.destroyed) {
      const cycle = repair!;
      if (!(await user.doAfter(cycle.healingForCycle * 100 * this.speedMultiplier, target, { extraChecks: () => !!(repair = this.repairChecks(target, user, true)) }))) break;
      target.objIntegrity = Math.max(0, Math.min(target.maxIntegrity, target.objIntegrity + repair!.healingForCycle));
      adjustClockworkPower(-repair!.powerRequired);
      target.playSound("sound/machines/click.ogg", 50, true);
      repair = this.repairChecks(target, user, true);
      if (!repair) break;
    }
    this.repairing = null;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} stops covering ${e(target.name)} with glowing orange energy.</span>`, `<span class='alloy'>You finish repairing ${e(target.name)}. It is now at <b>${target.objIntegrity}/${target.maxIntegrity}</b> integrity.</span>`, undefined, user);
  }
  /** fabricator_heal(): a mob, a little at a time */
  async fabricatorHeal(target: Living, user: Mob) {
    let repair = this.repairChecks(target, user, false);
    if (!repair) return false;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} starts covering ${target === user ? pThem(user) : e(target.name)} in glowing orange energy...</span>`, `<span class='alloy'>You start repairing ${target === user ? "yourself" : e(target.name)}...</span>`, undefined, user);
    this.repairing = target;
    while (!this.destroyed && !user.destroyed && !target.destroyed) {
      const cycle = repair!;
      if (!(await user.doAfter(cycle.healingForCycle * 100 * this.speedMultiplier, target, { extraChecks: () => !!(repair = this.repairChecks(target, user, true)) }))) break;
      fabricatorHealTick(target, repair!.healingForCycle);
      adjustClockworkPower(-repair!.powerRequired);
      target.playSound("sound/machines/click.ogg", 50, true);
      repair = this.repairChecks(target, user, true);
      if (!repair) break;
    }
    this.repairing = null;
    return true;
  }
  /** A converted silicon's or a clockwork mob's fabrication_vals() */
  async healMob(target: Living, user: Mob) {
    if (!(await this.fabricatorHeal(target, user)) || user.destroyed) return;
    const health = target instanceof Silicon ? `${Math.abs(HEALTH_THRESHOLD_DEAD - target.health)}/${Math.abs(HEALTH_THRESHOLD_DEAD - target.maxHealth)}` : `${target.health}/${target.maxHealth}`;
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} stops covering ${target === user ? pThem(user) : e(target.name)} with glowing orange energy.</span>`, `<span class='alloy'>You finish repairin${target === user ? "g yourself. You are" : `g ${e(target.name)}. ${pTheyre(target, true)}`} now at <b>${health}</b> health.</span>`, undefined, user);
  }
  /** A cogscarab's fabrication_vals(): mended all at once */
  async repairScarab(target: Living, user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} starts covering ${target === user ? pThem(user) : e(target.name)} in glowing orange energy...</span>`, `<span class='alloy'>You start repairing ${target === user ? "yourself" : e(target.name)}...</span>`, undefined, user);
    this.repairing = target;
    if (await user.doAfter((target.maxHealth - target.health) * 200, target)) {
      (target as SimpleAnimal).adjustHealth(-target.maxHealth);
      user.visibleMessage(`<span class='notice'>${e(user.name)}'s ${e(this.name)} stops covering ${target === user ? pThem(user) : e(target.name)} with glowing orange energy.</span>`, `<span class='alloy'>You finish repairing ${target === user ? "yourself" : e(target.name)}.</span>`, undefined, user);
    }
    this.repairing = null;
  }
}
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof ReplicaFabricator) o.ratvarAct();
});

/** /obj/machinery/door/window/clockwork: a brass windoor, gear bits for debris, powered by faith alone */
export class ClockworkWindoor extends Windoor {
  override type = "/obj/machinery/door/window/clockwork";
  madeGlow = false;
  override initialize() {
    super.initialize();
    for (let i = 0; i < 2; i++) this.debris.push(world.spawn<Item>("/obj/item/clockwork/alloy_shards/medium/gear_bit/large", this));
    changeConstructionValue(2);
    this.makeGlow(this.dir);
  }
  /** setDir(): the first facing lights it up */
  private makeGlow(direct: number) {
    if (this.madeGlow) return;
    const E = world.spawn("/obj/effect/temp_visual/ratvar/door/window", this.getTurf());
    E.dir = direct;
    this.madeGlow = true;
  }
  override destroy() {
    changeConstructionValue(-2);
    super.destroy();
  }
  override empAct(_severity: number) {
    if (prob(80 / _severity)) void this.open();
  }
  ratvarAct() {
    if (clockState.ratvarAwakens) this.objIntegrity = this.maxIntegrity;
  }
  override hasPower() {
    return true;
  }
  override allowed(M: Mob | null) {
    return isServant(M);
  }
}

export class ClockworkAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/clockwork";
  /** Pinion airlocks have custom deconstruction: GEAR_SECURE (0) or GEAR_LOOSE (1) */
  constructionState = 0;
  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/temp_visual/ratvar/door", this.loc);
    world.spawn("/obj/effect/temp_visual/ratvar/beam/door", this.loc);
    changeConstructionValue(5);
  }
  override destroy() {
    changeConstructionValue(-5);
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    let gearText = "The cogwheel is flickering and twisting wildly. Report this to a coder.";
    if (this.constructionState === 0) gearText = "<span class='brass'>The cogwheel is solidly <b>wrenched</b> to the brass around it.</span>";
    else if (this.constructionState === 1) gearText = "<span class='alloy'>The cogwheel has been <i>loosened</i>, but remains <b>connected loosely</b> to the door!</span>";
    out.push(gearText);
    return out;
  }
  override empAct(severity: number) {
    if (prob(80 / severity)) void this.open();
  }
  override canAIControl(user: Atom | null = null) {
    return isServant(user) && !this.isAllPowerCut();
  }
  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (!(await this.attemptConstruction(I, user))) return super.attackBy(I, user, params);
    return true;
  }
  override allowed(M: Mob | null) {
    return isServant(M);
  }
  override hasPower() {
    return true;
  }
  override objBreak() {}
  override deconstruct(disassembled = true) {
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      const T = this.getTurf();
      if (disassembled) newStack("/obj/item/stack/tile/brass", T, 4);
      else world.spawn("/obj/item/clockwork/alloy_shards", T);
      world.spawn("/obj/item/clockwork/alloy_shards/pinion_lock", T);
    }
    this.qdel();
  }
  /** attempt_construction(): the wrench loosens or tightens the cogwheel, the crowbar lifts a loose one off */
  async attemptConstruction(I: Item, user: Mob) {
    if (!I || !user || !(user instanceof Living) || !user.canUseTopic(this)) return false;
    if (I.toolBehaviour === "wrench") {
      if (this.constructionState === 0) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} begins loosening ${e(this.name)}'s cogwheel...</span>`, `<span class='notice'>You begin loosening ${e(this.name)}'s cogwheel...</span>`);
        if (!(await I.useTool(this, user, 7500, 50)) || this.constructionState !== 0) return true;
        user.visibleMessage(`<span class='notice'>${e(user.name)} loosens ${e(this.name)}'s cogwheel!</span>`, `<span class='notice'>${e(this.name)}'s cogwheel pops off and dangles loosely.</span>`);
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        this.constructionState = 1;
      } else if (this.constructionState === 1) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} begins tightening ${e(this.name)}'s cogwheel...</span>`, `<span class='notice'>You begin tightening ${e(this.name)}'s cogwheel into place...</span>`);
        if (!(await I.useTool(this, user, 7500, 50)) || this.constructionState !== 1) return true;
        user.visibleMessage(`<span class='notice'>${e(user.name)} tightens ${e(this.name)}'s cogwheel!</span>`, `<span class='notice'>You firmly tighten ${e(this.name)}'s cogwheel into place.</span>`);
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        this.constructionState = 0;
      }
      return true;
    }
    if (I.toolBehaviour === "crowbar") {
      if (this.constructionState === 0) {
        user.toChat(`<span class='warning'>${e(this.name)}'s cogwheel is too tightly secured! Your ${e(I.name)} can't reach under it!</span>`);
        return true;
      }
      if (this.constructionState === 1) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} begins slowly lifting off ${e(this.name)}'s cogwheel...</span>`, `<span class='notice'>You slowly begin lifting off ${e(this.name)}'s cogwheel...</span>`);
        if (!(await I.useTool(this, user, 7500, 50)) || this.constructionState !== 1) return true;
        user.visibleMessage(`<span class='notice'>${e(user.name)} lifts off ${e(this.name)}'s cogwheel, causing it to fall apart!</span>`, `<span class='notice'>You lift off ${e(this.name)}'s cogwheel, causing it to fall apart!</span>`);
        this.deconstruct(true);
      }
      return true;
    }
    return false;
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
      return this.defaultUnfastenWrench(user, item, 1000).then(() => true);
    }
    if (item.toolBehaviour === "screwdriver") {
      if (this.anchored) return user.toChat(`<span class='warning'>${e(this.name)} needs to be unsecured to disassemble it!</span>`), true;
      void (async () => {
        user.visibleMessage(`<span class='warning'>${e(user.name)} starts to disassemble ${e(this.name)}.</span>`, `<span class='notice'>You start to disassemble ${e(this.name)}...</span>`, undefined, user);
        if (!(await item.useTool(this, user, 3000, 100)) || this.anchored) return;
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
    if (!(await user.doAfter(2000, this))) return;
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
  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.anchored) return SUCCESSFUL_UNFASTEN;
    const t = this.getTurf();
    if (t) for (const o of clockObjects) if (o !== this && o instanceof OcularWarden && o.anchored && o.z === this.z && cheb(o, this) <= OCULAR_WARDEN_EXCLUSION_RANGE) {
      if (!silent) user.toChat("<span class='neovgre'>You sense another ocular warden too near this location. Activating this one this close would cause them to fight.</span>");
      return FAILED_UNFASTEN;
    }
    return SUCCESSFUL_UNFASTEN;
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
  override initialize() {
    super.initialize();
    SSfastprocess.processing.add(this);
  }
  /** acquire_nearby_targets(): who can see us and isn't spared, and the mechs we can see with someone not ours inside */
  validTargets(): (Living | Mecha)[] {
    const out: (Living | Mecha)[] = [];
    for (const m of world.mobsInView(this, this.sightRange)) {
      if (!(m instanceof Living) || cheb(m, this) > this.sightRange) continue;
      const B = bibleCheck(m);
      if (B) {
        if (!(B.resistanceFlags & ON_FIRE)) m.toChat(`<span class='warning'>Your ${e(B.name)} bursts into flames!</span>`);
        for (const BI of m.getAllContents()) if (BI instanceof Bible && !(BI.resistanceFlags & ON_FIRE)) BI.fireAct(0, 0);
        continue;
      }
      if (isServant(m) || m.isBlind() || antiMagicCheck(m, true, true) || m.stat !== Stat.Conscious || m.isLying()) continue;
      if (m instanceof Human && m.handcuffed?.isType("/obj/item/restraints/handcuffs/clockwork")) continue;
      if (m instanceof HostileAnimal) {
        if (m.faction.includes("ratvar") || (!m.mind && m.faction.includes("neutral"))) continue;
        if (m.isType("/mob/living/simple_animal/hostile/megafauna") || (!m.mind && m.aiStatus === AIStatus.Off)) continue;
      } else if (m.isType("/mob/living/simple_animal/revenant")) {
        // Not one that is coming back together
        if ((m as Living & { stasis?: boolean }).stasis) continue;
      } else if (!m.mind) continue;
      out.push(m);
    }
    for (const M of mechasList) {
      if (M.destroyed || M.z !== this.z || cheb(M, this) > this.sightRange || !M.occupant || isServant(M.occupant)) continue;
      if (world.inView(this, M, this.sightRange)) out.push(M);
    }
    return out;
  }
  /** process(), on the fast subsystem: burn whoever we see */
  process(): unknown {
    if (this.destroyed) return PROCESS_KILL;
    this.tick();
    return undefined;
  }
  tick() {
    if (!this.anchored) return void this.loseTarget();
    const valid = this.validTargets();
    const t = this.target;
    if (t) {
      if (!valid.includes(t as Living)) this.loseTarget();
      else {
        if (t instanceof Living) {
          if (!antiMagicCheck(t, true, false, false, 0)) {
            const R = t as Living & { revealed?: boolean; unrevealTime?: number; reveal?(time: number): void };
            if (t.isType("/mob/living/simple_animal/revenant")) {
              if (R.revealed) R.unrevealTime = (R.unrevealTime ?? 0) + 200;
              else R.reveal?.(10);
            }
            playSoundLocal(t, null, prob(50) ? "sound/machines/clockcult/ocularwarden-dot1.ogg" : "sound/machines/clockcult/ocularwarden-dot2.ogg", 75 * this.efficiencyMod(), true);
            t.adjustFireLoss((isCultist(t) ? this.damagePerTick * 2 : this.damagePerTick) * this.efficiencyMod());
            if (clockState.ratvarAwakens) {
              t.adjustFireStacks(this.damagePerTick);
              t.igniteMob();
            }
          }
        } else (t as Mecha).takeDamage(this.damagePerTick * this.efficiencyMod(), "burn", "melee", true, dirTowards(t, this));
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
        if (n instanceof Living) n.toChat(`<span class='neovgre'>"I SEE YOU!"</span><br><span class='userdanger'>${e(this.name)}'s gaze ${clockState.ratvarAwakens ? "melts you alive" : "burns you"}!</span>`);
        else (n as Mecha).occupant?.toChat(`<span class='neovgre'>"I SEE YOU!"</span>`);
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

// ---- the judicial visor and its marker ----
export class JudicialVisor extends Clothing {
  override type = "/obj/item/clothing/glasses/judicial_visor";
  active = false;
  recharging = false;
  rechargeCooldown = 30000;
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
    if (isServant(user)) user.addAction({ id: `visor${this.id}`, name: "Smite", icon: CLOCK_ICON, state: "visor", bg: "bg_clock", use: (u) => this.toggleAim(u) });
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
    if (this.aiming) {
      this.stopAiming(user);
      return user.toChat(`<span class='brass'>You dispel the power of ${e(this.name)}.</span>`);
    }
    this.aiming = true;
    user.clickIntercept = this.ability;
    user.updateMousePointer();
    user.toChat(`<span class='brass'><i>You harness ${e(this.name)}'s power.</i> <b>Left-click to place a judicial marker!</b></span>`);
  }
  /** The visor's proc holder, as the wearer's click_intercept */
  private readonly ability: ClickIntercept = { interceptClickOn: (user, _params, target) => this.interceptClickOn(user, target), rangedMousepointer: "icons/effects/visor_reticule" };
  /** remove_ranged_ability() */
  stopAiming(user: Mob) {
    this.aiming = false;
    if (user.clickIntercept === this.ability) user.clickIntercept = null;
    user.updateMousePointer();
  }
  /** InterceptClickOn(): a marker on whatever is clicked within seven tiles' view */
  private interceptClickOn(user: Mob, target: Atom): boolean {
    // proc_holder/InterceptClickOn()
    user.nextClick = world.time + CLICK_CD_CLICK_ABILITY;
    user.faceAtom(target);
    if (user.incapacitated() || this.wearer() !== user) {
      this.stopAiming(user);
      return false;
    }
    if (!user.loc?.isTurf()) return false;
    if (!world.inView(user.getTurf()!, target, 7)) return false;
    this.fire(user as Living, target);
    return true;
  }
  fire(user: Living, target: Atom) {
    this.stopAiming(user);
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
    log(LogCategory.Attack, `${user.userkey}/${user.name} created a judicial marker at ${t.x},${t.y},${t.z}`);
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
  item.stopAiming(user);
  item.updateStatus(false);
  user.removeAction(`visor${item.id}`);
});

export class JudicialMarker extends Effect {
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
    this.playSound("sound/magic/magic_missile.ogg", 50, true, 1);
    world.fx({ kind: "flick", id: this.id, state: "judicial_marker", duration: 1600 }, this);
    for (const c of this.near()) {
      if (!(c instanceof Carbon)) continue;
      const b = applyStatus(c, "belligerent");
      if (b) {
        b.expires = world.time + 3000;
        c.paralyze(500);
      }
    }
    this.addTimer(() => {
      this.name = "judicial blast";
      this.layer = 4.5;
      world.fx({ kind: "flick", id: this.id, state: "judicial_explosion", duration: 1300 }, this);
      this.lightColor = "#B451A1";
      this.addTimer(() => this.explode(), 1300);
    }, clockState.ratvarApproaches ? 1000 : 1600);
  }
  explode() {
    this.name = "judicial explosion";
    this.playSound("sound/effects/explosion_distant.ogg", 100, true, 1);
    this.lightRange = 0;
    let judged = 0;
    for (const l of this.near()) {
      if (isServant(l)) continue;
      const anti = antiMagicCheck(l);
      if (anti) {
        if (anti instanceof Item) l.visibleMessage(`<span class='warning'>Strange energy flows into ${e(l.name)}'s ${e(anti.name)}!</span>`, `<span class='userdanger'>Your ${e(anti.name)} shields you from ${e(this.name)}!</span>`, undefined, l);
        continue;
      }
      l.paralyze(1500);
      if (!isCultist(l)) l.visibleMessage(`<span class='warning'>${e(l.name)} is struck by a judicial explosion!</span>`, `<span class='userdanger'>${l instanceof Silicon ? "ERROR: Motor servos disabled by external source!" : "An unseen force slams you into the ground!"}</span>`, undefined, l);
      else {
        l.visibleMessage(`<span class='warning'>${e(l.name)} is struck by a judicial explosion!</span>`, "<span class='heavy_brass'>\"Keep an eye out, filth.\"</span><br><span class='userdanger'>A burst of heat crushes you against the ground!</span>", undefined, l);
        l.adjustFireStacks(2);
        l.igniteMob();
        l.adjustFireLoss(5);
      }
      judged++;
      if (!l.destroyed) l.adjustBruteLoss(20);
      log(LogCategory.Attack, `${this.caster?.userkey}/${this.caster?.name} struck ${l.userkey ?? "npc"}/${l.name} with a judicial blast`);
    }
    this.caster?.toChat(`<span class='brass'><b>${judged ? `Successfully judged <span class='neovgre'>${judged}</span>` : "Judged no"} heretic${judged === 1 ? "" : "s"}.</b></span>`);
    this.addTimer(() => this.qdel(), 300);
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
/** Brass clothing, which strengthens as Ratvar nears */
interface ClockworkWorn {
  ratvarAct(): void;
}
const clockworkArmor = (Base: new () => Clothing) => class ClockworkArmor extends Base implements ClockworkWorn {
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
        user.adjustOrganLoss("brain", 30);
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
    }, 100);
  }
};
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof Clothing && "ratvarAct" in o) (o as Clothing & ClockworkWorn).ratvarAct();
});
/** Clockwork Armaments: a full set of brass, every three minutes */
export class ClockworkArmamentsAction extends InnateAction {
  override name = "Clockwork Armaments";
  override iconIcon = CLOCK_ICON;
  override buttonIconState = "clockwork_armor";
  override backgroundIconState = "bg_clock";
  override checkFlags = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;
  cooldown = 0;
  /** Never replaced */
  private static readonly RATVARIAN_ARMOR = ["/obj/item/clothing/suit/armor/clockwork", "/obj/item/clothing/head/helmet/clockwork", "/obj/item/clothing/gloves/clockwork", "/obj/item/clothing/shoes/clockwork"];
  /** Replaced only while Ratvar walks */
  private static readonly BETTER_ARMOR = ["/obj/item/clothing/suit/space", "/obj/item/clothing/head/helmet/space", "/obj/item/clothing/shoes/magboots"];

  override isAvailable() {
    if (!isServant(this.owner)) {
      this.qdel();
      return false;
    }
    if (this.cooldown > world.time) return false;
    return super.isAvailable();
  }
  override activate() {
    const owner = this.owner!;
    let doMessage = 0;
    for (const [slot, path] of [["wear_suit", "/obj/item/clothing/suit/armor/clockwork"], ["head", "/obj/item/clothing/head/helmet/clockwork"], ["gloves", "/obj/item/clothing/gloves/clockwork"], ["shoes", "/obj/item/clothing/shoes/clockwork"]] as const) {
      const I = owner instanceof Human ? owner.slots[slot] ?? null : null;
      if (!this.removeItemIfBetter(I, owner)) continue;
      // equip_to_slot_or_del()
      const piece = world.spawn<Item>(path, null);
      if (owner instanceof Human && owner.equipToSlot(piece, slot, true)) doMessage++;
      else piece.qdel();
    }
    if (doMessage) {
      owner.visibleMessage(`<span class='warning'>Strange armor appears on ${e(owner.name)}!</span>`, "<span class='heavy_brass'>A bright shimmer runs down your body, equipping you with Ratvarian armor.</span>", undefined, owner);
      // Louder the more was equipped
      owner.playSound("sound/magic/clockwork/fellowship_armory.ogg", 15 * doMessage, true);
    }
    this.cooldown = world.time + CLOCKWORK_ARMOR_COOLDOWN;
    this.updateButtonIcon();
    owner.addTimer(() => this.updateButtonIcon(), CLOCKWORK_ARMOR_COOLDOWN);
  }
  private removeItemIfBetter(I: Item | null, user: Mob) {
    if (!I) return true;
    if (ClockworkArmamentsAction.RATVARIAN_ARMOR.some((p) => I.isType(p))) return false;
    if (!clockState.ratvarAwakens && ClockworkArmamentsAction.BETTER_ARMOR.some((p) => I.isType(p))) return false;
    return user.dropItem(I);
  }
}

// ---- the Ratvarian spear, and calling it to hand ----
export class RatvarianSpear extends ClockworkItem {
  override type = "/obj/item/clockwork/weapon/ratvarian_spear";
  bonusBurn = 5;
  /** The call_weapon action it came from */
  action: CallWeaponAction | null = null;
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
    if (user.playerOnHelpIntent) return;
    const r = super.attack(target, user);
    if (target instanceof Living && !target.destroyed && target.stat !== Stat.Dead && !antiMagicCheck(target, true, false, false, 0) && !isServant(target)) {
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
  /** throw_impact(): servants catch it; anyone else who doesn't is knocked down and burned, and it breaks */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const t = hit.getTurf();
    if (!(hit instanceof Living)) return super.throwImpact(hit, TT);
    if (isServant(hit)) {
      if (hit.putInActiveHand(this)) hit.visibleMessage(`<span class='warning'>${e(hit.name)} catches ${e(this.name)} out of the air!</span>`);
      else hit.visibleMessage(`<span class='warning'>${e(this.name)} bounces off of ${e(hit.name)}, as if repelled by an unseen force!</span>`);
    } else if (!super.throwImpact(hit, TT)) {
      if (!antiMagicCheck(hit)) {
        hit.paralyze(hit instanceof Silicon || isCultist(hit) ? 10000 : 4000);
        clockState.vitality += hit.adjustFireLoss(this.bonusBurn * 3);
      }
      this.breakSpear(t);
    }
    return false;
  }
  breakSpear(t?: Turf | null) {
    t ??= this.getTurf();
    if (t) {
      t.visibleMessage(`<span class='warning'>${e(this.name)} ${pick(["cracks in two and fades away", "snaps in two and dematerializes"])}!</span>`);
      world.spawn("/obj/effect/temp_visual/ratvar/spearbreak", t);
    }
    this.action?.weaponReset(RATVARIAN_SPEAR_COOLDOWN);
    this.qdel();
  }
}
world.events.on("ratvarAwakens", () => {
  for (const o of clockObjects) if (o instanceof RatvarianSpear) o.ratvarAct();
});
/** call_weapon: summon, recall or dismiss a bound weapon */
export class CallWeaponAction extends InnateAction {
  override name = "Call Weapon";
  override desc = "This definitely shouldn't exist.";
  override iconIcon = CLOCK_ICON;
  override buttonIconState = "ratvarian_spear";
  override backgroundIconState = "bg_clock";
  override checkFlags = ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Conscious;
  cooldown = 0;
  /** The type of weapon to create */
  weaponType = "/obj/item/clockwork/weapon";
  weapon: RatvarianSpear | null = null;

  override isAvailable() {
    if (!isServant(this.owner)) {
      this.qdel();
      return false;
    }
    if (this.cooldown > world.time) return false;
    return super.isAvailable();
  }
  override activate() {
    const owner = this.owner!;
    if (!owner.held.some((h) => !h)) {
      owner.toChat(`<span class='warning'>You need an empty hand to call forth your ${initial<string>(this.weaponType, "name") ?? "weapon"}!</span>`);
      return;
    }
    let weapon = this.weapon;
    if (weapon && !weapon.destroyed) {
      if (weapon.loc === owner) {
        owner.visibleMessage(`<span class='danger'>${e(owner.name)}'s ${e(weapon.name)} flickers and disappears!</span>`);
        owner.toChat(`<span class='brass'>You dismiss ${e(weapon.name)}.</span>`);
        this.weaponReset(RATVARIAN_SPEAR_COOLDOWN * 0.5);
        return;
      }
      weapon.visibleMessage(`<span class='warning'>${e(weapon.name)} suddenly flickers and disappears!</span>`);
      owner.visibleMessage(`<span class='danger'>A ${e(weapon.name)} suddenly flickers into ${e(owner.name)}'s hands!</span>`, `<span class='brass'>You recall ${e(weapon.name)} to you.</span>`, undefined, owner);
    } else {
      weapon = this.weapon = world.spawn<RatvarianSpear>(this.weaponType, owner.getTurf());
      weapon.action = this;
      owner.visibleMessage(`<span class='warning'>A ${e(weapon.name)} materializes in ${e(owner.name)}'s hands!</span>`, `<span class='brass'>You call forth your ${e(weapon.name)}!</span>`, undefined, owner);
    }
    if (weapon.loc instanceof Mob) weapon.loc.unequip(weapon, true);
    weapon.forceMove(owner.getTurf());
    owner.putInHands(weapon);
    this.updateButtonIcon();
  }
  weaponReset(cooldownDs: number) {
    this.cooldown = world.time + cooldownDs;
    globalProc.addTimer(() => this.updateButtonIcon(), cooldownDs);
    this.updateButtonIcon();
    const weapon = this.weapon;
    this.weapon = null;
    if (weapon && !weapon.destroyed) {
      weapon.action = null;
      weapon.qdel();
    }
  }
}
/** Call Spear: the Ratvarian spear */
export class CallSpearAction extends CallWeaponAction {
  override name = "Call Spear";
  override desc = "Calls a Ratvarian spear into your hands to fight your enemies.";
  override weaponType = "/obj/item/clockwork/weapon/ratvarian_spear";
}
// remove_innate_effects(): bound armor and weapons go with the faith
world.events.on("servantLost", (m: Mob) => {
  for (const a of actionsOf(m)) if (a instanceof ClockworkArmamentsAction || a instanceof CallWeaponAction) a.qdel();
});

// ---- spatial gateways ----
export class SpatialGateway extends Effect {
  override type = "/obj/effect/clockwork/spatial_gateway";
  override density = true;
  sender = true;
  bothWays = false;
  lifetime = 2500;
  uses = 1;
  linked: SpatialGateway | null = null;
  override initialize() {
    super.initialize();
    clockObjects.add(this);
    this.addTimer(() => this.checkSetup(), 100);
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
      g.addTimer(() => g.destroyed || g.qdel(), 1000);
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
      }, 1000);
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
  invoker.visibleMessage(`<span class='warning'>The air in front of ${e(invoker.name)} ripples before suddenly tearing open!</span>`, `<span class='brass'>With a word, you rip open a ${req.twoWay ? "two-way" : "one-way"} rift to ${e(key.replace(/ [([]\d+[)\]]$/, ""))}. It will last for ${Math.round(duration / 1000)} seconds and has ${uses} use${uses > 1 ? "s" : ""}.</span>`, undefined, invoker);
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
/** Replica Fabricator: converts objects to their Ratvarian equivalents */
class ReplicaFabricatorScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/replica_fabricator";
}
/** Ocular Warden: a turret that defends a small area */
class OcularWardenScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/ocular_warden";
  override checkSpecialRequirements() {
    for (const W of clockObjects) {
      if (W instanceof OcularWarden && W.z === this.invoker.z && cheb(W, this.invoker) <= OCULAR_WARDEN_EXCLUSION_RANGE) {
        this.invoker.toChat("<span class='neovgre'>You sense another ocular warden too near this location. Placing another this close would cause them to fight.</span>");
        return false;
      }
    }
    return super.checkSpecialRequirements();
  }
}
/** Vitality Matrix: drains non-servants to heal and revive servants */
class VitalityMatrixScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/vitality_matrix";
  override checkSpecialRequirements() {
    for (const o of clockObjects) {
      if (o.isType(this.objectPath) && o.z === this.invoker.z && cheb(o, this.invoker) <= 1) {
        this.invoker.toChat("<span class='danger'>Vitality matrices placed next to each other could interfere and cause a feedback loop! Move away from the other ones!</span>");
        return false;
      }
    }
    return super.checkSpecialRequirements();
  }
}
/** Judicial Visor: glasses that smite an area */
class JudicialVisorScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/judicial_visor";
}
/** Clockwork Armaments: the power to call forth a Ratvarian spear and clockwork armor */
class ClockworkArmamentsScripture extends ClockworkScripture {
  static override readonly path = "/datum/clockwork_scripture/clockwork_armaments";
  override checkSpecialRequirements() {
    if (actionsOf(this.invoker).some((a) => a instanceof ClockworkArmamentsAction)) {
      this.invoker.toChat("<span class='warning'>You have already bound a Ratvarian spear to yourself!</span>");
      return false;
    }
    return this.invoker.canHoldItems();
  }
  override scriptureEffects() {
    this.invoker.visibleMessage(`<span class='warning'>A shimmer of yellow light infuses ${e(this.invoker.name)}!</span>`, "<span class='brass'>You bind clockwork equipment to yourself. Use Clockwork Armaments and Call Spear to summon them.</span>", undefined, this.invoker);
    new CallSpearAction().grant(this.invoker);
    new ClockworkArmamentsAction().grant(this.invoker);
    return true;
  }
}
/** Spatial Gateway: a one-way rift to a conscious servant or an obelisk */
class SpatialGatewayScripture extends ClockworkScripture {
  static override readonly path = "/datum/clockwork_scripture/spatial_gateway";
  override checkSpecialRequirements() {
    if (!this.invoker.loc?.isTurf()) {
      this.invoker.toChat("<span class='warning'>You must not be inside an object to use this scripture!</span>");
      return false;
    }
    let otherServants = 0;
    for (const L of world.mobs) if (L instanceof Living && isServant(L) && !L.stat && L !== this.invoker) otherServants++;
    for (const O of clockObjects) if (O.isType("/obj/structure/destructible/clockwork/powered/clockwork_obelisk") && (O as Structure).anchored) otherServants++;
    if (!otherServants) {
      this.invoker.toChat("<span class='warning'>There are no other conscious servants or anchored clockwork obelisks!</span>");
      return false;
    }
    return true;
  }
  override scriptureEffects() {
    let portalUses = 0;
    let duration = 0;
    const t = this.invoker.getTurf();
    for (const turf of t ? world.turfsInRange(t, 1) : []) {
      for (const L of turf.contents) {
        if (L instanceof Living && !L.stat && isServant(L)) {
          portalUses++;
          duration += 4000;
        }
      }
    }
    if (clockState.ratvarAwakens) {
      // Very powerful once Ratvar has been summoned
      portalUses = Math.max(portalUses, 100);
      duration = Math.max(duration, 10000);
    }
    return procureGateway(this.slab!, this.invoker, duration, portalUses);
  }
}

// ---- the slab abilities the cyborg scripture uses (slab_abilities.dm) ----
/** Linked Vanguard: the cyborg and a nearby servant both get Vanguard */
class VanguardAbility extends SlabAbility {
  override type = "/obj/effect/proc_holder/slab/vanguard";
  override rangedMousepointer = "icons/effects/vanguard_target";
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom) {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser as Living;
    const T = this.userTurf();
    if (!T) return true;
    if (target instanceof Living && world.inView(T, target)) {
      let L: Living = target;
      if (!isServant(L)) return user.toChat(`<span class='inathneq'>"${e(L.name)} does not yet serve Ratvar."</span>`), true;
      if (L.stat === Stat.Dead) return user.toChat(`<span class='inathneq'>"${pTheyre(L, true)} dead. ${text2ratvar("Oh, child. To have your life cut short...")}"</span>`), true;
      if (hasVanguard(L)) return user.toChat(`<span class='inathneq'>"${pTheyre(L, true)} already shielded by a Vanguard."</span>`), true;
      this.successful = true;
      if (L === user) {
        for (const LT of world.spiralRange(T, 7)) {
          if (!(LT instanceof Living) || LT.stat === Stat.Dead || !isServant(LT) || LT === user || !world.inView(T, LT) || hasVanguard(LT)) continue;
          L = LT;
          break;
        }
      }
      applyStatus(L, "vanguard");
      applyStatus(user, "vanguard");
      clockworkSay(user, text2ratvar("Shield us from darkness!"));
      this.removeRangedAbility();
    }
    return true;
  }
}
/** Judicial Marker: a judicial marker at the target */
class JudicialAbility extends SlabAbility {
  override type = "/obj/effect/proc_holder/slab/judicial";
  override rangedMousepointer = "icons/effects/visor_reticule";
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom) {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser as Living;
    const T = this.userTurf();
    if (!T) return true;
    if (world.inView(T, target)) {
      this.successful = true;
      clockworkSay(user, text2ratvar("Kneel, heathens!"));
      user.visibleMessage(`<span class='warning'>${e(user.name)}'s eyes fire a stream of energy at ${e(target.name)}, creating a strange mark!</span>`, `<span class='heavy_brass'>You direct the judicial force to ${e(target.name)}.</span>`, undefined, user);
      const targetTurf = target.getTurf();
      const marker = world.spawn<JudicialMarker>("/obj/effect/clockwork/judicial_marker", targetTurf);
      marker.caster = user;
      log(LogCategory.Attack, `${user.userkey}/${user.name} created a judicial marker at ${targetTurf?.x},${targetTurf?.y},${targetTurf?.z}`);
      this.removeRangedAbility();
    }
    return true;
  }
}

// ---- cyborg-only scripture (scripture_cyborg.dm) ----
/** Linked Vanguard: Vanguard for the invoker and a target */
class LinkedVanguardScripture extends RangedAbilityScripture {
  static override readonly path = "/datum/clockwork_scripture/ranged_ability/linked_vanguard";
  readonly ability = VanguardAbility;
  override checkSpecialRequirements() {
    if (!clockState.ratvarAwakens && hasVanguard(this.invoker)) {
      this.invoker.toChat("<span class='warning'>You are already shielded by a Vanguard!</span>");
      return false;
    }
    return true;
  }
  override async scriptureEffects() {
    if (clockState.ratvarAwakens) {
      // Ratvar's up: stun immunity for everybody
      const T = this.invoker.getTurf();
      for (const L of T ? world.mobsInView(T, 7) : []) if (L instanceof Living && L.stat !== Stat.Dead && isServant(L)) applyStatus(L, "vanguard");
      return true;
    }
    return super.scriptureEffects();
  }
}
/** Judicial Marker: a judicial marker at a target location */
class JudicialMarkerScripture extends RangedAbilityScripture {
  static override readonly path = "/datum/clockwork_scripture/ranged_ability/judicial_marker";
  readonly ability = JudicialAbility;
}
for (const cls of [ReplicaFabricatorScripture, OcularWardenScripture, VitalityMatrixScripture, JudicialVisorScripture, ClockworkArmamentsScripture, SpatialGatewayScripture, LinkedVanguardScripture, JudicialMarkerScripture]) registerScripture(cls);

registerType("/obj/item/clockwork/replica_fabricator", ReplicaFabricator);
registerType("/obj/machinery/door/airlock/clockwork", ClockworkAirlock);
registerType("/obj/machinery/door/window/clockwork", ClockworkWindoor);
registerType("/obj/structure/destructible/clockwork/wall_gear", WallGear);
registerType("/obj/structure/destructible/clockwork/ocular_warden", OcularWarden);
hostileMachineClasses.push(OcularWarden);
registerType("/obj/item/clothing/glasses/judicial_visor", JudicialVisor);
registerType("/obj/effect/clockwork/judicial_marker", JudicialMarker);
registerType("/obj/item/clothing/head/helmet/clockwork", clockworkArmor(Helmet));
registerType("/obj/item/clothing/suit/armor/clockwork", clockworkArmor(Clothing));
registerType("/obj/item/clothing/gloves/clockwork", clockworkArmor(Gloves));
registerType("/obj/item/clothing/shoes/clockwork", clockworkArmor(Shoes));
registerType("/obj/item/clockwork/weapon/ratvarian_spear", RatvarianSpear);
registerType("/obj/effect/clockwork/spatial_gateway", SpatialGateway);

/**
 * /obj/item/storage/toolbox/brass: a brass box of up to 28 tools. The prefilled ones come with a replica fabricator
 * and brass tools, and the ones made while Ratvar walks add a slab
 */
export class BrassToolbox extends Toolbox {
  override type = "/obj/item/storage/toolbox/brass";
  override populate() {
    const v = resolvedVars(this.type);
    const fabricator = pathOf(v.fabricatorType);
    if (this.isType("/obj/item/storage/toolbox/brass/prefilled") && fabricator) world.spawn(fabricator, this);
    super.populate();
    const slab = pathOf(v.slabType);
    if (this.isType("/obj/item/storage/toolbox/brass/prefilled/ratvar") && slab) world.spawn(slab, this);
  }
}
registerType("/obj/item/storage/toolbox/brass", BrassToolbox);

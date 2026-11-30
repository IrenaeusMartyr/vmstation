// Mechs! Ported (simplified) from modules/mecha. Climb in (drag yourself onto it), walk around in a big metal
// suit, click to use the selected equipment, click the mech itself for its menu. Robotics builds them from a
// chassis + the matching limbs + a power cell, printed at the exosuit fabricator
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists, initial } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Cell, Projectile, fireProjectile } from "../combat/weapons";
import { Mineral } from "../turfs/turfs";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { Lathe } from "../research/research";

/** The original mecha_equipment types we know what to do with */
enum EquipKind {
  Weapon,
  Drill,
  Clamp,
  Other,
}

function kindOf(item: Item): EquipKind {
  if (item.isType("/obj/item/mecha_parts/mecha_equipment/weapon")) return EquipKind.Weapon;
  if (item.isType("/obj/item/mecha_parts/mecha_equipment/drill")) return EquipKind.Drill;
  if (item.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp")) return EquipKind.Clamp;
  return EquipKind.Other;
}

export class Mecha extends Obj {
  override type = "/obj/mecha";
  override density = true;
  override anchored = true;
  pilot: Living | null = null;
  cell: Cell | null = null;
  equipment: Item[] = [];
  selected: Item | null = null;
  /** Crates the ripley is hauling */
  cargo: Obj[] = [];
  stepIn = 10;
  stepEnergyDrain = 10;
  maxEquip = 3;
  nextStep = 0;
  nextUse = 0;
  baseState = "";

  override initialize() {
    super.initialize();
    this.baseState = this.iconState.replace(/-open$/, "");
    if (!this.cell) this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/high", this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.pilot ? this.baseState : `${this.baseState}-open`;
  }

  // ---- getting in and out ----
  async mouseDrop(dropped: Atom, user: Mob) {
    if (dropped !== user || !(user instanceof Living) || this.pilot || !user.adjacent(this) || user.incapacitated()) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} starts climbing into ${escapeHtml(this.name)}.</span>`);
    if (!(await user.doAfter(40, this)) || this.pilot) return true;
    user.stopPulling();
    user.forceMove(this);
    user.eye = this; // The camera rides along
    this.pilot = user;
    this.updateIcon();
    this.playSound("sound/mecha/mechmove01.ogg", 50, true);
    user.toChat(`<span class='notice'>You climb into ${escapeHtml(this.name)}. Click the mech to open its menu.</span>`);
    return true;
  }
  eject() {
    const p = this.pilot;
    if (!p) return;
    this.pilot = null;
    if (p.eye === this) p.eye = null;
    p.forceMove(this.getTurf());
    this.updateIcon();
  }

  /** The pilot pressing directions */
  relaymove(mob: Mob, dir: number) {
    if (mob !== this.pilot || Date.now() < this.nextStep) return;
    this.nextStep = Date.now() + Math.max(1, this.stepIn) * 100;
    if (!this.cell || !this.cell.use(this.stepEnergyDrain)) {
      mob.toChat("<span class='warning'>The mech is out of power!</span>");
      return;
    }
    if (this.dir !== dir) {
      this.dir = dir;
      this.playSound("sound/mecha/mechturn.ogg", 30, true);
      return;
    }
    // Mechs are anchored so nobody can drag them around. let go just long enough to take our own step
    this.anchored = false;
    const moved = this.step(dir);
    this.anchored = true;
    if (moved) this.playSound("sound/mecha/mechstep.ogg", 40, true);
  }

  // ---- equipment ----
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/mecha_parts/mecha_equipment")) {
      if (this.equipment.length >= this.maxEquip) return user.toChat("<span class='warning'>No more room for equipment.</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.equipment.push(item);
      this.selected ??= item;
      user.toChat(`<span class='notice'>You attach ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if (item instanceof Cell && !this.pilot) {
      if (!user.transferItemTo(item, this)) return true;
      if (this.cell) this.cell.forceMove(this.getTurf());
      this.cell = item;
      user.toChat("<span class='notice'>You swap the mech's power cell.</span>");
      return true;
    }
    if (item.isTool("welder") && user.intent !== Intent.Harm) {
      this.repairDamage(20);
      user.toChat(`<span class='notice'>You patch up ${escapeHtml(this.name)}. (${Math.round(this.objIntegrity)}/${this.maxIntegrity})</span>`);
      return true;
    }
    this.takeDamage(item.force);
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} hits ${escapeHtml(this.name)} with ${escapeHtml(item.name)}!</span>`);
    return true;
  }

  override bulletAct(p: Atom) {
    if (p instanceof Projectile) this.takeDamage(p.damage, p.damageType === "fire" ? "burn" : "brute", (p.flag as "bullet" | "laser") ?? "bullet");
    return true;
  }

  menu(user: Mob) {
    const opts = [
      ...this.equipment.map((e) => ({ id: `sel:${e.id}`, name: `${e === this.selected ? "▶ " : ""}${e.name}` })),
      ...(this.cargo.length ? [{ id: "unload", name: `Unload cargo (${this.cargo.length})` }] : []),
      { id: "eject", name: "Eject" },
    ];
    const cell = this.cell ? `${Math.round(this.cell.percent())}%` : "no cell";
    user.client?.openWindow({ id: `picker:mech${this.id}`, kind: "picker", title: `${this.name}: ${Math.round((this.objIntegrity / this.maxIntegrity) * 100)}% hull, ${cell}`, width: 340, height: 300, data: { ui: "mecha", action: "menu", arg: "opt", extra: { mech: this.id }, options: opts } });
  }

  /** The pilot clicked something */
  async use(target: Atom) {
    const pilot = this.pilot;
    if (!pilot) return;
    if (target === this) return this.menu(pilot);
    const eq = this.selected;
    if (!eq || Date.now() < this.nextUse) return;
    const cooldown = Number(initial(eq.type, "equipCooldown") ?? 10);
    const drain = Number(initial(eq.type, "energyDrain") ?? 10);
    if (!this.cell || !this.cell.use(drain)) return pilot.toChat("<span class='warning'>Not enough power!</span>");
    this.nextUse = Date.now() + cooldown * 100;
    const t = this.getTurf()!;
    switch (kindOf(eq)) {
      case EquipKind.Weapon: {
        const proj = (initial<{ $type?: string } | string>(eq.type, "projectile") as { $type?: string } | undefined)?.$type;
        if (!proj || !typeExists(proj)) return;
        const shots = Number(initial(eq.type, "projectilesPerShot") ?? 1);
        for (let i = 0; i < shots; i++) fireProjectile(proj, t, target, pilot, shots > 1 ? 15 : 0);
        const snd = initial<string>(eq.type, "fireSound");
        if (snd) this.playSound(snd.replace(/\.ogg$/, ""), 50, true);
        log(LogCategory.Attack, `${pilot.ckey} fired ${eq.name} from ${this.name} at ${target.name}`);
        return;
      }
      case EquipKind.Drill: {
        if (!world.adjacent(this, target)) return;
        this.playSound("sound/weapons/drill.ogg", 50, true);
        if (target instanceof Mineral) target.gets_drilled(pilot);
        else if (target instanceof Living) {
          target.adjustBruteLoss(15);
          target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} drills ${escapeHtml(target.name)}!</span>`);
          log(LogCategory.Attack, `${pilot.ckey} drilled ${target.ckey ?? "npc"}/${target.name} with ${this.name}`);
        } else if (target instanceof Obj) target.takeDamage(20);
        return;
      }
      case EquipKind.Clamp: {
        if (!world.adjacent(this, target)) return;
        if (target instanceof Obj && !target.anchored && target.isType("/obj/structure") && this.cargo.length < 15) {
          target.forceMove(this);
          this.cargo.push(target);
          pilot.toChat(`<span class='notice'>You lift ${escapeHtml(target.name)} into the cargo compartment.</span>`);
        } else if (target instanceof Living) {
          target.adjustBruteLoss(eq.isType("/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill") ? 25 : 2);
          target.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} squeezes ${escapeHtml(target.name)}!</span>`);
        }
        return;
      }
    }
  }

  override objDestruction(damageType: string) {
    this.eject();
    const t = this.getTurf();
    for (const c of [...this.cargo]) c.forceMove(t);
    const wreck = (resolvedVars(this.type).wreckage as { $type?: string } | undefined)?.$type;
    if (t && wreck && typeExists(wreck)) world.spawn(wreck, t);
    this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} is destroyed!</span>`);
    this.playSound("sound/effects/explosion1.ogg", 60, true);
    super.objDestruction(damageType);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Hull: ${Math.round((this.objIntegrity / this.maxIntegrity) * 100)}%. ${this.equipment.length ? `Equipment: ${this.equipment.map((e) => escapeHtml(e.name)).join(", ")}.` : "No equipment."}`);
    return l;
  }
}

registerUI("mecha", (p, action, params) => {
  const m = world.get(Number(params.mech));
  if (!(m instanceof Mecha) || p.mob !== m.pilot) return;
  const opt = String(params.opt ?? "");
  if (opt === "eject") m.eject();
  else if (opt === "unload") {
    const t = m.getTurf();
    for (const c of m.cargo.splice(0)) c.forceMove(t);
  } else if (opt.startsWith("sel:")) m.selected = m.equipment.find((e) => e.id === Number(opt.slice(4))) ?? m.selected;
});

// Pilots click through the mech
world.events.on("preClick", (mob: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(mob.loc instanceof Mecha) || mob.loc.pilot !== mob) return;
  pre.handled = true;
  void mob.loc.use(target);
});

// ---- building them: chassis + limbs + a cell ----
/** Chassis name -> the mech it turns into, and the part name prefix it needs (firefighter uses ripley limbs) */
function recipeFor(chassisType: string) {
  const name = chassisType.split("/").pop()!;
  const mech = subtypesOf("/obj/mecha").find((p) => p.endsWith(`/${name}`));
  const prefix = name === "firefighter" ? "ripley" : name;
  const parts = subtypesOf("/obj/item/mecha_parts/part").filter((p) => p.split("/").pop()!.startsWith(`${prefix}_`));
  return mech ? { mech, parts } : null;
}

export class MechChassis extends Item {
  override type = "/obj/item/mecha_parts/chassis";
  attached = new Set<string>();
  hasCell = false;
  override attackBy(item: Item, user: Mob) {
    const r = recipeFor(this.type);
    if (!r) return super.attackBy(item, user);
    if (r.parts.includes(item.type) && !this.attached.has(item.type)) {
      user.unequip(item);
      item.qdel();
      this.attached.add(item.type);
    } else if (item instanceof Cell && !this.hasCell) {
      user.unequip(item);
      item.qdel();
      this.hasCell = true;
    } else return super.attackBy(item, user);
    const missing = r.parts.filter((p) => !this.attached.has(p)).map((p) => String(initial(p, "name") ?? p));
    if (missing.length || !this.hasCell) {
      user.toChat(`<span class='notice'>Still needs: ${[...missing, ...(this.hasCell ? [] : ["a power cell"])].map(escapeHtml).join(", ")}.</span>`);
      return true;
    }
    const t = this.getTurf();
    user.unequip(this, true);
    const mech = world.spawn<Mecha>(r.mech, t);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} finishes building ${escapeHtml(mech.name)}!</span>`);
    log(LogCategory.Game, `${user.ckey} built a ${mech.name}`);
    this.qdel();
    return true;
  }
}

/** The exosuit fabricator is a lathe that prints MECHFAB designs */
export const MECHFAB = 16;
export class ExosuitFabricator extends Lathe {
  override type = "/obj/machinery/mecha_part_fabricator";
  override initialize() {
    super.initialize();
    this.buildType = MECHFAB;
  }
}

registerType("/obj/mecha", Mecha);
registerType("/obj/item/mecha_parts/chassis", MechChassis);
registerType("/obj/machinery/mecha_part_fabricator", ExosuitFabricator);

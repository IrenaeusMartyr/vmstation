// The exosuit models (mecha/working/ripley.dm, combat/*.dm, medical/*.dm):
//  - Ripleys: a cargo hold, ore collection, faster in thin air (lavaland), goliath hide plating, the MK-II, the
//    firefighter, the deathsquad's DEATH-RIPLEY and the dusty mining one found on lavaland
//  - Gygax: leg actuator overload (the dark Gygax adds thrusters)
//  - Durand: the defence grid, which blocks everything from the front at a heavy power cost
//  - Phazon: microtool arrays and phasing through walls
//  - Marauder, Seraph and Mauler: smoke, thrusters, zoom
//  - H.O.N.K.: squeaks as it walks and has a sound board; Reticence: the mime's silent mech
//  - Odysseus: the pilot sees the medical HUD
//  The "loaded" variants come with their original weapons and full ammo
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable, ThrownThing } from "../../engine/movable";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Obj, type ArmorType } from "../../engine/obj";
import { Mecha, MECHA_INT_TEMP_CONTROL, MECHA_INT_TANK_BREACH, MECHA_INT_CONTROL_LOST } from "./mecha";
import { MechEquipment } from "./equipment_base";
import { MechBallistic } from "./weapons";
import { MechDrill } from "./tools";
import { lowPressure } from "../mining/kinetic";
import { Effect } from "../effects/effects";
import { pick, prob } from "../util";

const e = escapeHtml;

/** Spawn and attach the equipment a loaded mech comes with, then fill the ammo (max_ammo()) */
function loadOut(m: Mecha, paths: string[]) {
  for (const p of paths) {
    if (!typeExists(p)) continue;
    const eq = world.spawn<MechEquipment>(p, m);
    eq.attach(m);
  }
  for (const g of m.equipment) if (g instanceof MechBallistic) g.projectilesCache = g.projectilesCacheMax;
}

// ---- Ripley ----
export class Ripley extends Mecha {
  override type = "/obj/mecha/working/ripley";
  cargoCapacity = 15;
  fastPressureStepIn = 1.5;
  slowPressureStepIn = 2;
  /** Goliath hide plates strapped on (the armor_plate component) */
  hides = 0;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.cargoCapacity = Number(v.cargoCapacity ?? 15);
    this.fastPressureStepIn = Number(v.fastPressureStepIn ?? 1.5);
    this.slowPressureStepIn = Number(v.slowPressureStepIn ?? 2);
    if (this.isType("/obj/mecha/working/ripley/deathripley")) loadOut(this, [this.isType("/obj/mecha/working/ripley/deathripley/real") ? "/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill/real" : "/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp/kill"]);
    if (this.isType("/obj/mecha/working/ripley/mining")) this.setupMiner();
    this.updatePressure();
  }
  /** The dusty lavaland miner: low charge, a drill (or a plasma cutter), a clamp, an ore box and a scanner */
  setupMiner() {
    this.objIntegrity = 75;
    if (this.cell) this.cell.charge = Math.floor(this.cell.charge * 0.25);
    loadOut(this, [prob(70) ? (prob(15) ? "/obj/item/mecha_parts/mecha_equipment/drill/diamonddrill" : "/obj/item/mecha_parts/mecha_equipment/drill") : "/obj/item/mecha_parts/mecha_equipment/weapon/energy/plasma"]);
    const box = world.spawn<Obj>("/obj/structure/ore_box", this);
    this.cargo.push(box);
    loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/hydraulic_clamp", "/obj/item/mecha_parts/mecha_equipment/mining_scanner"]);
    for (const t of [...this.contents]) if (t.isType("/obj/item/mecha_parts/mecha_tracking")) t.qdel();
  }
  /** update_pressure(): faster in thin air, and the drills work twice as fast */
  updatePressure() {
    const low = lowPressure(this.getTurf());
    this.stepIn = low ? this.fastPressureStepIn : this.slowPressureStepIn;
    for (const d of this.equipment) if (d instanceof MechDrill) d.equipCooldown = Number(resolvedVars(d.type).equipCooldown ?? 15) / (low ? 2 : 1);
  }
  override mechStep(dir: number) {
    const moved = super.mechStep(dir);
    this.updatePressure();
    return moved;
  }
  override filterInternalDamage(possible: number[]) {
    return this.enclosed ? possible : possible.filter((f) => f !== MECHA_INT_TEMP_CONTROL && f !== MECHA_INT_TANK_BREACH);
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.hides) o.push({ icon: this.icon, state: this.hides < 3 ? (this.occupant ? "ripley-g" : "ripley-g-open") : this.occupant ? "ripley-g-full" : "ripley-g-full-open", layer: 0.1 });
    return o;
  }
  override movedInside(h: import("../mobs/living").Living) {
    const ok = super.movedInside(h);
    this.updateIcon();
    return ok;
  }
  override goOut(forced = false, to?: Atom | null) {
    super.goOut(forced, to);
    this.updateIcon();
  }
  /** applyplate(): goliath hides, three at most */
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/sheet/animalhide/goliath_hide")) {
      if (this.hides >= 3) return user.toChat(`<span class='warning'>You can't improve ${e(this.name)} any further!</span>`), true;
      (item as Item & { use(n: number): boolean }).use(1);
      this.hides++;
      const a = { ...(this.armor ?? {}) } as Record<ArmorType, number>;
      a.melee = (a.melee ?? 0) + 10;
      a.bullet = (a.bullet ?? 0) + 5;
      a.laser = (a.laser ?? 0) + 5;
      this.armor = a;
      user.toChat(`<span class='info'>You strengthen ${e(this.name)}, improving its resistance against melee, bullet and laser damage.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.hides) l.push(this.hides < 3 ? `<span class='notice'>Its armor is enhanced with ${this.hides} goliath hide plates.</span>` : "<span class='notice'>It's wearing a fearsome carapace entirely composed of goliath hide plates - its pilot must be an experienced monster hunter.</span>");
    else l.push("<span class='notice'>It has attachment points for strapping monster hide on for added protection.</span>");
    return l;
  }
  override extraStats() {
    let s = "<b>Cargo Compartment Contents:</b><div style='margin-left: 15px;'>";
    s += this.cargo.length ? this.cargo.map((o) => `<a href='#' data-act='drop_cargo' data-p='${e(JSON.stringify({ o: o.id }))}'>Unload</a> : ${e(o.name)}<br>`).join("") : "Nothing";
    return `${s}</div>`;
  }
  override exAct(severity: number) {
    for (const o of [...this.cargo]) if (prob(30 / severity)) {
      this.cargo = this.cargo.filter((c) => c !== o);
      o.forceMove(this.getTurf());
    }
    super.exAct(severity);
  }
  override objDestruction(damageFlag: ArmorType | null) {
    const t = this.getTurf();
    for (const a of [...this.cargo]) {
      a.forceMove(t);
      a.step(pick([1, 2, 4, 8]));
    }
    this.cargo = [];
    super.objDestruction(damageFlag);
  }
}
world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  if (action !== "drop_cargo" || !(m instanceof Ripley)) return;
  const o = m.cargo.find((c) => c.id === Number(params.o));
  if (!o) return;
  m.occupantMessage(`<span class='notice'>You unload ${e(o.name)}.</span>`);
  o.forceMove(m.getTurf());
  m.cargo = m.cargo.filter((c) => c !== o);
});

// ---- combat mechs ----
export class Gygax extends Mecha {
  override type = "/obj/mecha/combat/gygax";
  override initialize() {
    super.initialize();
    this.extraActions = this.isType("/obj/mecha/combat/gygax/dark") ? ["overload", "thrusters"] : ["overload"];
    if (this.isType("/obj/mecha/combat/gygax/dark")) {
      this.cell?.qdel();
      this.cell = world.spawn("/obj/item/stock_parts/cell/hyper", this);
    }
    if (this.isType("/obj/mecha/combat/gygax/dark/loaded")) loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/carbine", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang", "/obj/item/mecha_parts/mecha_equipment/teleporter", "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay"]);
  }
}

export class Phazon extends Mecha {
  override type = "/obj/mecha/combat/phazon";
  override initialize() {
    super.initialize();
    this.extraActions = ["damtype", "phasing"];
  }
}

export class Marauder extends Mecha {
  override type = "/obj/mecha/combat/marauder";
  override initialize() {
    super.initialize();
    this.extraActions = ["smoke", "thrusters", "zoom"];
    this.bumpsmash = true;
    const t = this.type;
    if (t === "/obj/mecha/combat/marauder/loaded") loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/energy/pulse", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack", "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay", "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster"]);
    else if (t === "/obj/mecha/combat/marauder/seraph") loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/energy/pulse", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack", "/obj/item/mecha_parts/mecha_equipment/teleporter", "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay", "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster"]);
    else if (t === "/obj/mecha/combat/marauder/mauler/loaded") loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/lmg", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/scattershot", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/missile_rack", "/obj/item/mecha_parts/mecha_equipment/tesla_energy_relay", "/obj/item/mecha_parts/mecha_equipment/antiproj_armor_booster"]);
  }
}

// ---- the Durand and its defence grid ----
/** /obj/durand_shield: sits on the Durand's tile, takes the hits when defence mode is up */
export class DurandShield extends Effect {
  override type = "/obj/durand_shield";
  chassis: Durand | null = null;
  switching = false;
  override initialize() {
    super.initialize();
    this.icon = "icons/mecha/durand_shield";
    this.iconState = "shield_null";
    this.pixelY = 4;
    this.mouseOpacity = 0;
  }
}

export class Durand extends Mecha {
  override type = "/obj/mecha/combat/durand";
  /** blob_act(): the defense grid soaks up attacks from in front */
  override blobAct(B: Atom | null): unknown {
    if (B && this.defenseCheck(B.getTurf())) {
      this.absorb(400);
      return undefined;
    }
    return super.blobAct(B);
  }
  /** hitby(): the shield takes a throw from in front, at the cost of the throw's force in charge */
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (this.defenseCheck(AM.loc)) {
      this.absorb(AM.throwforce);
      return false;
    }
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
  shield: DurandShield | null = null;
  override initialize() {
    super.initialize();
    this.extraActions = ["defense"];
    this.ensureShield();
  }
  ensureShield() {
    if (!this.shield || this.shield.destroyed) {
      this.shield = world.spawn<DurandShield>("/obj/durand_shield", this.getTurf());
      this.shield.chassis = this;
      this.shield.layer = this.layer + 0.01;
    }
    return this.shield;
  }
  /** activate(): raise or drop the grid */
  async toggleDefense(forced = false) {
    const sh = this.ensureShield();
    if (!this.occupant && !forced) return;
    if (sh.switching && !forced) return;
    if (!this.defenseMode && (!this.cell || this.cell.charge < 100)) return this.occupantMessage("<span class='warning'>Insufficient power; cannot activate defense mode.</span>");
    sh.switching = true;
    this.defenseMode = !this.defenseMode;
    if (!forced) this.occupantMessage(`<span class='notice'>Defense mode ${this.defenseMode ? "enabled" : "disabled"}.</span>`);
    this.refreshActions();
    sh.dir = this.dir;
    if (this.defenseMode) {
      world.fx({ kind: "flick", target: sh.id, state: "shield_raise", duration: 300 } as never, sh);
      sh.playSound("sound/mecha/mech_shield_raise.ogg", 50, false);
      sh.lightRange = 1.4;
      sh.lightColor = "#00FFFF";
      await new Promise((r) => setTimeout(r, 300));
      sh.iconState = "shield";
    } else {
      world.fx({ kind: "flick", target: sh.id, state: "shield_drop", duration: 500 } as never, sh);
      sh.playSound("sound/mecha/mech_shield_drop.ogg", 50, false);
      await new Promise((r) => setTimeout(r, 500));
      sh.lightRange = 0;
      sh.iconState = "shield_null";
    }
    sh.changed();
    sh.switching = false;
  }
  /** defense_check(): is the attacker inside the grid's cone? */
  defenseCheck(at: Atom | null) {
    const sh = this.shield;
    if (!this.defenseMode || !sh || sh.switching || !at) return false;
    switch (this.dir) {
      case 1: return Math.abs(this.x - at.x) <= (this.y - at.y) * -2;
      case 2: return Math.abs(this.x - at.x) <= (this.y - at.y) * 2;
      case 4: return Math.abs(this.y - at.y) <= (this.x - at.x) * -2;
      case 8: return Math.abs(this.y - at.y) <= (this.x - at.x) * 2;
    }
    return false;
  }
  /** The grid soaks it up, paid for in charge */
  absorb(damage: number) {
    const sh = this.shield!;
    world.fx({ kind: "flick", target: sh.id, state: "shield_impact", duration: 300 } as never, sh);
    sh.playSound("sound/mecha/mech_shield_deflect.ogg", 100, true);
    if (!this.usePower(damage * 100)) {
      if (this.cell) this.cell.charge = 0;
      void this.toggleDefense(true);
    }
  }
  override process() {
    const r = super.process();
    if (this.defenseMode && !this.usePower(100)) void this.toggleDefense(true);
    return r;
  }
  override mechStep(dir: number) {
    const moved = super.mechStep(dir);
    if (this.shield) {
      this.shield.forceMove(this.getTurf());
      this.shield.dir = this.dir;
    }
    return moved;
  }
  override mechTurn(dir: number) {
    const r = super.mechTurn(dir);
    if (this.shield) this.shield.dir = dir;
    return r;
  }
  override forceMove(dest: Atom | null) {
    const r = super.forceMove(dest);
    this.shield?.forceMove(this.getTurf());
    return r;
  }
  override goOut(forced = false, to?: Atom | null) {
    if (this.defenseMode) void this.toggleDefense(true);
    super.goOut(forced, to);
  }
  override destroy() {
    this.shield?.qdel();
    super.destroy();
  }
}
world.events.on("mechDefenseToggle", (m: Mecha) => {
  if (m instanceof Durand) void m.toggleDefense();
});
// prehit / attack_generic: hits from inside the cone land on the grid instead
world.events.on("mechHit", (m: Mecha, attackDir: number, out: { blocked: boolean; damage?: number; from?: Atom | null }) => {
  if (!(m instanceof Durand) || !m.defenseMode || !attackDir) return;
  const off = ({ 1: [0, 1], 2: [0, -1], 4: [1, 0], 8: [-1, 0], 5: [1, 1], 6: [1, -1], 9: [-1, 1], 10: [-1, -1] } as Record<number, [number, number]>)[attackDir] ?? [0, 0];
  const probe = { x: m.x + off[0], y: m.y + off[1] } as Atom;
  if (!m.defenseCheck(probe)) return;
  out.blocked = true;
  m.absorb(out.damage ?? 10);
});

// ---- the clown and mime mechs ----
const HONK_SOUNDS: Record<string, [string, number]> = {
  sadtrombone: ["sound/misc/sadtrombone.ogg", 50], bikehorn: ["sound/items/bikehorn.ogg", 50], airhorn2: ["sound/items/airhorn2.ogg", 40], carhorn: ["sound/items/carhorn.ogg", 80],
  party_horn: ["sound/items/party_horn.ogg", 50], reee: ["sound/effects/reee.ogg", 50], weeoo1: ["sound/items/weeoo1.ogg", 50], hiss1: ["sound/voice/hiss1.ogg", 50],
  armbomb: ["sound/weapons/armbomb.ogg", 50], saberon: ["sound/weapons/saberon.ogg", 50], airlock_alien_prying: ["sound/machines/airlock_alien_prying.ogg", 50],
  lightningbolt: ["sound/magic/lightningbolt.ogg", 50], explosionfar: ["sound/effects/explosionfar.ogg", 50],
};
export class Honker extends Mecha {
  override type = "/obj/mecha/combat/honker";
  squeak = false;
  override initialize() {
    super.initialize();
    // The dark H.O.N.K. (clown ops) has thrusters, a hyper cell, and comes armed when it's the loaded one
    if (this.isType("/obj/mecha/combat/honker/dark")) {
      this.extraActions = ["thrusters"];
      this.cell?.qdel();
      this.cell = world.spawn("/obj/item/stock_parts/cell/hyper", this);
    }
    if (this.isType("/obj/mecha/combat/honker/dark/loaded")) loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/honker", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/banana_mortar/bombanana", "/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/launcher/flashbang/tearstache"]);
  }
  override mechStep(dir: number) {
    const moved = super.mechStep(dir);
    if (moved) {
      if (!this.squeak) this.playSound("clownstep", 70, true);
      this.squeak = !this.squeak;
    }
    return moved;
  }
  override reportInternalDamage() {
    let s = super.reportInternalDamage();
    if (this.internalDamage & MECHA_INT_TEMP_CONTROL) s += "<font color='red'><b>CLOWN SUPPORT SYSTEM MALFUNCTION</b></font><br>";
    if (this.internalDamage & MECHA_INT_TANK_BREACH) s += "<font color='red'><b>GAS TANK HONK</b></font><br>";
    if (this.internalDamage & MECHA_INT_CONTROL_LOST) s += "<font color='red'><b>HONK-A-DOODLE</b></font><br>";
    return s;
  }
  override extraStats() {
    return `<b>Sounds of HONK:</b><div style='margin-left:15px'>${Object.keys(HONK_SOUNDS).map((k) => `<a href='#' data-act='play_sound' data-p='${e(JSON.stringify({ s: k }))}'>${k.replace(/_/g, " ")}</a>`).join(" ")}</div>`;
  }
}
world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  if (action !== "play_sound" || !(m instanceof Honker)) return;
  const snd = HONK_SOUNDS[String(params.s)];
  if (snd) m.playSound(snd[0], snd[1], false);
});

export class Reticence extends Mecha {
  override type = "/obj/mecha/combat/reticence";
  override initialize() {
    super.initialize();
    this.stepsound = null;
    this.turnsound = null;
    if (this.isType("/obj/mecha/combat/reticence/loaded")) loadOut(this, ["/obj/item/mecha_parts/mecha_equipment/weapon/ballistic/silenced", "/obj/item/mecha_parts/mecha_equipment/rcd"]);
  }
}

// ---- medical mechs ----
export class MedicalMech extends Mecha {
  override type = "/obj/mecha/medical";
  override mechTurn(dir: number) {
    this.dir = dir;
    this.playSound("sound/mecha/mechmove01.ogg", 40, true);
    return true;
  }
  override mechStep(dir: number) {
    const s = this.stepsound;
    this.stepsound = null;
    const moved = super.mechStep(dir);
    this.stepsound = s;
    if (moved) this.playSound("sound/mecha/mechstep.ogg", 25, true);
    return moved;
  }
}
/** The Odysseus's pilot sees the medical HUD */
export function inOdysseus(m: Mob) {
  return m.loc instanceof Mecha && m.loc.isType("/obj/mecha/medical/odysseus") && m.loc.occupant === m;
}

void (null as unknown as Movable);

registerType("/obj/mecha/working/ripley", Ripley);
registerType("/obj/mecha/combat/gygax", Gygax);
registerType("/obj/mecha/combat/phazon", Phazon);
registerType("/obj/mecha/combat/marauder", Marauder);
registerType("/obj/mecha/combat/durand", Durand);
registerType("/obj/durand_shield", DurandShield);
registerType("/obj/mecha/combat/honker", Honker);
registerType("/obj/mecha/combat/reticence", Reticence);
registerType("/obj/mecha/medical", MedicalMech);

// The powersuit, a /vm/station original and the end of the research tree: a control unit worn on the back that unfolds
// into a sealed suit. What it can do besides is in its modules, each switched on and off by itself, and everything that
// is running draws on the unit's power cell. Whatever was worn in the suit's place waits in the unit until it folds away.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { NODROP, Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Human, type SlotName } from "../mobs/human";
import { Cell, EnergyGun } from "../combat/weapons";
import { HudType } from "../huds";
import { addProtolatheCategory } from "../research/production";
import { Design, PROTOLATHE, SSresearch, TECHWEB_POINT_TYPE_GENERIC, TechwebNode } from "../research/techweb";
import { openUI, updateUIs, type UIHost } from "../ui";
import { displayTimeText } from "../util";
import { log, LogCategory } from "../../log";
import { Magboots } from "./clothing_toggles";
import { Hardsuit, ResearchHardsuitHelmet } from "./hardsuits";
import { SuitJetpack } from "./tanks";

const UNIT = "/obj/item/powersuit";
const MODULE = "/obj/item/powersuit_module";
const CANNON = "/obj/item/gun/energy/laser/powersuit";

/** Cell units a second the suit itself takes while it's deployed */
const BASE_DRAIN = 1;
const MAX_MODULES = 6;
/** The least charge the suit will deploy with */
const DEPLOY_CHARGE = 100;
const DEPLOY_TIME = 30;
/** What the armour plating adds to every piece, and how far it goes */
const PLATING = 30;
const PLATING_CEILING = 90;
const PLATED = ["melee", "bullet", "laser", "energy", "bomb"] as const;
const CHASSIS_SLOWDOWN = 1;
/** How long a strong electromagnetic pulse keeps the modules down; a weak one half as long */
const EMP_REBOOT = 100;
/** The cell percentages that set off a warning */
const LOW_POWER = [25, 10];
const SUIT_TINT = "#a8b8ff";

const enum ModuleId {
  Armor = "armor",
  Cannon = "cannon",
  Nanite = "nanite",
  Servo = "servo",
  Thruster = "thruster",
  Magnet = "magnet",
  Medical = "medical",
}

interface ModuleDef {
  id: ModuleId;
  name: string;
  desc: string;
  iconState: string;
  /** Cell units a second while it's switched on */
  drain: number;
}
const MODULES: readonly ModuleDef[] = [
  { id: ModuleId.Armor, name: "armor plating module", desc: "Thick plates for every part of the suit. Much more armor.", iconState: "ash_plating", drain: 2 },
  { id: ModuleId.Cannon, name: "arm cannon module", desc: "Turns one of your hands into a laser cannon powered by the suit's cell.", iconState: "cyborg_upgrade5", drain: 1 },
  { id: ModuleId.Nanite, name: "nanite interface module", desc: "Ties the suit into your body. Slowly repairs bruises, burns and toxin damage.", iconState: "cyborg_upgrade1", drain: 8 },
  { id: ModuleId.Servo, name: "servo module", desc: "Motors in the legs. The suit stops slowing you down.", iconState: "servo", drain: 4 },
  { id: ModuleId.Thruster, name: "thruster module", desc: "A jetpack built into the chassis. It runs on the tank in the suit's storage slot.", iconState: "cyborg_upgrade4", drain: 1 },
  { id: ModuleId.Magnet, name: "magnetic traction module", desc: "Replaces the suit's boots with magnetic ones that hold on to the floor.", iconState: "cyborg_upgrade2", drain: 1 },
  { id: ModuleId.Medical, name: "medical visor module", desc: "Shows the health of everyone in sight on the helmet's visor.", iconState: "cyborg_upgrade1", drain: 1 },
];
const moduleDef = (id: string) => MODULES.find((m) => m.id === id) ?? null;

defineType(UNIT, "/obj/item", {
  name: "powersuit control unit",
  desc: "A heavy backpack with a big red button. Contains an entire powersuit folded up in a way that violates at least three laws of physics.",
  // Drawn to match the hardsuit it deploys (tools/scripts/art/make_powersuit.py)
  icon: "icons/vm/powersuit",
  iconState: "powersuit",
  itemState: "powersuit",
  mobOverlayIcon: "icons/vm/powersuit",
  wornIconState: "powersuit_worn",
  lefthandFile: "icons/vm/powersuit_lefthand",
  righthandFile: "icons/vm/powersuit_righthand",
  wClass: 4,
  slotFlags: 1024, // ITEM_SLOT_BACK
});
defineType(MODULE, "/obj/item", { name: "powersuit module", desc: "Goes in a powersuit.", icon: "icons/obj/module", iconState: "cyborg_upgrade3", wClass: 2 });
for (const m of MODULES) defineType(`${MODULE}/${m.id}`, MODULE, { name: m.name, desc: m.desc, iconState: m.iconState });
defineType(CANNON, "/obj/item/gun/energy/laser", { name: "arm cannon", desc: "Your hand, but it's a laser now." });

const powersuitNode = new TechwebNode();
powersuitNode.id = "powersuits";
powersuitNode.displayName = "Powersuits";
powersuitNode.description = "Modular, self-deploying combat suits. The peak of the research tree.";
powersuitNode.prereqIds = ["adv_weaponry", "adv_power", "nanite_bio"];
powersuitNode.designIds = ["powersuit_unit", ...MODULES.map((m) => `powersuit_${m.id}`)];
powersuitNode.researchCosts = { [TECHWEB_POINT_TYPE_GENERIC]: 15000 };
SSresearch.addNode(powersuitNode);
addProtolatheCategory("Powersuits");
function powersuitDesign(id: string, name: string, materials: Record<string, number>, buildPath: string) {
  const D = new Design();
  D.id = id;
  D.name = name;
  D.buildType = PROTOLATHE;
  D.materials = materials;
  D.buildPath = buildPath;
  D.category = ["Powersuits"];
  SSresearch.addDesign(D);
}
powersuitDesign("powersuit_unit", "Powersuit Control Unit", { "/datum/material/iron": 20000, "/datum/material/glass": 5000, "/datum/material/silver": 6000, "/datum/material/gold": 4000, "/datum/material/titanium": 8000 }, UNIT);
for (const m of MODULES) powersuitDesign(`powersuit_${m.id}`, `Powersuit ${m.name}`, { "/datum/material/iron": 4000, "/datum/material/glass": 2000, "/datum/material/gold": 1500 }, `${MODULE}/${m.id}`);

export class PowersuitModule extends Item {
  override type = MODULE;
  get moduleId() {
    return this.type.split("/").pop()!;
  }
}

/** The arm cannon fires off the suit's own cell. What an electromagnetic pulse does to it is up to the suit */
class PowersuitCannon extends EnergyGun {
  override type = CANNON;
  override empAct() {}
}

/** The pieces of a deployed suit */
interface SuitParts {
  helmet: ResearchHardsuitHelmet;
  chassis: Hardsuit;
  gauntlets: Item;
  boots: Item;
}

export class Powersuit extends Item implements UIHost {
  override type = UNIT;
  cell: Cell | null = null;
  modules: PowersuitModule[] = [];
  /** Who is in the suit while it's deployed */
  pilot: Human | null = null;
  parts: SuitParts | null = null;
  cannon: PowersuitCannon | null = null;
  /** The modules switched on, of those that are only ever on or off */
  private readonly active = new Set<string>();
  /** The armour each piece has without the plating */
  private readonly bareArmor = new Map<Item, Item["armor"]>();
  /** What was worn in the suit's place, and where it goes back to */
  private stowed: { item: Item; slot: SlotName }[] = [];
  /** When the modules are back after an electromagnetic pulse */
  private offlineUntil = 0;
  private lastPercent = 100;

  readonly uiKind = "browse";
  readonly uiSize: [number, number] = [420, 460];

  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/hyper", this);
  }
  override destroy() {
    this.retract();
    this.cannon?.qdel();
    super.destroy();
  }
  override getCell() {
    return this.cell;
  }
  override handleAtomDel(A: Atom) {
    if (A === this.cell) this.cell = null;
    this.modules = this.modules.filter((m) => m !== A);
  }
  get deployed() {
    return !!this.parts;
  }
  has(id: string) {
    return this.modules.some((m) => m.moduleId === id);
  }
  wearer(): Human | null {
    return this.loc instanceof Human && this.loc.slots.back === this ? this.loc : null;
  }

  // ---- the modules ----
  get offline() {
    return this.offlineUntil > world.time;
  }
  /** Whether a module is doing anything, and so using power */
  running(id: string): boolean {
    if (!this.parts || !this.has(id) || this.offline) return false;
    if (id === ModuleId.Cannon) return this.cannon?.loc === this.pilot;
    if (id === ModuleId.Thruster) return !!this.parts.chassis.suitJetpack?.on;
    if (id === ModuleId.Magnet) return this.parts.boots instanceof Magboots && !!this.parts.boots.magpulse;
    return this.active.has(id);
  }
  /** Cell units a second, with everything that is switched on */
  get drain() {
    return this.modules.reduce((total, m) => total + (this.running(m.moduleId) ? moduleDef(m.moduleId)?.drain ?? 0 : 0), BASE_DRAIN);
  }
  toggleModule(id: string) {
    const { pilot, parts } = this;
    if (!pilot || !parts || !this.has(id)) return;
    if (this.offline) return pilot.toChat("<span class='warning'>The suit's modules are still rebooting.</span>");
    if (id === ModuleId.Cannon) this.toggleCannon(pilot);
    else if (id === ModuleId.Thruster) parts.chassis.suitJetpack?.cycle(pilot);
    else if (id === ModuleId.Magnet) parts.boots.attackSelf(pilot);
    else {
      if (!this.active.delete(id)) this.active.add(id);
      pilot.toChat(`<span class='notice'>You switch the ${moduleDef(id)?.name} ${this.active.has(id) ? "on" : "off"}.</span>`);
      this.applyModules();
    }
  }
  /** Sets the pieces up for the modules that are running */
  private applyModules() {
    const { parts } = this;
    if (!parts) return;
    const plated = this.running(ModuleId.Armor);
    for (const [piece, bare] of this.bareArmor) {
      const armor = { ...bare };
      if (plated) for (const kind of PLATED) armor[kind] = Math.max(armor[kind] ?? 0, Math.min(PLATING_CEILING, (armor[kind] ?? 0) + PLATING));
      piece.armor = armor;
    }
    const servos = this.running(ModuleId.Servo);
    parts.chassis.slowdown = servos ? 0 : CHASSIS_SLOWDOWN;
    if (parts.boots instanceof Magboots) {
      parts.boots.slowdownActive = servos ? 0 : MAGBOOT_SLOWDOWN;
      parts.boots.slowdown = parts.boots.magpulse ? parts.boots.slowdownActive : 0;
    }
    parts.helmet.datahuds = [HudType.DiagnosticBasic, ...(this.running(ModuleId.Medical) ? [HudType.Medical] : [])];
    this.pilot?.updateHud();
    updateUIs(this);
  }
  toggleCannon(user: Human) {
    if (!this.parts || !this.has(ModuleId.Cannon) || !this.cell) return;
    if (this.cannon?.loc === user) {
      this.foldCannon();
      user.visibleMessage(`<span class='notice'>${e(user.name)}'s arm cannon folds back into the gauntlet.</span>`);
      return;
    }
    if (user.getActiveHeld()) return user.toChat("<span class='warning'>Empty your hand first.</span>");
    if (!this.cannon) {
      this.cannon = world.spawn<PowersuitCannon>(CANNON, this);
      this.cannon.color = SUIT_TINT;
      this.cannon.itemFlags |= NODROP;
      this.cannon.cell?.qdel();
    }
    this.cannon.cell = this.cell;
    user.putInHand(this.cannon, user.activeHand);
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s gauntlet unfolds into a cannon!</span>`);
    this.playSound("sound/mecha/mechmove04.ogg", 50, true);
  }
  private foldCannon() {
    const { cannon } = this;
    if (!cannon || cannon.loc === this) return;
    // Let go of while it comes off the hand, or its own seal would hold it there
    this.cannon = null;
    (cannon.loc as Mob | null)?.unequip?.(cannon, true);
    cannon.forceMove(this);
    this.cannon = cannon;
  }

  /** An electromagnetic pulse drains the cell, and the modules go down while they reboot */
  override empAct(severity: number): number | void {
    const protection = super.empAct(severity);
    this.cell?.empAct(severity);
    const { pilot, parts } = this;
    if (!pilot || !parts) return protection;
    this.foldCannon();
    parts.chassis.suitJetpack?.turnOff(pilot);
    if (parts.boots instanceof Magboots && parts.boots.magpulse) parts.boots.attackSelf(pilot);
    const reboot = EMP_REBOOT / severity;
    this.offlineUntil = Math.max(this.offlineUntil, world.time + reboot);
    pilot.toChat(`<span class='userdanger'>${e(this.name)}'s modules shut down!</span>`);
    this.applyModules();
    this.addTimer(() => {
      if (!this.parts || this.offline) return;
      this.applyModules();
      this.pilot?.toChat("<span class='notice'>The suit's modules are back online.</span>");
    }, reboot + 1);
    return protection;
  }

  // ---- getting in and out ----
  /** Puts away what's worn in a slot; false if it won't come off */
  private stow(user: Human, slot: SlotName): boolean {
    const item = user.slots[slot];
    if (!item) return true;
    if (item.itemFlags & NODROP || !user.unequip(item)) return false;
    // A hood or a helmet goes back into the suit it belongs to
    if (item.loc === user || !item.loc) item.forceMove(this);
    if (item.loc === this) this.stowed.push({ item, slot });
    return true;
  }
  private restore(user: Human | null) {
    const floor = user?.dropLocation() ?? this.getTurf();
    for (const { item, slot } of this.stowed.splice(0)) {
      if (item.destroyed || item.loc !== this) continue;
      item.forceMove(null);
      if (!user || !user.canEquip(item, slot) || !user.equipToSlot(item, slot)) item.forceMove(floor);
    }
  }

  async deploy(user: Human) {
    if (this.parts) return;
    if (this.wearer() !== user) return user.toChat("<span class='warning'>Wear the control unit on your back first!</span>");
    if (!this.cell || this.cell.charge < DEPLOY_CHARGE) return user.toChat("<span class='warning'>The suit doesn't have enough power.</span>");
    const stuck = SUIT_SLOTS.map((slot) => user.slots[slot]).find((item) => item && item.itemFlags & NODROP);
    if (stuck) return user.toChat(`<span class='warning'>${e(stuck.name)} won't come off!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} slams the button on ${e(this.name)}. Plates unfold and snap into place around them!</span>`);
    this.playSound("sound/mecha/mechmove03.ogg", 60, true);
    if (!(await user.doAfter(DEPLOY_TIME, null, { needHands: false }))) return;
    if (this.wearer() !== user || this.deployed) return;

    // The suit storage goes first: it would fall with the suit it hangs on
    if (!(["s_store", ...SUIT_SLOTS] as SlotName[]).every((slot) => this.stow(user, slot))) return this.restore(user);
    this.assemble(user);
    const tank = this.stowed.find(({ slot }) => slot === "s_store");
    if (tank && user.canEquip(tank.item, "s_store")) {
      this.stowed.splice(this.stowed.indexOf(tank), 1);
      tank.item.forceMove(null);
      user.equipToSlot(tank.item, "s_store", true);
    }
    user.toChat("<span class='notice'>Suit sealed. All systems nominal.</span>");
    log(LogCategory.Game, `${user.userkey} deployed a powersuit (${this.modules.map((m) => m.moduleId).join(",") || "no modules"})`);
    updateUIs(this);
  }
  private assemble(user: Human) {
    const chassis = world.spawn<Hardsuit>("/obj/item/clothing/suit/space/hardsuit/rd", null);
    if (this.has(ModuleId.Thruster)) chassis.suitJetpack = world.spawn<SuitJetpack>("/obj/item/tank/jetpack/suit", chassis);
    const combatBoots = world.spawn<Item>("/obj/item/clothing/shoes/combat", null);
    let boots = combatBoots;
    if (this.has(ModuleId.Magnet)) {
      boots = world.spawn<Item>("/obj/item/clothing/shoes/magboots", null);
      boots.armor = combatBoots.armor;
      combatBoots.qdel();
    }
    const parts: SuitParts = {
      helmet: chassis.helmet as ResearchHardsuitHelmet,
      chassis,
      gauntlets: world.spawn<Item>("/obj/item/clothing/gloves/combat", null),
      boots,
    };
    for (const [part, piece] of Object.entries(parts) as [keyof SuitParts, Item][]) {
      piece.name = `powersuit ${part}`;
      piece.color = SUIT_TINT;
      piece.itemFlags |= NODROP;
      this.bareArmor.set(piece, piece.armor);
    }
    this.parts = parts;
    this.pilot = user;
    this.itemFlags |= NODROP;
    this.lastPercent = this.cell!.percent();
    for (const id of [ModuleId.Armor, ModuleId.Nanite, ModuleId.Servo, ModuleId.Medical]) if (this.has(id)) this.active.add(id);
    user.equipToSlot(chassis, "wear_suit", true);
    user.equipToSlot(parts.gauntlets, "gloves", true);
    user.equipToSlot(boots, "shoes", true);
    chassis.toggleHelmet();
    if (this.has(ModuleId.Cannon)) user.addAction({ id: `powersuit_cannon_${this.id}`, name: "Arm Cannon", icon: "icons/obj/guns/energy", state: "laser", use: () => this.toggleModule(ModuleId.Cannon) });
    this.applyModules();
    SSobj.processing.add(this);
  }

  retract() {
    const { parts, pilot } = this;
    if (!parts) return;
    this.foldCannon();
    // Not deployed from here on, or its own seals would hold the pieces on
    this.parts = null;
    this.pilot = null;
    this.itemFlags &= ~NODROP;
    this.active.clear();
    this.bareArmor.clear();
    SSobj.processing.delete(this);
    const body = pilot && !pilot.destroyed ? pilot : null;
    if (body) {
      body.removeAction(`powersuit_cannon_${this.id}`);
      const tank = body.slots.s_store;
      if (tank && body.unequip(tank)) {
        if (tank.loc === body || !tank.loc) tank.forceMove(this);
        this.stowed.push({ item: tank, slot: "s_store" });
      }
      parts.chassis.suitJetpack?.turnOff(body);
      parts.chassis.removeHelmet();
      for (const piece of [parts.chassis, parts.gauntlets, parts.boots]) body.unequip(piece);
    }
    for (const piece of [parts.chassis, parts.gauntlets, parts.boots]) piece.qdel();
    this.restore(body);
    body?.visibleMessage(`<span class='notice'>${e(body.name)}'s powersuit folds back into ${e(this.name)}.</span>`);
    this.playSound("sound/mecha/mechmove01.ogg", 60, true);
    updateUIs(this);
  }

  process(seconds: number) {
    const { pilot } = this;
    if (!this.parts || !pilot) return PROCESS_KILL;
    if (this.wearer() !== pilot) {
      this.retract();
      return PROCESS_KILL;
    }
    if (!this.cell?.use(this.drain * seconds)) {
      pilot.toChat("<span class='userdanger'>Your powersuit runs out of power and peels open!</span>");
      this.retract();
      return PROCESS_KILL;
    }
    const percent = this.cell.percent();
    if (LOW_POWER.some((level) => percent <= level && this.lastPercent > level)) {
      pilot.toChat(`<span class='boldwarning'>Powersuit cell at ${Math.round(percent)}%.</span>`);
      this.playSound("sound/machines/twobeep.ogg", 40);
    }
    this.lastPercent = percent;
    if (this.running(ModuleId.Nanite) && pilot.stat !== Stat.Dead) {
      pilot.adjustBruteLoss(-0.5 * seconds);
      pilot.adjustFireLoss(-0.5 * seconds);
      pilot.adjustToxLoss(-0.25 * seconds);
    }
    updateUIs(this);
    return undefined;
  }
  /** Whether a piece is held on: everything but the helmet, which may be lowered from the chassis */
  seals(item: Item): boolean {
    const { parts } = this;
    if (!parts) return false;
    if (item === parts.helmet) return parts.chassis.suittoggled;
    return item === this || item === this.cannon || Object.values(parts).includes(item);
  }

  // ---- using the unit ----
  /** Worn on the back the unit can't be used in hand, so it has a button on the HUD */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "back") user.addAction({ id: `powersuit_${this.id}`, name: "Powersuit Controls", icon: this.icon, state: this.iconState, use: (m) => void openUI(m, this) });
    else user.removeAction(`powersuit_${this.id}`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`powersuit_${this.id}`);
  }
  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof PowersuitModule) {
      if (this.parts) return user.toChat("<span class='warning'>Retract the suit first.</span>"), true;
      if (this.has(item.moduleId)) return user.toChat(`<span class='warning'>There's already ${/^[aeiou]/.test(item.name) ? "an" : "a"} ${e(item.name)} in there.</span>`), true;
      if (this.modules.length >= MAX_MODULES) return user.toChat("<span class='warning'>There's no room for another module.</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.modules.push(item);
      user.toChat(`<span class='notice'>You slot ${e(item.name)} into ${e(this.name)}.</span>`);
      updateUIs(this);
      return true;
    }
    if (item instanceof Cell) {
      if (!user.transferItemTo(item, this)) return true;
      const spent = this.cell;
      this.cell = item;
      if (this.cannon) this.cannon.cell = item;
      if (spent && !user.putInHands(spent)) spent.forceMove(user.dropLocation());
      this.lastPercent = item.percent();
      user.toChat(`<span class='notice'>You ${spent ? "swap" : "install"} the suit's power cell.</span>`);
      updateUIs(this);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Its cell is at ${this.cell ? `${Math.round(this.cell.percent())}%` : "nothing, because there isn't one"}. It holds ${this.modules.length} of ${MAX_MODULES} modules${this.modules.length ? `: ${this.modules.map((m) => e(m.name)).join(", ")}` : ""}.`);
    return l;
  }

  // ---- the controls ----
  uiCanUse(user: Mob) {
    return user instanceof Human && (this.wearer() === user || user.isHolding(this)) && !user.incapacitated();
  }
  uiData() {
    const link = (label: string, opt: string, extra: Record<string, unknown> = {}) => `<a href='#' data-act='${opt}' data-p='${e(JSON.stringify(extra))}'>${label}</a>`;
    const { cell, parts } = this;
    const percent = cell ? Math.round(cell.percent()) : 0;
    const colour = percent > LOW_POWER[0]! ? "good" : percent > LOW_POWER[1]! ? "average" : "bad";
    let dat = "<h3>Status</h3><div class='statusDisplay'>";
    dat += `Suit: ${parts ? "<span class='good'>sealed</span>" : "folded away"} ${link(parts ? "Retract" : "Deploy", parts ? "retract" : "deploy")}<br>`;
    dat += `Cell: ${cell ? `<span class='${colour}'>${percent}%</span> (${Math.round(cell.charge)} of ${cell.maxcharge})` : "<span class='bad'>none</span>"}<br>`;
    if (parts) {
      dat += `Power use: ${this.drain} a second${cell ? `, ${displayTimeText((cell.charge / this.drain) * 10, 60)} left` : ""}<br>`;
      dat += `Helmet: ${parts.chassis.suittoggled ? "raised" : "<span class='average'>lowered</span>"} ${link(parts.chassis.suittoggled ? "Lower" : "Raise", "helmet")}<br>`;
      if (this.offline) dat += "<span class='bad'>Modules rebooting after an electromagnetic pulse</span><br>";
    }
    dat += `</div><h3>Modules (${this.modules.length} of ${MAX_MODULES})</h3>`;
    if (!this.modules.length) dat += "None installed.";
    for (const m of this.modules) {
      const def = moduleDef(m.moduleId);
      const on = this.running(m.moduleId);
      const controls = parts ? link(on ? "Switch off" : "Switch on", "module", { id: m.moduleId }) : link("Remove", "remove", { id: m.id });
      dat += `<b>${e(m.name)}</b> ${parts ? `<span class='${on ? "good" : "average"}'>${on ? "on" : "off"}</span> ` : ""}${controls}<br><i>${e(def?.desc ?? "")}</i> Uses ${def?.drain} a second.<br>`;
    }
    return { html: dat };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!(user instanceof Human)) return false;
    switch (action) {
      case "deploy":
        void this.deploy(user);
        return true;
      case "retract":
        this.retract();
        return true;
      case "helmet":
        this.parts?.chassis.toggleHelmet();
        return true;
      case "module":
        this.toggleModule(String(params.id));
        return true;
      case "remove": {
        if (this.parts) return false;
        const m = this.modules.find((x) => x.id === Number(params.id));
        if (!m) return false;
        this.modules.splice(this.modules.indexOf(m), 1);
        if (!user.putInHands(m)) m.forceMove(user.dropLocation());
        return true;
      }
    }
    return false;
  }
}

/** Where the suit's pieces go, in the order what was there comes off */
const SUIT_SLOTS: readonly SlotName[] = ["head", "wear_suit", "gloves", "shoes"];
/** Magboots' slowdown_active */
const MAGBOOT_SLOWDOWN = 2;

// Nobody takes a sealed suit apart from outside
world.events.on("tryUnequip", (h: Human, item: Item, result: { blocked: boolean }) => {
  const unit = h.slots?.back;
  if (unit instanceof Powersuit && unit.seals(item)) result.blocked = true;
});

registerType(UNIT, Powersuit);
registerType(MODULE, PowersuitModule);
registerType(CANNON, PowersuitCannon);

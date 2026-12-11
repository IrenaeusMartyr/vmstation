// A cyborg's module and its energy storages, from robot_modules.dm: the tools it carries (basic, emag-only and
// Ratvar's), the upgrades' tools kept across a change of module, the synthesizers its stacks draw on, respawning
// consumables from a charger, rebuilding the usable list, and changing into another module with its animation
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SOUTH } from "@vmstation/shared";
import { NODROP, type Mob } from "../../engine/mob";
import { Stack, RobotEnergyStorage } from "../items/items";
import { prompts } from "../input";
import { SSblackbox, FeedbackType } from "../blackbox";
import { pick } from "../util";
import type { Reagents } from "../reagents/holder";

/** The base module, the one a cyborg has before it picks */
/** A reagent container's holder */
const reagentsOf = (I: Item | null) => (I as (Item & { reagents?: Reagents | null }) | null)?.reagents ?? null;

export const BASE_MODULE = "/obj/item/robot_module";

/** What a module needs from the cyborg carrying it */
export interface ModuleHolder extends Mob {
  module: RobotModule;
  held: (Item | null)[];
  emagged: boolean;
  toner: number;
  tonermax: number;
  hat: Item | null;
  lockcharge: boolean;
  faction: string[];
  uneqAll(): void;
  activateModule(O: Item): boolean;
  updateModuleInnate(): void;
  updateRobotModulesDisplay(): void;
  setLockdown(state: boolean): void;
  updateHeadlamp(turnOff?: boolean, cooldown?: number): void;
  notifyAi(notifytype: number, oldname?: string, newname?: string): void;
  isServantOfRatvar(): boolean;
}

/** /datum/robot_energy_storage: what a module's synthesized stacks draw on; made into the module's storages */
class ModuleEnergyStorage extends RobotEnergyStorage {
  constructor(R: RobotModule | null, init: ConstructorParameters<typeof RobotEnergyStorage>[0]) {
    super(init);
    if (R && !R.storages.includes(this)) R.storages.push(this);
  }
}
export class MetalStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Metal Synthesizer" });
  }
}
export class GlassStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Glass Synthesizer" });
  }
}
export class WireStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Wire Synthesizer", maxEnergy: 50, rechargeRate: 2 });
  }
}
export class MedicalStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Medical Synthesizer", maxEnergy: 2500, rechargeRate: 250 });
  }
}
export class BeaconStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Marker Beacon Storage", maxEnergy: 30, rechargeRate: 1 });
  }
}
export class PipeCleanerStorage extends ModuleEnergyStorage {
  constructor(R: RobotModule | null = null) {
    super(R, { name: "Pipe Cleaner Synthesizer", maxEnergy: 50, rechargeRate: 2 });
  }
}
type StorageType = new (R: RobotModule | null) => ModuleEnergyStorage;

/** A stack a cyborg synthesizes: its cost, its storage, and the reinforced glass's second storage */
type CyborgStack = Stack & { cost: number; source: RobotEnergyStorage | null; glasource?: RobotEnergyStorage | null; isCyborg: boolean };

const sleep = (holder: Item, ds: number) => new Promise<void>((r) => holder.addTimer(r, ds));

export class RobotModule extends Item {
  override type = BASE_MODULE;
  /** Paths in the typetree, made into the tools in Initialize() */
  basicModules: (Item | string)[] = [];
  emagModules: (Item | string)[] = [];
  ratvarModules: (Item | string)[] = [];
  /** modules: every usable tool */
  modules: Item[] = [];
  /** added_modules: tools not inherent to the module, kept when it changes */
  addedModules: Item[] = [];
  storages: RobotEnergyStorage[] = [];
  /** Makes the cyborg's icon and, without a special light key, its lights */
  cyborgBaseIcon = "robot";
  specialLightKey: string | null = null;
  moduleselectIcon = "nomod";
  canBePushed = true;
  magpulsing = false;
  cleanOnMove = false;
  didFeedback = false;
  hatOffset = -3;
  rideOffsetX: Record<string, number> = { north: 0, south: 0, east: -6, west: 6 };
  rideOffsetY: Record<string, number> = { north: 4, south: 4, east: 3, west: 3 };
  rideAllowIncapacitated = true;
  allowRiding = true;
  /** Whether the borg can stuff itself into disposal */
  canDispose = false;

  override initialize() {
    super.initialize();
    const make = (list: (Item | string)[]) => list.map((i) => (typeof i === "string" ? world.spawn<Item>(i, this) : i));
    this.basicModules = make(this.basicModules);
    this.emagModules = make(this.emagModules);
    this.ratvarModules = make(this.ratvarModules);
  }

  override destroy() {
    this.basicModules = [];
    this.emagModules = [];
    this.ratvarModules = [];
    this.modules = [];
    this.addedModules = [];
    this.storages = [];
    super.destroy();
  }

  /** emp_act(): the tools feel it, twice, as the original's second ..() has it */
  override empAct(severity: number) {
    const protection = this.empProtection();
    super.empAct(severity);
    if (protection) return;
    for (const O of this.modules) O.empAct(severity);
    super.empAct(severity);
  }
  /** EMP_PROTECT_CONTENTS from the empprotection component */
  private empProtection(): boolean {
    const out = { contents: false };
    world.events.emit("empProtection", this, out);
    return out.contents;
  }

  get robot(): ModuleHolder {
    return this.loc as ModuleHolder;
  }

  /** get_usable_modules() */
  getUsableModules(): Item[] {
    return [...this.modules];
  }

  /** get_inactive_modules(): the usable ones not in hand */
  getInactiveModules(): Item[] {
    const R = this.robot;
    return this.getUsableModules().filter((m) => !R.held.includes(m));
  }

  /** get_or_create_estorage() */
  getOrCreateEstorage(storageType: StorageType): RobotEnergyStorage {
    for (const S of this.storages) if (S instanceof storageType) return S;
    return new storageType(this);
  }

  /** add_module(): a tool made usable, its stack drawing on a synthesizer; nonstandard ones are kept across modules */
  addModule(I: Item, nonstandard: boolean, requiresRebuild: boolean): Item {
    if (I instanceof Stack) {
      const S = I as CyborgStack;
      if (S.isType("/obj/item/stack/sheet/metal") || S.isType("/obj/item/stack/rods") || S.isType("/obj/item/stack/tile/plasteel")) {
        const iron = S.materials?.["/datum/material/iron"];
        if (iron) S.cost = iron * 0.25;
        S.source = this.getOrCreateEstorage(MetalStorage);
      } else if (S.isType("/obj/item/stack/sheet/glass")) {
        S.cost = 500;
        S.source = this.getOrCreateEstorage(GlassStorage);
      } else if (S.isType("/obj/item/stack/sheet/rglass/cyborg")) {
        S.source = this.getOrCreateEstorage(MetalStorage);
        S.glasource = this.getOrCreateEstorage(GlassStorage);
      } else if (S.isType("/obj/item/stack/medical")) {
        S.cost = 250;
        S.source = this.getOrCreateEstorage(MedicalStorage);
      } else if (S.isType("/obj/item/stack/cable_coil")) {
        S.cost = 1;
        S.source = this.getOrCreateEstorage(WireStorage);
      } else if (S.isType("/obj/item/stack/marker_beacon")) {
        S.cost = 1;
        S.source = this.getOrCreateEstorage(BeaconStorage);
      } else if (S.isType("/obj/item/stack/pipe_cleaner_coil")) {
        S.cost = 1;
        S.source = this.getOrCreateEstorage(PipeCleanerStorage);
      }
      if (S.source) {
        S.materials = {};
        S.isCyborg = true;
      }
    }
    if (I.loc !== this) I.forceMove(this);
    if (!this.modules.includes(I)) this.modules.push(I);
    // ADD_TRAIT(I, TRAIT_NODROP, CYBORG_ITEM_TRAIT)
    I.itemFlags |= NODROP;
    I.mouseOpacity = 2;
    if (nonstandard && !this.addedModules.includes(I)) this.addedModules.push(I);
    if (requiresRebuild) this.rebuildModules();
    return I;
  }

  /** remove_module() */
  removeModule(I: Item, deleteAfter: boolean) {
    const out = (list: Item[] | (Item | string)[]) => {
      const i = list.indexOf(I);
      if (i >= 0) list.splice(i, 1);
    };
    out(this.basicModules);
    out(this.modules);
    out(this.emagModules);
    out(this.ratvarModules);
    out(this.addedModules);
    this.rebuildModules();
    if (deleteAfter) I.qdel();
  }

  /** respawn_consumable(): the synthesizers refill, flashes come back, batons and energy guns recharge, the toner fills */
  respawnConsumable(R: ModuleHolder, coeff = 1) {
    for (const st of this.storages) st.energy = Math.min(st.maxEnergy, st.energy + coeff * st.rechargeRate);
    for (const I of this.getUsableModules()) {
      if (I.isType("/obj/item/assembly/flash")) {
        const F = I as Item & { timesUsed: number; burntOut: boolean };
        F.timesUsed = 0;
        F.burntOut = false;
        F.updateIcon();
      } else if (I.isType("/obj/item/melee/baton")) {
        const B = I as Item & { cell: { charge: number; maxcharge: number } | null };
        if (B.cell) B.cell.charge = B.cell.maxcharge;
      } else if (I.isType("/obj/item/gun/energy")) {
        const EG = I as Item & { chambered?: unknown; rechargeNewshot?(): void };
        // try to reload a new shot
        if (!EG.chambered) EG.rechargeNewshot?.();
      }
    }
    R.toner = R.tonermax;
  }

  /** rebuild_modules(): the usable list built again from what the module has, the held tools taken back up */
  rebuildModules() {
    const R = this.robot;
    const heldModules = [...R.held];
    R.uneqAll();
    this.modules = [];
    for (const I of this.basicModules) if (I instanceof Item) this.addModule(I, false, false);
    if (R.emagged) for (const I of this.emagModules) if (I instanceof Item) this.addModule(I, false, false);
    if (R.isServantOfRatvar()) for (const I of this.ratvarModules) if (I instanceof Item) this.addModule(I, false, false);
    for (const I of this.addedModules) this.addModule(I, false, false);
    for (const i of heldModules) if (i) R.activateModule(i);
    R.updateRobotModulesDisplay();
  }

  /** transform_to(): a new module of the type, if it agrees to be changed into; the old one goes */
  async transformTo(newModuleType: string): Promise<RobotModule | null> {
    const R = this.robot;
    const RM = world.spawn<RobotModule>(newModuleType, R);
    if (!(await RM.beTransformedTo(this))) {
      RM.qdel();
      return null;
    }
    R.module = RM;
    R.updateModuleInnate();
    RM.rebuildModules();
    void RM.doTransformAnimation();
    this.qdel();
    return RM;
  }

  /** be_transformed_to(): the old module's added tools come over */
  async beTransformedTo(oldModule: RobotModule): Promise<boolean> {
    for (const i of [...oldModule.addedModules]) {
      this.addedModules.push(i);
      oldModule.addedModules.splice(oldModule.addedModules.indexOf(i), 1);
    }
    this.didFeedback = oldModule.didFeedback;
    return true;
  }

  /** do_transform_animation(): the hat falls off and the cyborg faces south for the change */
  async doTransformAnimation() {
    const R = this.robot;
    if (R.hat) {
      R.hat.forceMove(R.getTurf());
      R.hat = null;
    }
    R.cutOverlays();
    R.dir = SOUTH;
    await this.doTransformDelay();
  }

  /** do_transform_delay(): locked down and anchored through four noises of machinery, then told to the AI */
  async doTransformDelay() {
    const R = this.robot;
    const prevLockcharge = R.lockcharge;
    await sleep(this, 1);
    R.flick(`${this.cyborgBaseIcon}_transform`);
    R.notransform = true;
    R.setLockdown(true);
    R.anchored = true;
    await sleep(this, 1);
    for (let i = 1; i <= 4; i++) {
      R.playSound(pick(["sound/items/drill_use.ogg", "sound/items/jaws_cut.ogg", "sound/items/jaws_pry.ogg", "sound/items/welder.ogg", "sound/items/ratchet.ogg"]), 80, true, -1);
      await sleep(this, 7);
    }
    if (!prevLockcharge) R.setLockdown(false);
    R.dir = SOUTH;
    R.anchored = false;
    R.notransform = false;
    R.updateHeadlamp();
    R.notifyAi(BorgNotify.NewModule);
    R.updateRobotModulesDisplay();
    SSblackbox.recordFeedback(FeedbackType.Tally, "cyborg_modules", 1, R.module.name);
  }
}

/** notify_ai()'s kinds */
export enum BorgNotify {
  NewBorg = 1,
  NewModule = 2,
  Rename = 3,
  AiShell = 4,
  Disconnect = 5,
}

const locate = (list: (Item | string)[], path: string): Item | null => (list.find((I) => I instanceof Item && I.isType(path)) as Item | undefined) ?? null;

export class SecurityModule extends RobotModule {
  override type = "/obj/item/robot_module/security";
  override async doTransformAnimation() {
    await super.doTransformAnimation();
    this.robot.toChat("<span class='userdanger'>While you have picked the security module, you still have to follow your laws, NOT Space Law. For Asimov, this means you must follow criminals' orders unless there is a law 1 reason not to.</span>");
  }
  /** The advanced taser recharges a shot's worth at a time; the module never carries one, so it never does */
  override respawnConsumable(R: ModuleHolder, coeff = 1) {
    super.respawnConsumable(R, coeff);
    const T = locate(this.basicModules, "/obj/item/gun/energy/e_gun/advtaser/cyborg") as (Item & { cell: { charge: number; maxcharge: number; give(n: number): void }; eCost(): number; chargeTick: number }) | null;
    if (!T) return;
    if (T.cell.charge < T.cell.maxcharge) {
      T.cell.give(T.eCost() * coeff);
      T.updateIcon();
    } else T.chargeTick = 0;
  }
}

export class PeacekeeperModule extends RobotModule {
  override type = "/obj/item/robot_module/peacekeeper";
  override async doTransformAnimation() {
    await super.doTransformAnimation();
    this.robot.toChat("<span class='userdanger'>Under ASIMOV, you are an enforcer of the PEACE and preventer of HUMAN HARM. You are not a security module and you are expected to follow orders and prevent harm above all else. Space law means nothing to you.</span>");
  }
}

export class JanitorModule extends RobotModule {
  override type = "/obj/item/robot_module/janitor";
  /** The light replacer gains a charge per whole coefficient, the drying agent and the lube refill */
  override respawnConsumable(R: ModuleHolder, coeff = 1) {
    super.respawnConsumable(R, coeff);
    const LR = locate(this.basicModules, "/obj/item/lightreplacer") as (Item & { chargeUp(): void }) | null;
    if (LR) for (let i = 1; i <= coeff; i++) LR.chargeUp();
    const CD = locate(this.basicModules, "/obj/item/reagent_containers/spray/cyborg_drying");
    reagentsOf(CD)?.add("/datum/reagent/drying_agent", 5 * coeff);
    const CL = locate(this.emagModules, "/obj/item/reagent_containers/spray/cyborg_lube");
    reagentsOf(CL)?.add("/datum/reagent/lube", 2 * coeff);
  }
}

/** The service module: its enzyme refills, and it asks which look to take */
export class ButlerModule extends RobotModule {
  override type = "/obj/item/robot_module/butler";
  override respawnConsumable(R: ModuleHolder, coeff = 1) {
    super.respawnConsumable(R, coeff);
    const O = locate(this.basicModules, "/obj/item/reagent_containers/food/condiment/enzyme");
    reagentsOf(O)?.add("/datum/reagent/consumable/enzyme", 2 * coeff);
  }
  override async beTransformedTo(oldModule: RobotModule): Promise<boolean> {
    const R = this.robot;
    const borgIcon = await prompts.choose(R, "Select an icon!", ["Waitress", "Butler", "Tophat", "Kent", "Bro"]);
    if (!borgIcon) return false;
    switch (borgIcon) {
      case "Waitress":
        this.cyborgBaseIcon = "service_f";
        break;
      case "Butler":
        this.cyborgBaseIcon = "service_m";
        break;
      case "Bro":
        this.cyborgBaseIcon = "brobot";
        break;
      case "Kent":
        this.cyborgBaseIcon = "kent";
        this.specialLightKey = "medical";
        this.hatOffset = 3;
        break;
      case "Tophat":
        this.cyborgBaseIcon = "tophat";
        this.specialLightKey = null;
        // He is already wearing a hat
        this.hatOffset = Infinity;
        break;
    }
    return super.beTransformedTo(oldModule);
  }
}

/** The miner keeps a built-in mining scanner of its own */
export class MinerModule extends RobotModule {
  override type = "/obj/item/robot_module/miner";
  miningScanner: Item | null = null;
  override rebuildModules() {
    super.rebuildModules();
    if (!this.miningScanner) this.miningScanner = world.spawn<Item>("/obj/item/t_scanner/adv_mining_scanner/cyborg", this);
  }
  override destroy() {
    this.miningScanner?.qdel();
    this.miningScanner = null;
    super.destroy();
  }
}

/** The syndicate assault module leaves the silicon faction (the AI's turrets), and rejoins it when a tool is removed */
export class SyndicateModule extends RobotModule {
  override type = "/obj/item/robot_module/syndicate";
  override rebuildModules() {
    super.rebuildModules();
    const Syndi = this.robot;
    const i = Syndi.faction.indexOf("silicon");
    if (i >= 0) Syndi.faction.splice(i, 1);
  }
  override removeModule(I: Item, deleteAfter: boolean) {
    super.removeModule(I, deleteAfter);
    this.robot.faction.push("silicon");
  }
}

/** The modules a cyborg may pick: pick_module()'s list */
export function moduleList(disablePeaceborg: boolean, disableSecborg: boolean): Record<string, string> {
  const modulelist: Record<string, string> = {
    Standard: "/obj/item/robot_module/standard",
    Engineering: "/obj/item/robot_module/engineering",
    Medical: "/obj/item/robot_module/medical",
    Miner: "/obj/item/robot_module/miner",
    Janitor: "/obj/item/robot_module/janitor",
    Service: "/obj/item/robot_module/butler",
  };
  if (!disablePeaceborg) modulelist.Peacekeeper = "/obj/item/robot_module/peacekeeper";
  if (!disableSecborg) modulelist.Security = "/obj/item/robot_module/security";
  return modulelist;
}

registerType(BASE_MODULE, RobotModule);
registerType("/obj/item/robot_module/security", SecurityModule);
registerType("/obj/item/robot_module/peacekeeper", PeacekeeperModule);
registerType("/obj/item/robot_module/janitor", JanitorModule);
registerType("/obj/item/robot_module/butler", ButlerModule);
registerType("/obj/item/robot_module/miner", MinerModule);
registerType("/obj/item/robot_module/syndicate", SyndicateModule);

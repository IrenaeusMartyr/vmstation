// Drone shell dispensers (machinery/droneDispenser.dm), also called drone fabricators. Fed metal and glass,
// they make a shell, rest, and make another, up to a few shells waiting on their tile. The syndrone, snowflake,
// hivebot and swarmer fabricators are the same machine with other products, costs and messages.
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { escapeHtml as e } from "../../engine/atom";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery, BROKEN, NOPOWER } from "./machinery";
import { MaterialContainer } from "../components/material_container";
import { MINERAL_MATERIAL_AMOUNT, MAX_STACK_SIZE } from "../materials";
import { ADMIN_SPAWNED_1 } from "../cargo/packs";

enum DispenserMode {
  Production = "production",
  Recharging = "recharging",
  Ready = "ready",
}

const IRON = "/datum/material/iron";
const GLASS = "/datum/material/glass";

/** /obj/machinery/droneDispenser */
class DroneDispenser extends Machinery {
  override type = "/obj/machinery/droneDispenser";
  // These allow for different icons when creating custom dispensers
  protected iconOff = "off";
  protected iconOn = "on";
  protected iconRecharging = "recharge";
  protected iconCreating = "make";
  private usingMaterials = new Map<string, number>();
  protected startingAmount = 0;
  protected metalCost = 1000;
  protected glassCost = 1000;
  protected powerUsed = 1000;
  private mode = DispenserMode.Ready;
  private timer = 0;
  /** 3 minutes */
  protected cooldownTime = 180000;
  protected productionTime = 3000;
  /** The item the dispenser will create */
  protected dispenseType = "/obj/item/drone_shell";
  /** The most "idle" shells it will make before it stops production; 0 for no limit */
  protected maximumIdle = 3;
  protected workSound: string | null = "sound/items/rped.ogg";
  protected createSound: string | null = "sound/items/deconstruct.ogg";
  protected rechargeSound: string | null = "sound/machines/ping.ogg";
  protected beginCreateMessage: string | null = "whirs to life!";
  protected endCreateMessage: string | null = "dispenses a drone shell.";
  protected rechargeMessage: string | null = "pings.";
  protected rechargingText: string | null = "It is whirring and clicking. It seems to be recharging.";
  protected breakMessage: string | null = "lets out a tinny alarm before falling dark.";
  protected breakSound: string | null = "sound/machines/warning-buzzer.ogg";
  private readonly matContainer = new MaterialContainer(this, [IRON, GLASS], MINERAL_MATERIAL_AMOUNT * MAX_STACK_SIZE * 2, true, ["/obj/item/stack"]);

  override initialize() {
    super.initialize();
    this.matContainer.insertAmountMat(this.startingAmount);
    this.matContainer.preciseInsertion = true;
    this.usingMaterials = new Map([
      [IRON, this.metalCost],
      [GLASS, this.glassCost],
    ]);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    this.matContainer.examine(l);
    if (this.mode === DispenserMode.Recharging && !this.stat && this.rechargingText) l.push(`<span class='warning'>${this.rechargingText}</span>`);
    return l;
  }

  override powerChange() {
    super.powerChange();
    if (this.powered()) this.stat &= ~NOPOWER;
    else this.stat |= NOPOWER;
    this.updateIcon();
  }

  /** process(): ready, then making a shell, then recharging, one step whenever the timer allows */
  override process(_seconds: number) {
    if (this.stat & (NOPOWER | BROKEN) || !this.anchored) return undefined;
    // We require more minerals
    if (!this.matContainer.hasMaterials(this.usingMaterials)) return undefined;
    // We are currently in the middle of something
    if (this.timer > world.time) return undefined;
    switch (this.mode) {
      case DispenserMode.Ready:
        // If there are enough shells here already, do nothing and check again next tick
        if (this.maximumIdle && this.countShells() >= this.maximumIdle) return undefined;
        if (this.beginCreateMessage) this.visibleMessage(`<span class='notice'>${e(this.name)} ${this.beginCreateMessage}</span>`);
        if (this.workSound) this.playSound(this.workSound, 50, true);
        this.mode = DispenserMode.Production;
        this.timer = world.time + this.productionTime;
        this.updateIcon();
        break;
      case DispenserMode.Production: {
        this.matContainer.useMaterials(this.usingMaterials);
        if (this.powerUsed) this.usePowerOnce(this.powerUsed);
        const A = world.spawn(this.dispenseType, this.loc);
        A.flags1 |= this.flags1 & ADMIN_SPAWNED_1;
        if (this.createSound) this.playSound(this.createSound, 50, true);
        if (this.endCreateMessage) this.visibleMessage(`<span class='notice'>${e(this.name)} ${this.endCreateMessage}</span>`);
        this.mode = DispenserMode.Recharging;
        this.timer = world.time + this.cooldownTime;
        this.updateIcon();
        break;
      }
      case DispenserMode.Recharging:
        if (this.rechargeSound) this.playSound(this.rechargeSound, 50, true);
        if (this.rechargeMessage) this.visibleMessage(`<span class='notice'>${e(this.name)} ${this.rechargeMessage}</span>`);
        this.mode = DispenserMode.Ready;
        this.updateIcon();
        break;
    }
    return undefined;
  }

  /** count_shells(): what it makes, lying on its tile */
  private countShells() {
    return (this.loc?.contents ?? []).filter((a) => a.isType(this.dispenseType)).length;
  }

  override updateIconState() {
    if (this.stat & (BROKEN | NOPOWER)) this.iconState = this.iconOff;
    else if (this.mode === DispenserMode.Recharging) this.iconState = this.iconRecharging;
    else if (this.mode === DispenserMode.Production) this.iconState = this.iconCreating;
    else this.iconState = this.iconOn;
  }

  /** attackby(): a crowbar takes the materials out (with the panel open it takes the machine apart, Machinery.crowbarAct()),
   *  a welder mends it once it's broken */
  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (I.toolBehaviour === "crowbar") {
      this.matContainer.retrieveAll();
      I.playToolSound(this);
      user.toChat(`<span class='notice'>You retrieve the materials from ${e(this.name)}.</span>`);
      return false;
    }
    if (I.toolBehaviour === "welder") {
      if (!(this.stat & BROKEN)) {
        user.toChat(`<span class='warning'>${e(this.name)} doesn't need repairs.</span>`);
        return false;
      }
      if (!I.toolStartCheck(user, 1)) return false;
      user.visibleMessage(`<span class='notice'>${e(user.name)} begins patching up ${e(this.name)} with ${e(I.name)}.</span>`, `<span class='notice'>You begin restoring the damage to ${e(this.name)}...</span>`);
      if (!(await I.useTool(this, user, 4000, 50, 1))) return false;
      user.visibleMessage(`<span class='notice'>${e(user.name)} fixes ${e(this.name)}!</span>`, `<span class='notice'>You restore ${e(this.name)} to operation.</span>`);
      this.stat &= ~BROKEN;
      this.objIntegrity = this.maxIntegrity;
      this.updateIcon();
      return false;
    }
    // COMSIG_PARENT_ATTACKBY: the material container
    if (this.matContainer.attackBy(I, user)) return true;
    return super.attackBy(I, user, params);
  }

  override objBreak() {
    if (this.flags1 & NODECONSTRUCT_1 || this.stat & BROKEN) return;
    if (this.breakMessage) this.audibleMessage(`<span class='warning'>${e(this.name)} ${this.breakMessage}</span>`);
    if (this.breakSound) this.playSound(this.breakSound, 50, true);
    this.stat |= BROKEN;
    this.updateIcon();
  }

  /** vmstation: a dispenser built from its board comes apart into the frame, the board and the parts; the other
   *  fabricators, which have no board, into five sheets of metal as in the original */
  override deconstruct(disassembled = true, user: Mob | null = null) {
    if (this.destroyed) return;
    if (this.circuit) return super.deconstruct(disassembled, user);
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 5 });
    this.qdel();
  }

  /** The metal and glass it was fed fall out with the parts */
  onDeconstruction() {
    this.matContainer.retrieveAll();
  }
}

class PreloadedDispenser extends DroneDispenser {
  override type = "/obj/machinery/droneDispenser/preloaded";
  protected override startingAmount = 5000;
}

/** Please forgive me */
class SyndroneDispenser extends DroneDispenser {
  override type = "/obj/machinery/droneDispenser/syndrone";
  protected override dispenseType = "/obj/item/drone_shell/syndrone";
  // If we're gonna be a jackass, go the full mile: a 10 second recharge
  protected override cooldownTime = 10000;
  protected override endCreateMessage: string | null = "dispenses a suspicious drone shell.";
  protected override startingAmount = 25000;
}

class BadassSyndroneDispenser extends SyndroneDispenser {
  override type = "/obj/machinery/droneDispenser/syndrone/badass";
  protected override dispenseType = "/obj/item/drone_shell/syndrone/badass";
  protected override endCreateMessage: string | null = "dispenses an ominous suspicious drone shell.";
}

/** I don't need your forgiveness, this is awesome */
class SnowflakeDispenser extends DroneDispenser {
  override type = "/obj/machinery/droneDispenser/snowflake";
  protected override dispenseType = "/obj/item/drone_shell/snowflake";
  protected override endCreateMessage: string | null = "dispenses a snowflake drone shell.";
  // Those holoprojectors aren't cheap
  protected override metalCost = 2000;
  protected override glassCost = 2000;
  protected override powerUsed = 2000;
  protected override startingAmount = 10000;
}

/** A custom dispenser that needs no materials and makes basic hivebots. has_materials() still wants some of each in
 * it, even at a cost of nothing, so it does nothing until it's been fed some metal and glass */
class HivebotFabricator extends DroneDispenser {
  override type = "/obj/machinery/droneDispenser/hivebot";
  protected override iconOff = "hivebot_fab";
  protected override iconOn = "hivebot_fab";
  protected override iconRecharging = "hivebot_fab";
  protected override iconCreating = "hivebot_fab_on";
  protected override metalCost = 0;
  protected override glassCost = 0;
  protected override powerUsed = 0;
  /** Only 1 second: hivebots are extremely weak */
  protected override cooldownTime = 1000;
  protected override dispenseType = "/mob/living/simple_animal/hostile/hivebot";
  protected override beginCreateMessage: string | null = "closes and begins fabricating something within.";
  protected override endCreateMessage: string | null = "slams open, revealing a hivebot!";
  protected override rechargeSound: string | null = null;
  protected override rechargeMessage: string | null = null;
}

class SwarmerFabricator extends DroneDispenser {
  override type = "/obj/machinery/droneDispenser/swarmer";
  protected override iconOff = "toffcenter";
  protected override iconOn = "toffcenter";
  protected override iconRecharging = "toffcenter";
  protected override iconCreating = "offcenter";
  protected override metalCost = 0;
  protected override glassCost = 0;
  /** 30 seconds */
  protected override cooldownTime = 30000;
  /** Swarmers have no restraint */
  protected override maximumIdle = 0;
  protected override dispenseType = "/obj/effect/mob_spawn/swarmer";
  protected override beginCreateMessage: string | null = "hums softly as an interface appears above it, scrolling by at unreadable speed.";
  protected override endCreateMessage: string | null = "materializes a strange shell, which drops to the ground.";
  protected override rechargingText: string | null = "Its lights are slowly increasing in brightness.";
  protected override workSound: string | null = "sound/effects/empulse.ogg";
  protected override createSound: string | null = "sound/effects/phasein.ogg";
  protected override breakSound: string | null = "sound/effects/empulse.ogg";
  protected override breakMessage: string | null = "slowly falls dark, lights stuttering.";
}

registerType("/obj/machinery/droneDispenser", DroneDispenser);
registerType("/obj/machinery/droneDispenser/preloaded", PreloadedDispenser);
registerType("/obj/machinery/droneDispenser/syndrone", SyndroneDispenser);
registerType("/obj/machinery/droneDispenser/syndrone/badass", BadassSyndroneDispenser);
registerType("/obj/machinery/droneDispenser/snowflake", SnowflakeDispenser);
registerType("/obj/machinery/droneDispenser/hivebot", HivebotFabricator);
registerType("/obj/machinery/droneDispenser/swarmer", SwarmerFabricator);

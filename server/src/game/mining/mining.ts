// Mining & lavaland. Ported from modules/mining. random ore veins, ores, the ORM, mining points,
// the equipment vendor and kinetic accelerators. Lavaland gets loaded as its own z-level
import { sendRcSignal, ReqPriority } from "../machinery/requests";
import { EXPLODE_NONE } from "../explosion";
import { doSparks } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists, isSubtype, initial } from "../../engine/typetree";
import { ChangeTurfFlag } from "../../engine/turf";
import { Mineral } from "../turfs/turfs";
import { Machinery } from "../machinery/machinery";
import { Card, Stack } from "../items/items";
import { Human } from "../mobs/human";
import type { UIHost } from "../ui";
import type { Atom } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { ThrownThing } from "../../engine/movable";
import { getAccount } from "../economy";
import { prompts } from "../input";
import { MineralMachine } from "./processing";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { prob, pick, rand, pickWeight } from "../util";
import { PENDING_CAVES } from "./lavaland_gen";
import { SSblackbox, FeedbackType } from "../blackbox";

/** Ores added to a random rock type's mineralSpawnChanceList by ported content (clay and adamantine) */
export const EXTRA_MINERALS = new Map<string, Record<string, number>>();

/** /turf/closed/mineral/random: rolls an ore type when it initialises */
export class RandomMineral extends Mineral {
  override type = "/turf/closed/mineral/random";
  mineralSpawnChanceList: Record<string, number> = {};
  mineralChance = 13;
  displayIconState: string | null = "rock";
  override initialize() {
    if (this.displayIconState) this.iconState = this.displayIconState;
    super.initialize();
    if (this.destroyed || !prob(this.mineralChance)) return;
    const list = Object.fromEntries(Object.entries({ ...this.mineralSpawnChanceList, ...EXTRA_MINERALS.get(this.type) }).filter(([p]) => typeExists(p)));
    const path = pickWeight(list);
    if (!path) return;
    // A cave digs its tunnels once the ruins and rivers are in (mining/lavaland_gen.ts)
    if (isSubtype(path, "/turf/open/floor/plating/asteroid/airless/cave") && world.mapload) {
      PENDING_CAVES.push({ turf: this, caveType: path });
      return;
    }
    const T = this.changeTurf(path, undefined, ChangeTurfFlag.IgnoreAir);
    if (T instanceof Mineral) {
      T.mineralAmt = rand(1, 5);
      T.environmentType = this.environmentType;
      T.turfType = this.turfType;
      T.baseturfs = Array.isArray(this.baseturfs) ? [...this.baseturfs] : this.baseturfs;
      T.levelupdate();
    }
  }
}

/** ORESTACK_OVERLAYS_MAX */
const ORESTACK_OVERLAYS_MAX = 10;

/** /obj/item/stack/ore: a pile of ore, drawn as more chunks the more there is */
export class Ore extends Stack {
  override type = "/obj/item/stack/ore";
  /** How many points this ore gets you from the ore redemption machine */
  points = 0;
  /** What this ore defaults to being refined into */
  refinedType: string | null = null;
  override maxAmount = 50;
  /** stack_overlays: the extra chunks */
  private stackOverlays: Overlay[] | null = null;

  override initialize() {
    super.initialize();
    this.pixelX = rand(0, 16) - 8;
    this.pixelY = rand(0, 8) - 8;
  }

  /** update_icon(): one chunk per ore, up to ten, scattered about */
  override updateIconState() {
    super.updateIconState();
    const len = this.stackOverlays?.length ?? 0;
    const difference = Math.min(ORESTACK_OVERLAYS_MAX, this.amount) - (len + 1);
    if (difference === 0) return;
    if (difference < 0 && len) {
      // amount < stack_overlays, remove excess
      if (len - difference <= 0) this.stackOverlays = null;
      // a stack used up to nothing would shrink the list below zero, which runtimes and leaves it as it was
      else if (len + difference >= 0) this.stackOverlays!.length += difference;
    } else if (difference > 0) {
      // amount > stack_overlays, add some
      for (let i = 0; i < difference; i++) (this.stackOverlays ??= []).push({ icon: this.icon, state: this.iconState, px: rand(-8, 8), py: rand(-8, 8) });
    }
  }
  override buildOverlays(): Overlay[] {
    return [...super.buildOverlays(), ...(this.stackOverlays ?? [])];
  }

  override async welderAct(user: Mob, I: Item) {
    await super.welderAct(user, I);
    if (!this.refinedType) return true;
    if (this.isType("/obj/item/stack/ore/plasma")) {
      user.toChat(`<span class='warning'>You can't hit a high enough temperature to smelt ${escapeHtml(this.name)} properly!</span>`);
      return true;
    }
    if (await I.useTool(this, user, 0, 50, 15)) {
      world.spawn(this.refinedType, this.dropLocation());
      this.use(1);
    }
    return true;
  }

  /** fire_act(): some of it is smelted where it lies */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    const r = super.fireAct(exposedTemperature, exposedVolume);
    if (this.refinedType === null) return r;
    const probability = rand(0, 100) / 100;
    const burnValue = probability * this.amount;
    const amountrefined = Math.round(burnValue);
    if (amountrefined < 1) this.qdel();
    else {
      world.spawn(this.refinedType, this.dropLocation(), { amount: amountrefined });
      this.qdel();
    }
    return r;
  }

  /** ex_act(): only a devastating blast destroys ore; sand goes in any blast */
  override exAct(severity: number) {
    if (this.isType("/obj/item/stack/ore/glass") ? severity === EXPLODE_NONE : !severity || severity >= 2) return;
    this.qdel();
  }

  /** glass/throw_impact(): sand in the eyes */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (!this.isType("/obj/item/stack/ore/glass")) return super.throwImpact(hitAtom, TT);
    if (super.throwImpact(hitAtom, TT) || !(hitAtom instanceof Human)) return false;
    const C = hitAtom;
    if (C.isEyesCovered()) {
      C.visibleMessage(`<span class='danger'>${escapeHtml(C.name)}'s eye protection blocks the sand!</span>`, "<span class='warning'>Your eye protection blocks the sand!</span>");
      return false;
    }
    C.adjustBlurriness(6);
    C.adjustStaminaLoss(15); // the pain from your eyes burning does stamina damage
    C.confused += 5;
    C.toChat(`<span class='userdanger'>${escapeHtml(this.theName(true))} gets into your eyes! The pain, it burns!</span>`);
    this.qdel();
    return false;
  }
}


/** prize_list: everything the mining vendor sells, for credits from the ID's bank account */
const MINING_PRIZES: [string, string, number][] = [
  ["1 Marker Beacon", "/obj/item/stack/marker_beacon", 10],
  ["10 Marker Beacons", "/obj/item/stack/marker_beacon/ten", 100],
  ["30 Marker Beacons", "/obj/item/stack/marker_beacon/thirty", 300],
  ["Whiskey", "/obj/item/reagent_containers/food/drinks/bottle/whiskey", 100],
  ["Absinthe", "/obj/item/reagent_containers/food/drinks/bottle/absinthe/premium", 100],
  ["Cigar", "/obj/item/clothing/mask/cigarette/cigar/havana", 150],
  ["Soap", "/obj/item/soap/nanotrasen", 200],
  ["Laser Pointer", "/obj/item/laser_pointer", 300],
  ["Alien Toy", "/obj/item/clothing/mask/facehugger/toy", 300],
  ["Stabilizing Serum", "/obj/item/hivelordstabilizer", 400],
  ["Fulton Beacon", "/obj/item/fulton_core", 400],
  ["Shelter Capsule", "/obj/item/survivalcapsule", 400],
  ["GAR Meson Scanners", "/obj/item/clothing/glasses/meson/gar", 500],
  ["Explorer's Webbing", "/obj/item/storage/belt/mining", 500],
  ["Survival Medipen", "/obj/item/reagent_containers/hypospray/medipen/survival", 500],
  ["Brute First-Aid Kit", "/obj/item/storage/firstaid/brute", 600],
  ["Tracking Implant Kit", "/obj/item/storage/box/minertracker", 600],
  ["Jaunter", "/obj/item/wormhole_jaunter", 750],
  ["Kinetic Crusher", "/obj/item/twohanded/kinetic_crusher", 750],
  ["Kinetic Accelerator", "/obj/item/gun/energy/kinetic_accelerator", 750],
  ["Advanced Scanner", "/obj/item/t_scanner/adv_mining_scanner", 800],
  ["Resonator", "/obj/item/resonator", 800],
  ["Fulton Pack", "/obj/item/extraction_pack", 1000],
  ["Lazarus Injector", "/obj/item/lazarus_injector", 1000],
  ["Silver Pickaxe", "/obj/item/pickaxe/silver", 1000],
  ["Mining Conscription Kit", "/obj/item/storage/backpack/duffelbag/mining_conscript", 1500],
  ["Jetpack Upgrade", "/obj/item/tank/jetpack/suit", 2000],
  ["Mining Hardsuit", "/obj/item/clothing/suit/space/hardsuit/mining", 2000],
  ["Diamond Pickaxe", "/obj/item/pickaxe/diamond", 2000],
  ["Super Resonator", "/obj/item/resonator/upgraded", 2500],
  ["Jump Boots", "/obj/item/clothing/shoes/bhop", 2500],
  ["Luxury Shelter Capsule", "/obj/item/survivalcapsule/luxury", 3000],
  ["Nanotrasen Minebot", "/mob/living/simple_animal/hostile/mining_drone", 800],
  ["Minebot Melee Upgrade", "/obj/item/mine_bot_upgrade", 400],
  ["Minebot Armor Upgrade", "/obj/item/mine_bot_upgrade/health", 400],
  ["Minebot Cooldown Upgrade", "/obj/item/borg/upgrade/modkit/cooldown/minebot", 600],
  ["Minebot AI Upgrade", "/obj/item/slimepotion/slime/sentience/mining", 1000],
  ["KA Minebot Passthrough", "/obj/item/borg/upgrade/modkit/minebot_passthrough", 100],
  ["KA White Tracer Rounds", "/obj/item/borg/upgrade/modkit/tracer", 100],
  ["KA Adjustable Tracer Rounds", "/obj/item/borg/upgrade/modkit/tracer/adjustable", 150],
  ["KA Super Chassis", "/obj/item/borg/upgrade/modkit/chassis_mod", 250],
  ["KA Hyper Chassis", "/obj/item/borg/upgrade/modkit/chassis_mod/orange", 300],
  ["KA Range Increase", "/obj/item/borg/upgrade/modkit/range", 1000],
  ["KA Damage Increase", "/obj/item/borg/upgrade/modkit/damage", 1000],
  ["KA Cooldown Decrease", "/obj/item/borg/upgrade/modkit/cooldown", 1000],
  ["KA AoE Damage", "/obj/item/borg/upgrade/modkit/aoe/mobs", 2000],
];
/** The golem ship's vendor has a few more */
const GOLEM_PRIZES: [string, string, number][] = [
  ["Extra Id", "/obj/item/card/id/mining", 250],
  ["Science Goggles", "/obj/item/clothing/glasses/science", 250],
  ["Monkey Cube", "/obj/item/reagent_containers/food/snacks/monkeycube", 300],
  ["Toolbelt", "/obj/item/storage/belt/utility", 350],
  ["Royal Cape of the Liberator", "/obj/item/bedsheet/rd/royal_cape", 500],
  ["Grey Slime Extract", "/obj/item/slime_extract/grey", 1000],
  ["Modification Kit", "/obj/item/borg/upgrade/modkit/trigger_guard", 1700],
  ["The Liberator's Legacy", "/obj/item/storage/box/rndboards", 2000],
];
/** RedeemVoucher()'s choices */
const VOUCHER_ITEMS = ["Survival Capsule and Explorer's Webbing", "Resonator Kit", "Minebot Kit", "Extraction and Rescue Kit", "Crusher Kit", "Mining Conscription Kit"];

/** /datum/data/mining_equipment */
export interface MiningEquipment {
  equipmentName: string;
  equipmentPath: string;
  cost: number;
}
const equipment = ([equipmentName, equipmentPath, cost]: [string, string, number]): MiningEquipment => ({ equipmentName, equipmentPath, cost });
/** <A href='?src=[REF(src)];...'>: a Topic() link */
const topic = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${escapeHtml(JSON.stringify(p))}'>${label}</a>`;

/** /obj/machinery/mineral/equipment_vendor: points (credits, now) for mining gear, and vouchers for kits */
export class MiningVendor extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/equipment_vendor";
  uiKind = "browse";
  uiSize: [number, number] = [400, 350];
  iconDeny = "mining-deny";
  /** sort it by price/type */
  prizeList: MiningEquipment[] = MINING_PRIZES.map(equipment);

  override initialize() {
    super.initialize();
    if (this.isType("/obj/machinery/mineral/equipment_vendor/golem")) {
      this.desc += "\nIt seems a few selections have been added.";
      this.prizeList.push(...GOLEM_PRIZES.map(equipment));
    }
  }

  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override updateIconState() {
    const base = String(initial(this.type, "iconState") ?? "mining");
    this.iconState = this.powered() ? base : `${base}-off`;
  }

  uiTitle() {
    return "Mining Equipment Vendor";
  }
  uiData() {
    let dat = "<br><b>Equipment point cost list:</b><BR><table border='0' width='300'>";
    this.prizeList.forEach((prize, i) => {
      dat += `<tr><td>${escapeHtml(prize.equipmentName)}</td><td>${prize.cost}</td><td>${topic("Purchase", { purchase: i })}</td></tr>`;
    });
    dat += "</table>";
    return { html: dat };
  }

  /** Topic(): a purchase from the ID's bank account */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (params.purchase !== undefined) {
      const I = (user as Mob & { getIdcard?(handFirst?: boolean): (Item & { account: number | null }) | null }).getIdcard?.(true) ?? null;
      const account = I ? getAccount(I.account) : null;
      if (I && account) {
        const prize = this.prizeList[Number(params.purchase)];
        if (!prize) {
          user.toChat("<span class='warning'>Error: Invalid choice!</span>");
          this.flick(this.iconDeny);
          return false;
        }
        if (prize.cost > account.balance) {
          user.toChat(`<span class='warning'>Error: Insufficient credits for ${escapeHtml(prize.equipmentName)} on ${escapeHtml(I.name)}!</span>`);
          this.flick(this.iconDeny);
        } else if (account.adjustMoney(-prize.cost)) {
          user.toChat(`<span class='notice'>${escapeHtml(this.name)} clanks to life briefly before vending ${escapeHtml(prize.equipmentName)}!</span>`);
          world.spawn(prize.equipmentPath, this.loc);
          SSblackbox.recordFeedback(FeedbackType.NestedTally, "mining_equipment_bought", 1, [this.type, prize.equipmentPath]);
        } else {
          user.toChat("<span class='warning'>Error: Transaction failure, please try again later!</span>");
          this.flick(this.iconDeny);
        }
      } else {
        user.toChat("<span class='warning'>Error: An ID with a registered account is required!</span>");
        this.flick(this.iconDeny);
      }
    }
    this.updateUsrDialog();
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isType("/obj/item/mining_voucher")) {
      void this.redeemVoucher(I, user);
      return true;
    }
    if (this.defaultDeconstructionScrewdriver(user, "mining-open", "mining", I)) {
      this.updateUsrDialog();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, I)) return true;
    return super.attackBy(I, user, params);
  }

  /** RedeemVoucher() */
  async redeemVoucher(voucher: Item, redeemer: Mob) {
    const selection = await prompts.choose(redeemer, "Pick your equipment", VOUCHER_ITEMS);
    if (!selection || !this.adjacent(redeemer) || voucher.destroyed || voucher.loc !== redeemer) return;
    const dropLocation = this.dropLocation();
    const spawn = (...paths: string[]) => paths.forEach((p) => world.spawn(p, dropLocation));
    switch (selection) {
      case "Survival Capsule and Explorer's Webbing":
        spawn("/obj/item/storage/belt/mining/vendor");
        break;
      case "Resonator Kit":
        spawn("/obj/item/extinguisher/mini", "/obj/item/resonator");
        break;
      case "Minebot Kit":
        spawn("/mob/living/simple_animal/hostile/mining_drone", "/obj/item/weldingtool/hugetank", "/obj/item/clothing/head/welding", "/obj/item/borg/upgrade/modkit/minebot_passthrough");
        break;
      case "Extraction and Rescue Kit":
        spawn("/obj/item/extraction_pack", "/obj/item/fulton_core", "/obj/item/stack/marker_beacon/thirty");
        break;
      case "Crusher Kit":
        spawn("/obj/item/extinguisher/mini", "/obj/item/twohanded/kinetic_crusher");
        break;
      case "Mining Conscription Kit":
        spawn("/obj/item/storage/backpack/duffelbag/mining_conscript");
        break;
    }
    SSblackbox.recordFeedback(FeedbackType.Tally, "mining_voucher_redeemed", 1, selection);
    voucher.qdel();
  }

  override exAct(severity: number) {
    doSparks(5, true, this);
    if (prob(50 / severity) && severity < 3) this.qdel();
  }
}

/** /obj/item/card/mining_access_card: swiped on an ID, it adds mining access */
export class MiningAccessCard extends Card {
  override type = "/obj/item/card/mining_access_card";
  override afterAttack(AM: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(AM, user, proximity, params);
    if (AM.isType("/obj/item/card/id") && proximity) {
      const I = AM as Atom & { access: number[] };
      for (const a of [ACCESS.mining, ACCESS.mining_station, ACCESS.mech_mining, ACCESS.mineral_storeroom, ACCESS.cargo]) if (!I.access.includes(a)) I.access.push(a);
      user.toChat(`You upgrade ${escapeHtml(AM.name)} with mining access.`);
      this.qdel();
    }
  }
}
registerType("/obj/item/card/mining_access_card", MiningAccessCard);

/** Pickaxes get their mining speed from toolspeed, the turf code handles the rest */

registerType("/turf/closed/mineral/random", RandomMineral);
registerType("/obj/item/stack/ore", Ore);
registerType("/obj/machinery/mineral/equipment_vendor", MiningVendor);


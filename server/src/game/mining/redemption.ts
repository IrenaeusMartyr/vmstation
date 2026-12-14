// mining/machine_redemption.dm: the ore redemption machine. Ore on its input side (or in an ore box there) is pulled
// in and smelted into its remote materials (the silo's, or its own without one), sheet_per_ore sheets a piece, and
// the ore's points build up to be claimed onto an ID's bank account. It smelts alloys from its smelter techweb (a
// design disk can add more), releases sheets out of the output side, and tells the request consoles what's new.
// Original quirks: process_ores() never counts, so the pickup rate never limits it; ore without a refined type sits
// in the buffer forever; and there's no feeding ore by hand
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { RemoteMaterials } from "../components/remote_materials";
import { getMaterialRef, Material, MINERAL_MATERIAL_AMOUNT } from "../materials";
import { MineralMachine } from "./processing";
import { Ore } from "./mining";
import { sendRcSignal, ReqPriority } from "../machinery/requests";
import { doSparks } from "../effects/effects";
import { isStationLevel } from "../levels";
import { partRating } from "../machinery/construction";
import { getAccount } from "../economy";
import { prompts } from "../input";
import { type Design, SSresearch, smelterTechweb, SMELTER, type Techweb } from "../research/techweb";
import { DesignDisk } from "../research/disks";
import type { UIHost } from "../ui";
import { Living } from "../mobs/living";

/** ore_values: per material */
const ORE_VALUES: Record<string, number> = { "/datum/material/iron": 1, "/datum/material/glass": 1, "/datum/material/plasma": 15, "/datum/material/silver": 16, "/datum/material/gold": 18, "/datum/material/titanium": 30, "/datum/material/uranium": 30, "/datum/material/diamond": 50, "/datum/material/bluespace": 50, "/datum/material/bananium": 60 };
const DIR_NAMES: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west" };
/** turn(dir, -90): clockwise */
const turnCw = (d: number) => ({ 1: 4, 4: 2, 2: 8, 8: 1 })[d as 1 | 2 | 4 | 8] ?? d;

const designMats = (D: Design) => new Map<string, number>(Object.entries(D.materials));

export class OreRedemption extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/ore_redemption";
  uiKind = "orm";
  uiSize: [number, number] = [440, 550];
  override inputDir = 1;
  override outputDir = 2;
  points = 0;
  orePickupRate = 15;
  sheetPerOre = 1;
  messageSent = false;
  oreBuffer: Item[] = [];
  storedResearch!: Techweb;
  insertedDisk: DesignDisk | null = null;
  remoteMats!: RemoteMaterials;

  override initialize() {
    super.initialize();
    this.storedResearch = smelterTechweb();
    this.remoteMats = new RemoteMaterials(this, "orm", world.mapload);
  }
  override destroy() {
    this.storedResearch?.destroy();
    this.remoteMats?.destroy();
    super.destroy();
  }

  refreshParts() {
    let orePickupRateTemp = 15;
    let sheetPerOreTemp = 1;
    const bins = partRating(this, "/obj/item/stock_parts/matter_bin");
    if (bins) sheetPerOreTemp = 0.65 + 0.15 * bins;
    sheetPerOreTemp += 0.2 * partRating(this, "/obj/item/stock_parts/micro_laser");
    const manips = partRating(this, "/obj/item/stock_parts/manipulator");
    if (manips) orePickupRateTemp = 15 * manips;
    this.orePickupRate = orePickupRateTemp;
    this.sheetPerOre = Math.round(sheetPerOreTemp * 100) / 100;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Smelting <b>${this.sheetPerOre}</b> sheet(s) per piece of ore.<br>Ore pickup speed at <b>${this.orePickupRate}</b>.</span>`);
    if (this.panelOpen) l.push("<span class='notice'>Alt-click to rotate the input and output direction.</span>");
    return l;
  }

  /** smelt_ore() */
  smeltOre(O: Ore) {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer) return;
    if (O.refinedType === null) return;
    this.oreBuffer.splice(this.oreBuffer.indexOf(O), 1);
    if (O.refinedType) this.points += O.points * O.amount;
    const materialAmount = matContainer.getItemMaterialAmount(O);
    if (!materialAmount) O.qdel(); // no materials, incinerate it
    else if (!matContainer.hasSpace(materialAmount * this.sheetPerOre * O.amount)) this.unloadMineral(O); // if there is no space, eject it
    else {
      const mats = new Map<string, number>();
      for (const [p, n] of Object.entries(O.materials ?? {})) {
        const M = getMaterialRef(p);
        if (M && matContainer.materials.has(M)) mats.set(p, Number(n));
      }
      const amount = O.amount;
      matContainer.insertItem(O, this.sheetPerOre); // insert it
      this.remoteMats.siloLog(this, "smelted", amount, "someone", mats);
      O.qdel();
    }
  }

  /** can_smelt_alloy(): how many it can make */
  canSmeltAlloy(D: Design) {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer || Object.keys(D.makeReagents).length) return 0;
    let buildAmount = 0;
    for (const [mat, amount] of Object.entries(D.materials)) {
      const M = getMaterialRef(mat);
      const redemptionMatAmount = M ? (matContainer.materials.get(M) ?? 0) : 0;
      if (!amount || !redemptionMatAmount) return 0;
      const smeltableSheets = Math.floor(redemptionMatAmount / amount);
      if (!smeltableSheets) return 0;
      if (!buildAmount) buildAmount = smeltableSheets;
      buildAmount = Math.min(buildAmount, smeltableSheets);
    }
    return buildAmount;
  }

  /** process_ores(): the count never goes up, so everything in the buffer goes */
  processOres(oresToProcess: Item[]) {
    const currentAmount = 0;
    for (const ore of [...oresToProcess]) {
      if (currentAmount >= this.orePickupRate) break;
      if (ore instanceof Ore) this.smeltOre(ore);
    }
  }

  /** send_console_message(): request consoles that want ore updates hear what's in stock */
  sendConsoleMessage() {
    const matContainer = this.remoteMats.matContainer;
    if (!matContainer || !isStationLevel(this.z)) return;
    this.messageSent = true;
    let msg = `Now available in ${this.getTurf()?.area?.name ?? ""}:<br>`;
    let hasMinerals = false;
    for (const [M, n] of matContainer.materials) {
      const mineralAmount = n / MINERAL_MATERIAL_AMOUNT;
      if (mineralAmount) hasMinerals = true;
      msg += `${M.name.charAt(0).toUpperCase()}${M.name.slice(1)}: ${mineralAmount} sheets<br>`;
    }
    if (!hasMinerals) return;
    sendRcSignal(this, { oreUpdate: true, sender: "Ore Redemption Machine", message: msg, verified: "<font color='green'><b>Verified by Ore Redemption Machine</b></font>", priority: ReqPriority.Normal });
  }

  override process() {
    if (!this.remoteMats.matContainer || this.panelOpen || !this.powered()) return undefined;
    let input: Atom | null = this.getTurf()?.getStep(this.inputDir) ?? null;
    const OB = input?.contents.find((c) => c.isType("/obj/structure/ore_box"));
    if (OB) input = OB;
    for (const O of [...(input?.contents ?? [])]) {
      if (!(O instanceof Ore) || O.destroyed) continue;
      if (!this.oreBuffer.includes(O)) this.oreBuffer.push(O);
      O.forceMove(this);
    }
    if (this.oreBuffer.length) {
      this.messageSent = false;
      this.processOres(this.oreBuffer);
    } else if (!this.messageSent) this.sendConsoleMessage();
    return undefined;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (W.isTool("wrench")) return this.defaultUnfastenWrench(user, W).then((r) => !!r || super.attackBy(W, user, params));
    if (this.defaultDeconstructionScrewdriver(user, "ore_redemption-open", "ore_redemption", W)) {
      this.updateUsrDialog();
      return true;
    }
    if (this.defaultDeconstructionCrowbar(user, W)) return true;
    if (!this.powered()) return super.attackBy(W, user, params);
    if (W instanceof DesignDisk) {
      if (user.transferItemTo(W, this)) {
        this.insertedDisk = W;
        return true;
      }
    }
    if (W instanceof Ore && W.refinedType === null) {
      user.toChat(`<span class='notice'>${e(W.name)} has already been refined!</span>`);
      return true;
    }
    // COMSIG_PARENT_ATTACKBY: the remote materials, then the local container
    if (this.remoteMats.onAttackBy(W, user)) return true;
    if (!this.remoteMats.silo && this.remoteMats.matContainer?.attackBy(W, user)) return true;
    return super.attackBy(W, user, params);
  }
  /** COMSIG_ATOM_MULTITOOL_ACT: the remote materials */
  override multitoolAct(user: Mob, I: Item) {
    if (this.remoteMats.onMultitool(user, I)) return true;
    return super.multitoolAct(user, I);
  }

  /** AltClick(): with the panel open, turn the input and output sides */
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return;
    if (this.panelOpen) {
      this.inputDir = turnCw(this.inputDir);
      this.outputDir = turnCw(this.outputDir);
      user.toChat(`<span class='notice'>You change ${e(this.name)}'s I/O settings, setting the input to ${DIR_NAMES[this.inputDir]} and the output to ${DIR_NAMES[this.outputDir]}.</span>`);
    }
  }

  uiTitle() {
    return "Ore Redemption Machine";
  }
  uiData() {
    const data: Record<string, unknown> = { unclaimedPoints: this.points, materials: [] };
    const matContainer = this.remoteMats.matContainer;
    if (matContainer) {
      data.materials = [...matContainer.materials].map(([M, amount]) => ({ name: M.name, id: M.path, amount: amount / MINERAL_MATERIAL_AMOUNT, value: ORE_VALUES[M.path] }));
      data.alloys = [...this.storedResearch.researchedDesigns].map((v) => {
        const D = SSresearch.techwebDesignById(v);
        return { name: D.name, id: D.id, amount: this.canSmeltAlloy(D) };
      });
    }
    if (!matContainer) data.disconnected = "local mineral storage is unavailable";
    else if (!this.remoteMats.silo) data.disconnected = "no ore silo connection is available; storing locally";
    else if (this.remoteMats.onHold()) data.disconnected = "mineral withdrawal is on hold";
    data.diskDesigns = [];
    if (this.insertedDisk) {
      data.hasDisk = true;
      const designs: unknown[] = [];
      this.insertedDisk.blueprints.forEach((D, i) => {
        if (D) designs.push({ name: D.name, index: i + 1, canupload: D.buildType & SMELTER });
      });
      data.diskDesigns = designs;
    }
    return data;
  }

  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const matContainer = this.remoteMats.matContainer;
    switch (action) {
      case "Claim": {
        const I = (user as Mob & { getIdCard?(): { account?: number | null } | null }).getIdCard?.();
        if (this.points) {
          const acct = getAccount(I?.account);
          if (I && acct && acct.adjustMoney(this.points)) this.points = 0;
          else user.toChat("<span class='warning'>No ID detected.</span>");
        } else user.toChat("<span class='warning'>No points to claim.</span>");
        return true;
      }
      case "Release": {
        if (!matContainer) return false;
        if (this.remoteMats.onHold()) user.toChat("<span class='warning'>Mineral access is on hold, please contact the quartermaster.</span>");
        else if (!this.allowed(user)) user.toChat("<span class='warning'>Required access not found.</span>"); // Check the ID inside, otherwise check the user
        else {
          const mat = getMaterialRef(String(params.id));
          const amount = mat ? (matContainer.materials.get(mat) ?? 0) : 0;
          if (!mat || !amount) return false;
          const storedAmount = Math.ceil((amount / MINERAL_MATERIAL_AMOUNT) * 10) / 10;
          if (!storedAmount) return false;
          let desired = 0;
          if (params.sheets) desired = Number(params.sheets);
          else desired = (await prompts.num(user, "How many sheets would you like to smelt?", "How many sheets?", 1)) ?? 0;
          const sheetsToRemove = Math.round(Math.min(desired, 50, storedAmount));
          const count = matContainer.retrieveSheets(sheetsToRemove, mat, this.getTurf()?.getStep(this.outputDir) ?? null);
          this.remoteMats.siloLog(this, "released", -count, "sheets", new Map([[mat.path, MINERAL_MATERIAL_AMOUNT]]));
        }
        return true;
      }
      case "diskInsert": {
        const disk = user.getActiveHeld();
        if (disk instanceof DesignDisk) {
          if (!user.transferItemTo(disk, this)) return false;
          this.insertedDisk = disk;
        } else user.toChat("<span class='warning'>Not a valid Design Disk!</span>");
        return true;
      }
      case "diskEject":
        if (this.insertedDisk) {
          user.putInHands(this.insertedDisk);
          this.insertedDisk = null;
        }
        return true;
      case "diskUpload": {
        const n = Number(params.design);
        const D = this.insertedDisk?.blueprints[n - 1];
        if (D) this.storedResearch.addDesign(D);
        return true;
      }
      case "Smelt": {
        if (!matContainer) return false;
        if (this.remoteMats.onHold()) {
          user.toChat("<span class='warning'>Mineral access is on hold, please contact the quartermaster.</span>");
          return false;
        }
        const alloy = this.storedResearch.isDesignResearchedId(String(params.id));
        if (this.allowed(user) && alloy) {
          const smeltAmount = this.canSmeltAlloy(alloy);
          let desired = 0;
          if (params.sheets) desired = Number(params.sheets);
          else desired = (await prompts.num(user, "How many sheets would you like to smelt?", "How many sheets?", 1)) ?? 0;
          const amount = Math.round(Math.min(desired, 50, smeltAmount));
          matContainer.useMaterials(designMats(alloy), amount);
          this.remoteMats.siloLog(this, "released", -amount, "sheets", designMats(alloy));
          const output = alloy.buildPath?.startsWith("/obj/item/stack/sheet") ? world.spawn<Item>(alloy.buildPath, this, { amount }) : world.spawn<Item>(alloy.buildPath!, this);
          this.unloadMineral(output);
        } else user.toChat("<span class='warning'>Required access not found.</span>");
        return true;
      }
    }
    return false;
  }

  override exAct(severity: number, target?: Atom) {
    doSparks(5, true, this);
    super.exAct(severity, target);
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.powered() ? "ore_redemption" : "ore_redemption-off";
  }
}
void Material;

registerType("/obj/machinery/mineral/ore_redemption", OreRedemption);

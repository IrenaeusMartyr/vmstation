// The ore processing line (modules/mining/machine_processing.dm, machine_stacking.dm, machine_unloading.dm,
// satchel_ore_boxdm.dm, mint.dm and money_bag.dm). Mineral machines take input from one side and put their output out
// of the other. The furnace pulls in ore stepping onto its input side and smelts the material its console picks (or
// an alloy from its smelter techweb), the stacking machine gathers sheets into stacks of fifty (or sends them to the
// ore silo), the unloading machine empties ore boxes onto a conveyor, and the coin press turns sheets into coins.
// Original quirks: an alloy uses up a whole batch's materials but makes a single sheet; the stacking machine's own
// multitool_act() never calls the remote materials' signal, so it can't be linked to a silo by hand; the stacking
// console's release takes any type the stacker holds; and the furnace console deletes itself with no furnace.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, WEIGHT_CLASS_NORMAL } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { getMaterialRef, MINERAL_MATERIAL_AMOUNT, type Material } from "../materials";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import { openUI, type UIHost } from "../ui";
import { Stack } from "../items/items";
import { Storage } from "../items/storage";
import { MaterialContainer } from "../components/material_container";
import { RemoteMaterials } from "../components/remote_materials";
import { ProximityMonitor } from "../effects/proximity";
import { SSresearch, smelterTechweb, type Techweb } from "../research/techweb";
import { addFingerprint } from "../forensics";

const e = escapeHtml;
const DIRS: Record<string, number> = { NORTH: 1, SOUTH: 2, EAST: 4, WEST: 8, NORTHEAST: 5, NORTHWEST: 9, SOUTHEAST: 6, SOUTHWEST: 10 };
const dirOf = (v: unknown, fallback: number) => (typeof v === "number" ? v : DIRS[String((v as { $raw?: string } | null)?.$raw ?? v)] ?? fallback);
/** machine_processing.dm's SMELT_AMOUNT */
const SMELT_AMOUNT = 10;
/** <A href='?src=[REF(src)];...'>: a Topic() link */
const topic = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
/** istype(x, /obj/item/stack/ore) */
const isOre = (A: unknown): A is Stack => A instanceof Stack && A.isType("/obj/item/stack/ore");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** /obj/machinery/mineral: input on one side (north), output on the other (south) */
export class MineralMachine extends Machinery {
  override type = "/obj/machinery/mineral";
  inputDir = 1;
  outputDir = 2;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type) as Record<string, unknown>;
    this.inputDir = dirOf(v.inputDir ?? v.input_dir, this.inputDir);
    this.outputDir = dirOf(v.outputDir ?? v.output_dir, this.outputDir);
  }
  inputTurf(): Turf | null {
    return this.getTurf()?.getStep(this.inputDir) ?? null;
  }
  /** unload_mineral(): dropped, then out the output side if there is one */
  unloadMineral(S: Movable) {
    S.forceMove(this.dropLocation());
    const T = this.getTurf()?.getStep(this.outputDir);
    if (T) S.forceMove(T);
  }
  /** The console's machinedir, from the typetree */
  protected machinedirOf(fallback: number) {
    return dirOf((resolvedVars(this.type) as Record<string, unknown>).machinedir, fallback);
  }
}

// ---- machine_processing.dm ----

/** /obj/machinery/mineral/processing_unit_console: the furnace's controls, beside it */
export class ProcessingConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/processing_unit_console";
  uiKind = "browse";
  uiSize: [number, number] = [300, 500];
  machine: ProcessingUnit | null = null;
  machinedir = 4;

  override initialize() {
    super.initialize();
    this.machinedir = this.machinedirOf(4);
    this.machine = (this.getTurf()?.getStep(this.machinedir)?.contents.find((c) => c instanceof ProcessingUnit) as ProcessingUnit | undefined) ?? null;
    if (this.machine) this.machine.console = this;
    else this.qdel(); // INITIALIZE_HINT_QDEL
  }
  override destroy() {
    this.machine = null;
    super.destroy();
  }
  uiTitle() {
    return "Smelting Console";
  }
  uiData() {
    return { html: this.machine ? this.machine.getMachineData() : "" };
  }
  /** Topic() */
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic" || !this.machine) return false;
    if (params.material !== undefined) {
      const newMaterial = getMaterialRef(String(params.material));
      if (newMaterial) {
        this.machine.selectedMaterial = newMaterial;
        this.machine.selectedAlloy = null;
      }
    }
    if (params.alloy !== undefined) {
      this.machine.selectedMaterial = null;
      this.machine.selectedAlloy = String(params.alloy);
    }
    if (params.set_on !== undefined) this.machine.on = params.set_on === "on";
    this.updateUsrDialog();
    return true;
  }
}

/** /obj/machinery/mineral/processing_unit: the furnace */
export class ProcessingUnit extends MineralMachine {
  override type = "/obj/machinery/mineral/processing_unit";
  console: MineralMachine | null = null;
  on = false;
  selectedMaterial: Material | null = null;
  selectedAlloy: string | null = null;
  storedResearch: Techweb | null = null;
  readonly matContainer = new MaterialContainer(this, ["/datum/material/iron", "/datum/material/glass", "/datum/material/silver", "/datum/material/gold", "/datum/material/diamond", "/datum/material/plasma", "/datum/material/uranium", "/datum/material/bananium", "/datum/material/titanium", "/datum/material/bluespace"], Infinity, true, ["/obj/item/stack"]);
  private proximityMonitor: ProximityMonitor | null = null;

  override initialize() {
    super.initialize();
    this.proximityMonitor = new ProximityMonitor(this, 1);
    this.storedResearch = smelterTechweb();
    this.selectedMaterial = getMaterialRef("/datum/material/iron");
  }
  override destroy() {
    this.console = null;
    this.storedResearch?.destroy();
    this.storedResearch = null;
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    super.destroy();
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.matContainer.attackBy(W, user)) return true;
    return super.attackBy(W, user, params);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    this.matContainer.examine(l);
    return l;
  }

  /** HasProximity(): ore stepping onto the input side */
  override hasProximity(AM: Movable) {
    if (isOre(AM) && AM.loc === this.getTurf()?.getStep(this.inputDir)) this.processOre(AM);
  }

  /** process_ore() */
  processOre(O: Stack) {
    const materialAmount = this.matContainer.getItemMaterialAmount(O);
    if (!this.matContainer.hasSpace(materialAmount)) this.unloadMineral(O);
    else {
      this.matContainer.insertItem(O);
      O.qdel();
      if (this.console) this.console.updateUsrDialog();
    }
  }

  /** get_machine_data() */
  getMachineData() {
    let dat = "<b>Smelter control console</b><br><br>";
    for (const [M, amount] of this.matContainer.materials) {
      dat += `<span class="res_name">${e(M.name)}: </span>${amount} cm&sup3;`;
      if (this.selectedMaterial === M) dat += " <i>Smelting</i>";
      else dat += ` ${topic("<b>Not Smelting</b>", { material: M.path })} `;
      dat += "<br>";
    }
    dat += "<br><br>";
    dat += "<b>Smelt Alloys</b><br>";
    for (const v of this.storedResearch?.researchedDesigns ?? []) {
      const D = SSresearch.techwebDesignById(v);
      dat += `<span class="res_name">${e(D.name)} `;
      if (this.selectedAlloy === D.id) dat += " <i>Smelting</i>";
      else dat += ` ${topic("<b>Not Smelting</b>", { alloy: D.id })} `;
      dat += "<br>";
    }
    dat += "<br><br>";
    // On or off
    dat += "Machine is currently ";
    if (this.on) dat += `${topic("On", { set_on: "off" })} `;
    else dat += `${topic("Off", { set_on: "on" })} `;
    return dat;
  }

  override process() {
    if (this.on) {
      if (this.selectedMaterial) this.smeltOre();
      else if (this.selectedAlloy) this.smeltAlloy();
      if (this.console) this.console.updateUsrDialog();
    }
    return undefined;
  }

  /** smelt_ore() */
  private smeltOre() {
    const mat = this.selectedMaterial;
    if (!mat) return;
    const have = this.matContainer.materials.get(mat) ?? 0;
    const sheetsToRemove = have >= MINERAL_MATERIAL_AMOUNT * SMELT_AMOUNT ? SMELT_AMOUNT : Math.floor(have / MINERAL_MATERIAL_AMOUNT);
    if (!sheetsToRemove) this.on = false;
    else this.matContainer.retrieveSheets(sheetsToRemove, mat, this.getTurf()?.getStep(this.outputDir) ?? null);
  }

  /** smelt_alloy(): the whole batch's materials, for one of the alloy */
  private smeltAlloy() {
    const alloy = this.storedResearch?.isDesignResearchedId(this.selectedAlloy ?? "") ?? null; // check if it's a valid design
    if (!alloy) {
      this.on = false;
      return;
    }
    const amount = this.canSmelt(alloy);
    if (!amount) {
      this.on = false;
      return;
    }
    this.matContainer.useMaterials(new Map(Object.entries(alloy.materials)), amount);
    if (alloy.buildPath) this.generateMineral(alloy.buildPath);
  }

  /** can_smelt(): how many of the alloy the stored materials make, up to a batch */
  canSmelt(D: { makeReagents: Record<string, number>; materials: Record<string, number> }) {
    if (Object.keys(D.makeReagents).length) return 0;
    let buildAmount = SMELT_AMOUNT;
    for (const [matCat, requiredAmount] of Object.entries(D.materials)) {
      const M = getMaterialRef(matCat);
      const amount = M ? (this.matContainer.materials.get(M) ?? 0) : 0;
      buildAmount = Math.min(buildAmount, Math.floor(amount / requiredAmount));
    }
    return buildAmount;
  }

  /** generate_mineral() */
  private generateMineral(P: string) {
    const O = world.spawn<Movable>(P, this);
    this.unloadMineral(O);
  }

  /** on_deconstruction() */
  onDeconstruction() {
    this.matContainer.retrieveAll();
  }
}

// ---- machine_stacking.dm ----

/** /obj/machinery/mineral/stacking_unit_console: shows what the stacker holds, and releases it */
export class StackingConsole extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/stacking_unit_console";
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  machine: StackingMachine | null = null;
  machinedir = 6;

  override initialize() {
    super.initialize();
    this.machinedir = this.machinedirOf(6);
    this.machine = (this.getTurf()?.getStep(this.machinedir)?.contents.find((c) => c instanceof StackingMachine) as StackingMachine | undefined) ?? null;
    if (this.machine) this.machine.console = this;
  }

  override attackHand(user: Mob) {
    if (!this.machine) {
      user.toChat(`<span class='notice'>${e(this.name)} is not linked to a machine!</span>`);
      return true;
    }
    return super.attackHand(user);
  }

  uiTitle() {
    return this.name;
  }
  uiData() {
    const m = this.machine;
    let dat = "<b>Stacking unit console</b><br><br>";
    if (m) {
      for (const s of m.stackList.values()) if (s.amount > 0) dat += `${e(capitalize(s.name))}: ${s.amount} ${topic("Release", { release: s.type })}<br>`;
      dat += `<br>Stacking: ${m.stackAmt}<br><br>`;
    }
    return { html: dat };
  }

  override multitoolAct(user: Mob, I: Item) {
    // multitool_check_buffer()
    if (!I.isType("/obj/item/multitool")) {
      user.toChat(`<span class='warning'>${e(I.name)} has no data buffer!</span>`);
      return false;
    }
    (I as Item & { buffer?: Atom | null }).buffer = this;
    user.toChat(`<span class='notice'>You store linkage information in ${e(I.name)}'s buffer.</span>`);
    return true;
  }

  /** Topic(): release; only a type the stacker holds */
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic" || !this.machine) return false;
    if (params.release !== undefined) {
      const inp = [...this.machine.stackList.values()].find((s) => s.type === String(params.release));
      if (!inp) return false; // someone tried to spawn materials by spoofing hrefs
      const out = world.spawn<Stack>(inp.type, null, { amount: inp.amount });
      inp.amount = 0;
      this.machine.unloadMineral(out);
    }
    this.updateUsrDialog();
    return true;
  }
}

/** /obj/machinery/mineral/stacking_machine: sheets come in one side and leave in stacks of fifty */
export class StackingMachine extends MineralMachine {
  override type = "/obj/machinery/mineral/stacking_machine";
  console: MineralMachine | null = null;
  /** stack_list: merge type -> the sheets held of it */
  readonly stackList = new Map<string, Stack>();
  stackAmt = 50;
  remoteMats: RemoteMaterials | null = null;
  forceConnect = false;
  private proximityMonitor: ProximityMonitor | null = null;

  override initialize() {
    super.initialize();
    this.proximityMonitor = new ProximityMonitor(this, 1);
    const mapload = world.mapload;
    this.remoteMats = new RemoteMaterials(this, "stacking", mapload, false, mapload && this.forceConnect);
  }
  override destroy() {
    this.proximityMonitor?.destroy();
    this.proximityMonitor = null;
    this.remoteMats?.destroy();
    super.destroy();
  }

  /** HasProximity(): sheets stepping onto the input side */
  override hasProximity(AM: Movable) {
    if (AM.isType("/obj/item/stack/sheet") && AM.loc === this.getTurf()?.getStep(this.inputDir)) this.processSheet(AM as Stack);
  }

  /** multitool_act(): a console in the buffer is linked (and nothing else, not even the silo) */
  override multitoolAct(user: Mob, M: Item) {
    if (M.isType("/obj/item/multitool")) {
      const buffer = (M as Item & { buffer?: Atom | null }).buffer;
      if (buffer instanceof StackingConsole) {
        this.console = buffer;
        buffer.machine = this;
        user.toChat(`<span class='notice'>You link ${e(this.name)} to the console in ${e(M.name)}'s buffer.</span>`);
        return true;
      }
    }
    return false;
  }

  /** process_sheet() */
  processSheet(inp: Stack) {
    const key = inp.mergeType ?? inp.type;
    let storage = this.stackList.get(key);
    // It's the first of this sheet added
    if (!storage) {
      storage = world.spawn<Stack>(inp.type, this, { amount: 0 });
      this.stackList.set(key, storage);
    }
    storage.amount += inp.amount; // Stack the sheets
    inp.qdel();

    const materials = this.remoteMats;
    const container = materials?.matContainer;
    // Dump the sheets to the silo
    if (materials?.silo && container && !materials.onHold()) {
      const matlist = new Map<string, number>();
      for (const [p, n] of Object.entries(storage.materials ?? {})) {
        const M = getMaterialRef(p);
        if (M && container.materials.has(M)) matlist.set(p, Number(n));
      }
      if (matlist.size) {
        const inserted = container.insertStack(storage, null);
        materials.siloLog(this, "collected", inserted, "sheets", matlist);
        if (storage.destroyed) this.stackList.delete(key);
        return;
      }
    }

    // Get rid of excessive stackage
    while (storage.amount >= this.stackAmt) {
      const out = world.spawn<Stack>(inp.type, null, { amount: this.stackAmt });
      this.unloadMineral(out);
      storage.amount -= this.stackAmt;
    }
  }
}

// ---- machine_unloading.dm ----

/** /obj/machinery/mineral/unloading_machine: up to ten things a tick off the input tile, ore out of boxes first */
export class UnloadingMachine extends MineralMachine {
  override type = "/obj/machinery/mineral/unloading_machine";
  override process() {
    const T = this.getTurf()?.getStep(this.inputDir);
    if (!T) return undefined;
    let limit = 0;
    for (const B of [...T.contents]) {
      if (!(B instanceof OreBox)) continue;
      for (const O of [...B.contents]) {
        if (!isOre(O)) continue;
        this.unloadMineral(O);
        if (++limit >= 10) return undefined;
      }
    }
    for (const I of [...T.contents]) {
      if (!(I instanceof Item)) continue;
      this.unloadMineral(I);
      if (++limit >= 10) return undefined;
    }
    return undefined;
  }
}

// ---- satchel_ore_boxdm.dm ----

/** /obj/structure/ore_box: shovel ore in, wheel it about, empty it out */
export class OreBox extends Structure implements UIHost {
  override type = "/obj/structure/ore_box";
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (isOre(W)) {
      user.transferItemTo(W, this);
      return true;
    }
    // COMSIG_CONTAINS_STORAGE: COMSIG_TRY_STORAGE_TAKE_TYPE
    if (W instanceof Storage) {
      W.takeType("/obj/item/stack/ore", this);
      user.toChat(`<span class='notice'>You empty the ore in ${e(W.name)} into ${e(this.theName())}.</span>`);
      return true;
    }
    return super.attackBy(W, user, params);
  }

  override async crowbarAct(user: Mob, I: Item) {
    if (await I.useTool(this, user, 5000, 50)) {
      user.visibleMessage(`${e(user.name)} pries ${e(this.theName())} apart.`, `<span class='notice'>You pry apart ${e(this.theName())}.</span>`, "<span class='italics'>You hear splitting wood.</span>");
      this.deconstructBy(true, user);
    }
    return true;
  }

  override examine(user: Mob) {
    if (this.adjacent(user) && user.isType("/mob/living")) this.showContents(user);
    return super.examine(user);
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.adjacent(user)) this.showContents(user);
    return true;
  }

  override attackRobot(user: Mob) {
    if (this.adjacent(user)) this.showContents(user);
    return true;
  }

  /** show_contents(): user << browse(dat, "window=orebox") */
  showContents(user: Mob) {
    openUI(user, this);
  }
  uiTitle() {
    return "orebox";
  }
  uiCanUse(user: Mob) {
    return this.adjacent(user);
  }
  uiData() {
    let dat = "<b>The contents of the ore box reveal...</b><br>";
    const assembled = new Map<string, number>();
    for (const O of this.contents) if (isOre(O)) assembled.set(O.type, (assembled.get(O.type) ?? 0) + O.amount);
    for (const [type, n] of assembled) dat += `${e(String(resolvedVars(type).name ?? type))} - ${n}<br>`;
    dat += `<br><br>${topic("Empty box", { removeall: 1 })}`;
    return { html: dat };
  }

  /** dump_box_contents() */
  dumpBoxContents() {
    const drop = this.dropLocation();
    for (const O of [...this.contents]) {
      if (!isOre(O) || O.destroyed) continue;
      if (this.destroyed) break;
      O.forceMove(drop);
    }
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic" || !this.adjacent(user)) return false;
    if (params.removeall) {
      this.dumpBoxContents();
      user.toChat("<span class='notice'>You open the release hatch on the box..</span>");
    }
    return true;
  }

  /** deconstruct(): four planks, and the ore spills out */
  deconstructBy(_disassembled = true, user: Mob | null = null) {
    const WD = world.spawn<Item>("/obj/item/stack/sheet/mineral/wood", this.loc, { amount: 4 });
    if (user) addFingerprint(WD, user);
    this.dumpBoxContents();
    this.qdel();
  }
  override deconstruct(disassembled = true) {
    this.deconstructBy(disassembled, null);
  }

  /** onTransitZ(): its contents stay put */
  override onTransitZ() {}
}

// ---- mint.dm ----

/** /obj/machinery/mineral/mint: the coin press. Sheets in, a money bag of coins out; a coin takes a fifth of a sheet */
export class Mint extends MineralMachine implements UIHost {
  override type = "/obj/machinery/mineral/mint";
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];
  /** how many coins the machine made in it's last load */
  newCoins = 0;
  processing = false;
  /** which material will be used to make coins */
  chosen: Material | null = null;
  coinsToProduce = 10;
  readonly matContainer = new MaterialContainer(this, ["/datum/material/iron", "/datum/material/plasma", "/datum/material/silver", "/datum/material/gold", "/datum/material/uranium", "/datum/material/diamond", "/datum/material/bananium"], MINERAL_MATERIAL_AMOUNT * 50, false, ["/obj/item/stack"]);

  override initialize() {
    super.initialize();
    this.chosen = getMaterialRef("/datum/material/iron");
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.matContainer.attackBy(W, user)) return true;
    return super.attackBy(W, user, params);
  }

  override process() {
    const T = this.getTurf()?.getStep(this.inputDir);
    if (!T) return undefined;
    for (const O of [...T.contents]) if (O instanceof Stack && O.isType("/obj/item/stack/sheet")) this.matContainer.insertStack(O, O.amount);
    return undefined;
  }

  uiTitle() {
    return "mint";
  }
  uiData() {
    let dat = "<b>Coin Press</b><br>";
    for (const [M] of this.matContainer.materials) {
      const amount = this.matContainer.getMaterialAmount(M);
      if (!amount && this.chosen !== M) continue;
      dat += `<br><b>${e(M.name)} amount:</b> ${amount} cm<sup>3</sup> `;
      if (this.chosen === M) dat += "<b>Chosen</b>";
      else dat += topic("Choose", { choose: M.path });
    }
    const M = this.chosen;
    dat += `<br><br>Will produce ${this.coinsToProduce} ${e((M?.name ?? "").toLowerCase())} coins if enough materials are available.<br>`;
    for (const n of [-10, -5, -1, 1, 5, 10]) dat += `${topic(n > 0 ? `+${n}` : String(n), { chooseAmt: n })} `;
    dat += `<br><br>In total this machine produced <font color='green'><b>${this.newCoins}</b></font> coins.`;
    dat += `<br>${topic("Make coins", { makeCoins: 1 })}`;
    return { html: dat };
  }

  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (this.processing) {
      user.toChat("<span class='notice'>The machine is processing.</span>");
      return false;
    }
    if (params.choose !== undefined) {
      const newMaterial = getMaterialRef(String(params.choose));
      if (newMaterial) this.chosen = newMaterial;
    }
    if (params.chooseAmt !== undefined) this.coinsToProduce = Math.max(0, Math.min(1000, this.coinsToProduce + (Number(params.chooseAmt) || 0)));
    if (params.makeCoins) {
      void this.makeCoins();
      return true;
    }
    this.updateUsrDialog();
    return true;
  }

  /** The makeCoins Topic: one coin every half second while the material lasts */
  private async makeCoins() {
    const tempCoins = this.coinsToProduce;
    this.processing = true;
    this.iconState = "coinpress1";
    this.updateIcon();
    const coinMat = MINERAL_MATERIAL_AMOUNT * 0.2;
    const M = this.chosen;
    if (!M || !M.coinType) {
      this.updateUsrDialog();
      return;
    }
    while (this.coinsToProduce > 0 && this.matContainer.useAmountMat(coinMat, M)) {
      this.createCoins(M.coinType);
      this.coinsToProduce--;
      this.newCoins++;
      this.updateUsrDialog();
      await new Promise<void>((r) => this.addTimer(r, 500));
      if (this.destroyed) return;
    }
    this.iconState = "coinpress0";
    this.updateIcon();
    this.processing = false;
    this.coinsToProduce = tempCoins;
    this.updateUsrDialog();
  }

  /** create_coins(): into the money bag on the output side, a fresh one if there isn't one */
  createCoins(P: string) {
    const T = this.getTurf()?.getStep(this.outputDir);
    if (!T) return;
    const O = world.spawn<Item>(P, this);
    let M = T.contents.find((c) => c.isType("/obj/item/storage/bag/money")) as Item | undefined;
    if (!M) {
      M = world.spawn<Item>("/obj/item/storage/bag/money", this);
      this.unloadMineral(M);
    }
    O.forceMove(M);
  }
}

// ---- money_bag.dm ----

/** /obj/item/storage/bag/money: coins, cash and holochips, forty of them */
export class MoneyBag extends Storage {
  override type = "/obj/item/storage/bag/money";
  override initialize() {
    super.initialize();
    this.maxWClass = WEIGHT_CLASS_NORMAL;
    this.storageSlots = 40;
    this.maxCombinedWClass = 40;
    this.canHold = ["/obj/item/coin", "/obj/item/stack/spacecash", "/obj/item/holochip"];
  }
}

registerType("/obj/machinery/mineral", MineralMachine);
registerType("/obj/structure/ore_box", OreBox);
registerType("/obj/machinery/mineral/unloading_machine", UnloadingMachine);
registerType("/obj/machinery/mineral/stacking_machine", StackingMachine);
registerType("/obj/machinery/mineral/stacking_unit_console", StackingConsole);
registerType("/obj/machinery/mineral/processing_unit", ProcessingUnit);
registerType("/obj/machinery/mineral/processing_unit_console", ProcessingConsole);
registerType("/obj/machinery/mineral/mint", Mint);
registerType("/obj/item/storage/bag/money", MoneyBag);

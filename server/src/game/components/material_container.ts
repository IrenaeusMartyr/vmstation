// The material container component (datums/components/material_container.dm): the minerals a machine holds, as
// material datum -> amount, filled by hand with sheets and anything made of the materials it takes, and spent or
// dumped back out as sheets. The owner calls attackBy() where the original's COMSIG_PARENT_ATTACKBY would fire
import { HOLOGRAM_1, escapeHtml, type Atom } from "../../engine/atom";
import { ABSTRACT, NO_MAT_REDEMPTION, type Item } from "../../engine/item";
import { Intent, type Mob } from "../../engine/mob";
import { Stack, newStack } from "../items/items";
import { prompts } from "../input";
import { getMaterialRef, materialsByCategory, Material, MINERAL_MATERIAL_AMOUNT, MAX_STACK_SIZE } from "../materials";

/** A material, by datum or path, or a category ("rigid material") */
export type MaterialKey = Material | string;

export class MaterialContainer {
  totalAmount = 0;
  maxAmount: number;
  /** Map of material datum -> amount */
  materials = new Map<Material, number>();
  showOnExamine: boolean;
  disableAttackby: boolean;
  /** Only these types go in (null for anything) */
  allowedTypecache: readonly string[] | null;
  lastInsertedId: Material | null = null;
  /** Ask how many sheets to put in */
  preciseInsertion = false;
  precondition: ((user: Mob) => boolean) | null;
  afterInsert: ((typeInserted: string, idInserted: Material | null, amountInserted: number) => void) | null;

  constructor(
    public parent: Atom,
    matList: readonly string[],
    maxAmt = 0,
    showOnExamine = false,
    allowedTypes: readonly string[] | null = null,
    precondition: ((user: Mob) => boolean) | null = null,
    afterInsert: ((typeInserted: string, idInserted: Material | null, amountInserted: number) => void) | null = null,
    disableAttackby = false,
  ) {
    this.maxAmount = Math.max(0, maxAmt);
    this.showOnExamine = showOnExamine;
    this.disableAttackby = disableAttackby;
    this.allowedTypecache = allowedTypes;
    this.precondition = precondition;
    this.afterInsert = afterInsert;
    for (const mat of matList) {
      const M = getMaterialRef(mat);
      if (M) this.materials.set(M, 0);
    }
  }

  /** OnExamine() */
  examine(lines: string[]) {
    if (!this.showOnExamine) return;
    for (const [M, amt] of this.materials) if (amt) lines.push(`<span class='notice'>It has ${amt} units of ${M.name.toLowerCase()} stored.</span>`);
  }

  /** OnAttackBy(): true for COMPONENT_NO_AFTERATTACK */
  attackBy(I: Item, user: Mob): boolean {
    const tc = this.allowedTypecache;
    if (this.disableAttackby) return false;
    if (user.intent !== Intent.Help) return false;
    if (I.itemFlags & ABSTRACT) return false;
    const parentName = escapeHtml(this.parent.name);
    if (I.flags1 & HOLOGRAM_1 || I.itemFlags & NO_MAT_REDEMPTION || (tc && !tc.some((t) => I.isType(t)))) {
      user.toChat(`<span class='warning'>${parentName} won't accept ${escapeHtml(I.name)}!</span>`);
      return false;
    }
    if (this.precondition && !this.precondition(user)) return true;
    const materialAmount = this.getItemMaterialAmount(I);
    if (!materialAmount) {
      user.toChat(`<span class='warning'>${escapeHtml(I.name)} does not contain sufficient amounts of metal or glass to be accepted by ${parentName}.</span>`);
      return true;
    }
    if (!this.hasSpace(materialAmount)) {
      user.toChat(`<span class='warning'>${parentName} is full. Please remove metal or glass from ${parentName} in order to insert more.</span>`);
      return true;
    }
    void this.userInsert(I, user);
    return true;
  }

  /** user_insert(): from the user's hands */
  async userInsert(I: Item, user: Mob) {
    let requestedAmount: number | null = null;
    // differs from I when using TK
    const activeHeld = user.getActiveHeld();
    if (I instanceof Stack && this.preciseInsertion) {
      const currentParent = this.parent;
      requestedAmount = await prompts.num(user, `Inserting ${I.singularName}s`, "How much do you want to insert?");
      if (requestedAmount === null || requestedAmount <= 0) return;
      if (I.destroyed || user.destroyed || this.parent !== currentParent || !user.adjacent(currentParent) || user.incapacitated() || user.getActiveHeld() !== activeHeld) return;
    }
    if (I.loc === user && !user.unequip(I)) {
      user.toChat(`<span class='warning'>${escapeHtml(I.name)} is stuck to you and cannot be placed into ${escapeHtml(this.parent.name)}.</span>`);
      return;
    }
    const inserted = this.insertItem(I, 1, requestedAmount);
    if (inserted) {
      if (I instanceof Stack) {
        user.toChat(`<span class='notice'>You insert ${inserted} ${escapeHtml(I.singularName)}${inserted > 1 ? "s" : ""} into ${escapeHtml(this.parent.name)}.</span>`);
        if (!I.destroyed && I === activeHeld && !user.putInHands(I)) I.forceMove(user.getTurf());
      } else {
        user.toChat(`<span class='notice'>You insert a material total of ${inserted} into ${escapeHtml(this.parent.name)}.</span>`);
        I.qdel();
      }
      this.afterInsert?.(I.type, this.lastInsertedId, inserted);
    } else if (I === activeHeld) user.putInActiveHand(I);
  }

  /** insert_item(): the amount of material that went in */
  insertItem(I: Item | null, multiplier = 1, stackAmt: number | null = null): number {
    if (!I) return 0;
    if (I instanceof Stack) return this.insertStack(I, stackAmt, multiplier);
    multiplier = Math.ceil(multiplier * 100) / 100;
    const materialAmount = this.getItemMaterialAmount(I);
    if (!materialAmount || !this.hasSpace(materialAmount)) return 0;
    this.lastInsertedId = this.insertItemMaterials(I, multiplier);
    return materialAmount;
  }

  /** insert_item_materials(): the "primary" material is whichever last had more than none */
  insertItemMaterials(I: Item, multiplier = 1): Material | null {
    let primaryMat: Material | null = null;
    const maxMatValue = 0;
    for (const M of this.materials.keys()) {
      const amt = Number(I.materials?.[M.path] ?? 0);
      this.materials.set(M, this.materials.get(M)! + amt * multiplier);
      this.totalAmount += amt * multiplier;
      if (amt > maxMatValue) primaryMat = M;
    }
    return primaryMat;
  }

  /** insert_stack(): as many sheets as there's room for */
  insertStack(S: Stack, amt: number | null, multiplier = 1): number {
    if (amt === null) amt = S.amount;
    if (amt <= 0) return 0;
    if (amt > S.amount) amt = S.amount;
    const materialAmt = this.getItemMaterialAmount(S);
    if (!materialAmt) return 0;
    amt = Math.min(amt, Math.floor((this.maxAmount - this.totalAmount) / materialAmt));
    if (!amt) return 0;
    this.lastInsertedId = this.insertItemMaterials(S, amt * multiplier);
    S.use(amt);
    return amt;
  }

  /** insert_amount_mat(): without a material, every material gets the amount (but only the first counts to the total) */
  insertAmountMat(amt: number, mat: MaterialKey | null = null): number {
    const M = mat === null ? null : getMaterialRef(mat);
    if (amt > 0 && this.hasSpace(amt)) {
      const totalAmountSaved = this.totalAmount;
      if (M) this.materials.set(M, (this.materials.get(M) ?? 0) + amt);
      else
        for (const i of this.materials.keys()) {
          this.materials.set(i, this.materials.get(i)! + amt);
          this.totalAmount += amt;
        }
      return this.totalAmount - totalAmountSaved;
    }
    return 0;
  }

  /** use_amount_mat() */
  useAmountMat(amt: number, mat: MaterialKey): number {
    const M = getMaterialRef(mat);
    if (!M) return 0;
    const amount = this.materials.get(M) ?? 0;
    if (amount >= amt) {
      this.materials.set(M, amount - amt);
      this.totalAmount -= amt;
      return amt;
    }
    return 0;
  }

  /** transer_amt_to() */
  transferAmtTo(T: MaterialContainer | null, amt: number, mat: MaterialKey): number {
    const M = getMaterialRef(mat);
    if (amt === 0 || !T || !M) return 0;
    if (amt < 0) return T.transferAmtTo(this, -amt, M);
    const tr = Math.min(amt, this.materials.get(M) ?? 0, T.canInsertAmountMat(amt, M) ?? 0);
    if (tr) {
      this.useAmountMat(tr, M);
      T.insertAmountMat(tr, M);
      return tr;
    }
    return 0;
  }

  /** can_insert_amount_mat(): the amount, or as much as there's room for */
  canInsertAmountMat(amt: number, mat: MaterialKey | null): number | null {
    if (amt && mat) {
      if (this.totalAmount + amt <= this.maxAmount) return amt;
      return this.maxAmount - this.totalAmount;
    }
    return null;
  }

  /** use_materials(): all of them or none */
  useMaterials(mats: Map<MaterialKey, number> | null, multiplier = 1): number {
    if (!mats || !mats.size) return 0;
    const matsToRemove = new Map<Material, number>();
    for (const [x, n] of mats) {
      const reqMat = getMaterialRef(x);
      if (!reqMat || !this.materials.get(reqMat)) return 0;
      const amountRequired = n * multiplier;
      if (!(this.materials.get(reqMat)! >= amountRequired)) return 0;
      matsToRemove.set(reqMat, (matsToRemove.get(reqMat) ?? 0) + amountRequired);
    }
    let totalAmountSave = this.totalAmount;
    for (const [M, n] of matsToRemove) totalAmountSave -= this.useAmountMat(n, M);
    return totalAmountSave - this.totalAmount;
  }

  /** retrieve_sheets(): past a full stack, each stack takes the whole lot from the store */
  retrieveSheets(sheetAmt: number, M: Material, target: Atom | null = null): number {
    if (!M.sheetType) return 0;
    if (sheetAmt <= 0) return 0;
    target ??= this.parent.getTurf();
    if ((this.materials.get(M) ?? 0) < sheetAmt * MINERAL_MATERIAL_AMOUNT) sheetAmt = Math.floor((this.materials.get(M) ?? 0) / MINERAL_MATERIAL_AMOUNT);
    let count = 0;
    while (sheetAmt > MAX_STACK_SIZE) {
      newStack(M.sheetType, target, MAX_STACK_SIZE);
      count += MAX_STACK_SIZE;
      this.useAmountMat(sheetAmt * MINERAL_MATERIAL_AMOUNT, M);
      sheetAmt -= MAX_STACK_SIZE;
    }
    if (sheetAmt >= 1) {
      newStack(M.sheetType, target, sheetAmt);
      count += sheetAmt;
      this.useAmountMat(sheetAmt * MINERAL_MATERIAL_AMOUNT, M);
    }
    return count;
  }

  /** retrieve_all() */
  retrieveAll(target: Atom | null = null): number {
    let result = 0;
    for (const [M, amount] of this.materials) result += this.retrieveSheets(this.amountToSheet(amount), M, target);
    return result;
  }

  /** has_space() */
  hasSpace(amt = 0) {
    return this.totalAmount + amt <= this.maxAmount;
  }

  /** has_materials(): paths and datums are materials, anything else a category */
  hasMaterials(mats: Map<MaterialKey, number> | null, multiplier = 1): boolean {
    if (!mats || !mats.size) return false;
    for (const [x, n] of mats) {
      let reqMat: Material | null;
      if (x instanceof Material) reqMat = x;
      else if (x.startsWith("/")) reqMat = getMaterialRef(x);
      else {
        if (!this.hasEnoughOfCategory(x, n, multiplier)) return false;
        continue;
      }
      if (!reqMat || !this.hasEnoughOfMaterial(reqMat, n, multiplier)) return false;
    }
    return true;
  }

  /** get_categories() */
  getCategories(mats: Map<MaterialKey, number>): string[] {
    return [...mats.keys()].filter((x): x is string => typeof x === "string" && !x.startsWith("/"));
  }

  /** has_enough_of_material() */
  hasEnoughOfMaterial(reqMat: Material, amount: number, multiplier = 1) {
    const have = this.materials.get(reqMat) ?? 0;
    if (!have) return false;
    return have >= amount * multiplier;
  }

  /** has_enough_of_category(): any one material of it has the amount (the multiplier goes unused) */
  hasEnoughOfCategory(category: string, amount: number, _multiplier = 1) {
    for (const M of materialsByCategory(category)) if ((this.materials.get(M) ?? 0) >= amount) return true;
    return false;
  }

  /** amount2sheet() */
  amountToSheet(amt: number) {
    if (amt >= MINERAL_MATERIAL_AMOUNT) return Math.floor(amt / MINERAL_MATERIAL_AMOUNT);
    return 0;
  }
  /** sheet2amount() */
  sheetToAmount(sheetAmt: number) {
    if (sheetAmt > 0) return sheetAmt * MINERAL_MATERIAL_AMOUNT;
    return 0;
  }

  /** get_item_material_amount(): only the materials this container takes count */
  getItemMaterialAmount(I: Atom): number {
    const mats = (I as Item).materials;
    if (!I.isType("/obj/item")) return 0;
    let materialAmount = 0;
    for (const M of this.materials.keys()) materialAmount += Number(mats?.[M.path] ?? 0);
    return materialAmount;
  }

  /** get_material_amount() */
  getMaterialAmount(mat: MaterialKey): number {
    const M = getMaterialRef(mat);
    return M ? (this.materials.get(M) ?? 0) : 0;
  }
}

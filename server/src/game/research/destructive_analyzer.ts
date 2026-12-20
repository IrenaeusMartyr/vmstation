// research/destructive_analyzer.dm: learn science by destroying things. Items go in by hand (not on harm intent)
// once it's linked to a console, and the console destroys them: either to boost (or reveal) a node the item is listed
// against, or for the points the item is worth, once per type, and for material reclamation. Whatever it's made of
// goes into the console's linked protolathe's storage, more with better parts. Anything living inside dies with it
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { componentParts } from "../machinery/construction";
import { SSblackbox, FeedbackType } from "../blackbox";
import { prompts } from "../input";
import { Intent } from "../../engine/mob";
import { RndMachine } from "./rdmachines";
import type { Production } from "./production";
import { type PointList, RESEARCH_MATERIAL_RECLAMATION_ID, SSresearch, techwebItemPointCheck, type Techweb } from "./techweb";

/** The console, as the analyzer sees it */
interface AnalyzerConsole {
  destroyed?: boolean;
  linkedLathe: RndMachine | null;
  storedResearch: Techweb;
  updateUsrDialog(): void;
}

export class DestructiveAnalyzer extends RndMachine {
  override type = "/obj/machinery/rnd/destructive_analyzer";
  deconMod = 0;

  private get console() {
    return this.linkedConsole as (RndMachine["linkedConsole"] & AnalyzerConsole) | null;
  }

  refreshParts() {
    let T = 0;
    for (const S of componentParts(this)) if (S.isType("/obj/item/stock_parts")) T += Number((S as Item & { rating?: number }).rating ?? 1);
    this.deconMod = T;
  }

  override disconnectConsole() {
    if (this.linkedConsole) this.linkedConsole.linkedDestroy = null;
    super.disconnectConsole();
  }

  override insertItem(O: Item, user: Mob) {
    if (user.intent === Intent.Harm) return false;
    if (!this.isInsertionReady(user)) return true;
    if (!user.transferItemTo(O, this)) {
      user.toChat(`<span class='warning'>The ${e(O.name)} is stuck to your hand, you cannot put it in the ${e(this.name)}!</span>`);
      return true;
    }
    this.busy = true;
    this.loadedItem = O;
    user.toChat(`<span class='notice'>You add the ${e(O.name)} to the ${e(this.name)}!</span>`);
    this.flick("d_analyzer_la");
    this.addTimer(() => this.finishLoading(), 1000);
    this.linkedConsole?.updateUsrDialog();
    return true;
  }

  /** finish_loading() */
  finishLoading() {
    this.updateIcon();
    this.resetBusy();
  }

  override updateIconState() {
    this.iconState = this.loadedItem ? "d_analyzer_l" : "d_analyzer";
  }

  /** reclaim_materials_from(): sends salvaged materials to a linked protolathe, if any */
  reclaimMaterialsFrom(thing: Item) {
    let total = 0;
    const lathe = this.console?.linkedLathe as Production | null | undefined;
    const storage = lathe?.remoteMats.matContainer;
    if (storage) {
      for (const [material, n] of Object.entries(thing.materials ?? {})) {
        const amount = Number(n);
        const canInsert = Math.min(storage.maxAmount - storage.totalAmount, Math.max(amount * (this.deconMod / 10), amount));
        storage.insertAmountMat(canInsert, material);
        total += canInsert;
      }
      if (total) lathe!.remoteMats.siloLog(this, "reclaimed", 1, thing.name, thing.materials ?? {});
    }
    return total;
  }

  /** destroy_item() */
  destroyItem(thing: Item, innermode = false): boolean {
    const C = this.console;
    if (thing.destroyed || this.destroyed || !C || C.destroyed) return false;
    if (!innermode) {
      this.flick("d_analyzer_process");
      this.busy = true;
      this.addTimer(() => this.resetBusy(), 2400);
      this.usePowerOnce(250);
      if (thing === this.loadedItem) this.loadedItem = null;
      // GetDeconstructableContents(): everything inside it
      for (const innerthing of thing.getAllContents()) if (innerthing !== thing && innerthing instanceof Item) this.destroyItem(innerthing, true);
    }
    this.reclaimMaterialsFrom(thing);
    for (const M of [...thing.contents]) if (M instanceof Mob) M.death();
    if (thing.isType("/obj/item/stack/sheet")) {
      const S = thing as Item & { amount: number };
      if (S.amount > 1 && !innermode) {
        S.amount--;
        this.loadedItem = S;
      } else S.qdel();
    } else thing.qdel();
    if (!innermode) this.updateIcon();
    return true;
  }

  /** user_try_decon_id() */
  async userTryDeconId(id: string | null, user: Mob) {
    const C = this.console;
    const loaded = this.loadedItem;
    if (!loaded || !C) return false;
    if (id && id !== RESEARCH_MATERIAL_RECLAMATION_ID) {
      const TN = SSresearch.techwebNodes.get(id);
      if (!TN) return false;
      const dpath = loaded.type;
      const worths = TN.boostItemPaths.get(dpath) ?? null;
      const differences: PointList = {};
      const alreadyBoosted = C.storedResearch.boostedNodes.get(TN.id!);
      for (const [i, w] of Object.entries(worths ?? {})) {
        const used = alreadyBoosted ? (alreadyBoosted[i] ?? 0) : 0;
        const value = Math.min(w, TN.researchCosts[i] ?? 0) - used;
        if (value > 0) differences[i] = value;
      }
      const worthCount = Object.keys(worths ?? {}).length;
      if (worthCount && !Object.keys(differences).length) return false;
      const choice = await prompts.choose(user, `Are you sure you want to destroy ${loaded.name} to ${!worthCount ? `reveal ${TN.displayName}` : `boost ${TN.displayName} by ${JSON.stringify(differences)} points`}?`, ["Proceed", "Cancel"]);
      if (choice === "Cancel" || choice === null) return false;
      if (loaded.destroyed || C.destroyed || !user.adjacent(this.linkedConsole as never) || this.destroyed) return false;
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "item_deconstructed", 1, [TN.id!, loaded.type]);
      if (this.destroyItem(loaded)) C.storedResearch.boostWithPath(SSresearch.techwebNodeById(TN.id!), dpath);
    } else {
      let pointValue = techwebItemPointCheck(loaded.type);
      if (C.storedResearch.deconstructedItems.get(loaded.type)) pointValue = {};
      let userModeString = "";
      if (pointValue && Object.keys(pointValue).length) userModeString = ` for ${JSON.stringify(pointValue)} points`;
      else if (Object.keys(loaded.materials ?? {}).length) userModeString = " for material reclamation";
      const choice = await prompts.choose(user, `Are you sure you want to destroy ${loaded.name}${userModeString}?`, ["Proceed", "Cancel"]);
      if (choice === "Cancel" || choice === null) return false;
      if (loaded.destroyed || C.destroyed || !user.adjacent(this.linkedConsole as never) || this.destroyed) return false;
      const loadedType = loaded.type;
      if (this.destroyItem(loaded)) {
        if (pointValue) C.storedResearch.addPointList(pointValue);
        C.storedResearch.deconstructedItems.set(loadedType, pointValue);
      }
    }
    return true;
  }

  /** unload_item() */
  unloadItem() {
    if (!this.loadedItem) return false;
    this.loadedItem.forceMove(this.getTurf());
    this.loadedItem = null;
    this.updateIcon();
    return true;
  }
}

registerType("/obj/machinery/rnd/destructive_analyzer", DestructiveAnalyzer);

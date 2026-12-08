// The washing machine. Stuff clothes in, maybe a crayon for colour, close it, alt-click, wait. Comes out dyed.
// Put a corgi in and... well. Ported from machinery/washing_machine.dm
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { subtypesOf, initial } from "../../engine/typetree";
import { Machinery } from "./machinery";
import { Living } from "../mobs/living";
import { Intent } from "../../engine/mob";

const COLOR_SOURCES = ["/obj/item/toy/crayon", "/obj/item/stamp", "/obj/item/reagent_containers/food/snacks/grown/rainbow_flower", "/obj/item/stack/ore/bluespace_crystal"];
/** Original jumpsuit_wash & friends: these come in colour variants, so a dye swaps the whole item over */
const DYE_FAMILIES = ["/obj/item/clothing/under/color", "/obj/item/clothing/under/rank", "/obj/item/clothing/gloves/color", "/obj/item/clothing/shoes/sneakers", "/obj/item/bedsheet", "/obj/item/storage/belt/fannypack"];

export class WashingMachine extends Machinery {
  override type = "/obj/machinery/washing_machine";
  stateOpen = false;
  busy = false;
  bloodyMess = false;
  colorSource: Item | null = null;
  maxWashCapacity = 5;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    const full = this.contents.length ? 1 : 0;
    const open = this.stateOpen ? 1 : 0;
    this.iconState = this.busy ? `wm_running_${this.bloodyMess ? 1 : 0}` : this.bloodyMess ? `wm_${open}_blood` : `wm_${open}_${full}`;
  }
  override buildOverlays(): Overlay[] {
    return this.panelOpen ? [{ icon: this.icon, state: "wm_panel" }] : [];
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-click it to start a wash cycle.</span>");
    return l;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated() || this.busy) return true;
    if (this.stateOpen) return user.toChat("<span class='notice'>Close the door first</span>"), true;
    if (this.bloodyMess) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be cleaned up first.</span>`), true;
    this.busy = true;
    this.updateIcon();
    this.addTimer(() => this.washCycle(), 200);
    return true;
  }
  washCycle() {
    const dye = this.colorSource;
    const dyeColor = dye ? (initial<string>(dye.type, "itemColor") ?? null) : null;
    const tint = dye ? (dye.color ?? initial<string>(dye.type, "paintColor") ?? null) : null;
    for (const c of [...this.contents]) {
      if (c === dye) continue;
      if (c.isType("/mob/living/simple_animal/pet/dog/corgi")) {
        // The original made a bloody mess and an ian costume
        this.bloodyMess = true;
        (c as Living).gib?.();
        continue;
      }
      if (!(c instanceof Item) || !dye) continue;
      const fam = DYE_FAMILIES.find((f) => c.isType(f));
      if (fam && dyeColor) {
        const match = subtypesOf(fam).find((t) => initial<string>(t, "itemColor") === dyeColor);
        if (match) {
          c.iconState = String(initial(match, "iconState") ?? c.iconState);
          c.name = String(initial(match, "name") ?? c.name);
          (c as Item & { itemColor?: string }).itemColor = dyeColor;
          c.desc = "The colors are a bit dodgy.";
          c.updateIcon();
          continue;
        }
      }
      if ((c.isType("/obj/item/clothing/neck/scarf") || c.isType("/obj/item/clothing/head/beanie")) && tint) {
        c.color = tint;
        c.name = `dyed ${c.isType("/obj/item/clothing/neck/scarf") ? "scarf" : "beanie"}`;
        c.desc = "The colors are a bit dodgy.";
      }
    }
    dye?.qdel();
    this.colorSource = null;
    this.busy = false;
    this.updateIcon();
  }
  openMachine() {
    this.stateOpen = true;
    const t = this.getTurf();
    for (const c of [...this.contents]) if (c instanceof Movable) c.forceMove(t);
    this.colorSource = null;
    this.updateIcon();
  }
  relaymove(user: Mob) {
    if (!this.busy) this.openMachine();
    void user;
  }
  override attackBy(item: Item, user: Mob) {
    if (user.intent === Intent.Harm || item.isTool("screwdriver") || item.isTool("wrench")) return super.attackBy(item, user);
    if (!this.stateOpen) return user.toChat("<span class='warning'>Open the door first!</span>"), true;
    if (this.bloodyMess) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} must be cleaned up first.</span>`), true;
    if (this.contents.length >= this.maxWashCapacity) return user.toChat("<span class='warning'>The washing machine is full!</span>"), true;
    if (!user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${escapeHtml(item.name)} is stuck to your hand, you cannot put it in the washing machine!</span>`), true;
    if (COLOR_SOURCES.some((p) => item.isType(p))) this.colorSource = item;
    this.updateIcon();
    return true;
  }
  override attackHand(user: Mob) {
    if (this.busy) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} is busy.</span>`), true;
    const pulled = user.pulling;
    if (pulled instanceof Living && user.intent === Intent.Grab && this.stateOpen) {
      if (pulled.isType("/mob/living/simple_animal/pet/dog/corgi")) {
        pulled.forceMove(this);
        this.updateIcon();
      }
      return true;
    }
    if (!this.stateOpen) this.openMachine();
    else {
      this.stateOpen = false;
      this.updateIcon();
    }
    return true;
  }
  /** Soap it clean (the original cleaned it with any cleaning act) */
  cleanUp() {
    if (!this.busy) {
      this.bloodyMess = false;
      this.updateIcon();
    }
  }
}

registerType("/obj/machinery/washing_machine", WashingMachine);

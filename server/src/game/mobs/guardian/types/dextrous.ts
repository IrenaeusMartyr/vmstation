// Dextrous (guardian/types/dextrous.dm): hands, and an item kept inside itself
import type { HudPacket, HudSlot } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../../../engine/atom";
import type { Mob } from "../../../../engine/mob";
import { whileEquipping, ABOVE_HUD_LAYER } from "../../../../engine/mob";
import { Item, ABSTRACT } from "../../../../engine/item";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { aAn } from "../../../util";
import { Guardian, GuardianButton, getDist } from "../guardian";

/** SLOT_GENERC_DEXTROUS_STORAGE */
const DEXTROUS_STORAGE = "internal_storage";

/** /mob/living/simple_animal/hostile/guardian/dextrous */
class DextrousGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/dextrous";
  /** what we're storing within ourself */
  internalStorage: Item | null = null;

  override death(gibbed = false) {
    super.death(gibbed);
    if (this.internalStorage) this.dropItemToGround(this.internalStorage);
  }

  override examine(user: Mob): string[] {
    if (!this.dextrous) return super.examine(user);
    const out = [`<span class='info'>*---------*\nThis is ${aAn(this.name)}!\n${e(this.desc ?? "")}`];
    this.held.forEach((I, i) => {
      if (I && !(I.itemFlags & ABSTRACT)) out.push(`It has ${aAn(I.name)} in its ${i === 0 ? "left hand" : "right hand"}.`);
    });
    if (this.internalStorage && !(this.internalStorage.itemFlags & ABSTRACT)) out.push(`It is holding ${aAn(this.internalStorage.name)} in its internal storage.`);
    out.push("*---------*</span>");
    return out;
  }

  /** Recall(): lose items, then return */
  override recall(forced = false): boolean {
    if (!this.summoner || this.loc === this.summoner || (this.cooldown > world.time && !forced)) return false;
    this.dropAllHeld();
    return super.recall(forced);
  }

  override snapback() {
    if (this.summoner && !(getDist(this.summoner.getTurf(), this.getTurf()) <= this.range)) {
      this.dropAllHeld();
      super.snapback(); // lose items, then return
    }
  }

  // ---- slot handling for internal storage ----

  override getSlot(slot: string): Item | null {
    if (slot === "l_hand") return this.held[0];
    if (slot === "r_hand") return this.held[1];
    if (slot === DEXTROUS_STORAGE) return this.internalStorage;
    return null;
  }

  slotOf(item: Item): string | null {
    const hi = this.held.indexOf(item);
    if (hi >= 0) return this.handSlotName(hi);
    if (item === this.internalStorage) return DEXTROUS_STORAGE;
    return null;
  }

  override isEquipped(thing: Atom): boolean {
    return thing instanceof Item && this.slotOf(thing) !== null;
  }

  /** can_equip(): anything at all in the storage; any other slot falls through to nothing */
  override canEquip(_item: Item, slot: string): boolean {
    if (slot === DEXTROUS_STORAGE) return !this.internalStorage;
    return false;
  }

  /** equip_to_slot() */
  override equipToSlot(item: Item, slot: string, force = false): boolean {
    if (!slot || (!force && !this.canEquip(item, slot))) return false;
    const index = this.held.indexOf(item);
    if (index >= 0) {
      this.held[index] = null;
      this.updateInhands();
    }
    if (item.pulledBy) item.pulledBy.stopPulling();
    item.forceMove(this);
    whileEquipping(item, () => item.equipped(this, slot));
    item.layer = ABOVE_HUD_LAYER;
    if (slot === DEXTROUS_STORAGE) this.internalStorage = item;
    else this.toChat("<span class='danger'>You are trying to equip this item to an unsupported inventory slot. Report this to a coder!</span>");
    world.events.emit("itemEquipped", item, this, slot);
    this.updateHud();
    return true;
  }

  /** doUnEquip() */
  override unequip(item: Item, silent = false): string | null {
    const hand = super.unequip(item, silent);
    if (hand) return hand;
    if (!item || item !== this.internalStorage) return null;
    this.internalStorage = null;
    if (!silent) item.dropped(this);
    world.events.emit("itemUnequipped", item, this);
    this.updateHud();
    return DEXTROUS_STORAGE;
  }

  /** dropItemToGround() for the storage */
  override dropItemToGround(item: Item): boolean {
    this.unequip(item, true);
    const T = this.getTurf();
    if (T) item.forceMove(T);
    item.resetLayer();
    item.dropped(this);
    return true;
  }

  override getBackSlot(): string {
    return DEXTROUS_STORAGE;
  }

  override getBeltSlot(): string {
    return DEXTROUS_STORAGE;
  }

  /** datum/hud/dextrous/guardian */
  override hudData(): HudPacket {
    const slots: HudSlot[] = [
      { slot: "l_hand", item: this.held[0]?.hudItem() },
      { slot: "r_hand", item: this.held[1]?.hudItem() },
      { slot: DEXTROUS_STORAGE, item: this.internalStorage?.hudItem(), loc: "CENTER-4:12,SOUTH:5" }, // ui_id
    ];
    return {
      kind: "dextrous",
      slots,
      activeHand: this.activeHand === 0 ? "l" : "r",
      intent: this.intent,
      pulling: !!this.pulling,
      zone: this.zoneSelected,
      screenObjs: [
        this.button(GuardianButton.Communicate, "CENTER-5:10,SOUTH:5"), // ui_sstore1
        this.healthsScreen(),
        this.button(GuardianButton.Manifest, "CENTER-3:14,SOUTH:5"), // ui_belt
        this.button(GuardianButton.Recall, "CENTER-2:14,SOUTH:5"), // ui_back
        this.button(GuardianButton.ToggleMode, "CENTER+2:20,SOUTH:5"), // ui_storage2
        this.button(GuardianButton.ToggleLight, "WEST:6,SOUTH:5"), // ui_inventory
      ],
      actions: this.actionButtons(),
      alerts: this.thrownAlerts(),
    };
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/dextrous", DextrousGuardian);

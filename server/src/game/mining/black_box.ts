// The black box (megafauna/colossus.dm): an indestructible crystal from the colossus' anomalous crystal room that
// stores anything, keeps what it held at the end of a round for the next, and refuses anything taken back out of it
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { readNpcSave, writeNpcSave } from "../npc_saves";
import { SmartFridge } from "../machinery/station";

const e = escapeHtml;
const SAVE = "Blackbox";

/** The one black box in the world */
let current: BlackBox | null = null;

/** /obj/machinery/smartfridge/black_box */
export class BlackBox extends SmartFridge {
  override type = "/obj/machinery/smartfridge/black_box";
  /** exchange_parts(): no parts to exchange */
  override exchangeParts(): boolean {
    return false;
  }
  override maxNOfItems = Infinity;
  memorySaved = false;
  /** The item types it held last round */
  storedItems: string[] = [];
  /** The items it started the round with: taken out, they can't go back in */
  private readonly blacklist = new Set<Item>();

  override initialize() {
    super.initialize();
    this.maxNOfItems = Infinity;
    if (current && current !== this && !current.destroyed) {
      this.qdel(true);
      return;
    }
    current = this;
    this.readMemory();
  }

  override updateIcon() {}

  /** accept_check(): any item, except what came out of it */
  override acceptCheck(O: Item): boolean {
    if (!(O instanceof Item)) return false;
    if (this.blacklist.has(O)) {
      this.visibleMessage(`<span class='boldwarning'>${e(this.name)} ripples as it rejects ${e(O.name)}. The device will not accept items that have been removed from it.</span>`);
      return false;
    }
    return true;
  }

  /** No taking it apart: screwdrivers, crowbars and part exchanges do nothing to it, so they're stored like anything else */
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver") || item.isTool("crowbar")) {
      if (this.contents.length >= this.maxNOfItems) return user.toChat(`<span class='warning'>${e(this.name)} is full!</span>`), true;
      if (this.acceptCheck(item)) {
        this.load(item, user);
        user.visibleMessage(`${e(user.name)} has added ${e(item.name)} to ${e(this.name)}.`, `<span class='notice'>You add ${e(item.name)} to ${e(this.name)}.</span>`);
        this.loaded();
      }
      return true;
    }
    return super.attackBy(item, user);
  }

  /** WriteMemory(): the types of everything inside */
  writeMemory() {
    this.storedItems = this.contents.filter((O) => O.isType("/obj")).map((O) => O.type);
    writeNpcSave(SAVE, { data: this.storedItems });
  }

  /** ReadMemory(): last round's items back inside */
  readMemory() {
    const data = readNpcSave(SAVE)?.data;
    this.storedItems = Array.isArray(data) ? data.filter((t): t is string => typeof t === "string") : [];
    for (const item of this.storedItems) this.createItem(item);
  }

  /** create_item(): on its own, for types that no longer exist */
  createItem(itemType: string) {
    if (!typeExists(itemType)) return;
    const O = world.spawn(itemType, this);
    if (O instanceof Item) this.blacklist.add(O);
  }

  /** Destroy(): only by force, taking everything inside with it */
  override qdel(force = false) {
    if (!force) return;
    for (const thing of [...this.contents]) thing.qdel();
    if (current === this) current = null;
    super.qdel();
  }
}

// process(): at the end of the round it remembers what it holds
world.events.on("roundEnd", () => {
  if (current && !current.destroyed && !current.memorySaved) {
    current.writeMemory();
    current.memorySaved = true;
  }
});

registerType("/obj/machinery/smartfridge/black_box", BlackBox);

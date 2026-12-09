// Candles (game/objects/items/candle.dm): lit by anything with an ignition effect or by fire, burning down a thousand
// ticks of wax through three sizes to a stub of trash, an open flame the whole time; snuffed in hand or by water.
// Infinite candles start lit and never burn down
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { hotspotExpose } from "../atmos/air";

const CANDLE_LUMINOSITY = 2;

/** /obj/item/candle */
export class Candle extends Item {
  override type = "/obj/item/candle";
  wax = 1000;
  lit = false;
  infinite = false;
  startLit = false;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/candle/infinite")) {
      this.infinite = true;
      this.startLit = true;
    }
    if (this.startLit) this.light(null, null);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override updateIconState() {
    this.iconState = `candle${this.wax > 400 ? (this.wax > 750 ? 1 : 2) : 3}${this.lit ? "_lit" : ""}`;
  }

  override attackBy(item: Item, user: Mob) {
    const msg = item.ignitionEffect(this, user);
    if (!msg) return super.attackBy(item, user);
    this.light(msg, user);
    return true;
  }

  override fireAct(temp: number, volume: number) {
    // honk
    if (!this.lit) this.light(null, null);
    super.fireAct(temp, volume);
  }

  override isHot(): number {
    return this.lit ? this.heat : 0;
  }

  /** light(): the message goes out from whoever lit it (usr) */
  light(showMessage: string | null, user: Mob | null) {
    if (this.lit) return;
    this.lit = true;
    if (showMessage) user?.visibleMessage(showMessage);
    this.lightRange = CANDLE_LUMINOSITY;
    SSobj.processing.add(this);
    this.updateIcon();
  }

  /** put_out_candle() */
  putOutCandle(): boolean {
    if (!this.lit) return false;
    this.lit = false;
    this.updateIcon();
    this.lightRange = 0;
    return true;
  }

  override extinguish() {
    this.putOutCandle();
    super.extinguish();
  }

  process() {
    if (!this.lit) return PROCESS_KILL;
    if (!this.infinite) this.wax--;
    if (!this.wax) {
      world.spawn("/obj/item/trash/candle", this.loc);
      this.qdel();
      return PROCESS_KILL;
    }
    this.updateIcon();
    const T = this.getTurf();
    if (T) hotspotExpose(T, 700, 5);
    return undefined;
  }

  override attackSelf(user: Mob) {
    if (this.putOutCandle()) user.visibleMessage(`<span class='notice'>${e(user.name)} snuffs ${e(this.name)}.</span>`);
  }
}

registerType("/obj/item/candle", Candle);

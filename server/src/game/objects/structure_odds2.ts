// The infinite closet (it keeps making more of whatever was first inside), fluff structures (a wrench breaks them
// down for scrap), and the ethereal disco ball (and its portable deployer). From crates_lockers/closets/infinite.dm,
// structures/fluff.dm and items/etherealdiscoball.dm.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure, Closet } from "./structures";
import { SSobj } from "../../controllers/subsystems";

export class InfiniteCloset extends Closet {
  override type = "/obj/structure/closet/infinite";
  replicatingType: string | null = null;
  stopReplicatingAt = 4;
  /** deciseconds; 0 never closes on its own */
  autoCloseTime = 150;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  process() {
    if (this.destroyed) return SSobj.processing.delete(this);
    if (!this.replicatingType) {
      if (!this.contents.length) return;
      this.replicatingType = this.contents[0].type;
    }
    if (this.replicatingType && !this.opened && this.contents.length < this.stopReplicatingAt) world.spawn(this.replicatingType, this);
  }
  override open(user: Mob | null) {
    const r = super.open(user);
    if (r && this.autoCloseTime) {
      if (this.closeTimer) clearTimeout(this.closeTimer);
      this.closeTimer = this.addTimer(() => {
        if (this.close(null)) this.visibleMessage(`<span class='notice'>${e(this.name)} closes on its own.</span>`);
      }, this.autoCloseTime) as ReturnType<typeof setTimeout>;
    }
    return r;
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

export class Fluff extends Structure {
  override type = "/obj/structure/fluff";
  deconstructible = true;
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.deconstructible) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts disassembling ${e(this.name)}...</span>`, `<span class='notice'>You start disassembling ${e(this.name)}...</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      if (await item.useTool(this, user, 50)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} disassembles ${e(this.name)}!</span>`, `<span class='notice'>You break down ${e(this.name)} into scrap metal.</span>`);
        world.playSound(user, "sound/items/deconstruct.ogg", 50, true);
        world.spawn("/obj/item/stack/sheet/metal", this.getTurf());
        this.qdel();
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  /** the bus driver's seat honks */
  override attackHand(user: Mob) {
    if (this.isType("/obj/structure/fluff/bus/passable/seat/driver")) {
      this.playSound("sound/items/carhorn.ogg", 50, true);
      return true;
    }
    return super.attackHand(user);
  }
}

export class EtherealBall extends Structure {
  override type = "/obj/structure/etherealball";
  turnedOn = false;
  currentColor = "#ffffff";
  range = 7;
  power = 3;
  private timer: ReturnType<typeof setTimeout> | null = null;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `ethdisco_head_${this.turnedOn ? 1 : 0}`;
  }
  override buildOverlays(): Overlay[] {
    // the base doesn't take the ball's colour
    return [{ icon: this.icon, state: "ethdisco_base", color: "#ffffff" }];
  }
  override attackHand(user: Mob) {
    if (this.turnedOn) {
      this.turnOff();
      user.toChat("<span class='notice'>You turn the disco ball off!</span>");
    } else {
      this.turnOn();
      user.toChat("<span class='notice'>You turn the disco ball on!</span>");
    }
    return true;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "lock" : "unlock"} the disco ball.</span>`);
    return true;
  }
  turnOn() {
    this.turnedOn = true;
    this.discoFever();
  }
  turnOff() {
    this.turnedOn = false;
    this.lightRange = 0;
    this.color = null;
    this.updateIcon();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  /** DiscoFever(): a new colour every half second */
  discoFever() {
    this.currentColor = `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0")}`;
    this.lightRange = this.range;
    this.lightPower = this.power;
    this.lightColor = this.currentColor;
    this.color = this.currentColor;
    this.updateIcon();
    this.timer = this.addTimer(() => this.discoFever(), 5) as ReturnType<typeof setTimeout>;
  }
}
export class EtherealBallDeployer extends Item {
  override type = "/obj/item/etherealballdeployer";
  override attackSelf(user: Mob) {
    user.toChat("<span class='notice'>You deploy the Ethereal Disco Ball.</span>");
    world.spawn("/obj/structure/etherealball", user.getTurf());
    this.qdel();
  }
}

registerType("/obj/structure/closet/infinite", InfiniteCloset);
registerType("/obj/structure/fluff", Fluff);
registerType("/obj/structure/etherealball", EtherealBall);
registerType("/obj/item/etherealballdeployer", EtherealBallDeployer);

// Fluff structures (a wrench breaks them down for scrap), and the ethereal disco ball (and its portable deployer).
// From structures/fluff.dm and items/etherealdiscoball.dm.
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "./structures";

export class Fluff extends Structure {
  override type = "/obj/structure/fluff";
  deconstructible = true;
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.deconstructible) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} starts disassembling ${e(this.name)}...</span>`, `<span class='notice'>You start disassembling ${e(this.name)}...</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      if (await item.useTool(this, user, 5000)) {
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

/** /obj/structure/fluff/iced_abductor: broken open, someone is still in there */
export class IcedAbductor extends Fluff {
  override type = "/obj/structure/fluff/iced_abductor";
  override destroy() {
    world.spawn("/obj/effect/mob_spawn/human/abductor", this.getTurf());
    super.destroy();
  }
}

export class EtherealBall extends Structure {
  override type = "/obj/structure/etherealball";
  turnedOn = false;
  currentColor = "#ffffff";
  range = 7;
  power = 3;
  private timer: TimerId | null = null;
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
    deltimer(this.timer);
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
    this.timer = this.addTimer(() => this.discoFever(), 500, TimerFlag.Stoppable);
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

registerType("/obj/structure/fluff", Fluff);
registerType("/obj/structure/fluff/iced_abductor", IcedAbductor);
registerType("/obj/structure/etherealball", EtherealBall);
registerType("/obj/item/etherealballdeployer", EtherealBallDeployer);

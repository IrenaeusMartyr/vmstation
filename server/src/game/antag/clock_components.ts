// clock_items/clock_components.dm: the components clockwork structures leave behind, which a servant can crush for
// power, and the shards of replicant alloy a replica fabricator takes.
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Observer } from "../mobs/observer";
import { mindOf } from "../mind";
import { pick, prob, pTheir, rand } from "../util";
import { ClockworkItem } from "./clock_slab";
import { adjustClockworkPower, componentSpan, isServant, POWER_WALL_TOTAL, text2ratvar } from "./clockcult";
import { isCultist } from "./cult";

const e = escapeHtml;
const servantEyes = (user: Mob) => isServant(user) || user instanceof Observer;

class ClockworkComponent extends ClockworkItem {
  override type = "/obj/item/clockwork/component";
  componentId = "";
  /** What Nar'Sian cultists and the chaplain are shown when they pick it up */
  cultistMessage = "";
  /** What servants may be shown when they pick it up, and whether each is put into Ratvarian */
  servantOfRatvarMessages: Record<string, boolean> = {};
  messageSpan = "heavy_brass";
  override examine(user: Mob) {
    const out = super.examine(user);
    if (servantEyes(user)) out.push(`<span class='${componentSpan(this.componentId)}'>You can activate this in your hand to break it down for power.</span>`);
    return out;
  }
  override attackSelf(user: Mob) {
    if (!isServant(user)) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} crushes ${e(this.name)} in ${pTheir(user)} hand!</span>`, `<span class='alloy'>You crush ${e(this.name)}, capturing its escaping energy for use as power.</span>`);
    user.playSound("sound/effects/pop_expl.ogg", 50, true);
    adjustClockworkPower(POWER_WALL_TOTAL);
    this.qdel();
  }
  override pickup(user: Mob) {
    super.pickup(user);
    const holy = !!user.mind && mindOf(user).isHoly;
    if (isCultist(user) || holy) user.toChat(`<span class='${this.messageSpan}'>${this.cultistMessage}</span>`);
    if (holy) {
      user.toChat(`<span class='boldannounce'>The power of your faith melts away ${e(this.name)}!</span>`);
      const slag = world.spawn<ClockworkItem>("/obj/item/stack/ore/slag", user.getTurf());
      // It is still on its way into the hand
      this.addTimer(() => {
        this.qdel();
        user.putInHands(slag);
      }, 0);
      return;
    }
    if (isServant(user) && prob(20)) {
      const message = pick(Object.keys(this.servantOfRatvarMessages));
      user.toChat(`<span class='${this.messageSpan}'>${this.servantOfRatvarMessages[message] ? text2ratvar(message) : message}</span>`);
    }
  }
}

class AlloyShards extends ClockworkItem {
  override type = "/obj/item/clockwork/alloy_shards";
  /** One shard, in a random one of randomspritemax sprites and somewhere within spriteShift pixels */
  randomsinglesprite = false;
  randomspritemax = 2;
  spriteShift = 9;
  override initialize() {
    super.initialize();
    if (!this.randomsinglesprite) return;
    this.replaceNameDesc();
    this.iconState = `${this.iconState}${rand(1, this.randomspritemax)}`;
    this.pixelX = rand(-this.spriteShift, this.spriteShift);
    this.pixelY = rand(-this.spriteShift, this.spriteShift);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (servantEyes(user)) out.push("<span class='brass'>Can be consumed by a replica fabricator as a source of power.</span>");
    return out;
  }
  protected replaceNameDesc() {
    this.name = "replicant alloy shard";
    this.desc = "A broken shard of some oddly malleable metal. It occasionally moves and seems to glow.";
    this.clockworkDesc = "A broken shard of replicant alloy.";
  }
}

class GearBit extends AlloyShards {
  override type = "/obj/item/clockwork/alloy_shards/medium/gear_bit";
  protected override replaceNameDesc() {
    this.name = "gear bit";
    this.desc = "A broken chunk of a gear. You want it.";
    this.clockworkDesc = "A broken chunk of a gear.";
  }
}

class ComplexGearBit extends GearBit {
  override type = "/obj/item/clockwork/alloy_shards/medium/gear_bit/large";
  protected override replaceNameDesc() {
    super.replaceNameDesc();
    this.name = "complex gear bit";
  }
}

registerType("/obj/item/clockwork/component", ClockworkComponent);
registerType("/obj/item/clockwork/alloy_shards", AlloyShards);
registerType("/obj/item/clockwork/alloy_shards/medium/gear_bit", GearBit);
registerType("/obj/item/clockwork/alloy_shards/medium/gear_bit/large", ComplexGearBit);

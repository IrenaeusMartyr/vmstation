// Flora. Ported from game/objects/structures/flora.dm: bushes, grass, rocks and trees pick one of their variant
// sprites when they appear, random potted plants pick a real plant (instead of showing the mapper's placeholder),
// and trees can be cut down with anything sharp for logs, leaving a stump
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { pathOf, resolvedVars } from "../../engine/typetree";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "./structures";
import { TwoHanded } from "../items/gear";
import { pick, rand } from "../util";
import { addImageForAll, removeImageForAll, type ViewerImage } from "../hallucination";

const e = escapeHtml;
/** How each kind picks its sprite: [type, state maker] (the most specific type wins) */
const VARIANTS: [string, (base: string) => string][] = [
  ["/obj/structure/flora/tree/pine/xmas", (b) => b],
  ["/obj/structure/flora/tree/pine", () => pick(["pine_1", "pine_2", "pine_3"])],
  ["/obj/structure/flora/tree/palm", () => pick(["palm1", "palm2"])],
  ["/obj/structure/flora/tree/dead", () => `tree_${rand(1, 6)}`],
  ["/obj/structure/flora/tree/jungle", (b) => `${b}${rand(1, 6)}`],
  ["/obj/structure/flora/grass/brown", () => `snowgrass${rand(1, 3)}bb`],
  ["/obj/structure/flora/grass/green", () => `snowgrass${rand(1, 3)}gb`],
  ["/obj/structure/flora/grass/both", () => `snowgrassall${rand(1, 3)}`],
  ["/obj/structure/flora/grass/jungle", (b) => `${b}${rand(1, 5)}`],
  ["/obj/structure/flora/bush", () => `snowbush${rand(1, 6)}`],
  ["/obj/structure/flora/ausbushes/reedbush", () => `reedbush_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/leafybush", () => `leafybush_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/palebush", () => `palebush_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/stalkybush", () => `stalkybush_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/grassybush", () => `grassybush_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/fernybush", () => `fernybush_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/sunnybush", () => `sunnybush_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/genericbush", () => `genericbush_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/pointybush", () => `pointybush_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/lavendergrass", () => `lavendergrass_${rand(1, 4)}`],
  ["/obj/structure/flora/ausbushes/ywflowers", () => `ywflowers_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/brflowers", () => `brflowers_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/ppflowers", () => `ppflowers_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/sparsegrass", () => `sparsegrass_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes/fullgrass", () => `fullgrass_${rand(1, 3)}`],
  ["/obj/structure/flora/ausbushes", (b) => (b.startsWith("firstbush") ? `firstbush_${rand(1, 4)}` : b)],
  ["/obj/structure/flora/rock/pile/largejungle", (b) => `${b}${rand(1, 3)}`],
  ["/obj/structure/flora/rock/jungle", (b) => `${b}${rand(1, 5)}`],
  ["/obj/structure/flora/rock/pile", (b) => `${b}${rand(1, 3)}`],
  ["/obj/structure/flora/rock", (b) => `${b}${rand(1, 3)}`],
  ["/obj/structure/flora/junglebush/large", (b) => b],
  ["/obj/structure/flora/junglebush", (b) => `${b}${rand(1, 3)}`],
];

export class Flora extends Structure {
  override type = "/obj/structure/flora";
  logAmount = 10;
  override initialize() {
    super.initialize();
    const base = String(resolvedVars(this.type).iconState ?? this.iconState);
    // The most specific (longest) matching type decides
    const v = VARIANTS.filter(([p]) => this.isType(p)).sort((a, b) => b[0].length - a[0].length)[0];
    if (v) this.iconState = v[1](base);
  }
  /** Trees: anything sharp cuts them down, faster the harder it hits */
  override attackBy(item: Item, user: Mob) {
    if (!this.isType("/obj/structure/flora/tree") || !this.logAmount || this.flags1 & NODECONSTRUCT_1 || !item.sharpness || item.force <= 0) return super.attackBy(item, user);
    if (item.hitsound) this.playSound(item.hitsound, 100);
    user.visibleMessage(`<span class='notice'>${e(user.name)} begins to cut down ${e(this.name)} with ${e(item.name)}.</span>`, `<span class='notice'>You begin to cut down ${e(this.name)} with ${e(item.name)}.</span>`, "You hear the sound of sawing.");
    void user.doAfter(1000 / item.force, this).then((ok) => {
      if (!ok || this.destroyed) return;
      user.visibleMessage(`<span class='notice'>${e(user.name)} fells ${e(this.name)} with the ${e(item.name)}.</span>`, `<span class='notice'>You fell ${e(this.name)} with the ${e(item.name)}.</span>`, "You hear the sound of a tree falling.");
      this.playSound("sound/effects/meteorimpact.ogg", 100);
      for (let i = 0; i < this.logAmount; i++) world.spawn("/obj/item/grown/log/tree", this.getTurf());
      const stump = world.spawn("/obj/structure/flora/stump", this.getTurf());
      stump.name = `${this.name} stump`;
      this.qdel();
    });
    return true;
  }
}

/** /obj/structure/flora/tree/pine/xmas/presents: one present each, unless its supply is endless */
class PresentTree extends Flora {
  override type = "/obj/structure/flora/tree/pine/xmas/presents";
  giftType: string | null = "/obj/item/a_gift/anything";
  unlimited = false;
  /** shared between all xmas trees */
  private static readonly tookPresents = new Set<string>();

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!user.userkey) return false;
    if (!this.unlimited && PresentTree.tookPresents.has(user.userkey)) {
      user.toChat("<span class='warning'>There are no presents with your name on.</span>");
      return true;
    }
    user.toChat("<span class='warning'>After a bit of rummaging, you locate a gift with your name on it!</span>");
    if (!this.unlimited) PresentTree.tookPresents.add(user.userkey);
    user.putInHands(world.spawn<Item>(pathOf(this.giftType) ?? "/obj/item/a_gift/anything", this));
    return true;
  }
}

const ABOVE_MOB_LAYER = 4.1;

/** Random potted plants: one of the 25 plants, or the apple bush */
const PLANTS = [...Array.from({ length: 25 }, (_, i) => `plant-${String(i + 1).padStart(2, "0")}`), "applebush"];
export class KirbyPlant extends TwoHanded {
  override type = "/obj/item/twohanded/required/kirbyplants";
  /** /datum/component/tactical: whoever carries the plant looks like the plant, to everyone */
  sneakingMission: ViewerImage | null = null;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/twohanded/required/kirbyplants/random")) {
      this.icon = "icons/obj/flora/plants";
      this.iconState = pick(PLANTS);
    }
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    this.unmodify();
    this.sneakingMission = addImageForAll({ on: user, override: { icon: this.icon, state: this.iconState, layer: ABOVE_MOB_LAYER, overlays: this.buildOverlays() } });
  }
  // The original removes the image from the user, where it isn't kept, so whoever put a plant down stayed one
  override dropped(user: Mob) {
    super.dropped(user);
    this.unmodify();
  }
  override destroy() {
    this.unmodify();
    super.destroy();
  }
  unmodify() {
    if (this.sneakingMission) removeImageForAll(this.sneakingMission);
    this.sneakingMission = null;
  }
}

registerType("/obj/structure/flora", Flora);
registerType("/obj/structure/flora/tree/pine/xmas/presents", PresentTree);
registerType("/obj/item/twohanded/required/kirbyplants", KirbyPlant);

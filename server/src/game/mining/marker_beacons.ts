// Marker beacons. Ported from modules/mining/equipment/marker_beacons.dm: a stack of glowing path markers. Use the
// stack in hand to anchor one where you stand, pick it back up by hand (or with the stack), and alt-click either to
// choose its colour
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Stack } from "../items/items";
import { Structure } from "../objects/structures";
import { registerUI } from "../ui";
import { pick } from "../util";

const e = escapeHtml;
/** GLOB.marker_beacon_colors */
export const BEACON_COLORS: Record<string, string | null> = {
  Random: null,
  Burgundy: "#FA644B",
  Bronze: "#FA9632",
  Yellow: "#E1E17D",
  Lime: "#AFC84B",
  Olive: "#64C864",
  Jade: "#7DE1AF",
  Teal: "#40CEFF",
  Cerulean: "#6496FA",
  Indigo: "#6496FA",
  Purple: "#952CF4",
  Violet: "#9B51FF",
  Fuchsia: "#E17DE1",
};
function askColour(user: Mob, target: { id: number }) {
  user.client?.openWindow({ id: `picker:beacon${target.id}`, kind: "picker", title: "Beacon Color", width: 240, height: 380, data: { ui: "markerbeacon", action: "colour", arg: "c", extra: { b: target.id }, options: Object.keys(BEACON_COLORS).map((c) => ({ id: c, name: c })) } });
}

export class MarkerBeaconStack extends Stack {
  override type = "/obj/item/stack/marker_beacon";
  pickedColor = "random";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `marker${this.pickedColor.toLowerCase()}`;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Use in-hand to place a ${e(this.singularName)}.\nAlt-click to select a color. Current color is ${e(this.pickedColor)}.</span>`);
    return out;
  }
  override attackSelf(user: Mob) {
    const t = user.loc;
    if (!t || t !== user.getTurf()) return user.toChat(`<span class='warning'>You need more space to place a ${e(this.singularName)} here.</span>`);
    if (t.contents.some((c) => c instanceof MarkerBeacon)) return user.toChat(`<span class='warning'>There is already a ${e(this.singularName)} here.</span>`);
    const colour = this.pickedColor;
    if (!this.use(1)) return;
    user.toChat(`<span class='notice'>You activate and anchor ${this.amount ? "a" : "the"} ${e(this.singularName)} in place.</span>`);
    user.playSound("sound/machines/click.ogg", 50, true);
    const b = world.spawn<MarkerBeacon>("/obj/structure/marker_beacon", t);
    b.setColour(colour);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this) && this.loc !== user) return false;
    askColour(user, this);
    return true;
  }
}

export class MarkerBeacon extends Structure {
  override type = "/obj/structure/marker_beacon";
  pickedColor: string | null = null;
  removeSpeed = 1500;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  setColour(c: string) {
    this.pickedColor = c;
    this.updateIcon();
  }
  override updateIconState() {
    // "Random" (or anything unknown) settles on a real colour
    while (!this.pickedColor || !BEACON_COLORS[this.pickedColor]) this.pickedColor = pick(Object.keys(BEACON_COLORS));
    this.iconState = `marker${this.pickedColor.toLowerCase()}-on`;
    this.lightRange = 2;
    this.lightPower = 3;
    this.lightColor = BEACON_COLORS[this.pickedColor]!;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>Alt-click to select a color. Current color is ${e(this.pickedColor ?? "random")}.</span>`);
    return out;
  }
  makeStack(): MarkerBeaconStack {
    const s = world.spawn<MarkerBeaconStack>("/obj/item/stack/marker_beacon", this.getTurf());
    s.amount = 1;
    s.pickedColor = this.pickedColor ?? "random";
    s.updateIcon();
    return s;
  }
  override attackHand(user: Mob) {
    user.toChat(`<span class='notice'>You start picking ${e(this.name)} up...</span>`);
    void user.doAfter(this.removeSpeed, this).then((ok) => {
      if (!ok || this.destroyed) return;
      const s = this.makeStack();
      if (user.putInHands(s)) {
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        this.qdel();
      } else s.qdel();
    });
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof MarkerBeaconStack) {
      user.toChat(`<span class='notice'>You start picking ${e(this.name)} up...</span>`);
      void user.doAfter(this.removeSpeed, this).then((ok) => {
        if (!ok || this.destroyed || item.amount + 1 > item.maxAmount) return;
        item.add(1);
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        this.qdel();
      });
      return true;
    }
    if (item.isType("/obj/item/light_eater")) {
      const ash = world.spawn<Item>("/obj/effect/decal/cleanable/ash", this.getTurf());
      ash.desc = `${ash.desc ?? ""}\nLooks like this used to be a ${this.name} some time ago.`;
      this.visibleMessage(`<span class='danger'>${e(this.name)} is disintegrated by ${e(item.name)}!</span>`);
      this.playSound("sound/items/welder.ogg", 50, true);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  /** deconstruct(): back to a beacon on the floor */
  override deconstruct() {
    this.makeStack();
    this.qdel();
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    askColour(user, this);
    return true;
  }
}

registerUI("markerbeacon", (p, _a, params) => {
  const b = world.get(Number(params.b));
  const m = p.mob;
  const c = String(params.c);
  if (!m || !(c in BEACON_COLORS) || m.incapacitated()) return;
  if (b instanceof MarkerBeacon && m.adjacent(b)) b.setColour(c);
  else if (b instanceof MarkerBeaconStack && (b.loc === m || m.adjacent(b))) {
    b.pickedColor = c;
    b.updateIcon();
  }
});

registerType("/obj/item/stack/marker_beacon", MarkerBeaconStack);
registerType("/obj/structure/marker_beacon", MarkerBeacon);

// Smaller clothing behaviours: the ushanka's ear flaps, wigs you can restyle, the explorer gas mask, the cake hat,
// which can be lit, and the reflector vest. From clothing/head/misc_special.dm, mining/equipment/explorer_gear.dm and
// clothing/suits/armor.dm.
import { Mask } from "./clothing_speech";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Clothing } from "./items";
import { Hardhat } from "./uniforms";
import { adjustMask } from "./clothing_toggles";
import { Human } from "../mobs/human";
import { accessories, hairState } from "../mobs/appearance_data";
import { SSobj } from "../../controllers/subsystems";
import { SSair } from "../atmos/air";
import { registerUI } from "../ui";
import { pick, prob } from "../util";

/** The ushanka: ear flaps up or down */
export class Ushanka extends Clothing {
  override type = "/obj/item/clothing/head/ushanka";
  earflaps = 1;
  override attackSelf(user: Mob) {
    this.earflaps = this.earflaps ? 0 : 1;
    this.iconState = this.itemState = this.earflaps ? "ushankadown" : "ushankaup";
    user.toChat(`<span class='notice'>You ${this.earflaps ? "lower" : "raise"} the ear flaps on the ushanka.</span>`);
    this.updateIcon();
    if (this.loc instanceof Human) this.loc.updateIcon();
  }
}

/** Wigs: a hairstyle drawn on the head, restyled in hand. The natural wig takes the wearer's hair colour */
export class Wig extends Clothing {
  override type = "/obj/item/clothing/head/wig";
  hairStyle = "Very Long Hair";
  hairColor = "#000";
  /** can the colour be changed by hand? */
  adjustablecolor = true;
  override initialize() {
    if (this.type === "/obj/item/clothing/head/wig/random" || this.type === "/obj/item/clothing/head/wig/natural") this.hairStyle = pick(accessories("hair").filter((a) => a.name !== "Bald")).name;
    if (this.type === "/obj/item/clothing/head/wig/random") this.hairColor = `#${Math.floor(Math.random() * 0x1000).toString(16).padStart(3, "0")}`;
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    if (!hairState(this.hairStyle)) this.iconState = "pwig";
  }
  override buildOverlays(): Overlay[] {
    const s = hairState(this.hairStyle);
    return s ? [{ icon: "icons/mob/human_face", state: s, color: this.hairColor }] : [];
  }
  override wornOverlays(): Overlay[] {
    const s = hairState(this.hairStyle);
    return s ? [{ icon: "icons/mob/human_face", state: s, color: this.hairColor, layer: 14.1 }] : [];
  }
  override attackSelf(user: Mob) {
    const options = accessories("hair").filter((a) => a.name !== "Bald").map((a) => ({ id: a.name, name: a.name }));
    user.client?.openWindow({ id: `picker:wig${this.id}`, kind: "picker", title: "Wig Styling", width: 280, height: 420, data: { ui: "wig", action: "style", arg: "style", extra: { wig: this.id }, options } });
  }
  setStyle(user: Mob, style: string) {
    if (!user.adjacent(this) && !user.holds(this)) return;
    if (style && style !== this.hairStyle && accessories("hair").some((a) => a.name === style && a.name !== "Bald")) {
      this.hairStyle = style;
      user.visibleMessage(`<span class='notice'>${e(user.name)} changes ${e(this.name)}'s hairstyle to ${e(style)}.</span>`, `<span class='notice'>You change ${e(this.name)}'s hairstyle to ${e(style)}.</span>`);
    }
    if (this.adjustablecolor) user.client?.openWindow({ id: `textinput:wigcolor${this.id}`, kind: "textinput", title: "Choose Color", width: 300, height: 160, data: { ui: "wig", action: "color", arg: "text", extra: { wig: this.id }, prompt: "Hair colour (#rrggbb)", text: this.hairColor, maxLength: 7 } });
    this.updateIcon();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (this.type === "/obj/item/clothing/head/wig/natural" && user instanceof Human && slot === "head") {
      this.hairColor = user.hairColor;
      this.updateIcon();
      user.updateIcon();
    }
  }
}
registerUI("wig", (p, action, params) => {
  const w = world.get(Number(params.wig));
  const u = p.mob;
  if (!(w instanceof Wig) || !u) return;
  if (action === "style") w.setStyle(u, String(params.style ?? ""));
  else if (action === "color" && w.adjustablecolor && (u.adjacent(w) || u.holds(w))) {
    const c = String(params.text ?? "").trim();
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) w.hairColor = c;
    w.updateIcon();
    if (w.loc instanceof Human) w.loc.updateIcon();
  }
});

/** The explorer gas mask: pushed out of the way it packs smaller */
export class ExplorerMask extends Mask {
  override type = "/obj/item/clothing/mask/gas/explorer";
  override initialize() {
    super.initialize();
    if (this.type === "/obj/item/clothing/mask/gas/explorer/folded") this.adjust(null);
  }
  adjust(user: Mob | null) {
    adjustMask(this, user);
    this.wClass = this.maskAdjusted ? 3 : 2;
  }
  override attackSelf(user: Mob) {
    this.adjust(user);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_mask") user.addAction({ id: `adjustmask_${this.id}`, name: "Adjust Mask", icon: this.icon, state: this.iconState, use: (m) => this.adjust(m) });
  }
}

/** The cake hat: light it and it burns, hits for burn damage, and sets things alight around it */
export class CakeHat extends Hardhat {
  override type = "/obj/item/clothing/head/hardhat/cakehat";
  override toggleHelmetLight(user: Mob) {
    super.toggleHelmetLight(user);
    if (this.on) {
      this.force = 15;
      this.throwforce = 15;
      this.damtype = "fire";
      this.hitsound = "sound/weapons/sear.ogg";
      this.heat = 999;
      SSobj.processing.add(this);
    } else {
      this.force = 0;
      this.throwforce = 0;
      this.damtype = "brute";
      this.hitsound = "sound/weapons/tap.ogg";
      this.heat = 0;
      SSobj.processing.delete(this);
    }
  }
  process() {
    if (!this.on || this.destroyed) return SSobj.processing.delete(this);
    let where = this.loc;
    if (where instanceof Human && (where.holds(this) || where.slots.head === (this as unknown as Item))) where = where.loc;
    if (where?.isTurf()) SSair.hotspotExpose(where, 700, 1);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** /obj/item/clothing/suit/armor/laserproof: the reflector vest turns back some of the energy that hits what it covers */
export class ReflectorVest extends Clothing {
  override type = "/obj/item/clothing/suit/armor/laserproof";
  hitReflectChance = 40;
  /** IsReflect(): shot where it isn't covering you, you don't get the reflection bonus */
  override isReflect(defZone: string | null): boolean {
    if (defZone !== "chest" && defZone !== "groin") return false;
    return prob(this.hitReflectChance);
  }
}

registerType("/obj/item/clothing/head/ushanka", Ushanka);
registerType("/obj/item/clothing/head/wig", Wig);
registerType("/obj/item/clothing/mask/gas/explorer", ExplorerMask);
registerType("/obj/item/clothing/head/hardhat/cakehat", CakeHat);
registerType("/obj/item/clothing/suit/armor/laserproof", ReflectorVest);

// cosmetics.dm: lipstick, and the electric razor
import { Intent, type Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { accessories } from "../mobs/appearance_data";
import { SpeciesTrait } from "../mobs/species_defines";
import { locationAccessible } from "../medical/surgery";
import { prompts } from "../input";
import { pick, pTheir, pThem, pTheyre, theName } from "../util";

/** Hairstyles with nothing left to shave */
const BALD_STYLES = ["Bald", "Balding Hair", "Skinhead"];

/** /obj/item/lipstick */
export class Lipstick extends Item {
  override type = "/obj/item/lipstick";
  colour = "red";
  open = false;

  override initialize() {
    super.initialize();
    if (!this.isType("/obj/item/lipstick/random")) return;
    this.iconState = "lipstick";
    this.colour = pick(["red", "purple", "lime", "black", "green", "blue", "white"]);
    this.name = `${this.colour} lipstick`;
  }

  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You twist ${theName(e(this.name))} ${this.open ? "closed" : "open"}.</span>`);
    this.open = !this.open;
    this.iconState = this.open ? "lipstick_uncap" : "lipstick";
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    return this.open ? [{ icon: this.icon, state: "lipstick_uncap_color", color: this.colour, layer: 0.01 }] : [];
  }

  override async attack(H: Mob, user: Mob) {
    if (!this.open) return;
    if (!(H instanceof Human)) return void user.toChat("<span class='warning'>Where are the lips on that?</span>");
    if (H.isMouthCovered()) return void user.toChat(`<span class='warning'>Remove ${H === user ? "your" : pTheir(H)} mask!</span>`);
    if (H.lipStyle) return void user.toChat("<span class='warning'>You need to wipe off the old lipstick first!</span>");
    const stick = theName(e(this.name));
    if (H === user) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} does ${pTheir(user)} lips with ${stick}.</span>`, `<span class='notice'>You take a moment to apply ${stick}. Perfect!</span>`);
    } else {
      user.visibleMessage(`<span class='warning'>${e(user.name)} begins to do ${e(H.name)}'s lips with ${stick}.</span>`, `<span class='notice'>You begin to apply ${stick} on ${e(H.name)}'s lips...</span>`);
      if (!(await user.doAfter(2000, H))) return;
      user.visibleMessage(`${e(user.name)} does ${e(H.name)}'s lips with ${stick}.`, `<span class='notice'>You apply ${stick} on ${e(H.name)}'s lips.</span>`);
    }
    H.lipStyle = "lipstick";
    H.lipColor = this.colour;
    H.updateIcon();
  }
}

/** /obj/item/razor */
export class Razor extends Item {
  override type = "/obj/item/razor";

  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} begins shaving ${pThem(user)}self without the razor guard! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    if (user instanceof Human) {
      this.shave(user, "mouth");
      this.shave(user, "head");
    }
    return SuicideDamage.Brute;
  }

  /** shave(): the mouth loses its facial hair, anywhere else the hair */
  shave(H: Human, location = "mouth") {
    if (location === "mouth") H.facialHairStyle = "Shaved";
    else H.hairStyle = "Skinhead";
    H.updateIcon();
    this.loc?.playSound("sound/items/welder2.ogg", 20, true);
  }

  override async attack(M: Mob, user: Mob) {
    const location = user.zoneSelected;
    if (!(M instanceof Human) || !["eyes", "mouth", "head"].includes(location)) return super.attack(M, user);
    if (!M.getBodypart("head")) return void user.toChat(`<span class='warning'>${e(M.name)} doesn't have a head!</span>`);
    if (location === "eyes") return super.attack(M, user);
    if (user.intent === Intent.Help) return this.style(M, user, location);
    if (location === "mouth") return this.shaveFace(M, user);
    return this.shaveHead(M, user);
  }

  /** On help intent, someone else's hair (or a man's beard) is restyled */
  private async style(H: Human, user: Mob, location: string) {
    const beard = location === "mouth";
    if (beard && H.gender !== "male") return;
    if (H === user) return void user.toChat(`<span class='warning'>You need a mirror to properly style your own ${beard ? "facial hair" : "hair"}!</span>`);
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return;
    const newStyle = await prompts.choose(user, `Select a ${beard ? "facial hair" : "hair"} style`, [beard ? "Shaved" : "Bald", ...accessories(beard ? "facial_hair" : "hair").map((a) => a.name)]);
    if (this.destroyed || !user.canUseTopic(this, true) || !user.adjacent(H)) return;
    if (!locationAccessible(H, location)) return void user.toChat(`<span class='warning'>The ${beard ? "mask" : "headgear"} is in the way!</span>`);
    const what = beard ? "facial hair style" : "hairstyle";
    const razor = theName(e(this.name));
    user.visibleMessage(`<span class='notice'>${e(user.name)} tries to change ${e(H.name)}'s ${what} using ${razor}.</span>`, `<span class='notice'>You try to change ${e(H.name)}'s ${what} using ${razor}.</span>`);
    if (!newStyle || !(await user.doAfter(6000, H))) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} successfully changes ${e(H.name)}'s ${what} using ${razor}.</span>`, `<span class='notice'>You successfully change ${e(H.name)}'s ${what} using ${razor}.</span>`);
    if (beard) H.facialHairStyle = newStyle;
    else H.hairStyle = newStyle;
    H.updateIcon();
  }

  private async shaveFace(H: Human, user: Mob) {
    if (!H.species.has(SpeciesTrait.Facehair)) return void user.toChat("<span class='warning'>There is no facial hair to shave!</span>");
    if (!locationAccessible(H, "mouth")) return void user.toChat("<span class='warning'>The mask is in the way!</span>");
    if (H.facialHairStyle === "Shaved") return void user.toChat("<span class='warning'>Already clean-shaven!</span>");
    const razor = theName(e(this.name));
    if (H === user) {
      user.visibleMessage(`${e(user.name)} starts to shave ${pTheir(user)} facial hair with ${razor}.`, `<span class='notice'>You take a moment to shave your facial hair with ${razor}...</span>`);
      if (!(await user.doAfter(5000, H))) return;
      user.visibleMessage(`${e(user.name)} shaves ${pTheir(user)} facial hair clean with ${razor}.`, `<span class='notice'>You finish shaving with ${razor}. Fast and clean!</span>`);
    } else {
      user.visibleMessage(`<span class='warning'>${e(user.name)} tries to shave ${e(H.name)}'s facial hair with ${razor}.</span>`, `<span class='notice'>You start shaving ${e(H.name)}'s facial hair...</span>`);
      if (!(await user.doAfter(5000, H))) return;
      user.visibleMessage(`<span class='warning'>${e(user.name)} shaves off ${e(H.name)}'s facial hair with ${razor}.</span>`, `<span class='notice'>You shave ${e(H.name)}'s facial hair clean off.</span>`);
    }
    this.shave(H, "mouth");
  }

  private async shaveHead(H: Human, user: Mob) {
    if (!H.species.has(SpeciesTrait.Hair)) return void user.toChat("<span class='warning'>There is no hair to shave!</span>");
    if (!locationAccessible(H, "head")) return void user.toChat("<span class='warning'>The headgear is in the way!</span>");
    if (BALD_STYLES.includes(H.hairStyle)) return void user.toChat("<span class='warning'>There is not enough hair left to shave!</span>");
    const razor = theName(e(this.name));
    if (H === user) {
      user.visibleMessage(`${e(user.name)} starts to shave ${pTheir(user)} head with ${razor}.`, `<span class='notice'>You start to shave your head with ${razor}...</span>`);
      if (!(await user.doAfter(500, H))) return;
      user.visibleMessage(`${e(user.name)} shaves ${pTheir(user)} head with ${razor}.`, `<span class='notice'>You finish shaving with ${razor}.</span>`);
    } else {
      const where = H.loc;
      user.visibleMessage(`<span class='warning'>${e(user.name)} tries to shave ${e(H.name)}'s head with ${razor}!</span>`, `<span class='notice'>You start shaving ${e(H.name)}'s head...</span>`);
      if (!(await user.doAfter(5000, H)) || H.loc !== where) return;
      user.visibleMessage(`<span class='warning'>${e(user.name)} shaves ${e(H.name)}'s head bald with ${razor}!</span>`, `<span class='notice'>You shave ${e(H.name)}'s head bald.</span>`);
    }
    this.shave(H, "head");
  }
}

registerType("/obj/item/lipstick", Lipstick);
registerType("/obj/item/razor", Razor);

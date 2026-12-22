// A billy-can (a departure, docs/2026-12-21-frontier.md): what a ship's hands do for everybody else on a world. Two or three
// foods go in, whatever was grown, shot or picked there, and half a minute on its burner makes two bowls out of each. What
// went in decides what a bowl does for whoever eats it: meat mends, greens quicken, grain keeps the weather out, sweet
// things keep you going, and mushrooms and spice open the eyes. One kind of food does one thing for longer; three
// kinds do three at once. It lasts half as long again for people who eat it together.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Human } from "../mobs/human";
import { applyStatus, defineStatus, hasStatus, removeStatus } from "../status_effects";
import { pick } from "../util";
import { weatherHooks } from "../weather";
import { mealHooks } from "./ailments";
import { BILLY_CAN } from "./parts";

const ICON = "icons/vm/space/mess";
export const BOWL = "/obj/item/camp_bowl";
export type Flavour = "hearty" | "brisk" | "warming" | "steady" | "bright";
export const FLAVOURS: Record<Flavour, { name: string; from: string; does: string; desc: string; dish: string[] }> = {
  hearty: { name: "Well fed", from: "meat and fish", does: "mends bruises and burns, slowly", desc: "There was meat in it. You can feel it going where it's needed.", dish: ["stew", "hotpot", "gravy"] },
  brisk: { name: "Quick on your feet", from: "greens", does: "a little quicker on your feet", desc: "Greens. Somebody's mother was right.", dish: ["greens", "broth", "pottage"] },
  warming: { name: "Warm through", from: "bread, grain and anything plain", does: "keeps the weather and a world's own sickness off", desc: "It has gone all the way down, and it's standing at the door with its arms folded.", dish: ["porridge", "dumplings", "duff"] },
  steady: { name: "Plenty left", from: "fruit and sweet things", does: "you tire far less", desc: "Sugar and fruit. You could do that hill again.", dish: ["compote", "pudding", "jam"] },
  bright: { name: "Wide awake", from: "mushrooms and spice", does: "a light about you, in the dark", desc: "Everything has an edge on it. Some of it is you.", dish: ["curry", "devilled caps", "firepot"] },
};
const KINDS = Object.keys(FLAVOURS) as Flavour[];
/** How long a bowl of one, two or three kinds lasts, in deciseconds, and how much longer in company */
const LASTS = [0, 6000, 4800, 4200];
const COMPANY = 1.5;
/** Foods to a can, bowls to a food, and deciseconds on the burner */
const ROOM = 3;
const EACH = 2;
const COOKS = 300;

for (const k of KINDS) {
  const K = FLAVOURS[k];
  const quick = `meal_${k}`;
  defineType(`/obj/screen/alert/status_effect/meal_${k}`, "/obj/screen/alert/status_effect", { name: K.name, desc: K.desc, icon: ICON, iconState: k });
  defineStatus({
    id: `meal_${k}`, duration: LASTS[1], tickInterval: 20, alert: `meal_${k}`, statusType: "replace",
    apply: (s, lasts) => {
      if (typeof lasts === "number") s.data.duration = lasts;
      s.data.at = world.time;
      if (k === "brisk") s.owner.addMovespeedModifier(quick, -0.18);
      if (k === "bright") Object.assign(s.owner, { lightRange: 3, lightPower: 0.7, lightColor: "#ffd878" });
    },
    tick: (s) => {
      const L = s.owner;
      if (L.stat === Stat.Dead) return;
      if (k === "hearty") {
        L.adjustBruteLoss(-0.3);
        L.adjustFireLoss(-0.3);
      }
      if (k === "steady") L.adjustStaminaLoss(-3);
    },
    remove: (s) => {
      if (k === "brisk") s.owner.removeMovespeedModifier(quick);
      if (k === "bright") s.owner.lightRange = 0;
    },
  });
}
const wasShrugged = weatherHooks.shrugs;
weatherHooks.shrugs = (L) => wasShrugged(L) || !!hasStatus(L, "meal_warming");
mealHooks.keepsOff = (H) => !!hasStatus(H, "meal_warming");

/** What a food would do for a pot */
export function flavourOf(A: { type: string; name: string; foodtype?: number }): Flavour {
  const f = A.foodtype ?? 0;
  if (/spice|chil|pepper|mushroom|cap\b|shroom|fung|curry|gloam/i.test(`${A.name} ${A.type.split("/").pop()}`)) return "bright";
  // The flags food has always had: 1 meat, 2 vegetables, 32 fruit, 512 sugar
  if (f & 1 || /\/meat|fish|oyster|carp/.test(A.type)) return "hearty";
  if (f & (32 | 512)) return "steady";
  if (f & 2) return "brisk";
  return "warming";
}
defineType(BILLY_CAN, "/obj/item", { name: "billy-can", desc: "Dented, blackened, and older than the ship. It has a burner clipped to the bottom.", icon: ICON, iconState: "can", itemState: "beaker", wClass: 3, force: 7, throwforce: 9, attackVerb: ["panned", "canned"] });
defineType(BOWL, "/obj/item", { name: "bowl", desc: "Hot, and more of it than there looks.", icon: ICON, iconState: "bowl", itemState: "beaker", wClass: 2, throwforce: 2, force: 1 });

export class Bowl extends Item {
  override type = BOWL;
  flavours: Flavour[] = ["warming"];
  override examine(user: Mob): string[] {
    return [...super.examine(user), `<span class='notice'>${this.flavours.map((k) => FLAVOURS[k].does).join("; ")}. Better with company.</span>`];
  }
  override attackSelf(user: Mob): void {
    void this.feed(user, user);
  }
  override preAttack(target: Atom, user: Mob): boolean {
    if (!(target instanceof Human)) return false;
    void this.feed(target, user);
    return true;
  }
  async feed(M: Mob, user: Mob): Promise<void> {
    if (!(M instanceof Human) || M.stat === Stat.Dead) return;
    user.visibleMessage(M === user ? `<span class='notice'>${e(user.name)} tucks in.</span>` : `<span class='notice'>${e(user.name)} holds a bowl out to ${e(M.name)}.</span>`);
    if (!(await user.doAfter(M === user ? 15 : 30, M)) || this.destroyed) return;
    M.playSound("sound/items/eatfood.ogg", 40, true);
    // Everyone near who has sat down to one in the last couple of minutes, whoever's it was
    const table = world.mobsInView(M, 5).filter((L): L is Human => L instanceof Human && L !== M && KINDS.some((k) => world.time - Number(hasStatus(L, `meal_${k}`)?.data.at ?? -Infinity) < 1200));
    const lasts = LASTS[this.flavours.length] * (table.length ? COMPANY : 1);
    for (const k of KINDS) removeStatus(M, `meal_${k}`);
    for (const k of this.flavours) applyStatus(M, `meal_${k}`, lasts);
    M.adjustNutrition(90);
    M.toChat(`<span class='notice'>${pick(["That's better.", "You hadn't noticed how long it had been.", "It needs salt. It's perfect."])}${table.length ? ` It goes down easier with ${e(table[0].name)} across the pot.` : ""}</span>`);
    // Whoever started has company now as well, and it does them the same good
    for (const L of table) for (const k of KINDS) {
      const s = hasStatus(L, `meal_${k}`);
      if (!s || s.data.company) continue;
      s.data.company = true;
      s.expires += (s.expires - world.time) * (COMPANY - 1);
    }
    if (table.length) for (const k of this.flavours) hasStatus(M, `meal_${k}`)!.data.company = true;
    this.qdel();
  }
}
registerType(BOWL, Bowl);

export class BillyCan extends Item {
  override type = BILLY_CAN;
  /** What each thing in it will do */
  pot: Flavour[] = [];
  bowls = 0;
  dish = "";
  private flavours: Flavour[] = [];
  private cooking = false;
  override updateIcon() {
    this.iconState = this.cooking ? "can_on" : this.bowls ? "can_ready" : "can";
    this.lightRange = this.cooking ? 2 : 0;
    super.updateIcon();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.cooking) out.push("It is coming along. Everybody has started standing nearer to it.");
    else if (this.bowls) out.push(`<span class='notice'>${e(this.dish)}: ${this.bowls} bowl${this.bowls === 1 ? "" : "s"} left. Set it down and an empty hand takes one. Grab it to pick the can up.</span>`);
    else out.push(`${this.pot.length ? `In it: ${this.pot.length} of ${ROOM}, which will be ${[...new Set(this.pot)].map((k) => FLAVOURS[k].does).join("; ")}.` : "It is empty."} Put two or three foods in it and use it in your hand to light the burner.`, ...KINDS.map((k) => `<span class='notice'>${FLAVOURS[k].from[0].toUpperCase()}${FLAVOURS[k].from.slice(1)}: ${FLAVOURS[k].does}.</span>`));
    return out;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!item.isType("/obj/item/reagent_containers/food/snacks")) return super.attackBy(item, user, params);
    if (this.cooking || this.bowls) return user.toChat(`<span class='warning'>${this.cooking ? "It is on already." : "There is still some of the last lot in it."}</span>`), true;
    if (this.pot.length >= ROOM) return user.toChat("<span class='warning'>One more and it won't boil.</span>"), true;
    const k = flavourOf(item as unknown as { type: string; name: string; foodtype?: number });
    this.pot.push(k);
    user.visibleMessage(`<span class='notice'>${e(user.name)} puts ${e(item.name)} in ${e(this.name)}.</span>`, `<span class='notice'>In goes ${e(item.name)}: ${FLAVOURS[k].does}. ${this.pot.length} of ${ROOM}.</span>`);
    this.playSound("sound/effects/pop.ogg", 25, true);
    item.qdel();
    return true;
  }
  override attackSelf(user: Mob): void {
    if (this.cooking) return user.toChat("<span class='notice'>It wants leaving alone.</span>");
    if (this.bowls) return void this.ladle(user);
    if (this.pot.length < 2) return user.toChat(`<span class='warning'>There ${this.pot.length ? "is only one thing" : "is nothing"} in it. It wants two or three.</span>`);
    this.cooking = true;
    this.updateIcon();
    user.visibleMessage(`<span class='notice'>${e(user.name)} lights the burner under the ${e(this.name)}.</span>`);
    this.playSound("sound/items/welder.ogg", 25, true);
    this.addTimer(() => this.playSound("sound/vm/space/billy_can.ogg", 40), 20);
    this.addTimer(() => this.playSound("sound/vm/space/billy_can.ogg", 40), 150);
    this.addTimer(() => {
      this.cooking = false;
      this.flavours = [...new Set(this.pot)];
      this.bowls = this.pot.length * EACH;
      this.pot = [];
      const dish = pick(FLAVOURS[this.flavours[0]].dish);
      this.dish = `${this.flavours.length === 3 ? "proper " : ""}${this.flavours.length > 1 ? `${{ hearty: "meat", brisk: "green", warming: "thick", steady: "sweet", bright: "hot" }[this.flavours[1]]} ` : "plain "}${dish}`;
      this.updateIcon();
      this.visibleMessage(`<span class='notice'>The lid rattles. That is ${e(this.dish)}, and ${this.bowls} bowls of it.</span>`);
    }, COOKS);
  }
  override attackHand(user: Mob): boolean {
    if (this.loc?.isTurf() && this.bowls && user.intent !== Intent.Grab) {
      this.ladle(user);
      return true;
    }
    if (this.cooking && this.loc?.isTurf()) return user.toChat("<span class='warning'>It is hot. It wants leaving alone.</span>"), true;
    return super.attackHand(user);
  }
  ladle(user: Mob): Bowl | null {
    if (!this.bowls) return null;
    this.bowls--;
    const B = world.spawn<Bowl>(BOWL, user.getTurf()!);
    B.flavours = [...this.flavours];
    B.name = `bowl of ${this.dish}`;
    user.putInHands(B);
    this.updateIcon();
    return B;
  }
}
registerType(BILLY_CAN, BillyCan);

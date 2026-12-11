// Easter, from modules/holiday/easter.dm and the /datum/holiday/easter date: the holiday runs from the day before
// Easter Sunday to the day after. Easter bunnies hop aboard hiding prize eggs, eggs unwrap into prizes, and the
// Easter basket shows how many eggs you've found.
import { stationName } from "./station_name";
import { randomReagentId } from "./reagents/holder";
import { world } from "../engine/world";
import { escapeHtml as e, ColourPriority, type Atom } from "../engine/atom";
import type { Item } from "../engine/item";
import type { ThrownThing } from "../engine/movable";
import { ReagentMethod } from "./reagents/reagent";
import type { Mob } from "../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../engine/registry";
import { typeExists } from "../engine/typetree";
import { Snack } from "./reagents/containers";
import { Storage } from "./items/storage";
import { Space } from "./turfs/turfs";
import { registerEvent } from "./events/events";
import { RoundEvent } from "./events/round_event";
import { priorityAnnounce } from "./announce";
import { pick, prob, rand } from "./util";
import { PROCESS_KILL } from "../controllers/master";

export const EASTER = "Easter";

/** EasterDate(): the Gregorian computus (Meeus/Jones/Butcher) */
export function easterDate(year: number): { day: number; month: number } {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), ee = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * ee + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { day, month };
}
/** shouldCelebrate(): a day early to a day late */
export function isEasterTime(now: Date) {
  const { day, month } = easterDate(now.getFullYear());
  const sunday = new Date(now.getFullYear(), month - 1, day);
  const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - sunday.getTime()) / 86_400_000);
  return diff >= -1 && diff <= 1;
}

// ---- prize eggs ----
const PRIZES = ["/obj/item/clothing/head/bunnyhead", "/obj/item/clothing/suit/bunnysuit", "/obj/item/reagent_containers/food/snacks/grown/carrot", "/obj/item/reagent_containers/food/snacks/chocolateegg", "/obj/item/toy/balloon", "/obj/item/toy/gun", "/obj/item/toy/sword", "/obj/item/toy/foamblade", "/obj/item/toy/prize/ripley", "/obj/item/toy/prize/honk", "/obj/item/toy/plush/carpplushie", "/obj/item/toy/redbutton", "/obj/item/clothing/head/collectable/rabbitears"];
export class Egg extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/egg";
  containsPrize = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/reagent_containers/food/snacks/egg/loaded")) {
      this.containsPrize = true;
      const colour = pick(["blue", "green", "mime", "orange", "purple", "rainbow", "red", "yellow"]);
      this.iconState = `egg-${colour}`;
      this.itemColor = colour;
    }
    // snacks_egg.dm egg/gland: what an abductor gland lays, full of something random
    if (this.isType("/obj/item/reagent_containers/food/snacks/egg/gland")) {
      this.reagents?.add(randomReagentId(), 15);
      this.addAtomColour(this.reagents.mixColor(), ColourPriority.Fixed);
    }
  }
  itemColor: string | null = null;
  /** throw_impact(): it smashes unless it was caught */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hitAtom, TT);
    if (!caught) {
      world.spawn("/obj/effect/decal/cleanable/food/egg_smudge", hitAtom.getTurf());
      this.reagents.reaction(hitAtom, ReagentMethod.Touch);
      this.qdel();
    }
    return caught;
  }
  /** attackby(): a crayon colours it, a clown stamp decorates it */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean {
    if (W.isType("/obj/item/toy/crayon")) {
      const clr = (W as Item & { itemColor?: string | null }).itemColor ?? "";
      if (!["blue", "green", "mime", "orange", "purple", "rainbow", "red", "yellow"].includes(clr)) {
        user.toChat(`<span class='notice'>${e(this.name)} refuses to take on this colour!</span>`);
        return false;
      }
      user.toChat(`<span class='notice'>You colour ${e(this.name)} with ${e(W.name)}.</span>`);
      this.iconState = `egg-${clr}`;
      this.itemColor = clr;
      return false;
    }
    if (W.isType("/obj/item/stamp/clown")) {
      const clowntype = pick(["grock", "grimaldi", "rainbow", "chaos", "joker", "sexy", "standard", "bobble", "krusty", "bozo", "pennywise", "ronald", "jacobs", "kelly", "popov", "cluwne"]);
      this.iconState = `egg-clown-${clowntype}`;
      this.desc = "An egg that has been decorated with the grotesque, robustable likeness of a clown's face. ";
      user.toChat(`<span class='notice'>You stamp ${e(this.name)} with ${e(W.name)}, creating an artistic and not remotely horrifying likeness of clown makeup.</span>`);
      return false;
    }
    return super.attackBy(W, user, params);
  }
  /** amount_grown (farm_animals.dm): how far a fertile egg on the floor is from hatching */
  amountGrown = 0;
  /** process(): a fertile egg hatches into a chick, but only while it lies on the floor */
  process() {
    if (this.loc?.isTurf()) {
      this.amountGrown += rand(1, 2);
      if (this.amountGrown >= 100) {
        this.visibleMessage(`${e(this.name)} hatches with a quiet cracking sound.`);
        world.spawn("/mob/living/simple_animal/chick", this.getTurf());
        this.qdel();
        return PROCESS_KILL;
      }
      return;
    }
    return PROCESS_KILL;
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    if (!this.containsPrize) return;
    user.toChat(`<span class='notice'>You unwrap ${e(this.name)} and find a prize inside!</span>`);
    const t = user.getTurf();
    if (t) {
      const won = pick(PRIZES);
      if (typeExists(won)) world.spawn(won, t);
      world.spawn("/obj/item/reagent_containers/food/snacks/chocolateegg", t);
    }
    this.containsPrize = false;
    this.qdel();
  }
}
registerType("/obj/item/reagent_containers/food/snacks/egg", Egg);

// ---- the Easter basket ----
export class EasterBasket extends Storage {
  override type = "/obj/item/storage/bag/easterbasket";
  /** The eggs last counted: the grass and eggs only show once something has gone in or out */
  private eggsCounted: number | null = null;
  override initialize() {
    super.initialize();
    this.canHold = ["/obj/item/reagent_containers/food/snacks/egg", "/obj/item/reagent_containers/food/snacks/chocolateegg", "/obj/item/reagent_containers/food/snacks/boiledegg"];
  }
  /** countEggs() */
  private countEggs() {
    this.eggsCounted = Math.min(this.contents.length, 5);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    if (this.eggsCounted === null) return [];
    return [{ icon: this.icon, state: "basket-grass" }, { icon: this.icon, state: `basket-egg${this.eggsCounted}` }];
  }
  override entered(...args: Parameters<Storage["entered"]>) {
    super.entered(...args);
    this.countEggs();
  }
  override exited(...args: Parameters<Storage["exited"]>) {
    super.exited(...args);
    this.countEggs();
  }
}
registerType("/obj/item/storage/bag/easterbasket", EasterBasket);

// ---- the events ----
class EasterEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/easter";
  override announce() {
    priorityAnnounce(pick(["Hip-hop into Easter!", "Find some Bunny's stash!", "Today is National 'Hunt a Wabbit' Day.", "Be kind, give Chocolate Eggs!"]), "", "sound/ai/attention");
  }
}
class RabbitRelease extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/rabbitrelease";
  override announce() {
    priorityAnnounce(`Unidentified furry objects detected coming aboard ${stationName()}. Beware of Adorable-ness.`, "Fluffy Alert", "sound/ai/aliens");
  }
  override start() {
    for (const R of world.atoms.values()) {
      if (!R.isType("/obj/effect/landmark") || R.name === "blobspawn" || !R.loc || !prob(35)) continue;
      world.spawn(R.loc instanceof Space ? "/mob/living/simple_animal/chicken/rabbit/space" : "/mob/living/simple_animal/chicken/rabbit", R.loc);
    }
  }
}
registerEvent({ id: "easter", name: "Easter Eggselence", path: "/datum/round_event_control/easter", fallbackWeight: -1, holiday: EASTER, event: EasterEvent });
registerEvent({ id: "rabbitrelease", name: "Release the Rabbits!", path: "/datum/round_event_control/rabbitrelease", fallbackWeight: 5, holiday: EASTER, event: RabbitRelease });

// food_and_drinks/pizzabox.dm and wires/explosive.dm's pizza wires. Pizza boxes open and close in hand, take a pizza
// (taken back out with the other hand), stack up to a teetering pile that falls over when swung or thrown, and carry a
// tag written with a pen. A pizza bomb put in an open box is armed from the other hand with a timer; the next time the
// box opens it starts beeping down, one tick of SSobj per count, and goes off. Its wires: the disarm wire toggles or
// defuses it, and the three duds blow it up. The anomalous box makes whoever opens it their favourite pizza
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { ExplosiveWires, isWireTool, WIRE_DISARM } from "../wires";
import { Bombcore } from "../machinery/syndicatebomb";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Snack } from "../reagents/containers";
import { hasQuirk } from "../quirks";
import { prompts } from "../input";
import { logBomber } from "../../admin/secrets_logs";
import { keyName, areaCoord } from "../investigate";
import { pick, pickWeight, prob, strippedInput } from "../util";

const BOMB_TIMER_MIN = 1;
const BOMB_TIMER_MAX = 10;
const ALL_DIRS = [1, 2, 4, 8, 5, 6, 9, 10];
const PIZZA = "/obj/item/reagent_containers/food/snacks/pizza";

/** /datum/wires/explosive/pizza: the disarm wire and three duds */
class PizzaWires extends ExplosiveWires {
  override holderType = "/obj/item/pizzabox";

  constructor(private readonly P: PizzaBox) {
    super(P, [WIRE_DISARM], 3);
  }
  override interactable() {
    return this.P.open && !!this.P.bomb;
  }
  override getStatus() {
    return [`The red light is ${this.P.bombActive ? "on" : "off"}.`, `The green light is ${this.P.bombDefused ? "on" : "off"}.`];
  }
  override onPulse(wire: string) {
    // Pulse to toggle
    if (wire === WIRE_DISARM) this.P.bombDefused = !this.P.bombDefused;
    else this.explode(); // Boom
  }
  override onCut(wire: string, mend: boolean) {
    // Disarm and untrap the box.
    if (wire === WIRE_DISARM) {
      if (!mend) this.P.bombDefused = true;
    } else if (!mend && !this.P.bombDefused) this.explode();
  }
  explode() {
    this.P.bomb!.detonate();
  }
}

export class PizzaBox extends Item {
  override type = "/obj/item/pizzabox";
  open = false;
  /** if FALSE, this pizza box will never open if it falls from a stack */
  canOpenOnFall = true;
  boxtag = "";
  boxes: PizzaBox[] = [];
  pizza: Item | null = null;
  bomb: Bombcore | null = null;
  /** If the bomb is counting down. */
  bombActive = false;
  /** If the bomb is inert. */
  bombDefused = true;
  /** How long before blowing the bomb. */
  bombTimer = 1;
  wires: PizzaWires | null = null;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override destroy() {
    this.unprocess();
    super.destroy();
  }

  /** The box on top of the pile, or this one */
  private topBox(): PizzaBox {
    return this.boxes.length ? this.boxes[this.boxes.length - 1] : this;
  }

  override updateIcon() {
    // Description
    let desc = String(resolvedVars(this.type).desc ?? "");
    if (this.open) {
      if (this.pizza) desc = `${desc} It appears to have a ${this.pizza.name} inside. Use your other hand to take it out.`;
      if (this.bomb) {
        desc = `${desc} Wait, what?! It has a ${this.bomb.name} inside!`;
        if (this.bombDefused) desc = `${desc} The bomb seems inert. Use your other hand to activate it.`;
        if (this.bombActive) desc = `${desc} It looks like it's about to go off!`;
      }
    } else {
      const box = this.topBox();
      if (this.boxes.length) desc = `A pile of boxes suited for pizzas. There appear to be ${this.boxes.length + 1} boxes in the pile.`;
      if (box.boxtag !== "") desc = `${desc} The ${this.boxes.length ? "top box" : "box"}'s tag reads: ${box.boxtag}`;
    }
    this.desc = desc;
    // Icon
    if (this.open) {
      this.iconState = this.pizza ? "pizzabox_messy" : "pizzabox_open";
      if (this.bomb) this.bomb.iconState = `pizzabomb_${this.bombActive ? "active" : "inactive"}`;
    } else this.iconState = "pizzabox";
    super.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.open) {
      if (this.pizza) o.push({ icon: this.pizza.icon, state: this.pizza.iconState, py: -3 });
      if (this.bomb) o.push({ icon: this.bomb.icon, state: this.bomb.iconState, py: 5 });
    } else {
      let currentOffset = 3;
      for (const P of this.boxes) {
        o.push({ icon: P.icon, state: P.iconState, py: currentOffset });
        currentOffset += 3;
      }
      if (this.topBox().boxtag !== "") o.push({ icon: this.icon, state: "pizzabox_tag", py: this.boxes.length * 3 });
    }
    return o;
  }
  /** worn_overlays(isinhands): an extra box per box in the pile */
  override inhandOverlays(hand: "l" | "r"): Overlay[] {
    const o = super.inhandOverlays(hand);
    const base = this.inhandOverlay(hand);
    if (!base) return o;
    let currentOffset = 2;
    for (let i = 0; i < this.boxes.length; i++) {
      o.push({ ...base, py: currentOffset });
      currentOffset += 2;
    }
    return o;
  }

  override attackSelf(user: Mob) {
    if (this.boxes.length > 0) return;
    this.open = !this.open;
    if (this.open && !this.bombDefused) {
      this.audibleMessage("<span class='warning'>*beep*</span>");
      this.bombActive = true;
      SSobj.processing.add(this);
    }
    this.updateIcon();
  }

  override attackHand(user: Mob): boolean {
    if (user.getInactiveHeld() !== this) return super.attackHand(user);
    if (this.open) {
      if (this.pizza) {
        user.putInHands(this.pizza);
        user.toChat(`<span class='notice'>You take ${e(this.pizza.name)} out of ${e(this.name)}.</span>`);
        this.pizza = null;
        this.updateIcon();
      } else if (this.bomb) {
        if (this.wires?.isAllCut() && this.bombDefused) {
          user.putInHands(this.bomb);
          user.toChat(`<span class='notice'>You carefully remove the ${e(this.bomb.name)} from ${e(this.name)}.</span>`);
          this.bomb = null;
          this.updateIcon();
          return true;
        }
        void this.trap(user);
      }
    } else if (this.boxes.length) {
      const topbox = this.boxes.pop()!;
      user.putInHands(topbox);
      user.toChat(`<span class='notice'>You remove the topmost ${e(this.name)} from the stack.</span>`);
      topbox.updateIcon();
      this.updateIcon();
      user.updateIcon();
    }
    return true;
  }
  /** Set the bomb's timer and arm it for the next opening */
  private async trap(user: Mob) {
    const bomb = this.bomb!;
    const n = await prompts.num(user, bomb.name, `Set the ${bomb.name} timer from ${BOMB_TIMER_MIN} to ${BOMB_TIMER_MAX}.`, this.bombTimer);
    if (this.destroyed || this.bomb !== bomb) return;
    // input() as num gives back the default when it's cancelled
    this.bombTimer = Math.max(BOMB_TIMER_MIN, Math.min(BOMB_TIMER_MAX, Math.ceil((n ?? this.bombTimer) / 2)));
    this.bombDefused = false;
    logBomber(`${keyName(user)} at ${areaCoord(user)} has trapped a ${this.name} at ${areaCoord(this)} with ${bomb.name} set to ${this.bombTimer * 2} seconds.`);
    bomb.adminlog = `The ${bomb.name} in ${this.name} that ${keyName(user)} activated has detonated!`;
    user.toChat(`<span class='warning'>You trap ${e(this.name)} with ${e(bomb.name)}.</span>`);
    this.updateIcon();
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (I instanceof PizzaBox) {
      const newbox = I;
      if (!this.open && !newbox.open) {
        const add = [newbox, ...newbox.boxes];
        if (!user.transferItemTo(newbox, this)) return true;
        this.boxes.push(...add);
        newbox.boxes = [];
        user.toChat(`<span class='notice'>You put ${e(newbox.name)} on top of ${e(this.name)}!</span>`);
        newbox.updateIcon();
        this.updateIcon();
        user.updateIcon();
        if (this.boxes.length >= 5) {
          if (prob(10 * this.boxes.length)) {
            user.toChat("<span class='danger'>You can't keep holding the stack!</span>");
            this.dispersePizzas();
          } else user.toChat("<span class='warning'>The stack is getting a little high...</span>");
        }
        return true;
      }
      user.toChat(`<span class='notice'>Close ${e(this.open ? this.name : newbox.name)} first!</span>`);
    } else if (I.isType(PIZZA) || I.isType("/obj/item/reagent_containers/food/snacks/customizable/pizza")) {
      if (this.open) {
        if (this.pizza) return user.toChat(`<span class='warning'>${e(this.name)} already has a ${e(this.pizza.name)}!</span>`), true;
        if (!user.transferItemTo(I, this)) return true;
        this.pizza = I;
        user.toChat(`<span class='notice'>You put ${e(I.name)} in ${e(this.name)}.</span>`);
        this.updateIcon();
        return true;
      }
    } else if (I.isType("/obj/item/bombcore/miniature/pizza")) {
      if (this.open && !this.bomb) {
        if (!user.transferItemTo(I, this)) return true;
        this.wires = new PizzaWires(this);
        this.bomb = I as Bombcore;
        user.toChat(`<span class='notice'>You put ${e(I.name)} in ${e(this.name)}. Sneeki breeki...</span>`);
        this.updateIcon();
        return true;
      } else if (this.bomb) user.toChat(`<span class='warning'>${e(this.name)} already has a bomb in it!</span>`);
    } else if (I.isType("/obj/item/pen")) {
      if (!this.open) {
        if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`), true;
        const box = this.topBox();
        return (async () => {
          box.boxtag += strippedInput(await prompts.text(user, box.name, `Write on ${box.name}'s tag:`, 30, ""), 30) ?? "";
          if (!(user instanceof Living) || !user.canUseTopic(this, true)) return true;
          user.toChat(`<span class='notice'>You write with ${e(I.name)} on ${e(this.name)}.</span>`);
          this.updateIcon();
          return true;
        })();
      }
    } else if (isWireTool(I)) {
      if (this.wires && this.bomb) this.wires.interact(user);
    } else if (I.isType("/obj/item/reagent_containers/food")) user.toChat("<span class='warning'>That's not a pizza!</span>");
    return super.attackBy(I, user, params);
  }

  process() {
    if (this.bombActive && !this.bombDefused && this.bombTimer > 0) {
      this.loc?.playSound("sound/items/timer.ogg", 50, false);
      this.bombTimer--;
    }
    if (this.bombActive && !this.bombDefused && this.bombTimer <= 0) {
      if (this.bomb && this.bomb.loc === this) {
        this.bomb.detonate();
        this.unprocess();
        this.qdel();
      }
    }
    if (!this.bombActive || this.bombDefused) {
      if (this.bombDefused && this.bomb && this.bomb.loc === this) {
        this.bomb.defuse();
        this.bombActive = false;
        this.unprocess();
      }
    }
  }

  override attack(target: Mob, user: Mob): unknown {
    const r = super.attack(target, user);
    if (this.boxes.length >= 3 && prob(25 * this.boxes.length)) this.dispersePizzas();
    return r;
  }
  /** throw_impact(): it never calls the parent, so a thrown box hits nothing */
  override throwImpact(_hitAtom: Atom, _TT: ThrownThing | null): boolean {
    if (this.boxes.length >= 2 && prob(20 * this.boxes.length)) this.dispersePizzas();
    return false;
  }

  /** step(): get_step() works from the outermost turf, so a box in the pile steps straight out of it */
  private static fall(A: Item, dir: number) {
    if (A.loc?.isTurf()) return void A.step(dir);
    const dest = A.getTurf()?.getStep(dir);
    if (dest && !dest.isBlocked(A)) A.forceMove(dest);
  }

  dispersePizzas() {
    this.visibleMessage("<span class='warning'>The pizzas fall everywhere!</span>");
    for (const P of [...this.boxes]) {
      let fallDir = pick(ALL_DIRS);
      PizzaBox.fall(P, fallDir);
      if (P.pizza && P.canOpenOnFall && prob(50)) {
        // rip pizza
        P.open = true;
        P.pizza.forceMove(P.getTurf());
        fallDir = pick(ALL_DIRS);
        PizzaBox.fall(P.pizza, fallDir);
        P.pizza = null;
        P.updateIcon();
      }
      this.boxes.splice(this.boxes.indexOf(P), 1);
    }
    this.updateIcon();
    if (this.loc instanceof Living) this.loc.updateIcon();
  }

  unprocess() {
    SSobj.processing.delete(this);
    this.wires?.destroy();
    this.wires = null;
    this.updateIcon();
  }
}

/** pizzabox/bomb: a random pizza with a bomb under it */
export class BombPizzaBox extends PizzaBox {
  override type = "/obj/item/pizzabox/bomb";
  override initialize() {
    super.initialize();
    this.pizza = world.spawn<Item>(pick(subtypesOf(PIZZA)), this);
    this.bomb = world.spawn<Bombcore>("/obj/item/bombcore/miniature/pizza", this);
    this.wires = new PizzaWires(this);
  }
}

/** The named pizzas: one inside and its name on the tag */
const NAMED: [string, string, string][] = [
  ["/obj/item/pizzabox/margherita", `${PIZZA}/margherita`, "Margherita Deluxe"],
  ["/obj/item/pizzabox/margherita/robo", `${PIZZA}/margherita/robo`, "Margherita Deluxe"],
  ["/obj/item/pizzabox/vegetable", `${PIZZA}/vegetable`, "Gourmet Vegatable"],
  ["/obj/item/pizzabox/mushroom", `${PIZZA}/mushroom`, "Mushroom Special"],
  ["/obj/item/pizzabox/meat", `${PIZZA}/meat`, "Meatlover's Supreme"],
  ["/obj/item/pizzabox/pineapple", `${PIZZA}/pineapple`, "Honolulu Chew"],
];
for (const [box, pizza, tag] of NAMED) {
  class NamedPizzaBox extends PizzaBox {
    override type = box;
    override initialize() {
      super.initialize();
      this.pizza = world.spawn<Item>(pizza, this);
      this.boxtag = tag;
    }
  }
  registerType(box, NamedPizzaBox);
}

/** pizzas here are weighted by chance to be someone's favorite */
const PIZZA_TYPES: Record<string, number> = {
  [`${PIZZA}/meat`]: 1,
  [`${PIZZA}/mushroom`]: 1,
  [`${PIZZA}/margherita`]: 1,
  [`${PIZZA}/sassysage`]: 0.8,
  [`${PIZZA}/vegetable`]: 0.8,
  [`${PIZZA}/pineapple`]: 0.5,
  [`${PIZZA}/donkpocket`]: 0.3,
  [`${PIZZA}/dank`]: 0.1,
};
/** pizza_preferences: everyone's favourite, by userkey, for the round */
const pizzaPreferences = new Map<string, string>();

/** An anomalous pizza box that, when opened, produces the opener's favorite kind of pizza. */
export class InfinitePizzaBox extends PizzaBox {
  override type = "/obj/item/pizzabox/infinite";
  override canOpenOnFall = false;
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.isType("/mob/dead/observer")) l.push("<span class='deadsay'>This pizza box is anomalous, and will produce infinite pizza.</span>");
    return l;
  }
  override attackSelf(user: Mob) {
    this.pizza?.qdel();
    this.pizza = null;
    if (user instanceof Human) this.attunePizza(user);
    super.attackSelf(user);
  }
  /** tonight on "proc names I never thought I'd type" */
  attunePizza(noms: Human) {
    const userkey = noms.userkey ?? "";
    if (!pizzaPreferences.get(userkey)) {
      pizzaPreferences.set(userkey, pickWeight(PIZZA_TYPES)!);
      if (hasQuirk(noms, "Ananas Affinity")) pizzaPreferences.set(userkey, `${PIZZA}/pineapple`);
      else if (hasQuirk(noms, "Ananas Aversion")) {
        const pineapplePizzaLiker = { ...PIZZA_TYPES };
        delete pineapplePizzaLiker[`${PIZZA}/pineapple`];
        pizzaPreferences.set(userkey, pickWeight(pineapplePizzaLiker)!);
      } else if (noms.mind?.assignedRole === "Botanist") pizzaPreferences.set(userkey, `${PIZZA}/dank`);
    }
    this.pizza = world.spawn<Item>(pizzaPreferences.get(userkey)!, this);
    // it's our favorite!
    if (this.pizza instanceof Snack) this.pizza.foodtype = noms.likedFood;
  }
}

registerType("/obj/item/pizzabox", PizzaBox);
registerType("/obj/item/pizzabox/bomb", BombPizzaBox);
registerType("/obj/item/pizzabox/infinite", InfinitePizzaBox);

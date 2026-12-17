// Kitchen carts. Ported from modules/food_and_drinks/kitchen_machinery/icecream_vat.dm (the ice cream vat and its
// cones), food_cart.dm (the food cart) and the creamatorium from game/objects/structures/morgue.dm.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Mob } from "../../engine/mob";
import { Item, ABSTRACT } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { BodyContainer } from "../machinery/station";
import { openUI, updateUIs, closeUIFor, type UIHost } from "../ui";
import { ReagentFlag } from "../reagents/reagent_flags";
import { sanitize } from "../util";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { newStack } from "../items/items";
import { Living } from "../mobs/living";
import { Reagents, REAGENTS } from "../reagents/holder";
import { ReagentContainer, Snack } from "../reagents/containers";
import { Storage } from "../items/storage";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;
const rname = (path: string) => REAGENTS.get(path)?.name ?? path.split("/").pop()!;
const R = (id: string) => `/datum/reagent/consumable/${id}`;

/** trans_id_to: move up to `amount` of one reagent */
function transferId(from: Reagents, to: Reagents, path: string, amount: number) {
  const entry = from.get(path);
  const n = Math.min(amount, from.amount(path), to.free);
  if (!entry || n <= 0) return 0;
  const data = entry.data;
  from.remove(path, n);
  to.add(path, n, data, from.chemTemp, true);
  return n;
}

// ---- ice cream ----
const VANILLA = 1, CHOCOLATE = 2, STRAWBERRY = 3, BLUE = 4, CUSTOM = 5, CONE_WAFFLE = 6, CONE_CHOC = 7;
const FLAVOUR_NAMES: Record<number, string> = { 1: "vanilla", 2: "chocolate", 3: "strawberry", 4: "blue", 5: "custom", 6: "waffle", 7: "chocolate" };
const INGREDIENTS: Record<number, string[]> = {
  [VANILLA]: [R("milk"), R("ice"), R("vanilla")],
  [CHOCOLATE]: [R("milk"), R("ice"), R("coco")],
  [STRAWBERRY]: [R("milk"), R("ice"), R("berryjuice")],
  [BLUE]: [R("milk"), R("ice"), R("ethanol/singulo")],
  [CUSTOM]: [R("milk"), R("ice")],
  [CONE_WAFFLE]: [R("flour"), R("sugar")],
  [CONE_CHOC]: [R("flour"), R("sugar"), R("coco")],
};
const VAT_REAGENTS = ["milk", "flour", "sugar", "ice", "coco", "vanilla", "berryjuice", "ethanol/singulo"].map(R);

export class IceCreamVat extends Machinery implements UIHost {
  override type = "/obj/machinery/icecream_vat";
  reagents!: Reagents;
  /** Scoops and cones left, indexed by the flavour numbers */
  products: number[] = [0, 5, 5, 5, 5, 5, 5, 5];
  dispenseFlavour = VANILLA;
  beaker: ReagentContainer | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [700, 500];
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(100, this, ReagentFlag.NoReact | ReagentFlag.OpenContainer);
    this.reagents.noReact = true;
    for (const r of VAT_REAGENTS) this.reagents.add(r, 6, null, 300, true);
  }
  get flavourName() {
    return FLAVOUR_NAMES[this.dispenseFlavour];
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    const row = (n: number, label: string, unit: string, ing: string, select: string) =>
      `<b>${label}:</b> ${select === "cone" ? link("cone", "<b>Dispense</b>", { n }) : link("select", "<b>Select</b>", { n })} ${link("make", "<b>Make</b>", { n, amount: 1 })} ${link("make", "<b>x5</b>", { n, amount: 5 })} ${this.products[n]} ${unit} left. (Ingredients: ${ing})<br>`;
    let html = `<b>ICE CREAM</b><br><div class='statusDisplay'><b>Dispensing: ${this.flavourName} icecream </b> <br><br>`;
    html += row(VANILLA, "Vanilla ice cream", "scoops", "milk, ice, vanilla", "select");
    html += row(STRAWBERRY, "Strawberry ice cream", "dollops", "milk, ice, berry juice", "select");
    html += row(CHOCOLATE, "Chocolate ice cream", "dollops", "milk, ice, coco powder", "select");
    html += row(BLUE, "Blue ice cream", "dollops", "milk, ice, singulo", "select");
    html += row(CUSTOM, "Custom ice cream", "dollops", "milk, ice, optional flavoring", "select");
    html += "</div><br><b>CONES</b><br><div class='statusDisplay'>";
    html += row(CONE_WAFFLE, "Waffle cones", "cones", "flour, sugar", "cone");
    html += row(CONE_CHOC, "Chocolate cones", "cones", "flour, sugar, coco powder", "cone");
    html += "</div><br>";
    if (this.beaker) {
      html += "<b>BEAKER CONTENT</b><br><div class='statusDisplay'>";
      for (const r of this.beaker.reagents.list) html += `${e(rname(r.type))}: ${Math.round(r.volume * 10) / 10}u<br>`;
      html += `${link("refill", "<b>Refill from beaker</b>")}</div>`;
    }
    html += "<br><b>VAT CONTENT</b><br>";
    for (const r of this.reagents.list) html += `${e(rname(r.type))}: ${Math.round(r.volume * 10) / 10}${link("dispose", "Purge", { path: r.type })}<BR>`;
    html += `${link("refresh", "Refresh")} ${link("close", "Close")}`;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const n = Number(params.n);
    switch (action) {
      case "select":
        if (!(n >= VANILLA && n <= CUSTOM)) return false;
        this.dispenseFlavour = n;
        this.visibleMessage(`<span class='notice'>${e(user.name)} sets ${e(this.name)} to dispense ${this.flavourName} flavoured ice cream.</span>`);
        return true;
      case "cone": {
        if (n !== CONE_WAFFLE && n !== CONE_CHOC) return false;
        const cone = FLAVOUR_NAMES[n];
        if (this.products[n] < 1) return user.toChat(`<span class='warning'>There are no ${cone} cones left!</span>`), true;
        this.products[n]--;
        world.spawn<IceCreamCone>("/obj/item/reagent_containers/food/snacks/icecream", this.getTurf()!).setConeType(cone);
        this.visibleMessage(`<span class='info'>${e(user.name)} dispenses a crunchy ${cone} cone from ${e(this.name)}.</span>`);
        return true;
      }
      case "make":
        if (!INGREDIENTS[n]) return false;
        this.make(user, n, Number(params.amount) === 5 ? 5 : 1);
        return true;
      case "dispose":
        this.reagents.remove(String(params.path), Infinity);
        return true;
      case "refill":
        this.refillFromBeaker();
        return true;
      case "refresh":
        return true;
      case "close":
        closeUIFor(user, this);
        return false;
    }
    return false;
  }
  make(user: Mob, kind: number, amount: number) {
    // Roughly what you'd get back from grinding it, so there's no duping
    const need = amount * 3;
    if (!INGREDIENTS[kind].every((r) => this.reagents.has(r, need))) return user.toChat("<span class='warning'>You don't have the ingredients to make this!</span>");
    for (const r of INGREDIENTS[kind]) this.reagents.remove(r, need);
    this.products[kind] += amount;
    this.visibleMessage(kind > CUSTOM ? `<span class='info'>${e(user.name)} cooks up some ${FLAVOUR_NAMES[kind]} cones.</span>` : `<span class='info'>${e(user.name)} whips up some ${FLAVOUR_NAMES[kind]} icecream.</span>`);
  }
  refillFromBeaker() {
    if (!this.beaker) return;
    for (const r of [...this.beaker.reagents.list]) {
      if (!VAT_REAGENTS.includes(r.type)) continue;
      transferId(this.beaker.reagents, this.reagents, r.type, r.volume);
      this.say("Internalizing reagent.");
      this.playSound("sound/items/drink.ogg", 25, true);
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof IceCreamCone) {
      if (item.iceCreamed) return user.toChat(`<span class='notice'>${e(item.name)} already has ice cream in it.</span>`), true;
      if (this.products[this.dispenseFlavour] <= 0) return user.toChat("<span class='warning'>There is not enough ice cream left!</span>"), true;
      this.visibleMessage(`<span class='info'>${e(user.name)} scoops delicious ${this.flavourName} ice cream into ${e(item.name)}.</span>`);
      this.products[this.dispenseFlavour]--;
      item.addIceCream(this.flavourName, this.beaker?.reagents.total ? this.beaker.reagents : null);
      if (item.reagents.total < 10) item.reagents.add(R("sugar"), 10 - item.reagents.total);
      updateUIs(this);
      return true;
    }
    if (item instanceof ReagentContainer && !(item.itemFlags & ABSTRACT) && item.isOpenContainer()) {
      // no afterattack
      if (!user.transferItemTo(item, this)) return true;
      this.replaceBeaker(user, item);
      user.toChat(`<span class='notice'>You add ${e(item.name)} to ${e(this.name)}.</span>`);
      updateUIs(this);
      return true;
    }
    // poured in by its afterattack
    if (item.isDrainable()) return false;
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.adjacent(this) || user.incapacitated()) return false;
    this.replaceBeaker(user, null);
    return true;
  }
  replaceBeaker(user: Mob | null, next: ReagentContainer | null) {
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      if (user && user.adjacent(this) && !user.isType("/mob/living/silicon") && !(user.isType("/mob/dead/observer") && user.hasUnlimitedAccess())) user.putInHands(this.beaker);
    }
    if (next) this.beaker = next;
    else {
      this.beaker = null;
      updateUIs(this);
    }
    return true;
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) newStack("/obj/item/stack/sheet/metal", this.loc, 4);
    this.qdel();
  }
  override destroy() {
    this.beaker?.forceMove(this.getTurf());
    this.beaker = null;
    super.destroy();
  }
}

export class IceCreamCone extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/icecream";
  iceCreamed = false;
  coneType = "waffle";
  /** The scoop on top, and its tint for custom flavours */
  scoop: { state: string; color?: string } | null = null;
  override initialize() {
    super.initialize();
    this.reagents.maxVolume = 20;
  }
  setConeType(cone: string) {
    this.coneType = cone;
    this.iconState = `icecream_cone_${cone}`;
    if (cone === "waffle") this.reagents.add(R("nutriment"), 1);
    else if (cone === "chocolate") this.reagents.add(R("coco"), 1);
    this.desc = `Delicious ${cone} cone, but no ice cream.`;
    return this;
  }
  addIceCream(flavour: string, from: Reagents | null = null) {
    this.name = `${flavour} icecream`;
    const add = (path: string, desc: string, fillingColor: string) => {
      this.desc = desc;
      this.reagents.add(path, 3);
      this.fillingColor = fillingColor;
    };
    switch (flavour) {
      case "vanilla":
        add(R("vanilla"), `A delicious ${this.coneType} cone filled with vanilla ice cream. All the other ice creams take content from it.`, "#ECE1C1");
        break;
      case "chocolate":
        add(R("coco"), `A delicious ${this.coneType} cone filled with chocolate ice cream. Surprisingly, made with real cocoa.`, "#93673B");
        break;
      case "strawberry":
        add(R("berryjuice"), `A delicious ${this.coneType} cone filled with strawberry ice cream. Definitely not made with real strawberries.`, "#EFB4B4");
        break;
      case "blue":
        add(R("ethanol/singulo"), `A delicious ${this.coneType} cone filled with blue ice cream. Made with real... blue?`, "#ACBCED");
        break;
      case "mob":
        add("/datum/reagent/liquidgibs", `A suspicious ${this.coneType} cone filled with bright red ice cream. That's probably not strawberry...`, "#EFB4B4");
        break;
      case "custom": {
        // consumable reagents have stronger taste so higher volume will allow non-food flavourings to break through better
        const master = from && from.total >= 4 ? from.majority() : null;
        if (master) {
          const name = rname(master);
          this.fillingColor = REAGENTS.get(master)?.color ?? this.fillingColor;
          this.name = `${name} icecream`;
          this.desc = `A delicious ${this.coneType} cone filled with artisanal icecream. Made with real ${name}. Ain't that something.`;
          from!.transferTo(this.reagents, 4);
          this.scoop = { state: "icecream_custom", color: REAGENTS.get(master)?.color };
        } else {
          this.name = "bland icecream";
          this.desc = `A delicious ${this.coneType} cone filled with anemic, flavorless icecream.You wonder why this was ever scooped..`;
          this.scoop = { state: "icecream_custom" };
        }
        break;
      }
    }
    if (flavour !== "custom") this.scoop = { state: `icecream_${flavour}` };
    this.iceCreamed = true;
    this.updateIcon();
  }
  addMobFlavor(m: Mob) {
    this.addIceCream("mob");
    this.name = `${m.name} icecream`;
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.scoop) o.push({ icon: this.icon, state: this.scoop.state, color: this.scoop.color });
    return o;
  }
}

/** The creamatorium: a crematorium that leaves ice cream behind. You horrible people */
export class Creamatorium extends BodyContainer {
  override type = "/obj/structure/bodycontainer/crematorium/creamatorium";
  override cremate(user: Mob) {
    if (this.isOpen || !this.contents.length) return super.cremate(user);
    const victims: Living[] = [];
    const walk = (a: { contents: unknown[] }) => {
      for (const c of a.contents) {
        if (c instanceof Living) victims.push(c);
        if (c && typeof c === "object" && "contents" in c) walk(c as { contents: unknown[] });
      }
    };
    walk(this);
    const cones = victims.map((victim) => {
      const cone = world.spawn<IceCreamCone>("/obj/item/reagent_containers/food/snacks/icecream", null).setConeType("waffle");
      cone.addMobFlavor(victim);
      return cone;
    });
    super.cremate(user);
    for (const cone of cones) cone.forceMove(this);
  }
}

// ---- the food cart ----
const STORAGE_CAPACITY = 30;
const LIQUID_CAPACIY = 200;
const MIXER_CAPACITY = 100;

/** food_cart.dm: drinks poured into glasses it sterilizes or makes from glass sheets, a mixer, and food kept by name */
export class FoodCart extends Machinery implements UIHost {
  override type = "/obj/machinery/food_cart";
  reagents!: Reagents;
  /** food_stored: never counted up, so the cart is never full */
  foodStored = 0;
  glasses = 0;
  portion = 10;
  /** stored_food: how many of each food by its sanitized name */
  storedFood = new Map<string, number>();
  mixer!: ReagentContainer;
  uiKind = "browse";
  uiSize: [number, number] = [500, 350];
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(LIQUID_CAPACIY, this, ReagentFlag.OpenContainer | ReagentFlag.NoReact);
    this.reagents.noReact = true;
    this.mixer = world.spawn<ReagentContainer>("/obj/item/reagent_containers", this, { volume: MIXER_CAPACITY });
    this.mixer.name = "Mixer";
  }
  override destroy() {
    this.mixer?.qdel();
    super.destroy();
  }
  isFull() {
    return this.foodStored >= STORAGE_CAPACITY;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    let html = `<br><b>STORED INGREDIENTS AND DRINKS</b><br><div class='statusDisplay'>Remaining glasses: ${this.glasses}<br>`;
    html += `Portion: ${link("portion", String(this.portion), {}, " data-prompt='How much drink do you want to dispense per glass?'")}<br>`;
    for (const r of this.reagents.list) {
      html += `${e(rname(r.type))}: ${r.volume} ${link("disposeI", "Purge", { path: r.type })}`;
      if (this.glasses > 0) html += link("pour", "Pour in a glass", { path: r.type });
      html += `${link("mix", "Add to the mixer", { path: r.type })}<br>`;
    }
    html += "</div><br><b>MIXER CONTENTS</b><br><div class='statusDisplay'>";
    for (const r of this.mixer.reagents.list) {
      html += `${e(rname(r.type))}: ${r.volume} ${link("transfer", "Transfer back", { path: r.type })}`;
      if (this.glasses > 0) html += link("m_pour", "Pour in a glass", { path: r.type });
      html += "<br>";
    }
    html += "</div><br><b>STORED FOOD</b><br><div class='statusDisplay'>";
    for (const [V, n] of this.storedFood) if (n > 0) html += `<b>${V}: ${n}</b> ${link("dispense", "Dispense", { name: V })}<br>`;
    html += `</div><br>${link("refresh", "Refresh")} ${link("close", "Close")}`;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const path = String(params.path ?? "");
    switch (action) {
      case "disposeI":
        this.reagents.delReagent(path);
        break;
      case "dispense": {
        const V = String(params.name);
        const n = this.storedFood.get(V) ?? 0;
        this.storedFood.set(V, n - 1);
        if (n <= 0) this.storedFood.set(V, 0);
        else {
          const O = this.contents.find((c) => c.isType("/obj") && sanitize(c.name) === V);
          if (O instanceof Item) O.forceMove(this.dropLocation());
        }
        break;
      }
      case "portion": {
        const n = Number(params.value);
        this.portion = Math.max(0, Math.min(50, Number.isFinite(n) ? n : 0));
        break;
      }
      case "pour":
      case "m_pour": {
        if (this.glasses-- <= 0) {
          user.toChat("<span class='warning'>There are no glasses left!</span>");
          this.glasses = 0;
        } else {
          const DG = world.spawn<ReagentContainer>("/obj/item/reagent_containers/food/drinks/drinkingglass", this.loc);
          transferId(action === "pour" ? this.reagents : this.mixer.reagents, DG.reagents, path, this.portion);
        }
        break;
      }
      case "mix":
        if (transferId(this.reagents, this.mixer.reagents, path, this.portion) === 0) user.toChat(`<span class='warning'>${e(this.mixer.name)} is full!</span>`);
        break;
      case "transfer":
        if (transferId(this.mixer.reagents, this.reagents, path, this.portion) === 0) user.toChat(`<span class='warning'>${e(this.name)} is full!</span>`);
        break;
      case "close":
        closeUIFor(user, this);
        return false;
    }
    return true;
  }
  /** Count one more of a food by its name */
  private store(S: Snack) {
    const k = sanitize(S.name);
    this.storedFood.set(k, (this.storedFood.get(k) ?? 0) + 1);
  }
  override async attackBy(O: Item, user: Mob) {
    if (O.toolBehaviour === "wrench") {
      await this.defaultUnfastenWrench(user, O, 0);
      return true;
    }
    if (O.isType("/obj/item/reagent_containers/food/drinks/drinkingglass")) {
      // only an empty glass
      if (!(O as ReagentContainer).reagents.total) {
        O.qdel();
        this.glasses++;
        user.toChat(`<span class='notice'>${e(this.name)} accepts the drinking glass, sterilizing it.</span>`);
      }
    } else if (O instanceof Snack) {
      if (this.isFull()) user.toChat(`<span class='warning'>${e(this.name)} is at full capacity.</span>`);
      else {
        if (!user.transferItemTo(O, this)) return true;
        this.store(O);
      }
    } else if (O.isType("/obj/item/stack/sheet/glass")) {
      const G = O as Item & { amount: number; use(n: number): boolean };
      if (G.amount >= 1) {
        G.use(1);
        this.glasses += 4;
        user.toChat(`<span class='notice'>${e(this.name)} accepts a sheet of glass.</span>`);
      }
    } else if (O.isType("/obj/item/storage/bag/tray") && O instanceof Storage) {
      for (const S of [...O.contents]) {
        if (!(S instanceof Snack)) continue;
        if (this.isFull()) {
          user.toChat(`<span class='warning'>${e(this.name)} is at full capacity.</span>`);
          break;
        }
        // COMSIG_TRY_STORAGE_TAKE
        S.forceMove(this);
        O.removeFromStorage(S, user);
        this.store(S);
      }
    } else if (O.isDrainable()) return false;
    else {
      const r = await super.attackBy(O, user);
      updateUIs(this);
      return r;
    }
    updateUIs(this);
    return false;
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) newStack("/obj/item/stack/sheet/metal", this.loc, 4);
    this.qdel();
  }
}

registerType("/obj/machinery/icecream_vat", IceCreamVat);
registerType("/obj/item/reagent_containers/food/snacks/icecream", IceCreamCone);
registerType("/obj/structure/bodycontainer/crematorium/creamatorium", Creamatorium);
registerType("/obj/machinery/food_cart", FoodCart);

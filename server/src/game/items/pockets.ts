// Clothing pockets, from datums/components/storage/concrete/pockets.dm and clothing.dm pocket_storage_component_path.
// Boots hide a knife or a pen, fedoras and taqiyahs keep one small thing, the Russian helmet holds a bottle, and the
// pocket protector carries pens on whatever jumpsuit it's clipped to. The stored items live in a hidden pocket inside
// the clothing. Boots and helmets are quickdraw: alt click pulls the first item straight into your hand.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, WEIGHT_CLASS_NORMAL, WEIGHT_CLASS_SMALL, WEIGHT_CLASS_TINY } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { defineType, resolvedVars } from "../../engine/typetree";
import { Storage, generateHoldDesc } from "./storage";
import { registerUI } from "../ui";
import { Clothing } from "./items";
import { Accessory } from "./uniforms";

interface PocketKind {
  maxItems: number;
  maxWClass: number;
  maxCombined: number;
  attackHandInteract: boolean;
  quickdraw: boolean;
  silent: boolean;
  canHold?: string[];
  cantHold?: string[];
  exceptionHold?: string[];
}

const SHOE_HOLD = ["/obj/item/kitchen/knife", "/obj/item/switchblade", "/obj/item/pen", "/obj/item/scalpel", "/obj/item/reagent_containers/syringe", "/obj/item/dnainjector", "/obj/item/reagent_containers/hypospray/medipen", "/obj/item/reagent_containers/dropper", "/obj/item/implanter", "/obj/item/screwdriver", "/obj/item/weldingtool/mini", "/obj/item/firing_pin"];
const BASE: PocketKind = { maxItems: 2, maxWClass: WEIGHT_CLASS_NORMAL, maxCombined: 50, attackHandInteract: true, quickdraw: false, silent: false };
const SMALL: PocketKind = { ...BASE, maxItems: 1, maxWClass: WEIGHT_CLASS_SMALL, attackHandInteract: false };
const FEDORA: PocketKind = { ...SMALL, exceptionHold: ["/obj/item/katana", "/obj/item/toy/katana", "/obj/item/nullrod/claymore/katana", "/obj/item/energy_katana", "/obj/item/gun/ballistic/automatic/tommygun"] };
const SHOES: PocketKind = { ...BASE, attackHandInteract: false, quickdraw: true, silent: true, canHold: SHOE_HOLD, cantHold: ["/obj/item/screwdriver/power"] };
const KINDS: Record<string, PocketKind> = {
  "/datum/component/storage/concrete/pockets": BASE,
  "/datum/component/storage/concrete/pockets/small": SMALL,
  "/datum/component/storage/concrete/pockets/tiny": { ...BASE, maxItems: 1, maxWClass: WEIGHT_CLASS_TINY, attackHandInteract: false },
  "/datum/component/storage/concrete/pockets/small/fedora": FEDORA,
  // so the detectives would discover pockets in their hats
  "/datum/component/storage/concrete/pockets/small/fedora/detective": { ...FEDORA, attackHandInteract: true },
  "/datum/component/storage/concrete/pockets/shoes": SHOES,
  "/datum/component/storage/concrete/pockets/shoes/clown": { ...SHOES, canHold: [...SHOE_HOLD, "/obj/item/bikehorn"] },
  // Same items as a PDA
  "/datum/component/storage/concrete/pockets/pocketprotector": { ...BASE, maxItems: 3, maxWClass: WEIGHT_CLASS_TINY, canHold: ["/obj/item/pen", "/obj/item/toy/crayon", "/obj/item/lipstick", "/obj/item/flashlight/pen", "/obj/item/clothing/mask/cigarette"] },
  "/datum/component/storage/concrete/pockets/helmet": { ...BASE, quickdraw: true, maxCombined: 6, canHold: ["/obj/item/reagent_containers/food/drinks/bottle/vodka", "/obj/item/reagent_containers/food/drinks/bottle/molotov", "/obj/item/reagent_containers/food/drinks/drinkingglass", "/obj/item/ammo_box/a762"] },
};

const POCKET = "/obj/item/clothing_pocket";
defineType(POCKET, "/obj/item", { name: "pocket", icon: "icons/obj/clothing/accessories", iconState: "", wClass: 1 });

export class ClothingPocket extends Storage {
  override type = POCKET;
  override rustleSound = false;
  override attackHandInteract = true;
  quickdraw = false;
  get owner(): Item | null {
    return this.loc instanceof Item ? this.loc : null;
  }
  configure(k: PocketKind) {
    this.storageSlots = k.maxItems;
    this.maxWClass = k.maxWClass;
    this.maxCombinedWClass = k.maxCombined;
    this.attackHandInteract = k.attackHandInteract;
    this.quickdraw = k.quickdraw;
    this.silentStorage = k.silent;
    this.canHold = k.canHold ?? null;
    this.cantHold = k.cantHold ?? null;
    this.exceptionHold = k.exceptionHold ?? null;
  }
  override uiTitle() {
    return this.hostName();
  }
  protected override hostName() {
    return this.owner?.name ?? this.name;
  }
  /** handle_item_insertion(): silent pockets tell you quietly */
  override handleItemInsertion(item: Item, preventWarning: boolean, user: Mob | null): boolean {
    if (!super.handleItemInsertion(item, preventWarning, user)) return false;
    if (user && this.silentStorage && !preventWarning) user.toChat(`<span class='notice'>You discreetly slip ${e(item.name)} into ${e(this.hostName())}.${this.quickdraw ? ` Alt-click ${e(this.hostName())} to remove it.` : ""}</span>`);
    return true;
  }
}
registerType(POCKET, ClothingPocket);

/** weightclass2text() */
const weightClassText = (w: number) => ["", "tiny", "small", "normal-sized", "bulky", "huge", "gigantic"][w] ?? "";

// clothing/examine(): how its pockets open, what they hold, quickdraw and silence
Clothing.pocketExamine = (C) => {
  const own = C.contents.find((x) => x instanceof ClothingPocket) as ClothingPocket | undefined;
  const k = pocketKind(C);
  if (!own && !k) return null;
  const attackHandInteract = own ? own.attackHandInteract : k!.attackHandInteract;
  const maxItems = own ? own.storageSlots : k!.maxItems;
  const maxWClass = own ? own.maxWClass : k!.maxWClass;
  const canHold = own ? own.canHold : k!.canHold ?? null;
  const quickdraw = own ? own.quickdraw : k!.quickdraw;
  const silent = own ? own.silentStorage : k!.silent;
  const name = e(C.name);
  let out = "<span class='notice'>";
  out += attackHandInteract ? `${name}'s storage opens when clicked.\n` : `${name}'s storage opens when dragged to yourself.\n`;
  const items = maxItems === 1 ? "item" : "items";
  if (canHold?.length) out += `${name} can store ${maxItems} <a href='#' data-action='ui' data-ui='pockets' data-act='show_valid_pocket_items' data-id='${C.id}'>${items}</a>.\n`;
  else out += `${name} can store ${maxItems} ${items} that are ${weightClassText(maxWClass)} or smaller.\n`;
  if (quickdraw) out += `You can quickly remove an item from ${name} using Alt-Click.\n`;
  if (silent) out += `Adding or removing items from ${name} makes no noise.\n`;
  return `${out}</span>`;
};

// handle_show_valid_items(): the examine link lists what fits
registerUI("pockets", (p, action, params) => {
  const C = world.get(Number(params.id));
  if (action !== "show_valid_pocket_items" || !p.mob || !(C instanceof Clothing)) return;
  const k = pocketKind(C);
  if (!k?.canHold) return;
  p.mob.toChat(`<span class='notice'>${e(C.name)} can hold: ${generateHoldDesc(k.canHold)}</span>`);
});

/** pocket_storage_component_path: the kind of pockets this clothing has */
function pocketKind(c: Atom): PocketKind | null {
  const path = resolvedVars(c.type).pocketStorageComponentPath as { $type?: string } | string | null | undefined;
  return KINDS[typeof path === "string" ? path : path?.$type ?? ""] ?? null;
}

/** The clothing's own pocket, made on first use */
function ownPocket(c: Atom): ClothingPocket | null {
  if (!(c instanceof Clothing)) return null;
  const existing = c.contents.find((x) => x instanceof ClothingPocket) as ClothingPocket | undefined;
  if (existing) return existing;
  const kind = pocketKind(c);
  if (!kind) return null;
  const p = world.spawn<ClothingPocket>(POCKET, c);
  p.configure(kind);
  return p;
}

/** The pocket that handles clicks on this atom: its own, or (TakeComponent) its attached accessory's */
export function pocketOf(c: Atom): ClothingPocket | null {
  const own = ownPocket(c);
  if (own) return own;
  const acc = c instanceof Clothing ? c.attachedAccessory : null;
  return acc ? ownPocket(acc) : null;
}

// Full pocket protectors come with pens, the cosmetology one with lipstick
export class PocketProtector extends Accessory {
  override type = "/obj/item/clothing/accessory/pocketprotector";
  override initialize() {
    super.initialize();
    const p = ownPocket(this);
    if (!p) return;
    if (this.isType("/obj/item/clothing/accessory/pocketprotector/full")) for (const t of ["/obj/item/pen/red", "/obj/item/pen", "/obj/item/pen/blue"]) world.spawn(t, p);
    else if (this.isType("/obj/item/clothing/accessory/pocketprotector/cosmetology")) for (let i = 0; i < 3; i++) world.spawn("/obj/item/lipstick/random", p);
  }
}
registerType("/obj/item/clothing/accessory/pocketprotector", PocketProtector);

// attackby(): insert, swallow the click when full, otherwise let the clothing handle it
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (out.handled || item === target) return;
  const p = pocketOf(target);
  if (!p || item instanceof ClothingPocket) return;
  if (user.isType("/mob/living/silicon/robot")) return;
  if (p.canInsert(item, user, true)) {
    p.storageInsert(item, user);
    out.handled = true;
  } else if (p.contents.length >= p.storageSlots) out.handled = true;
});

// on_attack_hand(): pockets that open on a click do so while you wear or hold the clothing
world.events.on("preAttackHand", (target: Atom, user: Mob, out: { handled: boolean }) => {
  const p = pocketOf(target);
  if (!p || !p.attackHandInteract || target.loc !== user) return;
  out.handled = true;
  if (user.viewingStorage === p) return p.closeStorage(user);
  if (p.locked) return user.toChat(`<span class='warning'>${e(target.name)} seems to be locked!</span>`);
  p.openStorage(user);
});

// on_alt_click(): quickdraw pulls the first thing into your hand, other pockets open
world.events.on("preAltClick", (target: Atom, user: Mob, out: { handled: boolean }) => {
  const p = ownPocket(target);
  if (!p || !user.isType("/mob/living") || (!user.adjacent(target) && !user.holds(target))) return;
  out.handled = true;
  if (!p.quickdraw) {
    p.openStorage(user);
    target.playSound("rustle", 50, true, -5);
    return;
  }
  if (user.incapacitated()) return;
  const i = p.contents.find((c) => c instanceof Item) as Item | undefined;
  if (!i) return;
  i.forceMove(user.getTurf());
  if (!user.putInHands(i)) return user.toChat(`<span class='notice'>You fumble for ${e(i.name)} and it falls on the floor.</span>`);
  user.visibleMessage(`<span class='warning'>${e(user.name)} draws ${e(i.name)} from ${e(target.name)}!</span>`, `<span class='notice'>You draw ${e(i.name)} from ${e(target.name)}.</span>`);
});

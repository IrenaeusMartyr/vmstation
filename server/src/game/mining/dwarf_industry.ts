// The dwarfs' industry, ported from tgstation PR #27761 ("Adds Lavaland dwarfs", AGPLv3; sprites CC-BY-SA 3.0):
// blacksmithing (smelter, clay molds, anvil, smith's hammer, the parts and what dwarfs craft from them), clay and
// adamantine in the rock, the brewing barrel and its ale, the royal scepter's mandates, fort-in-a-box capsules,
// the fortress's bows and quiver (2017 /tg/ code the fort map uses), the broom and a few smaller bits
import { Helmet } from "../items/uniforms";
import { BulletAct } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType, patchType, typeExists, isSubtype } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Clothing, Stack, addStackRecipes } from "../items/items";
import { TwoHanded } from "../items/gear";
import { Shield } from "../combat/shields";
import { BallisticGun, AmmoBox, AmmoCasing, Projectile } from "../combat/weapons";
import { GlassContainer, Drink } from "../reagents/containers";
import { Reagents, REAGENTS } from "../reagents/holder";
import { ReagentMethod, Reagent, createReagent, registerReagent, type ReagentMob } from "../reagents/reagent";
import { EthanolReagent } from "../reagents/alcohol_reagents";
import { SurvivalCapsule, SHELTERS } from "./shelters";
import { EXTRA_MINERALS } from "./mining";
import { isDwarf, MigrantSpawner, dwarves } from "./dwarves";
import { seedify } from "../botany/seeds";
import { Living } from "../mobs/living";
import { registerUI } from "../ui";
import { HolosignCreator } from "../items/holosign";
import { rand } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const DWARF_ICONS = "icons/vm/dwarf";
const SMITH_ICON = `${DWARF_ICONS}/obj/blacksmithing.dmi`;
const R = (id: string) => `/datum/reagent/${id}`;

// ================= molten metals =================
// New reagents for the metals that had none
defineType(R("diamond"), "/datum/reagent", {
  name: "Diamond",
  description: "A girl's best friend.",
  reagentState: 2,
  color: "#B9F2FF",
  tasteDescription: "your wallet dying inside",
});
defineType(R("adamantine"), "/datum/reagent", {
  name: "Adamantine",
  description: "STRIKE THE EARTH",
  reagentState: 2,
  color: "#90EE90",
  tasteDescription: "demons",
});

/** The blacksmithing vars the PR gave every reagent: what a mold of it becomes and how good a tool it makes */
interface SmithStats {
  attackForce: number;
  /** armour_penetration */
  penetration: number;
  sharp: boolean;
  /** How fast a pickaxe of it digs (deciseconds, a normal pickaxe is 40) */
  pickSpeed: number;
  /** A good blunt weapon */
  blunt: boolean;
  /** What a bar mold of it turns into */
  produceType: string;
  /** Integrity lost per hit */
  durability: number;
  /** The PR recoloured iron and uranium; the metal's colour on smithed things */
  color?: string;
}
const DEFAULT_STATS: SmithStats = { attackForce: 5, penetration: 0, sharp: false, pickSpeed: 40, blunt: false, produceType: "/obj/item/stack/ore/slag", durability: 10 };
const SMITH_STATS: Record<string, Partial<SmithStats>> = {
  [R("iron")]: { produceType: "/obj/item/stack/sheet/metal", color: "#E6E7E8", attackForce: 15, pickSpeed: 40, durability: 8 },
  [R("gold")]: { produceType: "/obj/item/stack/sheet/mineral/gold", attackForce: 10, pickSpeed: 30, durability: 10, penetration: 35 },
  [R("silver")]: { produceType: "/obj/item/stack/sheet/mineral/silver", attackForce: 10, pickSpeed: 35, durability: 8, blunt: true, penetration: 25 },
  [R("diamond")]: { produceType: "/obj/item/stack/sheet/mineral/diamond", attackForce: 15, pickSpeed: 8, penetration: 25, sharp: true, durability: 6 },
  [R("adamantine")]: { produceType: "/obj/item/stack/sheet/mineral/adamantine", attackForce: 20, pickSpeed: 3, penetration: 40, sharp: true, durability: 4 },
  [R("uranium")]: { produceType: "/obj/item/stack/sheet/mineral/uranium", color: "#00FF00", attackForce: 2, pickSpeed: 15, durability: 13, blunt: true },
  [R("bluespace")]: { attackForce: 1, pickSpeed: 80, durability: 50 },
  [R("toxin/plasma")]: { produceType: "/obj/item/stack/sheet/mineral/plasma", attackForce: 10, pickSpeed: 25 },
};
export function smithStats(reagent: string): SmithStats {
  const own = SMITH_STATS[reagent] ?? {};
  const medicine = reagent.startsWith(R("medicine")) ? { durability: 50 } : {};
  return { ...DEFAULT_STATS, ...medicine, ...own };
}
const reagentName = (p: string) => REAGENTS.get(p)?.name ?? p.split("/").pop()!;
const reagentColor = (p: string) => smithStats(p).color ?? REAGENTS.get(p)?.color ?? "#888888";

// on_smelt(): what a thing melts down into
defineType("/obj/item/stack/ore/adamantine", "/obj/item/stack/ore", {
  name: "adamantine ore",
  iconState: "Adamantine ore",
  itemState: "Adamantine ore",
  singularName: "adamantine ore chunk",
  points: 0,
  refinedType: null,
  mergeType: { $type: "/obj/item/stack/ore/adamantine" },
});
const SMELTS_INTO: [string, string][] = [
  ["/obj/item/stack/ore/uranium", R("uranium")],
  ["/obj/item/stack/ore/iron", R("iron")],
  ["/obj/item/stack/ore/plasma", R("toxin/plasma")],
  ["/obj/item/stack/ore/silver", R("silver")],
  ["/obj/item/stack/ore/gold", R("gold")],
  ["/obj/item/stack/ore/diamond", R("diamond")],
  ["/obj/item/stack/ore/bluespace_crystal", R("bluespace")],
  ["/obj/item/stack/ore/adamantine", R("adamantine")],
  ["/obj/item/grown/log", R("ash")],
];
export function onSmelt(item: Atom): string | null {
  return SMELTS_INTO.find(([p]) => isSubtype(item.type, p))?.[1] ?? null;
}

/** smelted_material: an item made of a metal hurts with it, and wears out */
type Smelted = Item & { smeltedMaterial?: string | null };
world.events.on("meleeHit", (target: Living, item: Smelted) => {
  const m = item.smeltedMaterial;
  if (!m || item.destroyed) return;
  // reaction_mob(M, TOUCH, 30)
  const dose = new Reagents(30, null);
  dose.add(m, 30, null, 300, true);
  dose.reaction(target, ReagentMethod.Touch);
  item.takeDamage(smithStats(m).durability, "brute", "melee", false);
});
world.events.on("objDestroyed", (o: Atom) => {
  if ((o as Smelted).smeltedMaterial) o.getTurf()?.visibleMessage?.(`<span class='danger'>${e(o.name)} breaks apart!</span>`);
});

const dwarvesOnly = (user: Mob) => {
  if (isDwarf(user)) return true;
  user.toChat("You don't comprehend this tool well enough to use it.");
  return false;
};

// ================= the smelter =================
defineType("/obj/machinery/smelter", "/obj/machinery", {
  name: "smelter",
  desc: "An old Sendarian tool.",
  icon: SMITH_ICON,
  iconState: "smelter",
  density: true,
  anchored: true,
  usePower: 0,
});
export class Smelter extends Machinery {
  override type = "/obj/machinery/smelter";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (!dwarvesOnly(user)) return true;
    const result = onSmelt(item);
    if (!result) return super.attackBy(item, user, params);
    user.toChat(`You smelt ${e(item.name)}.`);
    if (item instanceof Stack && item.amount > 1) item.use(1);
    else {
      user.unequip(item, true);
      item.qdel();
    }
    const bucket = world.spawn<GlassContainer>("/obj/item/reagent_containers/glass/bucket", this.getTurf());
    bucket.reagents.add(result, 75, null, 1000);
    bucket.name = `bucket of ${reagentName(result)}`;
    return true;
  }
}
registerType("/obj/machinery/smelter", Smelter);

// ================= clay molds =================
defineType("/obj/item/reagent_containers/glass/mold", "/obj/item/reagent_containers/glass", {
  name: "mold",
  desc: "A clay mold.",
  icon: SMITH_ICON,
  iconState: "mold1",
  volume: 25,
  amountPerTransferFromThis: 25,
});
const MOLDS: [string, string, string, string | null][] = [
  ["sword", "sword mold", "A clay mold of a sword blade.", "blade"],
  ["hammer", "hammer head mold", "A clay mold of a hammer head.", "hammer_head"],
  ["pickaxe", "pickaxe mold", "A clay mold of a pickaxe head.", "pickaxe_head"],
  ["shovel", "shovel mold", "A clay mold of a shovel head.", "shovel_head"],
  ["helmet", "helmet mold", "A clay mold of a helmet.", "helmet_plating"],
  ["armor", "armor mold", "A clay mold of armor plating.", "armor_plating"],
  ["shield", "shield mold", "A clay mold of a shield backing.", "shield_backing"],
  ["crossbow", "crossbow mold", "A clay mold of a crossbow base.", "crossbow_base"],
  ["bar", "bar mold", "A clay mold of a bar.", null],
];
const MOLD_STATE: Record<string, string> = { sword: "mold_blade", hammer: "mold_blade", pickaxe: "mold_pickaxe", bar: "mold1" };
for (const [id, name, desc, result] of MOLDS) {
  defineType(`/obj/item/reagent_containers/glass/mold/${id}`, "/obj/item/reagent_containers/glass/mold", {
    name,
    desc,
    iconState: MOLD_STATE[id] ?? "mold_shovel",
    produceType: result ? `/obj/item/mold_result/${result}` : null,
  });
}
export class Mold extends GlassContainer {
  override type = "/obj/item/reagent_containers/glass/mold";
  produceType: string | null = null;
  /** get_master_reagent() */
  master(): Reagent | null {
    return this.reagents?.masterReagent() ?? null;
  }
}
registerType("/obj/item/reagent_containers/glass/mold", Mold);

// Clay: a mineral sheet you shape into molds
defineType("/obj/item/stack/sheet/mineral/clay", "/obj/item/stack/sheet/mineral", {
  name: "clay",
  icon: `${DWARF_ICONS}/obj/mining.dmi`,
  iconState: "sheet-clay",
  itemState: "sheet-clay",
  singularName: "clay",
  mergeType: { $type: "/obj/item/stack/sheet/mineral/clay" },
  novariants: true,
});
addStackRecipes(
  "/obj/item/stack/sheet/mineral/clay",
  "clay_recipes",
  ["bar", "pickaxe", "sword", "shovel", "armor", "helmet", "hammer", "shield", "crossbow"].map((id) => ({
    title: id === "hammer" ? "warhammer mold" : `${id} mold`,
    result: `/obj/item/reagent_containers/glass/mold/${id}`,
    cost: 1,
  })),
);

// ================= the anvil and the smith's hammer =================
defineType("/obj/item/smith_hammer", "/obj/item", {
  name: "smith's hammer",
  desc: "John was here.",
  icon: SMITH_ICON,
  iconState: "hammer",
  force: 10,
  wClass: 1,
});
defineType("/obj/machinery/anvil", "/obj/machinery", {
  name: "anvil",
  desc: "Goodman Durnik, is that you?",
  icon: SMITH_ICON,
  iconState: "anvil",
  density: true,
  anchored: false,
  usePower: 0,
});
const FULL_CAST = 25;
export class Anvil extends Machinery {
  override type = "/obj/machinery/anvil";
  currentMold: Mold | null = null;

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (!dwarvesOnly(user)) return true;
    if (item instanceof Mold && !this.currentMold) {
      const r = item.master();
      if (r && r.volume >= FULL_CAST - 0.01) {
        if (!user.unequip(item)) return true;
        user.toChat(`You place ${e(item.name)} on ${e(this.name)}.`);
        item.forceMove(this);
        this.currentMold = item;
        this.updateIcon();
        return true;
      }
      user.toChat(r?.volume ? "There's not enough in the mold to make a full cast!" : "There's nothing in the mold!");
      return true;
    }
    if (!item.isType("/obj/item/smith_hammer")) return super.attackBy(item, user, params);
    const mold = this.currentMold;
    if (!mold) {
      user.toChat("There's nothing in the mold!");
      return true;
    }
    user.toChat("You break the result out of the mold.");
    const t = this.getTurf()!;
    // The mold survives: a fresh one of the same kind comes out with the cast
    world.spawn(mold.type, t);
    const r = mold.master();
    if (r) {
      if (mold.produceType && typeExists(mold.produceType)) {
        const part = world.spawn<MoldResult>(mold.produceType, t);
        part.postSmithing(r.type);
      } else {
        const bars = world.spawn<Stack>(smithStats(r.type).produceType, t);
        if (bars instanceof Stack) bars.amount = 5;
      }
      log(LogCategory.Game, `${user.userkey} cast ${reagentName(r.type)} in ${mold.name}`);
    }
    this.currentMold = null;
    mold.qdel();
    this.updateIcon();
    return true;
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.currentMold) o.push({ icon: SMITH_ICON.replace(/\.dmi$/, ""), state: this.currentMold.iconState, layer: 0.1 });
    return o;
  }
}
registerType("/obj/machinery/anvil", Anvil);

// ================= mold results =================
defineType("/obj/item/mold_result", "/obj/item", {
  name: "molten blob",
  desc: "A hardened blob of ore. You shouldn't be seeing this.",
  icon: SMITH_ICON,
  iconState: "blob_base",
  wClass: 3,
  maxIntegrity: 200,
});
const RESULTS: [string, string, string, string][] = [
  ["blade", "blade", "A blade made of ", "sword_blade"],
  ["hammer_head", "hammer head", "A hammer head made of ", "hammer_head"],
  ["armor_plating", "armor plating", "Armor plating made of ", "armor"],
  ["helmet_plating", "helmet plating", "Helmet plating made of ", "helmet"],
  ["crossbow_base", "crossbow base", "Crossbow base made of ", "dwarf_crossbow"],
  ["shield_backing", "shield backing", "Shield backing made of ", "dwarf_shield"],
  ["pickaxe_head", "pickaxe head", "A pickaxe head made of ", "pickaxe_head"],
  ["shovel_head", "shovel head", "A shovel head made of ", "shovel_head"],
];
for (const [id, name, desc, state] of RESULTS) {
  defineType(`/obj/item/mold_result/${id}`, "/obj/item/mold_result", {
    name,
    desc,
    iconState: state,
    moldType: id === "pickaxe_head" || id === "shovel_head" ? "digging" : "offensive",
  });
}
export class MoldResult extends Item {
  override type = "/obj/item/mold_result";
  materialType = "unobtanium";
  moldType = "blob";
  pickaxeSpeed = 0;
  attackAmt = 0;
  bluntBonus = false;
  smeltedMaterial: string | null = null;
  /** post_smithing(): takes on the metal's name, colour and strength */
  postSmithing(reagent: string) {
    const s = smithStats(reagent);
    const name = reagentName(reagent);
    this.smeltedMaterial = reagent;
    this.name = `${name} ${this.name}`;
    this.materialType = name;
    this.color = reagentColor(reagent);
    this.armourPenetration = s.penetration;
    this.attackAmt = s.attackForce;
    // Stabbing people with the piece itself; build the full tool for full force
    this.force = s.attackForce * 0.6;
    this.desc += `${name}.`;
    if (this.moldType === "digging") this.pickaxeSpeed = s.pickSpeed;
    if (s.sharp) this.sharpness = 1;
    if (s.blunt) this.bluntBonus = true;
  }
}
registerType("/obj/item/mold_result", MoldResult);

/** CheckParts() for smithed things: the part in it gives the name, stats and a coloured overlay */
interface SmithedThing extends Item {
  smeltedMaterial: string | null;
  partOverlay: Overlay | null;
}
function takePart<T extends MoldResult>(thing: SmithedThing, parts: Atom[], path: string, state: string): T | null {
  const part = parts.find((p) => p.isType(path)) as T | undefined;
  if (!part) return null;
  thing.partOverlay = { icon: SMITH_ICON.replace(/\.dmi$/, ""), state, color: part.color ?? undefined, layer: 0.1 };
  thing.smeltedMaterial = part.smeltedMaterial;
  thing.maxIntegrity = thing.objIntegrity = 200;
  thing.updateIcon();
  return part;
}
const withPart = (base: Overlay[], thing: SmithedThing) => (thing.partOverlay ? [...base, thing.partOverlay] : base);

defineType("/obj/item/smithed_sword", "/obj/item", {
  name: "unobtanium broadsword",
  desc: "A broadsword made of unobtanium, you probably shouldn't be seeing this.",
  attackVerb: ["attacked", "slashed", "stabbed", "sliced", "torn", "ripped", "diced", "cut"],
  icon: "icons/obj/items_and_weapons.dmi",
  iconState: "claymore",
  itemState: "claymore",
  lefthandFile: "icons/mob/inhands/weapons/swords_lefthand.dmi",
  righthandFile: "icons/mob/inhands/weapons/swords_righthand.dmi",
  wClass: 3,
});
export class SmithedSword extends Item implements SmithedThing {
  override type = "/obj/item/smithed_sword";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const b = takePart(this, parts, "/obj/item/mold_result/blade", "sword_blade");
    if (!b) return;
    this.name = `${b.materialType} broadsword`;
    this.force = b.attackAmt * 2;
    this.desc = `A broadsword made of ${b.materialType}.`;
    this.armourPenetration = b.armourPenetration;
    this.sharpness = b.sharpness;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/smithed_sword", SmithedSword);

defineType("/obj/item/twohanded/smithed_warhammer", "/obj/item/twohanded", {
  name: "unobtanium warhammer",
  desc: "A warhammer made of unobtanium, you probably shouldn't be seeing this.",
  icon: "icons/obj/items_and_weapons.dmi",
  iconState: "sledgehammer",
  itemState: "sledgehammer",
  force: 11,
  wClass: 4,
  slotFlags: 1024, // ITEM_SLOT_BACK
  throwSpeed: 4,
  attackVerb: ["attacked", "poked", "jabbed", "torn", "gored"],
});
export class SmithedWarhammer extends TwoHanded implements SmithedThing {
  override type = "/obj/item/twohanded/smithed_warhammer";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const m = takePart(this, parts, "/obj/item/mold_result/hammer_head", "hammer_head");
    if (!m) return;
    this.name = `${m.materialType} warhammer`;
    // Club 'em real good
    const [f, w] = m.bluntBonus ? [2, 3] : [0.75, 2];
    this.force = this.forceUnwielded = m.attackAmt * f;
    this.forceWielded = m.attackAmt * w;
    this.desc = `A warhammer made of ${m.materialType}.`;
    this.armourPenetration = m.armourPenetration;
    this.sharpness = m.sharpness;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/twohanded/smithed_warhammer", SmithedWarhammer);

defineType("/obj/item/pickaxe/smithed_pickaxe", "/obj/item/pickaxe", {
  name: "unobtanium pickaxe",
  desc: "A pickaxe made of unobtanium, you probably shouldn't be seeing this.",
  icon: "icons/obj/mining.dmi",
  iconState: "spickaxe",
  itemState: "spickaxe",
});
export class SmithedPickaxe extends Item implements SmithedThing {
  override type = "/obj/item/pickaxe/smithed_pickaxe";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const p = takePart(this, parts, "/obj/item/mold_result/pickaxe_head", "pickaxe_head");
    if (!p) return;
    this.name = `${p.materialType} pickaxe`;
    this.force = p.attackAmt;
    // digspeed was the dig time in deciseconds; a normal pickaxe takes 40
    this.toolspeed = p.pickaxeSpeed / 40;
    this.desc = `A pickaxe with a ${p.materialType} head.`;
    // The pickaxe would probably be the best at piercing armour
    this.armourPenetration = p.armourPenetration * 1.25;
    this.sharpness = p.sharpness;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/pickaxe/smithed_pickaxe", SmithedPickaxe);

defineType("/obj/item/shovel/smithed_shovel", "/obj/item/shovel", {
  name: "unobtanium shovel",
  desc: "A shovel made of unobtanium, you probably shouldn't be seeing this.",
  icon: "icons/obj/mining.dmi",
  iconState: "shovel",
});
export class SmithedShovel extends Item implements SmithedThing {
  override type = "/obj/item/shovel/smithed_shovel";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const s = takePart(this, parts, "/obj/item/mold_result/shovel_head", "shovel_head");
    if (!s) return;
    this.name = `${s.materialType} shovel`;
    // A shovel is essentially a blunt object
    this.force = s.attackAmt * (s.bluntBonus ? 1.25 : 0.75);
    // Gotta DIG FAST
    this.toolspeed = (s.pickaxeSpeed * 0.5) / 40;
    this.desc = `A shovel with a ${s.materialType} head.`;
    this.armourPenetration = s.armourPenetration * 0.5;
    this.sharpness = s.sharpness;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/shovel/smithed_shovel", SmithedShovel);

defineType("/obj/item/shield/riot/buckler/smith", "/obj/item/shield/riot/buckler", {
  name: "buckler",
  desc: "A dwarven buckler.",
  icon: `${DWARF_ICONS}/obj/weapons.dmi`,
  iconState: "dwarf_buckler",
  itemState: "dwarf_buckler",
  lefthandFile: `${DWARF_ICONS}/mob/inhands/items_lefthand.dmi`,
  righthandFile: `${DWARF_ICONS}/mob/inhands/items_righthand.dmi`,
  blockChance: 30,
});
export class SmithBuckler extends Shield implements SmithedThing {
  override type = "/obj/item/shield/riot/buckler/smith";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const s = takePart(this, parts, "/obj/item/mold_result/shield_backing", "dwarf_shield");
    if (!s) return;
    this.name = `${s.materialType} buckler`;
    this.blockChance = s.attackAmt * 2;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/shield/riot/buckler/smith", SmithBuckler);

// Smithed armour and helmets (dwarf_clothes.dm CheckParts). The PR's armour loop changed nothing, so neither does this
const dwarfPlated = (Base: new () => Clothing) => class DwarfPlated extends Base implements SmithedThing {
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const helm = this.isType("/obj/item/clothing/head/helmet/dwarf");
    const s = takePart(this, parts, helm ? "/obj/item/mold_result/helmet_plating" : "/obj/item/mold_result/armor_plating", "dwarf");
    if (!s) return;
    // The overlay is the item's own sprite, tinted
    this.partOverlay = { icon: this.icon, state: this.iconState, color: s.color ?? undefined, layer: 0.1 };
    this.name = `${s.materialType} ${helm ? "helmet" : "armor"}`;
    this.desc = `${helm ? "Helmet" : "Armor"} forged from ${s.materialType}.`;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
};
registerType("/obj/item/clothing/suit/armor/vest/dwarf", dwarfPlated(Clothing));
registerType("/obj/item/clothing/head/helmet/dwarf", dwarfPlated(Helmet));

// ================= bows, arrows, the dwarven crossbow =================
/** A projectile that drops its ammo where it lands (bullet/reusable) */
export class ReusableProjectile extends Projectile {
  override type = "/obj/item/projectile/bullet/reusable";
  ammoType: unknown = null;
  dropped = false;
  /** handle_drop() */
  handleDrop() {
    const path = typeof this.ammoType === "string" ? this.ammoType : (this.ammoType as { $type?: string } | null)?.$type;
    if (this.dropped || !path || !typeExists(path)) return;
    this.dropped = true;
    const t = this.getTurf();
    if (t) world.spawn(path, t);
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    this.handleDrop();
    return r;
  }
  override onRange() {
    this.handleDrop();
    super.onRange();
  }
}
registerType("/obj/item/projectile/bullet/reusable", ReusableProjectile);

defineType("/obj/item/projectile/bullet/reusable/arrow", "/obj/item/projectile/bullet/reusable", {
  name: "arrow",
  iconState: "arrow",
  ammoType: { $type: "/obj/item/ammo_casing/caseless/arrow" },
  range: 10,
  damage: 25,
  damageType: "brute",
});
defineType("/obj/item/ammo_casing/caseless/arrow", "/obj/item/ammo_casing/caseless", {
  name: "arrow",
  desc: "Stab, stab, stab.",
  iconState: "arrow",
  force: 10,
  sharpness: 1,
  projectileType: { $type: "/obj/item/projectile/bullet/reusable/arrow" },
  caliber: "arrow",
});
defineType("/obj/item/ammo_box/magazine/internal/bow", "/obj/item/ammo_box/magazine/internal", {
  name: "bow internal magazine",
  ammoType: "/obj/item/ammo_casing/caseless/arrow",
  caliber: "arrow",
  maxAmmo: 1,
});
defineType("/obj/item/projectile/bullet/crossbow", "/obj/item/projectile/bullet", {
  name: "crossbow bolt",
  icon: `${DWARF_ICONS}/obj/projectiles.dmi`,
  iconState: "dwarf_bolt",
  damage: 30,
  // High speed, low drag
  armourPenetration: 80,
});
defineType("/obj/item/ammo_casing/caseless/crossbow", "/obj/item/ammo_casing/caseless", {
  name: "crossbow bolt",
  desc: "A bolt for a crossbow.",
  icon: `${DWARF_ICONS}/obj/ammo.dmi`,
  iconState: "dwarf_bolt",
  projectileType: { $type: "/obj/item/projectile/bullet/crossbow" },
  caliber: "crossbow",
});
defineType("/obj/item/ammo_box/magazine/internal/speargun/crossbow", "/obj/item/ammo_box/magazine/internal", {
  name: "crossbow internal magazine",
  ammoType: "/obj/item/ammo_casing/caseless/crossbow",
  caliber: "crossbow",
  maxAmmo: 1,
});
defineType("/obj/item/crossbow_bolt_spawner", "/obj/item", { name: "crossbow bolts" });
/** Five bolts, then it's gone */
export class BoltSpawner extends Item {
  override type = "/obj/item/crossbow_bolt_spawner";
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    if (t) for (let i = 0; i < 5; i++) world.spawn("/obj/item/ammo_casing/caseless/crossbow", t);
    this.addTimer(() => this.qdel(), 1);
  }
}
registerType("/obj/item/crossbow_bolt_spawner", BoltSpawner);

/** Single-shot guns you load one round at a time by hand (the bow, the crossbow) */
class HandLoaded extends BallisticGun {
  /** Load a round: a casing of the magazine's type */
  loadRound(item: Item, user: Mob): boolean {
    const mag = this.magazine;
    if (!mag || !(item instanceof AmmoCasing) || !item.isType(mag.ammoType)) return false;
    if (this.chambered || mag.storedAmmo.length >= mag.maxAmmo) {
      user.toChat(`<span class='warning'>${e(this.name)} is already loaded.</span>`);
      return true;
    }
    if (!user.transferItemTo(item, this)) return true;
    this.chambered = item;
    this.updateIcon();
    user.updateInhands();
    return true;
  }
}

defineType("/obj/item/gun/ballistic/bow", "/obj/item/gun/ballistic", {
  name: "bow",
  desc: "A sturdy bow made out of wood and reinforced with iron.",
  icon: "icons/obj/guns/projectile.dmi",
  iconState: "bow_unloaded",
  itemState: "bow",
  lefthandFile: "icons/mob/inhands/weapons/guns_lefthand.dmi",
  righthandFile: "icons/mob/inhands/weapons/guns_righthand.dmi",
  fireSound: "sound/weapons/grenadelaunch.ogg",
  magType: "/obj/item/ammo_box/magazine/internal/bow",
  weaponWeight: 3,
});
/** 2017 /tg/ bow.dm: nock an arrow, draw it (use it in hand), loose. Drawn bows slow you down */
export class Bow extends HandLoaded {
  override type = "/obj/item/gun/ballistic/bow";
  readyToFire = false;
  drawSound = "sound/weapons/draw_bow.ogg";
  slowdownWhenReady = 2;
  override updateIconState() {
    this.iconState = this.readyToFire ? "bow_firing" : this.chambered ? "bow_loaded" : "bow_unloaded";
    this.slowdown = this.readyToFire ? this.slowdownWhenReady : 0;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.loadRound(item, user)) {
      if (this.chambered) user.toChat(`<span class='notice'>You ready ${e(item.name)} into ${e(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (!this.readyToFire && this.chambered) {
      this.readyToFire = true;
      this.playSound(this.drawSound, 100, true);
    } else this.readyToFire = false;
    this.updateIcon();
    user.updateInhands();
  }
  override afterAttack(target: Atom, user: Mob, flag: boolean, params?: Record<string, unknown>) {
    // an undrawn bow just doesn't fire
    if (!this.readyToFire) return;
    super.afterAttack(target, user, flag, params);
    this.readyToFire = false;
    this.updateIcon();
  }
  override dropped(user: Mob) {
    super.dropped(user);
    // Dropping a bow lets the arrow fall out
    if (this.chambered) {
      this.chambered.forceMove(this.getTurf());
      this.chambered = null;
    }
    this.readyToFire = false;
    this.updateIcon();
  }
}
registerType("/obj/item/gun/ballistic/bow", Bow);

defineType("/obj/item/gun/ballistic/automatic/speargun/crossbow", "/obj/item/gun/ballistic/automatic", {
  name: "dwarven crossbow",
  desc: "A dwarven crossbow.",
  icon: `${DWARF_ICONS}/obj/guns/projectile.dmi`,
  iconState: "dwarf_crossbow",
  itemState: "crossbow",
  lefthandFile: "icons/mob/inhands/weapons/guns_lefthand.dmi",
  righthandFile: "icons/mob/inhands/weapons/guns_righthand.dmi",
  wClass: 4,
  force: 10,
  fireSound: "sound/weapons/grenadelaunch.ogg",
  burstSize: 1,
  fireDelay: 0,
  magType: "/obj/item/ammo_box/magazine/internal/speargun/crossbow",
});
export class DwarfCrossbow extends HandLoaded implements SmithedThing {
  override type = "/obj/item/gun/ballistic/automatic/speargun/crossbow";
  smeltedMaterial: string | null = null;
  partOverlay: Overlay | null = null;
  override attackBy(item: Item, user: Mob) {
    if (this.loadRound(item, user)) return true;
    return super.attackBy(item, user);
  }
  // No magazine to eject, nothing to rack
  override attackSelf() {}
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const s = takePart(this, parts, "/obj/item/mold_result/crossbow_base", "dwarf_crossbow");
    if (!s) return;
    this.name = `${s.materialType} crossbow`;
    this.force = s.attackAmt * (s.bluntBonus ? 1.25 : 0.75);
    this.desc = `A crossbow with a ${s.materialType} base.`;
  }
  override buildOverlays() {
    return withPart(super.buildOverlays(), this);
  }
}
registerType("/obj/item/gun/ballistic/automatic/speargun/crossbow", DwarfCrossbow);

defineType("/obj/item/storage/backpack/quiver", "/obj/item/storage/backpack", {
  name: "quiver",
  desc: "A quiver for holding arrows.",
  iconState: "quiver",
  itemState: "quiver",
  storageSlots: 20,
  canHold: ["/obj/item/ammo_casing/caseless/arrow"],
});

// ================= clay and adamantine in the rock =================
const BASALT = { $type: "/turf/open/floor/plating/asteroid/basalt/lava_land_surface" };
const ORE_VISUALS = `${DWARF_ICONS}/effects/ore_visuals.dmi`;
defineType("/turf/closed/mineral/adamantine", "/turf/closed/mineral", {
  mineralType: { $type: "/obj/item/stack/ore/adamantine" },
  mineralAmt: 1,
  spreadChance: 0,
  spread: 0,
  scanState: "rock_adamantine",
  scanIcon: ORE_VISUALS,
  environmentType: "basalt",
  turfType: BASALT,
  baseturfs: BASALT,
  initialGasMix: "o2=14;n2=23;TEMP=300",
  deferChange: 1,
});
defineType("/turf/closed/mineral/clay", "/turf/closed/mineral", {
  mineralType: { $type: "/obj/item/stack/sheet/mineral/clay" },
  spreadChance: 20,
  spread: 1,
  scanState: "rock_clay",
  scanIcon: ORE_VISUALS,
  environmentType: "basalt",
  turfType: BASALT,
  baseturfs: BASALT,
  initialGasMix: "o2=14;n2=23;TEMP=300",
  deferChange: 1,
});
// HAHA, it does now. Adamantine and clay join the random rock's ores
EXTRA_MINERALS.set("/turf/closed/mineral/random", { "/turf/closed/mineral/adamantine": 1, "/turf/closed/mineral/clay": 15 });
EXTRA_MINERALS.set("/turf/closed/mineral/random/volcanic", { "/turf/closed/mineral/adamantine": 1, "/turf/closed/mineral/clay": 15 });
EXTRA_MINERALS.set("/turf/closed/mineral/random/high_chance", { "/turf/closed/mineral/adamantine": 15 });
EXTRA_MINERALS.set("/turf/closed/mineral/random/high_chance/volcanic", { "/turf/closed/mineral/adamantine": 15 });

// The first adamantine ever dug up uncovers an ancient evil
let secretTriggered = false;
defineType("/mob/living/simple_animal/hostile/retaliate/clown/hfs", "/mob/living/simple_animal/hostile/retaliate/clown", {});
defineType("/obj/effect/rend/hfs", "/obj/effect/rend", {
  // The PR's greytide clowns were SNPCs, which this codebase never had; its own clowns stand in
  spawnPath: "/mob/living/simple_animal/hostile/retaliate/clown/hfs",
  spawnAmtLeft: 30,
});
world.events.on("mineralDrilled", (t: Turf, ore: string | null) => {
  if (secretTriggered || ore !== "/obj/item/stack/ore/adamantine") return;
  secretTriggered = true;
  t.visibleMessage?.("<span class='userdanger'>You uncover an ancient evil!</span>");
  // The rock becomes floor straight after this, so the rend goes in once it has
  setTimeout(() => {
    const here = world.turfAt(t.x, t.y, t.z);
    if (here) world.spawn("/obj/effect/rend/hfs", here);
  }, 0);
});
world.events.on("mobDeath", (m: Mob) => {
  if (!m.isType("/mob/living/simple_animal/hostile/retaliate/clown/hfs")) return;
  const t = m.getTurf();
  if (t) for (let i = 0; i < 3; i++) world.spawn("/obj/item/stack/ore/bananium", t);
});

// ================= brewing =================
defineType(R("consumable/ethanol/customizable"), R("consumable/ethanol"), {
  name: "Ale",
  description: "An alcoholic beverage brewed by hand.",
  color: "#664300",
  nutrimentFactor: 0.4,
  boozepwr: 0,
  tasteDescription: "ale",
  glassName: "glass of ale",
  glassDesc: "A glass of ale. You feel a fey mood coming on just looking at it.",
});
const ALE = R("consumable/ethanol/customizable");
/** Brewed ale: as strong as what went into the barrel, and it works every reagent its ingredients had */
class AleReagent extends EthanolReagent {
  override type = ALE;
  /** The reagents of everything brewed into it */
  contained: Reagent[] = [];

  override onNew(data: Record<string, unknown>): void {
    super.onNew(data);
    if (typeof data.boozepwr === "number") this.boozepwr = data.boozepwr;
    this.contained = ((data.contained as string[] | undefined) ?? []).filter((path) => REAGENTS.has(path)).map((path) => createReagent(path));
  }

  /** on_transfer(): ale poured into ale takes on the other's ingredients and strength */
  override onMerge(data: Record<string, unknown> | null, amount: number): void {
    super.onMerge(data, amount);
    if (!data) return;
    for (const path of (data.contained as string[] | undefined) ?? []) {
      if (REAGENTS.has(path) && !this.contained.some((R) => R.type === path)) this.contained.push(createReagent(path));
    }
    if (typeof data.boozepwr === "number") this.boozepwr = data.boozepwr;
    this.data = { ...this.data, contained: this.contained.map((R) => R.type), boozepwr: this.boozepwr };
  }

  override onMobLife(M: ReagentMob): void {
    // The ingredients act at the ale's own volume, but only the ale is used up
    for (const R of this.contained) {
      R.volume = this.volume;
      R.onMobLife(M);
    }
    super.onMobLife(M);
  }
}
registerReagent(AleReagent);

/** booze_power per crop (the PR's grown/*.dm), 10 for anything else */
const BOOZE_POWER: [string, number][] = [
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom/glowcap", 100],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom/shadowshroom", 1],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/glowshroom", 85],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/reishi", 30],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/amanita", 70],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/angel", 75],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/libertycap", 45],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/plumphelmet", 55],
  ["/obj/item/reagent_containers/food/snacks/grown/mushroom/chanterelle", 40],
  ["/obj/item/reagent_containers/food/snacks/grown/wheat", 25],
  ["/obj/item/reagent_containers/food/snacks/grown/citrus/lime", 5],
  ["/obj/item/reagent_containers/food/snacks/grown/citrus/orange", 15],
  ["/obj/item/reagent_containers/food/snacks/grown/citrus/lemon", 5],
  ["/obj/item/reagent_containers/food/snacks/grown/corn", 35],
  ["/obj/item/reagent_containers/food/snacks/grown/potato", 65],
  ["/obj/item/reagent_containers/food/snacks/grown/pumpkin", 45],
];
interface Brewable {
  reagents: string[];
  boozePower: number;
  prefix: string;
}
/** on_brew(): grown things (produce, logs, corncobs) go in the barrel */
export function onBrew(item: Item): Brewable | null {
  if (!item.isType("/obj/item/reagent_containers/food/snacks/grown") && !item.isType("/obj/item/grown")) return null;
  const pwr = BOOZE_POWER.find(([p]) => isSubtype(item.type, p))?.[1] ?? 10;
  const reagents = ((item as Item & { reagents?: Reagents }).reagents?.list ?? []).map((r) => r.type);
  return { reagents, boozePower: pwr, prefix: item.name };
}

defineType("/obj/machinery/brewing_barrel", "/obj/machinery", {
  name: "brewing barrel",
  desc: "You feel like entering a fey mood.",
  icon: `${DWARF_ICONS}/obj/kitchen.dmi`,
  iconState: "still",
  density: true,
  anchored: false,
  usePower: 0,
});
export class BrewingBarrel extends Machinery {
  override type = "/obj/machinery/brewing_barrel";
  brewables: Brewable[] = [];
  alreadyBrewing: string[] = [];
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.alreadyBrewing.includes(item.type)) {
      user.toChat("You're already brewing that!");
      return true;
    }
    const result = onBrew(item);
    if (!result) {
      if (item.isType("/obj/item/reagent_containers")) return true;
      return super.attackBy(item, user, params);
    }
    if (!user.unequip(item)) return true;
    item.forceMove(user.getTurf());
    seedify(item, rand(1, 4));
    this.brewables.push(result);
    this.alreadyBrewing.push(item.type);
    user.toChat(`You insert ${e(item.name)} into ${e(this.name)}.`);
    item.qdel();
    return true;
  }
  override attackHand(user: Mob) {
    if (!this.brewables.length) return super.attackHand(user);
    user.toChat("You brew a batch of ale.");
    const mug = world.spawn<Drink>("/obj/item/reagent_containers/food/drinks/wooden_mug", this.getTurf());
    const contained: string[] = [];
    let boozepwr = 0;
    let best = { prefix: "", power: 0 };
    for (const b of this.brewables) {
      for (const r of b.reagents) if (!contained.includes(r)) contained.push(r);
      boozepwr += b.boozePower;
      if (b.boozePower >= best.power) best = { prefix: b.prefix, power: b.boozePower };
    }
    mug.reagents.add(ALE, 75, { contained, boozepwr });
    mug.name = best.prefix === "plump-helmet" || best.prefix === "plump-helmet mushroom" ? "dwarven wine" : `${best.prefix} ale`;
    this.brewables = [];
    this.alreadyBrewing = [];
    return true;
  }
}
registerType("/obj/machinery/brewing_barrel", BrewingBarrel);

defineType("/obj/item/reagent_containers/food/drinks/bottle/ale", "/obj/item/reagent_containers/food/drinks/bottle", {
  name: "Ale",
  desc: "A bottle of ale.",
  iconState: "alebottle",
  listReagents: null,
});
patchType("/obj/item/reagent_containers/food/snacks/grown/mushroom/plumphelmet", { desc: "<I>Plumus Hellmus</I>: The only way to keep a fortress from exploding." });

// ================= the broom, soap from ash, cat hides =================
defineType("/obj/item/mop/broom", "/obj/item/mop", {
  name: "broom",
  icon: `${DWARF_ICONS}/obj/janitor.dmi`,
  iconState: "broom",
  itemState: "mop",
  mopcap: 10,
  force: 6,
  throwforce: 8,
  throwRange: 4,
  mopspeed: 20,
});
addStackRecipes("/obj/item/stack/sheet/mineral/wood", "wood_recipes", [{ title: "broom", result: "/obj/item/mop/broom", cost: 1 }]);
defineType("/datum/chemical_reaction/soapification/two", "/datum/chemical_reaction/soapification", {
  name: "Soapification2",
  requiredReagents: { [R("ash")]: 10, [R("water")]: 10 },
});
patchType("/datum/chemical_reaction/soapification", { requiredTemp: 0 });
patchType("/mob/living/simple_animal/pet/cat", {
  butcherResults: { "/obj/item/reagent_containers/food/snacks/meat/slab": 2, "/obj/item/stack/sheet/animalhide/cat": 1 },
});

// ================= the royal scepter =================
defineType("/obj/item/holosign_creator/mandate", "/obj/item/holosign_creator", {
  name: "royal scepter",
  desc: "Allows you to mandate orders to your dwarves.",
  icon: `${DWARF_ICONS}/obj/device.dmi`,
  iconState: "mandate",
  holosignType: { $type: "/obj/structure/holosign/mandate" },
  creationTime: 30,
  maxSigns: 1,
});
defineType("/obj/structure/holosign/mandate", "/obj/structure/holosign", {
  name: "Royal Mandate",
  desc: "The mandate reads:.",
  icon: `${DWARF_ICONS}/effects/effects.dmi`,
  iconState: "mandate",
  resistanceFlags: 64, // INDESTRUCTIBLE: it goes with the scepter itself
});
/** The royal scepter: a holosign projector whose sign is a mandate. Every dwarf hears about a new one */
export class MandateScepter extends HolosignCreator {
  override type = "/obj/item/holosign_creator/mandate";
  /** name_sign(): ask for the mandate first */
  override requestSign(t: Turf, user: Mob) {
    user.client?.openWindow({ id: `mandate${this.id}`, kind: "textinput", title: "Mandate", width: 340, height: 170, data: { ui: "mandate", action: "issue", arg: "text", extra: { scepter: this.id, turf: t.id }, prompt: "What Mandate do you wish to declare?", maxLength: 1024 } });
  }
}
registerType("/obj/item/holosign_creator/mandate", MandateScepter);

export async function issueMandate(scepter: MandateScepter, t: Turf, user: Mob, text: string) {
  const mandate = text.trim().slice(0, 1024);
  if (!mandate) return user.toChat("You decide against a mandate.");
  const sign = await scepter.place(t, user);
  if (!sign) return;
  (sign as Atom & { mandate?: string }).mandate = mandate;
  for (const d of dwarves()) {
    if (d === user) continue;
    d.toChat("<span class='userdanger'>A new mandate has been issued! You take the time to read it and contemplate it:</span>");
    d.toChat(`<span class='danger'>${e(mandate)}</span>`);
  }
  log(LogCategory.Game, `${user.userkey} issued a mandate: ${mandate}`);
}
world.events.on("examineExtra", (a: Atom, _user: Mob, out: string[]) => {
  const m = (a as Atom & { mandate?: string }).mandate;
  if (m && a.isType("/obj/structure/holosign/mandate")) out.push(e(m));
});
registerUI("mandate", (p, action, params) => {
  const scepter = world.get(Number(params.scepter));
  const t = world.get(Number(params.turf));
  const user = p.mob;
  if (action !== "issue" || !user || !(scepter instanceof MandateScepter) || !(t && t.isTurf()) || scepter.loc !== user || !user.adjacent(t) || user.incapacitated()) return;
  void issueMandate(scepter, t as Turf, user, String(params.text ?? ""));
});

// ================= fort-in-a-box =================
const FORTS: [string, string, string, string][] = [
  ["smeltery", "smeltery-in-a-box", "Dwarven Smelter", "smeltery"],
  ["throne_room", "throne-in-a-box", "Dwarven Throne Room", "throne_room"],
  ["dining_hall", "diner-in-a-box", "Dwarven Dining Hall", "dining_hall"],
  ["brewery", "brewery-in-a-box", "Dwarven Brewery", "brewery"],
  ["dorm", "dorm-in-a-box", "Dwarven Dormitory", "dorm"],
  ["farm", "farm-in-a-box", "Dwarven Farm", "farm"],
];
defineType("/obj/item/survivalcapsule/fort_in_a_box", "/obj/item/survivalcapsule", {
  name: "fort-in-a-box",
  desc: "Dwarven engineering at it's finest. Rumor has it drawbridges are used in the production of these.",
  icon: `${DWARF_ICONS}/obj/mining.dmi`,
  iconState: "dorf",
});
for (const [id, name, title, file] of FORTS) {
  SHELTERS[id] = { name: title, description: "", file: `templates/dwarf/${file}.json` };
  defineType(`/obj/item/survivalcapsule/fort_in_a_box/${id}`, "/obj/item/survivalcapsule/fort_in_a_box", { name, templateId: id });
}
/** The dormitory makes room at the portals for six more migrants */
export class DormInABox extends SurvivalCapsule {
  override type = "/obj/item/survivalcapsule/fort_in_a_box/dorm";
  override deploy(user: Mob | null) {
    if (!super.deploy(user)) return false;
    for (const portal of world.instancesOf(MigrantSpawner)) {
      portal.spawnsLeft += 6;
      portal.ghostMessage();
    }
    return true;
  }
}
registerType("/obj/item/survivalcapsule/fort_in_a_box/dorm", DormInABox);

// ================= the fort ruin (datums/ruins/lavaland.dm) =================
defineType("/datum/map_template/ruin/lavaland/dwarf", "/datum/map_template/ruin/lavaland", {
  name: "Strange Dorf Portal",
  id: "dorf-man",
  description: "A portal emitting other-worldly energies, strange pixelated images fade in and out from inside its blocky frame.",
  suffix: "lavaland_surface_dorffort.dmm",
  cost: 0,
  allowDuplicates: false,
});

// ================= crafting (CAT_SMITH) =================
const SMITH = "Blacksmithing";
const recipe = (id: string, name: string, result: string, reqs: Record<string, number>, extra: Record<string, unknown> = {}) =>
  defineType(`/datum/crafting_recipe/dwarf/${id}`, "/datum/crafting_recipe", { name, result: { $type: result }, reqs, time: 40, category: SMITH, ...extra });
const LOG = "/obj/item/grown/log";
const LEATHER = "/obj/item/stack/sheet/leather";
const METAL = "/obj/item/stack/sheet/metal";
const WOOD = "/obj/item/stack/sheet/mineral/wood";
const SANDSTONE = "/obj/item/stack/sheet/mineral/sandstone";
const part = (p: string) => ({ parts: { [`/obj/item/mold_result/${p}`]: 1 } });
recipe("broadsword", "Smithed Broadsword", "/obj/item/smithed_sword", { [LOG]: 1, "/obj/item/mold_result/blade": 1 }, part("blade"));
recipe("warhammer", "Smithed Warhammer", "/obj/item/twohanded/smithed_warhammer", { [LOG]: 1, "/obj/item/mold_result/hammer_head": 1 }, part("hammer_head"));
recipe("shield", "Smithed Buckler", "/obj/item/shield/riot/buckler/smith", { [LOG]: 1, "/obj/item/mold_result/shield_backing": 1 }, part("shield_backing"));
recipe("pickaxe", "Smithed Pickaxe", "/obj/item/pickaxe/smithed_pickaxe", { [LOG]: 1, "/obj/item/mold_result/pickaxe_head": 1 }, part("pickaxe_head"));
recipe("shovel", "Smithed Shovel", "/obj/item/shovel/smithed_shovel", { [LOG]: 1, "/obj/item/mold_result/shovel_head": 1 }, part("shovel_head"));
recipe("smith_armor", "Smithed Armor", "/obj/item/clothing/suit/armor/vest/dwarf", { [LEATHER]: 4, "/obj/item/mold_result/armor_plating": 1 }, part("armor_plating"));
recipe("smith_helmet", "Smithed Helmet", "/obj/item/clothing/head/helmet/dwarf", { [LEATHER]: 2, "/obj/item/mold_result/helmet_plating": 1 }, part("helmet_plating"));
recipe("bolts", "Crossbow Bolts(5)(Stand next to anvil)", "/obj/item/crossbow_bolt_spawner", { [METAL]: 10 }, { tools: ["/obj/machinery/anvil"], time: 10 });
recipe("crossbow", "Smithed Crossbow", "/obj/item/gun/ballistic/automatic/speargun/crossbow", { [LEATHER]: 2, "/obj/item/mold_result/crossbow_base": 1 }, part("crossbow_base"));
recipe("smeltery", "Fort-In-A-Box (Smeltery) (Stand next to anvil)", "/obj/item/survivalcapsule/fort_in_a_box/smeltery", { [METAL]: 10, [WOOD]: 5 }, { tools: ["/obj/machinery/anvil"] });
recipe("throne_room", "Fort-In-A-Box (Throne Room)", "/obj/item/survivalcapsule/fort_in_a_box/throne_room", { "/obj/item/stack/sheet/mineral/gold": 50 });
recipe("dining_hall", "Fort-In-A-Box (Dining Hall)", "/obj/item/survivalcapsule/fort_in_a_box/dining_hall", { [METAL]: 20, [WOOD]: 20 });
recipe("brewery", "Fort-In-A-Box (Brewery)", "/obj/item/survivalcapsule/fort_in_a_box/brewery", { [METAL]: 5, [WOOD]: 10, [SANDSTONE]: 5 });
recipe("dorm", "Fort-In-A-Box (Dorm)", "/obj/item/survivalcapsule/fort_in_a_box/dorm", { [METAL]: 10, [WOOD]: 5, [LEATHER]: 6 });
recipe("farm", "Fort-In-A-Box (Farm)", "/obj/item/survivalcapsule/fort_in_a_box/farm", { [METAL]: 15, [SANDSTONE]: 30 });


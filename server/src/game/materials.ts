// Materials (datums/materials/_material.dm and basemats.dm) and custom materials (atoms.dm set_custom_materials()): one
// datum per material, loaded from the typetree, that colours what it's applied to and scales its integrity and force.
// Uranium makes it radioactive, plasma makes it a firestacker that explodes near heat, and bananium makes it honk and
// slip. SSmaterials' getmaterialref() and materials_by_category
import { world } from "../engine/world";
import { ColourPriority, type Atom } from "../engine/atom";
import { Movable } from "../engine/movable";
import { Obj } from "../engine/obj";
import type { Mob } from "../engine/mob";
import { subtypesOf, resolvedVars, initial } from "../engine/typetree";
import { contaminate } from "./radiation";
import { addFirestacker, removeFirestacker } from "./components/firestacker";
import { addExplodable, removeExplodable } from "./components/explodable";
import { addSqueak, removeSqueak } from "./components/squeak";
import { makeSlippery, removeSlippery } from "./components/slippery";

/** MATERIAL_NO_COLOR: keep the object's own colours */
export const MATERIAL_NO_COLOR = 1 << 0;
export const MAT_CATEGORY_ORE = "ore capable";
export const MAT_CATEGORY_RIGID = "rigid material";
export const MINERAL_MATERIAL_AMOUNT = 2000;
export const MAX_STACK_SIZE = 50;

const typePath = (v: unknown) => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));

/** /datum/material */
export class Material {
  name = "material";
  desc = "its..stuff.";
  /** mostly used by science machines to identify specific materials */
  id = "mat";
  color: string | null = null;
  alpha: number | null = null;
  categories: Record<string, boolean> = {};
  sheetType: string | null = null;
  coinType: string | null = null;
  strengthModifier = 1;
  integrityModifier = 1;

  constructor(public readonly path: string) {
    const v = resolvedVars(path);
    if (typeof v.name === "string") this.name = v.name;
    if (typeof v.desc === "string") this.desc = v.desc;
    if (typeof v.id === "string") this.id = v.id;
    if (typeof v.color === "string") this.color = v.color;
    if (typeof v.alpha === "number") this.alpha = v.alpha;
    if (v.categories && typeof v.categories === "object") this.categories = { ...(v.categories as Record<string, boolean>) };
    this.sheetType = typePath(v.sheetType);
    this.coinType = typePath(v.coinType);
    if (typeof v.strengthModifier === "number") this.strengthModifier = v.strengthModifier;
    if (typeof v.integrityModifier === "number") this.integrityModifier = v.integrityModifier;
  }

  /** on_applied() */
  onApplied(source: Atom, amount: number, materialFlags: number) {
    // Prevent changing things with pre-set colors, to keep colored toolboxes their looks for example
    if (!(materialFlags & MATERIAL_NO_COLOR)) {
      if (this.color) source.addAtomColour(this.color, ColourPriority.Fixed);
      if (this.alpha) source.alpha = this.alpha;
    }
    if (source instanceof Obj) this.onAppliedObj(source, amount, materialFlags);
  }

  /** on_applied_obj(): obj_integrity that's still null (atom/Initialize runs before /obj sets it) comes out as 0 */
  onAppliedObj(o: Obj, _amount: number, _materialFlags: number) {
    const newMaxIntegrity = Math.ceil(o.maxIntegrity * this.integrityModifier);
    // This is to keep the same damage relative to the max integrity of the object
    o.objIntegrity = ((o.objIntegrity < 0 ? 0 : o.objIntegrity) / o.maxIntegrity) * newMaxIntegrity;
    o.maxIntegrity = newMaxIntegrity;
    const weapon = o as Obj & { force?: number };
    if (typeof weapon.force === "number") weapon.force *= this.strengthModifier;
    o.throwforce *= this.strengthModifier;
  }

  /** on_removed() */
  onRemoved(source: Atom, materialFlags: number) {
    if (!(materialFlags & MATERIAL_NO_COLOR)) {
      if (this.color) source.removeAtomColour(ColourPriority.Fixed, this.color);
      source.alpha = Number(initial(source.type, "alpha") ?? 255);
    }
    if (source instanceof Obj) this.onRemovedObj(source, materialFlags);
  }

  /** on_removed_obj() */
  onRemovedObj(o: Obj, _materialFlags: number) {
    const newMaxIntegrity = Number(initial(o.type, "maxIntegrity") ?? 500);
    o.objIntegrity = (o.objIntegrity / o.maxIntegrity) * newMaxIntegrity;
    o.maxIntegrity = newMaxIntegrity;
    const weapon = o as Obj & { force?: number };
    if (typeof weapon.force === "number") weapon.force = Number(initial(o.type, "force") ?? 0);
    o.throwforce = Number(initial(o.type, "throwforce") ?? 0);
  }
}

/** Is slightly radioactive: a half-life of 0, because we keep on going */
class UraniumMaterial extends Material {
  override onApplied(source: Atom, amount: number, materialFlags: number) {
    super.onApplied(source, amount, materialFlags);
    contaminate(source, amount / 10, source.name, 0);
  }
  override onRemoved(source: Atom, materialFlags: number) {
    super.onRemoved(source, materialFlags);
    (source as Atom & { radioactive?: { remove(): void } | null }).radioactive?.remove();
  }
}

/** Adds firestacks on hit */
class PlasmaMaterial extends Material {
  override onApplied(source: Atom, amount: number, materialFlags: number) {
    super.onApplied(source, amount, materialFlags);
    if (source instanceof Movable) {
      addFirestacker(source);
      addExplodable(source, 0, 0, amount / 1000, amount / 500);
    }
  }
  override onRemoved(source: Atom, materialFlags: number) {
    super.onRemoved(source, materialFlags);
    removeFirestacker(source);
    removeExplodable(source);
  }
}

/** Honks and slips */
class BananiumMaterial extends Material {
  override onApplied(source: Atom, amount: number, materialFlags: number) {
    super.onApplied(source, amount, materialFlags);
    addSqueak(source, { "sound/items/bikehorn.ogg": 1 }, 50);
    makeSlippery(source, Math.min(amount * 10, 8000));
  }
  override onRemoved(source: Atom, materialFlags: number) {
    super.onRemoved(source, materialFlags);
    removeSlippery(source);
    removeSqueak(source);
  }
}

const SPECIAL: Record<string, new (path: string) => Material> = {
  "/datum/material/uranium": UraniumMaterial,
  "/datum/material/plasma": PlasmaMaterial,
  "/datum/material/bananium": BananiumMaterial,
};

let materials: Map<string, Material> | null = null;
let byCategory: Map<string, Material[]> | null = null;

/** SSmaterials.InitializeMaterials(): one datum per material type, and the category lists */
function initializeMaterials() {
  materials = new Map();
  byCategory = new Map();
  for (const path of subtypesOf("/datum/material")) {
    if (path === "/datum/material") continue;
    const M = new (SPECIAL[path] ?? Material)(path);
    materials.set(path, M);
    for (const c of Object.keys(M.categories)) {
      if (!M.categories[c]) continue;
      if (!byCategory.has(c)) byCategory.set(c, []);
      byCategory.get(c)!.push(M);
    }
  }
}

/** getmaterialref(): the material's datum */
export function getMaterialRef(path: string | Material): Material | null {
  if (path instanceof Material) return path;
  if (!materials) initializeMaterials();
  return materials!.get(path) ?? null;
}
/** SSmaterials.materials_by_category[category] */
export function materialsByCategory(category: string): Material[] {
  if (!byCategory) initializeMaterials();
  return byCategory!.get(category) ?? [];
}

/** What an obj is made of, applied: material datum -> amount */
const applied = new WeakMap<Atom, Map<Material, number>>();
export const customMaterialsOf = (A: Atom) => applied.get(A) ?? null;

/** set_custom_materials(): off with the old materials, on with the new */
export function setCustomMaterials(A: Atom, mats: Map<Material, number>, multiplier = 1) {
  const flags = (A as Atom & { materialFlags?: number }).materialFlags ?? 0;
  const old = applied.get(A);
  // Only runs if custom materials existed at first
  if (old) for (const M of old.keys()) M.onRemoved(A, flags);
  const now = new Map<Material, number>();
  applied.set(A, now);
  for (const [M, amount] of mats) {
    M.onApplied(A, amount * multiplier, flags);
    now.set(M, (now.get(M) ?? 0) + amount * multiplier);
  }
}

/** atom/Initialize(): custom_materials is keyed by path but read by datum, so every amount comes out null (0) */
Obj.initCustomMaterials = (o: Obj) => {
  const temp = new Map<Material, number>();
  for (const path of Object.keys(o.customMaterials ?? {})) {
    const M = getMaterialRef(path);
    if (M) temp.set(M, 0);
  }
  o.customMaterials = null;
  setCustomMaterials(o, temp);
};

/** atom/examine(): what it's made out of */
world.events.on("examineExtra", (A: Atom, _user: Mob, lines: string[]) => {
  const mats = applied.get(A);
  if (mats) for (const M of mats.keys()) lines.push(`<u>It is made out of ${M.name}</u>.`);
});

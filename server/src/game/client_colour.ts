// modules/client/client_colour.dm: the colours a mob sees the world through. Each /datum/client_colour has a colour
// and a priority; the highest priority one is the client's colour, sent to the client as BYOND's twelve-number colour
// matrix. Glasses tint the view this way when their wearer has "uses glasses colour" on.
import type { ClientColour, Mob } from "../engine/mob";
import type { Item } from "../engine/item";
import { world } from "../engine/world";
import { resolvedVars, typeExists } from "../engine/typetree";

/** The named colours the typetree's client colours use */
const NAMED_COLOURS: Readonly<Record<string, string>> = { red: "#ff0000" };

/** rgb(r,g,b) or #rrggbb as 0 to 1 channels */
function channels(c: string): [number, number, number] | null {
  const rgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(c.trim());
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  const hex = /^#([0-9a-f]{6})$/i.exec((NAMED_COLOURS[c.trim().toLowerCase()] ?? c).trim());
  if (!hex) return null;
  const n = parseInt(hex[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A client.color value as a matrix: a colour multiplies each channel; a list(rgb(), ...) is the matrix's rows */
function toMatrix(colour: unknown): number[] | null {
  if (typeof colour === "string") {
    if (!colour) return null;
    const c = channels(colour);
    return c ? [c[0], 0, 0, 0, c[1], 0, 0, 0, c[2], 0, 0, 0] : null;
  }
  const raw = colour && typeof colour === "object" ? (colour as { $raw?: string }).$raw : undefined;
  const rows = raw ? raw.match(/rgb\([^)]*\)/g) : null;
  if (!rows || rows.length < 3) return null;
  const out = rows.slice(0, 4).flatMap((r) => channels(r) ?? [0, 0, 0]);
  while (out.length < 12) out.push(0);
  return out;
}

function makeClientColour(type: string): ClientColour {
  const v = resolvedVars(type);
  return { type, colour: toMatrix(v.colour), priority: Number(v.priority ?? 1) };
}

/** add_client_colour(): another instance, kept highest priority first */
export function addClientColour(mob: Mob, type: string | null): void {
  if (!type || !typeExists(type) || !type.startsWith("/datum/client_colour")) return;
  mob.clientColours.push(makeClientColour(type));
  // cmp_clientcolour_priority, a stable sort
  mob.clientColours.sort((a, b) => b.priority - a.priority);
  updateClientColour(mob);
}

/** remove_client_colour(): the first instance of exactly that type */
export function removeClientColour(mob: Mob, type: string | null): void {
  if (!type || !type.startsWith("/datum/client_colour")) return;
  const i = mob.clientColours.findIndex((c) => c.type === type);
  if (i >= 0) mob.clientColours.splice(i, 1);
  updateClientColour(mob);
}

/** update_client_colour(): the highest priority colour, or none */
export function updateClientColour(mob: Mob): void {
  if (!mob.client) return;
  mob.updateHud();
}

/** Glasses that colour the view: the clothing's glass_colour_type */
type ColouredGlasses = Item & { glassColourType: string | null };

/** update_glasses_color(): the glasses' colour when worn and wanted, otherwise taken away */
function updateGlassesColour(H: Mob, G: ColouredGlasses, glassesEquipped: boolean): void {
  if (H.client?.prefs.usesGlassesColour && glassesEquipped) addClientColour(H, G.glassColourType);
  else removeClientColour(H, G.glassColourType);
}

/** The glasses' AltClick(): the wearer's uses_glasses_colour preference flips */
export function toggleGlassesColour(H: Mob, G: ColouredGlasses): void {
  const prefs = H.client?.prefs;
  if (!prefs) return;
  prefs.usesGlassesColour = !prefs.usesGlassesColour;
  H.toChat(prefs.usesGlassesColour ? "You will now see glasses colors." : "You will no longer see glasses colors.");
  updateGlassesColour(H, G, true);
}

/** change_glass_color(): a new colour (or none), the old one taken off the wearer and the new one put on */
export function changeGlassColor(G: ColouredGlasses, H: Mob | null, newColorType: string | null): void {
  const oldColourType = G.glassColourType;
  G.glassColourType = newColorType;
  if (H && (H as Mob & { slots?: Record<string, Item | null> }).slots?.glasses === G) {
    if (oldColourType) removeClientColour(H, oldColourType);
    if (G.glassColourType) updateGlassesColour(H, G, true);
  }
}

const isColouredGlasses = (item: Item): item is ColouredGlasses => !!(item as Partial<ColouredGlasses>).glassColourType;
/** The glasses slot of whoever wore them, for the unequip that comes after the slot is cleared */
const wornGlasses = new WeakSet<Item>();

// equip_to_slot(SLOT_GLASSES) and doUnEquip() of the glasses
world.events.on("itemEquipped", (item: Item, mob: Mob, slot: string) => {
  if (slot !== "glasses" || !isColouredGlasses(item)) return;
  wornGlasses.add(item);
  updateGlassesColour(mob, item, true);
});
world.events.on("itemUnequipped", (item: Item, mob: Mob) => {
  if (!wornGlasses.delete(item) || !isColouredGlasses(item)) return;
  updateGlassesColour(mob, item, false);
});

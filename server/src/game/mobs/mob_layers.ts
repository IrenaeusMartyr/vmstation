// The carbon and human overlay layers (__DEFINES/misc.dm). The original draws each at -LAYER, so a higher number
// is further down; overlayLayer() turns one into this engine's overlay order, where higher draws on top.

/** __DEFINES/misc.dm's mob overlay layers */
export enum MobLayer {
  /** mutations. Tk headglows, cold resistance glow, etc */
  Mutations = 28,
  /** certain mutantrace features (tail when looking south) that must appear behind the body parts */
  BodyBehind = 27,
  Bodyparts = 26,
  /** certain mutantrace features (snout, body markings) that must appear above the body parts */
  BodyAdj = 25,
  /** underwear, undershirts, socks, eyes, lips(makeup) */
  Body = 24,
  /** mutations that should appear above body, body_adj and bodyparts layer (e.g. laser eyes) */
  FrontMutations = 23,
  /** damage indicators (cuts and burns) */
  Damage = 22,
  Uniform = 21,
  Id = 20,
  HandsPart = 19,
  Gloves = 18,
  Shoes = 17,
  Ears = 16,
  Suit = 15,
  Glasses = 14,
  Belt = 13,
  SuitStore = 12,
  Neck = 11,
  Back = 10,
  Hair = 9,
  Facemask = 8,
  Head = 7,
  Handcuff = 6,
  Legcuff = 5,
  Hands = 4,
  BodyFront = 3,
  /** blood cult ascended halo */
  Halo = 2,
  /** If you're on fire */
  Fire = 1,
}

/** TOTAL_LAYERS */
export const TOTAL_LAYERS = 28;

/** -LAYER in this engine's order (higher on top), above the atom's own icon */
export function overlayLayer(layer: number): number {
  return TOTAL_LAYERS + 1 - layer;
}

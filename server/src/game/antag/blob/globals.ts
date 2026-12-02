// The blob's global lists (modules/antagonists/blob/overmind.dm): every blob structure, every core, every node and
// every overmind. They live in their own module so the structure, mob, strain and overmind modules can all share them.
import type { BlobStructure, BlobCore, BlobNode } from "./structures";
import type { Overmind } from "./overmind";

/** GLOB.blobs: every blob structure, claimed or not */
export const blobs = new Set<BlobStructure>();
/** GLOB.blob_cores */
export const blobCores = new Set<BlobCore>();
/** GLOB.blob_nodes, in creation order (Jump to Node numbers them) */
export const blobNodes: BlobNode[] = [];
/** GLOB.overminds */
export const overminds = new Set<Overmind>();

// __DEFINES/antagonists.dm
/** BLOB_REROLL_TIME: a free strain reroll comes back after this many deciseconds */
export const BLOB_REROLL_TIME = 2400;
/** BLOB_SPREAD_COST */
export const BLOB_SPREAD_COST = 4;
/** BLOB_ATTACK_REFUND: refunded when an expansion attacks instead of spreading */
export const BLOB_ATTACK_REFUND = 2;
/** BLOB_REFLECTOR_COST */
export const BLOB_REFLECTOR_COST = 15;
/** ROLE_BLOB: the faction every blob mob and overmind shares */
export const ROLE_BLOB = "Blob";
/** PASSBLOB (pass_flags): blob mobs and overminds move through blob structures */
export { PASSBLOB } from "../../objects/structures";

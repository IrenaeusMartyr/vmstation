// The verb registry, apart from verbs.ts so that it has no imports of its own: modules deep in an import cycle with
// verbs.ts register their verbs as they load, and the registry has to exist by then
import type { Player } from "../net/player";

export interface Verb {
  name: string;
  label: string;
  category: string;
  /** Admin verb: needs any of these original R_* flags (0 = any admin), like the original admin_verbs_* lists */
  rights?: number;
  /** mentor verb: mentors and admins */
  mentor?: boolean;
  /** Only show if this says yes */
  available?(p: Player): boolean;
  /**
   * Listed in the Admin Panel's verbs and not in the stat panel: a button from one of the admin menus (a secret, a
   * Game Panel link, a one-click antagonist) made a verb of its own, so it can be searched for and run from one place
   */
  panelOnly?: boolean;
  run(p: Player, args: Record<string, unknown>): void | Promise<void>;
}

/** Every verb by name */
export const VERBS = new Map<string, Verb>();

export function addVerb(v: Verb) {
  VERBS.set(v.name, v);
}

// Whose emote is being shown, while it is: ghosts put a follow link before it (mobs/observer.ts). A module of its own,
// so the observer and the emotes don't import each other
import type { Atom } from "../engine/atom";

export const emoteShown: { of: Atom | null } = { of: null };

// mind.hasSoul: lost to lichdom, soul tapping, the bolt of necropotence and devils. Kept with the mob, and handed on
// with the mind when it moves to another body
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";

const soulless = new WeakSet<Mob>();
/** mind.hasSoul */
export const hasSoul = (m: Mob) => !soulless.has(m);
export function setSoul(m: Mob, has: boolean) {
  if (has) soulless.delete(m);
  else soulless.add(m);
}
world.events.on("mindTransferred", (from: Mob, to: Mob) => {
  if (soulless.has(from)) {
    soulless.delete(from);
    soulless.add(to);
  }
});

// What a cluwne ban does the moment it's given, from the Banning Panel or the player's own, and when it's lifted
import { escapeHtml } from "../engine/atom";
import { world } from "../engine/world";
import { cluwnify } from "../game/cluwne";
import { Human } from "../game/mobs/human";
import type { Player } from "../net/player";

const HONK = { file: "sound/items/airhorn2", volume: 100 };

/** The whole server hears it, whether or not the cluwne is on */
export function honkAtEverybody() {
  for (const p of world.clients()) p.sendSound(HONK);
}

/** `expires`: when it ends, 0 for never */
export function applyCluwneBan(p: Player, expires: number, reason: string) {
  p.cluwneUntil = expires || Number.MAX_SAFE_INTEGER;
  p.toChat(`<span class='userdanger'>You have been CLUWNE BANNED. Reason: ${escapeHtml(reason)}. HONK.</span>`);
  if (p.mob instanceof Human) cluwnify(p.mob, p);
}

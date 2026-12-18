// CLUWNE BANS (feature list). A cluwne-banned player is forced to be a cluwne for the length of the ban:
// Cursed green clown, airhorns welded to both hands, can only HONK, walks slow, can't take anything off.
// The original codebase didn't have cluwne items in 2019 so they're built out of clown gear here
import type { Player } from "../net/player";
import type { Mob } from "../engine/mob";
import { Living } from "./mobs/living";
import { getDNA, hasDNA } from "./genetics/dna";
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Item } from "../engine/item";
import type { Atom } from "../engine/atom";
import { NODROP } from "../engine/mob";
import { Human } from "./mobs/human";
import { log, LogCategory } from "../log";
import { typeExists } from "../engine/typetree";
import { Trait } from "../engine/traits";
import { pick } from "./util";
import { namesFile } from "./strings";
import { fullyReplaceCharacterName } from "./mobs/naming";

const CURSE_TINT = "#7aa84a";
const CURSED_HORN_NAME = "cursed airhorn hand";
const HONKS = ["HONK", "HOOOONK", "HONK!", "HOOOOOOONK!!"] as const;

/** Every word a cluwne says comes out as a honk */
export function honkify(message: string): string {
  return message.replace(/[^\s]+/g, () => pick(HONKS));
}

export function cluwnify(h: Human, p: Player | null) {
  if (h.hasTrait(Trait.Cluwne)) return;
  log(LogCategory.Admin, `${h.userkey}/${h.realName} became a cluwne (${p ? "cluwne ban" : "smite"})`);
  for (const i of h.allItems()) {
    h.unequip(i, true);
    i.qdel();
  }
  const wear = (path: string, slot: Parameters<Human["equipToSlot"]>[1]) => {
    if (!typeExists(path)) return;
    const it = world.spawn<Item>(path, null);
    it.color = CURSE_TINT;
    it.itemFlags |= NODROP;
    it.name = `cursed ${it.name}`;
    h.equipToSlot(it, slot, true);
  };
  wear("/obj/item/clothing/under/rank/clown", "w_uniform");
  wear("/obj/item/clothing/mask/gas/clown_hat", "wear_mask");
  wear("/obj/item/clothing/shoes/clown_shoes", "shoes");
  // Airhorns for hands. Honk honk
  for (const hand of [0, 1]) {
    const horn = world.spawn<Item>(typeExists("/obj/item/bikehorn/airhorn") ? "/obj/item/bikehorn/airhorn" : "/obj/item/bikehorn", null);
    horn.itemFlags |= NODROP;
    horn.name = CURSED_HORN_NAME;
    h.putInHand(horn, hand);
  }
  h.traits.add(Trait.Cluwne);
  h.traits.add(Trait.Clumsy);
  // A random clown's name, on the ID and the records too
  fullyReplaceCharacterName(h, h.realName, pick(namesFile("clown")));
  h.color = CURSE_TINT;
  h.visibleMessage(`<span class='danger'>${escapeHtml(h.name)} twists and contorts into a horrible, honking cluwne!</span>`);
  h.toChat("<span class='userdanger'>HONK HONK HONK. You are a cluwne now. You can only honk, and you cannot take this off.</span>");
  h.playSound("sound/items/airhorn2.ogg", 100, true);
  h.updateIcon();
}

/** A cluwne's horn hands can't use anything, but they can still push open the airlocks they have access to */
world.events.on("itemUsedOn", (I: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(user instanceof Human) || !user.hasTrait(Trait.Cluwne) || I.name !== CURSED_HORN_NAME || !(I.itemFlags & NODROP)) return;
  if (!target.isType("/obj/machinery/door")) return;
  target.attackHand(user);
  out.handled = true;
});

/** Cluwnes can't unequip their cursed gear */
world.events.on("tryUnequip", (h: Human, item: Item, result: { blocked: boolean }) => {
  if (h.hasTrait(Trait.Cluwne) && item.itemFlags & NODROP) result.blocked = true;
});

// ---- cluwne ban rules ----
/** Is this player (or the player behind this mob) cluwne banned right now */
export function cluwneBanned(who: Player | Mob | null | undefined): boolean {
  const p = who && "cluwneUntil" in who ? (who as Player) : ((who as Mob | null)?.client ?? null);
  return !!p && p.cluwneUntil > Date.now();
}
/** Cluwne banned players may only talk in the world: no ooc, looc, deadchat, radio, pda, adminhelp... */
export function cluwneDenied(who: Player | Mob | null | undefined, what = "that"): boolean {
  if (!cluwneBanned(who)) return false;
  const p = who && "cluwneUntil" in who ? (who as Player) : (who as Mob).client;
  p?.toChat(`<span class='warning'>You are cluwne banned and cannot use ${escapeHtml(what)}. HONK.</span>`);
  return true;
}
/** A cluwne, banned or smitten, can only honk in the game's chat: OOC and LOOC are refused */
export function cluwneOutOfCharacterDenied(p: Player, what: string): boolean {
  if (cluwneDenied(p, what)) return true;
  if (!(p.mob instanceof Living) || !p.mob.hasTrait(Trait.Cluwne)) return false;
  p.toChat(`<span class='warning'>You are a cluwne and cannot use ${escapeHtml(what)}. HONK.</span>`);
  return true;
}
// The curse sticks: no curing the clumsiness, no removing the mutation
world.events.on("lifeEnvironment", (m: Living) => {
  if (!(m instanceof Human) || !cluwneBanned(m)) return;
  m.traits.add(Trait.Cluwne);
  m.traits.add(Trait.Clumsy);
  if (hasDNA(m) && !getDNA(m).getMutation("/datum/mutation/human/clumsy")) getDNA(m).addMutation("/datum/mutation/human/clumsy");
});

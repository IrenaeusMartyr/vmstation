// Firing pins. Ported (simplified) from modules/projectiles/pins.dm. Every gun has a pin (the original typepath
// default), and the pin decides who gets to pull the trigger. A gun with no pin just goes click
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { initial } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { registerType } from "../../engine/registry";

/** The pin a gun currently has (null = removed). Starts as the original default */
const pins = new WeakMap<Item, string | null>();
const dnaLocks = new WeakMap<Item, string>();

function pinOf(gun: Item): string | null {
  if (pins.has(gun)) return pins.get(gun)!;
  const p = initial<{ $type?: string } | string | null>(gun.type, "pin");
  const path = typeof p === "string" ? p : p?.$type ?? null;
  pins.set(gun, path);
  return path;
}

/** gun/unlock(): a plain firing pin in place of whatever it had (summon guns, admins) */
export function unlockGun(gun: Item) {
  pins.set(gun, "/obj/item/firing_pin");
  dnaLocks.delete(gun);
}

world.events.on("gunTrigger", (gun: Item, user: Mob, result: { blocked: boolean }) => {
  const pin = pinOf(gun);
  const no = (msg: string) => {
    user.toChat(`<span class='warning'>${msg}</span>`);
    gun.playSound("sound/weapons/empty.ogg", 30, true);
    result.blocked = true;
  };
  if (!pin) return no(`${escapeHtml(gun.name)}'s trigger is locked. It needs a firing pin.`);
  if (pin.startsWith("/obj/item/firing_pin/implant/mindshield") && !(user instanceof Living && user.hasTrait(Trait.Mindshield))) return no("INTERFACE ERROR: Mindshield implant not detected.");
  if (pin.startsWith("/obj/item/firing_pin/test_range") && !user.getTurf()?.area.type.includes("range")) return no("Test-range firing pin: this gun only works on the firing range.");
  if (pin.startsWith("/obj/item/firing_pin/abductor") && !(user instanceof Human && user.speciesId === "abductor")) return no("The trigger won't budge. It's not made for your hands.");
  if (pin.startsWith("/obj/item/firing_pin/clown") && !(user instanceof Human && user.job === "Clown")) {
    gun.playSound("sound/items/bikehorn.ogg", 50, true);
    user.toChat("<span class='warning'>HONK!</span>");
    result.blocked = true;
    return;
  }
  if (pin.startsWith("/obj/item/firing_pin/dna") && user instanceof Human) {
    const lock = dnaLocks.get(gun);
    if (!lock) {
      dnaLocks.set(gun, user.dnaUE);
      user.toChat("<span class='notice'>The DNA lock reads your genes and locks to you.</span>");
    } else if (lock !== user.dnaUE) return no("DNA ERROR: unauthorised user.");
  }
});

/** A loose firing pin: use it on a gun with no pin to install it */
export class FiringPin extends Item {
  override type = "/obj/item/firing_pin";
  override afterAttack(target: import("../../engine/atom").Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Item) || !target.isType("/obj/item/gun")) return;
    if (pinOf(target)) return user.toChat("<span class='warning'>That gun already has a firing pin.</span>");
    pins.set(target, this.type);
    user.unequip(this, true);
    this.qdel();
    user.toChat(`<span class='notice'>You insert the firing pin into ${escapeHtml(target.name)}.</span>`);
  }
}
registerType("/obj/item/firing_pin", FiringPin);

// The last three spells of the 2019 spellbook. Ported from modules/spells/spell_types/aimed.dm (Spell Cards),
// wizard.dm (Thrown Lightning and its spell packet) and spacetime_distortion.dm.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { fireProjectile } from "../combat/weapons";
import { SPELLS, type Spell } from "./wizard";
import { pick, shuffle } from "../util";

const e = escapeHtml;

/** Thrown Lightning's packet: it stuns whoever it hits, then pops */
export class SpellPacket extends Item {
  override type = "/obj/item/spellpacket/lightningbolt";
  override throwAt(target: Turf, range: number, speed: number, thrower: Atom | null) {
    const ok = super.throwAt(target, range, speed, thrower);
    if (ok && thrower instanceof Human) thrower.say("LIGHTNINGBOLT!!");
    return ok;
  }
  throwImpact(hit: Atom) {
    if (hit instanceof Living && !hit.traits.has(Trait.AntiMagic)) {
      // An illusory shock: it knocks the wind out of you rather than burning
      hit.adjustStaminaLoss(80);
      hit.paralyze(40);
      hit.jitteriness += 20;
      hit.visibleMessage(`<span class='danger'>${e(hit.name)} was shocked by ${e(this.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>", undefined, hit);
      hit.playSound("sound/effects/sparks4.ogg", 50, true);
    }
    this.qdel();
  }
}

/** A spacetime distortion: step on one and you come out of its twin */
export class SpacetimeDistortion extends Effect {
  override type = "/obj/effect/cross_action/spacetime_dist";
  linked: SpacetimeDistortion | null = null;
  busy = false;
  walksLeft = 50;
  override initialize() {
    super.initialize();
    this.dir = pick([1, 2, 4, 8]);
  }
  walkLink(a: Movable) {
    if (a instanceof Living && a.traits.has(Trait.AntiMagic)) return;
    if (!this.linked || this.linked.destroyed || this.walksLeft <= 0) return;
    this.walksLeft--;
    this.linked.getWalker(a);
  }
  getWalker(a: Movable) {
    this.busy = true;
    a.forceMove(this.getTurf());
    this.playSound("sound/effects/magic.ogg", 70);
    this.busy = false;
  }
  override crossed(thing: Movable) {
    if (!this.busy) this.walkLink(thing);
  }
  override attackHand(user: Mob) {
    this.walkLink(user);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (user.isHolding(item)) {
      user.unequip(item, true);
      item.forceMove(user.getTurf());
      this.walkLink(item);
    } else this.walkLink(user);
    return true;
  }
  override destroy() {
    this.busy = true;
    this.linked = null;
    super.destroy();
  }
}
/** Casters with a distortion still up can't cast another */
const distorting = new WeakSet<Mob>();

const EXTRA: Spell[] = [
  { id: "spellcards", name: "Spell Cards", desc: "Blazing hot rapid-fire homing cards. Send your foes to the shadow realm with their mystical power!", cost: 1, cooldown: 5, icon: "spellcard0", invocation: "Sigi'lu M'Fan 'Tasia", targeted: true, noRobes: true,
    cast(u, t) {
      const from = u.getTurf();
      if (!from || !t) return;
      // Seven cards fanned out toward the target
      for (let i = 0; i < 7; i++) fireProjectile("/obj/item/projectile/spellcard", from, t, u, 1);
    } },
  { id: "thrownlightning", name: "Thrown Lightning", desc: "Forged from eldrich energies, a packet of pure power, known as a spell packet will appear in your hand, that when thrown will stun the target.", cost: 1, cooldown: 1, icon: "thrownlightning", invocation: "",
    cast(u) {
      const packet = world.spawn<Item>("/obj/item/spellpacket/lightningbolt", u.getTurf());
      if (!u.putInHands(packet, false)) return packet.qdel();
      u.throwMode = true;
      u.updateHud();
    } },
  { id: "spacetime", name: "Spacetime Distortion", desc: "Entangle the strings of space-time in an area around you, randomizing the layout and making proper movement impossible. The strings vibrate...", cost: 1, cooldown: 30, icon: "spacetime", invocation: "",
    cast(u) {
      const here = u.getTurf();
      if (!here || distorting.has(u)) return;
      if (here.z !== world.stationZ && world.level(here.z)?.trait === "centcom") return u.toChat("<span class='warning'>You can't cast this spell here.</span>");
      const turfs = shuffle([...world.turfsInRange(here, 7)]);
      if (!turfs.length) return;
      distorting.add(u);
      const effects: SpacetimeDistortion[] = [];
      const link = (a: Turf, b: Turf) => {
        const d0 = world.spawn<SpacetimeDistortion>("/obj/effect/cross_action/spacetime_dist", a);
        const d1 = world.spawn<SpacetimeDistortion>("/obj/effect/cross_action/spacetime_dist", b);
        d0.linked = d1;
        d1.linked = d0;
        d1.lightRange = 4;
        d1.lightColor = "#c9fff5";
        effects.push(d0, d1);
      };
      while (turfs.length > 1) link(turfs.pop()!, turfs.pop()!);
      // The odd one out goes somewhere else in the area entirely
      if (turfs.length) {
        const elsewhere = pick(here.area.turfs);
        if (elsewhere) link(turfs.pop()!, elsewhere);
      }
      u.playSound("sound/effects/magic.ogg", 50, true);
      setTimeout(() => {
        for (const d of effects) if (!d.destroyed) d.qdel();
        distorting.delete(u);
      }, process.env.VMSTATION_ENV === "testing" ? 50 : 15_000);
    } },
];
SPELLS.push(...EXTRA);

registerType("/obj/item/spellpacket/lightningbolt", SpellPacket);
registerType("/obj/effect/cross_action/spacetime_dist", SpacetimeDistortion);

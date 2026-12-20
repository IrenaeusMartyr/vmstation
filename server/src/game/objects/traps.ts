// Traps (game/objects/structures/traps.dm): near-invisible runes that flare when stepped on and recharge for a
// minute. Antimagic sets one off harmlessly; the minds a trap is told to ignore pass safely. The shock trap stuns, the
// flame trap starts a fire, the frost trap freezes, the earth trap drops a rock on you, and the divine ward is a wall
// that fades after two minutes.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { antiMagicCheck } from "../combat/anti_magic";
import { applyStatus } from "../status_effects";
import { doSparks } from "../effects/effects";
import type { Radio } from "../radio";
import { rand } from "../util";

export class Trap extends Structure {
  override type = "/obj/structure/trap";
  override density = false;
  override anchored = true;
  flareMessage = "<span class='warning'>the trap flares brightly!</span>";
  lastTrigger = 0;
  /** A minute to recharge */
  timeBetweenTriggers = 60000;
  charges = Infinity;
  checksAntimagic = true;
  /** The people (by their bodies, as the port has no minds) it ignores */
  immuneMinds = new Set<Mob>();
  sparks = true;
  override initialize() {
    super.initialize();
    this.flareMessage = `<span class='warning'>${this.name} flares brightly!</span>`;
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (!(user instanceof Living) || this.immuneMinds.has(user)) return out;
    if (Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) <= 1) {
      out.push(`<span class='notice'>You reveal ${this.name}!</span>`);
      this.flare();
    }
    return out;
  }
  /** flare(): visible, and recharging */
  flare() {
    this.visibleMessage(this.flareMessage);
    if (this.sparks) doSparks(4, true, this);
    this.alpha = 200;
    this.lastTrigger = world.time;
    this.charges--;
    if (this.charges <= 0) {
      this.alpha = 0;
      this.addTimer(() => this.qdel(), 1000);
    } else this.addTimer(() => (this.alpha = initial<number>(this.type, "alpha") ?? 255), this.timeBetweenTriggers);
  }
  override crossed(AM: Movable): void {
    if (this.lastTrigger && this.lastTrigger + this.timeBetweenTriggers > world.time) return;
    // Not set off by sparks, ghosts or projectiles
    if (AM.isType("/obj/effect") || AM.isType("/mob/dead")) return;
    if (AM instanceof Mob) {
      if (this.immuneMinds.has(AM)) return;
      if (this.checksAntimagic && antiMagicCheck(AM)) return void this.flare();
    }
    if (this.charges <= 0) return;
    this.flare();
    if (AM instanceof Living) this.trapEffect(AM);
  }
  trapEffect(_L: Living) {}
}

export class StunTrap extends Trap {
  override type = "/obj/structure/trap/stun";
  stunTime = 10000;
  override trapEffect(L: Living) {
    // electrocute_act() gives its own message
    L.electrocuteAct(30, this, 1, true);
    L.paralyze(this.stunTime);
  }
}
export class FireTrap extends Trap {
  override type = "/obj/structure/trap/fire";
  override trapEffect(L: Living) {
    L.toChat("<span class='danger'><B>Spontaneous combustion!</B></span>");
    L.paralyze(2000);
    world.spawn("/obj/effect/hotspot", this.getTurf());
  }
}
export class ChillTrap extends Trap {
  override type = "/obj/structure/trap/chill";
  override trapEffect(L: Living) {
    L.toChat("<span class='danger'><B>You're frozen solid!</B></span>");
    L.paralyze(2000);
    L.bodytemperature -= 300;
    applyStatus(L, "frozen");
  }
}
export class DamageTrap extends Trap {
  override type = "/obj/structure/trap/damage";
  override trapEffect(L: Living) {
    L.toChat("<span class='danger'><B>The ground quakes beneath your feet!</B></span>");
    L.paralyze(10000);
    L.adjustBruteLoss(35);
    const rock = world.spawn("/obj/structure/flora/rock", this.getTurf());
    rock.addTimer(() => rock.qdel(), 20000);
  }
}
/** A divine ward: a wall for two minutes */
export class WardTrap extends Trap {
  override type = "/obj/structure/trap/ward";
  override density = true;
  override timeBetweenTriggers = 120000;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.qdel(), this.timeBetweenTriggers);
  }
}

/** The bounty hunters' trap: goes off under fugitives only, and folds back into its item */
export class HunterTrap extends StunTrap {
  override type = "/obj/structure/trap/stun/hunter";
  override stunTime = 20000;
  // The item gives them off
  override sparks = false;
  override checksAntimagic = false;
  storedItem: BountyTrap | null = null;
  private caught = false;

  override initialize() {
    super.initialize();
    this.timeBetweenTriggers = 1000;
    this.flareMessage = `<span class='warning'>${e(this.name)} snaps shut!</span>`;
  }
  override crossed(AM: Movable) {
    if (AM instanceof Living && !AM.mind?.antagDatums.some((A) => A.isType("/datum/antagonist/fugitive"))) return;
    this.caught = true;
    super.crossed(AM);
  }
  override flare() {
    super.flare();
    const item = this.storedItem;
    if (!item) return;
    item.forceMove(this.getTurf());
    this.forceMove(item);
    if (!this.caught) return;
    item.announceFugitive();
    this.caught = false;
  }
}

/** /obj/item/bountytrap: the trap packed up */
export class BountyTrap extends Item {
  override type = "/obj/item/bountytrap";
  storedTrap: HunterTrap | null = null;
  radio: Radio | null = null;

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.subspaceTransmission = true;
    this.radio.canhearRange = 0;
    this.radio.recalculateChannels();
    this.name = `${this.name} #${rand(1, 999)}`;
    this.storedTrap = world.spawn<HunterTrap>("/obj/structure/trap/stun/hunter", this);
    this.storedTrap.name = this.name;
    this.storedTrap.storedItem = this;
  }
  override destroy() {
    this.storedTrap?.qdel();
    this.radio?.qdel();
    this.storedTrap = this.radio = null;
    super.destroy();
  }

  announceFugitive() {
    doSparks(4, true, this);
    this.playSound("sound/machines/ding.ogg", 50, true);
    this.radio?.talkInto(this, `Fugitive has triggered this trap in the ${this.getTurf()?.area.name}!`, "Common");
  }
  /** Set up where you stand, the item waiting inside the trap */
  override attackSelf(user: Mob) {
    const T = this.getTurf();
    if (!T || !this.storedTrap || !user.transferItemTo(this, T)) return;
    user.toChat(`<span class='notice'>You set up ${e(this.name)}. Examine while close to disarm it.</span>`);
    this.storedTrap.forceMove(T);
    this.forceMove(this.storedTrap);
  }
}

registerType("/obj/structure/trap", Trap);
registerType("/obj/structure/trap/stun", StunTrap);
registerType("/obj/structure/trap/stun/hunter", HunterTrap);
registerType("/obj/item/bountytrap", BountyTrap);
registerType("/obj/structure/trap/fire", FireTrap);
registerType("/obj/structure/trap/chill", ChillTrap);
registerType("/obj/structure/trap/damage", DamageTrap);
registerType("/obj/structure/trap/ward", WardTrap);

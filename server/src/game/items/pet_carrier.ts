// The pet carrier (game/objects/items/pet_carrier.dm): carry up to three small animals about without dragging them
// across the station. Close the door in hand, alt-click to lock it, drag it onto the floor to let them out. Those
// inside can push an unlocked door open; locked in, small ones fumble for the latch and bigger ones shove their way out
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { rand } from "../util";

const e = escapeHtml;
const MOB_SIZE_SMALL = 1;

export class PetCarrier extends Item {
  override type = "/obj/item/pet_carrier";
  open = true;
  locked = false;
  maxOccupants = 3;
  maxOccupantWeight = MOB_SIZE_SMALL;
  occupants(): Living[] {
    return this.contents.filter((c): c is Living => c instanceof Living);
  }
  occupantWeight() {
    return this.occupants().reduce((a, l) => a + l.mobSize, 0);
  }
  full() {
    return this.occupants().length >= this.maxOccupants || this.occupantWeight() >= this.maxOccupantWeight;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    const occ = this.occupants();
    if (occ.length) for (const o of occ) l.push(`<span class='notice'>It has ${e(o.name)} inside.</span>`);
    else l.push("<span class='notice'>It has nothing inside.</span>");
    if (user.adjacent(this) || user.holds(this)) {
      l.push(`<span class='notice'>Activate it in your hand to ${this.open ? "close" : "open"} its door.</span>`);
      if (!this.open) l.push(`<span class='notice'>Alt-click to ${this.locked ? "unlock" : "lock"} its door.</span>`);
    }
    return l;
  }
  override attackSelf(user: Mob) {
    if (this.open) {
      user.toChat(`<span class='notice'>You close ${e(this.name)}'s door.</span>`);
      user.playSound("sound/effects/bin_close.ogg", 50, true);
      this.open = false;
    } else {
      if (this.locked) return user.toChat(`<span class='warning'>${e(this.name)} is locked!</span>`);
      user.toChat(`<span class='notice'>You open ${e(this.name)}'s door.</span>`);
      user.playSound("sound/effects/bin_open.ogg", 50, true);
      this.open = true;
    }
    this.updateIcon();
  }
  override altClick(user: Mob) {
    if (this.open || user.incapacitated() || (!user.adjacent(this) && !user.holds(this))) return false;
    this.locked = !this.locked;
    user.toChat(`<span class='notice'>You flip the lock switch ${this.locked ? "down" : "up"}.</span>`);
    user.playSound(this.locked ? "sound/machines/boltsdown.ogg" : "sound/machines/boltsup.ogg", 30, true);
    this.updateIcon();
    return true;
  }
  override async attack(target: Mob, user: Mob) {
    if (user.intent === Intent.Harm || !(target instanceof Living)) return super.attack(target, user);
    if (!this.open) return user.toChat(`<span class='warning'>You need to open ${e(this.name)}'s door!</span>`);
    if (target.mobSize > this.maxOccupantWeight) {
      if (target instanceof Human) user.toChat(target.speciesId === "felinid" ? "<span class='warning'>You'd need a lot of catnip and treats, plus maybe a laser pointer, for that to work.</span>" : "<span class='warning'>Humans, generally, do not fit into pet carriers.</span>");
      else user.toChat(`<span class='warning'>You get the feeling ${e(target.name)} isn't meant for a ${e(this.name)}.</span>`);
      return;
    }
    if (user === target) return user.toChat("<span class='warning'>Why would you ever do that?</span>");
    await this.loadOccupant(user, target);
  }
  /** load_occupant() */
  async loadOccupant(user: Mob, target: Living) {
    if (this.full()) return user.toChat(`<span class='warning'>${e(this.name)} is already carrying too much!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts loading ${e(target.name)} into ${e(this.name)}.</span>`, `<span class='notice'>You start loading ${e(target.name)} into ${e(this.name)}...</span>`);
    target.toChat(`<span class='userdanger'>${e(user.name)} starts loading you into their ${e(this.name)}!</span>`);
    if (!(await user.doAfter(30, target))) return;
    if (target.loc === this) return;
    if (this.full()) return user.toChat(`<span class='warning'>${e(this.name)} is already carrying too much!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} loads ${e(target.name)} into ${e(this.name)}!</span>`, `<span class='notice'>You load ${e(target.name)} into ${e(this.name)}.</span>`);
    target.toChat(`<span class='userdanger'>${e(user.name)} loads you into their ${e(this.name)}!</span>`);
    target.forceMove(this);
    this.updateIcon();
  }
  /** remove_occupant() */
  removeOccupant(o: Living, to?: Atom | null) {
    if (o.loc !== this) return;
    o.forceMove(to ?? this.getTurf());
    o.dir = 2;
    this.updateIcon();
  }
  /** relaymove(): out of an open door, or push an unlocked one open */
  relaymove(user: Mob, _dir: number) {
    if (!(user instanceof Living)) return 500;
    const where = this.loc ?? this;
    if (this.open) {
      where.visibleMessage?.(`<span class='notice'>${e(user.name)} climbs out of ${e(this.name)}!</span>`);
      user.toChat(`<span class='warning'>You jump out of ${e(this.name)}!</span>`);
      this.removeOccupant(user);
    } else if (!this.locked) {
      where.visibleMessage?.(`<span class='notice'>${e(user.name)} pushes open the door to ${e(this.name)}!</span>`);
      this.open = true;
      this.updateIcon();
    } else if (user.client) void this.containerResist(user);
    return 500;
  }
  resisting = new WeakSet<Living>();
  /** container_resist() */
  async containerResist(user: Living) {
    if (this.resisting.has(user)) return;
    this.resisting.add(user);
    try {
      const where = this.loc ?? this;
      const stillIn = () => !this.open && this.locked && user.loc === this;
      if (user.mobSize <= MOB_SIZE_SMALL) {
        user.toChat(`<span class='notice'>You poke a limb through ${e(this.name)}'s bars and start fumbling for the lock switch... (This will take some time.)</span>`);
        if (where instanceof Living) where.toChat(`<span class='warning'>You see ${e(user.name)} reach through the bars and fumble for the lock switch!</span>`);
        if (!(await user.doAfter(rand(300, 400), user)) || !stillIn()) return;
        where.visibleMessage?.(`<span class='warning'>${e(user.name)} flips the lock switch on ${e(this.name)} by reaching through!</span>`);
        user.toChat("<span class='boldannounce'>Bingo! The lock pops open!</span>");
        this.locked = false;
        this.playSound("sound/machines/boltsup.ogg", 30, true);
        this.updateIcon();
      } else {
        where.visibleMessage?.(`<span class='warning'>${e(this.name)} starts rattling as something pushes against the door!</span>`);
        user.toChat(`<span class='notice'>You start pushing out of ${e(this.name)}... (This will take about 20 seconds.)</span>`);
        if (!(await user.doAfter(200, user)) || !stillIn()) return;
        where.visibleMessage?.(`<span class='warning'>${e(user.name)} shoves out of ${e(this.name)}!</span>`);
        user.toChat(`<span class='notice'>You shove open ${e(this.name)}'s door against the lock's resistance and fall out!</span>`);
        this.locked = false;
        this.open = true;
        this.removeOccupant(user);
      }
    } finally {
      this.resisting.delete(user);
    }
  }
  override updateIconState() {
    this.iconState = this.open ? "pet_carrier_open" : `pet_carrier_${this.occupants().length ? "occupied" : "closed"}`;
  }
  override buildOverlays(): Overlay[] {
    return this.open ? [] : [{ icon: this.icon, state: this.locked ? "locked" : "unlocked", layer: 0.1 }];
  }
  /** MouseDrop() onto the floor: let them all out there */
  mouseDragTo(to: Atom, user: Mob) {
    if (!to.isTurf() || !user.adjacent(to) || (!user.adjacent(this) && !user.holds(this)) || !this.open || !this.occupants().length) return false;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unloads ${e(this.name)}.</span>`, `<span class='notice'>You unload ${e(this.name)} onto ${e(to.name)}.</span>`);
    for (const o of this.occupants()) this.removeOccupant(o, to);
    return true;
  }
  override destroy() {
    for (const o of this.occupants()) this.removeOccupant(o);
    super.destroy();
  }
}

registerType("/obj/item/pet_carrier", PetCarrier);

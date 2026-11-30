// Backpack water tanks. Ported from game/objects/items/tanks/watertank.dm: wear the tank on your back and pull
// its nozzle into your hand. The water tank and the janitor's cleaner tank spray through a mister; the atmos tank's
// nozzle is a fire extinguisher that can switch to a resin launcher (a burst of fire-stopping resin foam) or a resin
// foamer (lay sealing resin a tile at a time). The nozzle snaps back if it leaves your hands
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Reagents } from "../reagents/holder";
import { Spray } from "../reagents/containers";
import { Extinguisher } from "./gear";

const e = escapeHtml;

export class WaterTank extends Item {
  override type = "/obj/item/watertank";
  volume = 500;
  reagents = new Reagents(500, this);
  noz: Item | null = null;
  override initialize() {
    super.initialize();
    this.reagents.maxVolume = this.volume;
    if (this.isType("/obj/item/watertank/janitor")) this.reagents.add("/datum/reagent/space_cleaner", 500);
    else this.reagents.add("/datum/reagent/water", this.volume);
    this.noz = this.makeNoz();
  }
  makeNoz(): Item {
    const path = this.isType("/obj/item/watertank/janitor") ? "/obj/item/reagent_containers/spray/mister/janitor" : this.isType("/obj/item/watertank/atmos") ? "/obj/item/extinguisher/mini/nozzle" : "/obj/item/reagent_containers/spray/mister";
    const n = world.spawn<Item & { tank?: WaterTank }>(path, this);
    n.tank = this;
    return n;
  }
  wornOnBack(user: Mob) {
    return (user as Mob & { slots?: Record<string, Item | null> }).slots?.back === this;
  }
  toggleMister(user: Mob) {
    if (!this.wornOnBack(user)) return user.toChat("<span class='warning'>The watertank must be worn properly to use!</span>");
    if (user.incapacitated()) return;
    if (!this.noz || this.noz.destroyed) this.noz = this.makeNoz();
    if (this.noz.loc === this) {
      if (!user.putInHands(this.noz)) user.toChat("<span class='warning'>You need a free hand to hold the mister!</span>");
    } else this.removeNoz();
  }
  removeNoz() {
    const n = this.noz;
    if (!n || n.destroyed) return;
    const holder = n.loc as (Mob & { unequip?(i: Item, force?: boolean): boolean }) | null;
    if (holder && holder !== (this as Atom) && holder.unequip) holder.unequip(n, true);
    n.forceMove(this);
  }
  override attackHand(user: Mob) {
    if (this.wornOnBack(user)) {
      this.toggleMister(user);
      return true;
    }
    return super.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item === this.noz) {
      this.removeNoz();
      return true;
    }
    return super.attackBy(item, user);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "back") this.removeNoz();
    else user.addAction({ id: `watertank_${this.id}`, name: "Toggle Mister", icon: this.icon, state: this.iconState, use: (m) => this.toggleMister(m) });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`watertank_${this.id}`);
    this.removeNoz();
  }
}

/** The mister: a spray bottle that is really the tank's hose */
export class Mister extends Spray {
  override type = "/obj/item/reagent_containers/spray/mister";
  tank: WaterTank | null = null;
  override initialize() {
    super.initialize();
    this.amountPerTransferFromThis = 50;
    if (this.tank) this.reagents = this.tank.reagents;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (this.tank) this.reagents = this.tank.reagents;
    // So you don't fill it with mutagen and then blast yourself in the face
    if (target.loc === this.loc) return;
    super.afterAttack(target, user, proximity);
  }
  override attackSelf() {}
  /** Leaving the wearer's hands snaps it back onto the tank */
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.tank && !this.tank.destroyed && this.loc !== this.tank) {
      user.toChat("<span class='notice'>The mister snaps back onto the watertank.</span>");
      this.addTimer(() => this.tank && this.forceMove(this.tank), 1);
    }
  }
}

/** The atmos nozzle: extinguisher, resin launcher, resin foamer */
export class AtmosNozzle extends Extinguisher {
  override type = "/obj/item/extinguisher/mini/nozzle";
  tank: WaterTank | null = null;
  mode: "extinguisher" | "launcher" | "foamer" = "extinguisher";
  resinCooldown = 0;
  metalCooldown = 0;
  override initialize() {
    super.initialize();
    this.safety = false;
  }
  override attackSelf(user: Mob) {
    this.mode = this.mode === "extinguisher" ? "launcher" : this.mode === "launcher" ? "foamer" : "extinguisher";
    user.toChat(this.mode === "launcher" ? "Swapped to resin launcher" : this.mode === "foamer" ? "Swapped to resin foamer" : "Swapped to water extinguisher");
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    const tankWater = () => this.tank?.reagents.list.find((r) => r.path === "/datum/reagent/water")?.volume ?? 0;
    if (this.mode === "extinguisher") {
      // The extinguisher spends the tank's water
      this.maxWater = this.tank?.volume ?? this.maxWater;
      this.water = tankWater();
      const before = this.water;
      super.afterAttack(target, user, proximity);
      const used = before - this.water;
      if (used > 0) this.tank?.reagents.remove("/datum/reagent/water", used);
      return;
    }
    const t = target.getTurf();
    if (!t) return;
    if (this.mode === "launcher") {
      if (world.time < this.resinCooldown) return user.toChat("<span class='warning'>Resin launcher is still recharging...</span>");
      if (tankWater() < 100) return user.toChat("<span class='warning'>You need at least 100 units of water to use the resin launcher!</span>");
      this.tank?.reagents.remove("/datum/reagent/water", 100);
      this.resinCooldown = world.time + 100;
      this.playSound("sound/items/syringeproj.ogg", 40, true);
      // A resin container lands and bursts into foam that smothers fires
      for (const x of world.turfsInRange(t, 1)) {
        if (x.density) continue;
        world.spawn("/obj/effect/particle_effect/foam/metal/resin", x);
        world.events.emit("extinguishTurf", x);
      }
      return;
    }
    // foamer: a resin wall, one tile at a time
    if (!proximity && Math.max(Math.abs(t.x - user.x), Math.abs(t.y - user.y)) > 1) return;
    if (world.time < this.metalCooldown) return user.toChat("<span class='warning'>Resin foam generator is resetting, please wait...</span>");
    if (t.density || t.contents.some((c) => c.isType("/obj/structure/foamedmetal"))) return;
    world.spawn("/obj/structure/foamedmetal/resin", t);
    this.metalCooldown = world.time + 20;
    user.toChat(`<span class='notice'>${e(this.name)} sprays a layer of resin.</span>`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.tank && !this.tank.destroyed && this.loc !== this.tank) {
      user.toChat("<span class='notice'>The nozzle snaps back onto the tank!</span>");
      this.addTimer(() => this.tank && this.forceMove(this.tank), 1);
    }
  }
}

registerType("/obj/item/watertank", WaterTank);
registerType("/obj/item/reagent_containers/spray/mister", Mister);
registerType("/obj/item/extinguisher/mini/nozzle", AtmosNozzle);

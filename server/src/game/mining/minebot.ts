// The minebot. Ported from modules/mining/minebot.dm: a little drone that wanders about picking up loose ore, or
// (click it on help intent, or hurt it) switches to attack mode and shoots wildlife with its built-in kinetic
// accelerator from a safe distance, holding fire if a person is in the way. Scan it with a mining scanner to make it
// drop its ore, weld it to patch it up, and fit it with melee and armour upgrades, or the AI upgrade that lets a
// ghost drive it
import type { Implant } from "../items/implants";
import { JOBS } from "../jobs";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Ore } from "./mining";
import { SentiencePotion } from "../research/xenobiology";
import { KineticAccelerator, Modkit } from "./kinetic";

const e = escapeHtml;
const COLLECT = 1;
const ATTACK = 2;
const ACTION_ICON = "icons/mob/actions/actions_mecha";

export class MiningDrone extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/mining_drone";
  mode = COLLECT;
  lightOn = false;
  /** Its built-in kinetic accelerator, which takes modkits like any other */
  storedGun: KineticAccelerator | null = null;
  override initialize() {
    super.initialize();
    this.faction = ["neutral"];
    this.storedGun = world.spawn<KineticAccelerator>("/obj/item/gun/energy/kinetic_accelerator/minebot", this);
    this.delOnDeath = 1;
    const act = (id: string, name: string, state: string, use: (m: Mob) => void) => this.addAction({ id: `minedrone_${id}`, name, icon: ACTION_ICON, state, bg: "bg_default", use });
    act("light", "Toggle Light", "mech_lights_off", () => this.toggleLight());
    act("meson", "Toggle Meson Vision", "meson", () => this.toggleMeson());
    act("mode", "Toggle Mode", "mech_cycle_equip_off", () => this.toggleMode());
    act("dump", "Dump Ore", "mech_eject", () => this.dropOre());
    world.spawn<Implant>("/obj/item/implant/radio/mining", this).implant(this);
    // an ID with a shaft miner's access
    const card = world.spawn<Item & { access: number[]; registeredName: string | null }>("/obj/item/card/id", this);
    card.access = [...(JOBS.get("Shaft Miner")?.access ?? [])];
    this.accessCard = card;
    this.setCollectBehavior();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.health < this.maxHealth) out.push(this.health >= this.maxHealth * 0.5 ? "<span class='warning'>It looks slightly dented.</span>" : "<span class='boldwarning'>It looks severely dented!</span>");
    out.push(`<span class='notice'>Using a mining scanner on it will instruct it to drop stored ore. <b>${this.storedOre().length} Stored Ore</b>\nField repairs can be done with a welder.</span>`);
    const g = this.storedGun;
    if (g && g.maxModCapacity) {
      out.push(`<b>${g.getRemainingModCapacity()}%</b> mod capacity remaining.`);
      for (const m of g.modkits) out.push(`<span class='notice'>There is a ${e(m.name)} installed, using <b>${m.cost}%</b> capacity.</span>`);
    }
    return out;
  }
  storedOre() {
    return this.contents.filter((c): c is Ore => c instanceof Ore);
  }
  toggleLight() {
    this.lightOn = !this.lightOn;
    this.lightRange = this.lightOn ? 6 : 0;
    this.toChat(`<span class='notice'>You toggle your light ${this.lightOn ? "on" : "off"}.</span>`);
  }
  toggleMeson() {
    this.sight ^= 16; // SEE_TURFS
    this.toChat(`<span class='notice'>You toggle your meson vision ${this.sight & 16 ? "on" : "off"}.</span>`);
  }
  toggleMode() {
    if (this.mode === ATTACK) this.setCollectBehavior();
    else this.setOffenseBehavior();
  }
  setCollectBehavior() {
    this.mode = COLLECT;
    this.visionRange = 9;
    this.searchObjects = 2;
    this.wander = 1;
    this.ranged = 0;
    this.minimumDistance = 1;
    this.retreatDistance = null;
    this.iconState = "mining_drone";
    this.toChat("<span class='info'>You are set to collect mode. You can now collect loose ore.</span>");
  }
  setOffenseBehavior() {
    this.mode = ATTACK;
    this.visionRange = 7;
    this.searchObjects = 0;
    this.wander = 0;
    this.ranged = 1;
    this.retreatDistance = 2;
    this.minimumDistance = 1;
    this.iconState = "mining_drone_offense";
    this.toChat("<span class='info'>You are set to attack mode. You can now attack from range.</span>");
  }
  /** CollectOre(): everything within reach */
  collectOre() {
    for (const t of world.turfsInRange(this.getTurf()!, 1)) for (const o of [...t.contents]) if (o instanceof Ore) o.forceMove(this);
  }
  dropOre(message = true) {
    const ores = this.storedOre();
    if (!ores.length) {
      if (message) this.toChat("<span class='warning'>You attempt to dump your stored ore, but you have none!</span>");
      return;
    }
    if (message) this.toChat("<span class='notice'>You dump your stored ore.</span>");
    for (const o of ores) o.forceMove(this.getTurf());
  }
  /** AttackingTarget(): ore is swept up while collecting; going for anything living puts it on the offensive */
  override attackTarget(t: Atom): boolean {
    if (t.isType("/obj/item/stack/ore") && this.mode === COLLECT) {
      this.collectOre();
      return false;
    }
    if (t instanceof Living) this.setOffenseBehavior();
    return super.attackTarget(t);
  }
  /** OpenFire(): through the stored accelerator, so it takes modkits like any other */
  override openFire(A: Atom) {
    if (this.friendlyFireCheck(A)) return;
    this.storedGun?.afterAttack(A, this, false);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/mining_scanner") || item.isType("/obj/item/t_scanner/adv_mining_scanner")) {
      user.toChat(`<span class='info'>You instruct ${e(this.name)} to drop any collected ore.</span>`);
      this.dropOre();
      return true;
    }
    // Modkits and the crowbar go to the accelerator inside
    if ((item.isTool("crowbar") || item instanceof Modkit) && this.storedGun) return this.storedGun.attackBy(item, user);
    if (item.isTool("welder")) {
      if (this.mode === ATTACK) return user.toChat(`<span class='warning'>${e(this.name)} can't be repaired while in attack mode!</span>`), true;
      if (this.health >= this.maxHealth) return user.toChat(`<span class='info'>${e(this.name)} is at full integrity.</span>`), true;
      void item.useTool(this, user, 0, 40).then((ok: boolean) => {
        if (!ok) return;
        this.adjustBruteLoss(-15);
        user.toChat(`<span class='info'>You repair some of the armor on ${e(this.name)}.</span>`);
      });
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (user.intent === "help" && user !== (this as Mob)) {
      this.toggleMode();
      user.toChat(this.mode === COLLECT ? `<span class='info'>${e(this.name)} has been set to search and store loose ore.</span>` : `<span class='info'>${e(this.name)} has been set to attack hostile wildlife.</span>`);
      return true;
    }
    return super.attackHand(user);
  }
  /** adjustHealth(): getting hurt puts it on the offensive */
  override adjustHealth(amount: number, update = true, forced = false): number {
    if (this.mode !== ATTACK && amount > 0) this.setOffenseBehavior();
    return super.adjustHealth(amount, update, forced);
  }
  override death(gibbed = false) {
    this.dropOre(false);
    if (this.storedGun) for (const m of [...this.storedGun.modkits]) m.uninstall(this.storedGun);
    this.deathmessage = "blows apart!";
    super.death(gibbed);
  }
  /** A mind of its own knows where it is shooting */
  override sentienceAct() {
    super.sentienceAct();
    this.checkFriendlyFire = 0;
  }
  /** Kinetic bolts with the passthrough mod, and destabilizer shots, fly straight through */
  override canPass(mover: import("../../engine/movable").Movable, target: import("../../engine/turf").Turf, from: import("../../engine/turf").Turf | null) {
    if (mover.isType("/obj/item/projectile/destabilizer")) return true;
    const ka = (mover as { kineticGun?: KineticAccelerator | null }).kineticGun;
    if (ka?.modkits.some((m) => m.isType("/obj/item/borg/upgrade/modkit/minebot_passthrough"))) return true;
    return super.canPass(mover, target, from);
  }
}

/** Minebot upgrades: melee (+7 damage) and armour (+45 health), one of each */
export class MinebotUpgrade extends Item {
  override type = "/obj/item/mine_bot_upgrade";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof MiningDrone)) return;
    this.upgrade(target, user);
  }
  upgrade(m: MiningDrone, user: Mob) {
    const base = resolvedVars(m.type) as { meleeDamageUpper?: number; maxHealth?: number };
    if (this.isType("/obj/item/mine_bot_upgrade/health")) {
      if (m.maxHealth !== (base.maxHealth ?? 125)) return user.toChat(`<span class='warning'>${e(m.name)} already has reinforced armor!</span>`);
      m.maxHealth += 45;
      m.updateHealth();
    } else {
      if (m.meleeDamageUpper !== (base.meleeDamageUpper ?? 15)) return user.toChat(`<span class='warning'>${e(m.name)} already has a combat upgrade installed!</span>`);
      m.meleeDamageLower += 7;
      m.meleeDamageUpper += 7;
    }
    user.toChat(`<span class='notice'>You install ${e(this.name)} in ${e(m.name)}.</span>`);
    this.qdel();
  }
}

/** The minebot AI upgrade: stats reset to stock plus a little, which overrides the other upgrades */
export class MinebotAIUpgrade extends SentiencePotion {
  override type = "/obj/item/slimepotion/slime/sentience/mining";
  override afterSuccess(_user: Mob, sm: SimpleAnimal) {
    if (!(sm instanceof MiningDrone)) return;
    const base = resolvedVars(sm.type) as { maxHealth?: number; meleeDamageLower?: number; meleeDamageUpper?: number; moveToDelay?: number };
    const v = resolvedVars(this.type) as { baseHealthAdd?: number; baseDamageAdd?: number; baseSpeedAdd?: number; baseCooldownAdd?: number };
    sm.maxHealth = (base.maxHealth ?? 125) + (v.baseHealthAdd ?? 5);
    sm.meleeDamageLower = (base.meleeDamageLower ?? 15) + (v.baseDamageAdd ?? 1);
    sm.meleeDamageUpper = (base.meleeDamageUpper ?? 15) + (v.baseDamageAdd ?? 1);
    sm.moveToDelay = (base.moveToDelay ?? 1000) + (v.baseSpeedAdd ?? 100);
    if (sm.storedGun) sm.storedGun.overheatTime += v.baseCooldownAdd ?? 1000;
    sm.updateHealth();
  }
}

registerType("/mob/living/simple_animal/hostile/mining_drone", MiningDrone);
registerType("/obj/item/mine_bot_upgrade", MinebotUpgrade);
registerType("/obj/item/slimepotion/slime/sentience/mining", MinebotAIUpgrade);

// Reactive armour (clothing/suits/reactive_armour.dm): switched on, it answers about every other blow by throwing the
// wearer clear, setting everyone alight, vanishing behind a decoy, arcing, pushing everyone away or a table. An anomaly
// core in an empty shell decides which
import { TESLA_IGNORE_1, escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, type AttackType } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { Movable, MOVE_FORCE_EXTREMELY_STRONG } from "../../engine/movable";
import { TESLA_MOB_DAMAGE, TESLA_OBJ_DAMAGE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { dirTo } from "@vmstation/shared";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import type { Illusion } from "../antag/cult_items";
import { AnomalyCore } from "../effects/anomalies";
import { doSparks } from "../effects/effects";
import { addFingerprint } from "../forensics";
import { Carbon } from "../mobs/human";
import type { Living } from "../mobs/living";
import { teslaZap } from "../power/singularity";
import { getEdgeTargetTurf, pick, prob, pThem } from "../util";
import { Clothing } from "./items";

/** anomaly_armour_types */
const ANOMALY_ARMOUR: Readonly<Record<string, string>> = {
  "/obj/effect/anomaly/grav": "/obj/item/clothing/suit/armor/reactive/repulse",
  "/obj/effect/anomaly/flux": "/obj/item/clothing/suit/armor/reactive/tesla",
  "/obj/effect/anomaly/bluespace": "/obj/item/clothing/suit/armor/reactive/teleport",
};

/** /obj/item/reactive_armour_shell */
export class ReactiveArmourShell extends Item {
  override type = "/obj/item/reactive_armour_shell";
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    const done = super.attackBy(I, user, params);
    if (!(I instanceof AnomalyCore)) return done;
    user.toChat(`You insert ${e(I.name)} into the chest plate, and the armour gently hums to life.`);
    // Lets not cheat the player if an anomaly type doesnt have its own armour coded
    world.spawn(ANOMALY_ARMOUR[I.anomalyType] ?? "/obj/item/clothing/suit/armor/reactive/stealth", this.getTurf());
    this.qdel();
    I.qdel();
    return true;
  }
}
registerType("/obj/item/reactive_armour_shell", ReactiveArmourShell);

/** /obj/item/clothing/suit/armor/reactive: the kinds say what they do in react() */
export class ReactiveArmour extends Clothing {
  override type = "/obj/item/clothing/suit/armor/reactive";
  active = false;
  reactivearmorCooldownDuration = 0;
  reactivearmorCooldown = 0;
  override attackSelf(user: Mob) {
    this.setActive(!this.active);
    user.toChat(`<span class='notice'>${e(this.name)} is now ${this.active ? "" : "in"}active.</span>`);
    addFingerprint(this, user);
    return true;
  }
  protected setActive(on: boolean) {
    this.active = on;
    this.iconState = this.itemState = on ? "reactive" : "reactiveoff";
    this.updateIcon();
    if (this.loc?.isType("/mob")) (this.loc as Mob).updateIcon();
  }
  /** emp_act(): off, and it takes twenty seconds to recover */
  override empAct(severity: number) {
    super.empAct(severity);
    this.setActive(false);
    this.reactivearmorCooldown = world.time + 20000;
  }
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, _finalBlockChance: number, _damage: number, _attackType: AttackType): boolean {
    if (!this.active || !prob(this.hitReactionChance)) return false;
    if (world.time < this.reactivearmorCooldown) {
      this.recharging(owner as Living);
      return false;
    }
    const blocked = this.react(owner as Living, attackText);
    if (blocked !== null) this.reactivearmorCooldown = world.time + this.reactivearmorCooldownDuration;
    return !!blocked;
  }
  protected recharging(_owner: Living) {}
  /** Whether the blow is blocked; null when nothing came of it and it needn't recharge */
  protected react(_owner: Living, _attackText: string): boolean | null {
    return null;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive", ReactiveArmour);

/** Somewhere within range that isn't dense or near the edge of the world, or failing that anywhere within range */
function flungTo(owner: Living, range: number): Turf | null {
  const here = owner.getTurf();
  if (!here) return null;
  const level = world.level(here.z);
  const around = [...world.turfsInRange(here, range)];
  const good = level ? around.filter((T) => !T.density && T.x <= level.width - range && T.x >= range && T.y <= level.height - range && T.y >= range) : [];
  return pick(good.length ? good : around) ?? null;
}

/** When the wearer gets hit, this armor will teleport the user a short distance away (to safety or to more danger, no one knows. That's the fun of it!) */
export class ReactiveTeleportArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/teleport";
  teleRange = 6;
  radAmount = 15;
  protected override recharging(owner: Living) {
    owner.visibleMessage(`<span class='danger'>The reactive teleport system is still recharging! It fails to teleport ${e(owner.name)}!</span>`);
  }
  protected override react(owner: Living, attackText: string) {
    owner.visibleMessage(`<span class='danger'>The reactive teleport system flings ${e(owner.name)} clear of ${attackText}, shutting itself off in the process!</span>`);
    owner.getTurf()?.playSound("sound/magic/blink.ogg", 100, true);
    const picked = flungTo(owner, this.teleRange);
    if (!picked) return null;
    owner.forceMove(picked);
    owner.radAct(this.radAmount);
    return true;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive/teleport", ReactiveTeleportArmour);

export class ReactiveFireArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/fire";
  protected override recharging(owner: Living) {
    owner.visibleMessage(`<span class='danger'>The reactive incendiary armor on ${e(owner.name)} activates, but fails to send out flames as it is still recharging its flame jets!</span>`);
  }
  protected override react(owner: Living, attackText: string) {
    owner.visibleMessage(`<span class='danger'>${e(this.name)} blocks ${attackText}, sending out jets of flame!</span>`);
    const here = owner.getTurf();
    here?.playSound("sound/magic/fireball.ogg", 100, true);
    for (const T of here ? world.turfsInRange(here, 6) : []) {
      for (const C of T.contents) {
        if (!(C instanceof Carbon) || C === owner) continue;
        C.fireStacks += 8;
        C.igniteMob();
      }
    }
    owner.fireStacks = -20;
    return true;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive/fire", ReactiveFireArmour);

/** Four seconds unseen, behind a copy that runs away. The blow still lands */
export class ReactiveStealthArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/stealth";
  protected override recharging(owner: Living) {
    owner.visibleMessage(`<span class='danger'>The reactive stealth system on ${e(owner.name)} activates, but is still recharging its holographic emitters!</span>`);
  }
  protected override react(owner: Living, attackText: string) {
    const E = world.spawn<Illusion>("/mob/living/simple_animal/hostile/illusion/escape", owner.loc);
    E.copyParent(owner, 5000);
    E.giveTarget(owner); // so it starts running right away
    E.goto(owner, E.moveToDelay, E.minimumDistance);
    owner.alpha = 0;
    // We pretend to be hit, since blocking it would stop the message otherwise
    owner.visibleMessage(`<span class='danger'>${e(owner.name)} is hit by ${attackText} in the chest!</span>`);
    this.addTimer(() => (owner.alpha = 255), 4000);
    return false;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive/stealth", ReactiveStealthArmour);

export class ReactiveTeslaArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/tesla";
  teslaPower = 25000;
  teslaRange = 20;
  teslaFlags = TESLA_MOB_DAMAGE | TESLA_OBJ_DAMAGE;
  override dropped(user: Mob) {
    super.dropped(user);
    user.flags1 &= ~TESLA_IGNORE_1;
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_suit") user.flags1 |= TESLA_IGNORE_1;
  }
  protected override recharging(owner: Living) {
    doSparks(1, true, this);
    owner.visibleMessage(`<span class='danger'>The tesla capacitors on ${e(owner.name)}'s reactive tesla armor are still recharging! The armor merely emits some sparks.</span>`);
  }
  protected override react(owner: Living, attackText: string) {
    owner.visibleMessage(`<span class='danger'>${e(this.name)} blocks ${attackText}, sending out arcs of lightning!</span>`);
    teslaZap(owner, this.teslaRange, this.teslaPower, this.teslaFlags);
    return true;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive/tesla", ReactiveTeslaArmour);

export class ReactiveRepulseArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/repulse";
  repulseForce = MOVE_FORCE_EXTREMELY_STRONG;
  protected override recharging(owner: Living) {
    owner.visibleMessage("<span class='danger'>The repulse generator is still recharging!</span>");
  }
  protected override react(owner: Living, attackText: string) {
    const T = owner.getTurf();
    if (!T) return null;
    T.playSound("sound/magic/repulse.ogg", 100, true);
    owner.visibleMessage(`<span class='danger'>${e(this.name)} blocks ${attackText}, converting the attack into a wave of force!</span>`);
    const thrown: Movable[] = [];
    for (const O of world.turfsInRange(T, 7)) for (const A of O.contents) if (A instanceof Movable && A !== owner && !A.anchored) thrown.push(A);
    for (const A of thrown) {
      // get_step_away() from the same tile picks any direction
      const away = A.x === T.x && A.y === T.y ? pick([1, 2, 4, 8, 5, 6, 9, 10]) : dirTo(T.x, T.y, A.x, A.y);
      A.safeThrowAt(getEdgeTargetTurf(T, away), 10, 1, null, true, false, null, this.repulseForce);
    }
    return true;
  }
}
registerType("/obj/item/clothing/suit/armor/reactive/repulse", ReactiveRepulseArmour);

/** If you can't beat the memes, embrace them */
export class ReactiveTableArmour extends ReactiveArmour {
  override type = "/obj/item/clothing/suit/armor/reactive/table";
  teleRange = 10;
  protected override recharging(owner: Living) {
    owner.visibleMessage("<span class='danger'>The reactive table armor's fabricators are still on cooldown!</span>");
  }
  protected override react(owner: Living, attackText: string) {
    const who = e(owner.name);
    owner.visibleMessage(`<span class='danger'>The reactive teleport system flings ${who} clear of ${attackText} and slams ${pThem(owner)} into a fabricated table!</span>`);
    owner.visibleMessage(`<font color='red' size='3'>${who} GOES ON THE TABLE!!!</font>`);
    owner.paralyze(4000);
    const picked = flungTo(owner, this.teleRange);
    if (!picked) return null;
    owner.forceMove(picked);
    world.spawn("/obj/structure/table", owner.getTurf());
    return true;
  }
  override empAct(_severity: number) {}
}
registerType("/obj/item/clothing/suit/armor/reactive/table", ReactiveTableArmour);

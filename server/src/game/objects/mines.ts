// game/objects/effects/mines.dm: mines that go off when something walks over them, and the pickup orbs that go off
// for whoever touches them. The red orb is the blood contract's bloodbath (mining/lavaland/necropolis_chests.dm).
import { CloseCode } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { MovementType, type Movable } from "../../engine/movable";
import { Mob, NODROP } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Effect, doSparks } from "../effects/effects";
import { ON_FOOT, Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { explosion } from "../explosion";
import { atmosSpawnAir } from "../atmos/air";
import { halDelusion } from "../hallucination";
import { log, LogCategory } from "../../log";

/** The bloodbath's client colour matrices */
const RED_SPLASH = [1, 0, 0, 0.8, 0.2, 0, 0.8, 0, 0.2, 0.1, 0, 0];
const PURE_RED = [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0];

/** MOVESPEED_ID_YELLOW_ORB */
const MOVESPEED_ID_YELLOW_ORB = "YELLOW_ORB";

/** /obj/effect/mine: a dummy that only clicks */
export class Mine extends Effect {
  override type = "/obj/effect/mine";
  triggered = false;

  /** mineEffect() */
  protected mineEffect(victim: Movable): void | Promise<void> {
    if (victim instanceof Mob) victim.toChat("<span class='danger'>*click*</span>");
  }

  /** Crossed(): anything but a flying mob sets it off, as long as it is on the floor */
  override crossed(AM: Movable): void {
    if (!this.loc || this.loc !== this.getTurf()) return;
    if (AM instanceof Mob && AM.movementType & MovementType.Flying) return;
    this.triggermine(AM);
  }

  /** triggermine() */
  triggermine(victim: Movable): void {
    if (this.triggered) return;
    // Set before the sparks, which cross the mine as they spawn here (a DM new() crosses nothing)
    this.triggered = true;
    this.visibleMessage(`<span class='danger'>${e(victim.name)} sets off ${e(this.name)}!</span>`);
    doSparks(3, true, this);
    void this.mineEffect(victim);
    this.qdel();
  }
}

/** /obj/effect/mine/explosive */
export class ExplosiveMine extends Mine {
  override type = "/obj/effect/mine/explosive";
  rangeDevastation = 0;
  rangeHeavy = 1;
  rangeLight = 2;
  rangeFlash = 3;

  protected override mineEffect(): void {
    explosion(this, this.rangeDevastation, this.rangeHeavy, this.rangeLight, this.rangeFlash);
  }
}

/** /obj/effect/mine/stun */
export class StunMine extends Mine {
  override type = "/obj/effect/mine/stun";
  stunTime = 8000;

  protected override mineEffect(victim: Movable): void {
    if (victim instanceof Living) victim.paralyze(this.stunTime);
  }
}

/** /obj/effect/mine/kickmine: disconnects whoever steps on it */
export class KickMine extends Mine {
  override type = "/obj/effect/mine/kickmine";

  protected override mineEffect(victim: Movable): void {
    if (!(victim instanceof Living) || !victim.client) return;
    victim.toChat("<span class='userdanger'>You have been kicked FOR NO REISIN!</span>");
    victim.client.conn?.leave(CloseCode.Kicked);
  }
}

/** /obj/effect/mine/gas: oxygen, unless a subtype says otherwise */
export class GasMine extends Mine {
  override type = "/obj/effect/mine/gas";
  gasAmount = 360;
  gasType = "o2";

  protected override mineEffect(): void {
    atmosSpawnAir(this, `${this.gasType}=${this.gasAmount}`);
  }
}

/** /obj/effect/mine/sound: a bike horn, or the bwoink mine's adminhelp */
export class SoundMine extends Mine {
  override type = "/obj/effect/mine/sound";
  sound = "sound/items/bikehorn.ogg";

  protected override mineEffect(): void {
    this.playSound(this.sound, 100, true);
  }
}

/** /obj/effect/mine/pickup: an orb that vanishes as it goes off, without the sparks or the message */
export class PickupMine extends Mine {
  override type = "/obj/effect/mine/pickup";
  duration = 0;

  override triggermine(victim: Movable): void {
    if (this.triggered) return;
    this.triggered = true;
    this.invisibility = 101;
    void this.runEffect(victim);
  }

  /** The effect may wait out its duration before the orb is deleted */
  private async runEffect(victim: Movable): Promise<void> {
    await this.mineEffect(victim);
    this.qdel();
  }

  /** world.time based sleep() */
  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.addTimer(resolve, ms));
  }
}

/** /obj/effect/mine/pickup/bloodbath: the Red Orb. Two minutes of a demon's delusions and a chainsaw that won't let go */
export class Bloodbath extends PickupMine {
  override type = "/obj/effect/mine/pickup/bloodbath";
  override duration = 120000;

  /** Public, as the blood contract sets it off on its target directly */
  override async mineEffect(victim: Movable): Promise<void> {
    if (!(victim instanceof Carbon) || !victim.client) return;
    victim.toChat("<span class='reallybig redtext'>RIP AND TEAR</span>");
    void halDelusion(victim, "demon", this.duration, false);
    const chainsaw = world.spawn<Item>("/obj/item/twohanded/required/chainsaw/doomslayer", victim.loc ?? victim.getTurf());
    log(LogCategory.Attack, `${victim.userkey}/${victim.realName} entered a blood frenzy`);
    chainsaw.itemFlags |= NODROP;
    victim.dropAllHeld();
    victim.putInHands(chainsaw);
    chainsaw.attackSelf(victim);
    (chainsaw as Item & { wield?(user: Mob): void }).wield?.(victim);
    victim.reagents?.add("/datum/reagent/medicine/adminordrazine", 25);
    victim.toChat("<span class='warning'>KILL, KILL, KILL! YOU HAVE NO ALLIES ANYMORE, KILL THEM ALL!</span>");
    // client.color: pure red at once, a red splash over a second, then back to normal over the frenzy
    victim.client.sendFx({
      kind: "color",
      colorSteps: [
        { matrix: PURE_RED, ms: 0 },
        { matrix: RED_SPLASH, ms: 1000, easeOut: true },
        { matrix: null, ms: this.duration },
      ],
    });
    await this.sleep(1000 + this.duration);
    victim.toChat("<span class='notice'>Your bloodlust seeps back into the bog of your subconscious and you regain self control.</span>");
    chainsaw.qdel();
    log(LogCategory.Attack, `${victim.userkey}/${victim.realName} exited a blood frenzy`);
    this.qdel();
  }
}

/** /obj/effect/mine/pickup/healing: the Blue Orb */
export class HealingOrb extends PickupMine {
  override type = "/obj/effect/mine/pickup/healing";

  protected override mineEffect(victim: Movable): void {
    if (!(victim instanceof Carbon) || !victim.client) return;
    victim.toChat("<span class='notice'>You feel great!</span>");
    victim.revive(true, true);
  }
}

/** /obj/effect/mine/pickup/speed: the Yellow Orb */
export class SpeedOrb extends PickupMine {
  override type = "/obj/effect/mine/pickup/speed";
  override duration = 30000;

  protected override async mineEffect(victim: Movable): Promise<void> {
    if (!(victim instanceof Carbon) || !victim.client) return;
    victim.toChat("<span class='notice'>You feel fast!</span>");
    victim.addMovespeedModifier(MOVESPEED_ID_YELLOW_ORB, -2, ON_FOOT);
    await this.sleep(this.duration);
    victim.removeMovespeedModifier(MOVESPEED_ID_YELLOW_ORB);
    victim.toChat("<span class='notice'>You slow down.</span>");
  }
}

registerType("/obj/effect/mine", Mine);
registerType("/obj/effect/mine/explosive", ExplosiveMine);
registerType("/obj/effect/mine/stun", StunMine);
registerType("/obj/effect/mine/kickmine", KickMine);
registerType("/obj/effect/mine/gas", GasMine);
registerType("/obj/effect/mine/sound", SoundMine);
registerType("/obj/effect/mine/pickup", PickupMine);
registerType("/obj/effect/mine/pickup/bloodbath", Bloodbath);
registerType("/obj/effect/mine/pickup/healing", HealingOrb);
registerType("/obj/effect/mine/pickup/speed", SpeedOrb);

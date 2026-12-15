// Gibtonite, from turfs/simulated/minerals.dm and mining/ores_coins.dm. Strike a gibtonite deposit and it starts a
// chain reaction; a mining scanner held to it stops the reaction, and the closer it was to going off, the better
// the ore. The ore itself goes off when struck, shot or blasted, or by signal once an igniter is wired in.
import { TwoHanded } from "../items/gear";
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Mineral } from "../turfs/turfs";
import { ChangeTurfFlag, type Turf } from "../../engine/turf";
import { globalProc } from "../../engine/datum";
import type { Overlay } from "@vmstation/shared";
import { rand } from "../util";
import { explosion } from "../explosion";
import { logBomber } from "../../admin/secrets_logs";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { ExplosiveWires, isWireTool } from "../wires";

const UNSTRUCK = 0, ACTIVE = 1, STABLE = 2, DETONATE = 3;
const QUALITY_LOW = 1, QUALITY_MEDIUM = 2, QUALITY_HIGH = 3;
/** z != 5 in the original: set off off the mining level and the admins hear about it */
const notMining = (a: Atom) => world.levelsWithTrait("mining")[0]?.z !== a.getTurf()?.z;

function scanner(i: Item) {
  return i.isType("/obj/item/mining_scanner") || i.isType("/obj/item/t_scanner/adv_mining_scanner");
}

/** /turf/closed/mineral/gibtonite: strike it and it starts a chain reaction; a mining scanner stops it */
export class GibtoniteDeposit extends Mineral {
  override type = "/turf/closed/mineral/gibtonite";
  /** Countdown till explosion, but also rewards the player for how close you were to detonation when you defuse it */
  detTime = 8;
  /** How far into the lifecycle of gibtonite we are */
  stage = UNSTRUCK;
  activatedOverlay: Overlay | null = null;

  override initialize() {
    // So you don't know exactly when the hot potato will explode
    this.detTime = rand(8, 10);
    super.initialize();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.activatedOverlay) o.push(this.activatedOverlay);
    return o;
  }

  /** attackby(): a mining scanner (or an advanced one, only while active) stops the reaction; then the rock's own */
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isType("/obj/item/mining_scanner") || (I.isType("/obj/item/t_scanner/adv_mining_scanner") && this.stage === ACTIVE)) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} holds ${e(I.name)} to ${e(this.name)}...</span>`, `<span class='notice'>You use ${e(I.name)} to locate where to cut off the chain reaction and attempt to stop it...</span>`);
      this.defuse();
    }
    return super.attackBy(I, user);
  }

  /** explosive_reaction() */
  explosiveReaction(user: Mob | null = null, triggeredByExplosion = false) {
    if (this.stage !== UNSTRUCK) return;
    this.activatedOverlay = { icon: "icons/turf/smoothrocks", state: "rock_Gibtonite_active", layer: 0.5 };
    this.name = "gibtonite deposit";
    this.desc = "An active gibtonite reserve. Run!";
    this.stage = ACTIVE;
    this.updateIcon();
    this.visibleMessage("<span class='danger'>There was gibtonite inside! It's going to explode!</span>");
    const notifyAdmins = notMining(this);
    if (!triggeredByExplosion) logBomber(`${user?.userkey ?? "?"} has trigged a gibtonite deposit reaction via ${this.name} at (${this.x},${this.y},${this.z})`);
    else logBomber(`An explosion has triggered a gibtonite deposit reaction via ${this.name} at (${this.x},${this.y},${this.z})`);
    if (notifyAdmins) messageAdmins(`${triggeredByExplosion ? "An explosion" : user?.userkey ?? "?"} has triggered a gibtonite deposit reaction at ${this.x},${this.y},${this.z}.`);
    void this.countdown(notifyAdmins);
  }

  /** countdown(): half a second a step, while it's still this deposit */
  async countdown(notifyAdmins = false) {
    let T: Turf = this;
    while (T instanceof GibtoniteDeposit && T.stage === ACTIVE && T.detTime > 0 && T.mineralAmt >= 1) {
      T.detTime--;
      await new Promise<void>((resolve) => globalProc.addTimer(resolve, 5));
      T = world.turfAt(this.x, this.y, this.z) ?? T;
    }
    if (T instanceof GibtoniteDeposit && T.stage === ACTIVE && T.detTime <= 0 && T.mineralAmt >= 1) {
      T.mineralAmt = 0;
      T.stage = DETONATE;
      explosion(T, 1, 3, 5, 0, notifyAdmins);
    }
  }

  /** defuse() */
  defuse() {
    if (this.stage !== ACTIVE) return;
    this.activatedOverlay = { icon: "icons/turf/smoothrocks", state: "rock_Gibtonite_inactive", layer: 0.5 };
    this.updateIcon();
    this.desc = "An inactive gibtonite reserve. The ore can be extracted.";
    this.stage = STABLE;
    if (this.detTime < 0) this.detTime = 0;
    this.visibleMessage(`<span class='notice'>The chain reaction was stopped! The gibtonite had ${this.detTime} reactions left till the explosion!</span>`);
  }

  /** gets_drilled(): the first strike sets it off, a second blows it, a defused one gives up the ore */
  override getsDrilled(user: Mob | null = null, triggeredByExplosion = false) {
    // Gibtonite deposit is activated
    if (this.stage === UNSTRUCK && this.mineralAmt >= 1) {
      this.playSound("sound/effects/hit_on_shattered_glass.ogg", 50, true);
      this.explosiveReaction(user, triggeredByExplosion);
      return;
    }
    // Gibtonite deposit goes kaboom
    if (this.stage === ACTIVE && this.mineralAmt >= 1) {
      this.mineralAmt = 0;
      this.stage = DETONATE;
      explosion(this, 1, 2, 5, 0, false);
    }
    // benign and extractable: the closer it was to blowing up, the better the ore
    if (this.stage === STABLE) {
      const G = world.spawn<GibtoniteOre>("/obj/item/twohanded/required/gibtonite", this);
      if (this.detTime <= 0) {
        G.quality = QUALITY_HIGH;
        G.iconState = "Gibtonite ore 3";
      }
      if (this.detTime >= 1 && this.detTime <= 2) {
        G.quality = QUALITY_MEDIUM;
        G.iconState = "Gibtonite ore 2";
      }
    }
    if (this.destroyed) return;
    const flags = this.deferChange ? ChangeTurfFlag.DeferChange : 0;
    const T = this.scrapeAway(1, flags);
    T.addTimer(() => T.afterChange(0), 1, TimerFlag.Unique, "AfterChange");
  }
}

/** /datum/wires/explosive/gibtonite: two dud wires, and anything done to them sets it off */
class GibtoniteWires extends ExplosiveWires {
  override holderType = "/obj/item/twohanded/required/gibtonite";
  constructor(private readonly P: GibtoniteOre) {
    super(P);
  }
  explode() {
    this.P.reaction(null, 2);
  }
}

/** The ore: a mining charge waiting to happen */
export class GibtoniteOre extends TwoHanded {
  override type = "/obj/item/twohanded/required/gibtonite";
  primed = false;
  detTime = 100;
  quality = QUALITY_LOW;
  attacher = "UNKNOWN";
  /** Only once an igniter is attached */
  wires: GibtoniteWires | null = null;
  /** det_timer */
  private detTimer: TimerId | null = null;
  override buildOverlays() {
    return this.wires ? [{ icon: this.icon, state: "Gibtonite_igniter" }] : [];
  }
  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.wires && item.isType("/obj/item/assembly/igniter")) {
      user.visibleMessage(`${e(user.name)} attaches ${e(item.name)} to ${e(this.name)}.`, `<span class='notice'>You attach ${e(item.name)} to ${e(this.name)}.</span>`);
      this.wires = new GibtoniteWires(this);
      this.attacher = user.userkey ?? user.name;
      item.qdel();
      this.updateIcon();
      return true;
    }
    if (this.wires && !this.primed) {
      if (isWireTool(item)) {
        this.wires.interact(user);
        return true;
      }
    }
    if (item.isTool("mining") || item.isType("/obj/item/resonator") || item.force >= 10) {
      this.reaction(user, 0);
      return true;
    }
    if (this.primed) {
      if (scanner(item) || item.isTool("multitool")) {
        this.primed = false;
        deltimer(this.detTimer);
        this.detTimer = null;
        user.visibleMessage("The chain reaction was stopped! ...The ore's quality looks diminished.", "<span class='notice'>You stopped the chain reaction. ...The ore's quality looks diminished.</span>");
        this.iconState = "Gibtonite ore";
        this.quality = QUALITY_LOW;
        this.updateIcon();
        return true;
      }
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (this.wires) this.wires.interact(user);
    else super.attackSelf(user);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    this.reaction((P.firer instanceof Mob ? P.firer : null), 0);
    return super.bulletAct(P, defZone);
  }
  override exAct() {
    this.reaction(null, 1);
  }
  /** GibtoniteReaction(): primed, and it'll go off in ten seconds */
  reaction(user: Mob | null, triggeredBy: number) {
    if (this.primed) return;
    this.primed = true;
    this.playSound("sound/effects/hit_on_shattered_glass.ogg", 50, true);
    this.iconState = "Gibtonite active";
    this.updateIcon();
    const notify = notMining(this);
    const t = this.getTurf();
    if (triggeredBy === 1) logBomber(`An explosion has primed a ${this.name} for detonation at (${t?.x},${t?.y},${t?.z})`);
    else if (triggeredBy === 2) {
      if (notify) messageAdmins(`A signal has triggered a ${this.name} to detonate at ${t?.x},${t?.y},${t?.z}. Igniter attacher: ${this.attacher}`);
      const msg = `A signal has primed a ${this.name} for detonation at (${t?.x},${t?.y},${t?.z}). Igniter attacher: ${this.attacher}.`;
      log(LogCategory.Game, msg);
      logBomber(msg);
    } else {
      user?.visibleMessage(`<span class='warning'>${e(user.name)} strikes ${e(this.name)}, causing a chain reaction!</span>`, `<span class='danger'>You strike ${e(this.name)}, causing a chain reaction.</span>`);
      logBomber(`${user?.userkey ?? "?"} has primed a ${this.name} for detonation at (${t?.x},${t?.y},${t?.z})`);
    }
    // a global timer, so the blast lands wherever the ore has been carried
    this.detTimer = this.addTimer(() => this.detonate(notify), this.detTime, TimerFlag.Stoppable);
  }
  detonate(notify: boolean) {
    if (!this.primed || this.destroyed) return;
    const where = this.getTurf();
    if (this.quality === QUALITY_HIGH) explosion(where, 2, 4, 9, 0, notify);
    else if (this.quality === QUALITY_MEDIUM) explosion(where, 1, 2, 5, 0, notify);
    else explosion(where, 0, 1, 3, 0, notify);
    this.qdel();
  }
}
registerType("/obj/item/twohanded/required/gibtonite", GibtoniteOre);
registerType("/turf/closed/mineral/gibtonite", GibtoniteDeposit);

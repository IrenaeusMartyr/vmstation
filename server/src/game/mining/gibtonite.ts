// Gibtonite, from turfs/simulated/minerals.dm and mining/ores_coins.dm. Strike a gibtonite deposit and it starts a
// chain reaction; a mining scanner held to it stops the reaction, and the closer it was to going off, the better
// the ore. The ore itself goes off when struck, shot or blasted, or by signal once an igniter is wired in.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { TimerFlag, deltimer, type TimerId } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Mineral, mineralHooks } from "../turfs/turfs";
import { explosion } from "../explosion";
import { logBomber } from "../../admin/secrets_logs";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { ExplosiveWires, isWireTool } from "../wires";

const UNSTRUCK = 0, ACTIVE = 1, STABLE = 2, DETONATE = 3;
const QUALITY_LOW = 1, QUALITY_MEDIUM = 2, QUALITY_HIGH = 3;
/** the mining level (z 5 in the original): set off anywhere else and the admins hear about it */
const notMining = (a: Atom) => world.levelsWithTrait("mining")[0]?.z !== a.getTurf()?.z;

function scanner(i: Item) {
  return i.isType("/obj/item/mining_scanner") || i.isType("/obj/item/t_scanner/adv_mining_scanner");
}
const timers = new WeakMap<Mineral, ReturnType<typeof setTimeout>>();

/** explosive_reaction(): the deposit lights up and starts counting down */
function explosiveReaction(m: Mineral, user: Mob | null, byExplosion: boolean) {
  if (m.gibtoniteStage !== UNSTRUCK) return;
  m.name = "gibtonite deposit";
  m.desc = "An active gibtonite reserve. Run!";
  m.gibtoniteStage = ACTIVE;
  m.updateIcon();
  m.visibleMessage("<span class='danger'>There was gibtonite inside! It's going to explode!</span>");
  const notify = notMining(m);
  logBomber(byExplosion ? `An explosion has trigged a gibtonite deposit reaction at (${m.x},${m.y},${m.z})` : `${user?.ckey ?? "?"} has trigged a gibtonite deposit reaction at (${m.x},${m.y},${m.z})`);
  if (notify) messageAdmins(`${byExplosion ? "An explosion" : user?.ckey ?? "?"} triggered a gibtonite deposit reaction at ${m.x},${m.y},${m.z}.`);
  // countdown(): half a second a step
  const tick = () => {
    if (m.destroyed || !(m instanceof Mineral) || m.gibtoniteStage !== ACTIVE || m.mineAmount < 1) return;
    if (m.detTime > 0) {
      m.detTime--;
      timers.set(m, setTimeout(tick, 500));
      return;
    }
    m.mineAmount = 0;
    m.gibtoniteStage = DETONATE;
    explosion(m, 1, 3, 5, 0, notify);
  };
  timers.set(m, setTimeout(tick, 500));
}

/** defuse() */
function defuse(m: Mineral) {
  if (m.gibtoniteStage !== ACTIVE) return;
  const t = timers.get(m);
  if (t) clearTimeout(t);
  m.desc = "An inactive gibtonite reserve. The ore can be extracted.";
  m.gibtoniteStage = STABLE;
  if (m.detTime < 0) m.detTime = 0;
  m.updateIcon();
  m.visibleMessage(`<span class='notice'>The chain reaction was stopped! The gibtonite had ${m.detTime} reactions left till the explosion!</span>`);
}

mineralHooks.attackBy = (m, item, user) => {
  if (m.gibtoniteStage === null || !scanner(item) || m.gibtoniteStage !== ACTIVE) return false;
  user.visibleMessage(`<span class='notice'>${e(user.name)} holds ${e(item.name)} to ${e(m.name)}...</span>`, `<span class='notice'>You use ${e(item.name)} to locate where to cut off the chain reaction and attempt to stop it...</span>`);
  defuse(m);
  return false;
};

/** gets_drilled(): the first strike sets it off, a second blows it, a defused one gives up the ore */
mineralHooks.drilled = (m, user, byExplosion) => {
  if (m.gibtoniteStage === null) return false;
  if (m.gibtoniteStage === UNSTRUCK && m.mineAmount >= 1) {
    m.playSound("sound/effects/hit_on_shattered_glass.ogg", 50, true);
    explosiveReaction(m, user, byExplosion);
    return true;
  }
  if (m.gibtoniteStage === ACTIVE && m.mineAmount >= 1) {
    m.mineAmount = 0;
    m.gibtoniteStage = DETONATE;
    explosion(m, 1, 2, 5, 0, false);
  }
  let quality = 0;
  if (m.gibtoniteStage === STABLE) quality = m.detTime <= 0 ? QUALITY_HIGH : m.detTime <= 2 ? QUALITY_MEDIUM : QUALITY_LOW;
  const t = m.changeTurf(m.turfType);
  if (quality) {
    const g = world.spawn<GibtoniteOre>("/obj/item/twohanded/required/gibtonite", t);
    g.quality = quality;
    if (quality > QUALITY_LOW) g.iconState = `Gibtonite ore ${quality}`;
  }
  return true;
};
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
export class GibtoniteOre extends Item {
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
      this.attacher = user.ckey ?? user.name;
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
    this.reaction(P.firer, 0);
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
      logBomber(`${user?.ckey ?? "?"} has primed a ${this.name} for detonation at (${t?.x},${t?.y},${t?.z})`);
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

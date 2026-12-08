// The lifeform stasis unit (game/machinery/stasis.dm) and STATUS_EFFECT_STASIS. Buckle someone onto it and,
// while it's on and powered, their body stops: no breathing, bleeding, organ decay or chemicals, and the clock on
// their death stops too, so a corpse stays revivable. Alt click turns it on and off. The survival pod's sleeper
// is one too
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery, IDLE_POWER_USE, ACTIVE_POWER_USE, BROKEN, MAINT } from "./machinery";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";

const e = escapeHtml;
const TOGGLE_COOLDOWN = 50;

/** IS_IN_STASIS(mob) */
export const inStasis = (m: Living) => m.stasisFrom !== null;

/** apply_status_effect(STATUS_EFFECT_STASIS) */
function freeze(m: Living, by: Atom) {
  m.stasisFrom = by;
  m.stasisSince = Date.now();
  m.updateMobility();
  m.updateHud();
}
/** remove_status_effect(STATUS_EFFECT_STASIS): a corpse's time of death moves up by however long it was frozen */
function thaw(m: Living) {
  if (!m.stasisFrom) return;
  // update_time_of_death(): only the time spent dead while frozen
  if (m.stat === Stat.Dead) m.timeOfDeath += Date.now() - Math.max(m.stasisSince, m.timeOfDeath);
  m.stasisFrom = null;
  m.updateMobility();
  m.updateHud();
}

export class StasisUnit extends Machinery {
  override type = "/obj/machinery/stasis";
  stasisEnabled = true;
  lastStasisSound = false;
  stasisCanToggle = 0;
  mattressState: string | null = "stasis_on";
  buckleLying = 90;
  buckled: Living | null = null;

  override initialize() {
    super.initialize();
    this.density = false;
    this.updateIcon();
  }
  override destroy() {
    if (this.buckled) this.unbuckle(this.buckled);
    super.destroy();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Alt-click to ${this.stasisEnabled ? "turn off" : "turn on"} the machine.</span>`);
    return l;
  }
  running() {
    return this.stasisEnabled && this.isOperational();
  }
  /** The synth's yes or no, at a random pitch, when it starts or stops working */
  playPowerSound() {
    const r = this.running();
    if (this.lastStasisSound === r) return;
    this.playSound(r ? "sound/machines/synth_yes.ogg" : "sound/machines/synth_no.ogg", 50, true);
    this.lastStasisSound = r;
  }
  override altClick(user: Mob) {
    if (world.time < this.stasisCanToggle || !user.adjacent(this) || user.incapacitated()) return true;
    this.stasisEnabled = !this.stasisEnabled;
    this.stasisCanToggle = world.time + TOGGLE_COOLDOWN;
    this.playSound("sound/machines/click.ogg", 60, true);
    this.playPowerSound();
    this.updateIcon();
    return true;
  }
  override updateIconState() {
    const base = this.isType("/obj/machinery/stasis/survival_pod") ? "sleeper" : "stasis";
    if (this.stat & BROKEN) this.iconState = base === "stasis" ? "stasis_broken" : base;
    else if (this.panelOpen || this.stat & MAINT) this.iconState = base === "stasis" ? "stasis_maintenance" : base;
    else this.iconState = base;
  }
  override buildOverlays() {
    // The mattress glows while it's running (faded in and out over five seconds in the original)
    return this.mattressState && this.running() ? [{ icon: this.icon, state: this.mattressState }] : [];
  }
  override objBreak() {
    super.objBreak();
    this.playPowerSound();
    this.updateIcon();
  }
  override powerChange() {
    super.powerChange();
    this.playPowerSound();
    this.updateIcon();
  }
  chillOut(m: Living) {
    if (m !== this.buckled) return;
    this.playSound("sound/effects/spray.ogg", 5, true, 2);
    freeze(m, this);
    m.extinguish();
    this.usePower = ACTIVE_POWER_USE;
  }
  thawThem(m: Living) {
    if (m.stasisFrom === this) thaw(m);
    if (m === this.buckled) this.usePower = IDLE_POWER_USE;
  }
  override process(seconds: number) {
    super.process(seconds);
    const m = this.buckled;
    if (!m || m.destroyed || m.buckledTo !== this) {
      if (m) this.buckled = null;
      this.usePower = IDLE_POWER_USE;
      return undefined;
    }
    if (this.running()) {
      if (!inStasis(m)) this.chillOut(m);
    } else if (inStasis(m)) this.thawThem(m);
    return undefined;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    const r = super.screwdriverAct(user, tool);
    this.updateIcon();
    return r;
  }

  // ---- buckling (can_buckle, buckle_lying 90) ----
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || this.buckled || dropped.buckledTo || !user.adjacent(this) || !dropped.adjacent(this) || user.incapacitated()) return false;
    if (dropped !== user) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} starts buckling ${e(dropped.name)} to ${e(this.name)}!</span>`);
      if (!(await user.doAfter(20, dropped, { needHands: false })) || this.buckled) return true;
    }
    const t = this.getTurf();
    if (!t) return true;
    dropped.forceMove(t);
    dropped.buckledTo = this;
    this.buckled = dropped;
    dropped.setResting(true, true);
    dropped.visibleMessage(dropped === user ? `${e(dropped.name)} buckles themself to ${e(this.name)}.` : `${e(user.name)} buckles ${e(dropped.name)} to ${e(this.name)}!`);
    // post_buckle_mob()
    this.occupant = dropped;
    if (this.running()) this.chillOut(dropped);
    dropped.updateHud();
    this.updateIcon();
    return true;
  }
  unbuckle(m: Living) {
    // post_unbuckle_mob()
    this.thawThem(m);
    if (m.buckledTo === this) m.buckledTo = null;
    if (this.buckled === m) this.buckled = null;
    if (this.occupant === m) this.occupant = null;
    m.setResting(false, true);
    m.updateHud();
    this.updateIcon();
  }
  async userUnbuckle(m: Living, user: Mob) {
    if (m.buckledTo !== this) return;
    if (m === user && m instanceof Human && m.handcuffed) {
      m.toChat("<span class='notice'>You attempt to unbuckle yourself... (This will take around one minute and you need to stay still.)</span>");
      if (!(await m.doAfter(600, null, { needHands: false }))) return;
    }
    this.unbuckle(m);
    m.visibleMessage(`${e(user.name)} unbuckles ${m === user ? "themself" : e(m.name)} from ${e(this.name)}.`);
  }
  override attackHand(user: Mob) {
    if (this.buckled && user.adjacent(this)) {
      void this.userUnbuckle(this.buckled, user);
      return true;
    }
    return super.attackHand(user);
  }
  /** attack_robot(): a cyborg next to it unbuckles whoever's on it */
  override attackAI(user: Mob) {
    if (this.buckled && user.adjacent(this)) {
      this.unbuckle(this.buckled);
      return true;
    }
    return super.attackAI(user);
  }
}

// The stasis alert on the screen
world.events.on("humanAlerts", (h: Human, out: { id: string; icon: string; state: string; name: string; desc: string }[]) => {
  if (inStasis(h)) out.push({ id: "stasis", icon: "icons/mob/screen_alert", state: "stasis", name: "Stasis", desc: "Your biological functions have halted. You could live forever this way, but it's pretty boring." });
});

registerType("/obj/machinery/stasis", StasisUnit);

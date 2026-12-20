// Miscellaneous traitor devices (devices/traitordevices.dm): the mind batterer, like a flashbang with a coin toss to knock
// people over; the radioactive microlaser, a health analyzer that irradiates whoever it scans after a delay; and the
// cloaker belt, which turns its wearer see-through while they stay in the dark. The radio jammer is in radio.ts.
import { escapeHtml } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { SSobj } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { HealthAnalyzer } from "../medical/medical";
import { ItemAction } from "../action";
import { getLumcount } from "../lighting";
import { addFingerprint } from "../forensics";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { displayTimeText, prob, rand } from "../util";

const e = escapeHtml;

/** /obj/item/batterer */
export class Batterer extends Item {
  override type = "/obj/item/batterer";
  /** Number of times it's been used */
  timesUsed = 0;
  maxUses = 2;

  override attackSelf(user: Mob) {
    if (!user) return;
    if (this.timesUsed >= this.maxUses) {
      user.toChat("<span class='danger'>The mind batterer has been burnt out!</span>");
      return;
    }
    log(LogCategory.Attack, `${user.userkey ?? user.name} knocked down people in the area with ${this.name}`);
    // urange(10, user, 1): everything in range but the user's own turf
    const T = user.getTurf();
    if (T) {
      for (const A of world.inRange(T, 10)) {
        if (!(A instanceof Human) || A.getTurf() === T) continue;
        if (prob(50)) {
          A.paralyze(rand(200, 400) * 100);
          A.toChat("<span class='userdanger'>You feel a tremendous, paralyzing wave flood your mind.</span>");
        } else A.toChat("<span class='userdanger'>You feel a sudden, electric jolt travel through your head.</span>");
      }
    }
    this.loc?.playSound("sound/misc/interference.ogg", 50, true);
    user.toChat(`<span class='notice'>You trigger ${e(this.name)}.</span>`);
    this.timesUsed += 1;
    if (this.timesUsed >= this.maxUses) this.iconState = "battererburnt";
  }
}

/**
 * /obj/item/healthanalyzer/rad_laser: the strength of the radiation is the intensity, the delay before it kicks in the
 * wavelength. Each scan cools it down, longer the higher the intensity and shorter the higher the wavelength, and the
 * intensity draws the wavelength out a little too.
 */
export class RadLaser extends HealthAnalyzer implements UIHost {
  override type = "/obj/item/healthanalyzer/rad_laser";
  irradiate = true;
  /** how much damage the radiation does */
  intensity = 10;
  /** time it takes for the radiation to kick in, in seconds */
  wavelength = 10;
  /** is it cooling down? */
  used = false;
  stealth = false;
  uiKind = "browse";
  uiWindowKey = "radlaser";
  uiSize: [number, number] = [400, 240];

  override attack(M: Mob, user: Mob) {
    if (!this.stealth || !this.irradiate) super.attack(M, user);
    if (!this.irradiate) return;
    if (this.used) {
      user.toChat("<span class='warning'>The radioactive microlaser is still recharging.</span>");
      return;
    }
    log(LogCategory.Attack, `${user.userkey ?? user.name} irradiated ${M.userkey ?? M.name} with ${this.name}`);
    const cooldown = this.getCooldown();
    this.used = true;
    this.iconState = "health1";
    // splits off to handle the cooldown while handling wavelength
    this.handleCooldown(cooldown);
    user.toChat(`<span class='warning'>Successfully irradiated ${e(M.name)}.</span>`);
    const intensity = this.intensity;
    this.addTimer(() => {
      if (M.destroyed || !(M instanceof Living)) return;
      if (intensity >= 5) M.unconscious(Math.floor(intensity / 0.075));
      M.radAct(intensity * 10);
    }, (this.wavelength + this.intensity * 4) * 5);
  }

  handleCooldown(cooldown: number) {
    this.addTimer(() => {
      this.used = false;
      this.iconState = "health";
    }, cooldown);
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }

  /** GetCooldown() */
  getCooldown() {
    return Math.floor(Math.max(10, (this.stealth ? 30 : 0) + this.intensity * 5 - this.wavelength / 4));
  }

  uiTitle() {
    return "Radioactive Microlaser Interface";
  }
  uiData() {
    const link = (label: string, key: string, v: number) => `<a href='#' data-act='topic' data-p='${JSON.stringify({ [key]: v })}'>${label}</a>`;
    let dat = `Irradiation: ${link(this.irradiate ? "On" : "Off", "rad", 1)}<br>`;
    dat += `Stealth Mode (NOTE: Deactivates automatically while Irradiation is off): ${link(this.stealth ? "On" : "Off", "stealthy", 1)}<br>`;
    dat += `Scan Mode: ${link(!this.scanmode ? "Scan Health" : this.scanmode === 1 ? "Scan Reagents" : "Disabled", "mode", 1)}<br><br>`;
    dat += `
	Radiation Intensity:
	${link("-", "radint", -5)}${link("-", "radint", -1)}
	${this.intensity}
	${link("+", "radint", 1)}${link("+", "radint", 5)}<BR>

	Radiation Wavelength:
	${link("-", "radwav", -5)}${link("-", "radwav", -1)}
	${this.wavelength + this.intensity * 4}
	${link("+", "radwav", 1)}${link("+", "radwav", 5)}<BR>
	Laser Cooldown: ${displayTimeText(this.getCooldown())}<BR>
	`;
    return { html: dat };
  }
  /** Topic() */
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "topic") return false;
    if (!(user instanceof Living) || !user.canUseTopic(this)) return false;
    if (params.rad) this.irradiate = !this.irradiate;
    else if (params.stealthy) this.stealth = !this.stealth;
    else if (params.mode) {
      this.scanmode += 1;
      if (this.scanmode > 2) this.scanmode = 0;
    } else if (params.radint !== undefined) this.intensity = Math.max(1, Math.min(20, Number(params.radint) + this.intensity));
    else if (params.radwav !== undefined) this.wavelength = Math.max(0, Math.min(120, Number(params.radwav) + this.wavelength));
    addFingerprint(this, user);
    return true;
  }
}

/** /obj/item/shadowcloak */
export class ShadowCloak extends Item {
  override type = "/obj/item/shadowcloak";
  user: Human | null = null;
  charge = 300;
  maxCharge = 300;
  on = false;
  oldAlpha = 0;
  private toggleAction: ItemAction | null = null;

  override initialize() {
    super.initialize();
    // actions_types = list(/datum/action/item_action/toggle)
    this.toggleAction = new ItemAction(this);
    this.toggleAction.name = `Toggle ${this.name}`;
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.toggleAction?.qdel();
    this.toggleAction = null;
    super.destroy();
  }

  uiActionClick(user: Mob) {
    if (wornBelt(user) !== this) return;
    if (!this.on) this.activate(user);
    else this.deactivate();
  }

  /** item_action_slot_check(): the button only on the belt */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "belt") this.toggleAction?.grant(user);
  }

  activate(user: Mob) {
    if (!user) return;
    user.toChat(`<span class='notice'>You activate ${e(this.name)}.</span>`);
    this.user = user as Human;
    SSobj.processing.add(this);
    this.oldAlpha = user.alpha;
    this.on = true;
  }

  deactivate() {
    this.user?.toChat(`<span class='notice'>You deactivate ${e(this.name)}.</span>`);
    SSobj.processing.delete(this);
    if (this.user) {
      this.user.alpha = this.oldAlpha;
      this.user.changed();
    }
    this.on = false;
    this.user = null;
  }

  override dropped(user: Mob) {
    super.dropped(user);
    this.toggleAction?.remove(user);
    if (user && wornBelt(user) !== this) this.deactivate();
  }

  process() {
    const user = this.user;
    if (!user || wornBelt(user) !== this) {
      this.deactivate();
      return;
    }
    const T = this.getTurf();
    if (!this.on || !T) return;
    // Quick decrease in light, charge in the dark
    if (getLumcount(T) > 0.3) this.charge = Math.max(0, this.charge - 25);
    else this.charge = Math.min(this.maxCharge, this.charge + 50);
    // animate(user, alpha = CLAMP(255 - charge, 0, 255), time = 10)
    const from = user.alpha;
    const to = Math.max(0, Math.min(255, 255 - this.charge));
    const steps = 5;
    for (let i = 1; i <= steps; i++) {
      this.addTimer(() => {
        if (this.user !== user) return;
        user.alpha = Math.round(from + ((to - from) * i) / steps);
        user.changed();
      }, (10 * i) / steps);
    }
  }
}

/** get_item_by_slot(SLOT_BELT) */
function wornBelt(M: Mob) {
  return (M as Mob & { slots?: Record<string, Item | null> }).slots?.belt ?? null;
}

registerType("/obj/item/batterer", Batterer);
registerType("/obj/item/healthanalyzer/rad_laser", RadLaser);
registerType("/obj/item/shadowcloak", ShadowCloak);

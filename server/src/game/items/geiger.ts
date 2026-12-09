// The Geiger counter. Ported from game/objects/items/devices/geiger_counter.dm: switched on, it smooths the
// radiation its holder is soaking up into a reading, clicks louder the worse it gets, and can scan a person.
// Emagged, it stores what it measures and dumps it into whoever it scans.
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { GeigerSound } from "../looping_sound";
import { RAD_BACKGROUND_RADIATION } from "../radiation";

const e = escapeHtml;
const RAD_LEVEL_NORMAL = 9;
const RAD_LEVEL_MODERATE = 100;
const RAD_LEVEL_HIGH = 400;
const RAD_LEVEL_VERY_HIGH = 800;
const RAD_LEVEL_CRITICAL = 1500;
const RAD_MEASURE_SMOOTHING = 5;
const RAD_GRACE_PERIOD = 2;

export class GeigerCounter extends Item {
  override type = "/obj/item/geiger_counter";
  scanning = false;
  radiationCount = 0;
  currentTickAmount = 0;
  lastTickAmount = 0;
  grace = RAD_GRACE_PERIOD;
  private soundloop: GeigerSound | null = null;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    this.soundloop = new GeigerSound([this], false);
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.soundloop?.qdel();
    this.soundloop = null;
    super.destroy();
  }
  /** process(). While scanning, the tick's amount is never cleared, as in the original, so it keeps adding up */
  process() {
    this.updateIcon();
    this.updateSound();
    if (!this.scanning) {
      this.currentTickAmount = 0;
      return;
    }
    this.radiationCount -= this.radiationCount / RAD_MEASURE_SMOOTHING;
    this.radiationCount += this.currentTickAmount / RAD_MEASURE_SMOOTHING;
    if (this.currentTickAmount) {
      this.grace = RAD_GRACE_PERIOD;
      this.lastTickAmount = this.currentTickAmount;
    } else if (!this.emagged && --this.grace <= 0) this.radiationCount = 0;
  }
  /** update_sound(): click for the count while scanning */
  updateSound() {
    const loop = this.soundloop;
    if (!loop) return;
    if (!this.scanning || !this.radiationCount) return loop.stop();
    loop.lastRadiation = this.radiationCount;
    loop.start();
  }
  override radAct(amount: number) {
    if (amount <= RAD_BACKGROUND_RADIATION || !this.scanning) return;
    this.currentTickAmount += amount;
    this.updateIcon();
  }
  countLevel() {
    const r = this.radiationCount;
    return r <= RAD_LEVEL_NORMAL ? 1 : r <= RAD_LEVEL_MODERATE ? 2 : r <= RAD_LEVEL_HIGH ? 3 : r <= RAD_LEVEL_CRITICAL ? 4 : 5;
  }
  override updateIconState() {
    this.iconState = !this.scanning ? "geiger_off" : this.emagged ? "geiger_on_emag" : `geiger_on_${this.countLevel()}`;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!this.scanning) return out;
    out.push("<span class='info'>Alt-click it to clear stored radiation levels.</span>");
    if (this.emagged) return [...out, "<span class='warning'>The display seems to be incomprehensible.</span>"];
    const r = this.radiationCount;
    if (r <= RAD_LEVEL_NORMAL) out.push("<span class='notice'>Ambient radiation level count reports that all is well.</span>");
    else if (r <= RAD_LEVEL_MODERATE) out.push("<span class='disarm'>Ambient radiation levels slightly above average.</span>");
    else if (r <= RAD_LEVEL_HIGH) out.push("<span class='warning'>Ambient radiation levels above average.</span>");
    else if (r <= RAD_LEVEL_VERY_HIGH) out.push("<span class='danger'>Ambient radiation levels highly above average.</span>");
    else if (r <= RAD_LEVEL_CRITICAL) out.push("<span class='suicide'>Ambient radiation levels nearing critical level.</span>");
    else out.push("<span class='boldannounce'>Ambient radiation levels above critical level!</span>");
    out.push(`<span class='notice'>The last radiation amount detected was ${Math.round(this.lastTickAmount)}</span>`);
    return out;
  }
  override attackSelf(user: Mob) {
    this.scanning = !this.scanning;
    this.updateIcon();
    user.toChat(`<span class='notice'>You switch ${this.scanning ? "on" : "off"} ${e(this.name)}.</span>`);
  }
  override afterAttack(target: Atom, user: Mob) {
    if (user.intent !== Intent.Help) return;
    if (!this.emagged) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} scans ${e(target.name)} with ${e(this.name)}.</span>`, `<span class='notice'>You scan ${e(target.name)}'s radiation levels with ${e(this.name)}...</span>`);
      this.addTimer(() => this.scan(target, user), 20);
      return;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} scans ${e(target.name)} with ${e(this.name)}.</span>`, `<span class='danger'>You project ${e(this.name)}'s stored radiation into ${e(target.name)}!</span>`);
    if (target instanceof Living) target.radiation += this.radiationCount;
    this.radiationCount = 0;
  }
  scan(a: Atom, user: Mob) {
    if (a instanceof Living) {
      if (!a.radiation) user.toChat("<span class='notice'>Radiation levels within normal boundaries.</span>");
      else user.toChat(`<span class='boldannounce'>Subject is irradiated. Radiation levels: ${Math.round(a.radiation)}.</span>`);
    }
    const strength = Number((a as Atom & { radioactiveStrength?: number }).radioactiveStrength ?? 0);
    if (strength) user.toChat(`<span class='boldannounce'>Target contains radioactive contamination. Radioactive strength: ${strength}</span>`);
    else user.toChat("<span class='notice'>Target is free of radioactive contamination.</span>");
  }
  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.emagged) return false;
    if (this.scanning) return user.toChat(`<span class='warning'>Turn off ${e(this.name)} before you perform this action!</span>`), true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unscrews ${e(this.name)}'s maintenance panel and begins fiddling with its innards...</span>`, `<span class='notice'>You begin resetting ${e(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 40, 50))) return true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} refastens ${e(this.name)}'s maintenance panel!</span>`, `<span class='notice'>You reset ${e(this.name)} to its factory settings!</span>`);
    this.emagged = false;
    this.radiationCount = 0;
    this.updateIcon();
    return true;
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    if (!this.scanning) return user.toChat(`<span class='warning'>${e(this.name)} must be on to reset its radiation level!</span>`), true;
    this.radiationCount = 0;
    user.toChat(`<span class='notice'>You flush ${e(this.name)}'s radiation counts, resetting it to normal.</span>`);
    this.updateIcon();
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    if (this.scanning) {
      user?.toChat(`<span class='warning'>Turn off ${e(this.name)} before you perform this action!</span>`);
      return false;
    }
    user?.toChat(`<span class='warning'>You override ${e(this.name)}'s radiation storing protocols. It will now generate small doses of radiation, and stored rads are now projected into creatures you scan.</span>`);
    this.emagged = true;
    return true;
  }
}
registerType("/obj/item/geiger_counter", GeigerCounter);

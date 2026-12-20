// The Geiger counter. Ported from game/objects/items/devices/geiger_counter.dm: switched on, it smooths the
// radiation its holder is soaking up into a reading, clicks louder the worse it gets, and can scan a person.
// Emagged, it stores what it measures and dumps it into whoever it scans.
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { TimerFlag } from "../../engine/datum";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { GeigerSound } from "../looping_sound";
import { getRadContents, RAD_BACKGROUND_RADIATION } from "../radiation";

const e = escapeHtml;
const RAD_LEVEL_NORMAL = 9;
const RAD_LEVEL_MODERATE = 100;
const RAD_LEVEL_HIGH = 400;
const RAD_LEVEL_VERY_HIGH = 800;
const RAD_LEVEL_CRITICAL = 1500;
const RAD_MEASURE_SMOOTHING = 5;
const RAD_GRACE_PERIOD = 2;

/** The count's band, as the original's switch has them: `if(RAD_LEVEL_NORMAL + 1 to RAD_LEVEL_MODERATE)` and so on.
 * A smoothed count between one band's top and the next one's bottom (9.5, say) falls in none */
function radBand(count: number): number | null {
  if (count <= RAD_LEVEL_NORMAL) return 1;
  if (count >= RAD_LEVEL_NORMAL + 1 && count <= RAD_LEVEL_MODERATE) return 2;
  if (count >= RAD_LEVEL_MODERATE + 1 && count <= RAD_LEVEL_HIGH) return 3;
  if (count >= RAD_LEVEL_HIGH + 1 && count <= RAD_LEVEL_VERY_HIGH) return 4;
  if (count >= RAD_LEVEL_VERY_HIGH + 1 && count <= RAD_LEVEL_CRITICAL) return 5;
  if (count >= RAD_LEVEL_CRITICAL + 1) return 6;
  return null;
}

const AMBIENT: Record<number, string> = {
  1: "<span class='notice'>Ambient radiation level count reports that all is well.</span>",
  2: "<span class='disarm'>Ambient radiation levels slightly above average.</span>",
  3: "<span class='warning'>Ambient radiation levels above average.</span>",
  4: "<span class='danger'>Ambient radiation levels highly above average.</span>",
  5: "<span class='suicide'>Ambient radiation levels nearing critical level.</span>",
  6: "<span class='boldannounce'>Ambient radiation levels above critical level!</span>",
};
/** The icon for each band: nearing critical shows the same as highly above average */
const BAND_ICON: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4, 6: 5 };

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
    } else if (!this.emagged) {
      this.grace--;
      if (this.grace <= 0) this.radiationCount = 0;
    }
    this.currentTickAmount = 0;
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
    super.radAct(amount);
    if (amount <= RAD_BACKGROUND_RADIATION || !this.scanning) return;
    this.currentTickAmount += amount;
    this.updateIcon();
  }
  override updateIconState() {
    if (!this.scanning) this.iconState = "geiger_off";
    else if (this.emagged) this.iconState = "geiger_on_emag";
    else {
      const band = radBand(this.radiationCount);
      if (band !== null) this.iconState = `geiger_on_${BAND_ICON[band]}`;
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!this.scanning) return out;
    out.push("<span class='info'>Alt-click it to clear stored radiation levels.</span>");
    if (this.emagged) return [...out, "<span class='warning'>The display seems to be incomprehensible.</span>"];
    const band = radBand(this.radiationCount);
    if (band !== null) out.push(AMBIENT[band]);
    out.push(`<span class='notice'>The last radiation amount detected was ${this.lastTickAmount}</span>`);
    return out;
  }
  override attackSelf(user: Mob) {
    this.scanning = !this.scanning;
    this.updateIcon();
    user.toChat(`<span class='notice'>You switch ${this.scanning ? "on" : "off"} ${e(this.name)}.</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (user.intent !== Intent.Help) return;
    if (!this.emagged) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} scans ${e(target.name)} with ${e(this.name)}.</span>`, `<span class='notice'>You scan ${e(target.name)}'s radiation levels with ${e(this.name)}...</span>`);
      // Let's not have spamming GetAllContents
      this.addTimer(() => this.scan(target, user), 2000, TimerFlag.Unique, `scan_${target.id}_${user.id}`);
      return;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} scans ${e(target.name)} with ${e(this.name)}.</span>`, `<span class='danger'>You project ${e(this.name)}'s stored radiation into ${e(target.name)}!</span>`);
    target.radAct(this.radiationCount);
    this.radiationCount = 0;
  }
  /** scan(): you can't see radioactive things under rad protection, which is intentional */
  scan(A: Atom, user: Mob) {
    let radStrength = 0;
    for (const thing of getRadContents(A)) {
      const radiation = (thing as Atom & { radioactive?: { strength: number; destroyed?: boolean } | null }).radioactive;
      if (radiation && !radiation.destroyed) radStrength += radiation.strength;
    }
    if (A instanceof Living) {
      if (!A.radiation) user.toChat("<span class='notice'>Radiation levels within normal boundaries.</span>");
      else user.toChat(`<span class='boldannounce'>Subject is irradiated. Radiation levels: ${A.radiation}.</span>`);
    }
    if (radStrength) user.toChat(`<span class='boldannounce'>Target contains radioactive contamination. Radioactive strength: ${radStrength}</span>`);
    else user.toChat("<span class='notice'>Target is free of radioactive contamination.</span>");
  }
  override async screwdriverAct(user: Mob, tool: Item) {
    if (!this.emagged) return false;
    if (this.scanning) return user.toChat(`<span class='warning'>Turn off ${e(this.name)} before you perform this action!</span>`), true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} unscrews ${e(this.name)}'s maintenance panel and begins fiddling with its innards...</span>`, `<span class='notice'>You begin resetting ${e(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 4000, 50))) return true;
    user.visibleMessage(`<span class='notice'>${e(user.name)} refastens ${e(this.name)}'s maintenance panel!</span>`, `<span class='notice'>You reset ${e(this.name)} to its factory settings!</span>`);
    this.emagged = false;
    this.radiationCount = 0;
    this.updateIcon();
    return true;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return super.altClick(user);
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

/** /obj/item/geiger_counter/cyborg: in a cyborg's module, it counts what the cyborg itself soaks up */
export class CyborgGeigerCounter extends GeigerCounter {
  override type = "/obj/item/geiger_counter/cyborg";
  listeningTo: Mob | null = null;
  /** Whose COMSIG_ATOM_RAD_ACT it is registered to */
  private registeredTo: Mob | null = null;

  override initialize() {
    super.initialize();
    cyborgGeigers.add(this);
  }
  override destroy() {
    cyborgGeigers.delete(this);
    super.destroy();
  }
  override cyborgUnequip(_user: Mob) {
    if (!this.scanning) return;
    this.scanning = false;
    this.updateIcon();
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    // Equipped again by whoever it was last listening to, it doesn't sign up again: dropped() signed it off
    if (this.listeningTo === user) return;
    this.registeredTo = user;
    this.listeningTo = user;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    if (this.listeningTo) this.registeredTo = null;
  }
  /** redirect_rad_act() */
  redirectRadAct(source: Atom, amount: number) {
    if (source === this.registeredTo) this.radAct(amount);
  }
}

const cyborgGeigers = new Set<CyborgGeigerCounter>();
world.events.on("atomRadAct", (A: Atom, amount: number) => {
  for (const G of cyborgGeigers) G.redirectRadAct(A, amount);
});

registerType("/obj/item/geiger_counter", GeigerCounter);
registerType("/obj/item/geiger_counter/cyborg", CyborgGeigerCounter);

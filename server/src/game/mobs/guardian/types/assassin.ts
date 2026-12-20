// Assassin (guardian/types/assassin.dm): stealth that empowers the next attack, broken by attacking or being hurt
import { escapeHtml, type Atom } from "../../../../engine/atom";
import { registerType } from "../../../../engine/registry";
import { world } from "../../../../engine/world";
import { displayTimeText } from "../../../util";
import { Living } from "../../living";
import { Guardian, initialOf } from "../guardian";

/** ENVIRONMENT_SMASH_NONE */
const ENVIRONMENT_SMASH_NONE = 0;

/** /mob/living/simple_animal/hostile/guardian/assassin */
class AssassinGuardian extends Guardian {
  override type = "/mob/living/simple_animal/hostile/guardian/assassin";
  toggle = false;
  stealthcooldown = 16000;
  private canstealthalert = false;
  private instealthalert = false;

  override initialize() {
    super.initialize();
    this.stealthcooldown = 0;
  }

  override life(seconds: number) {
    super.life(seconds);
    this.updatestealthalert();
    if (this.loc === this.summoner && this.toggle) this.toggleMode(false);
  }

  override statTabs() {
    const tabs = super.statTabs();
    if (this.stealthcooldown >= world.time) tabs.find((t) => t.name === "Status")?.lines.push(["Stealth Cooldown Remaining", displayTimeText(this.stealthcooldown - world.time)]);
    return tabs;
  }

  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && this.toggle && (t instanceof Living || t.isType("/obj/structure/window") || t.isType("/obj/structure/grille"))) this.toggleMode(true);
    return r;
  }

  override adjustHealth(amount: number, update = true, forced = false): number {
    const r = super.adjustHealth(amount, update, forced);
    if (r > 0 && this.toggle) this.toggleMode(true);
    return r;
  }

  override recall(forced = false): boolean {
    const r = super.recall(forced);
    if (r && this.toggle) this.toggleMode(false);
    return r;
  }

  override toggleMode(forced = false) {
    if (this.toggle) {
      this.meleeDamageLower = initialOf<number>(this, "meleeDamageLower");
      this.meleeDamageUpper = initialOf<number>(this, "meleeDamageUpper");
      this.armourPenetration = initialOf<number>(this, "armourPenetration");
      this.objDamage = initialOf<number>(this, "objDamage");
      this.environmentSmash = initialOf<number>(this, "environmentSmash");
      this.alpha = initialOf<number>(this, "alpha");
      if (!forced) this.toChat("<span class='danger'><B>You exit stealth.</span></B>");
      else {
        this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} suddenly appears!</span>`);
        this.stealthcooldown = world.time + initialOf<number>(this, "stealthcooldown"); // we were forced out of stealth and go on cooldown
        this.cooldown = world.time + 4000; // can't recall for 4 seconds
      }
      this.updatestealthalert();
      this.toggle = false;
    } else if (this.stealthcooldown <= world.time) {
      if (this.loc === this.summoner) {
        this.toChat("<span class='danger'><B>You have to be manifested to enter stealth!</span></B>");
        return;
      }
      this.meleeDamageLower = 50;
      this.meleeDamageUpper = 50;
      this.armourPenetration = 100;
      this.objDamage = 0;
      this.environmentSmash = ENVIRONMENT_SMASH_NONE;
      world.spawn("/obj/effect/temp_visual/guardian/phase/out", this.getTurf());
      this.alpha = 15;
      if (!forced) this.toChat("<span class='danger'><B>You enter stealth, empowering your next attack.</span></B>");
      this.updatestealthalert();
      this.toggle = true;
    } else if (!forced) {
      this.toChat(`<span class='danger'><B>You cannot yet enter stealth, wait another ${displayTimeText(this.stealthcooldown - world.time)}!</span></B>`);
    }
  }

  private updatestealthalert() {
    if (this.stealthcooldown <= world.time) {
      if (this.toggle) {
        if (!this.instealthalert) {
          this.instealthalert = !!this.throwAlert("instealth", "/obj/screen/alert/instealth");
          this.clearAlert("canstealth");
          this.canstealthalert = false;
        }
      } else if (!this.canstealthalert) {
        this.canstealthalert = !!this.throwAlert("canstealth", "/obj/screen/alert/canstealth");
        this.clearAlert("instealth");
        this.instealthalert = false;
      }
    } else {
      this.clearAlert("instealth");
      this.instealthalert = false;
      this.clearAlert("canstealth");
      this.canstealthalert = false;
    }
  }
}

registerType("/mob/living/simple_animal/hostile/guardian/assassin", AssassinGuardian);

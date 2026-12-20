// Illegal software for the AI (game/objects/items/robot/ai_upgrades.dm): disks used once, on the AI itself.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { log, LogCategory } from "../../log";
import { adminLookupFlw } from "../admin_links";
import { messageAdminsHtml } from "../announce";
import { addMalfPicker } from "../antag/malf";
import { keyName } from "../investigate";
import { AI } from "../mobs/silicon";

function reportUpgrade(upgrade: Item, ai: AI, user: Mob) {
  log(LogCategory.Game, `${keyName(user)} has upgraded ${keyName(ai)} with a ${upgrade.name}.`);
  messageAdminsHtml(`${adminLookupFlw(user)} has upgraded ${adminLookupFlw(ai)} with a ${e(upgrade.name)}.`);
}

/** /obj/item/malf_upgrade: the Malfunction modules, or more processing time for an AI that already has them */
export class MalfUpgrade extends Item {
  override type = "/obj/item/malf_upgrade";

  override afterAttack(ai: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(ai, user, proximity);
    if (!(ai instanceof AI)) return;
    if (ai.malfPicker) {
      ai.malfPicker.processingTime += 5000;
      ai.toChat(`<span class='userdanger'>${e(user.name)} has attempted to upgrade you with combat software that you already possess. You gain 50 points to spend on Malfunction Modules instead.</span>`);
    } else {
      ai.toChat(`<span class='userdanger'>${e(user.name)} has upgraded you with combat software!</span>`);
      // This unlocks malf powers, but does not give the license to plasma flood
      ai.toChat("<span class='userdanger'>Your current laws and objectives remain unchanged.</span>");
      addMalfPicker(ai);
      reportUpgrade(this, ai, user);
    }
    user.toChat(`<span class='notice'>You upgrade ${e(ai.name)}. ${e(this.name)} is consumed in the process.</span>`);
    this.qdel();
  }
}

/** /obj/item/surveillance_upgrade: the AI hears what is said around its eye */
export class SurveillanceUpgrade extends Item {
  override type = "/obj/item/surveillance_upgrade";

  override afterAttack(ai: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(ai, user, proximity);
    if (!(ai instanceof AI)) return;
    if (ai.aiEye) {
      ai.aiEye.relaySpeech = true;
      ai.toChat(`<span class='userdanger'>${e(user.name)} has upgraded you with surveillance software!</span>`);
      ai.toChat("Via a combination of hidden microphones and lip reading software, you are able to use your cameras to listen in on conversations.");
    }
    user.toChat(`<span class='notice'>You upgrade ${e(ai.name)}. ${e(this.name)} is consumed in the process.</span>`);
    reportUpgrade(this, ai, user);
    this.qdel();
  }
}

registerType("/obj/item/malf_upgrade", MalfUpgrade);
registerType("/obj/item/surveillance_upgrade", SurveillanceUpgrade);

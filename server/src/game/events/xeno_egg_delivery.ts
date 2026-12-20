// /obj/effect/spawner/xeno_egg_delivery (spawners/xeno_egg_delivery.dm): an alien egg the station is asked to study
import { escapeHtml as e } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { messageAdminsHtml } from "../announce";
import { log, LogCategory } from "../../log";
import { Effect } from "../effects/effects";
import { areaCoord } from "../investigate";
import { printCommandReport } from "../machinery/comms";
import { stationName } from "../station_name";
import { SSticker } from "../ticker";
import { getAreaName } from "../util";

class XenoEggDelivery extends Effect {
  override type = "/obj/effect/spawner/xeno_egg_delivery";
  announcementTime = 120000;

  override initialize() {
    super.initialize();
    const T = this.getTurf();
    if (T) {
      world.spawn("/obj/structure/alien/egg", T);
      world.spawn("/obj/effect/temp_visual/gravpush", T);
      T.playSound("sound/items/party_horn.ogg", 50, true, -1);
      messageAdminsHtml(`An alien egg has been delivered to ${e(areaCoord(T))}.`);
      log(LogCategory.Game, `An alien egg has been delivered to ${areaCoord(T)}`);
      const message = `Attention ${stationName()}, we have entrusted you with a research specimen in ${getAreaName(T)}. Remember to follow all safety precautions when dealing with the specimen.`;
      const wait = this.announcementTime;
      SSticker.onRoundstart(() => globalProc.addTimer(() => printCommandReport(message), wait));
    }
    this.qdel();
  }
}

registerType("/obj/effect/spawner/xeno_egg_delivery", XenoEggDelivery);

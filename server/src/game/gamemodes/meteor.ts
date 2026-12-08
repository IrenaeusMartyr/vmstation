// The meteor game mode, from code/game/gamemodes/meteor/meteor.dm: waves of meteors (gamemodes/meteors.ts) that get
// worse the longer the round goes. It is NOT in the secret rotation (probability 0); admins force it with `mode meteor`.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat } from "../../engine/mob";
import { GameMode, registerGameMode, roundStartTime, type RoundResult } from "./game_mode";
import { onSyndieBase } from "../levels";
import { onCentCom } from "../shuttle/emergency";
import { Living } from "../mobs/living";
import { pick, prob } from "../util";
import { spawnMeteors, METEORS_NORMAL, METEORS_THREATENING, METEORS_CATASTROPHIC } from "./meteors";

/** /datum/game_mode/meteor: after the delay, a wave every process(), getting worse the longer it goes */
export class MeteorMode extends GameMode {
  readonly name = "meteor";
  override type = "/datum/game_mode/meteor";
  readonly configTag = "meteor";
  override reportType = "meteor";
  override falseReportWeight = 1;
  override requiredPlayers = 0;
  override announceSpan = "danger";
  override announceText = "A major meteor shower is bombarding the station! The crew needs to evacuate or survive the onslaught.";
  /** meteordelay, in deciseconds */
  private readonly meteordelay = 2000;
  nometeors = false;
  private readonly rampupdelta = 5;

  override process(): void {
    const elapsed = (Date.now() - roundStartTime()) / 100;
    if (this.nometeors || this.meteordelay > elapsed) return;
    let wavetype = METEORS_NORMAL;
    const meteorminutes = (elapsed - this.meteordelay) / 10 / 60;
    if (prob(meteorminutes)) wavetype = METEORS_THREATENING;
    if (prob(meteorminutes / 2)) wavetype = METEORS_CATASTROPHIC;
    const rampUpFinal = Math.max(1, Math.min(10, Math.round(meteorminutes / this.rampupdelta)));
    spawnMeteors(rampUpFinal, wavetype);
  }

  override specialReport(): string {
    const survivorList: string[] = [];
    for (const p of world.players) {
      const player = p.mob;
      if (!(player instanceof Living) || player.stat === Stat.Dead) continue;
      if (onCentCom(player)) survivorList.push(`<span class='greentext'>${e(player.realName)} escaped to the safety of CentCom.</span>`);
      else if (onSyndieBase(player)) survivorList.push(`<span class='greentext'>${e(player.realName)} escaped to the (relative) safety of Syndicate Space.</span>`);
      else survivorList.push(`<span class='neutraltext'>${e(player.realName)} survived but is stranded without any hope of rescue.</span>`);
    }
    if (survivorList.length) return `<div class='panel greenborder'><span class='header'>The following survived the meteor storm:</span><br>${survivorList.join("<br>")}</div>`;
    return "<div class='panel redborder'><span class='redtext big'>Nobody survived the meteor storm!</span></div>";
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    result.modeResult = "end - evacuation";
    return result;
  }

  override generateReport(): string {
    return `${pick(["Asteroids have", "Meteors have", "Large rocks have", "Stellar minerals have", "Space hail has", "Debris has"])} been detected near your station, and a collision is possible, though unlikely.  Be prepared for largescale impacts and destruction.  Please note that the debris will prevent the escape shuttle from arriving quickly.`;
  }
}
registerGameMode(MeteorMode);

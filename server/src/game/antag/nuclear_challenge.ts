// The Declaration of War (antagonists/nukeop/equipment/nuclear_challenge.dm): the nuclear operatives' leader can,
// from their base and within five minutes of the round starting, announce the attack to the station. The team's
// uplinks share a bonus of telecrystals, the syndicate shuttle is held back twenty minutes, navigation consoles
// that could help the crew are jammed, and the emergency shuttle can't be called for twenty-five.
import { world } from "../../engine/world";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Cyborg } from "../mobs/silicon";
import { prompts } from "../input";
import { priorityAnnounce } from "../announce";
import { stationName } from "../station_name";
import { SSticker } from "../ticker";
import { settings } from "../../config";
import { SSblackbox, FeedbackType } from "../blackbox";
import { displayTimeText, pTheir, pThem } from "../util";
import { MAX_MESSAGE_LEN } from "../speech";
import { escapeHtml as e } from "../../engine/atom";
import type { Mind } from "../mind";
import { findSyndicateUplink, type Uplink } from "../uplink/uplink";
import { syndicateShuttleBoards } from "../shuttle/console";
import { jamOnWardec } from "../shuttle/docker";
import { NukeOp } from "./nukeops";
import { allAntags } from "./antag";
import { onSyndieBase } from "../levels";

const CHALLENGE_TELECRYSTALS = 280;
const CHALLENGE_TIME_LIMIT = 300000;
const CHALLENGE_MIN_PLAYERS = 50;
/** 25 minutes, so the ops have at least 5 minutes before the shuttle is callable */
const CHALLENGE_SHUTTLE_DELAY = 1500000;

export class NuclearChallenge extends Item {
  override type = "/obj/item/nuclear_challenge";
  private declaringWar = false;

  override attackSelf(user: Mob) {
    void this.declare(user);
  }

  private async declare(user: Mob) {
    if (!this.checkAllowed(user)) return;
    this.declaringWar = true;
    const areYouSure = await prompts.alert(user, `Consult your team carefully before you declare war on ${stationName()}]. Are you sure you want to alert the enemy crew? You have ${displayTimeText(world.time - SSticker.roundStartTime - CHALLENGE_TIME_LIMIT)} to decide`, "Declare war?", ["Yes", "No"]);
    this.declaringWar = false;
    if (!this.checkAllowed(user)) return;
    if (areYouSure === "No") return user.toChat("On second thought, the element of surprise isn't so bad after all.");

    let warDeclaration: string | null = `${user.realName} has declared ${pTheir(user)} intent to utterly destroy ${stationName()} with a nuclear device, and dares the crew to try and stop ${pThem(user)}.`;
    this.declaringWar = true;
    const customThreat = await prompts.alert(user, "Do you want to customize your declaration?", "Customize?", ["Yes", "No"]);
    this.declaringWar = false;
    if (!this.checkAllowed(user)) return;
    if (customThreat === "Yes") {
      this.declaringWar = true;
      const input = (await prompts.text(user, "Declaration", "Insert your custom declaration", MAX_MESSAGE_LEN))?.trim();
      warDeclaration = input ? e(input) : null;
      this.declaringWar = false;
    }
    if (!this.checkAllowed(user) || !warDeclaration) return;

    priorityAnnounce(warDeclaration, "Declaration of War", "sound/machines/alarm");
    user.toChat("You've attracted the attention of powerful forces within the syndicate. A bonus bundle of telecrystals has been granted to your team. Great things await you if you complete the mission.");
    for (const board of syndicateShuttleBoards()) board.challenge = true;
    for (const D of jamOnWardec) D.jammed = true;
    this.distributeTelecrystals(user);
    settings.game.shuttleRefuelDelay = Math.max(settings.game.shuttleRefuelDelay, CHALLENGE_SHUTTLE_DELAY);
    SSblackbox.recordFeedback(FeedbackType.Amount, "nuclear_challenge_mode", 1);
    this.qdel();
  }

  /** The bonus split between the operatives' uplinks, sent to the hands of those without one; any left over to Cayenne */
  private distributeTelecrystals(user: Mob) {
    const orphans: Mob[] = [];
    const uplinks: Uplink[] = [];
    // get_antag_minds(/datum/antagonist/nukeop)
    const nukeops = new Set<Mind>();
    for (const A of allAntags) if (A.owner && A instanceof NukeOp) nukeops.add(A.owner);
    for (const M of nukeops) {
      if (M.current instanceof Cyborg) continue;
      const uplink = findSyndicateUplink(M);
      if (!uplink) {
        if (M.current) orphans.push(M.current);
        continue;
      }
      uplinks.push(uplink);
    }
    let tcToDistribute = CHALLENGE_TELECRYSTALS;
    const tcPerNukie = Math.floor(tcToDistribute / (orphans.length + uplinks.length));
    for (const uplink of uplinks) {
      uplink.telecrystals += tcPerNukie;
      tcToDistribute -= tcPerNukie;
    }
    for (const L of orphans) {
      const TC = world.spawn<Item & { amount: number }>("/obj/item/stack/telecrystal", user.getTurf());
      TC.amount = tcPerNukie;
      const inHands = L instanceof Human && L.putInHands(TC);
      L.toChat(`<span class='warning'>Your uplink could not be found so your share of the team's bonus telecrystals has been bluespaced to your ${inHands ? "hands" : "feet"}.</span>`);
      tcToDistribute -= tcPerNukie;
    }
    // What shall we do with the remainder...
    if (tcToDistribute <= 0) return;
    const C = [...world.mobs].find((m) => m.isType("/mob/living/simple_animal/hostile/carp/cayenne") && m.stat !== Stat.Dead);
    const T = C?.getTurf();
    if (!C || !T) return;
    const TC = world.spawn<Item & { amount: number }>("/obj/item/stack/telecrystal", T);
    TC.amount = tcToDistribute;
    TC.throwAt(T.getStep(C.dir), 3, 3);
    C.visibleMessage(`<span class='notice'>${e(C.name)} coughs up a half-digested telecrystal</span>`, "<span class='usernotice'>You cough up a half-digested telecrystal!</span>");
  }

  /** check_allowed() */
  private checkAllowed(user: Mob): boolean {
    if (this.declaringWar) return user.toChat("You are already in the process of declaring war! Make your mind up."), false;
    if (world.players.size < CHALLENGE_MIN_PLAYERS) return user.toChat("The enemy crew is too small to be worth declaring war on."), false;
    if (!onSyndieBase(user)) return user.toChat("You have to be at your base to use this."), false;
    if (world.time - SSticker.roundStartTime > CHALLENGE_TIME_LIMIT) return user.toChat("It's too late to declare hostilities. Your benefactors are already busy with other schemes. You'll have to make do with what you have on hand."), false;
    if ([...syndicateShuttleBoards()].some((board) => board.moved)) return user.toChat("The shuttle has already been moved! You have forfeit the right to declare war."), false;
    return true;
  }
}

registerType("/obj/item/nuclear_challenge", NuclearChallenge);

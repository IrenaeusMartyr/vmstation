// The space dragon antagonist and its event (antagonists/space_dragon, events/space_dragon.dm); the mob itself is in
// mining/drake.ts. An ex-space carp turned dragon by a wizard's staff of change, it wants a head of staff dead.
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { SpaceDragon } from "../mining/drake";
import { AntagDatum, registerAntagPrototype } from "./antag";
import { AssassinateObjective, SurviveObjective } from "./objective";
import { registerEvent } from "../events/events";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { landmarks, getAllHeads } from "../jobs";
import { priorityAnnounce, messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { createSpell, addSpell } from "../spells/spell";
import { mindOf } from "../mind";



export class SpaceDragonAntag extends AntagDatum {
  override type = "/datum/antagonist/space_dragon";
  override showNameInCheckAntagonists = true;
  override name = "Space Dragon";
  constructor(readonly dragon: SpaceDragon) {
    super();
  }

  /** forge_objectives(): kill one of the heads, and live */
  private forgeObjectives(): void {
    const heads = getAllHeads();
    const kill = new AssassinateObjective(this.owner);
    kill.target = heads.length ? pick(heads) : null;
    kill.updateExplanationText();
    this.objectives.push(kill, new SurviveObjective(this.owner));
  }

  override onGain(): void {
    this.forgeObjectives();
    super.onGain();
  }
  override greet() {
    const d = this.dragon;
    for (const l of [
      "<b>I am Space Dragon, ex-space carp, and defender of the secrets of constellation, Draco.</b>",
      "<b>Fabulous secret powers were revealed to me the day I held aloft a wizard's staff of change and said 'By the power of Draco, I have the power!'</b>",
      "<b>The wizard was turned into the short-lived Pastry Cat while I became Space Dragon, the most powerful beast in the universe.</b>",
      "<b>Clicking a tile will shoot fire onto that tile.</b>",
      "<b>Using Tail Sweep will let me get the better of those who come too close.</b>",
      "<b>Attacking dead bodies will allow me to gib them to restore health.</b>",
      "<b>From the wizard's writings, he had been studying this station and its hierarchy.  From this, I know who leads the station, and will kill them so the station underlings see me as their new leader.</b>",
    ]) d.toChat(l);
    this.owner?.announceObjectives();
    d.client?.sendSound({ file: "sound/magic/demon_attack1", volume: 100 });
  }
}

class SpaceDragonEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/space_dragon";
  override minimumRequired = 1;
  override roleName = "Space Dragon";
  override announceWhen = 10;

  override announce(_fake: boolean) {
    priorityAnnounce(`It appears a lifeform with magical traces is approaching ${stationName()}, please stand-by.`, "Lifesign Alert");
  }

  protected override async spawnRole(): Promise<SpawnStatus> {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pick(candidates);
    const spawnLocs = landmarks("/obj/effect/landmark/carpspawn").flatMap((C) => C.getTurf() ?? []);
    if (!spawnLocs.length) {
      messageAdmins("No valid spawn locations found, aborting...");
      return SpawnStatus.MapError;
    }
    const S = world.spawn<SpaceDragon>("/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon", pick(spawnLocs));
    selected.setMob(S);
    const mind = mindOf(S);
    mind.active = true;
    mind.assignedRole = "Space Dragon";
    mind.specialRole = "Space Dragon";
    mind.addAntagDatum(new SpaceDragonAntag(S));
    S.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
    messageAdmins(`${e(selected.userkey)} has been made into a Space Dragon by an event.`);
    log(LogCategory.Game, `${selected.userkey} was spawned as a Space Dragon by an event.`);
    this.spawnedMobs.push(S);
    return SpawnStatus.Successful;
  }
}

registerEvent({ id: "space_dragon", name: "Spawn Space Dragon", path: "/datum/round_event_control/space_dragon", fallbackWeight: 8, maxOccurrences: 1, earliest: 70, minPlayers: 20, event: SpaceDragonEvent });
// The traitor panel's prototype: DM makes it with a bare new, so without the constructor's argument
registerAntagPrototype(() => new SpaceDragonAntag(null as never));

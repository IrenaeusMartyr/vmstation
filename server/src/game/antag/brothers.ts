// Blood brothers and internal affairs, the other two 2019 traitor flavours.
//  - blood brothers (traitorbro): teams of two with shared objectives and no uplink. They know each other
//  - internal affairs (traitorchan's evil cousin): every agent has an uplink and is hunting the next agent
//    in the ring, while someone else is hunting them. Trust nobody
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Player } from "../../net/player";
import { Human } from "../mobs/human";
import { AntagDatum, AssassinateObjective, StealObjective, EscapeObjective, pickCandidates } from "./antag";
import { Traitor, makeTraitor } from "./traitor";
import { registerMode, type GameMode } from "../gamemodes/modes";
import { shuffle } from "../util";
import { ChatType } from "@vmstation/shared";

export class BloodBrother extends AntagDatum {
  override greetSound = "sound/ambience/antag/tatoralert";
  override id = "brother";
  override name = "Blood Brother";
  team: BloodBrother[] = [];

  override greet() {
    super.greet();
    const others = this.team.filter((b) => b !== this).map((b) => escapeHtml(b.body?.realName ?? "?"));
    this.body?.toChat(`<span class='notice'>Your blood brother${others.length > 1 ? "s are" : " is"} <b>${others.join(", ")}</b>. You share the same objectives. Work together, no uplink this time.</span>`, ChatType.Info);
  }
}

function makeTeam(members: Human[]) {
  const team = members.map((h) => new BloodBrother(h));
  // Shared objectives: the first brother rolls them, everyone gets the same ones
  const lead = team[0];
  lead.objectives.push(new AssassinateObjective(lead), new StealObjective(lead), new EscapeObjective(lead));
  for (const b of team) {
    b.team = team;
    if (b !== lead) b.objectives = lead.objectives;
    b.onGain();
  }
  for (const b of team) b.greet();
}

registerMode("traitorbro", (): GameMode => ({
  name: "traitorbro",
  publicName: "secret",
  minPlayers: 10,
  probability: 3,
  postSetup(crew: Player[]) {
    const pool = pickCandidates(crew, "brother", Math.max(2, Math.floor(crew.length / 5)));
    for (let i = 0; i + 1 < pool.length; i += 2) makeTeam([pool[i], pool[i + 1]]);
    // A couple of regular traitors too, like the original
    for (const h of pickCandidates(crew, "traitor", Math.max(1, Math.floor(crew.length / 10)))) makeTraitor(h);
  },
  announce() {
    world.broadcast("<b>The current game mode is - Traitor+Brothers!</b><br><b>There are Syndicate agents and blood brothers on the station. Do not let them succeed!</b>");
  },
}));

registerMode("internal_affairs", (): GameMode => ({
  name: "internal_affairs",
  publicName: "secret",
  minPlayers: 12,
  probability: 3,
  postSetup(crew: Player[]) {
    const agents = shuffle(pickCandidates(crew, "traitor", Math.max(3, Math.floor(crew.length / 5)))).map((h) => {
      const t = makeTraitor(h);
      t.name = "Internal Affairs Agent";
      return t;
    });
    if (agents.length < 2) return;
    // The ring: everyone hunts the next one along
    agents.forEach((t: Traitor, i) => {
      const target = agents[(i + 1) % agents.length].body!;
      const kill = new AssassinateObjective(t);
      kill.target = target;
      kill.explanation = `Assassinate ${target.realName}, the ${target.job}. They're a traitor too, and someone is coming for you.`;
      t.objectives = [kill, new EscapeObjective(t)];
      t.body?.toChat(`<span class='userdanger'>Your new target is ${escapeHtml(target.realName)}. Another agent has been sent after you. Trust nobody.</span>`);
    });
  },
  announce() {
    world.broadcast("<b>The current game mode is - Internal Affairs!</b><br><b>There are Syndicate agents on the station, and they're hunting each other. Do not let them succeed!</b>");
  },
}));

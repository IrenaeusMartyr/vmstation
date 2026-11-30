// ABDUCTORS. ported (simplified) from modules/antagonists/abductor. teams of two grey aliens in a ship on the
// centcom level: the agent beams down, stuns someone with the baton, the scientist marks them with the gizmo
// and beams them up, the experiment machine sticks a weird gland in them and drops them back on the station.
// They can't talk out loud, everything they say goes over their team's mind link
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { AntagDatum, Objective, pickCandidates } from "./antag";
import { registerMode, type GameMode } from "../gamemodes/modes";
import { infect } from "../disease/disease";
import { Subsystem, Master } from "../../controllers/master";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import { ChatType } from "@vmstation/shared";

const GOAL = 6;

interface Team {
  id: number;
  members: Abductor[];
  console: AbductorConsole | null;
  pad: Atom | null;
  machine: ExperimentMachine | null;
  marked: Human | null;
  points: number;
  experiments: number;
}
const teams: Team[] = [];
const teamOf = (m: Mob) => teams.find((t) => t.members.some((a) => a.body === m)) ?? null;

class ExperimentObjective extends Objective {
  explanation = `Experiment on ${GOAL} humans.`;
  team: Team;
  constructor(owner: Abductor, team: Team) {
    super(owner);
    this.team = team;
  }
  check() {
    return this.team.experiments >= GOAL;
  }
}

export class Abductor extends AntagDatum {
  override id = "abductor";
  override name = "Abductor";
  role: "agent" | "scientist" = "agent";
  team: Team | null = null;
  override greet() {
    super.greet();
    this.body?.toChat(this.role === "agent"
      ? "<span class='notice'>You are the <b>agent</b>. Stand on the pad and have your scientist send you down. Stun humans with your baton so your scientist can beam them up.</span>"
      : "<span class='notice'>You are the <b>scientist</b>. Use the console to send your agent down and to beam up whoever your gizmo marked. Put specimens in the experiment machine.</span>", ChatType.Info);
    this.body?.toChat("<span class='notice'>You can't speak out loud. Anything you say goes to your teammate's mind.</span>");
  }
}

// ---- the gear ----
export class AbductorBaton extends Item {
  override type = "/obj/item/abductor/baton";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Living) || !user.adjacent(target)) return;
    user.changeNextMove(8);
    target.knockdown(140);
    target.adjustStaminaLoss?.(60);
    target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} stuns ${escapeHtml(target.name)} with ${escapeHtml(this.name)}!</span>`);
    this.playSound("sound/weapons/egloves.ogg", 50, true);
    log(LogCategory.Attack, `${user.ckey}/${user.name} abductor-batoned ${target.ckey ?? "npc"}/${target.name}`);
  }
}

export class AbductorGizmo extends Item {
  override type = "/obj/item/abductor/gizmo";
  override attack(target: Mob, user: Mob) {
    const team = teamOf(user);
    if (!team || !(target instanceof Human)) return;
    team.marked = target;
    user.toChat(`<span class='notice'>You mark ${escapeHtml(target.name)} for retrieval.</span>`);
  }
}

// ---- the ship machines ----
export class AbductorConsole extends Machinery {
  override type = "/obj/machinery/abductor/console";
  team(): Team | null {
    return teams.find((t) => t.console === this) ?? null;
  }
  override attackHand(user: Mob) {
    const team = this.team();
    if (!team || !teamOf(user)) return user.toChat("<span class='warning'>The console doesn't respond to you.</span>"), true;
    const opts = [
      { id: "send", name: "Send whoever is on the pad to the station" },
      { id: "retrieve", name: "Retrieve your agent" },
      { id: "marked", name: team.marked ? `Retrieve the marked specimen (${team.marked.name})` : "Retrieve the marked specimen (nobody marked)" },
    ];
    user.client?.openWindow({ id: `picker:abductor${this.id}`, kind: "picker", title: `Abductor console (${team.points} points, ${team.experiments}/${GOAL} experiments)`, width: 380, height: 220, data: { ui: "abductor", action: "console", arg: "opt", extra: { console: this.id }, options: opts } });
    return true;
  }
}

export class ExperimentMachine extends Machinery {
  override type = "/obj/machinery/abductor/experiment";
  override occupant: Human | null = null;
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Human) || this.occupant || !user.adjacent(this) || !teamOf(user)) return false;
    if (!(await user.doAfter(30, dropped))) return true;
    dropped.forceMove(this);
    this.occupant = dropped;
    return true;
  }
  override attackHand(user: Mob) {
    const team = teams.find((t) => t.machine === this);
    if (!team || !teamOf(user)) return false;
    const v = this.occupant;
    if (!v) return user.toChat("<span class='warning'>The experiment machine is empty.</span>"), true;
    if (v.stat === Stat.Dead) {
      user.toChat("<span class='warning'>Specimen is dead. Useless.</span>");
      this.eject(randomStationTurf());
      return true;
    }
    const gland = pick(GLANDS);
    glands.set(v, gland);
    team.experiments++;
    team.points += 2;
    v.toChat("<span class='userdanger'>You feel something being stuffed inside you... then nothing. What were you doing again?</span>");
    user.toChat(`<span class='notice'>Experiment complete: ${escapeHtml(gland.name)} gland implanted. (${team.experiments}/${GOAL})</span>`);
    log(LogCategory.Game, `${user.ckey} implanted a ${gland.name} gland in ${v.ckey ?? "npc"}/${v.realName}`);
    this.eject(randomStationTurf());
    return true;
  }
  eject(to: Turf | null) {
    const v = this.occupant;
    this.occupant = null;
    if (v) v.forceMove(to ?? this.getTurf());
  }
}

function randomStationTurf(): Turf | null {
  const lvl = world.level(world.stationZ);
  if (!lvl) return null;
  for (let i = 0; i < 200; i++) {
    const t = lvl.turfs[Math.floor(Math.random() * lvl.turfs.length)];
    if (t && !t.density && t.isType("/turf/open/floor") && !t.contents.some((c) => c.density) && t.area.requiresPower) return t;
  }
  return null;
}

registerUI("abductor", (p, action, params) => {
  const c = world.get(Number(params.console));
  const u = p.mob;
  if (action !== "console" || !(c instanceof AbductorConsole) || !u || !u.adjacent(c)) return;
  const team = c.team();
  if (!team || !teamOf(u)) return;
  const padTurf = team.pad?.getTurf();
  const beam = (who: Atom, to: Turf | null) => {
    if (!to) return;
    (who as Atom & { forceMove(a: Atom): void }).forceMove(to);
    to.playSound("sound/weapons/emitter2.ogg", 40, true);
  };
  switch (params.opt) {
    case "send":
      if (padTurf) for (const m of padTurf.contents) if (m instanceof Living) beam(m, team.marked?.getTurf() ?? randomStationTurf());
      break;
    case "retrieve":
      for (const a of team.members) if (a.role === "agent" && a.body && a.body.z !== padTurf?.z) beam(a.body, padTurf ?? null);
      break;
    case "marked":
      if (team.marked && !team.marked.destroyed) beam(team.marked, padTurf ?? null);
      team.marked = null;
      break;
  }
});

// ---- glands: the weird stuff that happens to specimens afterwards ----
interface Gland {
  name: string;
  effect(h: Human): void;
}
const GLANDS: Gland[] = [
  { name: "heal", effect: (h) => { h.adjustBruteLoss(-15); h.adjustFireLoss(-15); h.toChat("<span class='notice'>You feel strangely refreshed.</span>"); } },
  { name: "viral", effect: (h) => { infect(h, pick(["cold", "flu", "pierrot_throat", "anxiety"])); } },
  { name: "egg", effect: (h) => { world.spawn("/obj/item/reagent_containers/food/snacks/egg", h.getTurf()); h.visibleMessage(`<span class='warning'>${escapeHtml(h.name)} lays an egg!</span>`); } },
  { name: "quantum", effect: (h) => { const t = randomStationTurf(); if (t) { h.forceMove(t); h.toChat("<span class='warning'>The world folds around you!</span>"); } } },
  { name: "mindshock", effect: (h) => { for (const m of world.mobsInView(h, 3)) if (m instanceof Living && m !== h) { m.confused = Math.max(m.confused, 5); m.toChat("<span class='warning'>A wave of static washes over your thoughts.</span>"); } } },
];
const glands = new Map<Human, Gland>();

class AbductorSubsystem extends Subsystem {
  name = "Abductors";
  override wait = 300; // 30s
  fire() {
    for (const [h, g] of glands) {
      if (h.destroyed || h.stat === Stat.Dead) glands.delete(h);
      else if (prob(40)) g.effect(h);
    }
  }
}
Master.add(new AbductorSubsystem());

// The mind link: abductors only "talk" to their teammate
world.events.on("preSpeak", (mob: Mob, text: string, result: { handled: boolean }) => {
  const team = teamOf(mob);
  if (!team) return;
  result.handled = true;
  const html = `<span class='abductor'><b>${escapeHtml(mob.name)}</b> (mind link): ${escapeHtml(text)}</span>`;
  for (const a of team.members) a.body?.toChat(html, ChatType.Say);
  for (const p of world.players) if (p.mob instanceof Observer) p.toChat(html, ChatType.Say);
});

/** find the four ship setups on centcom: each console + the nearest pad + experiment machine */
function ships() {
  const all = [...world.atoms.values()];
  const consoles = all.filter((a): a is AbductorConsole => a instanceof AbductorConsole);
  const near = (c: Atom, type: string) => all.filter((a) => a.isType(type) && a.z === c.z).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0] ?? null;
  return consoles.map((c) => ({ console: c, pad: near(c, "/obj/machinery/abductor/pad"), machine: near(c, "/obj/machinery/abductor/experiment") as ExperimentMachine | null }));
}

export function makeAbductorTeam(agent: Human, scientist: Human | null) {
  const ship = ships()[teams.length];
  if (!ship) return null;
  const team: Team = { id: teams.length + 1, members: [], console: ship.console, pad: ship.pad, machine: ship.machine, marked: null, points: 0, experiments: 0 };
  teams.push(team);
  for (const [h, role] of [[agent, "agent"], [scientist, "scientist"]] as const) {
    if (!h) continue;
    for (const i of h.allItems()) i.qdel();
    h.setSpecies("abductor");
    h.realName = h.name = `${role === "agent" ? "Agent" : "Scientist"} ${["Alpha", "Beta", "Gamma", "Delta"][team.id - 1] ?? team.id}`;
    const t = ship.pad?.getTurf();
    if (t) h.forceMove(t);
    for (const [path, slot] of [["/obj/item/clothing/under/abductor", "w_uniform"], ["/obj/item/clothing/suit/armor/abductor/vest", "wear_suit"], ["/obj/item/clothing/shoes/combat", "shoes"]] as const) {
      h.equipToSlot(world.spawn<Item>(path, null), slot, true);
    }
    h.putInHand(world.spawn<Item>(role === "agent" ? "/obj/item/abductor/baton" : "/obj/item/abductor/gizmo", null), 0);
    if (role === "agent") h.putInHand(world.spawn<Item>("/obj/item/abductor/gizmo", null), 1);
    const a = new Abductor(h);
    a.role = role;
    a.team = team;
    a.objectives.push(new ExperimentObjective(a, team));
    a.onGain();
    team.members.push(a);
  }
  for (const a of team.members) a.greet();
  return team;
}

registerMode("abduction", (): GameMode => ({
  name: "abduction",
  publicName: "secret",
  minPlayers: 15,
  probability: 2,
  postSetup(crew) {
    const pool = pickCandidates(crew, "abductor", 4);
    for (let i = 0; i + 1 < pool.length; i += 2) makeAbductorTeam(pool[i], pool[i + 1]);
  },
  announce() {
    world.broadcast("<b>The current game mode is - Abduction!</b><br><b>There are alien abductors sighted near the station. Keep your crew safe!</b>");
  },
}));

world.events.on("roundStart", () => {
  teams.length = 0;
  glands.clear();
});

registerType("/obj/item/abductor/baton", AbductorBaton);
registerType("/obj/item/abductor/gizmo", AbductorGizmo);
registerType("/obj/machinery/abductor/console", AbductorConsole);
registerType("/obj/machinery/abductor/experiment", ExperimentMachine);

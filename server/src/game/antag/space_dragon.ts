// The space dragon, from megafauna/drake.dm (space_dragon), antagonists/space_dragon and events/space_dragon.dm.
// An ex-space carp turned dragon by a wizard's staff of change: it breathes a stream of fire wherever it clicks,
// sweeps attackers away with its tail, and devours corpses to heal. It wants a head of staff dead.
import { stationName } from "../station_name";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Movable } from "../../engine/movable";
import { Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { AshDrake } from "../mining/megafauna";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, Objective } from "./antag";
import { SSshuttle } from "../shuttle/emergency";
import { registerEvent } from "../events/events";
import { runTimedEvent } from "../events/round_event";
import { pollGhosts } from "../ghost_poll";
import { landmarks, jobList } from "../jobs";
import { priorityAnnounce, messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

export class SpaceDragon extends AshDrake {
  override type = "/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon";
  tailSweepReady = 0;
  override initialize() {
    super.initialize();
    this.faction = ["neutral"];
    this.lightRange = 0;
    this.addAction({ id: "tailsweep", name: "Tail Sweep", icon: "icons/mob/actions/actions_xeno", state: "tailsweep", bg: "bg_alien", use: () => this.tailSweep() });
  }
  /** OpenFire(): a single stream of fire, twenty tiles long */
  override openFire(at: Atom) {
    if (this.swooping) return;
    this.rangedCooldown = world.time + this.rangedCooldownTime;
    this.fireStream(at);
  }
  fireStream(at: Atom) {
    this.playSound("sound/magic/fireball.ogg", 200, true);
    const t = at.getTurf(), me = this.getTurf();
    if (!t || !me) return;
    const angle = (Math.atan2(t.y - me.y, t.x - me.x) * 180) / Math.PI;
    this.fireLine(this.lineTarget(angle, 20));
  }
  /** spell/aoe_turf/repulse/spacedragon: range 1, 15 second cooldown, a 6 second stun */
  tailSweep() {
    if (this.stat !== Stat.Conscious || Date.now() < this.tailSweepReady) return;
    this.tailSweepReady = Date.now() + 15000;
    this.playSound("sound/magic/tail_swing.ogg", 80, true);
    const here = this.getTurf();
    if (!here) return;
    for (const a of [...world.inRange(this, 1)]) {
      if (a === this || a.isTurf() || !(a instanceof Movable) || a.anchored) continue;
      const dist = Math.max(Math.abs(a.x - here.x), Math.abs(a.y - here.y));
      if (dist === 0) {
        if (a instanceof Living) {
          a.paralyze(100);
          a.adjustBruteLoss(5);
          a.toChat(`<span class='userdanger'>You're slammed into the floor by ${e(this.name)}!</span>`);
        }
        continue;
      }
      if (a instanceof Living) {
        a.paralyze(60);
        a.toChat(`<span class='userdanger'>You're thrown back by ${e(this.name)}!</span>`);
      }
      const dx = Math.sign(a.x - here.x), dy = Math.sign(a.y - here.y);
      const range = Math.max(3, Math.min(5, 5 - Math.max(0, dist - 2)));
      const dest = world.turfAt(a.x + dx * range, a.y + dy * range, a.z);
      if (dest) a.throwAt(dest, range, 1, this);
    }
  }
  /** AltClickOn(): no swooping for this one */
  altClickOn() {
    return true;
  }
}
registerType("/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon", SpaceDragon);

class KillHeadObjective extends Objective {
  explanation = "Free objective.";
  target: Human | null = null;
  constructor(owner: AntagDatum) {
    super(owner);
    const heads = new Set(jobList().filter((j) => j.isHead).map((j) => j.title));
    const pool = [...world.mobs].filter((m): m is Human => m instanceof Human && !!m.ckey && m.stat !== Stat.Dead && !!m.job && heads.has(m.job));
    if (pool.length) {
      this.target = pick(pool);
      this.explanation = `Assassinate ${this.target.realName}, the ${this.target.job}.`;
    }
  }
  check() {
    const t = this.target;
    return !t || t.destroyed || t.stat === Stat.Dead || (t.z !== world.stationZ && !SSshuttle.escaped(t));
  }
}
class DragonSurvive extends Objective {
  explanation = "Stay alive until the end.";
  constructor(owner: AntagDatum, private dragon: SpaceDragon) {
    super(owner);
  }
  check() {
    return !this.dragon.destroyed && this.dragon.stat !== Stat.Dead;
  }
}

export class SpaceDragonAntag extends AntagDatum {
  override id = "space_dragon";
  override name = "Space Dragon";
  constructor(public dragon: SpaceDragon, ckey: string | null) {
    super(null, ckey);
    this.objectives.push(new KillHeadObjective(this), new DragonSurvive(this, dragon));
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
    this.objectives.forEach((o, i) => d.toChat(`<b>Objective #${i + 1}</b>: ${e(o.explanation)}`));
    d.client?.sendSound({ file: "sound/magic/demon_attack1", volume: 100 });
    this.greeted = true;
  }
}

registerEvent({ id: "space_dragon", name: "Spawn Space Dragon", path: "/datum/round_event_control/space_dragon", fallbackWeight: 8, maxOccurrences: 1, earliest: 70, minPlayers: 20, run: () => {
  runTimedEvent({
    announceWhen: 10,
    announce: () => priorityAnnounce(`It appears a lifeform with magical traces is approaching ${stationName()}, please stand-by.`, "Lifesign Alert"),
    start: () => void (async () => {
      const candidates = await pollGhosts("Do you want to play as a space dragon?", 30);
      if (!candidates.length) return;
      const spots = landmarks("/obj/effect/landmark/carpspawn").map((l) => l.getTurf()!).filter(Boolean);
      if (!spots.length) return messageAdmins("No valid spawn locations found, aborting...");
      const p = pick(candidates);
      const d = world.spawn<SpaceDragon>("/mob/living/simple_animal/hostile/megafauna/dragon/space_dragon", pick(spots));
      p.setMob(d);
      const a = new SpaceDragonAntag(d, p.ckey);
      a.onGain();
      a.greet();
      d.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
      messageAdmins(`${e(p.ckey)} has been made into a Space Dragon by an event.`);
      log(LogCategory.Game, `${p.ckey} was spawned as a Space Dragon by an event.`);
    })(),
  });
} });

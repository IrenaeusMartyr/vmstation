// Meteor mode + meteor objects. Ported from modules/events/meteors + game_modes/meteor.
// NOT in the secret rotation (probability 0), admins/console force it with `mode meteor`
import { world } from "../../engine/world";
import { Movable } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { registerMode } from "./modes";
import { Subsystem, Master } from "../../controllers/master";
import { priorityAnnounce } from "../announce";
import { explosion } from "../explosion";
import { Space } from "../turfs/turfs";
import { pick, rand, prob } from "../util";
import { log, LogCategory } from "../../log";

export class Meteor extends Movable {
  override type = "/obj/effect/meteor";
  hits = 4;
  heavy = 0;
  dest: Turf | null = null;
  vx = 0;
  vy = 0;
  fx = 0;
  fy = 0;
  override initialize() {
    super.initialize();
    this.icon = "icons/obj/meteor";
    if (!this.iconState) this.iconState = "small";
    this.density = true;
    this.anchored = true;
  }
  launch(from: Turf, to: Turf) {
    this.dest = to;
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
    this.vx = dx / len;
    this.vy = dy / len;
    this.fx = from.x;
    this.fy = from.y;
    this.forceMove(from);
    meteors.add(this);
  }
  stepOnce() {
    const here = this.getTurf();
    if (!here) return false;
    this.fx += this.vx;
    this.fy += this.vy;
    const next = world.turfAt(Math.round(this.fx), Math.round(this.fy), here.z);
    if (!next) return false;
    if (next.density || next.contents.some((c) => c.density && c !== this)) {
      this.impact(next);
      if (--this.hits <= 0) return false;
    }
    this.glideMs = 100;
    this.setLoc(next, true);
    return true;
  }
  impact(t: Turf) {
    this.playSound("sound/effects/meteorimpact.ogg", 40, true);
    if (this.heavy) explosion(t, 0, this.heavy, this.heavy + 1, 2, false);
    else {
      for (const c of [...t.contents]) if (c !== this) c.exAct(2);
      t.exAct(2);
    }
  }
  override destroy() {
    meteors.delete(this);
    super.destroy();
  }
}
export const meteors = new Set<Meteor>();

class MeteorSubsystem extends Subsystem {
  override name = "meteors";
  override wait = 2;
  override priority = 70;
  waves = 0;
  nextWave = 0;
  active = false;
  override fire() {
    for (const m of [...meteors]) if (!m.stepOnce()) m.qdel();
    if (this.active && Date.now() > this.nextWave) {
      this.nextWave = Date.now() + rand(60, 120) * 1000;
      spawnMeteors(rand(5, 10 + this.waves), this.waves > 3);
      this.waves++;
    }
  }
}
export const SSmeteors = Master.add(new MeteorSubsystem());

/** Throw some meteors at the station from a random edge */
export function spawnMeteors(n: number, heavy = false) {
  const z = world.stationZ;
  const lvl = world.level(z)!;
  for (let i = 0; i < n; i++) {
    const side = rand(0, 3);
    const edge = side === 0 ? [rand(1, lvl.width), lvl.height] : side === 1 ? [rand(1, lvl.width), 1] : side === 2 ? [1, rand(1, lvl.height)] : [lvl.width, rand(1, lvl.height)];
    const from = world.turfAt(edge[0], edge[1], z);
    const to = world.turfAt(rand(lvl.width / 4, (3 * lvl.width) / 4) | 0, rand(lvl.height / 4, (3 * lvl.height) / 4) | 0, z);
    if (!from || !to || !(from instanceof Space)) continue;
    const m = world.spawn<Meteor>("/obj/effect/meteor", null);
    if (heavy && prob(30)) {
      m.heavy = 2;
      m.iconState = "large";
    } else if (prob(10)) m.iconState = pick(["dust", "small"]);
    m.launch(from, to);
  }
  log(LogCategory.Game, `meteor wave of ${n}`);
}

registerType("/obj/effect/meteor", Meteor);

registerMode("meteor", () => ({
  name: "meteor",
  publicName: "meteor",
  minPlayers: 0,
  probability: 0,
  postSetup() {
    SSmeteors.active = true;
    SSmeteors.nextWave = Date.now() + 5 * 60 * 1000;
  },
  announce() {
    world.broadcast("<b>The current game mode is - Meteor!</b><br><b>The space station has been stuck in a major meteor shower. You must escape from the station or at least live.</b>");
    setTimeout(() => priorityAnnounce("Meteors have been detected on collision course with the station.", "Meteor Alert", "sound/ai/meteors"), 4 * 60 * 1000);
  },
}));
void ({} as Atom);

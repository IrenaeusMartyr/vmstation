// the holodeck. ported (simplified) from modules/holodeck. the programs are areas on the centcom z-level
// (/area/holodeck/rec_center/beach etc), loading one copies its floors and stuff into the station's holodeck
// room as holograms. switching programs (or turning it off) deletes every hologram, wherever it wandered off to.
// emag the console for the restricted programs. hope u like the thunderdome
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Area } from "../../engine/area";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { Computer } from "./computer";
import { NOPOWER, BROKEN } from "./machinery";
import { registerUI } from "../ui";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";

const STATION_AREA = "/area/holodeck/rec_center";
const OFFLINE = "/area/holodeck/rec_center/offline";

function bounds(a: Area) {
  let x0 = Infinity, y0 = Infinity;
  for (const t of a.turfs) {
    x0 = Math.min(x0, t.x);
    y0 = Math.min(y0, t.y);
  }
  return { x0, y0 };
}

export class HolodeckComputer extends Computer {
  override type = "/obj/machinery/computer/holodeck";
  current = OFFLINE;
  spawned: Atom[] = [];
  cooldown = 0;

  programs() {
    return subtypesOf(STATION_AREA)
      .filter((p) => p !== OFFLINE && world.areas.has(p))
      .filter((p) => this.emagged || !resolvedVars(p).restricted)
      .map((p) => ({ id: p, name: String(resolvedVars(p).name ?? p).replace("Holodeck - ", "") }));
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const options = [{ id: OFFLINE, name: "Turn off" }, ...this.programs()];
    user.client?.openWindow({ id: `picker:holo${this.id}`, kind: "picker", title: `Holodeck (${resolvedVars(this.current).name ?? "offline"})`, width: 320, height: 380, data: { ui: "holodeck", action: "load", arg: "program", extra: { console: this.id }, options } });
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    user?.toChat("<span class='warning'>You vastly increase the holodeck's power and unlock the restricted programs. Safety protocols disabled.</span>");
    log(LogCategory.Game, `${user?.ckey ?? "?"} emagged the holodeck`);
    return true;
  }

  clear() {
    for (const a of this.spawned) {
      if (a.destroyed) continue;
      // holograms fizzle out. anyone standing on a holo table just... falls on the floor, its fine
      for (const c of [...a.contents]) if (c instanceof Living) c.forceMove(a.getTurf());
      a.qdel();
    }
    this.spawned = [];
  }

  load(program: string, user: Mob | null) {
    const target = world.areas.get(STATION_AREA);
    const source = world.areas.get(program);
    if (!target || !source || Date.now() < this.cooldown) return;
    this.cooldown = Date.now() + 5_000;
    this.clear();
    const to = bounds(target);
    const from = bounds(source);
    const byPos = new Map<string, Turf>();
    for (const t of source.turfs) byPos.set(`${t.x - from.x0},${t.y - from.y0}`, t);
    for (const t of [...target.turfs]) {
      const src = byPos.get(`${t.x - to.x0},${t.y - to.y0}`);
      if (!src) continue;
      let dst = t;
      if (src.type !== t.type) dst = world.changeTurf(t, src.type);
      for (const c of src.contents) {
        if (c instanceof Living && c.client) continue; // dont clone admins standing in the template lol
        const copy = world.spawn(c.type, dst);
        copy.name = c.name;
        copy.dir = c.dir;
        (copy as { holographic?: boolean }).holographic = true;
        this.spawned.push(copy);
      }
    }
    this.current = program;
    if (user) log(LogCategory.Game, `${user.ckey} loaded holodeck program ${program}`);
    this.say(program === OFFLINE ? "Holodeck offline." : `Loading program: ${resolvedVars(program).name}`);
  }
}

registerUI("holodeck", (p, action, params) => {
  const c = world.get(Number(params.console));
  const prog = String(params.program ?? "");
  if (action !== "load" || !(c instanceof HolodeckComputer) || !p.mob?.adjacent(c)) return;
  if (prog !== OFFLINE && !c.programs().some((x) => x.id === prog)) return;
  c.load(prog, p.mob);
});

registerType("/obj/machinery/computer/holodeck", HolodeckComputer);

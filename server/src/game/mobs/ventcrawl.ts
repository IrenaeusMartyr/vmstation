// Ventcrawling (modules/mob/living/ventcrawling.dm, atmospherics relaymove()). Mice, xenos, monkeys, slimes,
// drones and friends alt-click a vent or scrubber to climb in (monkeys and plastic golems only with nothing on them),
// then crawl along the pipes with the movement keys, seeing the pipework around them, and pop out of the next vent
// or scrubber they reach. Welded ones are shut
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Machinery } from "../machinery/machinery";
import { findConnecting } from "../atmos/pipenet";
import { Living } from "./living";
import { Human } from "./human";

const e = escapeHtml;
const VENT_SOUND_DELAY = 3000;
const lastSound = new WeakMap<Living, number>();

const isVent = (a: Atom) => a.isType("/obj/machinery/atmospherics/components/unary/vent_pump") || a.isType("/obj/machinery/atmospherics/components/unary/vent_scrubber");
const canCrawlThrough = (a: Atom) => (a as Atom & { canCrawlThrough?(): boolean }).canCrawlThrough?.() ?? true;

/** In the pipes: the pipe vision (a t-ray view of what's under the floor around you) */
function setCrawling(m: Living, crawling: boolean) {
  (m as Living & { ventcrawling?: boolean }).ventcrawling = crawling;
  m.trayUntil = crawling ? Number.MAX_SAFE_INTEGER : 0;
  m.trayRange = crawling ? 7 : 3;
}

/** handle_ventcrawl() */
export async function handleVentcrawl(m: Living, vent: Machinery) {
  if (!m.ventcrawler || !m.adjacent(vent)) return;
  if (m.stat !== Stat.Conscious) return m.toChat("<span class='warning'>You must be conscious to do this!</span>");
  const now = Date.now();
  if (m.stunnedUntil > now || m.paralyzedUntil > now) return m.toChat("<span class='warning'>You can't vent crawl while you're stunned!</span>");
  if (m.restrained()) return m.toChat("<span class='warning'>You can't vent crawl while you're restrained!</span>");
  if (m.buckledMobs.length) return m.toChat("<span class='warning'>You can't vent crawl with other creatures on you!</span>");
  if (m.buckledTo) return m.toChat("<span class='warning'>You can't vent crawl while buckled!</span>");
  if (!canCrawlThrough(vent)) return m.toChat("<span class='warning'>This ventilation duct is not connected to anything!</span>");
  // Somewhere to go: a pipe plugged into it
  const dirs = [1, 2, 4, 8].filter((d) => findConnecting(vent, d));
  if (!dirs.length) return m.toChat("<span class='warning'>This ventilation duct is not connected to anything!</span>");
  m.visibleMessage(`<span class='notice'>${e(m.name)} begins climbing into the ventilation system...</span>`, "<span class='notice'>You begin climbing into the ventilation system...</span>");
  if (!(await m.doAfter(25, vent))) return;
  if (!m.client) return;
  // Carbons that can only crawl naked (monkeys): nothing worn, nothing held
  if (m.ventcrawler < 2 && (m.held.some(Boolean) || (m instanceof Human && Object.values(m.slots).some(Boolean)))) {
    return m.toChat("<span class='warning'>You can't crawl around in the ventilation ducts with items!</span>");
  }
  m.visibleMessage(`<span class='notice'>${e(m.name)} scrambles into the ventilation ducts!</span>`, "<span class='notice'>You climb into the ventilation ducts.</span>");
  m.forceMove(vent);
  setCrawling(m, true);
}

/** atmospherics/relaymove(): along the pipes, out at the next vent */
function relaymove(this: Machinery, m: Mob, dir: number): number | undefined {
  if (!(m instanceof Living) || ![1, 2, 4, 8].includes(dir)) return undefined;
  const next = findConnecting(this, dir);
  if (next) {
    if (!canCrawlThrough(next)) return undefined;
    if (isVent(next)) {
      m.forceMove(next.getTurf());
      setCrawling(m, false);
      m.visibleMessage("<span class='notice'>You hear something squeezing through the ducts...</span>", "<span class='notice'>You climb out the ventilation system.</span>");
      return undefined;
    }
    m.forceMove(next);
    if (Date.now() - (lastSound.get(m) ?? 0) > VENT_SOUND_DELAY) {
      lastSound.set(m, Date.now());
      this.playSound("sound/machines/ventcrawl.ogg", 50, true, -3);
    }
    return Math.max(100, (m.movementDelay?.() ?? 1) * 100);
  }
  // No pipe that way: out of the vent we're in, if it is one
  if (isVent(this) && canCrawlThrough(this)) {
    m.forceMove(this.getTurf());
    setCrawling(m, false);
    m.visibleMessage("<span class='notice'>You hear something squeezing through the ducts...</span>", "<span class='notice'>You climb out the ventilation system.</span>");
  }
  return undefined;
}

// Every pipe and atmos machine can be crawled through
const proto = Machinery.prototype as Machinery & { relaymove?: typeof relaymove };
const original = proto.relaymove;
proto.relaymove = function (this: Machinery, m: Mob, dir: number) {
  if (this.type.startsWith("/obj/machinery/atmospherics/")) return relaymove.call(this, m, dir);
  return original?.call(this, m, dir);
};

world.events.on("ventAltClick", (user: Mob, vent: Machinery, out: { handled: boolean }) => {
  if (!(user instanceof Living)) return;
  out.handled = true;
  void handleVentcrawl(user, vent);
});
// Examining a vent tells a crawler how
world.events.on("examineExtra", (target: Atom, user: Mob, lines: string[]) => {
  if (isVent(target) && user instanceof Living && user.ventcrawler) lines.push("<span class='notice'>Alt-click to crawl through it.</span>");
});
// Anything that takes a crawler out of the pipes some other way (being pulled out, gibbed) ends the pipe vision
world.events.on("mobMoved", (m: Mob) => {
  if (m instanceof Living && (m as Living & { ventcrawling?: boolean }).ventcrawling && m.loc?.isTurf()) setCrawling(m, false);
});

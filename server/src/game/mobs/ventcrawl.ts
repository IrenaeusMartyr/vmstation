// Ventcrawling, ported from modules/mob/living/ventcrawling.dm and the relaymove() of atmosmachinery.dm. Mice,
// xenos, monkeys, slimes and friends alt-click a vent or scrubber to climb in (monkeys and plastic golems only
// with nothing on them), then crawl along the pipes on their layer with the movement keys and pop out of the next
// vent or scrubber they reach. While inside they see the pipes of the networks they're in (pipe vision).
import { MovementType } from "../../engine/movable";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Living } from "./living";
import { Human } from "./human";
import { AtmosMachinery, Component, PIPING_LAYER_DEFAULT } from "../atmos/atmosmachinery";
import { LayerManifold } from "../atmos/pipes";

const VENT_SOUND_DELAY = 3000;
const VENTCRAWL_MACHINERY = ["/obj/machinery/atmospherics/components/unary/vent_pump", "/obj/machinery/atmospherics/components/unary/vent_scrubber"];
const isVent = (a: Atom) => VENTCRAWL_MACHINERY.some((p) => a.isType(p));

type Crawler = Living & { ventcrawlLayer?: number; lastPlayedVent?: number };

/** handle_ventcrawl() */
export async function handleVentcrawl(L: Crawler, A: Atom | null) {
  if (!L.ventcrawler || (A && !L.adjacent(A))) return;
  if (L.stat !== Stat.Conscious) return L.toChat("<span class='warning'>You must be conscious to do this!</span>");
  const now = world.time;
  if (L.stunnedUntil > now || L.isParalyzed()) return L.toChat("<span class='warning'>You can't vent crawl while you're stunned!</span>");
  if (L.restrained()) return L.toChat("<span class='warning'>You can't vent crawl while you're restrained!</span>");
  if (L.buckledMobs.length) return L.toChat("<span class='warning'>You can't vent crawl with other creatures on you!</span>");
  // slime/handle_ventcrawl(): a feeding slime is buckled to its meal
  if (L.buckledTo) return L.toChat(L.isType("/mob/living/simple_animal/slime") ? "<i>I can't vent crawl while feeding...</i>" : "<span class='warning'>You can't vent crawl while buckled!</span>");
  let ventFound: Component | null = null;
  if (A instanceof Component && A.canCrawlThrough()) ventFound = A;
  if (!ventFound) {
    for (const T of world.turfsInRange(L, 1)) {
      for (const machine of T.contents) {
        if (!(machine instanceof AtmosMachinery) || !isVent(machine)) continue;
        if ((machine as Component).canCrawlThrough()) {
          ventFound = machine as Component;
          break;
        }
      }
      if (ventFound) break;
    }
  }
  const parent = ventFound?.parents[0];
  if (!ventFound || !parent || !(parent.members.size || parent.otherAtmosmch.size)) return L.toChat("<span class='warning'>This ventilation duct is not connected to anything!</span>");
  L.visibleMessage(`<span class='notice'>${e(L.name)} begins climbing into the ventilation system...</span>`, "<span class='notice'>You begin climbing into the ventilation system...</span>");
  if (!(await L.doAfter(2500, ventFound))) return;
  if (!L.client) return;
  // Carbons that can only crawl naked: nothing worn, nothing held
  if (L.isType("/mob/living/carbon") && L.ventcrawler < 2) {
    const worn = L instanceof Human && Object.values(L.slots).some(Boolean);
    if (worn || L.held.some(Boolean)) return L.toChat("<span class='warning'>You can't crawl around in the ventilation ducts with items!</span>");
  }
  L.visibleMessage(`<span class='notice'>${e(L.name)} scrambles into the ventilation ducts!</span>`, "<span class='notice'>You climb into the ventilation ducts.</span>");
  L.forceMove(ventFound);
}

/** add_ventcrawl(): show the pipes of every network the machine we're in belongs to */
function addVentcrawl(L: Crawler, start: Atom | null) {
  if (!(start instanceof AtmosMachinery) || !start.canSeePipes()) return;
  const totalMembers: Atom[] = [];
  for (const P of start.returnPipenets()) totalMembers.push(...P.members, ...P.otherAtmosmch);
  if (!totalMembers.length) return;
  if (L.client) {
    const range = L.client.viewRange ?? 7;
    const T = start.getTurf();
    for (const A of totalMembers) {
      const at = A.getTurf();
      if (T && at && at.z === T.z && Math.abs(at.x - T.x) <= range && Math.abs(at.y - T.y) <= range) L.pipesShown.add(A);
    }
  }
  L.setMovetype(L.movementType | MovementType.Ventcrawling);
}
/** remove_ventcrawl() */
function removeVentcrawl(L: Crawler) {
  L.pipesShown.clear();
  L.setMovetype(L.movementType & ~MovementType.Ventcrawling);
}
/** update_pipe_vision() */
export function updatePipeVision(L: Crawler, newLoc: Atom | null = null) {
  removeVentcrawl(L);
  addVentcrawl(L, newLoc ?? L.loc);
}

/** atmospherics/relaymove(): along the pipes on our layer, out at the next vent */
function relaymove(this: AtmosMachinery, user: Mob, direction: number): number | undefined {
  if (!(user instanceof Living)) return undefined;
  const L = user as Crawler;
  // The layer adaptor turns sideways pushes into a layer change
  if (this instanceof LayerManifold && this.relaymoveLayer(L, direction)) return undefined;
  direction &= this.initializeDirections;
  if (![1, 2, 4, 8].includes(direction)) return undefined;
  if (this.buckledMobs.includes(user)) return undefined;
  const targetMove = this.findConnecting(direction, L.ventcrawlLayer ?? PIPING_LAYER_DEFAULT);
  if (targetMove) {
    if (!targetMove.canCrawlThrough()) return undefined;
    if (isVent(targetMove)) {
      L.forceMove(targetMove.getTurf());
      L.visibleMessage("<span class='notice'>You hear something squeezing through the ducts...</span>", "<span class='notice'>You climb out the ventilation system.");
      return undefined;
    }
    const mine = new Set(this.returnPipenets());
    const theirs = new Set(targetMove.returnPipenets());
    const differs = [...mine].some((p) => !theirs.has(p)) || [...theirs].some((p) => !mine.has(p));
    if (differs) updatePipeVision(L, targetMove);
    L.forceMove(targetMove);
    if (world.time - (L.lastPlayedVent ?? -Infinity) > VENT_SOUND_DELAY) {
      L.lastPlayedVent = world.time;
      this.playSound("sound/machines/ventcrawl.ogg", 50, true, -3);
    }
    return Math.max(10000, (L.movementDelay?.() ?? 100) * 100);
  }
  // A way the pipe could connect but doesn't, or we're in a vent: climb out
  if (isVent(this) && this.canCrawlThrough()) {
    L.forceMove(this.getTurf());
    L.visibleMessage("<span class='notice'>You hear something squeezing through the ducts...</span>", "<span class='notice'>You climb out the ventilation system.");
  }
  return undefined;
}

(AtmosMachinery.prototype as AtmosMachinery & { relaymove?: typeof relaymove }).relaymove = relaymove;

world.events.on("ventAltClick", (user: Mob, vent: Atom, out: { handled: boolean }) => {
  if (!(user instanceof Living)) return;
  out.handled = true;
  void handleVentcrawl(user, vent);
});
// examine(): crawlers are told how
world.events.on("examineExtra", (target: Atom, user: Mob, lines: string[]) => {
  if (isVent(target) && user instanceof Living && user.ventcrawler) lines.push("<span class='notice'>Alt-click to crawl through it.</span>");
});
// reset_perspective(): moving into (or out of) the pipes updates what the crawler sees
world.events.on("mobMoved", (m: Mob) => {
  if (m instanceof Living && (m.movementType & MovementType.Ventcrawling || m.loc instanceof AtmosMachinery)) updatePipeVision(m as Crawler);
});

// living/Login()
world.events.on("mobLogin", (m: Mob) => {
  if (m instanceof Living && m.ventcrawler) m.toChat("<span class='notice'>You can ventcrawl! Use alt+click on vents to quickly travel about the station.</span>");
});

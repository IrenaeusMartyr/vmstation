// What Isenmark is made of beyond the snow and ice every tundra has (a departure, docs/2026-12-20-space.md): the
// ground the settlers have trodden, raked and cut, the glacier, the igloo's wall of blocks and its door of hide, and
// the things of Holdfast that the game had no sprite for. tools/scripts/art/make_space_isenmark_icons.py draws them.
// The tools here lay the land out: ragged patches, rivers and beaten tracks that wander between their points.
import { defineType } from "../../engine/typetree";
import { SPACE_MOBS } from "./sprites";
import { PlanetGrid, fbm } from "./planet_builder";
import { A, F, TUNDRA_AIR, o, type Obj } from "./planet_parts";
import { rand } from "../util";

export const ISEN = "icons/vm/space/isenmark";
export const GROUP = "isenmark_settlers";
export const area = A("tundra");
export const house = `${area}/building`;
export const ruin = `${area}/ruin`;
export const den = `${area}/cave`;

// ---- ground ----
function floor(id: string, parent: string, vars: Record<string, unknown>) {
  defineType(F(id), parent, { initialGasMix: TUNDRA_AIR, planetaryAtmos: true, baseturfs: { $type: F(id) }, ...vars });
  return F(id);
}
export const snow = F("snow");
export const ice = F("ice");
/** Snow walked hard: a track, a yard, a floor. Nobody is slowed on it */
export const packed = floor("isen_packed", "/turf/open/floor/plating/asteroid/snow/ice", { name: "packed snow", desc: "Snow trodden hard by boots and sled runners. It squeaks.", slowdown: 0 });
/** Where the wind drops what it carries */
export const drift = floor("isen_drift", snow, { name: "deep snow", desc: "A drift, soft and thigh deep. Wading it is slow work.", slowdown: 2, color: "#dfe9f6" });
/** Where the wind takes everything away */
export const scour = floor("isen_scour", "/turf/open/floor/plating/ashplanet/rocky", { name: "wind-scoured rock", desc: "Bare rock and frost-split gravel, polished by blown ice. Nothing settles here.", color: "#c9d6e4" });
export const earth = floor("isen_earth", "/turf/open/floor/plating/ashplanet", { name: "frozen earth", desc: "Ground with the snow dug off it, hard as iron.", color: "#d6c4ae", baseturfs: { $type: snow } });
/** The lake and the river: its edge is ragged with snow */
export const lakeIce = floor("isen_lake", "/turf/open/floor/plating/ice/smooth", { name: "lake ice", desc: "Ice a forearm thick, grey with trapped air. It booms now and then, a long way off.", temperature: 245 });
export const riverIce = floor("isen_river", lakeIce, { name: "river ice", desc: "A river, stopped. Under the ice the water still runs, and you can hear it if you lie down." });
export const blackIce = floor("isen_blackice", "/turf/open/floor/plating/ice", { name: "black ice", desc: "Clear ice over deep water. You can see a long way down, and nothing looks back, mostly.", temperature: 245, color: "#86aacd" });
/** The landing field: packed snow, and the ash the settlers rake into it so a pilot can see it from the air */
export const field = floor("isen_field", packed, { name: "landing field", desc: "Snow stamped flat by a whole village walking in a line, the day after every storm." });
export const ash = floor("isen_ash", packed, { name: "ash-marked snow", desc: "Ash from the fire, raked into the packed snow in lines a pilot can see from the air.", color: "#6c6c78" });
/** Burnt ground: what an engine or a falling pod leaves of the snow */
export const scorch = floor("isen_scorch", "/turf/open/floor/plating/ashplanet", { name: "scorched ground", desc: "The snow went to steam and the ground under it to glass.", color: "#6b686e", baseturfs: { $type: snow } })
/** The floor of the barrow: squared stone under a skin of frost, laid by nobody the settlers know of */
export const flag = floor("isen_flag", "/turf/open/floor/plasteel/rockvault", { name: "rimed flagstone", desc: "Squared stone under a skin of frost. The joints are too fine to get a knife into.", color: "#b4d2ea", baseturfs: { $type: snow } });;
export const deck = F("tundra_pad");
export const stone = F("tundra_stone");
export const wood = F("tundra_wood");
/** The hot spring's water: clear and blue-green over pale stone, not a river's murk */
export const spring = "/turf/open/water/planetary/hotspring/isenmark";
defineType(spring, "/turf/open/water/planetary/hotspring", { icon: "icons/misc/beach.dmi", iconState: "water", color: "#9fe6e0" });
/** Snow with soot on it: where a ship's engines have stood */
export const soot = floor("isen_soot", packed, { name: "sooted snow", desc: "Snow gone grey where a ship's engines stood over it.", color: "#b4b6c2" });
/** The floor of a den: earth and old needles, dry, and warmer than outside */
export const denFloor = floor("isen_den", "/turf/open/floor/plating/ashplanet", { name: "den floor", desc: "Dry earth, pine needles and shed fur, trodden flat by something heavy.", color: "#b8a894", baseturfs: { $type: snow } });
/** A brighter blue in the glacier's face, where the ice is oldest */
export const GLACIER_BLUE = "/turf/closed/mineral/planet/isen_glacier/blue";

/** The glacier's face: old blue ice, mined like rock, with ice under it */
export const GLACIER = "/turf/closed/mineral/planet/isen_glacier";
defineType(GLACIER, "/turf/closed/mineral/snowmountain/cavern", { name: "glacier ice", desc: "The front of the glacier: blue ice older than the forest, moving a hand's width a year.", turfType: { $type: ice }, baseturfs: { $type: ice }, initialGasMix: TUNDRA_AIR, color: "#bfe4ff" });
defineType(GLACIER_BLUE, GLACIER, { name: "blue ice", desc: "Ice from the bottom of the glacier, pressed until there is no air left in it. It is the blue of deep water.", color: "#8fc4ff" });
/** A wall of snow blocks laid in a spiral, as an igloo is */
export const IGLOO = "/turf/closed/wall/mineral/snow/igloo";
defineType(IGLOO, "/turf/closed/wall/mineral/snow", { name: "igloo wall", desc: "Blocks of wind-packed snow, cut with a bone saw and laid in a rising spiral. The inside has glazed to ice from the lamp.", icon: ISEN, iconState: "igloo", color: "#c9dcf0" });
/** The same blocks laid straight: the village's wall against the wind */
export const BLOCKS = `${IGLOO}/windbreak`;
defineType(BLOCKS, IGLOO, { name: "snow-block wall", desc: "Snow blocks laid three courses high and a block thick, to break the wind off the glacier. Every storm takes some of it, and every morning after, somebody puts it back.", color: "#dbe6f2" });

export const isSnow = (t: string) => t === snow || t === drift;
export const isLand = (t: string) => t === snow || t === drift || t === scour || t === packed;
export const isIce = (t: string) => t === lakeIce || t === riverIce || t === blackIce || t === ice;

// ---- the things of Holdfast ----
const P = "/obj/structure/holdfast";
defineType(P, "/obj/structure", { name: "settlers' work", icon: ISEN, iconState: "cairn", anchored: true, density: false, maxIntegrity: 80 });
function prop(id: string, name: string, desc: string, iconState: string, vars: Record<string, unknown> = {}) {
  defineType(`${P}/${id}`, P, { name, desc, iconState, ...vars });
  return `${P}/${id}`;
}
export const PELT = prop("pelt", "bear pelt", "A snow bear's pelt, laid fur up on the floor. An igloo's floor is snow: this is what makes it a home.", "pelt_white", { layer: 2.05 });
export const PELT_BROWN = prop("pelt/brown", "hide", "A cured hide, laid on the floor against the cold.", "pelt_brown");
export const LAMP = prop("lamp", "oil lamp", "A dish of carved stone, a wick of moss, and fish oil. One of these keeps an igloo above freezing.", "oil_lamp", { lightRange: 4, lightPower: 0.8, lightColor: "#ffb866" });
export const HIDE_FRAME = prop("hide_frame", "stretching frame", "A hide laced into a frame of poles to be scraped and dried.", "hide_frame", { density: true });
export const FISH_RACK = prop("fish_rack", "fish rack", "Split char hung by the tail to freeze dry in the wind. The foxes can't reach. They have tried.", "fish_rack", { density: true });
export const SLED = prop("sled", "sled", "Two runners of pine shod with bone, lashed with sinew: not a nail in it.", "sled", { density: true, climbable: true });
export const SLED_LOADED = prop("sled/loaded", "loaded sled", "A sled with a load roped down under a hide.", "sled_loaded");
export const WOODPILE = prop("woodpile", "woodpile", "Split pine, stacked bark up. The fire eats a pile like this in three days.", "woodpile", { density: true });
export const SNOW_BLOCKS = prop("snow_blocks", "cut snow blocks", "Building blocks, cut from a drift and stacked to harden.", "snow_blocks", { density: true, climbable: true });
export const WAY_POLE = prop("way_pole", "way pole", "A pine pole with a rag of red cloth at the top. In a blizzard you walk from one to the next, and do not let go of the last until you see the next.", "way_pole", { layer: 4.1 });
export const CAIRN = prop("cairn", "cairn", "Stones piled by hand, to say: somebody came this way, and you are not lost.", "cairn", { density: true });
export const CARVED_POST = prop("carved_post", "carved post", "A pine post with words cut into it in Sol Common, and under them, smaller, in careful Galactic Common: HOLDFAST. FREE PEOPLE. WE TRADE. WE DO NOT SELL THE LAND.", "carved_post", { density: true });
export const FIELD_FLAG = prop("field_flag", "field flag", "A strip of orange cloth on a pole at the field's edge, to show a pilot where the packed snow stops and which way the wind is blowing.", "field_flag", { layer: 4.1 });
export const FLARE_POT = prop("flare_pot", "flare pot", "A stone pot of fish oil and pitch, burning with a smoky orange flame. The settlers light them when a ship is heard.", "flare_pot", { lightRange: 5, lightPower: 1, lightColor: "#ff9a3c" });
export const WIND_FENCE = prop("wind_fence", "wind fence", "Pine slats on stakes. It doesn't stop the wind: it makes the wind drop its snow here, and not on the other side.", "wind_fence", { density: true });
export const WIND_FENCE_V = prop("wind_fence/side", "wind fence", "Pine slats on stakes. It doesn't stop the wind: it makes the wind drop its snow here, and not on the other side.", "wind_fence_v");
export const HIDE_WALL = prop("hide_wall", "hide windbreak", "Hides laced between poles, with snow banked against the foot.", "hide_wall", { density: true, opacity: true });
export const GRAVE_BOARD = prop("grave_board", "grave board", "A board of hull plating at the head of a mound of stones.", "grave_board", { density: true });
export const ICE_RIDGE = prop("ice_ridge", "pressure ridge", "Where the lake ice has cracked and shoved itself up in slabs. It can be climbed, slowly.", "ice_ridge", { density: true, climbable: true });
export const ICE_SHARD = prop("ice_ridge/shard", "ice shard", "A splinter of blue ice as tall as a man, standing on end.", "ice_ridge2");
export const DRIFT = prop("drift", "snowdrift", "Snow, piled by the wind against whatever stopped it.", "drift", { layer: 2.06 });
export const STEAM = prop("steam", "steam", "Steam, standing off the hot water in the cold air.", "steam", { layer: 4.6, mouseOpacity: 0 });
export const NEST = prop("nest", "penguin nest", "A ring of pebbles, each one carried here in a beak, with one egg in the middle.", "nest");
/** The store pit: a crate that is a hole in the ground */
export const PIT = "/obj/structure/closet/crate/holdfast_pit";
defineType(PIT, "/obj/structure/closet/crate", { name: "store pit", desc: "A pit dug down to the frozen earth, lined with logs, with a plank lid. What goes in stays frozen till it's wanted.", icon: ISEN, iconState: "pit_hatch", anchored: true, density: false, denseWhenOpen: false });
export const LOG_BENCH = "/obj/structure/chair/holdfast_log";
defineType(LOG_BENCH, "/obj/structure/chair", { name: "log bench", desc: "Half a pine log on two rounds, worn smooth where people sit.", icon: ISEN, iconState: "log_bench", itemChair: null, buildstacktype: { $type: "/obj/item/stack/sheet/mineral/wood" }, buildstackamount: 2 });
export const FUR_BED = "/obj/structure/bed/holdfast_fur";
defineType(FUR_BED, "/obj/structure/bed", { name: "sleeping bench", desc: "A bench of packed snow under a hide and a fur. Warmer than it has any right to be.", icon: ISEN, iconState: "fur_bed", buildstacktype: { $type: "/obj/item/stack/sheet/animalhide/generic" }, bolts: false });
export const HIDE_DOOR = "/obj/structure/mineral_door/wood/hide";
defineType(HIDE_DOOR, "/obj/structure/mineral_door/wood", { name: "hide flap", desc: "A bear hide hung in the tunnel mouth. Push through it, and let it fall behind you.", icon: ISEN, iconState: "hide_door", openSound: "sound/effects/rustle1.ogg", closeSound: "sound/effects/rustle2.ogg", sheetType: { $type: "/obj/item/stack/sheet/animalhide/generic" }, sheetAmount: 2 });

defineType("/mob/living/simple_animal/pet/fox/snow", "/mob/living/simple_animal/pet/fox", {
  name: "snow fox",
  desc: "A fox gone white for a winter that never ends. The settlers feed them, and they keep the mice out of the smokehouse.",
  icon: SPACE_MOBS,
  iconState: "snowfox",
  iconLiving: "snowfox",
  iconDead: "snowfox_dead",
  minbodytemp: 0,
  weatherImmunities: ["snow"],
});
export const FOX = "/mob/living/simple_animal/pet/fox/snow";
/** The goats that came down on the dropship, six winters shaggier */
export const GOAT = "/mob/living/simple_animal/hostile/retaliate/goat/isenmark";
defineType(GOAT, "/mob/living/simple_animal/hostile/retaliate/goat", { name: "wool goat", desc: "A goat from the dropship's hold, or its granddaughter, under a coat like a rolled carpet. It gives milk, wool and opinions.", minbodytemp: 0, weatherImmunities: ["snow"] });
export const BEAR = "/mob/living/simple_animal/hostile/bear/snow";

/** A settler's sleeper, as somebody asleep under furs on the bench */
export const sleeper = () => o("/obj/effect/mob_spawn/human/tundra_settler", { budgetGroup: GROUP, icon: ISEN, iconState: "fur_sleeper" });

// ---- drawing ----
/** Rows of a drawing, each filled out to the width of the longest, so a short row is not a mistake */
export function rows(...r: string[]): string[] {
  const w = Math.max(...r.map((s) => [...s].length));
  return r.map((s) => s + ".".repeat(w - [...s].length));
}
export function add(g: PlanetGrid, x: number, y: number, ...objs: Obj[]) {
  for (const ob of objs) typeof ob === "string" ? g.add(x, y, ob) : g.add(x, y, ob.type, ob.vars);
}
const inner = (g: PlanetGrid, x: number, y: number) => x >= 4 && y >= 4 && x <= g.w - 3 && y <= g.h - 3;
/** Whether nothing but what grows stands on a tile */
export const onlyFlora = (g: PlanetGrid, x: number, y: number) => g.objsAt(x, y).every((a) => a.type.startsWith("/obj/structure/flora") || a.type.startsWith(`${P}/drift`));

/** A ragged patch: every tile whose distance from the middle, in radii, bent by noise, is under 1 gets `fn(x, y, d)` */
export function patch(g: PlanetGrid, cx: number, cy: number, rx: number, ry: number, seed: number, fn: (x: number, y: number, d: number) => void, rough = 0.5) {
  for (let y = Math.floor(cy - ry - 2); y <= Math.ceil(cy + ry + 2); y++) {
    for (let x = Math.floor(cx - rx - 2); x <= Math.ceil(cx + rx + 2); x++) {
      if (!inner(g, x, y)) continue;
      const d = Math.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2) + (fbm(x, y, 5, seed) - 0.5) * rough;
      if (d < 1) fn(x, y, d);
    }
  }
}
/** Open ground for something to be built on: rock and trees go, the land's own snow stays as it lies */
export function clearing(g: PlanetGrid, x0: number, y0: number, w: number, h: number, seed: number, margin = 3) {
  patch(g, x0 + (w - 1) / 2, y0 + (h - 1) / 2, w / 2 + margin + 1, h / 2 + margin + 1, seed, (x, y) => {
    const t = g.getTurf(x, y)!;
    if (!onlyFlora(g, x, y)) return;
    g.clearObjs(x, y);
    if (t.startsWith("/turf/closed/mineral")) g.setTurf(x, y, snow);
    g.setArea(x, y, area);
  }, 0.35);
}

/** The points a line through these visits, a step at a time, wandering a little to either side */
export function wander(pts: [number, number][], seed: number, sway = 1.6): [number, number][] {
  const out: [number, number][] = [];
  let travelled = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const [nx, ny] = [-(by - ay) / len, (bx - ax) / len];
    for (let s = 0; s < len; s += 0.5) {
      const t = s / len;
      // No sway at the ends, so the line arrives where it was sent
      const whole = (travelled + s) / 7;
      const ends = Math.min(1, (travelled + s) / 5, i + 2 === pts.length ? (len - s) / 5 : 1);
      const off = (fbm(Math.round(whole * 10), seed % 97, 10, seed) - 0.5) * 2 * sway * ends;
      out.push([ax + (bx - ax) * t + nx * off, ay + (by - ay) * t + ny * off]);
    }
    travelled += len;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A frozen river along a line: ice as wide as asked, and a bank each side with the rock and the trees off it */
export function river(g: PlanetGrid, pts: [number, number][], width: number, seed: number) {
  const line = wander(pts, seed, 1.8);
  const r = width / 2;
  for (const [px, py] of line) {
    for (let y = Math.floor(py - r - 2); y <= Math.ceil(py + r + 2); y++) {
      for (let x = Math.floor(px - r - 2); x <= Math.ceil(px + r + 2); x++) {
        if (!inner(g, x, y)) continue;
        const d = Math.hypot(x - px, y - py);
        const t = g.getTurf(x, y)!;
        if (d <= r) {
          if (isIce(t)) continue;
          g.clearObjs(x, y);
          g.setTurf(x, y, riverIce);
          g.setArea(x, y, area);
        } else if (d <= r + 1.6 && !isIce(t)) {
          g.clearObjs(x, y);
          if (t.startsWith("/turf/closed/mineral") || t === drift) g.setTurf(x, y, d <= r + 0.9 && fbm(x, y, 3, seed + 3) > 0.55 ? scour : snow);
        }
      }
    }
  }
}

/** A track beaten in the snow between places people go. It crosses ice as it finds it, cuts a pass through rock, and
 *  leaves anything built alone. Way poles stand beside it every so often */
export function track(g: PlanetGrid, pts: [number, number][], seed: number, opts: { wide?: boolean; poles?: number; broken?: boolean } = {}) {
  const line = wander(pts, seed, 1.3);
  let last = -99;
  line.forEach(([px, py], i) => {
    const tiles: [number, number][] = [[Math.round(px), Math.round(py)]];
    if (opts.wide) tiles.push([Math.round(px) + 1, Math.round(py)], [Math.round(px), Math.round(py) + 1]);
    for (const [x, y] of tiles) {
      if (!inner(g, x, y)) continue;
      const t = g.getTurf(x, y)!;
      if (!(isLand(t) || t.startsWith("/turf/closed/mineral")) || t === GLACIER) continue;
      if (!onlyFlora(g, x, y)) continue;
      if (opts.broken && fbm(x, y, 6, seed + 9) > 0.56) continue;
      g.clearObjs(x, y);
      g.setTurf(x, y, packed);
    }
    if (opts.poles && i - last >= opts.poles * 2) {
      const [qx, qy] = line[Math.min(line.length - 1, i + 1)];
      const len = Math.hypot(qx - px, qy - py) || 1;
      const side = (Math.floor(i / (opts.poles * 2)) % 2 ? 1 : -1) * 2;
      const [x, y] = [Math.round(px - ((qy - py) / len) * side), Math.round(py + ((qx - px) / len) * side)];
      if (inner(g, x, y) && isSnow(g.getTurf(x, y)!) && onlyFlora(g, x, y)) {
        g.clearObjs(x, y);
        g.add(x, y, WAY_POLE);
        last = i;
      }
    }
  });
}

/** A place for something w by h in a zone where the ground is open: the nearest to a random spot of a few tries */
export function findSpot(g: PlanetGrid, zone: { x0: number; y0: number; x1: number; y1: number }, w: number, h: number, ok: (t: string) => boolean = isSnow): [number, number] | null {
  for (let tries = 0; tries < 80; tries++) {
    const x0 = rand(zone.x0, Math.max(zone.x0, zone.x1 - w));
    const y0 = rand(zone.y0, Math.max(zone.y0, zone.y1 - h));
    let good = true;
    for (let y = y0 - 1; y <= y0 + h && good; y++) for (let x = x0 - 1; x <= x0 + w && good; x++) good = inner(g, x, y) && ok(g.getTurf(x, y)!) && onlyFlora(g, x, y) && g.getArea(x, y) === area;
    if (good) return [x0, y0];
  }
  return null;
}

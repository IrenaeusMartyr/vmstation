// The last of the Dandelion's furnishing (a departure, docs/2026-12-21-frontier.md): Ring Street itself, its lamps, its
// benches and its signs, and the warden of the vault.
import { o } from "../../overmap/drafting";
import { DIRS, dice, type Keel, type Spot } from "./kit";
import { BUNTING, CLOCKLAMP, NOTICE, PAVING, WAY } from "./parts";
import { PEOPLE } from "./people";
import { MID } from "./shell";

export function people(D: Keel) {
  D.put(50, 123, PEOPLE.warden);
  const roll = dice(7);
  /** The street tile at this angle nearest the valley, or the rooms: somewhere to stand a thing out of the way */
  const kerb = (deg: number, near: boolean): Spot | null => {
    const a = (deg / 180) * Math.PI;
    let best: Spot | null = null;
    for (let d = 40; d < 45; d += 0.3) {
      const [c, r] = [Math.round(MID[0] + d * Math.sin(a)), Math.round(MID[1] - d * Math.cos(a))];
      if (!D.turf(c, r)?.startsWith(PAVING) || !DIRS.some(([, dc, dr]) => D.wall(c + dc, r + dr))) continue;
      if (DIRS.some(([, dc, dr]) => D.has(c + dc, r + dr, "/obj/machinery/door/")) || D.busy(c, r)) continue;
      if (near) return [c, r];
      best = [c, r];
    }
    return best;
  };
  const things: string[] = ["/obj/structure/dandelion/skep", "/obj/item/twohanded/required/kirbyplants/random", "/obj/structure/chair/comfy/teal", "/obj/item/twohanded/required/kirbyplants/random", "/obj/structure/chair/comfy/brown", "/obj/structure/closet/crate/bin"];
  for (let i = 0; i < 24; i++) {
    const lamp = kerb(i * 15 + 7.5, true);
    if (lamp) D.put(...lamp, CLOCKLAMP);
  }
  for (let i = 0; i < 48; i++) {
    const at = kerb(i * 7.5 + 3, i % 3 === 0);
    if (!at) continue;
    const t = things[Math.floor(roll() * things.length)];
    const wall = DIRS.find(([, dc, dr]) => D.wall(at[0] + dc, at[1] + dr))!;
    const away = { 1: 2, 2: 1, 4: 8, 8: 4 }[wall[0]]!;
    D.put(...at, t.includes("chair") ? o(t, { dir: away }) : t);
  }
  for (const [deg, sign] of [[8, WAY.valley], [82, WAY.valley], [98, WAY.bow], [172, WAY.valley], [188, WAY.stern], [262, WAY.valley], [278, WAY.bow], [352, WAY.valley], [135, WAY.stern], [225, WAY.stern], [45, WAY.bow], [315, WAY.bow], [160, NOTICE], [200, WAY.boats], [150, WAY.vault]] as [number, string][]) {
    const at = kerb(deg, deg !== 160 && deg !== 200 && deg !== 150);
    if (!at) continue;
    const wall = DIRS.find(([, dc, dr]) => D.wall(at[0] + dc, at[1] + dr))!;
    D.hang(at[0], at[1], wall[0], sign);
  }
  for (let i = 0; i < 30; i++) {
    const at = kerb(i * 12 + 1, false);
    if (at) D.put(...at, BUNTING);
  }
}

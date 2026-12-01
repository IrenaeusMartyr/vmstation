// Medical and security huds. Wear the glasses and you see health bars / job icons / wanted status over
// peoples heads, like the original data huds. Only the wearer gets the icons (sent per player, see Player.buildFrame)
import type { Overlay } from "@vmstation/shared";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { Trait } from "../engine/traits";
import { game } from "./hooks";
import { initial } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { datacore } from "./machinery/consoles";
import { diseasesOf } from "./disease/disease";

/** The original hud_type values */
export enum HudType {
  Security = 2,
  Medical = 4,
}

const ICON = "icons/mob/hud";
const HEALTH_STEPS = [100, 93.75, 87.5, 81.25, 75, 68.75, 62.5, 56.25, 50, 43.75, 37.5, 31.25, 25, 18.75, 12.5, 6.25, 0];
const CRIMINAL: Record<string, string> = { "*Arrest*": "hudwanted", Incarcerated: "hudincarcerated", Paroled: "hudparolled", Discharged: "huddischarged" };

function hudsOf(viewer: Mob): HudType[] {
  // Ghosts see the advanced data huds until they toggle them off (show_data_huds)
  if (viewer instanceof Observer) return viewer.dataHudsOn ? [HudType.Security, HudType.Medical] : [];
  if (!(viewer instanceof Human)) return [];
  const out: HudType[] = [];
  const g = viewer.slots.glasses;
  const t = g ? initial<number>(g.type, "hudType") : undefined;
  if (t === HudType.Medical || t === HudType.Security) out.push(t);
  // HUD implants
  for (const o of viewer.contents) {
    const t2 = (o as { implantHudType?(): number }).implantHudType?.();
    if ((t2 === HudType.Medical || t2 === HudType.Security) && !out.includes(t2)) out.push(t2);
  }
  // Helmets with a built-in data HUD (the flight helmet) add theirs
  for (const h of (viewer.slots.head as { datahuds?: HudType[] } | null)?.datahuds ?? []) if (!out.includes(h)) out.push(h);
  return out;
}

function healthState(m: Living) {
  if (m.stat === Stat.Dead) return "hudhealth-100";
  const pct = (m.health / m.maxHealth) * 100;
  if (pct <= -50) return "hudhealth-85";
  if (pct < 0) return "hudhealth-50";
  return `hudhealth${HEALTH_STEPS.find((s) => pct >= s) ?? 0}`;
}

game.hudOverlays = (viewer: Mob, target: Atom): Overlay[] | null => {
  const types = hudsOf(viewer);
  if (!types.length || !(target instanceof Living) || target === viewer) return null;
  const out: Overlay[] = [];
  if (types.includes(HudType.Medical)) {
    out.push({ icon: ICON, state: healthState(target), layer: 40 });
    const sick = diseasesOf(target).length > 0;
    out.push({ icon: ICON, state: target.stat === Stat.Dead ? "huddead" : sick ? "hudill3" : "hudhealthy", layer: 40.1 });
  }
  if (types.includes(HudType.Security) && target instanceof Human) {
    const card = target.getIdCard();
    const job = card?.assignment ? `hud${card.assignment.toLowerCase().replace(/[^a-z]/g, "")}` : card ? "hudunknown" : "hudno_id";
    out.push({ icon: ICON, state: job, layer: 40 });
    if (target.hasTrait(Trait.Mindshield)) out.push({ icon: ICON, state: "hud_imp_loyal", layer: 40.1 });
    const rec = datacore.find((r) => r.name === target.name);
    if (rec && CRIMINAL[rec.criminal]) out.push({ icon: ICON, state: CRIMINAL[rec.criminal], layer: 40.2 });
  }
  return out;
};

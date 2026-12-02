// explosions. Ported from datums/explosion.dm. devastation / heavy / light / flash ranges like the original.
// The bomb cap lives in the settings (VMSTATION_BOMB_CAP_*). vm/station raised it so a maxcap actually
// takes out a chunk of the station (the issue list said the old one was for losers)
import { logBomber } from "../admin/secrets_logs";
import { world } from "../engine/world";
import type { Turf } from "../engine/turf";
import type { Atom } from "../engine/atom";
import { settings } from "../config";
import { log, LogCategory } from "../log";
import { Living } from "./mobs/living";
import { escapeHtml } from "../engine/atom";
import { ChatType } from "@vmstation/shared";
import { messageAdmins } from "./announce";

export function explosion(epicenter: Atom | null, devastation: number, heavy: number, light: number, flash = 0, adminLog = true, ignorecap = false, flameRange = 0) {
  const center = epicenter?.getTurf();
  if (!center) return;
  const cap = settings.game.bombCap;
  const orig = [devastation, heavy, light] as const;
  const started = performance.now();
  if (!ignorecap) {
    devastation = Math.min(devastation, cap.devastation);
    heavy = Math.min(heavy, cap.heavy);
    light = Math.min(light, cap.light);
    flash = Math.min(flash, cap.flash);
    flameRange = Math.min(flameRange, cap.flash);
  }
  const max = Math.max(devastation, heavy, light, flash, flameRange);
  if (max <= 0) return;
  if (adminLog) {
    log(LogCategory.Game, `explosion (${devastation}, ${heavy}, ${light}, ${flash}) at ${center.area.name} ${center.x},${center.y},${center.z}`);
    logBomber(`Explosion with size (${devastation}, ${heavy}, ${light}, ${flash}) in ${center.area.name} (${center.x},${center.y},${center.z})`);
    for (const a of world.players) if (a.isAdmin()) a.toChat(`<span class='adminnotice'>Explosion with size (${devastation}, ${heavy}, ${light}) in ${escapeHtml(center.area.name)}</span>`, ChatType.Admin);
  }
  // Sounds: close = boom, far = distant rumble
  for (const p of world.players) {
    const t = p.eyeTurf();
    if (!t || t.z !== center.z) continue;
    const d = Math.hypot(t.x - center.x, t.y - center.y);
    if (d <= max + 7) p.sendSound({ file: "sound/effects/explosion1", volume: 100, x: center.x, y: center.y, vary: true });
    else if (d <= max * 3 + 20) p.sendSound({ file: "sound/effects/explosionfar", volume: 60, vary: true });
    if (d <= max + 10) p.sendFx({ kind: "shake", duration: Math.min(1000, 200 + max * 50) });
  }
  const turfs: [Turf, number][] = [];
  for (let x = center.x - max; x <= center.x + max; x++) {
    for (let y = center.y - max; y <= center.y + max; y++) {
      const t = world.turfAt(x, y, center.z);
      if (!t) continue;
      const d = Math.hypot(x - center.x, y - center.y);
      if (d > max) continue;
      turfs.push([t, d]);
    }
  }
  // flash first, everything else after
  for (const [t, d] of turfs) {
    if (d > flash) continue;
    for (const c of t.contents) if (c instanceof Living && world.lineOfSight(t, center)) (c as any).flash?.(1, 60);
  }
  for (const [t, d] of turfs) {
    let sev = 0;
    if (d < devastation) sev = 1;
    else if (d < heavy) sev = 2;
    else if (d < light) sev = 3;
    // flame_range: fire on open ground within reach
    if (d < flameRange && Math.random() < 0.4 && !t.isType("/turf/open/space") && !t.density) world.events.emit("heatSource", t, 1000);
    if (!sev) continue;
    for (const c of [...t.contents]) if (!c.destroyed) c.exAct(sev, epicenter ?? undefined);
    if (!t.destroyed) t.exAct(sev);
  }
  // Doppler arrays listen for this (the original GLOB.doppler_arrays loop)
  world.events.emit("explosionSensed", center, devastation, heavy, light, (performance.now() - started) / 1000, orig[0], orig[1], orig[2]);
}

(world as any).explosion = explosion;

/**
 * empulse(): everything (tiles and their contents) closer than heavyRange takes a heavy pulse, at exactly heavyRange
 * an even chance of heavy or light, and out to lightRange a light one.
 */
export function empulse(epicenter: Atom | null, heavyRange: number, lightRange: number, logIt = false) {
  if (!epicenter) return;
  const t = epicenter.isTurf() ? (epicenter as Turf) : epicenter.loc?.getTurf();
  if (!t) return;
  if (logIt) {
    messageAdmins(`EMP with size (${heavyRange}, ${lightRange}) in area ${escapeHtml(t.area?.name ?? "")} `);
    log(LogCategory.Game, `EMP with size (${heavyRange}, ${lightRange}) in area ${t.area?.name ?? ""} `);
  }
  if (heavyRange > 1) world.spawn("/obj/effect/temp_visual/emp/pulse", t);
  if (heavyRange > lightRange) lightRange = heavyRange;
  for (const n of world.turfsInRange(t, lightRange)) {
    const distance = Math.max(0, Math.max(Math.abs(n.x - t.x), Math.abs(n.y - t.y)));
    for (const T of [n, ...n.contents]) {
      if (T.destroyed) continue;
      if (distance < heavyRange) T.empAct(1);
      else if (distance === heavyRange) T.empAct(Math.random() < 0.5 ? 1 : 2);
      else if (distance <= lightRange) T.empAct(2);
    }
  }
  return true;
}

/** GLOB.DYN_EX_SCALE */
export const DYN_EX_SCALE = 0.5;
/** dyn_explosion(): an explosion sized from a single power value (100 power is a 5/10/20 explosion) */
export function dynExplosion(epicenter: Atom | null, power: number, flashRange: number, adminlog = true, ignorecap = true, flameRange = 0) {
  if (!power) return;
  // round() with one argument rounds down
  const range = Math.floor((2 * power) ** DYN_EX_SCALE);
  explosion(epicenter, Math.floor(range * 0.25), Math.floor(range * 0.5), Math.floor(range), flashRange * range, adminlog, ignorecap, flameRange * range);
}

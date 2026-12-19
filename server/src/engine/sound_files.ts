// The sound files the client can play, so a path whose case differs from the file's ('Glassknock' for
// glassknock.ogg, 'AirHorn' for airhorn.ogg) still plays. BYOND's resource lookup didn't care about case; the web
// server does
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";

let byLower: Map<string, string> | null = null;

function scan(dir: string, rel: string, out: Map<string, string>) {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) scan(path.join(dir, e.name), r, out);
    else if (/\.(ogg|wav|mid)$/i.test(e.name)) out.set(r.replace(/\.(ogg|wav|mid)$/i, "").toLowerCase(), r.replace(/\.(ogg|wav|mid)$/i, ""));
  }
}

function files(): Map<string, string> {
  if (!byLower) {
    byLower = new Map();
    for (const base of ["client/public/assets", "client/dist/assets"]) {
      const dir = path.join(ROOT, base, "sound");
      if (fs.existsSync(dir)) {
        scan(dir, "sound", byLower);
        break;
      }
    }
  }
  return byLower;
}

/** "sound/effects/Glassknock" -> "sound/effects/glassknock", whatever the file on disk is called */
export function soundFile(file: string): string {
  if (!file) return file;
  const bare = file.replace(/\.(ogg|wav|mid)$/i, "");
  return files().get(bare.toLowerCase()) ?? bare;
}

/** fexists() for a sound: the file is there, in any of the formats it's kept in */
export function soundFileExists(file: string): boolean {
  return files().has(file.replace(/\.(ogg|wav|mid)$/i, "").toLowerCase());
}

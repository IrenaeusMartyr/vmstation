// /map-editor/download: the map editor as a zip, which runs on the player's own computer (build/build.sh makes it,
// tools/web-map-editor/server/package.ts). Nothing of the editor runs here.
import type express from "express";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { limitByAddress } from "./rate_limit";

const ZIP = path.join(ROOT, "tools/web-map-editor/dist/vmstation-map-editor.zip");
/** Some 40 MB each: enough for a download that is picked up again a few times */
const DOWNLOADS_A_MINUTE = 20;

/** The download's size, or null when the build hasn't made one */
export function mapEditorBytes(): number | null {
  return fs.statSync(ZIP, { throwIfNoEntry: false })?.size ?? null;
}

export function installMapEditorRoute(app: express.Express) {
  app.get("/map-editor/download", limitByAddress(DOWNLOADS_A_MINUTE, 60_000), (_req, res) => {
    if (mapEditorBytes() === null) return void res.redirect("/map-editor");
    res.download(ZIP);
  });
}

// /map-editor: the page and the files of the map editor, as build/build.sh made them (tools/web-map-editor/server/site.ts).
// It runs in the visitor's browser, which keeps the files; nothing of it runs here.
import express from "express";
import path from "node:path";
import { ROOT } from "../config";

const SITE = path.join(ROOT, "tools/web-map-editor/dist");

export function installMapEditorRoute(app: express.Express) {
  app.get("/map-editor", (_req, res) => {
    res.sendFile(path.join(SITE, "index.html"), { headers: { "Cache-Control": "no-cache" } }, (e) => {
      if (e && !res.headersSent) res.status(503).type("text").send("The map editor isn't on this server at the moment: build/build.sh makes it.");
    });
  });
  app.use("/map-editor", express.static(SITE, {
    index: false,
    redirect: false,
    setHeaders: (res, file) => {
      // The list says which of the others are current. Their addresses have the content's hash in them
      res.setHeader("Cache-Control", file.endsWith("files.json") ? "no-cache" : "public, max-age=31536000, immutable");
      if (!file.endsWith(".json.gz")) return;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Encoding", "gzip");
    },
  }));
}

// /map-editor: the page and the files of the map editor, as build/build.sh made them (tools/web-map-editor/server/site.ts).
// The browser downloads all of it once and opens it from its own storage after that. Nothing of it runs here, and nothing
// is ever sent back: what a visitor saves stays in their browser.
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
      res.setHeader("Cache-Control", /(files\.json|worker\.js)$/.test(file) ? "no-cache" : "public, max-age=31536000, immutable");
      // It opens the page from the browser's storage, and the page's own address is above the worker's
      if (file.endsWith("worker.js")) res.setHeader("Service-Worker-Allowed", "/map-editor");
      if (!file.endsWith(".json.gz")) return;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Encoding", "gzip");
    },
  }));
}

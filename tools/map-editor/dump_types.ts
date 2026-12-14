/**
 * Writes the types the server makes in code (defineType, patchType) that aren't in server/data/types to
 * tools/map-editor/code_types.json, so the map editor knows them too. Run from server/:
 *   npx tsx ../tools/map-editor/dump_types.ts
 * The pipe colour helpers (addTypeFallback) are mirrored in vmmap/model.py instead.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TYPES_DIR = path.join(HERE, "../../server/data/types");
const OUT = path.join(HERE, "code_types.json");

function jsonTypes(dir: string, out: Map<string, string>) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) jsonTypes(p, out);
    else if (e.name.endsWith(".json") && !e.name.startsWith("_")) {
      for (const [t, def] of Object.entries(JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>)) out.set(t, JSON.stringify(def));
    }
  }
}

async function main() {
  const { loadTypetree, allTypes } = await import("../../server/src/engine/typetree");
  await import("../../server/src/game/index");
  loadTypetree();
  const fromJson = new Map<string, string>();
  jsonTypes(TYPES_DIR, fromJson);
  const out: Record<string, unknown> = {};
  for (const [t, def] of allTypes()) {
    const raw = fromJson.get(t);
    if (raw === undefined || raw !== JSON.stringify(def)) out[t] = def;
  }
  fs.writeFileSync(OUT, JSON.stringify(out, (_k, v: unknown) => (typeof v === "function" ? undefined : v)) + "\n");
  console.log(`${Object.keys(out).length} code types -> ${path.relative(process.cwd(), OUT)}`);
  process.exit(0);
}
void main();

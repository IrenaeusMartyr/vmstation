// data/npc_saves: what the station's animals, and its black box, remember from one round to the next
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA } from "../config";
import { log, LogCategory } from "../log";
import { readJson } from "../util/json";

/** Tests get their own folder, so they never touch the real Ian */
export const NPC_SAVES = process.env.VMSTATION_ENV === "testing" ? path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`) : path.join(DATA, "runtime/npc_saves");

/** A save's contents, or null if there isn't one that can be read */
export function readNpcSave(name: string): Record<string, unknown> | null {
  try {
    return (readJson(path.join(NPC_SAVES, `${name}.json`)) as Record<string, unknown> | null) ?? null;
  } catch {
    return null;
  }
}

export function writeNpcSave(name: string, data: unknown) {
  try {
    fs.mkdirSync(NPC_SAVES, { recursive: true });
    fs.writeFileSync(path.join(NPC_SAVES, `${name}.json`), JSON.stringify(data));
  } catch (err) {
    log(LogCategory.Game, `Could not save ${name}: ${(err as Error).message}`);
  }
}

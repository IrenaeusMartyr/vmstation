// config/policy.json: server rules shown for particular roles, keyed by job title, mob or antagonist type, or one
// of the POLICY_* keywords
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../config";
import { warn } from "../log";

const POLICY_FILE = path.join(ROOT, "server/data/original-config/policy.json");

/** POLICY_* (__DEFINES/admin.dm): keywords that aren't a role or a type */
export enum PolicyKeyword {
  /** Shown above the Show Policy window */
  VerbHeader = "policy_verb_header",
  /** Shown to someone polymorphed by the staff of change and the like */
  Polymorph = "polymorph",
}

let policy: Record<string, string> | null = null;

/** config.LoadPolicy(): the parsed policy.json, read once */
function loadPolicy(): Record<string, string> {
  if (policy) return policy;
  policy = {};
  let raw = "";
  try {
    raw = fs.readFileSync(POLICY_FILE, "utf8");
  } catch {
    return policy;
  }
  if (!raw) return policy;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") policy = parsed as Record<string, string>;
  } catch {
    warn("JSON parsing failure for policy.json");
  }
  return policy;
}

/** get_policy() */
export function getPolicy(keyword: string): string | null {
  const p = loadPolicy()[keyword];
  return typeof p === "string" && p ? p : null;
}

// runs the game server for build/dev.sh. restarts it when server/shared code or the .env settings change,
// and when a round ends (exit code 77) like build/run.sh does. client changes are hot reloaded by vite instead
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WATCH = ["server/src", "shared/src"];
/** The settings files at the repository root */
const ENV_FILES = /^\.env(\..+)?$/;

let child = null;
let restartQueued = false;

function start() {
  restartQueued = false;
  child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], { cwd: ROOT, stdio: "inherit" });
  child.on("exit", (code, signal) => {
    child = null;
    if (restartQueued) return start();
    if (code === 77) {
      console.log("== round over, restarting server ==");
      return setTimeout(start, 1000);
    }
    if (signal !== "SIGTERM") console.log(`server exited (${signal ?? `code ${code}`}), waiting for a file change to restart`);
  });
}

let debounce = null;
function changed(file) {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    console.log(`== ${file} changed, restarting server ==`);
    if (child) {
      restartQueued = true;
      child.kill("SIGTERM");
    } else start();
  }, 300);
}

// The .env files sit at the root, so watch the root without recursing and only react to them
fs.watch(ROOT, (_ev, file) => {
  if (file && ENV_FILES.test(String(file)) && !String(file).endsWith(".example")) changed(String(file));
});
for (const dir of WATCH) {
  fs.watch(path.join(ROOT, dir), { recursive: true }, (_ev, file) => {
    if (file && /\.(ts|json)$/.test(file)) changed(path.join(dir, file));
  });
}

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    child?.kill("SIGTERM");
    process.exit(0);
  });
}

start();

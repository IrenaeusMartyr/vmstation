// runs the game server for build/dev.sh. starts it again when a round ends (exit code 77) like build/run.sh does, and
// after a crash once server/shared code or the .env settings change. a change never restarts a running server: that
// would end the round. the client's styles are reloaded by vite as they change, its code when the page is refreshed
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WATCH = ["server/src", "shared/src"];
/** The settings files at the repository root */
const ENV_FILES = /^\.env(\..+)?$/;

let child = null;

function start() {
  child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], { cwd: ROOT, stdio: "inherit" });
  child.on("exit", (code, signal) => {
    child = null;
    if (code === 77) {
      console.log("== round over, restarting server ==");
      return setTimeout(start, 1000);
    }
    if (signal !== "SIGTERM") console.log(`server exited (${signal ?? `code ${code}`}), waiting for a file change to start it again`);
  });
}

/** A running server is left alone: only one that has stopped is started again */
let debounce = null;
function changed(file) {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    if (child) return;
    console.log(`== ${file} changed, starting server ==`);
    start();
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

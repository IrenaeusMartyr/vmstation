// The worker's entry. The server runs from TypeScript through tsx, which a worker doesn't inherit: neither starting a
// .ts file nor `execArgv: ["--import", "tsx"]` works (Node 20.15, tsx 4.23). Registering tsx here, then importing, does.
import { register } from "tsx/esm/api";

register();
await import("./worker.ts");

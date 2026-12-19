// The server console. type `help`. works like a minecraft server console: you get logs scrolling
// by and you can type admin commands at the bottom. ctrl+c (or `stop`) shuts down
import readline from "node:readline";
import net from "node:net";
import fs from "node:fs";
import { world } from "../engine/world";
import { info, warn, log, LogCategory, onLog, recent } from "../log";
import { Master } from "../controllers/master";
import { reloadSettings, settings, RANKS, type AdminRank } from "../config";
import { kickDiscordAccount, playersByUserkey } from "../net/room";
import { escapeHtml } from "../engine/atom";
import { ChatType } from "@vmstation/shared";
import { R_PERMISSIONS, rankNamed } from "../admin/rights";
import { AdminDatum, adminDatums, deadmins, holderOf } from "../admin/holder";
import { SSticker } from "../game/ticker";

export interface ConsoleCommand {
  name: string;
  help: string;
  /** Extra original R_* flags needed when an admin runs this from the in-game Server tab (R_SERVER is always needed) */
  rights?: number;
  run(args: string[]): string | void | Promise<string | void>;
}

const commands = new Map<string, ConsoleCommand>();
export function addConsoleCommand(c: ConsoleCommand) {
  commands.set(c.name, c);
}
export function consoleCommands() {
  return [...commands.values()];
}

/**
 * Runs one console line and returns what it printed. Used by the terminal console and by the
 * in-game Server tab. `rights` is the caller's original R_* flags, undefined for the real terminal
 */
export async function runConsoleLine(line: string, rights?: number): Promise<string> {
  const [cmd, ...args] = line.trim().split(/\s+/);
  if (!cmd) return "";
  const c = commands.get(cmd.toLowerCase());
  if (!c) return `unknown command "${cmd}" (type help for a list)`;
  if (rights !== undefined && c.rights && !(rights & c.rights)) return `you do not have the rights to use ${c.name}`;
  try {
    return (await c.run(args)) ?? "";
  } catch (e) {
    return `command failed: ${(e as Error).message}`;
  }
}

addConsoleCommand({
  name: "help",
  help: "list commands",
  run: () => [...commands.values()].map((c) => `  ${c.name.padEnd(14)} ${c.help}`).join("\n"),
});
addConsoleCommand({
  name: "status",
  help: "server status",
  run: () => {
    const s = world.stats();
    const ss = Master.subsystems.map((x) => `${x.name}:${x.lastCostMs.toFixed(1)}ms`).join(" ");
    const connected = [...world.players].filter((p) => p.connected).length;
    return `round ${SSticker.roundId} (${SSticker.phase}), players ${s.players} (${connected} connected), mobs ${s.mobs}, atoms ${s.atoms}, z-levels ${s.levels}, tick usage ${Master.tickUsage}%\n  ${ss}`;
  },
});
addConsoleCommand({
  name: "who",
  help: "list connected players",
  run: () => [...world.players].map((p) => `  ${p.userkey}${p.rank ? ` [${p.rank}]` : ""} - ${p.mob ? `${p.mob.name} (${p.mob.type})` : "lobby"}${p.connected ? "" : " (disconnected)"}`).join("\n") || "  no players connected",
});
addConsoleCommand({
  name: "say",
  help: "say <message> - broadcast as the server",
  run: (a) => {
    world.broadcast(`<span class='boldannounce'>[SERVER] ${escapeHtml(a.join(" "))}</span>`, ChatType.Admin);
  },
});
addConsoleCommand({
  name: "kick",
  help: "kick <userkey> [reason]",
  run: (a) => {
    const p = playersByUserkey.get(a[0]);
    if (!p?.conn) return "not connected";
    kickDiscordAccount(p.discordId, a.slice(1).join(" ") || "kicked by the server");
    return `kicked ${a[0]}`;
  },
});
addConsoleCommand({
  name: "op",
  rights: R_PERMISSIONS,
  help: "op <userkey> <rank> - give someone a rank until restart (mentor moderator admin developer superadmin gamemaster). put it in VMSTATION_ADMINS in .env.local to keep it",
  run: (a) => {
    const p = playersByUserkey.get(a[0]);
    if (!p) return "no such player";
    const rank = a[1] ?? "admin";
    const R = rankNamed(rank);
    if (!R) return "unknown rank";
    // a temporary admin datum, as the Permissions Panel's temporary changes
    const D = holderOf(p);
    if (D) {
      D.disassociate();
      D.rank = R;
      D.associate(p);
    } else new AdminDatum(R, p.userkey, true);
    if (RANKS.includes(rank as AdminRank)) settings.admins.users[p.discordId] = rank as AdminRank;
    p.toChat(`<span class='adminnotice'>You have been given the rank ${escapeHtml(rank)}.</span>`);
    return `${a[0]} is now ${rank}`;
  },
});
addConsoleCommand({
  name: "deop",
  rights: R_PERMISSIONS,
  help: "deop <userkey>",
  run: (a) => {
    const p = playersByUserkey.get(a[0]);
    if (!p) return "no such player";
    const D = holderOf(p);
    if (D) {
      adminDatums.delete(D.target);
      deadmins.delete(D.target);
      D.disassociate();
    }
    p.rank = null;
    p.holdRank = null;
    delete settings.admins.users[p.discordId];
    return `${a[0]} is no longer an admin`;
  },
});
addConsoleCommand({ name: "reload", help: "reload the .env settings", run: () => { reloadSettings(); return "settings reloaded"; } });
addConsoleCommand({
  name: "stop",
  help: "shut down the server (no restart)",
  run: () => {
    world.broadcast("<span class='boldannounce'>The server is shutting down.</span>");
    for (const p of world.clients()) p.flush();
    setTimeout(() => process.exit(0), 500);
    return "bye";
  },
});

/** Sent after each command's output on the console socket, so the `vmstation` command knows the reply is done */
const REPLY_END = "\u0000";
/** A socket client's first line: replies only, no log lines (`vmstation <command>`) */
const QUIET = "\u0001quiet";
/** A socket client's first line: the backlog and live log lines (`vmstation`) */
const ATTACH = "\u0001attach";
/** Log lines a newly attached console is shown */
const BACKLOG = 100;

/**
 * VMSTATION_CONSOLE_SOCKET: the console on a unix socket, for the systemd service (which has no terminal). The
 * `vmstation` command (build/vmstation.mjs) attaches to it. Only the server's user and group can open it.
 */
function startConsoleSocket(socketPath: string) {
  try {
    fs.unlinkSync(socketPath);
  } catch {
    // no stale socket
  }
  const watching = new Set<net.Socket>();
  onLog((line) => {
    for (const c of watching) c.write(`${line}\n`);
  });
  const server = net.createServer((sock) => {
    sock.setEncoding("utf8");
    let first = true;
    const rl = readline.createInterface({ input: sock });
    const attach = () => {
      watching.add(sock);
      for (const r of recent.slice(-BACKLOG)) sock.write(`[${new Date(r.time).toISOString().slice(11, 19)}] ${r.category}: ${r.msg}\n`);
      sock.write(`connected to ${settings.server.name}. type help for the commands, exit to leave\n${REPLY_END}`);
    };
    rl.on("line", async (line) => {
      if (first) {
        first = false;
        if (line === QUIET) return;
        attach();
        if (line === ATTACH) return;
      }
      if (!line.trim()) return void sock.write(REPLY_END);
      log(LogCategory.Admin, `console: ${line}`);
      const out = await runConsoleLine(line);
      if (!sock.destroyed) sock.write(`${out ? `${out}\n` : ""}${REPLY_END}`);
    });
    const drop = () => watching.delete(sock);
    sock.on("close", drop);
    sock.on("error", drop);
  });
  server.on("error", (e) => warn(`console socket ${socketPath}: ${e.message}`));
  server.listen(socketPath, () => {
    fs.chmodSync(socketPath, 0o660);
    info(`console listening on ${socketPath} (vmstation)`);
  });
}

export function startConsole() {
  const socketPath = process.env.VMSTATION_CONSOLE_SOCKET;
  if (socketPath) startConsoleSocket(socketPath);
  if (!process.stdin.isTTY && (!process.env.VMSTATION_CONSOLE || socketPath)) {
    info("no tty, console commands disabled (set VMSTATION_CONSOLE=1 to force)");
    return;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "> ", completer: (line: string) => {
    const hits = [...commands.keys()].filter((c) => c.startsWith(line));
    return [hits.length ? hits : [...commands.keys()], line];
  } });
  onLog((line) => {
    if (line.includes("SAY:") || line.includes("OOC:") || line.includes("ADMIN") || line.includes("GAME:") || line.includes("ACCESS")) {
      readline.clearLine(process.stdout, 0);
      readline.cursorTo(process.stdout, 0);
      console.log(line);
      rl.prompt(true);
    }
  });
  rl.prompt();
  rl.on("line", async (line) => {
    const out = await runConsoleLine(line);
    if (out) console.log(out);
    rl.prompt();
  });
  rl.on("SIGINT", () => {
    console.log("\nstopping...");
    process.exit(0);
  });
}

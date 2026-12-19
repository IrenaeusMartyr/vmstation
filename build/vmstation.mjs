#!/usr/bin/env node
// The `vmstation` command: the server console for the systemd service, plus shortcuts for the service itself.
//
//   vmstation                 attach to the running server's console (recent log lines, then live; type `help`)
//   vmstation <command...>    run one console command and print what it says (vmstation who, vmstation status)
//   vmstation logs            follow the service's output (journalctl)
//   vmstation start|stop|restart|service-status
//                             the systemd service
//
// The console is a unix socket the server opens when VMSTATION_CONSOLE_SOCKET is set (the service sets it to
// /run/vmstation/console.sock). Only root and the vmstation group can open it.
import net from "node:net";
import readline from "node:readline";
import { spawnSync } from "node:child_process";

const SOCKET = process.env.VMSTATION_CONSOLE_SOCKET || "/run/vmstation/console.sock";
const SERVICE = "vmstation";
const [first, ...rest] = process.argv.slice(2);

/** systemctl/journalctl, with the terminal handed over */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  process.exit(r.status ?? 1);
}

switch (first) {
  case "start":
  case "stop":
  case "restart":
    run("systemctl", [first, SERVICE]);
    break;
  case "service-status":
    run("systemctl", ["status", SERVICE]);
    break;
  case "logs":
    run("journalctl", ["-u", SERVICE, "-f", "-n", "200", ...rest]);
    break;
  case "-h":
  case "--help":
    console.log("usage: vmstation [logs | start | stop | restart | service-status | <console command>]");
    process.exit(0);
    break;
  default:
    attach(first ? [first, ...rest].join(" ") : null);
}

/** What the service sends, with every control character but the line break and the tab taken out: root reads this, and
 *  an escape sequence from a server that was broken into could rewrite what is on the screen */
const printable = (text) => text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");

/** Connects to the console socket: one command and out, or an interactive session */
function attach(oneShot) {
  const sock = net.connect(SOCKET);
  sock.setEncoding("utf8");
  sock.on("error", (e) => {
    const why = e.code === "EACCES" ? "permission denied (run it with sudo, or join the vmstation group)" : e.code === "ENOENT" || e.code === "ECONNREFUSED" ? "the server isn't running (vmstation start)" : e.message;
    console.error(`can't reach the console at ${SOCKET}: ${why}`);
    process.exit(1);
  });
  if (oneShot) {
    // The server marks the end of each command's reply with a NUL
    let buf = "";
    sock.on("connect", () => sock.write(`\u0001quiet\n${oneShot}\n`));
    sock.on("data", (d) => {
      buf += d;
      const end = buf.indexOf("\u0000");
      if (end < 0) return;
      process.stdout.write(printable(buf.slice(0, end)));
      sock.end();
      process.exit(0);
    });
    return;
  }
  sock.on("connect", () => sock.write("\u0001attach\n"));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "vmstation> " });
  sock.on("data", (d) => {
    const text = printable(String(d));
    if (!text) return rl.prompt(true);
    readline.clearLine(process.stdout, 0);
    readline.cursorTo(process.stdout, 0);
    process.stdout.write(text);
    rl.prompt(true);
  });
  sock.on("close", () => {
    console.log("\nconsole closed");
    process.exit(0);
  });
  rl.on("line", (line) => {
    if (line.trim() === "exit" || line.trim() === "quit") return sock.end();
    sock.write(line + "\n");
  });
  rl.on("SIGINT", () => sock.end());
  rl.prompt();
}

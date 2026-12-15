// headless smoke test: dev-logs in, joins the station, latejoins, walks around, talks.
// usage: VMSTATION_URL=http://localhost:13131 npx tsx tools/scripts/testing/smoke-client.ts [name]
import { Client } from "@colyseus/sdk";

const base = process.env.VMSTATION_URL ?? "http://localhost:13131";
const name = process.argv[2] ?? "smokey";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const login = await fetch(`${base}/auth/dev`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
const cookie = login.headers.get("set-cookie")!.split(";")[0];
const { token } = await (await fetch(`${base}/api/token`, { headers: { cookie } })).json();
const client = new Client(base.replace("http", "ws"));
const room = await client.join("station", { token });
const seen: Record<string, number> = {};
let atoms = 0, last: any = null, hud: any = null, chats: string[] = [];
room.onMessage("*", (type, payload: any) => {
  seen[String(type)] = (seen[String(type)] ?? 0) + 1;
  if (type === "frame") {
    atoms += payload.add?.length ?? 0;
    if (payload.eye) last = payload.eye;
  }
  if (type === "hud") hud = payload;
  if (type === "chat") for (const m of payload) chats.push(m.html.replace(/<[^>]+>/g, ""));
});
// wait for the round to start (testing lobby is 5 seconds)
let phase = "lobby";
room.onMessage("lobby", (l: any) => (phase = l.phase));
for (let i = 0; i < 40 && phase !== "playing"; i++) await sleep(500);
room.send("lobby", { action: "join", job: "Assistant" });
await sleep(2000);
console.log("after join: atoms seen", atoms, "eye", last, "hud kind", hud?.kind, "slots", hud?.slots?.filter((s: any) => s.item).map((s: any) => `${s.slot}=${s.item.name}`));
const start = last;
room.send("move", { dir: 1 });
await sleep(1200);
room.send("move", { dir: 0 });
await sleep(300);
console.log("moved from", start, "to", last);
room.send("say", { text: "hello station", mode: "say" });
room.send("say", { text: "ooc test", mode: "ooc" });
room.send("say", { text: ";radio check", mode: "say" });
room.send("say", { text: "*scream", mode: "say" });
await sleep(800);
console.log("messages:", seen);
console.log("chat:", chats.slice(-8));
await room.leave();
process.exit(0);

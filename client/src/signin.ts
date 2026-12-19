// The sign in page. discord only (plus a dev login on testing servers).
// Shows your ban if you're banned, links to the wiki and source code
import "./styles/base.css";
import "./styles/ui-themes.css";
import "./styles/signin.css";
import type { ServerScheduleInfo } from "@vmstation/shared";
import { h, clear } from "./ui/dom";
import { scheduleBox } from "./ui/schedule";
import { titleCanvas } from "./ui/title_screen";

interface Me {
  signedIn: boolean;
  name?: string;
  userkey?: string;
  avatar?: string | null;
  /** The admin rank, which lets them in while the server is closed */
  rank?: string | null;
  devLogin?: boolean;
  discord?: boolean;
  ban?: { reason: string; expires: number; admin: string; bannedAt: number; kind: string } | null;
}

async function main() {
  const root = document.getElementById("signin")!;
  const [me, cfg] = await Promise.all([
    fetch("/api/me").then((r) => r.json() as Promise<Me>),
    fetch("/api/config").then((r) => r.json()),
  ]);
  document.title = `${cfg.tabTitle} - Sign in`;
  const params = new URLSearchParams(location.search);
  // The server sends a code, never the wording: a link can't make this page say whatever it likes
  const errors: Record<string, string> = {
    state: "Login failed (bad state). Try again.",
    discord: "Discord said no. Try again in a moment.",
    guild: cfg.guildInvite ? "Only members of our Discord server can play here. Join it with the invite link below, then sign in again." : "Only members of our Discord server can play here.",
    role: "You need the required role in our Discord server to play here.",
    age: "Your Discord account is too new to play here. Try again when it is older.",
    database: "The server can't reach its records right now. Try again in a moment.",
  };
  const code = params.get("error");
  const error = code ? errors[code] ?? "Sign-in failed. Try again." : null;
  clear(root);
  const p = (...c: (Node | string)[]) => h("p", null, ...c);
  const box = h("div", { class: "win-body" },
    h("div", { class: "subtitle" }, "Welcome to /vm/station!"),
    h("div", { class: "players" }, `${cfg.players} / ${cfg.maxPlayers} players online`),
    error ? h("div", { class: "error" }, error) : null,
  );
  // The server schedule: when it's open, with a countdown to closing or the next opening
  const schedule = cfg.schedule as ServerScheduleInfo | undefined;
  const closed = !!schedule && !schedule.open;
  if (schedule?.enabled) box.append(h("div", { class: "signin-schedule" }, scheduleBox(schedule, () => location.reload())));
  // Only the members of the server's Discord can play: say so, with its invite link
  if (cfg.guildOnly && !(me.signedIn && me.ban)) {
    box.append(h("div", { class: "guild" },
      h("div", null, "This server is for members of our Discord server."),
      cfg.guildInvite ? h("a", { class: "link", href: cfg.guildInvite, target: "_blank", rel: "noopener" }, "Join our Discord server") : null,
    ));
  }
  if (me.signedIn && me.ban) {
    const b = me.ban;
    box.append(
      h("div", { class: "ban" },
        h("h2", null, b.kind === "cluwne" ? "You have been CLUWNE BANNED" : "You are banned"),
        h("div", null, h("b", null, "Reason: "), b.reason),
        h("div", null, h("b", null, "Banned by: "), b.admin),
        h("div", null, h("b", null, "Banned on: "), new Date(b.bannedAt).toLocaleString()),
        h("div", null, h("b", null, "Expires: "), b.expires ? expiryCountdown(b.expires) : "Never. This is permanent."),
        b.kind === "cluwne" ? h("div", { class: "honk" }, "You can still play... as a cluwne. HONK.") : h("div", null, "You can appeal on the forums/discord."),
      ),
    );
    if (b.kind === "cluwne") box.append(p(playLink("Accept your fate")));
  } else if (me.signedIn) {
    box.append(
      h("div", { class: "who" }, me.avatar ? h("img", { src: me.avatar, class: "avatar" }) : null, `Signed in as ${me.name} (${me.userkey})`),
      p(closed && !me.rank ? h("span", { class: "linkOff" }, "Closed") : playLink(closed ? "Play Game (admins only)" : "Play Game")),
      p(h("button", { onclick: async () => { await fetch("/auth/logout", { method: "POST" }); location.reload(); } }, "Sign Out")),
    );
  } else {
    if (cfg.discord) box.append(p(h("a", { class: "link", href: "/auth/discord" }, "Sign in with Discord")));
    else box.append(h("div", { class: "notice" }, "Discord login isn't configured on this server yet (VMSTATION_DISCORD_CLIENT_ID and VMSTATION_DISCORD_CLIENT_SECRET in .env.local)."));
    if (me.devLogin) {
      const input = h("input", { placeholder: "test name", maxlength: "30" }) as HTMLInputElement;
      const go = async () => {
        const r = await fetch("/auth/dev", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: input.value || "tester" }) });
        if (r.ok) location.reload();
      };
      input.addEventListener("keydown", (e) => e.key === "Enter" && go());
      box.append(h("div", { class: "devlogin" }, h("div", { class: "label" }, "Testing server: dev login"), input, h("button", { onclick: go }, "Go")));
    }
  }
  const out = (text: string, href: string) => h("a", { class: "link", href, target: "_blank", rel: "noopener" }, text);
  box.append(
    h("hr"),
    h("div", { class: "links" },
      out("Wiki", cfg.links.wiki),
      out("Rules", cfg.links.rules),
      out("Map Editor", "/map-editor"),
      out("Source Code", cfg.links.sourceCode),
      out("Report a Bug", cfg.links.bugReport),
      cfg.links.discord ? out("Discord", cfg.links.discord) : null,
    ),
    cfg.links.xmr ? donations(cfg.links.xmr) : "",
    h("div", { class: "license" }, "AGPLv3. Art & sounds CC BY-SA 3.0 from /tg/station and friends."),
  );
  root.append(
    titleCanvas({ class: "title-screen" }),
    h("main", { class: "win theme-browser signin-window" }, h("h1", { class: "win-title" }, cfg.serverName), box),
  );
}

/** Opens the game in a tab of its own, and leaves this page as it is */
const playLink = (text: string) => h("a", { class: "link linkOn", href: "/game", target: "_blank", rel: "noopener" }, text);

/** The server's Monero wallet: a link that opens the visitor's own wallet, and the address to copy */
function donations(address: string) {
  const copy = h("button", { onclick: async () => {
    await navigator.clipboard.writeText(address);
    copy.textContent = "Copied";
  } }, "Copy");
  return h("div", { class: "donations" },
    h("a", { class: "link", href: `monero:${address}` }, "Donate XMR"), copy,
    h("code", null, address),
  );
}

/** What's left of a ban: days, hours, minutes and seconds */
function timeLeft(t: number) {
  const ms = t - Date.now();
  if (ms <= 0) return "expired. Reload the page to play";
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const hrs = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  return `${d ? `${d}d ` : ""}${d || hrs ? `${hrs}h ` : ""}${m}m ${sec}s left`;
}

/** The expiry date and a countdown that ticks every second until the ban runs out */
function expiryCountdown(t: number) {
  const left = h("span", null, timeLeft(t));
  const timer = setInterval(() => {
    left.textContent = timeLeft(t);
    if (t <= Date.now()) clearInterval(timer);
  }, 1000);
  return h("span", null, `${new Date(t).toLocaleString()} (`, left, ")");
}

void main();

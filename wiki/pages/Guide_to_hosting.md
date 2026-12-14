# Guide to hosting

{{note|This page is for people running their own /vm/station server. The full details are in the repository's README and in the comments of `.env`.}}

/vm/station runs like a minecraft server: one Node.js program that serves the website, the game and this wiki. Players only need a browser.

## What you need
* **Node.js 20** or newer.
* **MariaDB** if you want a database. Without one, bans, playtime and polls are kept in a json file and preferences in json files, and everything else still works.
* **Python 3** only for the [[Guide to mapping|map editor]] and the conversion scripts.

## Running it
* `build/install.sh`: npm install
* `build/build.sh`: build the client, typecheck the server
* `build/run.sh`: run the server
Logs scroll by and you type console commands: `help`, `who`, `start`, `ban`, `op <userkey> <rank>`, `announce`, `reboot`, `stop`. When a round ends the server exits and `run.sh` boots it straight back up for the next round.

## Running it as a service (Linux)
* `sudo build/install-service.sh`: installs to /opt/vmstation and starts the vmstation service
* `sudo vmstation`: the server console: recent logs, then live ones, and any console command
* `sudo vmstation who`: run one console command
* `sudo vmstation logs`: follow the service's output
* `sudo vmstation restart`: also start, stop and service-status
The installer copies the checkout to `/opt/vmstation` with your `.env` and `.env.local`, makes a `vmstation` system user and starts the service. Run it again from an updated checkout to update; the logs and the runtime data are kept. Join the `vmstation` group to use the console without sudo. Everything typed at the console goes to the admin log.

## Settings
Settings are `.env` files at the top of the repository: `.env` lists every setting with what it does, and `.env.local` (never committed) holds your secrets and overrides.
* **The quick way**: `python3 tools/setup_env.py` asks you questions and writes `.env.local` for you.
* **Discord sign-in**: make an application on Discord's developer site, add `<your address>/auth/discord/callback` as a redirect, and set `VMSTATION_DISCORD_CLIENT_ID` and `VMSTATION_DISCORD_CLIENT_SECRET`.
* **Members only**: `VMSTATION_DISCORD_GUILD` (your Discord server's id) lets only its members play. `VMSTATION_DISCORD_GUILD_INVITE` puts its invite link on the sign-in page, and `VMSTATION_DISCORD_GUILD_ROLE` (a role's id) must also be held. Members are checked when they sign in and again every day.
* **[[Administrators|Admins]]**: `VMSTATION_ADMINS` lists `name:rank` pairs (Discord usernames or ids). Each rank's rights are the original admin_ranks.txt flags.
* **The database**: `build/setup-db.sh` makes the database and its user and imports the schema; then set `VMSTATION_DB_ENABLED=true`. To update an older database, import `server/database/schema.sql` again. It only adds and renames columns.
* **Behind Cloudflare** or another reverse proxy, set `VMSTATION_PUBLIC_URL` to your https address and `VMSTATION_TRUST_PROXY` to `cloudflare` or `proxy`, so players' addresses come from the proxy and bans by address still work.
* **Links**: the wiki, rules, source code, bug report and Discord buttons are the `VMSTATION_LINK_*` settings.

## DNS records
The whole game (the site, the sign-in, the wiki and the game's WebSocket) is one web address on one port, so a domain needs very little. Say your domain is *example.org* and the game should be at *ss13.example.org*.

**With Cloudflare in front (recommended, it soaks up DDoS attacks):**
| Type | Name | Content | Proxy |
|---|---|---|---|
| CNAME | ss13 | your tunnel's address (*your-tunnel-id.cfargotunnel.com*), which `cloudflared tunnel route dns` makes for you | Proxied (orange cloud) |
| A | ss13 | your server's IPv4 address, if you run nginx or Caddy instead of a tunnel | Proxied (orange cloud) |
| AAAA | ss13 | your server's IPv6 address, if it has one and you use nginx or Caddy | Proxied (orange cloud) |
* Use either the tunnel's CNAME **or** the A/AAAA records, not both.
* Set SSL/TLS to **Full (strict)**. Cloudflare proxies WebSockets on port 443 by itself.
* **Never** add an unproxied (grey cloud) record that points at the same server, not even for mail or SSH under another name: anyone can look it up and attack the server around Cloudflare.
* Then set `VMSTATION_PUBLIC_URL=https://ss13.example.org`, `VMSTATION_TRUST_PROXY=cloudflare`, and the Discord redirect to `https://ss13.example.org/auth/discord/callback`.

**Without Cloudflare:**
| Type | Name | Content |
|---|---|---|
| A | ss13 | your server's IPv4 address |
| AAAA | ss13 | your server's IPv6 address (optional) |
* Put a reverse proxy that does HTTPS in front of the game (Caddy gets a certificate on its own; nginx with certbot works too), forwarding to the game's port, with WebSocket upgrades allowed. Set `VMSTATION_TRUST_PROXY=proxy`.
* Or, for a quick test, open the game's port (`VMSTATION_PORT`, 3000 by default) and play at *http://ss13.example.org:3000*. Discord sign-in needs that exact address as its redirect.

You don't need SRV, MX or TXT records: browsers connect straight to the address. A Discord server invite, the wiki and the rest are links, not DNS.

## Opening hours
The server can keep opening hours. An admin with server rights opens **Server Schedule** in the Server tab, ticks *Use the schedule*, and adds the opening times: a day, when it opens and when it closes, in their own time zone (the browser's). A closing time at or before the opening time is the next day, so Friday 22:00 to 02:00 runs past midnight. Untick it and the server is open around the clock again. The schedule is kept in `server/data/runtime/ServerSchedule.json` and survives restarts.
* **When closed**, only admins can connect, and no round starts. The sign-in page shows the next opening times, in each player's own time zone, with a countdown; the Play button comes back when it opens. Admins can still start a round by hand.
* **At closing time**, a round still going gets the emergency shuttle, and it can't be recalled. If the shuttle can't come, the station's self-destruct is armed for 15 minutes and can't be disarmed. Players already in the round can still reconnect until it ends.
* **Notices**: players are told when the server closes as they join the lobby, that a round is the last when closing is under two hours away, and again 60, 30, 15, 5 and 1 minutes before.

## Players and bans
A player's **userkey** (what logs, notes and admin tools call them) comes from their Discord username the first time they sign in, and stays with their Discord account. Bans and kicks follow the **Discord account**: a new username doesn't get around a ban, and a kick drops every window they have open. A banned player who signs in sees the ban's reason, who placed it and the time left, counting down. See [[Bans]].

[[Category:Guides]]

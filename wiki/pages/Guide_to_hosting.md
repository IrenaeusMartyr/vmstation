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
* **Discord sign-in**: make an application on Discord's developer site, add `<your address>/auth/discord/callback` as a redirect, and set `VMSTATION_DISCORD_CLIENT_ID` and `VMSTATION_DISCORD_CLIENT_SECRET`.
* **[[Administrators|Admins]]**: `VMSTATION_ADMINS` lists `name:rank` pairs (Discord usernames or ids). Each rank's rights are the original admin_ranks.txt flags.
* **The database**: `build/setup-db.sh` makes the database and its user and imports the schema; then set `VMSTATION_DB_ENABLED=true`. To update an older database, import `server/database/schema.sql` again. It only adds and renames columns.
* **Behind Cloudflare** or another reverse proxy, set `VMSTATION_PUBLIC_URL` to your https address and `VMSTATION_TRUST_PROXY` to `cloudflare` or `proxy`, so players' addresses come from the proxy and bans by address still work.
* **Links**: the wiki, rules, source code, bug report and Discord buttons are the `VMSTATION_LINK_*` settings.

## Players and bans
A player's **userkey** (what logs, notes and admin tools call them) comes from their Discord username the first time they sign in, and stays with their Discord account. Bans and kicks follow the **Discord account**: a new username doesn't get around a ban, and a kick drops every window they have open. A banned player who signs in sees the ban's reason, who placed it and the time left, counting down. See [[Bans]].

[[Category:Guides]]

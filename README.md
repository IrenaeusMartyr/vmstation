# /vm/station

Space Station 13 ported to the browser using AI tooling. A port of [/vm/station](https://github.com/sperky7933/vmstation)
(a 2019 /tg/station fork) to TypeScript. **Colyseus** engine running the server, **Phaser + Vite** in the frontend on the browser.
Go to the website to play:

```
www.vmstation.net/signin       sign in (discord)
www.vmstation.net/game         the game
www.vmstation.net/wiki         the wiki
www.vmstation.net/map-editor   the map editor
www.vmstation.net/admin        secret admin panel

```

Chromium based browsers recommended. Firefox may or may not work.

## Game Philosophy

This server is old school Space Station 13, emulating SS13 gameplay to the best of its ability on a new engine. Old school gameplay with no modern quality of life features or abilities, besides those for administration, map editing, and other things that won't affect gameplay. The point of this codebase is to have a simple way to play SS13 fully on the browser.

Due to this, the Wiki, website, etc... are actually integrated into the game service itself and don't run off a separate service. The only exception is the database and engine (Colyseus) because that's just crazy to do yourself. 

Yes, it is true that on a new engine you can do many things that BYOND cannot do. I don't care. I did this because working on DreamMaker is a pain and I like Linux. You can't play BYOND SS13 on Linux, and BYOND SS13 sucks. SS14 is not a faithful port of the game, either.

Easy to set up, no complicated dev-ops type of pipelines or anything. Classic SS13 gameplay, community, and conservative and slow feature development. Everything should run on Shellscript and basic systemd Linux services to run the server. Update server through Shellscript. Probably bad idea but you can spin a new server in minutes anyways.

Please feel free to fork and make your own server using this as a base. I would highly appreciate and respect that.

This game will always be committed to AGPLv3 copyleft, privacy, simplicity, Linux support and FUN. We absolutely hate buzzkills and will never ever stop a player from having fun on this game. That means no bombcaps.

Thanks to /tg/station for all the work they did.

# AI Slop Explanations For How Things Work

* **Want your own server?** The [installation wizard](#setting-up-a-server-debian-13) turns a new Debian machine into a
  running server for you.
* **Want to learn the game, or work on it?** The [wiki](#the-wiki) has guides to playing, hosting, mapping, spriting and
  the code. It comes with the game, at `/wiki`.
* **Want to make maps?** The [map editor](#the-map-editor) runs in your browser, at `/map-editor`.

## Layout

| folder | what |
|---|---|
| `client/` | Vite + Phaser 3 game client. map rendering, hud, chat, stat panel, in-game windows |
| `server/` | Colyseus game server. the engine (`src/engine`), the game (`src/game`), admin tools, database |
| `server/database/schema.sql` | MariaDB schema to import |
| `server/data/` | converted maps (json), the typetree (every DM type + var defaults), strings |
| `shared/` | the network protocol + constants both sides use |
| `.env` | the settings (+ `.env.testing`, `.env.local` overrides) |
| `build/` | shell scripts: build, run, dev, test, setup-db, map-editor, mapedit, uninstall |
| `build/install/` | what sets a server up and keeps it up to date: the installation wizard, update-server, install, install-service |
| `tools/scripts/port-scripts/` | the scripts that converted the DM codebase (dmi/dmm/dm -> png/json) |
| `tools/web-map-editor/` | map editor for the json maps, in the browser (`build/map-editor.sh`, and `/map-editor` on the website) |
| `tools/map-editor/` | python/tkinter map editor for the json maps (`build/mapedit.sh <map.json>`) |
| `tools/setup_env.py` | the questionnaire that writes your `.env.local` |
| `tools/scripts/wiki/` | the importer that pulled the 2019 /tg/station wiki pages from the Internet Archive |
| `docs/` | PORT-LEDGER.md (what got ported), featurefix-ledger.md (fixes and features since the port) and CHANGELOG.md (shown to players) |
| `wiki/` | the wiki (served at /wiki). `tg2019/` = the pages: the 2019 /tg/ wiki's (CC BY-SA), kept up to date, and ours, `build.sh` builds it into `wiki/dist` |

## Running it

You need Node.js 26 (the current LTS) or newer. MariaDB is optional (see Settings), and Python 3 only for the settings questionnaire, the
tkinter map editor and the conversion scripts.

```bash
build/install/install.sh          # npm install
build/build.sh            # build the client, the wiki and the website's map editor, typecheck the server
build/run.sh              # run the server. type `help` for console commands
```

The server runs like a minecraft server: logs scroll by and you type admin commands
(`who`, `start`, `ban`, `op <userkey> <rank>`, `announce`, `reboot`, `stop`...). When a round ends the
server exits with code 77 and `run.sh` boots it straight back up for the next round.

`build/run.sh` is the real thing: it needs a session secret in `.env.local` (`python3 tools/setup_env.py` writes one) and
Discord sign-in, refuses the dev login, and wants https in front of it for anyone not on the machine itself.

`build/dev.sh` runs everything on http://localhost:13131 using the testing config: client changes hot reload, server changes need a restart
(dev login enabled, the usual three minute lobby, which only counts down while somebody is in it; set VMSTATION_LOBBY_SECONDS to change it, or use Start Now). It answers on this machine only: everyone who signs in to it
is a gamemaster.

## Tests

```bash
build/test.sh                                   # every server test (slow: each one boots the game)
cd server && VMSTATION_ENV=testing npx tsx --test --test-force-exit test/featurefix.test.ts   # one of them
```

Tests use `.env.testing`. They live in `server/test/`, one file per system, and boot the real game on a small map.

## Setting up a server (Debian 13)

The installation wizard does all of it. On a new machine, as root:

```bash
wget https://raw.githubusercontent.com/IrenaeusMartyr/vmstation/main/build/install/installation-wizard.sh
bash installation-wizard.sh
```

The wizard updates Debian and turns on its daily updates, adds swap if there is none, makes a `vmserver` account with
sudo, closes the firewall to all but SSH and the website, installs Node.js and MariaDB, downloads the game's newest
build, asks for the settings, shows the DNS records (and can make them at Cloudflare), gets the Let's Encrypt certificate and
runs the game as a service behind nginx. Every step can be left out, and run again later:

```bash
sudo ~vmserver/vmstation/build/install/installation-wizard.sh          # choose the steps
sudo ~vmserver/vmstation/build/install/installation-wizard.sh --deps   # update Debian's packages, Node.js and the npm packages
```

To update the game, with people on it or not:

```bash
sudo ~vmserver/vmstation/build/install/update-server.sh            # install the newest version when the round ends
sudo ~vmserver/vmstation/build/install/update-server.sh --now      # install it at once, which ends the round
sudo ~vmserver/vmstation/build/install/update-server.sh --cancel   # call off an update that is waiting
```

It downloads the newest build of `VMSTATION_BUILD_BRANCH` from the GitHub repository `VMSTATION_GIT_REPO` (`.env`, or
`.env.local`), beside the running version. Then it tells the players through the console (`vmstation announceupdate`) and waits in
the background, so the window can be closed. The update goes in when the round ends, in the lobby, or when nobody has
been on for five minutes. If the new version doesn't start, the one before it is put back. The machine itself is never
restarted.

The builds come from the repository's pipeline, `.github/workflows/build.yml`. For every push to `main` and
`featurefix` it runs `build/build.sh`, packs the result with `build/package.sh`, and publishes it as the release
`build-<branch>`, which is what the wizard and `update-server.sh` download (and as the run's artifact). Nothing is
built on the server: it only installs the packages the game runs with. The repository has to be public for a server to
download its builds.

To take the game off the machine again:

```bash
sudo ~vmserver/vmstation/build/uninstall.sh               # says what it found, asks, and keeps a backup in /root
sudo ~vmserver/vmstation/build/uninstall.sh --no-backup
```

It deletes the game, its service and settings, the website and its certificate, the database and the download. Node.js,
nginx, certbot and MariaDB, the swap space and the `vmserver` account are kept unless you say otherwise.

## Running it as a service (Linux)

On a machine you set up yourself, or that isn't Debian:


```bash
sudo build/install/install-service.sh   # installs to /opt/vmstation and starts the vmstation systemd service
sudo vmstation                  # the server console: recent logs, then live, and every console command
sudo vmstation who              # one console command
sudo vmstation logs             # follow the service's output
sudo vmstation restart          # also start, stop, service-status
```

The installer copies `.env` (and `.env.local`) to `/opt/vmstation`; edit them there and restart. Run it again from
an updated checkout to update; logs and runtime data are kept. Join the `vmstation` group to use the console
without sudo. Behind Cloudflare or another reverse proxy, set `VMSTATION_PUBLIC_URL` to the https address and
`VMSTATION_TRUST_PROXY` (`cloudflare` or `proxy`) so players' addresses come from the proxy's header.
With `proxy`, the proxy must write the header itself, so a player can't send their own: in nginx
`proxy_set_header X-Real-IP $remote_addr;`, in Caddy `header_up X-Real-IP {remote_host}` inside `reverse_proxy`.
The header is only believed from this machine; a proxy on another machine goes in `VMSTATION_TRUSTED_PROXIES`.
The server warns in its log when X-Real-IP and X-Forwarded-For disagree.

## Settings

Settings are Node-style `.env` files at the repository root, loaded in this order (later wins):
`.env` (the base, every setting is listed there with what it does), `.env.<environment>`
(`VMSTATION_ENV=testing` loads `.env.testing`), then `.env.local`. Real environment variables beat all of them.
`.env.local` is gitignored, put your secrets there. The quickest way to make it is the questionnaire:

```bash
python3 tools/setup_env.py   # asks for the server, Discord, VPN detection, admins, database, old rounds and links; writes .env.local
```

It keeps an existing `.env.local`'s values as the defaults (and the old file as `.env.local.bak`), generates the
session secret and comms key, and writes only what differs from `.env`. Or copy `.env.local.example` and edit it.

* **Discord login:** make an application at https://discord.com/developers, add the redirect
  `<VMSTATION_PUBLIC_URL>/auth/discord/callback`, and set `VMSTATION_DISCORD_CLIENT_ID` and `VMSTATION_DISCORD_CLIENT_SECRET`.
* **Only your Discord server's members:** `VMSTATION_DISCORD_GUILD` (the server's id) lets only its members sign in
  and play; `VMSTATION_DISCORD_GUILD_INVITE` shows its invite link on the sign-in page, and `VMSTATION_DISCORD_GUILD_ROLE`
  (a role id) must also be held. Membership is checked at sign-in and again once a day.
* **VPN detection:** with an email address in `VMSTATION_IPINTEL_EMAIL`, the admins are told when somebody connects over
  what is likely a proxy or a VPN. Nobody is turned away. It asks getipintel.net, which gets that email and the IP
  address of everybody who connects, so tell your players. `VMSTATION_IPINTEL_RATING_BAD` is how sure it must be (0.9),
  `VMSTATION_IPINTEL_SAVE_GOOD` and `VMSTATION_IPINTEL_SAVE_BAD` for how many hours an answer is kept, and
  `VMSTATION_IPINTEL_DOMAIN` the service's host, for those who pay it for more than 500 answers a day. The installation
  wizard and `tools/setup_env.py` ask for all of them.
* **Second accounts:** the admins are told when an account shares its browser or address with another. The players hear
  of it too, without names, unless `VMSTATION_ANNOUNCE_ALTS=false`.
* **Whitelist:** with Discord ids or userkeys in `VMSTATION_WHITELIST`, only they and the admins can connect.
* **Session secret:** `VMSTATION_SESSION_SECRET` signs every session and has no default. Production refuses to
  start without a random one of 32 characters or more (`openssl rand -hex 32`; `tools/setup_env.py` writes one).
* **Admins:** `VMSTATION_ADMINS` is a list of `id:rank` pairs, where the id is a Discord user id (an exact Discord
  username also works, but usernames can change hands), with the ranks
  `mentor`, `moderator`, `admin`, `developer`, `superadmin`, `gamemaster`. It ships empty.
  `DEBUG` is full trust: its verbs can call any function in the server.
  `VMSTATION_RANK_<RANK>` sets the rights of each rank with the original admin_ranks.txt flags
  (ADMIN BAN FUN SERVER DEBUG ..., `-FLAG` to exclude one and `*FLAG` for what the rank may edit in the
  Permissions Panel). Only superadmin and gamemaster have SERVER, which grants the
  in-game Server tab (the console commands, in game). Ranks without AUTOADMIN start deadminned (Readmin to take it).
  The Permissions Panel makes temporary changes, or permanent ones in the `admin` and `admin_ranks` tables, which
  are loaded too when `VMSTATION_ADMIN_LEGACY_SYSTEM=false`.
* **Web admin panel:** admins (above mentor) can open `/admin` (signed in) to administrate from outside the game:
  players, tickets, past rounds' logs, bans and every admin tool on a page of its own, with a map to open when one is
  needed. Nothing of it is in the round, and it can be open beside the game.
* **Players:** a player's userkey comes from their Discord username at first sign-in and stays with their Discord
  account. Bans and kicks follow the Discord account, not the key.
* **Database:** MariaDB. `build/setup-db.sh` creates the db + user and imports the schema,
  then set `VMSTATION_DB_ENABLED=true`. To bring an existing database up to date, import `server/database/schema.sql`
  again: it only adds tables and columns and renames some (revision 1.3 renamed every `ckey` column to `userkey`, 1.4 added
  the table of VPN answers). The installation wizard and `update-server.sh` do that themselves. With the database off the game still runs (bans, playtime and
  polls go to `server/data/runtime/memory-db.json`, prefs to json files). With it on, the server waits a minute for it at
  boot and then exits for the service to start it again; it never runs on the files in its place, and nobody signs in
  or joins while the database doesn't answer.
* **Old rounds:** nothing is deleted unless you ask for it. `VMSTATION_DB_RETENTION_DAYS` and `VMSTATION_DB_RETENTION_ROUNDS`
  say how many days, or how many of the newest rounds, to keep the log folders and the database's records for (rounds,
  deaths, statistics, population, connections). With both, whatever is past either goes. Bans, notes, characters,
  playtime, polls, the library and the admin log are always kept.
* **Links:** wiki, rules, source code and the bug report url are the `VMSTATION_LINK_*` settings. A donation address goes in `VMSTATION_XMR_WALLET`.
* **Game:** the bomb cap, poll playtime minimum, random events, the away mission list and how long the
  gateway takes to warm up are in the game section of `.env`. So are `VMSTATION_SECOND_CLICK_LIMIT` (15) and
  `VMSTATION_MINUTE_CLICK_LIMIT` (400): clicks past them are ignored, except an admin's, and 0 is no limit.

## The map editor

There are two ways to get it. Neither changes the game that is running, or its maps:

* **On the website**, at `/map-editor` (linked from the sign-in page). The browser downloads all of it, with every map,
  sprite and type (some 40 MB), and opens it from its own storage after that, without the website. What you save stays
  in the browser too: File > *Download to this computer* gives you the map's file.
* **From the source code**, `build/map-editor.sh` opens it on the maps in `server/data/maps` and saves to a folder of its
  own. To put a map in the game, copy it over, or start the editor with `--in-place` to save over the game's maps.

`build/build.sh` makes the website's (`build/map-editor.sh --site` makes only that). `tools/web-map-editor/README.md`
has its tools and keys, and the wiki's Guide to mapping the rest.

## The wiki

The wiki is served at `/wiki` and built by `build/build.sh` (`wiki/build.sh` builds only that). It
looks like the 2019 /tg/station wiki because most of it *is* the 2019 /tg/station wiki:
`tools/scripts/wiki/import_tgwiki.py` pulled the pages from the Internet Archive into `wiki/tg2019/`.
Those pages are kept up to date with the game by editing them in place, in their own style, and pages written
for /vm/station since sit beside them in `wiki/tg2019/pages/` (see the wiki's Guide to contributing to the wiki).
Tables of chems, supply packs and research nodes are generated from the game data
(`<!-- generated: reactions|medicine -->` etc). Images that weren't downloaded
yet load from the archive; `import_tgwiki.py --images` downloads them.

## License

Code is **AGPLv3** (see `LICENSE`), like the original. Code from before /tg/station's 2014
relicense was GPLv3 (`docs/GPLv3.txt`). Icons and sounds are **CC BY-SA 3.0** from /tg/station and
friends unless noted otherwise, and they keep that license - they are NOT relicensed under the AGPL.
See `docs/LICENSES.md` for the full list of third party licenses and attributions.

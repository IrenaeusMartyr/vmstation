# Review of `featurefix` against `main`, 2026-12-19

A code review of the branch `featurefix` at commit `d16ac5ba`, compared with `main` at `a7199ed9`.

**Nine problems were found, all of them in how the server treats a database that fails or is slow to come up, in the join path, in a reload of the settings, and in the installer.** None is in the game's own content. Six let someone past a check they should not pass (a ban, the panic bunker, another player's userkey) or keep a secret alive after it was removed. Three lose data or leave the server stuck. Nothing here is fixed yet.

| Mark | Meaning |
| --- | --- |
| ⬜ | Not started. |
| 🟡 | Started. The notes say what is left. |
| ✅ | Fixed. The notes name the test. |

## What was reviewed

`main` holds two files, so this pull request is the whole game: 745 commits, 11,547 files and about 1.56 million added lines.

| Part | Files | Lines added |
| --- | --- | --- |
| `server/data` (maps, types, tables) | 1,310 | 718,556 |
| `server/src` | 979 | 358,961 |
| `wiki` | 3,592 | 230,714 |
| `client/public` (sprites, sounds) | 4,915 | 155,671 |
| `server/test` | 562 | 57,500 |
| `client/src` | 47 | 11,084 |
| `tools`, `build`, `shared`, `.github`, docs | about 140 | about 25,000 |

How it was done:

* A review pass over the branch's diff looked for correctness bugs: wrong results, lost data, checks that can be passed, and states the server cannot leave. It reports findings, not which files it read. Take the code the server runs on (database, network, sign-in, settings, the round's lifecycle, the install scripts) as reviewed, and the game's content (the 979 files of `server/src`, most of them one object or mechanic each) as sampled at most.
* Each finding below was then checked by hand against the code at the lines it names. All nine hold.
* The data, the sprites, the wiki's pages and the maps were not reviewed.
* No test suite was run for this review. Two tests are known to fail on this branch, from the work of 2026-12-18: `test/ghosts.test.ts` (the health scan on a ghost's click) and `test/fifteenth_round.test.ts` (a crayon drawing where the floor was clicked). Both fail the same way at `a10bc9d4`, so neither comes from the two commits made since.
* Security has its own reviews: [SECURITY-TODO.md](SECURITY-TODO.md) (all fixed) and [SECURITY-REVIEW.md](SECURITY-REVIEW.md) (S2 to S14 fixed; S1, signing the builds, left out on purpose). This review repeats none of their items.

## The common cause

Five of the nine come from one design choice. `db.query()` and `db.exec()` catch every SQL error, print a warning and return an empty result ([db.ts:366](../server/src/database/db.ts#L366)). The callers cannot tell "no rows" from "the query failed", and read a failure as the harmless answer: no ban, no such player, no saved character. The class already has `tryQuery()` and `tryExec()`, which return `null` on failure ([db.ts:852](../server/src/database/db.ts#L852)); the fixes for 1, 2, 7 and 9 are mostly a matter of using them where the answer decides whether someone gets in or whether something is overwritten.

## Findings

Ordered by what goes wrong. "Security" marks the ones where a check is passed or a secret outlives its removal.

| | Finding | Where | When it happens | To do |
| --- | --- | --- | --- | --- |
| ⬜ | **1. A Discord account can be signed in under another account's userkey.** Security. `userkeyForDiscord()` reads a failed lookup as "no such player" and returns the wanted key even when its INSERT fails. | [db.ts:498](../server/src/database/db.ts#L498) | MariaDB is restarting when the Discord user `m.att` signs in. Both lookups come back empty and the INSERT fails, so the session gets the userkey `matt`, which belongs to the Discord user `matt`. If the real matt is not in the round, the join goes through, and m.att has matt's characters, any admin datum keyed by that userkey, and matt's bans. Two first sign-ins racing for one key end the same way. | Make the lookups and the INSERT report failure, and refuse the sign-in when they do. After the INSERT, check that the row's `discord_id` is this account's. |
| ⬜ | **2. A banned player gets in whenever the ban query fails, and no admin is told.** Security. `bansMatching()` and `activeBans()` go through `query()`, so a failure reads as "no bans". | [db.ts:679](../server/src/database/db.ts#L679), [db.ts:808](../server/src/database/db.ts#L808), [sql_ban_system.ts:713](../server/src/admin/sql_ban_system.ts#L713) | The database drops a connection, or is down for a moment, while a server-banned account joins. `isBanned()` gets no rows and lets it in. The only trace is a `sql error` line on the console. | Have the ban lookups use a query that reports failure. On failure refuse the join, or at least tell the admins, as the original does. |
| ⬜ | **3. With the database turned on, a boot that can't reach it runs the whole round on the file store.** Security. `init()` falls back with one console warning, and nothing connects again but an admin verb. The file store has none of the database's bans, and hands out userkeys the database gave to other accounts. | [db.ts:314](../server/src/database/db.ts#L314) | A package upgrade restarts MariaDB at the moment a round ends and `build/run.sh` starts the server again (the unit's `After=mariadb.service` only orders the machine's boot). For that round every database ban is missing. A Discord user `m.att` who signs in gets `matt` from the file store, in a session good for 30 days, though the database gave `matt` to someone else. | When the database is enabled and unreachable, retry for a while, then exit non-zero so the run script and systemd start the server again. Don't fall back. |
| ⬜ | **4. The panic bunker never turns anyone away.** Security. `playerSeen()` only checks that a player row exists, and Discord sign-in inserts that row before the join's check runs. `playerAge()` has the same flaw: it tests `lastseen_round_id == null`, but the column is `NOT NULL DEFAULT 0`, so the "connecting for the first time" notice never fires either. | [db.ts:1413](../server/src/database/db.ts#L1413), [db.ts:546](../server/src/database/db.ts#L546), [sql_ban_system.ts:776](../server/src/admin/sql_ban_system.ts#L776), [schema.sql:29](../server/database/schema.sql#L29) | An admin turns the bunker on during a raid. A new Discord account signs in, which inserts its row, then joins. `panicBunkerRefuses()` finds the row and lets it in, and the admins get no first-connection notice. | Treat `lastseen_round_id = 0` as never connected, in both. |
| ⬜ | **5. A reload of the settings never forgets a setting that was taken out of the files.** Security. `loadEnvFiles()` assigns only the keys still present, so a deleted key keeps its old value in `process.env`. It matters for the settings `.env` leaves commented out: `COMMS_KEY`, `TRUSTED_PROXIES`, `CLOUDFLARE_RANGES`, `INVOKE_YOUTUBEDL`, `HOST`, `MAP`. | [config.ts:240](../server/src/config.ts#L240) | The host removes `VMSTATION_COMMS_KEY` (or `VMSTATION_TRUSTED_PROXIES`) from `.env.local` and runs the console's `reload`. `/topic` still takes the old key, and the old proxy addresses are still believed, until the process restarts. | Before assigning, delete from `process.env` every key that came from the files and is no longer in them. |
| ⬜ | **6. No player's network address is ever stored.** `onJoin()` calls `game.loadPlayer()`, which calls `db.touchPlayer(..., p.ip, ...)`, two lines before `player.ip = ip`. `touchPlayer()` runs nowhere else. | [room.ts:209-211](../server/src/net/room.ts#L209-L211), [index.ts:846](../server/src/game/index.ts#L846) | Every first join of a round writes an empty address to the player row and to `connection_log`. The related-accounts lookup by address then matches nobody, and a ban on an offline player's key carries no address. | Set `player.ip` before `await game.loadPlayer(player)`. |
| ⬜ | **7. A player's saved characters are erased when their preferences fail to load.** `db.loadPrefs()` returns `null` for a failed query or unreadable JSON as well as for a new player, and `loadPrefs()` then saves a random character over an empty savefile at once. | [preferences.ts:261-272](../server/src/game/preferences.ts#L261-L272), [db.ts:571](../server/src/database/db.ts#L571) | A pooled connection has died (MariaDB restarted by unattended upgrades) when a player joins. The read fails, the savefile is taken as empty, and the save that follows, over a fresh connection, writes no slots. Every saved character of theirs is gone. | Tell "no saved preferences" from "the read failed". On a failed read, refuse the join or skip the save. |
| ⬜ | **8. The round can stay in "setup" or "ending" for good.** `setupRound()` sets the phase, then does unguarded work behind `void this.setupRound()`. `endRound()` sets "ending" and emits three events before it adds the reboot timer. The ticker only acts on "lobby" and "playing". | [ticker.ts:164](../server/src/game/ticker.ts#L164), [ticker.ts:204-237](../server/src/game/ticker.ts#L204-L237), [ticker.ts:484-497](../server/src/game/ticker.ts#L484-L497) | The disk that holds `logs/` is full when the lobby countdown ends. `setRoundLog()` throws, the phase stays "setup", no round starts and nobody can join until a restart. In the same way, one `roundEnd`, `declareCompletion` or `collectData` listener that throws leaves the round ended with no reboot timer, and a second `endRound()` returns at once. | Catch in `setupRound()` and go back to the lobby. In `endRound()`, add the reboot timer before the emits, or guard each emit. |
| ⬜ | **9. Running the installer again from a tree without `.env.local` leaves the service unable to start.** `chown -R root:root` takes the kept `/opt/vmstation/.env.local` (0640) away from the service's group, and its owner is only put right when the source tree has its own `.env.local`. | [install-service.sh:70-78](../build/install/install-service.sh#L70-L78) | The first install is from a checkout with `.env.local`. Later the host updates from a fresh clone, or has edited `/opt/vmstation/.env.local` in place, as the script's closing message says to. After the update the file is `root:root` 0640, the service can't read it, and systemd restarts it in a loop. | After the `chown -R`, always `chown root:vmstation` and `chmod 0640` an existing `$PREFIX/.env.local`. |

## Suggested order

1. **6** is one line and restores address records, which bans and the related-accounts check lean on.
2. **1, 2, 3 and 7** together, as one change to how database failures are reported: they share the cause and the fix.
3. **4 and 5**, each a few lines.
4. **8 and 9**, which only show on a bad day (a full disk, a second install), but then need a person at the machine.

## Not covered

* The game's content was not read line by line: jobs, items, machines, antagonists, chemistry, atmospherics and the rest. Its faithfulness to the original is tracked in [PORT-LEDGER.md](PORT-LEDGER.md) and [featurefix-ledger.md](featurefix-ledger.md), not here.
* The client (`client/src`), the map editors and the wiki's generator were not reviewed beyond what the security reviews cover.
* Performance under a full server, and behaviour with a real MariaDB that fails mid-round, were reasoned about from the code, not tried.
* The full test suite was not run.

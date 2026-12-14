# Administrators

Admins keep the server running and the [[Rules]] enforced. Press **F1** to adminhelp. Your ticket goes straight to every admin online, and they can PM you back (click their name to reply).

## Ranks on /vm/station
Each rank is a set of rights flags, the same flags the original server used in admin_ranks.txt. Every admin tool checks the flag it needs.
| Rank | Rights | |
|---|---|---|
| mentor | none | helps new players, sees mentorhelps |
| moderator | ADMIN | player panel, notes, mutes, kicks, tickets, logs |
| admin | ADMIN BAN SPAWN VAREDIT POSSESS POLL BUILD FUN SOUND | bans, spawning, smites, events, music |
| developer | DEBUG VAREDIT SPAWN POLL | the Debug tab and view variables |
| superadmin | everything above plus SERVER STEALTH | the in-game server console |
| gamemaster | EVERYTHING | also PERMISSIONS: setting other people's ranks |

Admins are set in the server's settings by Discord name.

## Admin tools
Only superadmins and gamemasters (the SERVER right) get the **Server** tab: server status and the same console commands as the server terminal. The **Debug** tab (DEBUG right) has the controller overview (pause or resume subsystems), rebuilding powernets and pipenets, air status, atom counts, delete-all-of-type and jump to coordinate. **Toggle Admin** in the Admin tab drops your rank so you can play as a normal player, and takes it back.

The admin panel has the player list, tickets, logs, bans (including job bans and [[Bans|cluwne bans]]), notes, round controls, events, music from a youtube link, the lobby title screen and the fun buttons. Right click anything in game for admin options. The Edit Appearance button changes anyone's looks.

## The web admin panel
[[File:Web_admin_panel.png|500px|The web admin panel: the admin panel docked on the left, the station in the middle, chat and the stat panel on the right.]]

Admins can open **/admin** on the website instead of /game. Nobody else gets in (you're sent to /game). You don't join the round: you're put on the station as an **admin ghost** named after your key, or ghosted out of your body if you were playing. The **admin panel** is docked on the left (drag its edge to make it wider), the map is in the middle, and the chat and stat panel are on the right as usual. Going back to /game drops the panel's ghost and puts you in the lobby. `adminwho` shows you as "(in panel)".

* **Tickets**: read, reply, resolve and close adminhelps. **Ping** plays the adminhelp sound to the player and flashes their browser tab.
* **Past Rounds**: every round in the database and every round with a log folder. **Logs** opens that round's game log, by category and with a search box, plus its admin actions, deaths and connections from the database.
* **Maps**: a button per z level (the station, lavaland, CentCom, the away missions...) jumps your ghost there.
* **Players**: the usual player panel, VV, jump, follow, PM and notes, and **REV** (revive and heal fully) and **RSP** (send them back to the lobby to respawn).
* Everything else works as it does in game: bans, polls, smites, spawning, the verb panel. Every button checks your rank's rights.

## The Admin Verb Panel
[[File:Admin_verb_panel.png|500px|The Admin Verb Panel, with the categories on the left and the target list on the right.]]

**Admin Verb Panel** in the Admin tab (or the **Verb Panel** button in the admin panel) lists every admin verb you have, by category, after /tg/station's newer verb menu. **Search** by name. The star adds a verb to your **Favourites**, and **New category...** makes your own categories to sort verbs into. Your favourites and categories are kept in your browser. Verbs that act on someone (the **Targeted** ones you'd normally get by right clicking) are run on whoever you pick in the **Target** list. **Run** does it without asking again.

[[Category:Meta]]

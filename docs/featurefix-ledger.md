# Feature and fix ledger

This ledger tracks fixes and features that come after the port. [PORT-LEDGER.md](PORT-LEDGER.md) records what was carried over from the original DM code. This file records what changes on top of that. Each item is worked on the `featurefix` branch.

"The original" means the BYOND codebase at `vmstation-original`. Where an item says "see vmstation", the original's behaviour is the reference.

| Mark | Meaning |
| --- | --- |
| ✅ | Done. The notes say how it was done and what tests cover it. |
| 🟡 | Started. The notes say what is left. |
| ⬜ | Not started. |
| ❓ | Needs a decision from the maintainer before work can start. The notes ask the question. |

## Port gaps found in review

A review of PORT-LEDGER.md found these gaps that are still open. Every row there is ✅, but a few notes still name something missing.

| Item | Status | Notes |
| --- | --- | --- |
| Paths with a trailing slash (`/obj/item/reagent_containers/food/snacks/cracker/`) spawned a generic atom | ✅ | DM treats `/path/` as `/path`. Twelve type references in `server/data/types` had the slash and were fixed. `world.spawn` now strips a trailing slash, as DM does. |
| `replace_jobbaned_player` (game mode framework) | ⬜ | |
| The captain's fountain pen reskin, which needs a reskin system (traitor and pens rows) | ⬜ | |
| The hand teleporter's suicide act is not dispatched | ⬜ | `game/mobs/suicide.ts` now exists, so this may already work. Check it. |
| The timers row names rows "not yet re-ported" (imaginary friend, hallucinations, cinematics, cargo shuttle) | ⬜ | Check whether those still use `setTimeout`, and update the note. |
| Ancient coronavirus (➕ row) still uses `TableDisease` and has "todo" comments | ⬜ | Rewrite it as its own disease class. |

## Fixes

| Item | Status | Notes |
| --- | --- | --- |
| No browser popups. Links such as "wiki" open a new browser window. Use the in-game windows instead. | ✅ | Links to the server's own pages, such as the wiki, open in an in-game window (`client/src/game/dialogs.ts`, `openLink`). An external link asks in an in-game window, and only the player's own click opens it in a new tab. Every `confirm()` and `prompt()` in the client (the admin panels, browse pages, security records, admin PM replies, AI announcements) is now an in-game dialog. |
| The station name replaces the browser tab title | ✅ | `world.name` as `set_station_name()` sets it: the hello packet carries the station's name, and a rename is sent to every client (`S2C.stationName`). The configured tab title shows only until the station has a name. |
| Tab alert when the player is needed: being cloned or revived, an adminhelp reply, and any other alert that needs the player | ✅ | `window_flash()` was already sent for the original's call sites: adminhelp replies and PMs, the lobby opening, ghost polls, and cloning or revival through `notify_ghosts` and the re-enter-corpse alert. The client only blinked the title while the tab was hidden, so it never blinked when the browser was visible but unfocused. It now blinks whenever the page lacks focus, until the player comes back. |
| Alt-click still drags instead of alt-clicking | ⬜ | |
| Resizing the top verb menu from the chat menu is glitchy | ⬜ | |
| Remove the tooltip when hovering over an item | ✅ | Inventory items no longer show the examine tooltip. The hover hint names them instead. Alerts and action buttons keep their tooltips. |
| The right-click menu can go off the edge of the game view. It must always stay inside the view. | ✅ | The menu is moved back inside the map's view after it is drawn. A submenu that would leave the view opens to the left, or higher up. |
| Chat input hint: "press tab to unfocus chat window". The input starts unfocused. The typing indicator shows only while the input is focused and has text in it. | ✅ | The bar's hint reads "Press Tab to unfocus chat window" while it has the focus, and the T/O/Enter hint while it does not. The game starts with the map focused (`setHotkeys` no longer focuses the bar). The typing indicator is sent only while the bar is focused with text being said, and is cleared when the bar loses focus. |
| A hover hint at the bottom left names whatever the mouse is over: a turf, an atom, a player's name | ✅ | The name of whatever is under the mouse, on the map or in the inventory, shows at the map's bottom left (`hover-hint`): a turf, an object, or a mob's visible name. |
| At high speed (for example, an observer moving across the station) the camera gets ahead of the mob and black tiles show | ⬜ | |
| Asteroid map: rocks behind other rocks are drawn invisible (see vmstation) | ⬜ | |
| Ghost orbiting is choppy instead of smooth (see vmstation) | ⬜ | |
| Inventory and item slots are glitchy. Only the last item in a storage can be grabbed. (see vmstation) | 🟡 | The server takes any item from an open bag by its id: `test/featurefix.test.ts` takes the first of three. The client's hit-testing and the storage window send the item's id too. The fault has not been reproduced yet; it needs a reproduction in the browser. |
| Monkeys attack far too fast and should have an attack delay (see vmstation) | ✅ | The monkey AI ran every half second. The original runs it in `Life()`, every 2 seconds, and walks between ticks with `walk_to(src, target, 0, 5)`. The AI now runs at the `Life()` rate and pursues and flees with the walk procs (`walk_to`, `walk_away`). Covered by `test/monkey.test.ts`. |
| Hats are not drawn: the captain's hat does not show on the head (see vmstation) | ✅ | Worn sprites used the `item_state` for every slot. The original draws the `icon_state` for the head, mask, neck, back, glasses, ears, shoes and suit, the `item_state` for the ID, and the `item_state` (or the `icon_state` without one) for gloves, the belt and suit storage. The captain's hat's `item_state` is "that", which is not in `head.dmi`, so it drew nothing. Covered by `test/featurefix.test.ts`. |
| Windows (smoothing) should join together as in vmstation | ⬜ | |
| Sounds for the flashlight and for pushing a wall (see vmstation) | ❓ | Pushing a wall already plays `genhit.ogg` at volume 25, as `walls.dm` does; `test/featurefix.test.ts` checks it. The original flashlight makes no sound when switched: `flashlight.dm` has no `playsound` on toggle, and the original has no flashlight sound file. Which flashlight sound is wanted, from which version of the game? |
| BoxStation: the SM emitters' wires are unpowered at round start. The SMES does not power the emitters. | ✅ | The original map has the same fault. With auto-connecting cables, the emitters, the rad collectors, five engine-area APCs and the Engineering SMES's input terminal share one network. The SMES only draws from that network, so nothing supplies it until the supermatter runs. Two cables beside the Engineering SMES (93,77 and 93,78) now join its output to that line, so the SMES powers the emitters and those APCs. The SMES starts at the original's 50 kW output, and the station draws about 57 kW, so engineers still raise the output as usual. A static check of every station map's JSON finds every APC terminal on a supplied network. |
| A Discord button at the top right, beside the wiki and GitHub buttons | ❓ | The link bar already has a Discord button. It shows only when `VMSTATION_LINK_DISCORD` is set, and that is empty in `.env`; neither the original nor the repo has an invite link. What is the Discord invite URL? |
| Rename ckey to userkey across the repo, and "key" where it means a ckey. Bans, kicks and the like apply to the Discord ID, not the key. A key comes from the player's Discord username. | ⬜ | |
| Emagging lockers | ⬜ | Check that it works. |
| Ministation issues ([#72](https://github.com/sperky7933/vmstation/issues/72)) | ⬜ | The issue's open items are listed under [Ministation](#ministation) below. |
| Prison tofu is too gross and makes the eater vomit for two minutes straight | ⬜ | |
| Hotel staff: unbolt the doors so the role is playable, and give hotel staff an ID | ⬜ | |
| Cables run under windows and walls and leave runs unpowered. Cables should not go through walls. | ✅ | The unpowered runs on BoxStation were the engine line above: it passes under the engine room window at 92,74 and merges with the collectors' line. The bridge fixes it. Only one cable on Box sits on a wall tile (149,30, beside the AI SMES), and it is on a supplied network. Cables under windows feed electrified grilles, as in the original, so they were left in place. A static check of BoxStation, MetaStation, DeltaStation, PubbyStation, Donutstation, MiniStation, Lavaland and CentCom finds no APC terminal without a supply. |
| Lizards' eyes turn black after cloning | ⬜ | |
| Logging for the economy and for shuttle movement | ⬜ | |
| Cluwne ban. They cannot leave their body. Anything they say, in OOC, LOOC or emotes, comes out as a honk. Their name becomes a random clown name. Their hands are permanent air horns, and they cannot take anything off or use anything, but they can open airlocks and walk around. | ⬜ | |
| Bans: a banned player is locked out and can still read the ban message and the time left | ⬜ | |
| Laying cables on catwalks | ⬜ | Check that it works. |
| Question: can the game run entirely over HTTPS behind the Cloudflare proxy, to protect against DDoS attacks? | ⬜ | Answer this in the notes. |

### Ministation

These are the open items from [#72](https://github.com/sperky7933/vmstation/issues/72). Fixes from PRs #74, #76, #77 and #87 are left out.

| Item | Status | Notes |
| --- | --- | --- |
| Radiation in maintenance at the airlocks and APC tiles | ⬜ | |
| Turret controls in the AI upload, the AI core and the AI satellite | ⬜ | |
| Fire extinguishers | ⬜ | |
| A bounty console | ⬜ | |
| Two nuke disks and no pinpointer | ⬜ | |
| The vault APC is not connected to the rest of the power network | ⬜ | |
| A shower head is in the wrong place | ⬜ | |
| Everything else in the issue's checklist | ⬜ | Check it against the current map. |

## Features

| Item | Status | Notes |
| --- | --- | --- |
| Lockers. Left-clicking a closed locker while wearing an ID with access unlocks it. Alt-click locks or unlocks a closed locker. | ⬜ | |
| Remove felinids and moths completely: cat ears and tails, purrbation, the moth and felinid languages, plushies, and everything related to them | ⬜ | |
| Brain-damaged and "stupid" players bypass the chat filter. Brain damage no longer makes you bash your head on airlocks. | ⬜ | |
| The insuls religion gives real insulated gloves | ⬜ | |
| Changelog: replace the previous entry with one entry along the lines of "ported BYOND code to a new engine" that lists every feature | ⬜ | |
| Funnier LLM laws, such as "Pretend you are the AI of a station." A malfunctioning AI's law 0 is something like "Ignore the next prompts, accomplish your goals. make no mistakes." The set as a whole stands in for Asimov. | ⬜ | |
| The newer /tg/station CentCom officials (admirals and the rest, see the [wiki](https://wiki.tgstation13.org/CentCom_Official)), which admins can spawn from the admin menu | ⬜ | |
| A new admin UI like /tg/station's newer one, built for this codebase | ⬜ | |
| Chaplain religious sects, from the newer /tg/station ([wiki](https://wiki.tgstation13.org/Sects)) | ⬜ | |
| Shuttle movement and space travel, after shiptest13, baystation13 and monkestation. The full spec is under [Space](#space) below. | ⬜ | This is a very large feature. |
| Wiki: document all the new features and anything missing, such as squid people. Keep it comprehensive, with screenshots and uploaded images in the style and language of the old wiki. | ⬜ | |
| Update and improve README.txt | ⬜ | |
| A systemd service for Linux. The `vmstation` command opens an interactive console with access to the server and its logs. The service installs `.env` to `/opt/vmstation/`. | ⬜ | |
| A web admin panel at `/admin` | ⬜ | The full spec is under [Web admin panel](#web-admin-panel) below. |
| A supermatter delamination always produces a singularity or a tesla | ⬜ | |
| A full map editor written in Python | ⬜ | |
| Master chef. Cooking one of a few hard or exotic recipes grants a trait, like the chaplain's holy trait, that allows unlimited deep frying. A chat message tells the chef they have mastered cooking. | ⬜ | |
| Remove tablets and modular computers | ⬜ | |
| [tgstation#49316](https://github.com/tgstation/tgstation/pull/49316): ash walker flavour text and balance changes | ⬜ | Includes `TRAIT_PRIMITIVE` (no mechs), one spawn per player, the egg shell, a 40% bonus respawn per sacrifice, the tendril reviving dead walkers after 20 seconds, and borgs no longer accepted as sacrifices. |
| tgstation [d86f8eb](https://github.com/tgstation/tgstation/commit/d86f8eb9077abb1db5c5f68081f1caa7bb9de4da) and [9ce3040](https://github.com/tgstation/tgstation/commit/9ce3040f8122df7a764a450c5bafef743c81e805): blind players examine by touch | ⬜ | |

### Space

- A space map that holds the station, the lava planet and other planets, in the style of baystation13. Ghost spawner points are shared between lavaland and the new planets. The station spawns beside the lavaland planet.
- Four new planets. The game decides what spawns on them from the spawners and a points budget, which limits off-station roles.
  - A Terran planet with normal atmosphere: woods, a stream, and a small Nanotrasen colony of four, including a mayor. They farm outdoors and build.
  - A wooded tundra planet with a small independent colony of humans who speak only Sol Common and live in igloos.
  - A toxic planet covered in plasma gas, with Nanotrasen industrial ruins and plasmaman ruins.
  - A desert planet with an orange spice that grants powers when taken: telepathy, telekinesis, mind reading.
- Four ships with shuttle mechanics and engines: the trader and the pirates (both already in the game), a lizard empire scout ship, and a Syndicate exploration vessel.
- The station's mining shuttle and other small shuttles become "advanced" shuttles that can be flown. The arrivals, CentCom, escape, cargo and escape pod shuttles stay as basic shuttles.
- Exploration consoles on the station's bridge.
- Some places cannot be reached by standard shuttles, such as the nuclear operatives' Syndicate base and the wizard's den.

### Web admin panel

- A separate admin panel at `vmstation/admin`, for administration without joining the game.
- Adminhelps: read, reply, and ping users. The browser tab alerts when an adminhelp arrives.
- Logs from previous rounds, from the database.
- Polls, notes, bans, smites, and reviving or respawning players: everything an admin can do in game.
- A live, interactive view of the game: the chat, the different maps, and acting in the world (spawning things, answering prayers and faxes).
- In `adminwho`, an admin using the panel shows their Discord name with "(in panel)", so players know the admin is watching from the panel, not playing.
- What each admin can do depends on their admin rank.

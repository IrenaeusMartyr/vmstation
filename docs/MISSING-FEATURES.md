# Missing features review

A review of what the original /vm/station code has that this port does not. Done on 19 December 2026, with the
port at `ad505ff3` (branch `2026-12-19-bugfixes`) against the original at `62ecb47`.

Brought up to date the same day, after the thirty-ninth round of [featurefix-ledger.md](featurefix-ledger.md)
ported three of the gaps and finished the code the original never reaches.

This report only covers features that are **absent**. Features that exist but behave differently belong in
[PORT-LEDGER.md](PORT-LEDGER.md) and [featurefix-ledger.md](featurefix-ledger.md).

## Summary

- **No gameplay system of the original was found missing by accident.** Every job, antagonist, game mode, event,
  machine, item family, map, ruin, shuttle, sound, icon and strings file that the original has is in the port,
  apart from the things removed on purpose.
- **21 small things were missing with no recorded decision, and 18 still are.** They are listed in
  [Missing, with no decision recorded](#missing-with-no-decision-recorded). Of the eight a player could notice,
  three have since been ported (the Icons menu, Cancel Camera View and the ghost's view range on the mouse
  wheel) and the owner chose to leave the other five for now. Seven are settings for the server operator that
  the port fixes at the original's default, and six are admin tools.
- **The code the original has but never reaches is now finished or ported**, apart from four settings that
  have no feature behind them. See [In the original but never reached](#in-the-original-but-never-reached).
- **Everything else the searches turned up** was removed on purpose, belongs to BYOND and has no meaning in a
  browser, or is code the original itself can never reach.

The review is a search for absences, backed by reading every lead by hand. It cannot prove that nothing else is
missing. Its limits are in [What this review does not show](#what-this-review-does-not-show).

## How the review was done

Seven comparisons were run, each over the whole original (the 2,910 files in `tgstation.dme`) and the port's
1,031 TypeScript files. Every lead was then looked up by hand in both codebases.

| Comparison | What was compared | Leads | What the leads were |
|---|---|---|---|
| Types | Every type path of the original against the port's type tree | 140 absent | All removed on purpose (see below) |
| Messages | Every string a proc of the original shows or logs, looked up anywhere in the port | 2,209 not found word for word, 1,599 after matching reworded ones | See the breakdown under this table |
| Verbs | Every `set name` of a verb | 63 with no match | 24 are BYOND skin commands, 10 belong to removed features, 8 debug BYOND itself or use its ban list, 6 sit in commented-out code, 3 are named differently in the port; the other 12 are in the tables below |
| Subsystems | Every `SUBSYSTEM_DEF` (70) | 14 with no match by name | 4 belong to removed features or BYOND (`networks`, `nightshift`, `discord`, `stickyban`); the other 10 are work the port does elsewhere (lighting, chat, title screen, languages, overlays, pathfinding, assets, adjacent air, components) |
| Components and elements | Every file in `datums/components` and `datums/elements` | 5 with no counterpart | `archaeology`, `beetlejuice` and `magnetic_catch` are used by nothing in the original (ported since, in the thirty-ninth round); `edit_complainer` only by a removed plushie; `ntnet_interface` only carries the door remote's signal, which the port sends directly |
| Settings | Every config entry (260) and every file in `config/` | 91 with no match by name | Most are named differently in `.env`; the rest are in the tables below |
| Files | Maps, sounds, icons, strings | 2 absent | The Cat Surgeon's ruin and the modular laptop's icons, both removed on purpose. All 182 map files but that one, all 2,709 sounds, all 746 icon files but that one and every strings file are in the port |

The 1,599 messages with no counterpart, by where they come from:

| Where | Messages | What they are |
|---|---|---|
| Modular computers and NTNet | 254 | Removed on purpose |
| Client plumbing (BYOND skin, goonchat loader, asset cache, tgui loader) | 217 | Not applicable |
| Database and BYOND plumbing (sticky bans, `rust_g`, SQL text, `IsBanned`) | 191 | Not applicable; the port has its own database layer |
| Discord and IRC | 33 | Removed on purpose |
| Admin tools | 179 | Mostly SQL text and the JavaScript of BYOND browser windows; the real gaps are in the tables below |
| Controllers | 170 | Master controller, garbage collector and job assignment debug text |
| `code/game`, mobs, datums, other modules | 555 | Logs, debug text, titles of input boxes, text of removed features, definitions that a later definition overrides, and code that can't be reached |

## Missing, with no decision recorded

Each of these was confirmed by reading both codebases. None is recorded in a ledger as left out on purpose.

### What a player could notice

The owner went through this list on 19 December 2026. The Icons menu, Cancel Camera View and the ghost's view
range on the mouse wheel were ported (see [Ported since the review](#ported-since-the-review)). The five below
were left as they are for now.

| Feature | In the original | In the port |
|---|---|---|
| `hotkeys-help` verb | `interface/interface.dm`: prints the list of hotkeys for the player's mob in the chat (human, cyborg, and the admin keys for an admin) | No verb and no list. The keys themselves all work |
| Forum link | `interface/interface.dm` `forum()`, with `FORUMURL`, which the original's config sets | The link bar has the wiki, source code, bug report, rules and Discord. There is no forum link and no setting for one |
| Lobby music from the operator's folder | `SSticker`: tracks in `config/title_music/sounds`, with rare tracks (1% of rounds) and tracks for one map, and never the track the last round had | One track is picked from `strings/round_start_sounds.txt`, which is what the original falls back to when the folder is empty (as it is in the original's config). The same track can play two rounds running |
| Server Hop | `mob/dead/dead.dm`: a ghost's verb to move to another server in `CROSS_SERVER`. Off in the original's config | The port has cross-server messages (`CROSS_SERVER`) but no verb to hop |
| Medals and scores | `SSmedals`, 13 call sites: medals for killing each megafauna (and with a crusher), the boss and tendril scores, the time waste medal. They are kept on BYOND's hub. Off in the original's config (`MEDAL_HUB_ADDRESS` is commented out) | Nothing is awarded or kept. Porting it needs somewhere to keep them, since there is no hub |

### Settings the port fixes at the original's default

The port reads its settings from `.env`. These settings of the original have no counterpart, so the port always
behaves as the original does with its default config.

| Setting | What it does in the original | In the port |
|---|---|---|
| `LOAD_JOBS_FROM_TXT` and `config/jobs.txt` | The number of slots of each job comes from the file. Off by default | Slots come from the job's own values and the map's config. Admins can still change them in a round |
| `lavaruinblacklist.txt`, `spaceruinblacklist.txt` | Ruins that must never be placed. Both empty by default | Nothing to list ruins in. `SPACE_BUDGET` and `LAVALAND_BUDGET` exist |
| `unbuyableshuttles.txt` | Emergency shuttles the station can't buy. Empty by default | Only the shuttles the original's code marks as not for sale |
| `PICTURE_LOGGING_CAMERA`, `LOG_PICTURES` | Every photo taken is saved under `data/picture_logs` with its id. **On** in the original's config | Photos in albums and frames are kept between rounds, but photos are not logged |
| `POPUP_ADMIN_PM` | An admin's message opens a window the player must answer. Off by default | The message arrives in the chat only |
| `AGGRESSIVE_CHANGELOG` | The changelog opens by itself on joining when it has changed. Off by default | The changelog button is bold when there is news, as in the original's default |
| `ALERT_GREEN`, `ALERT_BLUE_UPTO`, `ALERT_BLUE_DOWNTO`, `ALERT_RED_UPTO`, `ALERT_RED_DOWNTO`, `ALERT_DELTA` | The text announced at each security level | The original's default texts, written into `game/announce.ts` |

The `LOG_*` switches (`LOG_OOC`, `LOG_ATTACK`, `LOG_PDA` and so on) also have no counterpart. The original's
config turns all of them on but `LOG_JOB_DEBUG`, `LOG_PICTURES` and `LOG_MECHA`, and the port has no switch to
turn a log off.

### Admin tools

| Tool | In the original | In the port |
|---|---|---|
| Restart Controller | `controllers/admin.dm`: restarts the master controller or the failsafe | The name is in the list of verbs by rank (`admin/admin_verbs.ts`) but no verb is behind it |
| Clear Dynamic Turf Reservations | `admin/verbs/debug.dm`: wipes the space reserved for shuttles in transit and the like | No verb. The port does reserve turfs (`game/shuttle/shuttle.ts`) |
| Display Initialize() Log, Display del() Log, Display overlay Log | `admin/verbs/debug.dm`: what failed to initialise, what had to be hard deleted, overlay timings | No verbs. The port has View Runtimes |
| Toggle Medal Disable | Locks the medal hub | Goes with medals, above |
| Spawn Movable UI Object, Spawn Snap UI Object | `_onclick/hud/movable_screen_objects.dm`: test objects for dragging HUD elements | No verbs |
| Broken in-hands report | `admin/verbs/BrokenInhands.dm`: writes items with no in-hand icon to a file | Not ported |

## Left out on purpose

These are decisions already made. They are listed so that nobody ports them by mistake. "Recorded" says where
the decision is written down; "owner" means the project owner asked for it in conversation.

| Feature | What it covers in the original | Recorded |
|---|---|---|
| Modular computers and NTNet | `modules/modular_computers`, `modules/NTNet`, their parts, designs, research node, vendor, supply crate, and the NTNet relay | PORT-LEDGER. The supermatter monitor is kept as a console and the contract uplink as an item |
| Felinids, moths and cat parts | Both species, their mutation toxins, organs, recipes, bounty and holiday; cat ears and tails; purrbation and its admin secrets; the scanner gate's Mothmen setting | featurefix-ledger |
| The Cat Surgeon | The mob, outfit, corpse and the space ruin | featurefix-ledger |
| Plushies | Nine plushies and their loot | featurefix-ledger |
| Ghost of Poly and Parrot Possession | Poly's ghost and the disease it gives | Owner |
| Night shift | `SSnightshift`, the APC's night lighting, the admin secret, `ENABLE_NIGHT_SHIFTS` | Owner |
| Tooltips | `modules/tooltip`, Toggle Examine Tooltips, Set Examine Tooltip Delay | PORT-LEDGER |
| IRC, TGS chat commands, Discord relay and account linking | `modules/discord`, `SSdiscord`, the TGS chat commands, Link Discord Account, Notify Restart, the admin IRC messages | Owner |
| End credits | `_onclick/hud/credits.dm` and Hide Credits. The original doesn't come with `contributors.dmi` | featurefix-ledger |
| Airlock headbutting | Bumping a bolted airlock head first | featurefix-ledger |
| The drunkenness alert | The screen alert for being drunk | featurefix-ledger |

Behaviour changed on purpose, where the original's own text is therefore not in the port:

| Change | The original's behaviour that is gone | Recorded |
|---|---|---|
| Disarm moves nobody | The shove: knocking someone onto their side, the slowdown and "You regain your grip" | Owner |
| No hitting on help intent | Attacking with an item on help intent | Owner |
| Delamination | The wave of hallucinations and radiation over the level, and the mood event | featurefix-ledger, thirty-eighth round |
| Supermatter countdown wording | "remain before causality stabilization" | featurefix-ledger |

## Not applicable to a browser game

These exist only because the original runs on BYOND. The port either has its own equivalent or has no need for
one.

| In the original | Why it has no counterpart |
|---|---|
| Sticky bans (`admin/stickyban.dm`, `SSstickyban`, Sticky Ban Panel) | They use BYOND's own ban list and computer ids. The port bans by account and address and has a suspected alt accounts check |
| Computer id randomiser check, BYOND version checks, blacklisted builds, the web client switches, BYOND membership perks | There is no BYOND client. Ghost forms and orbits are open to everyone |
| The middle click aimbot check | An exploit of the BYOND client. The click limits themselves are ported |
| The skin: `.winset` commands, the File and Icons menus' plumbing, `.windowclose`, `uiclose`, `.display_ping`, `.dblclick`, the `body-*` and `a-intent` macro verbs | The port's client sends keys and clicks itself |
| Fix chat | Reloads goonchat's browser control. The port's chat is part of the page |
| Asset cache and `SSassets` | Files are served over HTTP |
| `rust_g`, `SSdbcore`, the BSQL settings | The port has its own logging, HTTP and database code |
| Master controller and failsafe recovery, garbage collector queues, Find References, line profiling | They debug BYOND's runtime. Node has its own tools |
| Toggle Hub, `HOSTEDBY`, the hub password | The BYOND hub |
| `TICKLAG`, `MC_TICK_RATE`, topic limits, `ROUNDS_UNTIL_HARD_RESTART`, the runtime error rate limits | BYOND server tuning. The port has `TICK_RATE` |
| Player save files (`data/player_saves`) and the old job preference migration | Preferences are in the database |
| Panic server | Sends BYOND clients to another server |

## In the original but never reached

The searches also found text that the original has but can never show, and code that nothing in it uses. Each
one looks like a missing feature until the original is read. The port used to leave these out, or copy the
fault. The thirty-ninth round of [featurefix-ledger.md](featurefix-ledger.md) finished them, so most now work
as the original's code meant them to, as departures.

| In the original | Why nothing ever sees it | In the port now |
|---|---|---|
| Copying research from a tech disk into the ninja suit | It checks a `has_research` that is never set | Works: a disk holding research the suit lacks is copied into the suit and wiped |
| The luxury shuttle giving change | Giving change uses a holochip that was never made, and the proc stops there | Works: the change comes as a holochip and the passenger is let aboard |
| The anti-drop implant throwing held items when EMPed | The list of items is emptied before it is gone through | Works: the gripped items are thrown |
| "Your thinking is clouded and distant." | An `else if` after a wider check that always wins | Works: the strongest message that applies is shown, for toxins and for suffocation |
| The synthetic fugitives' and the russian hunters' briefings | They are sent to the antagonist datum, not to the player | Works: the player is told |
| The first "Chili Peppers" bounty and the first collectable slime cap | Each type is defined twice and the later definition replaces the first | Each has its own type: three chili bounties, and a slime cap beside the slime hat. The cap is drawn with the hat's sprite, since its own is in no icon file |
| The wrestling help verb | Defined but never given to anyone | Works: wrestlers have Recall Teachings |
| Shadow mend and the void price, Inath-neq's endowment, the component injector | Nothing in the game makes them | Ported as the original defines them. Nothing in the game makes them here either |
| The `archaeology`, `beetlejuice` and `magnetic_catch` components | Nothing uses them | Ported, and the component injector can give them. Nothing uses them here either |
| `IC_PRINTING`, `REVIVAL_BRAIN_LIFE`, `ABDUCTOR_SCALING_COEFF`, `ALLOW_METADATA` | Settings that no code reads | Still absent. There is nothing for them to switch: integrated circuits and OOC notes are not in the original's code, abductors come as one team, and no brain decays with time |

## Ported since the review

| Feature | In the original | In the port now |
|---|---|---|
| Icons menu | `interface/menu.dm`: the map's icon size (32, 48, 64, 96 pixels or stretch to fit) and its scaling (nearest neighbour, point sampling, bilinear) | Two rows in the chat's settings (the cog), at the owner's request, where the original has a menu bar. Point sampling is sharp at whole multiples and blended otherwise |
| Cancel Camera View | `mob/mob.dm` `cancel_camera()`: an OOC verb every mob has, which resets the view and lets go of the machine being used | The same verb, in the OOC tab |
| Ghost view range on the mouse wheel | `_onclick/click.dm`: a ghost holding Shift and turning the mouse wheel widens or narrows the view (`add_view_range`) | The same. A notch is one tile to each side, where the original's is one tile of width |

## What this review does not show

- **Wrong behaviour.** A feature whose messages, verbs and types are all in the port counts as present here,
  even if it acts differently from the original. That is the ledgers' subject.
- **Features with no text of their own.** A behaviour that shows no message, adds no verb and has no type or
  setting of its own would not be found by any of the seven comparisons. The earlier line-by-line passes
  recorded in featurefix-ledger.md (twelfth round) are the check on those.
- **Proc by proc coverage.** `port_audit.py` matches procs by name and reports low figures for folders the port
  organises differently, so its numbers were used to pick where to read and not as findings.
- **The logging switches.** That the port logs everything the `LOG_*` switches cover was not checked switch by
  switch.

## Running the comparisons again

From the repository root, with the original checked out beside it as `../vmstation-original`:

```sh
python3 tools/scripts/port-scripts/port_audit.py ../vmstation-original --by-dir     # proc names by folder
python3 tools/scripts/port-scripts/port_tokens.py ../vmstation-original             # messages, names and paths found nowhere in the port
python3 tools/scripts/port-scripts/port_keys.py ../vmstation-original windows       # also: config, processing, traits, logs, appearance
python3 tools/scripts/port-scripts/port_vars.py                                     # type variables no TypeScript reads
python3 tools/scripts/port-scripts/dm2types.py ../vmstation-original <folder>       # the original's type tree, to compare with server/data/types
```

The verb, subsystem, component, setting and file comparisons were short one-off searches: each takes the names
from the original (`set name = "..."`, `SUBSYSTEM_DEF(...)`, the file names under `datums/components`, the
`/datum/config_entry` types, the files under `_maps`, `sound`, `icons` and `strings`) and looks each one up in
`server/src`, `client/src`, `server/data` and `client/public/assets`.

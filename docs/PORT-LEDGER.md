# Port ledger

This is the record of what has been ported from the original /vm/station DM codebase
(<https://github.com/sperky7933/vmstation>, checked out next to this repository as `../vmstation-original`)
and what has not. The goal is a faithful port of every feature, system and object. Read this file before
starting work on a system, and update the system's row in the same commit that changes it.

The previous ledger and its generated file map were written while porting, and they called many systems
"ported" that had only been approximated. This ledger was rebuilt from scratch on 2026-12-06 by
comparing the two codebases. Where it says something is ported, that claim has evidence behind it (see
the evidence key). Where the evidence is weaker, it says so.

## Contents

1. [How to read this ledger](#how-to-read-this-ledger)
2. [Porting rules](#porting-rules)
3. [Codebase-wide problems](#codebase-wide-problems)
4. [Priority list](#priority-list)
5. [Engine and core](#engine-and-core)
6. [Game modes and antagonists](#game-modes-and-antagonists)
7. [Jobs, crew and the round](#jobs-crew-and-the-round)
8. [Mobs](#mobs)
9. [Medical, chemistry, biology](#medical-chemistry-biology)
10. [Items, objects and structures](#items-objects-and-structures)
11. [Machinery](#machinery)
12. [Station systems](#station-systems)
13. [Science](#science)
14. [Away content](#away-content)
15. [Events](#events)
16. [Interface, client and administration](#interface-client-and-administration)
17. [Features added on top of the original](#features-added-on-top-of-the-original)
18. [Appendix: audit numbers by folder](#appendix-audit-numbers-by-folder)

## How to read this ledger

**Status**

| Mark | Meaning |
|---|---|
| ✅ | Ported. Behaves like the original. |
| 🟡 | Partly ported. Playable, but the notes list what is missing or different. |
| 🔁 | Replaced. The original behaviour was swapped for something invented. It must be re-ported from the original, and anything new layered on top of it. |
| ❌ | Missing. Nothing implements it beyond the typetree vars (the object can be spawned and examined, nothing more). |
| ➕ | Added. Not in the original. The note says whether it follows the source it was taken from and the original codebase's intent. |

**Evidence**

| Mark | Meaning |
|---|---|
| R | Read side by side with the original during this audit. |
| C | Re-ported in a dedicated "Re-port ..." commit and the audit's proc coverage is high. Not re-read during this audit. |
| A | Audit numbers and name searches only. Treat the status as provisional and read the code before relying on it. |

**Audit numbers.** `tools/scripts/port-scripts/port_audit.py` parses every proc in the original `code/`
folder and checks whether the TypeScript class that would handle that type (via `engine/registry.ts`)
declares a method of the same name. Names are compared case-insensitively with underscores removed, so
`attack_hand` matches `attackHand`. Overall, **12,507 of 28,596 original procs (44% of proc body lines)
have a same-named method.** The number undercounts work done as data tables (reagents, status effects,
nanite programs, quirks) and UI handlers rewritten under new names, and it overcounts methods that exist
but behave differently. Use it to find where to look, not as a verdict.

```sh
python3 tools/scripts/port-scripts/port_audit.py ../vmstation-original --by-dir          # coverage per folder
python3 tools/scripts/port-scripts/port_audit.py ../vmstation-original --by-file         # coverage per .dm file
python3 tools/scripts/port-scripts/port_audit.py ../vmstation-original --missing code/modules/antagonists/changeling --min-lines 5
```

## Porting rules

These apply to all new work and to every re-port.

* **Faithful first.** The game must play the same as the original. Port the original procs, their numbers,
  messages, sounds and edge cases. Bugs whose intent is obvious (an exploit, a broken check) may be fixed;
  note the fix in the code. Anything new is built on top of a faithful port, never instead of one.
* **Native TypeScript, DM-style OOP.** Types are classes registered against their original type path,
  subtypes extend their parent's class, and procs become methods with the same name in camelCase. No
  DM-compatibility layers or classes that imitate BYOND built-ins.
* **Use the shared helpers the original used.** If a DM proc calls `do_teleport`, `do_sparks`,
  `create_portal_pair`, `playsound`, `explosion`, `addtimer` and so on, the port calls the TypeScript
  equivalent, never a hand-rolled substitute (see [the `do_teleport` bypasses](#teleportation-and-portals)).
* **Scripts for data, hands for behaviour.** Conversion scripts live in `tools/scripts/port-scripts/`
  (Python). Type vars, maps, icons, strings and tables are converted by script; behaviour is written by hand.
* **Lowest visibility.** Members are `private` or `protected` unless another file needs them. Exports are
  limited to what other modules import.
* **Enums over magic strings** wherever a closed set of values exists (job titles, event names,
  severities, factions, slots, teleport channels).
* **Professional TypeScript.** No `as any`, no `void unusedImport;` tricks, no `setTimeout` for game
  timing (use the master controller's timers so pauses, restarts and deletion are respected).
* **Browser native.** Nothing that only existed because of BYOND limits needs to be kept (popup windows,
  verb panels); in-game windows replace them. Gameplay stays the same.
* **Professional comments and logs.** Clear comments with occasional light humour like the original; no
  slang; plain log output.

## Codebase-wide problems

These cut across systems. Each re-port should fix them for the code it touches.

| Problem | Measure (2026-12-06) | Notes |
|---|---|---|
| String-keyed global event bus | 525 distinct `world.events.on/emit("...")` names, 916 call sites | Systems talk through untyped string events (for example `revFlashConvert`, `speedyRevolutionNukes`). Replace with typed signals (an enum of signal ids with typed payloads, like the original's `COMSIG_*`) or direct calls. |
| Components and signals not ported as a system | Original: 470 `SEND_SIGNAL` and 235 `AddComponent` call sites. TS: 8 `sendSignal`, 0 `addComponent`, 2 files in `game/components` | Component behaviour is scattered into one-off code. Missing outright (no implementation found by name or behaviour): `archaeology`, `beetlejuice`, `edit_complainer`, `empprotection`, `explodable`, `jousting`, `knockoff`, `magnetic_catch`, `mirage_border`, `ntnet_interface`, `paintable`, `punchcooldown`, `stationloving` (the nuke disk does not return to the station), `swarming`, `tactical`, `tether`. |
| Data tables instead of classes | Species, status effects, sects, nanite programs, most reagent effects, events, jobs, the ancient coronavirus | The original uses one type per thing with overridable procs. Several systems were flattened into object literals keyed by string ids. These should become class hierarchies registered by type path. |
| Visibility | About 224 `private` and 10 `protected` members out of roughly 26,000 | Almost everything is public. |
| Casts and placeholders | 210 `as any`, 97 top-level `void name;` statements | Mostly silencing type errors or unused imports. |
| Timers outside the master controller | 65 `setTimeout` calls left in `server/src/game`, most of them the original's `sleep`/`spawn` | The `addtimer` sites now use datum timers (see the Timers row); the rest are in rows still to re-port (traumas, hallucinations, cinematics, the cargo shuttle). |
| DM `round()` ported as `Math.round` | 581 `Math.round(` calls in `server/src` | One-argument `round(x)` in DM floors (the original's `FLOOR` macro relies on it); only `round(x, 1)` rounds to the nearest. The game modes' antagonist counts were fixed (traitor, brothers, changeling, traitor+changeling, devil, nuclear); other ports need checking. |
| Magic strings | 22 enums in the server | Job titles are repeated as string lists in at least six files; disease severity, sect ids, teleport channels and status ids are strings. |

## Priority list

The most visible regressions, roughly in the order they should be fixed. Each links to its row.

1. [Game mode framework](#game-mode-framework): ported, including the round end report (`roundend.dm`) and the station state check; `replace_jobbaned_player` remains.
2. [Revolution](#revolution): done.
3. [Reagents](#reagents): done. Every reagent category is ported as classes; only the blob strains' reagents still go through `effects.ts`.
4. [Teleportation](#teleportation-and-portals): done.
5. [Bible and chaplain](#chaplain-bible-and-sects): done.
6. [pAI](#pai): done.
7. [Random events](#random-events): done.
8. [Nuclear operatives](#nuclear-operatives): done.
9. [Jobs](#jobs): done.
10. [Admin tools](#administration): about 1,500 lines against roughly 20,000.

---

## Engine and core

| System | Status | Ev. | Notes |
|---|---|---|---|
| Type registry and typetree | ✅ | R | `dm2types.py` extracts every type and var default into `server/data/types`; `registerType` walks up the path like the original's inheritance. |
| Map conversion and loading | ✅ | A | `dmm2json.py` converts all maps to formatted JSON. Map templates, ruins and shuttles load. |
| Icons, sounds, strings | ✅ | A | `dmi2sheet.py`, `copy-assets.sh`, `sfx2json.py`. |
| Atoms (`game/atoms.dm`) | ✅ | A | Core procs exist. `handle_ricochet` is on atoms. The projectile's ricochet roll is in its hit path (ricochet_chance, ricochets_max, CHECK_RICOCHET_1, reflect_range_decrease), and the reflective blob uses it. `CheckParts` moves crafted parts into the result, with overrides calling it first. `onCentCom`, `onSyndieBase` and `onAwayMission` are in `levels.ts`. Atoms answer `returnAir` where they hold air, as breathing and meters expect. The multi-z hooks belong to the Multi-z row. `onCentCom`'s pods in endgame transit wait on escape pods' launch states in the Shuttle core row. |
| Movables (`game/atoms_movable.dm`) | ✅ | R | `engine/movable.ts` has `move_force.dm` (the defaults, ratios and named forces), `move_resist`, `move_force` and `pull_force` from the typetree, `can_be_pulled` (the cult bastard sword never; a living mob not while buckled to something with `buckle_prevents_pull`), `force_push`/`force_pushed` and `move_crush`/`move_crushed` (an obj gives way to both, taking `collision_damage`), `ConveyorMove` (effects, ghosts and conscious fliers excepted; the belt calls it), `movement_type` with `setMovetype` (fliers from the typetree, angels, flight suits and ventcrawlers set it; lava, chasms, slips, mines, caltrops, mousetraps, footsteps and the floor-is-lava weather read it), `moving_diagonally`, the pass flags, and the language procs (`grant_language` and friends, `get_default_language`, `get_random_understood_language`, `remove_all_languages`, `copy_known_languages_from`) on every movable. `Move_Pulled` compares the puller's real `move_force`; the AI's floor bolts toggle its `move_resist`. Throwing is the original's: `throw_at` (momentum, the pre- and post-throw signals, `throwing` and `world.flying`) and `safe_throw_at`, `/datum/thrownthing` ticked by SSthrowing at its 0.5 ds wait (the Bresenham step with `diagonal_error`, making up missed ticks, `hitcheck`, `finalize` onto the target or the floor, the callback, and pausing for timestops), `Bump` handing the hit to `hit_atom`, `throw_impact`/`hitby` down the atom, obj, item and mob chains (no-gravity bounce, obj damage, hot items igniting, bulky items pushing), the item's `throw_at` (not with NODROP; `thrownby`, the landing pixel offset) and every type's override (bolas and the energy bola, the cult spear and mirror shield, Mjolnir, the bananium sword and shield, the punching glove, the charger guardian, the hunter's pounce, the legion knockback, the ninja katana's recall, pies, bulbs, dodgeballs, grown items, bluespace crystals, facehuggers, ectoplasm, the disposal bin, holohoop, mousetrap, stacks merging, lava, the grille's tesla arc, the Durand's shield, the mining mobs, securitrons and honkbots). Carbon `throw_item` (the pacifist's gentle let-go and set-down), `throw_impact` (walls and other people) and throw mode are ported. The multi-z procs belong to the Multi-z row. |
| Multi-z (open space, stairs, z-falling) | ❌ | R | Only used by the debug `multiz.dmm` map in the original. Low priority. |
| Mob movement (`mob_movement.dm`) | ✅ | R | `client/Move` is `Living.relayMove` in order: `notransform`, death ghosting, `incorporeal_move` (`Process_Incorpmove`: basic, the ninja's shadow leap with two trailing shadows, and the jaunt barred by salt (revealing and stunning a revenant), `NOJAUNT_1` and blessings; the revenant and the scouting guardian use it), remote control, `Process_Grab` (an aggressive grab restrains, `resist_grab` with the stamina cost and the two-second move delay), the buckled relay, mobility, the container relay, `Process_Spacemove`, the `MOVEMENT_DELAY_BUFFER` cadence, confusion turning the step, the doubled diagonal delay, ending a throw, `user_movement_hooks` (the flight pack) and turning round to drag something dense. Non-living mobs just step. `restrained(ignore_grab)` follows the original (carbons, the straitjacket, the watched statue). The body-zone hotkeys are in `game/keybindings.ts`; `drop_item` and walk/run are bound there too. The z-move verbs belong to the Multi-z row. |
| Click handling (`_onclick/`) | ✅ | R | Re-ported from `click.dm`, `item_attack.dm`, `other_mobs.dm`, `cyborg.dm`, `ai.dm`, `observer.dm`, `drag_drop.dm`'s reach rules and `telekinesis.dm`. `game/click.ts` is `/atom/Click()` and `DblClick()`: the view check, COMSIG_CLICK (`atomClick`, which the entertainment telescreen's `BigClick` listens for), then the mob's `ClickOn()` or `DblClickOn()`. `Mob.clickOn` (engine/mob.ts) keeps the original's order: the `next_click` throttle, `check_click_intercept` (the client's, then the mob's `click_intercept`: targeted spells, the AI's malf abilities, neurotoxin, the judicial visor, turret controls, the camera), `notransform`, COMSIG_MOB_CLICKON (the clown car's cannon cancels it), the modified clicks (shift+middle points, ctrl+shift, middle, shift, alt, ctrl, each forwarded to the atom), `incapacitated(ignore_restraints)`, facing, `next_move`, `IsObscured`, the mech's `click_action`, `RestrainedClickOn` with the handcuffed cooldown, throw mode, using the held item in hand, `DirectAccess`, `loc.allowClick`, `CanReach` (the breadth-first search through storage to `INVENTORY_DEPTH`, the tool's `reach` with a dummy stepping toward the target, COMSIG_ATOM_CANREACH) and then the melee chain (`tool_attack_chain`, `pre_attack` with COMSIG_ITEM_PRE_ATTACK, `attackby` with the attachments, `afterattack`) or `UnarmedAttack`, otherwise `afterattack` at range or `RangedAttack`. `item_attack.dm`'s `/mob/living/attackby` calls the item's `attack()` whatever the intent, and `/obj/item/attack` has the NOBLUDGEON and pacifist checks and the tap of a harmless item at `get_clamped_volume()`; a harmless hit is only remarked on when the item has attack verbs. Machines built on a machine board come apart through `default_deconstruction_crowbar` from the base `crowbar_act` (the original calls it from each machine's own handler). `UnarmedAttack` per mob: humans (the missing arm, the gloves' `Touch` before the hand, mutations, COMSIG_HUMAN_MELEE_UNARMED_ATTACK, COMSIG_ATOM_ATTACK_HAND), monkeys `attack_paw`, aliens and larvae, slimes, simple animals (dextrous ones use their hands; `attack_animal` everywhere else, with the obj's `attack_generic`, the friendly verb, `force_threshold` and the animals' armour), hostile mobs (`AttackingTarget`), drones (`attack_drone`), the AI and cyborgs (`attack_ai`, `attack_robot`, the `ai_*` and `borg_*` modified clicks with the airlock's, APC's and turret control's overrides), bots, guardians, constructs, swarmers, the Eminence (its examine quirk kept), the regal rat and rats eating cheese, the true devil, brains and pAIs. `RangedAttack` for humans (the gloves, mutations, moving the pulled thing). Observers: the modified clicks, `attack_ghost` and the double click (re-enter, orbit or jump). `MiddleClickOn` stings for changelings, swaps hands for drones and cycles cyborg modules; `AltClickOn` stings too. `pointed()`: the pointer on the tile with the pointee's offsets, the living's incapacitation and death coma checks and message, the ghost's deadsay. Surgery steps run from carbons' `attackby` and `attack_hand` (and a dead slime's), drapes and the bedsheet start procedures through `attack`. HUD inventory and storage clicks go through `ClickOn`. Not like the original: the xenobiology console's remote clicks are a `remoteClick` event rather than the slime, turf and monkey click signals; the hostile AI's `AttackingTarget` takes the living only; cyborg modules are the two hands rather than three slots. Covered by `test/click.test.ts`. |
| Screen HUD (`_onclick/hud/`) | 🟡 | A | Inventory, intents, alerts, action buttons exist. `show_hud`'s three styles cycle with F12 (the reduced HUD keeps the hands, the intent switcher at `ui_acti_alt` and the info displays; neither keeps the alerts or action buttons), and humans have "Toggle hotkey buttons" for the resist and throw buttons. Parallax is partial; radial menus exist on the client. Fullscreen overlays (damage, crit, blind, flash) need checking. |
| Master controller and subsystems | ✅ | A | Rewritten natively at 20 ticks per second. Several systems bypass it with `setTimeout` (see above). |
| Timers (`SStimer`) | ✅ | R | `engine/datum.ts` re-ports `controllers/subsystem/timer.dm`: `addTimer(fn, deciseconds, flags, key)` on any datum with the `TimerFlag` enum (`Unique` with its hash of owner, key, wait unless `NoHashWait`, and the client-time flag; `Override`, which only does something with `Unique`, as in the original; `Stoppable`, the only kind that returns an id; `Loop`, rescheduled before it runs), the one-tick minimum wait, `deltimer`, `timeleft` (deciseconds), timers deleted with their owner, and `globalProc` for `GLOBAL_PROC` callbacks. Timers run on real time rather than `world.time`. Mutations, actions, proc holders (spells), subsystems, camera chunks and round events are now datums, so their `addtimer` calls belong to them. The `addtimer` sites that were raw `setTimeout` calls now use it: door autoclose, scan gates, the infinite closet and disco ball, slime extract reactions, the crusher, the kinetic accelerator's reload, the chronosuit, cult portals, barriers, blood targets and the apocalypse rune's HUD return, pirates, malfunction hacking, overload and override, the lockdown reset, the fire alarm's area sweep (SSobj) and the burglar alarm, broken light sparks, beams, gibtonite ore, mutations' timed removal and chromosome, epilepsy, the genetic spells, abyssal gaze, the pAI request cooldown, the contract victim's return, marauder scaling, the armaments cooldown, the slab ability's cleanup, the shuttle curse's `block_recall`, the RTG overload, C4, antigravity grenades, the camera cooldown and flash (`flash_lighting_fx`), camera chunk updates (`UPDATE_BUFFER`), law change announcements, the RCD's detonation, cable deletion, ghost role retries, the fugitive hunters, quirks' `post_add`, THERE CAN BE ONLY ONE, explosion smoke, akimbo fire, spacetime distortion and the Ark's portals. The holodeck's LateInitialize follows the lateload hint. `game/looping_sound.ts` re-ports `/datum/looping_sound` (the kinds' vars from the typetree, weighted and nested sound lists, start, mid and end sounds, `max_loops`, direct output) and the geiger counter's clicks; the port generator, deep fryer, microwave, shower, fat sucker, supermatter, geiger counters and hardsuit helmets use it. The typetree keeps unresolved values up to 4000 characters (it cut them at 300). The remaining `setTimeout` calls are the original's `sleep`/`spawn`, or belong to rows not yet re-ported (the imaginary friend, hallucinations, cinematics, cargo shuttle). Covered by `test/timers.test.ts`. |
| Garbage collection (`SSgarbage`) | ✅ | A | Replaced by `qdel`/`destroy` and JavaScript GC, as intended. |
| Configuration | ✅ | A | Replaced by `appsettings.json`, `appsettings.testing.json`, `appsettings.local.json`. |
| Database (`SSdbcore`) | 🟡 | A | MariaDB with schema. Player age, playtime, bans, polls and notes are stored. `SSblackbox` is in `game/blackbox.ts`: `record_feedback` with its five kinds (nested tallies never merging a count into a list, associative values made text unless lists), the format versions, `Seal`, `LogBroadcast` from the radio, `ReportDeath` with the first death and the death row (`special`, `lakey`; the suicide flag is never written, as in the original's misspelt binding), the ten-minute population poll into `legacy_population` with playtime, `FinalFeedback` (unresolved ahelps, PDA and request console counts) and the feedback table at shutdown. The gameplay, admin verb, admin toggle and secrets feedback sites are wired wherever the proc is ported. Missing: the BYOND and DM version records, the blackbox's VV protection, and the sites whose procs aren't ported (station charter, shuttle manipulator, wisp lantern, warp cube, dig sites, the destructive analyzer's node choice, the IC filter, the full ahelp ticket states, the preferences toggle verbs, testmerged PRs, time tracking). |
| Lighting | ✅ | A | Rewritten client-side with line-of-sight occlusion, by design. |
| Atmospherics (LINDA, gas mixtures) | ✅ | C | Re-ported in d2197054. |
| Explosions | ✅ | R | `game/explosion.ts` follows `datums/explosion.dm`: the stoplag before it runs, the bomb cap with the level's multiplier (lavaland double, Reebe half), the sounds, far sounds and camera shake by distance, the fireball and smoke, flashing viewers, the spiral of turfs with reactionary blocks, contents at the epicentre, hotspots, `ex_act` by severity, items thrown, and the doppler arrays; `dyn_explosion` takes `silent` and `smoke` (smoke by default). `ex_act` re-checked against every override in the original: `/obj/effect` (whatever set it off, or by chance), abstract effects, landmarks, temporary visuals, decals (wiped by any blast), cleanables (reagents' `on_ex_act` first), the gibs, glowing goo, robot debris and alien gibs that survive, shreds, the bloodcrawl holder, doors (one step worse), blast doors (ignore light), the freezer's first explosion, closets' `contents_explosion` at full strength (it was softened), chem dispensers and ChemMasters (ignore light), the clone pod ejecting, the mining vendor and ORM's sparks, admin reflectors, fuel tanks, ore and sand, megafauna (brute by severity, the drake and Bubblegum's exceptions), the gravity generator and the cockroach. The invented bomber log entry is gone. Not ported with their objects: the chameleon projector's dummy, the latex balloon, the supermatter sword, the warp cube, the password door, the magical energy cannon, the mini Nar'Sie, the chrono field, the blast wave, the insane clown, beach plating, and the explosive plastitanium wall (it needs the explosion datum list); the Check Bomb Impact debug verb and stopping explosions from the admin panel. Covered by `test/explosion.test.ts`. |
| Shuttle core (`modules/shuttle`) | ✅ | R | Template loading, docking and transit work. The emergency shuttle is re-ported in `shuttle/emergency.ts` against `subsystem/shuttle.dm` and `emergency.dm`: the `ShuttleMode` modes with igniting and stranded, `setTimer`, `modTimer`, `invertTimer`, `timeLeft` (an idle timer reads as the port's 100-decisecond `callTime`, so the crew-death autocall only hurries a shuttle already called), `getModeStr` and `getTimerStr` for the status displays and status panel, `request` with the alert-level coefficient and the 70% call trace, `cancel`, `requestEvac` (refuel delay, the mode refusals, a reason above green, deadchat, the shuttle_reason feedback, the admin TRIGGER CENTCOM RECALL link), `centcom_recall` with the admiral messages, `cancelEvac` and `canRecall`, `block_recall`, `CheckAutoEvac` (`EMERGENCY_SHUTTLE_AUTOCALL_THRESHOLD`), `autoEvac` from communications consoles and AIs, `register`/`clearHostileEnvironment` and `checkHostileEnvironment` (a stranded shuttle has no timer, so only a clear frees it), the lockdown keeping it at the station, `is_hijacked` by shuttle area and the Syndicate dock, `ShuttleDBStuff`. The console (`emergency_console.ts`) keeps the ID cards, its announcements, the stranded reset and the emag's ten random heads of staff. The communications console shows the call trace; the AI has the Call Emergency Shuttle button. Purchases from the communications console are ported (`shuttle/templates.ts`, the emergency templates of `datums/shuttles.dm` with their prices and descriptions; `prerequisites_met` for the Arena and Zeta, the Zeta unlocked by researching the alien technology node, the Arena never, as Bubblegum's unlock comes with a medal and there is no medal hub; the map's `allow_custom_shuttles`; `action_load` replacing the shuttle where it sits after `jumpToNullSpace`). Every other mobile port runs the generic `shuttle.dm` flow in `shuttle/shuttle.ts`: the `PORT_DEFAULTS` subtypes, `request` (ignition, call, recall), `check` (into its reserved spot of the transit level, docking, recharging), `canDock`/`check_dock` with the size and occupancy refusals, `initiate_docking`, `getStatusText`, the escape pods' red-alert or emag launch, `on_emergency_launch`/`on_emergency_dock` taking unlaunched pods to their CentCom docks with the emergency shuttle, and the `security_levels.dm` `modTimer` rules. Linkup numbers each template's port and calls `connect_to_shuttle` on what it carries (consoles, pod consoles' `pod_lavaland<n>`, airlocks, blast doors, buttons, mass drivers, igniters, flashers, crematoria, cameras, shuttle status displays, the shuttle docker); `/obj/docking_port/stationary/random` docks are placed on the lavaland surface. `SSshuttle.moveShuttle` returns 0 for a request that failed its dock check, as the original does. `movement_force` is applied after every move (`lateShuttleMove`: loose things thrown towards the way it came, or its preferred direction on arriving from transit; the unbuckled paralysed), with the templates' own forces from `post_load` and the emagged emergency console's 60/20. Hyperspace ripples (`shuttle/ripple.ts`) show on the landing spot for the last ten seconds of a flight, a recall's included, and the emergency shuttle's own check; `initiate_docking` checks the dock and `canMove` unless forced and clears the ripples. The Shuttle Manipulator (`admin/shuttle_manipulator.ts`) has the status rows (JMP, Fly, Fast Travel), the templates by port (`shuttle/templates.ts` now holds all of `datums/shuttles.dm`, keyed by shuttle id, so the advanced infiltrator stands in for the basic), and Preview and Load through `load_template` and `action_load` (a previewed template is never linked up, a purchase loads its template twice, and a load with no existing shuttle and no backup shuttle refuses, as in the original); `admin_fly_shuttle` offers the docks, Infinite Transit, Delete Shuttle and Into The Sunset. The original's trade blockade only has comments where the cargo consoles would speak up. Covered by `test/shuttle_ports.test.ts` (run with lavaland), `test/shuttle_manipulator.test.ts` and `test/shuttle_special.test.ts`. The arrivals shuttle (`shuttle/arrivals.ts`) is a mobile port of its own against `arrivals.dm`: perma-docking, the hull breach at the seats grounding it until the air is safe, `PersonCheck` and `NukeDiskCheck`, the launch cancelled from transit if someone got aboard, `SendToStation` within the `ARRIVALS_SHUTTLE_DOCK_WINDOW` config, the welcome and the arrival announcements held until it docks, `RequireUndocked` for late joiners and the `ARRIVALS_SHUTTLE_REQUIRE_SAFE_LATEJOIN` refusal (`new_player.dm`), and the admins' Fly or Retarget. The navigation computer (`shuttle/docker.ts`) is re-ported against `navigation_computer.dm` on the advanced camera console base: the footprint from the shuttle's tiles, rotation, `checkLandingSpot`/`checkLandingTurf` with the map edge, the whitelisted turfs, `get_dock_overlap` against every dock's `return_coords` and the locked level traits, Jump to Location over the `jumpto_ports` docks (their levels added to `z_lock`, and the dock a template loads at added by `connect_to_shuttle`) and the navigation beacons (`shuttle/navigation_beacon.ts`, `spaceship_navigation_beacon.dm`: locked by an EMP or a multitool, renamed `Beacon_...` with the panel open; the first beacon on a locked level ends the list, as in the original), the designate time with its abort, the view range, and the old custom port marked `delete_after` and deleted once its shuttle flies off it (kept under an internal id where the original left it with none). Hidden shuttles (the infiltrators) hide the turfs they land on (`hidden_shuttle_turfs`, kept by place since our turfs are replaced when they change): consoles that can't see hidden ports are shown those turfs as they were, and a landing on them or on a hidden port's bounds is refused as an "Unknown object" only when designated. Landing follows `toShuttleMove`: the living are unbuckled and gibbed with the "slams into" message, other mobs are left alone, loose things are pushed a step the way the shuttle faces, singularities short of Nar'Sie are skipped, and anchored things are deleted. The templates' special objects (`shuttle/special.ts`, `special.dm`): the Wabbajack statue, a welded energy cannon (`challenge.dm`'s `/obj/machinery/power/emitter/energycannon`, in `power/engine.ts`) that opens its eyes while two altars hold sleepers, the altars within four tiles sending the living on them to sleep, glowing purple and dreaming, with the ghost grabbed back; the bar staff (the godmode drone and barmaid, the bar's access on their internal cards, which every simple animal now carries as `access_card` with `get_idcard`); the bar that boots off and paralyses anyone but a roundstart bartender or someone with that access; and the luxury shuttle's ticket booth, charging the fare from an ID's account or from cash and holochips, keeping the original's quirks (a short account is emptied with nothing credited, and overpaying in cash takes the money and never lets the passenger through, as the original's change runtimes). The Assault Pod Targeting Device (`shuttle/assault_pod.ts`, `assault_pod.dm`) sets a Landing Zone dock in a chosen area for the steel_rain consoles, and the pod lands with the explosion sound. Difference: the manipulator shows no mode for a landing or recharging shuttle where the original's `shuttlemode2str` crashed the panel. A CentCom recall and the Highlander call pass no signal origin where the original passed a number. |
| Space management and z-level traits | ✅ | R | `game/space_transition.ts` re-ports `space_level.dm` and `space_transition.dm`: each level's linkage (the station, deep space and the empty level crosslinked, the rest unaffected), `setup_map_transitions` laying the crosslinked levels out at random on a grid sized by every level, neighbours set both ways, and every space turf in the four `TRANSITIONEDGE` blocks given its destination on the neighbour that way or, with none, the furthest level the other way (so a level can lead back to itself, as in the original; overlapping corner blocks take the later side). `/turf/open/space/Entered` follows the destination unless pulled or `can_be_z_moved` is off, edges in towards the centre past dense turfs and shuttles (logging after 100 tries), brings the pulled thing along behind and keeps pulling it, and drifts on; ghosts clicking an edge go where it leads. The invented random-level drift is gone. The level kinds stay one trait per level (`levels.ts`), with the bomb cap multipliers in `explosion.ts`. Differences: the empty level is made when first needed and the layout is redone then; the mirage border component is not ported; turf reservations belong to the Shuttle core row (transit uses its own levels). Covered by `test/space_transition.test.ts`. |
| Weather | ✅ | R | `game/weather.ts` re-ports `datums/weather` and `controllers/subsystem/weather.dm`: `Weather` is a datum taking its type's vars from the typetree, with the telegraph, main, wind-down and end stages on its own timers (the duration rolled between the bounds), `get_areas` of the area type less the protected types, the stage messages and sounds to players on the levels, `can_weather_act` with `weather_immunities` on every living mob, and the stage overlay over the view of those in its areas. The types are classes: acid rain (`acid_act` against the averaged acid armour), the ash storm (`is_ash_immune` through mechs, `get_thermal_protection` and immunities up the containers; the four looping winds sent straight to the outdoor and indoor areas) and the emberfall, the floor is lava, the radiation storm (averaged rad armour, mutations, `rad_act`, the status displays' radiation alert and the all-clear, with space no longer left out) and the snow storm. `SSweather` keeps `eligible_zlevels` from each type's probability and target trait, starts the weighted pick at once and makes the level eligible again after five to ten minutes plus the longest duration, with `next_hit_by_zlevel` for barometers; it fires only while the round runs. `run_weather` takes a type or a name. The barometer follows the original (barometer-predictable weather of the exact area type; `next_hit_time` is never set). Golems add and remove their immunities. Not ported: the area overlay's colour and layer (the client shows the overlay only). Covered by `test/weather.test.ts`. |
| Persistence (`SSpersistence`) | ✅ | R | Every load and save of `SSpersistence` is ported. Poly: memory in `parrot.ts`, and `LoadPoly` exporting the phrases through `twitterize` (`game/twitterize.ts`, under `LOG_TWITTER`). Chisel messages (`soapstone.ts`), trophies (`display_case.ts`) and photo albums and frames (`photography.ts`). Recent modes (`gamemodes/recent_modes.ts`): the last three rounds' modes saved to `RecentModes.json`, with `REPEATED_MODE_ADJUST` cutting their weights in `get_runnable_modes`. Antagonist reputation (`game/antag_rep.ts`): `USE_ANTAG_REP`, `ANTAG_REP_MAXIMUM`, `DEFAULT_ANTAG_TICKETS`, `MAX_TICKETS_PER_ROLL` and antag_rep.txt's `ANTAG_REP` entries, each job's `antag_rep` banked at EquipRank and cleared by ResetOccupations, the weighted `antag_pick` raffle, the roundstart logout report taking the gain from players who were AFK, dying or dead, and the bank saved to `AntagReputation.json`. Randomized recipes (`reagents/randomized.ts`): the secret sauce rolled from food and plant reagents in a bucket at a random temperature, `chem_recipes_do_conflict`, `RandomizedChemRecipes.json` (with the original's round-time timestamp, so a new recipe is rolled every round) and the old recipe paper, hidden from ghosts. |
| Error handler, TGS, Discord, Goonchat | ✅ | A | BYOND/TGS-specific; intentionally replaced by the native server, console and chat. |

## Game modes and antagonists

### Game mode framework

| System | Status | Ev. | Notes |
|---|---|---|---|
| <a id="game-mode-framework"></a>`game_mode.dm` | ✅ | R | `gamemodes/game_mode.ts`: `GameMode` with `can_start`, `pre_setup`, `post_setup`, `required_players`/`required_enemies`/`recommended_enemies`, `restricted_jobs`/`protected_jobs` with the protect-roles options, `required_jobs`, `enemy_minimum_age`, `antag_pick` with antagonist reputation, `make_antag_chance`, `check_finished` with continuous and midround options, `convert_roundtype`, `are_special_antags_dead`, `check_win`, `OnNukeExplosion`, `set_round_result` (mode result and the news report enum), `special_report`, `generate_report`, `send_intercept` with false reports, station goals and the roundstart logout report. Modes register by config tag (`registerGameMode`); `config/game_options.txt` supplies the probabilities, population limits, continuous and midround lists. The ticker (`ticker.ts`) gives lobby players minds, picks secret by weight or the forced mode, runs `pre_setup` then `DivideOccupations` and `validate_required_jobs`, reverts to the lobby on failure, spawns preassigned roles (wizards, operatives, servants) at the mode's spawn points, records crew, announces (or lists the secret possibilities), runs `post_setup`, gives latejoiners `make_antag_chance` while the shuttle is less than halfway, and ends the round from `check_finished` with `set_round_result`. The round state the modes read lives in `gamemodes/round_state.ts`. `roundend.dm` and `station_state` are ported (see the ticker row). Missing: `replace_jobbaned_player`. |
| Mode list | ✅ | R | Every original `config_tag` is a `GameMode` subclass in `gamemodes/`: extended and secret_extended (`extended.ts`; announced extended authorizes every station goal), traitor, traitorbro, traitorchan and internal_affairs (`traitor.ts`), changeling (`changeling.ts`, with the changeling team objectives), nuclear and clownops (`nuclear.ts`; clown ops swaps in the bananium bomb), revolution, extended_revolution and speedy_revolution (`revolution.ts`), cult (`cult.ts`), clockwork_cult (`clock_cult.ts`), wizard (`wizard.ts`), monkey (`monkey.ts`), devil and devil_agents (`devil.ts`), meteor (`meteor.ts`), sandbox (`sandbox.ts`). Plus gang (added, `gang.ts`). `gamemodes/index.ts` loads them all. Covered by `test/gamemodes.test.ts`. |
| Objectives (`objective.dm`, 96 procs) | 🟡 | R | `antag/objective.ts`: the `Objective` base (owner or team, `find_target` with role and exclusion filtering, latejoiner preference, `update_explanation_text`, `considered_alive`/`escaped`/`afk`), assassinate, internal assassinate, mutiny, maroon, debrain, protect, protect nonhuman, hijack, block, purge, robot army, escape, escape with identity, survive, exist, martyr, nuclear, steal (with the special items), protect object, destroy AI, download research and custom. Changeling (`absorb`, `absorb_most`, `absorb_changeling`, the `changeling_team_objective` impersonations), devil, abductor, cult (sacrifice, summon), revolution, sentient disease, revenant and pirate objectives live with their antagonists. Every antagonist now builds its objectives from these classes. `capture` lives with the ninja. `admin_edit` is ported for every objective with one (the simple target pick for assassinate, maroon, debrain, protect and escape with identity; steal with its custom type search; download, capture and absorb counts; the destroy AI pick; custom text), and `generate_admin_objective_list` is the traitor panel's (see Minds). Missing: the escape-alone objective, objective updates when a target leaves the round. |
| Minds (`datums/mind.dm`) | 🟡 | R | `game/mind.ts`. Ported: the mind datum (key, name, current, active, memory, assigned and special role, holiness, enslavement), `mind_initialize`/`sync_mind` on login, `transfer_to` (antagonist datums, spells and ghosts follow; used by borging, MMIs, cloning, transformations, mind swap, slime splitting, the devil's forms and the dice servant), `add_antag_datum`, `remove_antag_datum`, `has_antag_datum` with subtype checks, `get_all_objectives`, `announce_objectives`, `store_memory`, `enslave_mind_to_creator`. Spells still live on the mob and move through the `mindTransferred` event rather than `mind.spell_list`. The traitor panel (`admin/traitor_panel.ts`, with `admin/antag_panel.dm`): the name, key, assigned role (editable from `get_all_jobs`), special role and special statuses; one section per `antagpanel_category`, held categories first, with add links (greyed out when `can_be_owned` fails) or the held datum with Remove, its `get_admin_commands` links, `antag_panel_data`, objectives (add, edit or replace in place, delete, toggle completion, announce) and memory; the Enabled/Disabled in Prefs note; the uplink (give, take, set telecrystals with R_FUN); the common memory; undress and the silicon unemag links (the cyborg's "Unemag" never matches, as in the original). `admin_add` and `admin_remove` send the original admin messages; `/datum/antagonist/custom` asks for its name. Every antagonist class is registered with its original type, so the categories and `show_in_antagpanel` come from the typetree. Opened from the player panel, Check Antagonists' Show Objective and the Show Traitor Panel verb. Covered by `test/traitor_panel.test.ts`. Missing: `make_Traitor` style helpers beyond the ones each antagonist module has, `remove_*` conversion helpers, `has_objective` by type in admin tools, `get_ghost`/`grab_ghost` on the mind, cryo and suicide memory, the `martial_art` holder (still on the mob). |
| Antagonist datum and team (`antagonists/_common`) | 🟡 | R | `antag/antag.ts`. `AntagDatum` and `AntagTeam` extend `Datum` (timers). The datum belongs to a mind (`owner`), with `can_be_owned`, `specialization`, `on_gain` (greets unless silent, innate effects, moodlet), `on_removal`, `on_body_transfer`, `create_team`/`get_team`, `roundend_report` with header and footer, `admin_add`/`admin_remove`, admin commands, `antag_panel_data`. `/datum/team` is `AntagTeam` with members as minds, `add_member`/`remove_member`, `is_solo` and its own round end report; abductors, blood brothers, ash walkers, revolution, nuclear operatives and the clockwork cult use it. The antag HUDs (`antag/antag_hud.ts`, from `antag_hud.dm` and the antag entries of `datums/hud.dm`): one `AntagHud` per `ANTAG_HUD_*`, plain or hidden, with `join_hud`/`leave_hud` keeping the mind's `antag_hud` and `team_antag_hud`, `add_hud_to` with `ADD_HUD_TO_COOLDOWN` and its queue, `set_antag_hud` on the body's one image (so a mind transfer's team icon state, set last, blanks a new body without a team HUD, as in the original), `transfer_antag_huds` from `transfer_to` and its `leave_all_antag_huds` looking at the new body; teams with `has_hud` (blood brothers) get their own HUD in `add_member`/`remove_member`. Each datum joins as the original's `update_*_icons_added` does: cult, clockwork, rev and head rev, operatives, wizards and apprentices, fugitives and hunters on the shared HUDs; traitors, changelings, ninjas, abductors and abductees, brothers (never left), sintouched and obsessed on the hidden ones; the devil and soulless HUDs are never joined, as their procs are never called. The icons draw through `huds.ts`, every player gets every antag HUD at round end, and admins have Toggle Combo HUD. `remove_all_antag` (the positronic brain) is ported in `antag/remove_all_antag.ts`. Missing: teams for gangs and monkeys, the admin team panel's custom team HUD (no team panel). Covered by `test/antag_hud.test.ts`. |
| Check antagonists panel | ✅ | A | `admin/check_antagonists.ts`, the "Check Antagonists" admin verb. The Round Status window shows the mode (and replacement mode), round duration, emergency shuttle (call, send back, edit the ETA), the continuous round and midround antagonist settings, end round (two confirmations), delay round end (with a reason), CTF, reboot and the player counts. Below that is `build_antag_listing`: team sections, then the solo antagonists sorted by round end category, with gamemode heroes first. The listing hooks (`antag_listing_name`/`status`/`commands`/`entry`, `is_gamemode_hero`, `show_name_in_check_antagonists`, `get_team_antags`) live on `AntagDatum` and `AntagTeam`. Overrides: blob progress, devil true name, changeling ID and xenobio, head revolutionary leader, blood brothers, the revolution's heads of staff report, the nuclear team name and disk report, traitor/revolution/nuclear heroes. Show Objective opens a read-only view of the mind's roles, objectives and memory, because the full traitor panel (`mind.traitor_panel`) is not ported. The cult team's hero override is ported with the team, and the Check Teams link is left out because `check_teams` is not ported. Living antagonists are counted from the mind's antagonist datums, not `special_role`. |

### Antagonists

| Antagonist | Status | Ev. | Notes |
|---|---|---|---|
| <a id="traitor-and-uplinks"></a>Traitor and uplinks | ✅ | R | Re-ported natively. `antag/traitor.ts`: the traitor datum (human and AI kinds, employer, objectives forged as `forge_human_objectives` with the document exchange, hijack and martyr chances, AI objectives, law zero and the syndicate radio key for AIs with the malfunction modules, the clown mutation removal, codewords, the round end report with the uplink purchases and the "badass" bonus, and the codewords footer) and `equip_traitor` with the uplink spawn preference (PDA, radio or pen). `antag/objective.ts` adds the exchange and backstab objectives, and `antag/codewords.ts` ports `generate_code_phrase` with traitors hearing the words highlighted. `uplink/uplink.ts` ports `/datum/component/uplink` as an item attachment (ringtone, frequency and pen rotation unlocks, failsafe codes, locking, telecrystal loading and refunds, implants, merging), the uplink devices, telecrystals and the F.R.A.M.E. cartridge. `uplink/uplink_items.ts` builds the stock from the typetree with discounts, sales, `limited_stock`, `player_minimum`, restricted roles and species, game mode filters, surplus crates and random items; `uplink/purchase_log.ts` ports the purchase log. Missing: the captain's fountain pen reskin (no reskin system) and the illegal tech research hook beyond the existing node unlock. Covered by `test/traitor.test.ts`. |
| Traitor contractor kit | ✅ | A | `antag/contractor.ts` ports `syndicate_contract.dm`, `contractor.dm`, the contract half of `datum_traitor.dm` and the contract uplink program: the contract kit (with its three random extras and the guide), the syndicate hard drive that keeps the traitor's data, logging in (six contracts per login with the 30 TC floor), accepting and aborting, extraction at the dropoff, the extraction pod taking the target (payout, alive bonus, two rep, belongings held, the victim narrative, the cargo ransom and the contractor's cut, the return pod after four minutes or a heart attack if nowhere to land), redeeming telecrystals, the contractor hub (pinpointer, fulton kit, reinforcements with the support unit datum, blackout) and the round end section. `cargo/supplypod.ts` gains `stay_after_drop`, the extraction pod's send-up to the holding facility and `GLOB.holdingfacility`; closets gain `MouseDrop_T` stuffing. The tgui screen is drawn as program HTML. The contractor round end only runs for traitors with contract data, where the original would read a null hub. Covered by `test/contractor.test.ts`. |
| Internal affairs | ✅ | R | `antag/internal_affairs.ts` ports `internal_affairs.dm`: the agent datum on top of the traitor (Nanotrasen employer, the 20% Syndicate external affairs agents with an extra objective, the cover story greeting), the internal assassinate and destroy objectives from the mode's target ring, the integrated agent pinpointer status effect, `iaa_process` on the new `SSprocessing` subsystem (taking over an eliminated agent's targets, the last agent standing turning to martyrdom, the escape objective coming back when a target survives). `gamemodes/traitor.ts` keeps the ring on the game mode's `targetList` and gathers latejoin agents into rings of three or four. Covered by `test/internal_affairs.test.ts`. |
| Blood brothers | ✅ | R | `antag/brothers.ts` and `gamemodes/traitor.ts`: `/datum/team/brother_team` (meeting areas each handed out once, the surname name, `forge_brother_objectives` with the 10% hijacker, `BROTHER_OBJECTIVES_AMOUNT` and the extra objective for a team of three, the round end report, `antag_listing_name`) and `/datum/antagonist/brother` (the mode's `brothers` list, special role, shared objectives, the alert sound, the greeting naming the others, the meeting area in memory, removal, the panel data with the original's stray bracket, and `admin_add` choosing the other brother from the living). `traitor+brothers` makes `round(num_players() / BROTHER_SCALING_COEFF)` teams, floored as in DM, and keeps them in `brother_teams`. The team HUD shows the brothers each other; the hidden brother HUD is joined in `finalize_brother` and never left. Covered by `test/brothers.test.ts`. |
| <a id="changeling"></a>Changeling | ✅ | R | Re-ported natively across `antag/changeling.ts` (the datum, DNA profiles and flesh disguises, the cellular emporium, the chemical and sting HUD, the hivemind, BZ metabolites, objectives), `antag/changeling_powers.ts` (every power in `powers/`: absorb, adrenaline, augmented eyesight, biodegrade, chameleon skin, digital camouflage, reviving stasis, fleshmend, last resort, hivemind comms/upload/download, human and lesser form, hive link, mimic voice, anatomic panacea, pheromone receptors, regenerate, resonant and dissonant shriek, spread infestation, strained muscles, transform), `antag/changeling_stings.ts` (transformation, false arm blade, extract DNA, mute, blind, hallucination, cryogenic), `antag/changeling_mutations.ts` (arm blade, tentacle, shield, organic space suit, chitinous armour) and `mobs/animals/headslug.ts` (the headslug and its egg). Each power is a `ChangelingPower` subclass; readapting, DNA storage limits and protected profiles work as in the original. The hidden changeling HUD and the admin listing name with the changeling ID are ported. Covered by `test/changeling.test.ts`. |
| <a id="revolution"></a>Revolution | ✅ | R | `antag/revolution.ts` and `gamemodes/revolution.ts`, re-ported from `antagonists/revolution` and `gamemodes/revolution`. Present: `RevolutionTeam` with one mutiny objective per head (rechecked every 30 seconds as heads arrive), promotion of a new head revolutionary when none is left (`update_heads`), head revolutionaries with a flash placed by `equip_in_one_of_slots`, the syndicate security HUD implant and the clown losing clumsiness, `can_be_converted` (heads, unconvertable minds and mindshields), flash conversion through the head revolutionary's datum, mindshield deconversion and resistance, deconversion when borged, the admin promote, demote and flash commands, the three modes (revolution, extended and speedy, which arms the nukes), the victory checks and the original round end report and news results. Deconversion by blunt head trauma comes from `combat/species_melee.ts`. The rev and rev_head icons on the shared revolution HUD. The original has no latejoin head revolutionaries or `enslave_mind_to_creator` deconversion. The HUD is covered by `test/antag_hud.test.ts`. |
| Cult of Nar'Sie | ✅ | A | Runes, blood magic, items, structures, constructs and Nar'Sie are present. The mode (`gamemodes/cult.ts`) is re-ported from `gamemodes/cult/cult.dm`: cultist scaling, `main_cult` made in `post_setup` with every cultist equipped through `add_cultist`, its objectives set once all are in, `check_cult_victory` through the team, and the news results. `antag/cult.ts` is re-ported from `cult.dm`: the cultist and master datums (team lookup, `can_be_owned` with `is_convertable_to_cult`, equipment into the backpack or pockets, innate effects with the cult faction, Nar'Sie's language, the bloodsense alert and the actions, the deconversion message, admin add/remove and the dagger and metal commands), `/datum/team/cult` (sacrifice objective with the target's flattened likeness, summon objective with its three spots, `check_size` with the red eyes, the examine line and the halos, the round end report), `add_cultist`/`remove_cultist` on minds, `make_Cultist` for the one-click admin button and `GameMode.cult`. `antag/cult_comms.ts` is re-ported from `cult_comms.dm` as action datums (`antag/cult_action.ts`, on the `Action` base): Communion and Spiritual Communion, Assert Leadership with `pollCultists` (`CULT_POLL_WAIT`, the vote, the three failures), the Master's Final Reckoning, blood mark (a proc holder; the image only the cult's clients see, `reset_blood_target`) and Eldritch Pulse, and the Dark Spirit's blood mark; the bloodsense alert (`alert.dm`) processes as its own screen alert object (sacrifice likeness, Nar'Sie, the arrows turned by `Get_Angle`, the construct following its master); the `cult_master` status effect's death rattle. Blood magic's Prepare action is now the original's `blood_magic` action datum. Nar'Sie marks and completes every cult. `antag/cult_runes.ts` is re-ported from `runes.dm`, `ritual.dm` and `rune_spawn_action.dm`: a class per rune with the typetree's vars (examine, the dagger's and null rod's erasing, `attack_animal` for shades, constructs and the angelic purge, conceal/reveal, `can_invoke`, the chant, invoke damage, glow and failure flash); the malformed rune; Offer (servants resisting, `do_convert` with the anti-magic shield and uncuffing, `do_sacrifice` with the soulstone capture and `GLOB.sacrificed`, `check_size`); Empower activating Prepare Blood Magic; Teleport (`GLOB.teleport_runes`, listkeys, the lava and space portals); Nar'Sie (station level, summon spots, the rend sound, the slow logged erase); Revive (choosing among several, validness checks, the AFK poll, the twitch); Barrier (`GLOB.wall_runes`, spreading, the five-minute timer and recharge, shimmer, superconductivity); Summon Cultist; Boil Blood (anti-magic, servants' stamina, the three burns and the hotspot); Spirit Realm (the `cult_ghost` status, the bleeding invoker, ascending as a Dark Spirit); Apocalypse (intensity, the EMP, the visions with their fade cycle, the security HUD's loss and return, the events including the anomaly runtime); silicons see runes as blood. The dagger's `scribe_rune` (rune names from the typetree, keywords, the summon, apocalypse and Nar'Sie checks with the final confirmation, announcement and sanguine shields). Constructs' Summon Rune actions are `create_rune` action datums. Also: `mob/visible_message`'s self message now reaches the mob, simple animals dispatch `attack_animal` overrides, and `actionsOf()` gives a mob's action datums. `antag/cult_magic.ts` is re-ported from `blood_magic.dm`: Prepare Blood Magic's `Activate` (the rune and runeless limits, choosing a spell or one to remove, the carving and bleeding), each blood spell as its own action datum with charges and the uses in its tooltip (Stun, Teleport, EMP, Shadow Shackles, Twisted Construction, Summon Equipment, Hallucinations with its proc holder and the cult-only sparkles, Conceal Presence over runes, structures, floors and airlocks, Blood Rites), and the hand auras through `attack` and `afterattack` (the stun's lights, forbearance and anti-magic messages, the teleport over every teleport rune, shackling, construction with the cyborg's MMI and the airlock's `narsie_act`, arming, blood rites' healing, draining, blood drawing and the greater rites); holy water removes the spells; the blood spear's Bloody Bond is its action datum. Covered by `test/cult_magic.test.ts`, `test/cult_items.test.ts`, `test/cult_runes.test.ts`, `test/cult_comms.test.ts`, `test/cult.test.ts`, `test/narsie.test.ts`. |
| Clockwork cult | ✅ | A | About 6,000 lines across eight files. The mode (`gamemodes/clock_cult.ts`) is re-ported from `clock_cult.dm`. Scripture is a class per type (`clock_scripture.ts`) that reads its vars from the typetree, with `clock_scripture.dm`'s run_scripture, the offstation penalty and the generals' complaints, the chant, channeled, create_object, construct and ranged_ability kinds, and the unconditional refund. `slab_abilities.dm` is ProcHolder subclasses (Kindle, Hateful Manacles, Sentinel's Compromise, Linked Vanguard, Judicial Marker). The slab follows `clockwork_slab.dm`: typetree quickbinds, the server-side bind prompt, the full Recollection and the charged in-hand overlay. Clockwork Armaments and Call Spear are action datums. The replica fabricator and `fabrication_helpers.dm` are re-ported, including the table-check return value. A dead cogscarab is reactivated through the drone's `try_reactivate`. |
| <a id="nuclear-operatives"></a>Nuclear operatives and clown ops | ✅ | R | `antag/nukeops.ts` and `gamemodes/nuclear.ts` re-port `nukeop.dm` and `nuclear.dm`: the operative datum (alias, equipment, code memory, spawn, extra telecrystals for small teams, admin commands), the leader (title, team naming, the code paper), lone, reinforcement and clown operatives, `/datum/team/nuclear` (syndicate name, tracked nuke, `disk_rescued`, `operatives_dead`, `syndies_escaped`, `get_result` and the round end report with the uplink purchases), the operative outfits' `post_equip`, and the nuclear and clown ops modes. The Declaration of War (`antag/nuclear_challenge.ts`, `nuclear_challenge.dm`): the base, player count, five-minute and moved-shuttle checks, the confirmations and custom declaration, the announcement, the 280 telecrystals split between the operatives' uplinks (to the hands of those without one, any remainder coughed up by Cayenne), the navigation consoles jammed on `jam_on_wardec`, the syndicate shuttle held twenty minutes, and the 25-minute refuel delay. `nuclearbomb.dm` is ported whole: the disk and keypad authorization (fake disks refused), the timer limits, safety, anchoring, arming at delta with the previous level restored, the countdown, the timer sound, the alarm and ten second delay with the round end check paused, the no-core dud, the off-station outcome and cinematic, `station_explosion_detonation`, the self-destruct terminal (no anchoring, nuke threat floors), the syndicate and beer bombs (keg tap, vent clog or beer foam), the plutonium core heist stages with their overlays, and the tgui layout. `items/theft_tools.ts` has the core, its sealing container and the thin screwdriver. The disk has the station-loving component (`components/stationloving.ts`: out-of-bounds and destruction relocation, secluded locations, no lich phylactery or instant summons), the Lone Operative weight drift, fake disk verification and its suicide. Nuke pinpointers have their disk, malf AI and infiltrator modes; the syndicate cyborg pinpointer tracks the nearest operative. Not ported: the supermatter sliver, scalpel and tongs (supermatter theft), and the cyborg pinpointer's unequip hook (no module unequip hook exists). |
| Wizard | ✅ | C | Re-ported with the spell system (1f2357e8). Apprentices, spellbook, artefacts and soulstones are high coverage. `/datum/team/wizard` is made by `create_wiz_team` for the first apprentice from a contract or the imposter event, with its round end report (the master's report, then the apprentices); the imposter event's `add_member(imposter)` of the datum itself is left out, since its minds-only loops never saw it. The wizard HUD shows wizards and apprentices to each other. |
| Abductors | ✅ | C | Re-ported (7cb58db9). |
| Blob | ✅ | C | Re-ported (07621194). |
| Revenant | ✅ | C | Re-ported (5f420086). |
| Xenomorphs | ✅ | C | Re-ported (cede0197). |
| Space Ninja | ✅ | R | `antag/ninja.ts`, re-ported from `modules/ninja` and `antagonists/ninja/ninja.dm`. The suit's nine item action buttons from the moment it's worn (all but Toggle ninja suit refuse while it's offline, and all but Adrenaline Boost while restrained, stunned, lying or unconscious), the boot and shutdown sequences step by step (the first boot line at once, only "No" stopping the shutdown), `lock_suit` and `lockIcons`, `ntick` terminating the kit without a wearer, `ninjacost` spending before its checks, every ability as written (the net's pick from everything in view, the line check with both ends, the pronoun messages, a target already buckled left as it is), the refills, the cell upgrade (the old cell corrupted), the data disk that never has research, the gloves' `Touch` before the hand (a drain of nothing, a hack or a shock goes on to `attack_hand`), every `ninjadrain_act` (APC, SMES, cell, research console and server with the hack alert naming the turf, cable with its delayed load and APC fallback, mech, cyborg, the carbon shock), the net's thirty seconds, stripping to the uniform and shoes (NODROP stays), and the holding facility, the katana (the dash on every click, as `Teleport` wants only the target in view; emagging objects and silicons; the dash button; catching itself before `hitby()`), the antagonist's objectives (`\the` dropped before a proper name), greeting, `admin_add` and the hijack stance set in `New()`. The cloak fades at once (no alpha animation on the client). |
| Devil | ✅ | A | Banes, bans, obligations and sintouched exist. `add_devil_objectives` follows the original (four types without duplicates, buy-target allowed twice). The devil and devil agents modes (`gamemodes/devil.ts`) are re-ported: ascendable roundstart devils with two objectives, and devil agents setting each devil against the next with an outsell objective (handed to the rival's datum, as in the original). The devil datum is re-ported from `devil.dm`: `can_be_owned` for humans and cyborgs, the admin ascendable toggle and `admin_add` prompt, the antag memory and a cyborg devil's law 666, the delayed `on_gain` (clown mutation removed), the forms with their spell sets, the arch devil's ascension (the 0.3 shuttle call), banishment checks with their per-body quirks, `hellish_resurrection` and `create_new_body` (which leaves the form as it was), and the roundend report. The true devil is a carbon (`true_devil.dm`, `inventory.dm`): devil bodyparts and its four organs, no breathing, `attacked_by` with `check_weakness`, examine, flash and soundbang immunity, `attack_hand` that only acts after a surgery step, `ex_act`, the arch devil's singularity immunity, the held-item overlays, the devil HUD (hands, swap, drop, pull, zone) and the soul counter. `check_weakness` (`devil_helpers.dm`) multiplies melee damage on every living mob, with the exact-type whiteness table and the moth, fly and vampire species weaknesses. The imp has its playstyle, its burst of speed and the imp antagonist datum. |
| Swarmers | ✅ | R | `antag/swarmer.ts`, re-ported from `swarmer.dm`, `swarmer_event.dm` and `hud/swarmer.dm`. `swarmer_act` is picked by the most specific type as DM picks an override: the plain refusals with their messages (the field generator's second override wins, guns and pipes refuse silently), disintegration (a light `ex_act`) for lights, doors, cameras, vending machines and the other named machines, dismantling for the rest of the machinery (five sheets, the parts, the contents, a computer's board), integration for items (one resource for iron or glass, the shards, brass and shells by their own amounts, stacks a sheet at a time), the hull breach and supermatter checks on walls, windows and doors, the organism check on objects, the catwalk taken apart before its cable check, lava getting a swarmer catwalk, and dispersal of the living. Left click acts on anything but the living, which take the stamina shock; Ctrl-click acts on anything adjacent. The fabrication (the unsuitable-location warning that does not stop it), trap, barricade, replicate, repair, light and contact buttons (as action buttons with the original names), the Resources stat line, swarm communication with the robot span and ghost follow links, the EMP, `CanPass` blocking everything but swarmers and disablers, `electrocute_act` passing only the caller's override (its tesla_shock argument is the override's position), the trap's shock that stuns only cyborgs (a human's zero-damage shock returns nothing), the loot and death message, the shell as a mob spawner with its screwdriver deactivation, and the event. The AI swarmers (`megafauna/swarmer.dm`) are with the megafauna. Covered by `test/swarmer.test.ts`. |
| Monkey mode | ✅ | C | Re-ported with the transformation diseases (e5983565). |
| Sentient disease | ✅ | C | Re-ported (df9e73f7). |
| Morph | ✅ | R | `mobs/animals/morph.ts`: the disguise copies the target's appearance and name when it changes (the collapse and death messages still wear the disguise's name), shift-click with the cooldown (only a click on cooldown goes on to examine), eating and corpse healing, `barf_contents` on death and on the wabbajack (`wabbajack_act`), `can_track` hiding a disguised morph from the AI's cameras, the AI disguising as something in view when it goes idle (`AIShouldSleep`) and dropping it on `Aggro`, `LoseAggro` only narrowing the vision, the antagonist datum and the admin-only event. The medical HUD hiding waits on the HUD images. |
| Slaughter demon | ✅ | R | `antag/wizard_summons.ts`: the demon, blood crawl and the demon heart; `/datum/antagonist/slaughter` and the laughter demon (the summoner's assassinate objective and the everyone objective with the objective verb, `announce_objectives` greeting); the bottles of blood and tickles (`spawn_antag` without making the summoner a target, as the original); and the Spawn Slaughter Demon event (`slaughterevent.dm`: a carp spawn, phased out, the roles, the sound and admin message; weight 1, once, after an hour, 20 players). Covered by `test/wizard_summons.test.ts`. |
| Nightmare | ✅ | C | Shadow Walk re-ported (0b65b589). |
| Space dragon | ✅ | R | Spells re-ported (1317bb1e). `antag/space_dragon.ts` has `/datum/antagonist/space_dragon` (a random head to assassinate and survive, the greeting with `announce_objectives` and the sound) and the event. |
| Fugitives and hunters | ✅ | A | The fugitive and hunter teams with create_team, get_result and both round end reports as written (the never-true "all alive" list checks, the inverted all_hunters_dead, the unclosed fugitive panel, the "Prank Call!"); greetings sent to the datum (synth, russian) dropped; the capture machine through the mind; the hunters' outfits (ID labels, the ushanka pre_equip, the bounty synth undisguised, bountygrapple never matching). Both teams wear their icons on the shared fugitive HUD. |
| Pirates | ✅ | R | `antag/pirates.ts` (the event, the ship's machines) and `ghost_roles.ts` re-port `antagonists/pirate`: `/datum/antagonist/pirate` (the traitor role, the space pirates category, the greeting with `announce_objectives`), `create_team` joining any existing crew or founding `/datum/team/pirate` with its `forge_objectives` (one loot objective on the cargo hold aboard the pirate shuttle, given to every member), `/datum/objective/loot` (the explanation, `loot_listing` of the five best exports, `get_loot_value`) and the crew's round end report. The cargo hold keeps `total_report` across sales. Covered by `test/pirates.test.ts`. |
| Highlander | ✅ | A | 76%. |
| Obsessed (creep) | ✅ | R | Re-ported natively in `antag/obsessed.ts` from `creep.dm`, `creepy_trauma.dm` and `creep_awakening.dm`: the antagonist datum linked to its brain trauma (admin_add through the trauma, the greeting, the round end report with the time spent creeping), `forge_objectives` choosing three of spend time, polaroid, hug, heirloom theft (with the Family Heirloom quirk) and jealousy (rerolled into a coworker by the original department lists, now exported from `jobs.ts`), then the murder; the trauma's view checks, time away, mood events, the social interaction on speech and hug counting; and the awakening event for players who opted in. Photos record the ids of the mobs in frame (`mobs_seen`, `dead_seen`). The polaroid objective compares the owner's body, where the original compared the mind against a list of mobs and could never succeed. The hidden obsessed HUD is ported. Covered by `test/obsessed.test.ts`. |
| ERT, CentCom official, Deathsquad | ✅ | R | `antag/ert.ts`: `/datum/team/ert` with its mission, `/datum/antagonist/ert` and all 16 subtypes (security, engineer, medic, commander with their red alert and inquisitor kits, chaplain, janitor and heavy duty janitor, the deathsquad trooper and officer), each with its rank, outfit and `update_name()` ("<rank> <surname>", the deathsquad from `death_commando.txt`); the holy inquisitor commander and chaplain; the deathsquad's disk verifying; `/datum/antagonist/official` with its own performance review when it has no team. The templates are read from the original's `/datum/ert` types. `makeEmergencyresponseteam()` (`admin/one_click.ts`) is the Customize ERT window (template, which resets the size, mission, poll description and doors; team size; mission; poll description; enforce human authority from the config; open armory doors), the `deathsquad` ghost poll, one body per spawn point with the volunteer's preferences, the leader last and the roles by `WRAP`, `assigned_role`, the admin message and the ERT poddoors. Quirks kept: `leader` is never set, so every responder is told to follow orders; the species test's precedence makes it only the enforce human setting; an official joins no team's members. Not ported: the window's preview of the leader's outfit (there is no dummy icon render). Covered by `test/one_click.test.ts`. |
| Small datums: ashwalker, brainwashed, blood contract, greentext, magic servant, santa, separatist, survivalist, valentines, wishgranter | ✅ | R | Each datum was read against the original. Ash walkers now join the nest's `/datum/team/ashwalkers` with its `protect_object` objective; the dice servant gets a fresh mind that is transferred into the butler, as in the original. The brainwashed victim (`antag/brainwashing.ts`) replaces an invented directive variable: `brainwash()` adds `/datum/objective/brainwashing` objectives to the datum (or makes one), greets with the directives and tells the dead chat; the farewell; `admin_add` with its directive prompts and confirmation. The brainwashing surgery, the implant chair and the mind control nanites brainwash; brain surgery, the lobotomy, a mindshield and the nanites switching off remove the datum. The blood contract (`antag/blood_contract.ts`): the necropolis item (living players by real name, not yourself, the admin message and combat log) and `/datum/antagonist/blood_contract` (the survive objective, the red colour, the bloodbath frenzy, and a butcher's knife for every other human player for two minutes). Santa (`holidays.ts`): the outfit, the area teleport and the completed objective; its `TRAIT_CANNOT_OPEN_PRESENTS` and `TRAIT_PRESENT_VISION` go on the mind, while the presents and the bag check the mob, so (as in the original) Santa opens presents, can't see inside them and the bag never fills. The valentine: the `valentines` round end category, no roundtype conversion protection, the date's name from its mind, "Protect it" and "protected its date" (the pronoun procs of a mind), the squashed round end report, and no in-love status effect (it went to `isliving(owner)`, a mind). The heartbreaker shares the category and announces its objectives. The survivalists and the wish granter avatar set the mind's special role and announce their objectives; the avatar is a hijacker and gets its mutations after the datum is gained. The separatist, greentext and the magic servant match. Covered by `test/small_datums.test.ts`. An ash walker examining a headpike gets the `sacrifice_good` moodlet. The bloodbath turns the victim's screen pure red, splashes it over a second and fades it back over the frenzy (`client.color` as a colour matrix filter on the client, `client/src/game/client_color.ts`). Covered by `test/brainwash_mines.test.ts` for the brainwashed and blood contract datums. |
| Malfunctioning AI | ✅ | C | Re-ported (f3f97405). `Malf_Modules.dm` shows 30% by name because the modules were written as a table; read before calling it complete. |

## Jobs, crew and the round

| System | Status | Ev. | Notes |
|---|---|---|---|
| <a id="jobs"></a>Jobs | ✅ | R | `jobs.ts` has `/datum/job` as the `Job` class (access by the minimal-access config with the threshold, maintenance access options, `after_spawn`, head announcements, `equip` with the human-authority species swap and backup human name, latejoin checks, radio help) and SSjob's `EquipRank` (welcome lines, access notice, account memory), `setup_officer_positions` (scaling and extra lockers) and per-round slot resets. Outfits run `pre_equip`/`post_equip` (`/datum/outfit/job`: backbag preference, ID access, bank account, PDA). `job_types.ts` ports every job's own procs: captain (all access, "on deck"), HoP (Ian's birthday shirt), assistant (maintenance, grey or random jumpsuit), clown (preferred name, clown name, mutadone-proof clumsiness), mime (preferred name; the vow in `mime.ts`), cook and lawyer (second-on-shift outfits, ingredient box, CQC), curator (all languages), scientist (horrible tie), miner (hood), detective (lit cigarette), warden and officer (security maintenance; departments with the preference, headset, armband, access and checkpoint spawn), AI (preferred name, latejoin core, announcement) and cyborg (preferred name, AI link). The chaplain's `after_spawn` is a job class in `religion/religion.ts`. Species `before_equip_job`/`after_equip_job` (plasmaman envirosuits per job, lizard and mushroom languages). Preferences have the full backbag list, the special names with `reject_bad_name`, and the preferred security department. Not ported: antag reputation and auto-deadmin (no such systems), job policy text (no policy config). |
| Job assignment (`SSjob`) | 🟡 | A | Preferences, playtime requirements and player age exist. Playtime (`game/job_exp.ts`) ports job_exp.dm: the `USE_EXP_TRACKING` and `USE_EXP_RESTRICTIONS_*` config, `exp_type` and `exp_type_department` per job, the exp job and special maps, `required_playtime_remaining` with the DB exempt flag, `update_exp_list` (Living, job, ghost role, special role, Unknown, Ghost and Admin time, ten minutes every ten minutes for players not AFK) and the exp report; it replaces the earlier living-minutes check and `JOB_PLAYTIME_REQUIREMENTS`. overflow role and `FindOccupationCandidates` ordering need checking. |
| Ticker, round start and end | 🟡 | A | Round flow, cinematics and round tips work. Round setup runs through the game mode framework (see `game_mode.dm` above). `roundend.dm` is in `game/roundend.ts`: `declare_completion` (the round end events, title music, then the report, then `set_round_result` and the antagonist log), `gather_roundend_feedback` (escapees, abandoned, ghosts and NPC counts with station integrity, written to `round_end_data.json` in the round's log folder, and the `round_end_stats` feedback), `gather_antag_data` and `record_nuke_disk_location` (recorded as blackbox feedback), the blackbox sealed at the end, `gather_newscaster` on shutdown, the first death (`ReportDeath`), `survivor_report`, `personal_report`, `law_report`, `antag_report` (teams, then the categories sorted, with headers and footers), `medal_report`, `goal_report`, the per-client saved report with the "Your Last Round" verb, and the Show roundend report button and chat link. `printplayer` has the fleecheck and the "as" name, and `standard_reboot` gives the nuclear device reason. `DisplayTimeText` is faithful in `util.ts`. Every player is given every antag HUD after the report. Missing: the credits roll, `send2irc` and cross-server news, persistence collection, `save_admin_data`. Monkey reports are appended after the antagonists because they have no team datum here. |
| Crew manifest, data core and records | 🟡 | A | `datacore.dm` crimes and citations (259 lines) unmatched; the security records console is partial. |
| Access (`jobs/access.dm`) | ✅ | A | Access lists come from the typetree; the region helpers were rewritten. |
| Economy | 🟡 | A | Accounts, paychecks and department budgets. Two invented budget events were added (see events). |
| Station goals | ✅ | A | BSA, DNA vault and shield generator at 74%. |
| Security levels | ✅ | A | 75%. |
| Voting | ✅ | R | `controllers/subsystem/vote.dm` (`game/vote.ts`): restart, game mode, map and custom votes with the original's voting panel, Vote! button and `vote` verb; VOTE_DELAY (admins exempt) and VOTE_PERIOD; NO_DEAD_VOTE; non-voters counted for Continue Playing, the current mode or their preferred map unless DEFAULT_NO_VOTE; ties settled at random; the admin cancel and the ALLOW_VOTE_* toggles; a passed restart vote reboots only with no active +SERVER admin. The mode vote saves `mode.txt` (`load_mode`/`save_mode`, so with no saved mode the round is extended, as in the original). The map side (`game/map_config.ts`): `map_config.dm`, `maps.txt` (min/max players, vote weight, default, votable), `next_map.json` read at boot (VMSTATION_MAP is FORCE_MAP), `changemap`, `maprotate` with PREFERENCE_MAP_VOTING and `check_maprotate` (MAPROTATION, MAPROTATIONCHANCEDELTA), the Preferred Map preference, and the station's shuttle templates from its map config. |
| Character preferences | 🟡 | A | Rewritten for the browser. `preferences.dm` (1,165 unmatched lines) needs a field-by-field check: underwear, socks, backpack type, jumpsuit style, PDA style and colour, ghost options, toggles and the custom-name preferences. The Hotkeys/Default keybindings preference is ported (see Keybindings). |
| Quirks | ✅ | A | All 46 quirks load from the typetree with their traits; per-quirk behaviour is in `game/quirks.ts`. |

## Mobs

| System | Status | Ev. | Notes |
|---|---|---|---|
| Living core (`living.dm`, `living_defense.dm`, `damage_procs.dm`, `status_procs.dm`) | 🟡 | A | Damage, stuns, knockdown, paralysis and armour exist. 29% coverage; `living.dm` alone has 655 unmatched lines (`ZImpactDamage`, `OpenCraftingMenu`, `get_up` and others). `Bump`, `MobBump` (the restrained and restraining blocks, help-intent and grab-intent swaps with PASSMOB, `TRAIT_NOMOBSWAP`, `CANPUSH`, `TRAIT_PUSHIMMUNE`, humans standing their ground, and the riot-gear roll that never stops the push), `PushAM`, `CanPass`, `spreadFire` and skin-contact disease spread on bumps and grabs are ported in `mobs/living.ts`; `a_intent` comes from the typetree. `hitby` is the original chain: thrown items land near the chest with `run_armor_check` and the throwhitsound volume rule; carbons in throw mode catch them; humans let the species react (bluespace, bananium and bronze golems), then shields, then embedding. |
| Carbon (`carbon.dm`, `life.dm`, `carbon_defense.dm`) | 🟡 | A | Breathing and organs were re-ported (c9c2ec4d). Throw mode (`toggle_throw_mode`, `throw_mode_on`/`off`), `throw_item`, `throw_impact`, `can_catch_item` and the catching `hitby` are ported. `activate_hand`, `handle_breathing` naming and the rest of `carbon_defense` need checking. |
| Human (`human.dm`, `human_defense.dm`, `inventory.dm`, `life.dm`, `update_icons.dm`) | 🟡 | A | 20% coverage. Defense (`check_block`, `check_reflect`, `hitby`, `grippedby`) and inventory slot procs need a read. |
| Species | 🟡 | R | All species exist, including golems (all subtypes), jellypeople, luminescents and stargazers, but as object literals in `mobs/species.ts` ("No 40-level inheritance tree today") instead of a class per `/datum/species`. `species.dm` has 1,333 unmatched lines. Environment, breath, punches and per-species reagent handling exist in other files; hair loss and several species procs do not. |
| Monkeys | ✅ | C | 54%; monkey mode re-ported. |
| Aliens | ✅ | C | Re-ported. |
| Silicons: AI | ✅ | C | AI speech, VOX, holograms, power, alarms, camera net, laws, intelliCards and cores re-ported in a series of commits. |
| Silicons: cyborgs | 🟡 | A | 48%. Robot modules, upgrades, emag and lockdown exist; `robot.dm` has 353 unmatched lines (alerts, ion thrusters, `unlock_own_cover`). |
| <a id="pai"></a>pAI | ✅ | R | Re-ported in `mobs/pai.ts`; the invented tablet and glasses trees are gone. Present: the card (`paicard.dm`) with its window (imprint master DNA, directives, radio transmit and receive switches, holomatrix switch for the master, wipe), the screen faces, the startup sound, the "personalities available" alert, EMPs passing through, and the encryption key ports; `SSpai` recruitment (the ghost's personality form with save and load, the ghost alert to the pAI role at most every ten seconds, the candidate list, `check_ready`, the download); the pAI lawset; the pAI OS window with all 16 purchasable modules and their RAM costs (crew manifest, digital messenger, atmosphere sensor, photography, remote signaller via `items/integrated_signaler.ts`, medical and security records, host scan, medical and security HUDs, loudness booster via the synthesizer, newscaster, door jack with the data cable, encryption keys and the permanent universal translator); the HUD buttons greyed out until their software is bought; the holochassis (`pai_shell.dm`), its defense (`pai_defense.dm`), silence, no binary channel, and death. The health analyzer gained its scan mode and verbosity switches for the host scan. Not ported: camera zoom (the photography port captures one square size, see [Photography](#photography)), picking up the holochassis (there is no mob holder), and the space-walk slowdown. Covered by `test/pai.test.ts`. |
| Brains, MMIs, positronic brains | ✅ | C | Re-ported (9992d0ae). |
| Observers | ✅ | R | `mobs/observer.ts` and `mobs/ghost_verbs.ts`, read side by side with `observer.dm`, `login.dm`, `logout.dm`, `say.dm` and `notificationprefs.dm`. The ghost takes the mind's name (or the body's real name), the body's hair brightened by `brighten_color` (a three-digit colour is each digit times 16, as in the original), lands on the arrivals shuttle or the station's centre when it has no body, and keeps a reference to the mind. `set_invisibility` gives a visible ghost a faint light, and `set_observer_default_invisibility` (the wizard's ghost event) reveals every ghost and the ones made after. Re-enter Corpse goes back to `mind.current` and resets the view range; Do Not Resuscitate; Teleport over the unhidden areas; Orbit in the chosen shape with the floating bob; Jump to Mob; View Range; Boo! and Possess! behind `fun_verbs` (the warning names `mind.current`); ghost vision and the four darkness levels; the data HUDs, health scan and gas scan toggles; Restore Ghost Character; the crew manifest; pAI setup; the spawners menu; T-ray view with the original's one shared switch for every ghost; Observe; the follow links on everything heard; `notify_cloning` and `notify_ghosts` with their screen alerts; `narsie_act` and `ratvar_act` tinting the ghost for a second. The `ghost` verb and the hidden `succumb` verb share `/mob/living/succumb` (only in critical condition, logged, the whispered last words from speech). Not ported: the admin ghost's drag (`cmd_ghost_drag`) and Ctrl-Shift-click into a human (`change_mob_type`); `get_photo_description`, as the camera's photo description is not the original's; the orbit radius is fixed for 32-pixel icons. Covered by `test/ghosts.test.ts`, `test/ghost_view_death.test.ts`. |
| New player (lobby) | 🟡 | A | Rewritten lobby. `IsJobUnavailable` and `AttemptLateSpawn` checks need comparing. Player polls in the lobby exist. |
| Simple animals core | ✅ | A | `unique_name` numbers every living mob that has it (in `Living`), `melee_damage_type` applies to their attacks, and `say_mod` picks the say verb from `speak_emote` while `say` goes through the language system. `death()` runs `drop_loot()` over the loot list (modified types such as the laughter demon's kitten keep their vars; megafauna swap in `crusher_loot` on a crusher kill, the Legion picks its own), drops held items for dextrous animals, gasps with the animal's `deathmessage` and `deathsound` (the deathgasp emote's per-mob messages), and handles `del_on_death`, `icon_dead` and `flip_on_death`; carbons and silicons gasp on death too. The typetree extractor now joins DM line-continued strings as DM does. |
| Hostile mobs | 🟡 | A | 33%; `hostile.dm` (target finding, sidestep, ranged) has 301 unmatched lines. Jungle mobs at 23%. |
| Megafauna and mining mobs | 🟡 | A | Megafauna at 60% (drake attacks have 146 unmatched lines), mining mobs at 73%. |
| Friendly animals | 🟡 | A | 64%. Corgi inventory and hats need checking. |
| Parrots | ✅ | A | `parrot.dm`: bitflag states and the mishap reset, perch sleep and channel cycling, walk_to/walk_away, steal and drop quirks, hearing odds, headset inventory with the no-op prefix strip, attack and flee responses, crackers, player verbs and shoulder perching, Poly memory, ghost possession and the clock hawk. |
| Drones | ✅ | A | `mobs/drone.ts` from the drone folder. It covers the dextrous drone with its hat and internal storage slots, the captain's access card and the typetree's laws and flavour text. The drone network has connect and disconnect messages, drone chat on `:b`, drone ping and Check Laws. Fire, atmosphere and power alarms reach it. It has examine and the EMP damage. Screwdriver repair, the wrench factory reset, hacking with update_drone_icon's quirks, and liberate are in. Another drone can reactivate it with the faux gadgets or cannibalise it, and attack_drone is dispatched per target. A human carries it in the mob holder (`inhand_holder.dm`). It also has gravity, flash, shock and bee immunity, the diagnostic HUD, ratvar_act and the dextrous drone HUD. The shell has the role ban, holiday hats and a game-start check; the syndrones come with uplink telecrystals and the weapons implant. The snowflake drone's camogear can be toggled and randomised, and the polymorphed drone is in. The robotics console lists drones and can destroy them. The cogscarab is rebased onto the drone with the brass toolbox, and fabricators reactivate it. Not ported: the HUD's area creator button (no area creation system), the player-age gate (no player age), and simple animal temperature damage (no simple animal atmos). |
| Guardians (holoparasites) | 🟡 | A | Types at 67%. The explosive and support guardians teleport with `doTeleport` on the bluespace channel. |
| Bots | ✅ | C | Re-ported (cc81cf88). |
| Constructs | ✅ | C | Re-ported (835268e8). |
| Slimes | 🟡 | A | 69%. |
| Zombies | ✅ | A | Present. |
| Martial arts | 🟡 | A | All eight exist, including the sleeping carp. CQC combos show 162 unmatched lines; check streak handling for each style. |
| Mutations and genetics | ✅ | C | Re-ported (4a2ec82a). |
| Brain traumas | 🟡 | A | Every mild, severe and special trauma type exists by name; 16% proc coverage, so the behaviours need a read. |
| Status effects | 🟡 | R | A framework with string ids and object definitions instead of `/datum/status_effect` classes. Not found by name (confirm before porting): agent pinpointer, bounty, cyborg power regen, His Grace, Inath-neq's endowment, necropolis curse, shadow mend, slime clone decay, sword spin, vanguard shield, void price. |
| Mood | ✅ | A | Present with mood events. |
| Languages | 🟡 | A | Language holders and speech were re-ported (bbe620a3). `language_menu` and some language procs unmatched. |

## Medical, chemistry, biology

| System | Status | Ev. | Notes |
|---|---|---|---|
| Surgery | ✅ | C | Re-ported (7006d94b). Advanced surgeries (bioware, brainwashing, lobotomy, necrotic revival, pacification, revival, viral bonding, experimental dissection) are present. |
| Organs | ✅ | C | Internal organs, eyes, tongues, ears, tails and vocal cords re-ported. `adjustOrganLoss`, `setOrganLoss` and `getOrganLoss` on the brain slot go through the body's `brainLoss` while the brain is inside, so traumas and brain death see the damage. |
| Bodyparts and dismemberment | 🟡 | A | 68%. |
| Diseases (core and common) | ✅ | C | Re-ported (a4ea2176); one class per disease. |
| Virology and symptoms | ✅ | C | Re-ported (df9e73f7); symptoms at 94%. |
| <a id="reagents"></a>Reagents | ✅ | R | `/datum/reagent` and `/datum/reagents` are ported as classes (`reagents/reagent.ts`, `reagents/holder.ts`): each type path gets its nearest registered class, with `on_mob_life`, `overdose_process`, `reaction_mob/turf/obj`, `on_new`/`on_merge`, metabolism, addictions, taste and the transfer methods as in the original. The category classes (consumable, ethanol, toxin, medicine, drug), nutriment, blood, vaccine and brewed ale are ported; tasting (`taste.dm`) is ported. `medicine_reagents.dm` is ported in full (`reagents/medicine_reagents.ts`, 58 classes), with the status procs it needs (`AdjustSleeping`, `Jitter`, `adjust_bodytemperature`, movespeed modifiers, `ignore_slowdown`, `REMOVE_TRAITS_NOT_IN` and the others). `toxin_reagents.dm` is ported in full (`reagents/toxin_reagents.ts`, 42 classes), including `spew_organ` and rotatium's and skewium's screen transforms (the `screen` fx, which the client applies to the world camera only). `drug_reagents.dm` is ported in full (`reagents/drug_reagents.ts`), with the krokodil addicts' species and bath salts' violent psychosis. `food_reagents.dm`'s procs are ported (`reagents/food_reagents.ts`), with jobs' `mind_traits` (security's law enforcement metabolism), `is_eyes_covered`, reagents in cleanable decals and the `TurfWet` levels. `alcohol_reagents.dm`'s procs are ported (`reagents/alcohol_reagents.ts`), with `add_atom_colour` priorities and the brain-based limb paralysis traits (one set of names for the trauma, neurotoxin and the limbs). `drink_reagents.dm` is ported (`reagents/drink_reagents.ts`); nuka cola keeps its deliberate nerf (#53). `other_reagents.dm` is ported (`reagents/other_reagents.ts`). Holy water deconverts through `remove_cultist` (which replaced a made-up chance-based deconversion), floors take the original's wet times (`MakeSlippery`'s minimum, added and maximum times, and `MakeDry`), the dehydrated carp swells, and gorillize is ported. The reagents that carry a disease, unholy water, romerol and BZ metabolites are classes beside their disease or antagonist. Two differences: superlube leaves ordinary lube, as floors have no stronger kind of wet, and water has no acid to dilute, as the acid effect is not ported. Only the blob strains still use `effects.ts` entries. `pyrotechnic_reagents.dm` is ported (`reagents/pyrotechnic_reagents.ts`), with the thermite component (`turfs/thermite.ts`: lit by anything hot or a fire over 1922 K, wiped off by cleaning, resisted by reinforced walls), turfs' `fire_act` signal, `make_plating` and physiology's `siemens_coeff` (teslium). Missing: nothing in the reagent files. Next: move the blob strains' reagent effects into classes. |
| Chemical reactions | ✅ | C | Re-ported (6c9a58b2), including foam. |
| Slime extract reactions | ✅ | C | Re-ported (0ab8a8e3). |
| Chemistry machinery | 🟡 | A | 67%. |
| Reagent containers | 🟡 | A | 74%. |
| Plumbing | 🟡 | A | 23 to 52%. |
| Hydroponics and beekeeping | ✅ | C | Re-ported (e0d7a551). |
| Kitchen and food | 🟡 | A | Machinery at 70%, food at 69%. Personal crafting uses every `/datum/crafting_recipe`. |
| Xenobiology and crossbreeding | 🟡 | A | Xenobiology at 39%, crossbreeding at 55%. The burning, consuming and stabilized bluespace extracts and the luminescent bluespace extract teleport with `doTeleport` as the original does. |
| Cloning | ✅ | A | `medical/cloning.ts` ports `cloning.dm` and `computer/cloning.dm`: the pod's parts (heal level, speed, efficiency), `growclone` with the mind, last-death, ghost and damnation checks, `hardset_dna` from the record, the efficiency mutations, `maim_clone` (limbs and non-vital organs held back frozen, reattached by milestone as the cellular damage heals), the pod traits, the mind moved in and its ghost pulled back when the clone matures, quirks' `clone_data`/`on_clone` and clonable traumas, `set_cloned_appearance`; `process` with the full-ancap insurance billing, death and suicide ejection, power use; ID emergency ejection, multitool linking across one power area, the malfunction, EMP and explosion ejection, the cloner atmosphere, the countdown, radio announcements. The console's browse screens, scanner lock, scan and body-only scan (`scan_occupant`'s checks, the health implant, record replacement), autoprocess with an efficient pod, records, disk load and save with the include toggles, deletion access, and the clone link with `REVIVAL_CLONING`. The experimental pod and prototype console (`exp_cloner.dm`): any body copied with no mind checks, the defective clone offered to a ghost poll, scan-and-clone with no records. The invented synthflesh upgrade is gone. The emag directive is an addition (see below). |

## Items, objects and structures

| System | Status | Ev. | Notes |
|---|---|---|---|
| <a id="teleportation-and-portals"></a>Teleportation and portals | ✅ | R | `effects/teleport.ts` ports `do_teleport`, the channels, `get_teleport_turf` and `find_safe_turf`. `effects/portals.ts` ports `portals.dm`: `create_portal_pair`, `try_move_adjacent`, hard-linked pairs closing together, the atmos link, mech-sized and anomalous portals, permanent and one-way portals, the anchored, mech and projectile rules and one set of sparks per tick. Every original `do_teleport` caller now calls `doTeleport` with its channel, precision and sounds: the teleporter hub, quantum pads (`machinery/quantum_pad.ts`), launchpads, portals, bluespace crystals (`items/bscrystal.ts`), the teleprod, the quantum spin inverter (`items/swapper.ts`), the scroll of teleportation (`items/scrolls.ts`), wands and magic bolts, the DRAGnet field (`combat/net_snare.ts`), bluespace golems, guardians, the experimentor, xenobiology and crossbreeding extracts, plant genes, the bluespace reagents, spatial gateways, blood magic, the teleport rune, the veil shifter, swarmers, the warp whistle, the teleport spells, the bluespace anomaly, the quantum gland, the wizard shuffle event, wormholes, the exosuit teleporter and wormhole generator, and the warp mutation. Not ported: the beetlejuice component, which nothing in the original attaches (only an admin adding it by hand). Covered by `test/teleportation.test.ts`. |
| Hand teleporter | ✅ | R | `items/hand_tele.ts` ports `teleportation.dm`: the teleporter consoles' locked targets (Active or Inactive), the "None (Dangerous)" turf within 10 tiles and 8 from the edge, away-level and `noteleport` checks, `max_portal_pairs = 3`, `create_portal_pair` with `try_move_adjacent`, `try_dispel_portal`, the investigate log and the suicide act (not yet dispatched: there is no suicide verb). Covered by `test/teleportation.test.ts`. |
| Storage (`datums/components/storage`) | 🟡 | A | `items/storage.ts` (316 lines) has insertion rules, alt-click and dumping. 7 to 17% coverage. Check quick-gather (`collection_mode` for ore bags and trash bags), `allow_quick_empty`, hold descriptions, the storage UI layout, locking. |
| Storage items (`items/storage/`) | 🟡 | A | 25%. Boxes, belts, backpacks and fancy boxes exist; `book.dm` was overwritten by the sects rewrite (see [chaplain](#chaplain-bible-and-sects)). |
| Stacks and sheets | 🟡 | A | Recipes are extracted by script. `stack.dm` merging and splitting procs show 180 unmatched lines. |
| Devices | 🟡 | A | 66%. |
| PDA | 🟡 | R | The PDA core is about 150 lines in `items/items.ts`: owner, ID, messaging and ringtone. Cartridges are in `items/cartridges.ts` (421 lines). Missing: notekeeper, crew manifest, atmospheric scan, the PDA painter, sending to all, photo attachment, `remove_id` and the full menu tree of `PDA.dm` (444 unmatched lines). |
| Radios and headsets | 🟡 | A | 53%. |
| Pens | ✅ | R | `items/pens.ts`: the pen with head rotation, stabbing and renaming of `UNIQUE_RENAME` objects, the four-colour pen, the sleepy pen and the energy dagger; the uplink pen lives in `uplink/uplink.ts`. Missing: the captain's fountain pen reskin, which needs a reskin system. Covered by `test/traitor.test.ts`. |
| Paper, folders, clipboards, paper bins, stamps, photocopier | ➕/🟡 | R | Paper was rewritten as Markdown documents (an addition, see below). Folders, clipboards, paper bins, stamps and the photocopier exist in `items/office.ts`. Paper planes are missing. |
| Grenades and C-4 | ✅ | C | Re-ported (e19df439). |
| Flashes | ✅ | C | Re-ported (6f564e5a, 76a58b73). |
| Implants | 🟡 | A | 73%. |
| Melee weapons | 🟡 | A | 52%. The aftermath of a weapon hit on a human (`species.dm` `spec_attacked_by`) is in `combat/species_melee.ts`: the bloodied weapon, floor, attacker and clothing, a blunt head blow's brain damage, being knocked senseless, concussions and rev deconversion, and the blunt chest knockdown, all behind the original brute roll. Missing from it: `forcesay` with the hit appends, `check_weakness`. `combat/weapons.ts` ports `stunbaton.dm` and `teleprod.dm`: the cell (preloaded, inserted with the capacity check, removed with a screwdriver), `deductcharge` turning it off below a hit, the paralyzing stun with shield checks and the borg cell, the clumsy self-hit, the martial-arts counter, thrown stuns, EMP drain, the cattleprod's igniter and its bluespace-crystal teleprod upgrade. `forcesay` reads the BYOND input box and has no equivalent. |
| Robot items | ✅ | A | 83%. |
| Tanks | 🟡 | A | 57%. |
| Tools | 🟡 | A | 55%. |
| RCD and RPD | 🟡 | A | `RCD.dm` has 242 unmatched lines (window type, airlock access, the radial menu). Floors and walls are built with `PlaceOnTop`, as in the original, so deconstructing them uncovers what was underneath. |
| Defibrillator | ✅ | R | `medical/defib.ts` against `defib.dm`: the unit's power, overlays and charge display, the toggle button worn on the back (belt for the compact ones), the hand on it and the slot warnings, cells (a higher capacity one required, the screwdriver dropping it), the silent emag and the EMP's drain and audible flip, `deductcharge`, the five-second recharge, the loaded, compact and combat variants (the infinite cell, the combat unit's attackby); the paddles' wield, `check_range` on any move of theirs or their holder (overextending out of the hands, or snapping back), `dropped` snapping back, `can_defib` for the ghost notice and `grab_ghost`, `do_help` (the space suit check, every failure buzz in order, the revive to halfway between crit and dead by each damage's share, restarting a stopped heart), `do_disarm` and `do_harm` with the safety off, `shock_touching`, the suicide, the unitless cyborg (combat when emagged) and syndicate paddles with their own recharge. The twohanded base (`twohanded.dm`) came with it: `wield`/`unwield` with the offhand, the (Wielded) name, the one-handed force, `/required` items wielding in a hand and refusing a pickup with the other hand full. The defib mount hands out the paddles and snaps them back as the original. |
| His Grace | ✅ | R | `items/his_grace.ts` against `his_grace.dm`: the latch awakening Him with the rattle (a looping `animate` fx on the client), the bloodthirst rising with every meal inside and the examine lines, the thresholds' messages, NODROP grip and force bonuses, the meal resetting the thirst, ascension at twenty-five minds, lunging and consuming once loose, turning on the holder at the frenzy, refusing lockers, drowsing when sated or past the frenzy, the throw keeping Him rattling and climbing out while He sleeps; the `his_grace` buff (stun absorption, healing by the bloodlust) and the `his_wrath` debuff from `buffs.dm`/`debuffs.dm`. |
| Chrono suit | ✅ | A | `items/chronosuit.ts` ports `chronosuit.dm`: the suit and helmet (mounting the helmet, locking both on, the boot and shutdown text, the cooldown), the chronos view steered with the movement keys through the new `Mob.remoteControl` (`remote_control`), the walk to where the view stops (exposed belt, back and held items left behind unless chronosafe, the phases, the move delay), Teleport Now, EMPs and losing the helmet forcing a hard landing. The colour-matrix fade is approximated with colour and alpha steps, and the target display (a `vis_contents` screen object showing the body at the centre of the view) has no equivalent. Covered by `test/chronosuit.test.ts`. |
| Guns: ballistic, energy, magic, misc | 🟡 | A | 42 to 63%. `gun.dm` and `ballistic.dm` core procs (`process_chamber`, `rack`, `drop_bolt`, magazine handling) need a read. Firing pins were ported faithfully (33d8284f). |
| Projectiles | 🟡 | A | 49 to 81%. Ricochet and hitscan collision storage unmatched. |
| Clothing | 🟡 | A | 43 to 78% by category. Outfits at 0% (they are typetree data). Spacesuits and hardsuits at 68%. Flight suits exist. Glasses colours are ported (see Client colours). |
| Effects and temporary visuals | 🟡 | A | Effects at 59%, effect systems at 67%, temporary visuals at 93%. Mines (`objects/mines.ts`, `mines.dm`) are ported: the dummy, explosive, stun, kick, oxygen, plasma and N2O, honkblaster and bwoink mines, which flying mobs pass over, and the red (bloodbath, with THE GREAT COMMUNICATOR chainsaw), blue and yellow pickup orbs; the orbs do not bob (there is no looped animation). |
| Decals and cleanables | ✅ | A | 71%. |
| Structures | 🟡 | A | 76% overall; furniture re-ported (4d5a8d6b). Closets at 98%. Beds and chairs at 48%. Musical instruments (`musician.dm` song playback) have 196 unmatched lines. |
| Transit tubes | ✅ | A | 78%. |
| Turfs | 🟡 | A | Floors at 71%, walls at 75%, `turf.dm` has 191 unmatched lines (mostly multi-z). |
| Areas | 🟡 | A | 54%. |
| Vehicles | 🟡 | A | 65%. The riding component (`riding.dm`, 146 lines) needs checking. |
| Library | ✅ | R | `items/library.ts` against `lib_machines.dm` and the barcode scanner in `lib_items.dm`: the visitor console's filters by `input()` (sanitised, cancelling clears them) and paged archive search keeping its page; the librarian's console screens, checkouts with the original's displays (unrounded checkout and due dates, the due date adding minutes to deciseconds, overdue shown raw) and double sanitising, inventory, the archive's 250-a-page order list and order by SS13BN, upload by the scanned book's name with confirmation and alerts, the newscaster post with the book's name as its author, the six-second printer cooldown, the chaplain's chosen bible and posters, the emag needing it dense and the forbidden lore coming out on the next main menu; the scanner (the scanner kept once found), the binder with its wrench, and the barcode scanner needing a computer in every mode. Books, bookcases and the database were already in place. |
| <a id="photography"></a>Photography | ✅ | R | `items/camera.ts` and `items/photography.ts` re-port `modules/photography`. The camera: alt-click focusing (`adjust_zoom`, its height and width clamped to the camera's bounds), film only once empty, the holodisk slot (a mob pointed at is recorded onto the disk, anything else refused, ejected with a use), `can_target`, the cooldown (halved for the Photographer quirk's trait), `captureimage` over the visible turfs of the box (the AI's by its cameras), each mob described (`get_photo_description`: holdings and hurt for the living, a ghost when seen, "a ... thing?" otherwise) and counted for the objectives, the blueprints, ghosts only for the camera obscura, everything sorted by layer alone, the area drawn in all but one-row pictures, the shutter sound; `printpicture` with the Yes/No customisation (name, description, caption) or the default name. The original's quirks are kept: the description gives the size one meter short, and an uncustomised photo is "photo - picture". The photo: `set_picture`, the scribble on the back (pens and crayons, the literate only), examine showing it up close (or warning to get closer), using it to examine it, `suicide_act`, and Rename photo (named "photo- 'label'", as the original spells it). Albums and frames follow `album.dm` and `frame.dm` (the frame's cut-away message names nothing, the photo already gone; examining a frame or held wall frame with a photo shows only the photo). The silicons' cameras are items inside them: the AI's Take Image and View Images buttons, a click in camera mode taking one picture, the AI's numbered from Image 0, the cyborg's saved to its AI's camera (else its own) and synced when choosing one, Print Image for toner, the pAI's with its flash, its zoom software, and its full-size pictures. Differences: pictures keep what was in frame for the client to draw, so there is no small icon of the picture on the photo, no greyscale or cropped copies yet (the photocopier's), and no picture logging to disk; albums and frames persist their pictures rather than logged picture ids. Covered by `test/photography.test.ts`. |
| Detective work | 🟡 | A | Forensics component present; 56%. |
| Holiday items and events | 🟡 | A | 17%. |
| Toys, plushes, crayons, soapstone | 🟡 | A | Present; not audited in detail. |

## Machinery

| System | Status | Ev. | Notes |
|---|---|---|---|
| Machinery base (`_machinery.dm`) | 🟡 | A | `open_machine`, `close_machine`, `dropContents`, `can_be_occupant` unmatched (274 lines). |
| Doors and airlocks | 🟡 | A | 56%. `airlock.dm` has 709 unmatched lines: cycle-linking, shuttle connection, the airlock electronics UI and wire hacks need a read. |
| Cameras and consoles | ✅ | C | Re-ported (7377415d, e60019fc). |
| Advanced camera consoles (`camera_advanced.dm`) | 🟡 | R | `machinery/camera_advanced.ts` ports the base: the `CAMERA_LOCK_*` levels into `z_lock`, `CreateEye`, `GrantActions` (End Camera View, Jump To Camera with the shorter flash), `give_eye_control` and `remove_eye_control`, `check_eye` (power, adjacency unless a silicon, blindness, incapacitation) through the mob's machine, `can_use`, the starting spot (the console's turf if a camera sees it, else the first camera on its networks; an eye without static starts on the console, or the middle of the first locked level), and the remote eye (`/mob/camera/aiEye/remote`) with `relaymove`'s acceleration up to three steps a move and camera static. The eye's user always sees what the eye shows them, as the original's client images; others see it by its invisibility. On the base, each with the base's buttons: the shuttle navigation computer; the abductors' Human Observation Console (abductors only); the slime management console (`research/xenobio_console.ts`: its eye kept to its own and xenobiology-compatible areas, the buttons in the original's names and order, the click shortcuts checking the camera, then the area, with the storage-full and wiggled-free refusals, the recycle message naming the console's pronoun as the original's does, the multitool link, the potion deleted with the console); the base construction console (`mining/aux_base.ts`: Log out and no jump button, the drone kept to its starting area or the base, seen by everyone only while in use and riding the base when it launches, Build on whatever the RCD can work on, Select Airlock Type doing nothing and Select Window Type changing silently as the original calls both with no user); and the Ratvarian camera observer (`antag/clock_extras.ts`: `can_use` for servants with the Ark check, `ratvar_act` and the steam, the warp with its confirmation, `NOJAUNT_1` check, cancel button and colour flash). The holocall eye is on the base (see Holopads). Missing: `update_remote_sight` (only turfs, without lighting, for the docker) isn't applied. |
| Computers | 🟡 | A | 30%. Communications console has no emergency-shuttle purchases. Card console, security records, Orion Trail, DNA console UI and message monitor need reads. |
| Telecomms | 🟡 | R | `machinery/telecomms.ts` (285 lines) and `message_server.ts` (500) against about 2,250 lines. The receiver, hub, bus, processor, server, broadcaster and relay chain exists. Missing: the multitool buffer linking and the machines' network/id/frequency-filter menus, the `datum/signal/subspace` handling in full, the log browser's details, heat and EMP effects. |
| Telecomms message monitor | ✅ | R | `machinery/message_server.ts` against `computers/message.dm`: the screens in the browse window, authentication by `input()` against the key, server power, linking (a choice of every server when there's more than one, and cancelling unlinks it), the PDA and request logs with deletion and clearing, setting a custom key (the original's too-short and too-long warnings overwritten by "key set" while the key stays), the silicon brute-force (twenty seconds a character, never finishing if the server's gone), the fake message's `stripped_input` fields, PDA choice and send, the emag with its scrambled key printout and the too-hot screwdriver, and the monitor key paper. |
| Teleporter hub, station and console | ✅ | R | Calibration, accuracy, fly-person and radiation outcomes match; the hub teleports with `doTeleport` on the bluespace channel and draws its 5000 W. Covered by `test/teleporter.test.ts`. |
| Embedded controllers | ✅ | A | 65%. |
| Porta-turrets | ✅ | A | 80%. |
| Atmospherics machinery | ✅ | C | Re-ported (54692c46). |
| Disposals and recycling | ✅ | C | Re-ported (fc5e504f). |
| Power: APCs, SMES, cables, lighting, wall frames | ✅ | C | Re-ported (6868a144). |
| Singularity, tesla, particle accelerator, supermatter | ✅ | A | 72 to 82%. |
| Vending machines | 🟡 | A | 30%. Inventory, restock and coin handling need a read. |
| Newscaster | ✅ | A | `machinery/newscaster.ts` against `newscaster.dm`: the feed network datums with their censor-time histories, `SubmitArticle` (alerts before `lastAction`), `submitWanted` alerting only when new, `save_photo` into the round's log folder; the caster's 22 browse screens with `input()` prompts, `scan_user` by worn ID or PDA (silicons by name and job), channel and story checks and their error screens, `parsemarkdown` in the pen font, comments, the security unit's censorship, D-Notices, comment locks and deletion, the wanted handler with the admin-issue refusals, `AttachPhoto` (silicons from their camera, a slaved cyborg's AI's), printing; the wrench, welder repair, monkey refusal, break and deconstruct, the delayed power-off; The Griffon's cover, channel and wanted pages, `notContent` keeping what was censored at printing, the per-page scribble, the suicide. Photos show in browse pages through `data-picture` canvases. |
| Requests consoles | ✅ | R | `machinery/requests.ts` against `requests_console.dm`: the original's screens in the browse window (the menu dropping the announcement authentication, the department tables with EXTREME once rewired, viewing marking the whole department read), the department lists and ckey map built at Initialize, `reject_bad_text` on what's written, ID validation and stamps, the rc signal through telecomms (`sendRcSignal`, logged by the messaging server with its defaults, delivered only if logged, the ORM's ore updates through the same path), `createmessage` with its reply link, alerts, silence and the radio heads-up (mining never gets one, as the original's `"cargobay" || "mining"`), emergencies for five minutes, announcements through `treat_message` to the news, the crowbar panel and screwdriver rewiring, and the `say_mod` blare. |
| Holopads | ✅ | R | `silicon/holopad.ts` re-ports `hologram.dm` and `holocall.dm`. An AI's first click looks at the pad, the next projects its hologram (the `getHologramIcon` tone) and the third ends it; the hologram follows the eye within the pad's range (four tiles and the capacitors' ratings) and area, is handed to another networked pad that can show it there, or ends, and `view_core` clears it. A ray stretches from the pad to each hologram. AIs projected at a pad hear the room as relayed speech, and talk out of the pad itself. The menu (people only, not while calling out, as the original's `temp` screens): Request an AI's presence (every AI with a client gets the link, once every twenty seconds), Call another holopad (standing on it, an area of networked pads), answering and disconnecting calls. The holocall datum: dialed pads say Incoming call. and ring each process, a pad that's calling out hangs up the calls it gets, the AI's alt-click hangs up, `Answer` disconnects the other pads, the caller's hologram (examined as them) and a remote eye at the pad (`/mob/camera/aiEye/remote/holo`, on the camera console base) that moves the hologram, End Holocall, `Check` (still on the pad, able, operational, answered within twenty seconds), the graceful and failed disconnect messages; the caller hears the far room and their words come out of their hologram. Holodisks: recording whoever started it (their name and look, each line after the time since the last, a language change between, up to 200 entries), replaying or looping as a hologram with the offset, ejecting, clearing, copying one disk onto another, and the preset disks (`build_record`, with the original's quirks: the first NAME renames as the caller starts as Unknown, a malformed `Say` or `PRESET` line is skipped; `preset_holoimage` builds a mannequin in its outfit or a mob's icon). The tutorial pad, off the network, takes a disk mapped on it and plays it for anyone coming near. Power and light follow `SetLightsAndPower`; the pad can be pried open unpowered (its disk falls out, though the pad still holds it, as in the original). Difference: a looped recording with no delays stops after one pass where the original hits its recursion limit. Covered by `test/holocall.test.ts`. |
| Autolathe and fabricators | 🟡 | A | Autolathe, protolathe, circuit imprinter and the mech fabricator exist; their UIs were rewritten. |
| Quantum pads and launchpads | ✅ | R | `machinery/quantum_pad.ts` ports `quantum_pad.dm` and `quantum_keycard.dm`: one-way multitool links, mapped pad ids, part-based speed, cooldown and power use, the charge-up and its abort checks, quantum sparks, the anchored and buckled rules, ghosts jumping to the linked pad, and the keycard. Pads and launchpads both call `doTeleport` (quantum and bluespace channels). Covered by `test/teleportation.test.ts` and `test/launchpad.test.ts`. |
| Mecha | 🟡 | A | Every mech type exists. 33% overall; equipment tools at 67%, weapons at 95%. `mecha.dm` has 348 unmatched lines, `mecha_topic.dm` 264. |
| Modular computers and NTNet | 🟡 | A | Hardware at 94%, programs at 19%, antagonist programs at 0%. |
| Gibber, deep fryer, cabinets, tank dispenser, dresser | ✅ | C | Re-ported (c9ff783c). |
| Holodeck | ✅ | C | Re-ported (c0301f6b). |
| Gateway | ✅ | C | Ported (05d6be0f). |

## Station systems

| System | Status | Ev. | Notes |
|---|---|---|---|
| Cargo, supply packs and orders | 🟡 | A | 42%. The cargo shuttle flies and orders arrive. |
| Bounties | 🟡 | A | 58%. |
| Exports | 🟡 | A | Present. |
| Supply pods | 🟡 | A | Present, with `stay_after_drop`, reversing and the extraction pod. The CentCom pod launcher admin tool is missing. |
| Ore redemption and mining vendor | ✅ | C | Ported (275594a6). |
| Mining equipment and lavaland | 🟡 | A | Equipment at 85%, lavaland at 61%, necropolis chests re-ported (bd46a85d). Hierophant club has 183 unmatched lines. |
| Shuttle consoles and the labour camp | 🟡 | A | The generic console (`shuttle/console.ts`, `computer.dm`) lists each destination it can dock at, Shuttle Locked and Request Authorization for admin-controlled consoles, the access, escaped and `no_destination_swap` refusals, and the emag; the pod console is unlocked at red alert. The labour camp's claim console and one-way console follow `laborstacker.dm` and `laborshuttle.dm` (the one-way console compares the dock's name with its id, so never refuses). The subtypes follow `syndicate.dm`, `ferry.dm` and `mine_items.dm`: the syndicate console held at base for twenty minutes after a declaration of war and marking its board moved, closed to silicons outside the Syndicate; the drop pod's one-way launch from CentCom; the ferry's firewall against emags, silicons kept out, and the request console's once-a-minute message to the admins with a Move Ferry link; the mining console warning each head revolutionary once. The white ship, pirate, hunter and caravan consoles are the generic console with their mapped destinations. The admin secrets' ferry, mining and labour shuttle moves go through `SSshuttle.toggleShuttle`. Difference: the syndicate board's challenge and moved state lives with the console, so a rebuilt console starts afresh. Covered by `test/nuclear_challenge.test.ts`. |
| Radio and frequencies | 🟡 | A | Present. |
| Wires (hacking) | 🟡 | A | 47%. |
| Fields and shields | 🟡 | A | 33%. |
| Assemblies and signallers | ✅ | A | 74%. |

## Science

| System | Status | Ev. | Notes |
|---|---|---|---|
| Techwebs and nodes | 🟡 | A | 11% by name. Nodes and designs load from the typetree; `_techweb.dm` point handling (191 unmatched lines) and the R&D console (887 unmatched lines) need a read. |
| R&D machinery | 🟡 | A | 3% by name. Destructive analyser, protolathe and circuit imprinter exist. |
| Experimentor | 🟡 | A | Present; the relic's teleport calls `doTeleport` on the bluespace channel. |
| Nanites | ✅ | A | All 44 programs exist as a behaviour table in `research/nanites.ts` rather than classes. Behaviour present; style should follow the porting rules. |
| Xenobiology | 🟡 | A | See above. |
| Integrated circuits | ❌ | R | Not in the original codebase; requested ("readd circuits"). Would need porting from a /tg/ version that still had them. |
| Telescience | ❌ | R | Not in the original codebase; requested, needs map changes. |

## Away content

| System | Status | Ev. | Notes |
|---|---|---|---|
| Away missions | 🟡 | A | 65%; mission code at 67%. The hotel staff ghost role exists. |
| Space and lavaland ruins | ✅ | A | Ruin code at 61 to 89%. |
| Virtual reality | 🟡 | A | 48%. |
| Capture the flag | 🟡 | A | Present. |
| Procedural mapping | ❌ | A | 6%. |

## Events

| System | Status | Ev. | Notes |
|---|---|---|---|
| <a id="random-events"></a>Random events | ✅ | R | Every `/datum/round_event` is a class on the original's lifecycle (`events/round_event.ts`: setup, start, announce, tick, end on the original's counters, processed every two seconds), and the controls keep the original's checks (earliest start, maximum occurrences, minimum players over `get_active_player_count`, game mode lists, holidays, wizard mode, `preRunEvent`, the ten second admin cancel window and the dead chat alert); `spawnEvent()` picks by the original's weights, forcing the weight −1 holiday events. The `ghost_role` base has the original's retries and refunds; a ghost whose player moves into a new body is deleted, as `observer/Logout()` does. `priority_announce()` (Priority and Captain headers, Central Command updates with a sender override, newscaster articles), `minor_announce()`, `print_command_report()` and `SScommunications.send_message()` are ported for them, and `SSmapping.empty_space` is made on first use for the pirate and hunter ships. The core events (carp migration to the shuttle loan), the station events, the meteor and dust events, the spacevine, every wizard event, the weather and holiday events, and the events from the antagonist folders (abductors, blob, lone operative, pirates, fugitives, space dragon, nightmare, morph, revenant with the admins' Make Revenant, space ninja, alien and spider infestations, swarmer shell, sentient disease, obsession, devil, slaughter demon with its antagonist datum) are all classes; the invented market boom and crash events are gone. Differences: aurora caelus needs the `STARLIGHT` config, which is off, so it never spawns; brand intelligence skips `wires.is_all_cut()` because vendors have no wires; `random_bounty()` only draws item bounties, as only those are ported; wizard imposters join no wizard team, as the wizard team is not ported; there is no per-player `SOUND_ANNOUNCEMENTS` preference, so everyone hears announcement sounds. The immovable rod's admin aiming belongs to the admin tools row. |
| Wizard events | 🟡 | A | 14% by name. The shuffle event teleports with `doTeleport` on the magic channel. |
| Meteors and the meteor mode | ✅ | A | 57 to 67%. |
| Ion storms and AI laws | ✅ | C | Re-ported (9e6841dc). |

## Interface, client and administration

| System | Status | Ev. | Notes |
|---|---|---|---|
| Sign-in, Discord OAuth, bans at sign-in | ✅ | A | Rewritten for the web by design. |
| Chat (Goonchat replacement) | 🟡 | A | Rewritten. Emoji (`modules/emoji`, `game/emoji.ts`): `emoji_parse` turns `:name:` into the icon from the emoji sheet in OOC, asay, deadchat and admins' PMs, under the EMOJIS game option. |
| Runechat | 🟡 | A | Present on the client. |
| Tooltips | ✅ | R | `modules/tooltip` and `etips.dm` (`client/src/game/tooltip.ts`, `Hud.hover`). Inventory and storage items show the examine tooltip (`openTip`: description and `set_force_string`, or the type's own `force_string`) after the tip delay when examine tooltips are on; alerts (with their `alerttooltipstyle`), action buttons (with `buttontooltipstyle` where the datum sets one: cult and clockcult) and the blob HUD show theirs straight away. Every theme from `tooltip.html` is in the stylesheet. Toggle Examine Tooltips and Set Examine Tooltip Delay are the `enable_tips`/`tip_delay` preferences. The radial menu's tooltips wait on radial menus, which the client doesn't have; most action buttons have no description here yet, so they show their name alone. |
| Keybindings | ✅ | R | `game/keybindings.ts` and `client/src/game/input.ts` re-port `modules/keybindings` and SSinput's macro sets. The client sends every key by its BYOND name (`C2S.key`); the server keeps `keys_held` and runs `client/keyDown` (F1 adminhelp, F12 the HUD style cycle), the admin holder's keys (F3 asay, F5 aghost, F6 the admin panel as `player_panel_new`, F10 dsay), then the mob chain: the cyborg's (1 to 3 `toggle_module`, 4 intent left, Q `uneq_active`), the AI's camera groups (Ctrl and a number saves, the number jumps, \` and 0 go back, numpad numbers as plain numbers), Shift+E and Shift+B for the belt and backpack, the carbon's (R and End throw mode, 1 to 4 intents), the living's B resist, and the mob's own (Delete/H stop pulling, Insert/G and F intent right and left through `possible_a_intents` from the typetree, X/Page Up swap hands, Y/Z/Page Down `mode()`, Q/Home drop, E `quick_equip` with `equip_to_best_slot`, Alt walking while held, the numpad body zones with 8 cycling head, eyes and mouth, Ctrl and a movement key turning through `canface` and `MOB_FACE_DIRECTION_DELAY`). Movement comes from the held W/A/S/D and arrow keys, none while Ctrl is held, opposites cancelling, through the Secrets panel's remap. The Hotkeys preference (off by default, "Keybindings: Hotkeys/Default") picks the `default` set (Tab toggles the input bar, T, O and M open say, OOC and me, Backspace clears the bar) or `old_default` (typing into the input bar, only the oldmode keys and Ctrl and a letter reach the game, Ctrl+T and Ctrl+O, Tab swapping to `old_hotkeys`). F2 saves a screenshot automatically (the original's Shift check never matched). The invented rebindable keybinds window, its preference and its verb are gone. Covered by `test/keybindings.test.ts`. Not ported: F7 build mode and F8 invisimin and stealth (no such admin tools yet), Ctrl+Shift+F1's BYOND options dialog. Browsers keep Ctrl+W and Ctrl+T for themselves, so in `old_default` those two only move or speak through the hotkey sets. The cyborg always has a hand selected, so its deselection is not reproduced. |
| tgui windows | ✅ | A | Replaced by in-game movable windows, by design. |
| Client verbs (OOC, LOOC, adminhelp, self notes, playtime, ignore) | ✅ | R | `ooc.dm`, `pray.dm` and the chat toggles of `preferences_toggles.dm` (`game/client_verbs.ts`, `game/speech.ts`). OOC follows the original: the global and dead-OOC switches, the mute, the "OOC" role ban, the 1,023-character cap, the confirmation for messages starting with `. ; : #` or "say", the advertising check, the sender's own Show/Hide OOC, the ignore list, and the `ooc`/`adminooc`/`adminobserverooc` styles with GLOB.OOC_COLOR and ALLOW_ADMIN_OOCCOLOR. `handle_spam_prevention` (with AUTOMUTE_ON) guards OOC, say, deadchat, adminhelps and prayers, and automutes through the same path as `cmd_admin_mute`. Verbs: MOTD, Adminnotice and Set Admin Notice (also shown on joining), View tracked playtime, Ignore (keeping the original's quirk of naming the last player listed), Show Policy (`config/policy.json`, which is also shown on job spawn and polymorph), Pray (chaplain, cultist and spiritual prayers, prayer sound), Show/Hide OOC, Show/Hide Income Updates, Toggle OOC and Toggle Dead OOC (the OOC_DURING_ROUND game option at round start, both back on at round end), Set/Reset Player OOC Color, Set Your OOC Color (admins: BYOND membership has no equivalent), and the admin Show/Hide Radio Chatter, Deadchat, Prayers and Hear/Silence Adminhelps and Prayer Sounds. LOOC is an addition and is kept. Not ported: Fix chat and Fit Viewport (BYOND window code), and Reset Your OOC Color, which in the original only resets for BYOND members who aren't admins. |
| Client colours (`client_colour.dm`) | ✅ | R | `game/client_colour.ts` and `client/src/game/client_color.ts`. Every `/datum/client_colour` comes from the typetree with its colour (a colour multiplies, the monochrome `list(rgb(), ...)` is the matrix's rows) and priority; `add_client_colour` adds an instance kept highest priority first, `remove_client_colour` takes the first of exactly that type, and the top one is the client's `client.color`, drawn as an SVG colour matrix over the view. Used by the Monochromacy quirk, the trance (`/monochrome/trance`), the cursed heart's bloody screen and glasses: `glass_colour_type` tints the wearer's view when their `uses_glasses_colour` preference is on (off by default, flipped by alt-clicking worn glasses, with the examine hint). `animate(client, color = ...)` sequences stay on their last colour until the client colours change: the bloodbath's red, and Abscond's purple over the recital, gone again on arrival (2.5 seconds) or failure (1 second). The thermal toggle HUD's `change_glass_color` is not ported because the toggle glasses aren't. Covered by `test/client_colour.test.ts`. |
| <a id="administration"></a>Administration | 🟡 | R | About 1,500 lines against roughly 20,000. Present: player panel, aghost, jump, follow, spawn, gib, heal, smite, VV-style set var, bans and unbans, mute, kick, announce, events, secrets, one-click antagonists, adminhelp tickets and PMs, polls, play URL, title screen, logs, end round, restart, permissions by rank, check antagonists, investigate logs. Investigate logs (`game/investigate.ts`, `admin/investigate.ts`): `investigate_log` writes `<subject>.html` in the round log folder (and keeps the lines in memory), `key_name` and `AREACOORD` are ported, and the Investigate verb lists the subjects with logs first and browses one. 139 of the original 165 call sites are ported (atmos devices, canisters and portable pumps, the air alarm, pipe removal, gravity generator, SMES, supermatter, emitter, collector, field generator, singularity, particle accelerator, engineering power alarms, cables, experimentor and relics, research, protolathe builds, nanite cloud, chamber and programs, kudzu, shadowshrooms, cargo orders, shipments, sales, console and exports, hallucinations, security records and citations, the hand teleporter, presents, the launchpad, radiation contamination). The rest belong to things not ported: the BoH tear, pipe cleaners, the supermatter sliver, the security HUD record edits, record deletion and purging, the public nanite chamber's forced injection. Hallucinations log without `feedback_details` (they are functions, not datums). The one-click panel (`admin/one_click.ts`) has the original's eleven links under Admin, and its `makeAntag` Topic checks R_ADMIN and the round start and sends the original's admin messages and logs; the aliens, ninja and deathsquad cases have no link, as in the original. Make Blob asks for no resource rate, as the blob event here takes none. Notes, messages, memos and the watchlist (`admin/messages.ts`) port `sql_message_system.dm`: `create_message` with its prompts (target, unknown ckey check, text, secrecy, expiry, severity), delete, edit with the edit log, expiry (-1 clears it), severity, secrecy, the note panel (`browse_messages`: the letter index, search, memos, the watchlist with the online filter, a player's page with the note age gate from `NOTE_FRESH_DAYS`/`NOTE_STALE_DAYS` and the severity icons), `get_message_output` on connect (memos for admins, the watchlist notice, messages marked sent), the panel's Topic links, View Admin Remarks (`SEE_OWN_NOTES`) and `admin_ticket_log`. The schema gains `server`, `lasteditor`, `edits` and `deleted_ckey` (revision 1.1). Not ported: the ban panel's note on banning (the ban panel is not the original's), `convert_notes_sql`, IRC relays. The randomverbs.dm verbs (`admin/random_verbs.ts`): drop everything, subtle message, headset message (CentCom or Syndicate), global, direct and local narrate, godmode, mute and the spam automute, add custom AI law, rejuvenate, command report and command name, explosion, EM pulse, gib and gibself, check contents, view range, call and cancel the shuttle, toggle random events, set the security level, toggle the nuke, run weather, mass zombie infection and cure, polymorph all, show tip, and the admin right click entries for them. The gib verb's "Drop a brain?" question has no effect (`gib()` takes no options). Respawn character brings a ghost back as their alien caste, a monkey or a random human with their mind, antagonist gear (traitor, wizard, operative, ninja) and silicon jobs, using `create_xeno` for larvae; the original's crew record lookup is not ported (there are no locked records), so the character is always random and the player is always offered the manifest and the arrival announcement. Make Everyone Random and Make Everyones Name Random toggle `FORCE_RANDOM_NAMES_AND_APPEARANCES` and `FORCE_RANDOM_NAMES`, which `create_character` applies (with the appearance ban). `SSjob.SendToLateJoin` is ported (`sendToLateJoin`). Manage Job Slots (`manage_free_slots` and its Topic links) is ported. Modify goals lists the station goals with Announce and Remove and adds any goal type, including the plain `/datum/station_goal` with an admin's own name and report. Modify Traits (`modify_traits`, a right click entry for living mobs in place of the VV dropdown) adds from the `/mob` list of `traits_by_type` with the "adminabuse" source and removes from all or one source; 49 of the list's 81 traits exist here, and items carry no traits, so the item and bodypart lists are left out. Player Playtime, the playtime window (also linked from the player panel) and the exempt toggle are ported with job_exp.dm (see Job assignment). The adminjump.dm verbs (`admin/admin_jump.ts`): Jump to Area, Turf, Mob, Coordinate and Key, Get Mob, Get Key and Send Mob, with right click entries. Modify Antagonist Reputation is the player panel's increase, decrease, set and zero links (see Persistence). Toggle Combo HUD adds the advanced data HUDs and every antag HUD (judged by the traitor HUD, and switched off on deadmin); its Combo HUD Lighting preference is in the preferences window's admin settings, which are not ported. Not ported from randomverbs.dm: toggle hub (there is no BYOND hub). Missing: SDQL2, mass variable editing, call proc, the full VV (lists, references, mass edit), sticky bans, build mode, the CentCom pod launcher, beaker panel, borg panel, outfit manager, the game panel, the mapping verbs, debug verbs (robotize, alienize, slimeize and others), fax replies. |

## Features added on top of the original

Every addition must follow the original codebase's intent and conventions, and must not replace original
behaviour. Where an addition comes from a later /tg/station version, it should be ported from that code, not
reimagined.

| Addition | Status | Ev. | Notes |
|---|---|---|---|
| <a id="chaplain-bible-and-sects"></a>Bible and chaplain (`religion/religion.ts`) | ✅ | R | Re-ported from `book.dm` and `chaplain.dm` `after_spawn()`; the invented sects, favor, rites and altar are gone (the original has none). Present: the hollowed book, the bible as storage with holy anti-magic, the once-a-round style picker (with the honk and insuls extras), the clumsy, dexterity and non-holy checks, the 60% heal roll with brain damage on failure, the metallic taint refusal, no self-heal, the corpse smack, revealing runes, blessing water, purifying unholy water, conforming other bibles, exorcising the cult bastard sword and soulstones, the booze bible, the syndicate tome, `bible_check()`, and the chaplain founding the religion (the book titles by religion) or joining it as an acolyte with a null rod. The religion and deity custom names are read from `prefs.customNames`, which the preferences window cannot set yet (see [Jobs](#jobs)). `religion/nullrod.ts` ports the null rod family from `holy_weapons.dm`: holy anti-magic, the once-a-round weapon theme, the god hand, arm blade and chainsaw that can't be dropped, the staff that blocks bolts, the possessed blade a ghost can wake and name, the pride hammer, the carp rod's blessing and the tribal knife's shifting weight (the butchering component they add is not ported). `items/choice_beacons.ts` ports the choice beacons, including the chaplain's armaments beacon with its one kit a round. `religion/banners.ts` ports the banners and godstaff from `religion.dm` (inspiration by job, role or each banner's own condition, the special inspirations, mundane banners). Covered by `test/bible.test.ts`. |
| Ancient coronavirus | ➕ | R | Added as a one-off `defineDisease` table entry with a generic `TableDisease`, while every original disease is its own class with `stage_act`. Severity is a string, the code still carries "todo: make this better" and "todo: remove this garbage" comments, and the culture bottle is defined with `defineType` in the disease file. Rewrite as `/datum/disease/ancient_coronavirus` in the same style as the original diseases. |
| Gang war mode | ➕ | R | 295 lines "based on" the old /tg/ gang code, which ran to thousands of lines (gangtools, territories, influence, gang uniforms and weapons, dominators, implants). The mode is now a `GameMode` (`gamemodes/gang.ts`: two gangs of two bosses, three gangs from forty players). Should be ported from the last /tg/ version that had it. |
| Lava dwarfs | ➕ | A | Ported from tgstation PR #27761 (species, `mining/dwarves.ts`, `mining/dwarf_industry.ts`, about 1,400 lines). Check against the PR. |
| Paperwork as Markdown | ➕ | R | Requested. Keep the original paper features (fields, crayons, burning, stamps) working inside it. |
| Cluwne bans | ➕ | R | `game/cluwne.ts` (79 lines), built from clown gear because the original had no cluwne items. |
| Hypnotic flash | ➕ | A | In `items/flash.ts`, with the trance status effect. |
| Cloner directives (emag) | ➕ | A | In `medical/cloning.ts`: emagging an empty pod shorts its imprinting safeties and binds its clones to a directive; an occupied pod still malfunctions as in the original. |
| Sol Common | ➕ | A | Human-only language. |
| LLM AI displays and lawset | ➕ | A | AI core displays for Claude, ChatGPT, Gemini and Grok, with the LLM lawset. |
| Powersuits | ➕ | R | Invented (`items/powersuit.ts`, 259 lines), not ported from /tg/ MODsuits. |
| Lost Radio jukebox | ➕ | A | `machinery/jukebox.ts`. |
| Round tips | ➕ | R | `server/data/vm/tips.txt`. |
| Economy budget events | ➕ | R | Economy boom, economy crash and bureaucratic error in `events/events.ts`. |
| Character editor, YouTube playback, lobby title image, link bar, server limit | ➕ | A | Admin and web additions. |
| Map editor | ➕ | A | `tools/map-editor` (Python). |
| Wiki | ➕ | A | `wiki/`, the 2019 /tg/ wiki import. |
| Not yet added | ❌ | R | Heretics, integrated circuits, telescience, a drone fabricator, self-surgery, suit sensors maxed under 15 crew, temporary role bans. |

## Appendix: audit numbers by folder

Generated with `port_audit.py ../vmstation-original --by-dir --min-procs 5` on 2026-12-06. "Matched"
is the number of procs with a same-named TypeScript method on the class that handles the type.
"Coverage by lines" weights each proc by its body length. Regenerate this table when updating the ledger.

| Original | Procs | Matched | Proc lines | Coverage by lines |
|---|---|---|---|---|
| code/__DEFINES | 80 | 1 | 409 | 3% |
| code/__HELPERS | 638 | 70 | 6117 | 14% |
| code/__HELPERS/sorts | 17 | 0 | 368 | 0% |
| code/_globalvars | 132 | 0 | 281 | 0% |
| code/_globalvars/lists | 203 | 1 | 213 | 2% |
| code/_onclick | 193 | 50 | 1011 | 27% |
| code/_onclick/hud | 298 | 51 | 2988 | 31% |
| code/controllers | 54 | 14 | 648 | 16% |
| code/controllers/configuration | 38 | 4 | 419 | 3% |
| code/controllers/configuration/entries | 27 | 1 | 68 | 4% |
| code/controllers/subsystem | 519 | 72 | 6822 | 15% |
| code/controllers/subsystem/processing | 31 | 4 | 159 | 12% |
| code/datums | 551 | 137 | 4718 | 25% |
| code/datums/actions | 10 | 0 | 40 | 0% |
| code/datums/brain_damage | 148 | 23 | 986 | 16% |
| code/datums/components | 534 | 102 | 4018 | 22% |
| code/datums/components/crafting | 18 | 1 | 324 | 0% |
| code/datums/components/fantasy | 26 | 4 | 237 | 27% |
| code/datums/components/storage | 65 | 7 | 581 | 12% |
| code/datums/components/storage/concrete | 39 | 8 | 308 | 17% |
| code/datums/diseases | 72 | 59 | 1131 | 84% |
| code/datums/diseases/advance | 35 | 33 | 285 | 83% |
| code/datums/diseases/advance/symptoms | 124 | 112 | 1105 | 94% |
| code/datums/elements | 23 | 2 | 114 | 4% |
| code/datums/helper_datums | 16 | 8 | 253 | 54% |
| code/datums/looping_sounds | 11 | 2 | 65 | 15% |
| code/datums/martial | 83 | 35 | 1041 | 46% |
| code/datums/materials | 10 | 0 | 40 | 0% |
| code/datums/mood_events | 17 | 2 | 29 | 13% |
| code/datums/mutations | 100 | 86 | 548 | 76% |
| code/datums/status_effects | 151 | 11 | 950 | 10% |
| code/datums/traits | 67 | 2 | 394 | 5% |
| code/datums/weather | 8 | 5 | 83 | 65% |
| code/datums/weather/weather_types | 13 | 0 | 98 | 0% |
| code/datums/wires | 118 | 63 | 888 | 47% |
| code/game | 289 | 53 | 2147 | 16% |
| code/game/area | 38 | 20 | 342 | 54% |
| code/game/area/areas | 6 | 5 | 32 | 84% |
| code/game/gamemodes | 140 | 16 | 1144 | 8% |
| code/game/gamemodes/brother | 5 | 0 | 39 | 0% |
| code/game/gamemodes/changeling | 15 | 1 | 134 | 23% |
| code/game/gamemodes/clock_cult | 19 | 4 | 186 | 16% |
| code/game/gamemodes/clown_ops | 32 | 18 | 170 | 54% |
| code/game/gamemodes/cult | 13 | 1 | 93 | 1% |
| code/game/gamemodes/devil | 25 | 4 | 127 | 15% |
| code/game/gamemodes/meteor | 41 | 25 | 184 | 57% |
| code/game/gamemodes/monkey | 12 | 3 | 70 | 18% |
| code/game/gamemodes/nuclear | 9 | 0 | 80 | 0% |
| code/game/gamemodes/revolution | 14 | 0 | 109 | 0% |
| code/game/gamemodes/sandbox | 13 | 2 | 311 | 3% |
| code/game/gamemodes/traitor | 9 | 0 | 83 | 0% |
| code/game/gamemodes/wizard | 7 | 0 | 34 | 0% |
| code/game/machinery | 899 | 566 | 9492 | 62% |
| code/game/machinery/camera | 79 | 71 | 776 | 91% |
| code/game/machinery/computer | 256 | 143 | 5635 | 30% |
| code/game/machinery/computer/prisoner | 18 | 12 | 249 | 48% |
| code/game/machinery/doors | 255 | 123 | 2631 | 56% |
| code/game/machinery/embedded_controller | 54 | 33 | 474 | 65% |
| code/game/machinery/pipe | 34 | 22 | 255 | 45% |
| code/game/machinery/porta_turret | 78 | 54 | 837 | 80% |
| code/game/machinery/telecomms | 33 | 10 | 334 | 18% |
| code/game/machinery/telecomms/computers | 20 | 11 | 511 | 8% |
| code/game/machinery/telecomms/machines | 40 | 18 | 258 | 32% |
| code/game/mecha | 190 | 81 | 2873 | 33% |
| code/game/mecha/combat | 44 | 28 | 348 | 41% |
| code/game/mecha/equipment | 21 | 14 | 106 | 65% |
| code/game/mecha/equipment/tools | 109 | 63 | 1079 | 67% |
| code/game/mecha/equipment/weapons | 28 | 23 | 165 | 95% |
| code/game/mecha/medical | 6 | 4 | 25 | 64% |
| code/game/mecha/working | 17 | 11 | 108 | 62% |
| code/game/objects | 153 | 45 | 1078 | 36% |
| code/game/objects/effects | 213 | 131 | 1262 | 59% |
| code/game/objects/effects/decals | 21 | 15 | 125 | 87% |
| code/game/objects/effects/decals/cleanable | 39 | 29 | 177 | 71% |
| code/game/objects/effects/effect_system | 87 | 55 | 514 | 67% |
| code/game/objects/effects/spawners | 35 | 35 | 320 | 100% |
| code/game/objects/effects/temporary_visuals | 35 | 32 | 204 | 93% |
| code/game/objects/effects/temporary_visuals/projectiles | 8 | 2 | 55 | 10% |
| code/game/objects/items | 1100 | 692 | 9510 | 63% |
| code/game/objects/items/circuitboards | 30 | 23 | 188 | 77% |
| code/game/objects/items/devices | 310 | 198 | 2954 | 66% |
| code/game/objects/items/devices/PDA | 67 | 22 | 983 | 25% |
| code/game/objects/items/devices/radio | 66 | 33 | 556 | 53% |
| code/game/objects/items/grenades | 76 | 69 | 668 | 93% |
| code/game/objects/items/implants | 92 | 58 | 678 | 73% |
| code/game/objects/items/melee | 74 | 30 | 446 | 52% |
| code/game/objects/items/robot | 96 | 73 | 1126 | 83% |
| code/game/objects/items/stacks | 66 | 36 | 566 | 60% |
| code/game/objects/items/stacks/sheets | 109 | 59 | 615 | 41% |
| code/game/objects/items/storage | 392 | 76 | 2422 | 25% |
| code/game/objects/items/tanks | 93 | 44 | 564 | 57% |
| code/game/objects/items/tools | 52 | 25 | 318 | 55% |
| code/game/objects/structures | 811 | 551 | 6875 | 76% |
| code/game/objects/structures/beds_chairs | 81 | 31 | 341 | 48% |
| code/game/objects/structures/crates_lockers | 57 | 40 | 448 | 60% |
| code/game/objects/structures/crates_lockers/closets | 72 | 69 | 693 | 98% |
| code/game/objects/structures/crates_lockers/closets/secure | 57 | 56 | 482 | 99% |
| code/game/objects/structures/crates_lockers/crates | 19 | 14 | 124 | 81% |
| code/game/objects/structures/lavaland | 12 | 10 | 66 | 96% |
| code/game/objects/structures/signs | 5 | 4 | 79 | 96% |
| code/game/objects/structures/transit_tubes | 58 | 41 | 420 | 78% |
| code/game/turfs | 109 | 30 | 777 | 45% |
| code/game/turfs/openspace | 14 | 3 | 69 | 63% |
| code/game/turfs/simulated | 105 | 50 | 911 | 54% |
| code/game/turfs/simulated/floor | 97 | 66 | 459 | 71% |
| code/game/turfs/simulated/floor/plating | 41 | 27 | 184 | 65% |
| code/game/turfs/simulated/wall | 40 | 26 | 356 | 75% |
| code/game/turfs/space | 31 | 10 | 207 | 52% |
| code/modules/NTNet | 40 | 9 | 231 | 32% |
| code/modules/NTNet/services | 5 | 2 | 24 | 29% |
| code/modules/VR | 32 | 20 | 207 | 48% |
| code/modules/admin | 282 | 19 | 8438 | 1% |
| code/modules/admin/callproc | 20 | 0 | 157 | 0% |
| code/modules/admin/verbs | 237 | 8 | 4294 | 1% |
| code/modules/admin/verbs/SDQL2 | 146 | 16 | 1249 | 2% |
| code/modules/admin/view_variables | 30 | 0 | 1105 | 0% |
| code/modules/antagonists/_common | 57 | 8 | 387 | 21% |
| code/modules/antagonists/abductor | 25 | 5 | 115 | 12% |
| code/modules/antagonists/abductor/abductee | 7 | 7 | 22 | 100% |
| code/modules/antagonists/abductor/equipment | 70 | 55 | 555 | 86% |
| code/modules/antagonists/abductor/equipment/glands | 39 | 36 | 295 | 97% |
| code/modules/antagonists/abductor/machinery | 50 | 40 | 505 | 85% |
| code/modules/antagonists/ashwalker | 6 | 0 | 12 | 0% |
| code/modules/antagonists/blob | 73 | 51 | 763 | 87% |
| code/modules/antagonists/blob/blobstrains | 71 | 45 | 303 | 61% |
| code/modules/antagonists/blob/structures | 58 | 51 | 396 | 90% |
| code/modules/antagonists/brother | 18 | 2 | 107 | 9% |
| code/modules/antagonists/changeling | 55 | 40 | 479 | 80% |
| code/modules/antagonists/changeling/powers | 110 | 75 | 1088 | 66% |
| code/modules/antagonists/clockcult | 88 | 38 | 549 | 26% |
| code/modules/antagonists/clockcult/clock_effects | 59 | 40 | 515 | 73% |
| code/modules/antagonists/clockcult/clock_helpers | 91 | 17 | 582 | 19% |
| code/modules/antagonists/clockcult/clock_items | 108 | 71 | 1159 | 55% |
| code/modules/antagonists/clockcult/clock_items/clock_weapons | 8 | 5 | 81 | 62% |
| code/modules/antagonists/clockcult/clock_mobs | 26 | 10 | 268 | 46% |
| code/modules/antagonists/clockcult/clock_scriptures | 21 | 0 | 144 | 0% |
| code/modules/antagonists/clockcult/clock_structures | 81 | 57 | 992 | 58% |
| code/modules/antagonists/clockcult/clock_structures/trap_triggers | 6 | 5 | 38 | 94% |
| code/modules/antagonists/clockcult/clock_structures/traps | 11 | 7 | 92 | 58% |
| code/modules/antagonists/creep | 20 | 1 | 198 | 1% |
| code/modules/antagonists/cult | 234 | 115 | 2876 | 56% |
| code/modules/antagonists/devil | 46 | 14 | 463 | 45% |
| code/modules/antagonists/devil/sintouched | 10 | 3 | 40 | 12% |
| code/modules/antagonists/devil/true_devil | 30 | 11 | 168 | 57% |
| code/modules/antagonists/disease | 52 | 32 | 494 | 59% |
| code/modules/antagonists/ert | 14 | 2 | 45 | 8% |
| code/modules/antagonists/fugitive | 35 | 6 | 275 | 16% |
| code/modules/antagonists/highlander | 6 | 3 | 51 | 76% |
| code/modules/antagonists/monkey | 20 | 3 | 140 | 12% |
| code/modules/antagonists/morph | 17 | 10 | 137 | 56% |
| code/modules/antagonists/ninja | 13 | 4 | 118 | 63% |
| code/modules/antagonists/nukeop | 38 | 4 | 288 | 7% |
| code/modules/antagonists/nukeop/equipment | 64 | 28 | 690 | 53% |
| code/modules/antagonists/official | 5 | 0 | 25 | 0% |
| code/modules/antagonists/pirate | 10 | 0 | 65 | 0% |
| code/modules/antagonists/revenant | 63 | 51 | 659 | 82% |
| code/modules/antagonists/revolution | 36 | 0 | 272 | 0% |
| code/modules/antagonists/slaughter | 15 | 10 | 99 | 55% |
| code/modules/antagonists/survivalist | 6 | 2 | 18 | 27% |
| code/modules/antagonists/swarmer | 92 | 20 | 380 | 31% |
| code/modules/antagonists/traitor | 35 | 3 | 469 | 2% |
| code/modules/antagonists/traitor/IAA | 19 | 0 | 176 | 0% |
| code/modules/antagonists/traitor/equipment | 55 | 18 | 516 | 27% |
| code/modules/antagonists/valentines | 8 | 2 | 34 | 11% |
| code/modules/antagonists/wizard | 30 | 20 | 205 | 71% |
| code/modules/antagonists/wizard/equipment | 75 | 46 | 806 | 65% |
| code/modules/assembly | 180 | 131 | 1316 | 74% |
| code/modules/atmospherics/environmental | 61 | 20 | 536 | 40% |
| code/modules/atmospherics/gasmixtures | 92 | 41 | 643 | 36% |
| code/modules/atmospherics/machinery | 81 | 70 | 953 | 90% |
| code/modules/atmospherics/machinery/components | 19 | 17 | 98 | 91% |
| code/modules/atmospherics/machinery/components/binary_devices | 75 | 65 | 551 | 92% |
| code/modules/atmospherics/machinery/components/trinary_devices | 27 | 23 | 264 | 93% |
| code/modules/atmospherics/machinery/components/unary_devices | 112 | 97 | 1016 | 92% |
| code/modules/atmospherics/machinery/other | 23 | 22 | 178 | 97% |
| code/modules/atmospherics/machinery/pipes | 62 | 39 | 180 | 86% |
| code/modules/atmospherics/machinery/pipes/heat_exchange | 17 | 17 | 96 | 100% |
| code/modules/atmospherics/machinery/portable | 53 | 47 | 581 | 95% |
| code/modules/awaymissions | 123 | 84 | 830 | 65% |
| code/modules/awaymissions/mission_code | 49 | 30 | 396 | 67% |
| code/modules/buildmode | 42 | 10 | 176 | 22% |
| code/modules/buildmode/submodes | 34 | 5 | 314 | 3% |
| code/modules/cargo | 128 | 52 | 1636 | 42% |
| code/modules/cargo/bounties | 39 | 9 | 246 | 58% |
| code/modules/cargo/exports | 18 | 0 | 90 | 0% |
| code/modules/client | 146 | 2 | 3023 | 0% |
| code/modules/client/verbs | 44 | 0 | 586 | 0% |
| code/modules/clothing | 82 | 54 | 546 | 52% |
| code/modules/clothing/glasses | 43 | 32 | 268 | 75% |
| code/modules/clothing/gloves | 10 | 4 | 31 | 38% |
| code/modules/clothing/head | 75 | 53 | 463 | 63% |
| code/modules/clothing/masks | 38 | 19 | 339 | 48% |
| code/modules/clothing/neck | 7 | 4 | 56 | 75% |
| code/modules/clothing/outfits | 30 | 0 | 314 | 0% |
| code/modules/clothing/shoes | 42 | 21 | 253 | 43% |
| code/modules/clothing/spacesuits | 162 | 107 | 1314 | 68% |
| code/modules/clothing/suits | 57 | 38 | 379 | 51% |
| code/modules/clothing/under | 32 | 27 | 271 | 78% |
| code/modules/detectivework | 36 | 12 | 268 | 56% |
| code/modules/discord | 6 | 0 | 100 | 0% |
| code/modules/economy | 14 | 6 | 160 | 63% |
| code/modules/error_handler | 16 | 2 | 202 | 9% |
| code/modules/events | 255 | 61 | 2368 | 32% |
| code/modules/events/holiday | 15 | 8 | 113 | 60% |
| code/modules/events/wizard | 38 | 9 | 365 | 14% |
| code/modules/fields | 84 | 26 | 404 | 33% |
| code/modules/flufftext | 70 | 43 | 1059 | 81% |
| code/modules/food_and_drinks | 26 | 17 | 269 | 69% |
| code/modules/food_and_drinks/drinks | 17 | 13 | 197 | 71% |
| code/modules/food_and_drinks/drinks/drinks | 17 | 12 | 215 | 68% |
| code/modules/food_and_drinks/food | 103 | 71 | 898 | 69% |
| code/modules/food_and_drinks/food/snacks | 9 | 2 | 51 | 35% |
| code/modules/food_and_drinks/kitchen_machinery | 129 | 83 | 1351 | 70% |
| code/modules/food_and_drinks/recipes | 10 | 1 | 34 | 5% |
| code/modules/games | 9 | 5 | 99 | 40% |
| code/modules/goonchat | 21 | 1 | 154 | 1% |
| code/modules/holiday | 89 | 17 | 325 | 17% |
| code/modules/holodeck | 61 | 54 | 463 | 82% |
| code/modules/hydroponics | 191 | 124 | 2038 | 70% |
| code/modules/hydroponics/beekeeping | 17 | 13 | 196 | 67% |
| code/modules/hydroponics/grown | 83 | 66 | 666 | 89% |
| code/modules/jobs | 52 | 3 | 638 | 10% |
| code/modules/jobs/job_types | 50 | 2 | 405 | 3% |
| code/modules/keybindings | 17 | 0 | 276 | 0% |
| code/modules/language | 33 | 8 | 273 | 17% |
| code/modules/library | 62 | 43 | 1011 | 49% |
| code/modules/lighting | 49 | 12 | 532 | 19% |
| code/modules/mapping | 49 | 13 | 682 | 25% |
| code/modules/mapping/space_management | 26 | 4 | 287 | 6% |
| code/modules/mining | 190 | 110 | 2017 | 61% |
| code/modules/mining/equipment | 132 | 109 | 697 | 85% |
| code/modules/mining/laborcamp | 13 | 7 | 106 | 78% |
| code/modules/mining/lavaland | 86 | 55 | 816 | 61% |
| code/modules/mining/lavaland/ruins | 5 | 5 | 58 | 100% |
| code/modules/mob | 253 | 24 | 2437 | 14% |
| code/modules/mob/dead | 14 | 2 | 85 | 20% |
| code/modules/mob/dead/new_player | 34 | 1 | 924 | 0% |
| code/modules/mob/dead/observer | 72 | 17 | 693 | 35% |
| code/modules/mob/living | 340 | 80 | 3013 | 29% |
| code/modules/mob/living/brain | 81 | 53 | 650 | 77% |
| code/modules/mob/living/carbon | 180 | 38 | 2372 | 26% |
| code/modules/mob/living/carbon/alien | 69 | 27 | 334 | 44% |
| code/modules/mob/living/carbon/alien/humanoid | 59 | 17 | 482 | 28% |
| code/modules/mob/living/carbon/alien/humanoid/caste | 15 | 7 | 111 | 51% |
| code/modules/mob/living/carbon/alien/larva | 28 | 9 | 139 | 41% |
| code/modules/mob/living/carbon/alien/special | 30 | 25 | 230 | 94% |
| code/modules/mob/living/carbon/human | 263 | 50 | 4449 | 20% |
| code/modules/mob/living/carbon/human/species_types | 267 | 27 | 1859 | 9% |
| code/modules/mob/living/carbon/monkey | 70 | 25 | 831 | 54% |
| code/modules/mob/living/silicon | 85 | 42 | 516 | 58% |
| code/modules/mob/living/silicon/ai | 114 | 57 | 1278 | 52% |
| code/modules/mob/living/silicon/ai/freelook | 34 | 27 | 297 | 80% |
| code/modules/mob/living/silicon/pai | 84 | 30 | 819 | 24% |
| code/modules/mob/living/silicon/robot | 137 | 45 | 1592 | 48% |
| code/modules/mob/living/simple_animal | 143 | 62 | 1400 | 41% |
| code/modules/mob/living/simple_animal/bot | 297 | 223 | 3693 | 80% |
| code/modules/mob/living/simple_animal/friendly | 105 | 72 | 944 | 64% |
| code/modules/mob/living/simple_animal/friendly/drone | 75 | 24 | 550 | 31% |
| code/modules/mob/living/simple_animal/guardian | 43 | 18 | 385 | 44% |
| code/modules/mob/living/simple_animal/guardian/types | 78 | 45 | 567 | 67% |
| code/modules/mob/living/simple_animal/hostile | 290 | 136 | 2103 | 33% |
| code/modules/mob/living/simple_animal/hostile/bosses | 16 | 9 | 132 | 44% |
| code/modules/mob/living/simple_animal/hostile/gorilla | 12 | 1 | 88 | 7% |
| code/modules/mob/living/simple_animal/hostile/jungle | 60 | 22 | 432 | 23% |
| code/modules/mob/living/simple_animal/hostile/megafauna | 256 | 150 | 2046 | 60% |
| code/modules/mob/living/simple_animal/hostile/mining_mobs | 77 | 48 | 446 | 73% |
| code/modules/mob/living/simple_animal/hostile/retaliate | 14 | 9 | 90 | 62% |
| code/modules/mob/living/simple_animal/slime | 71 | 35 | 1103 | 69% |
| code/modules/modular_computers | 8 | 6 | 232 | 93% |
| code/modules/modular_computers/NTNet/NTNRC | 9 | 2 | 37 | 18% |
| code/modules/modular_computers/computers | 7 | 0 | 44 | 0% |
| code/modules/modular_computers/computers/item | 71 | 53 | 660 | 75% |
| code/modules/modular_computers/computers/machinery | 26 | 16 | 134 | 70% |
| code/modules/modular_computers/file_system | 24 | 16 | 143 | 66% |
| code/modules/modular_computers/file_system/programs | 69 | 32 | 1362 | 19% |
| code/modules/modular_computers/file_system/programs/antagonist | 12 | 0 | 225 | 0% |
| code/modules/modular_computers/hardware | 63 | 57 | 384 | 94% |
| code/modules/ninja | 13 | 8 | 97 | 53% |
| code/modules/ninja/suit | 41 | 12 | 422 | 36% |
| code/modules/ninja/suit/n_suit_verbs | 17 | 5 | 180 | 29% |
| code/modules/paperwork | 166 | 105 | 1561 | 57% |
| code/modules/photography | 10 | 1 | 143 | 15% |
| code/modules/photography/camera | 26 | 4 | 293 | 11% |
| code/modules/photography/photos | 30 | 22 | 192 | 74% |
| code/modules/plumbing | 21 | 4 | 192 | 23% |
| code/modules/plumbing/plumbers | 26 | 14 | 163 | 52% |
| code/modules/power | 440 | 373 | 4071 | 89% |
| code/modules/power/singularity | 148 | 103 | 1324 | 77% |
| code/modules/power/singularity/particle_accelerator | 36 | 21 | 381 | 72% |
| code/modules/power/supermatter | 30 | 19 | 496 | 72% |
| code/modules/power/tesla | 33 | 24 | 319 | 82% |
| code/modules/procedural_mapping | 15 | 2 | 178 | 6% |
| code/modules/procedural_mapping/mapGeneratorModules | 7 | 3 | 33 | 24% |
| code/modules/procedural_mapping/mapGenerators | 11 | 1 | 108 | 5% |
| code/modules/projectiles | 98 | 46 | 936 | 49% |
| code/modules/projectiles/ammunition | 11 | 4 | 99 | 33% |
| code/modules/projectiles/ammunition/caseless | 5 | 4 | 49 | 87% |
| code/modules/projectiles/boxes_magazines | 11 | 4 | 94 | 58% |
| code/modules/projectiles/boxes_magazines/external | 17 | 17 | 45 | 100% |
| code/modules/projectiles/boxes_magazines/internal | 7 | 1 | 32 | 6% |
| code/modules/projectiles/guns | 53 | 18 | 532 | 42% |
| code/modules/projectiles/guns/ballistic | 89 | 62 | 481 | 59% |
| code/modules/projectiles/guns/energy | 121 | 80 | 607 | 63% |
| code/modules/projectiles/guns/magic | 17 | 15 | 78 | 94% |
| code/modules/projectiles/guns/misc | 84 | 42 | 608 | 42% |
| code/modules/projectiles/projectile | 43 | 33 | 441 | 81% |
| code/modules/projectiles/projectile/bullets | 22 | 20 | 106 | 88% |
| code/modules/projectiles/projectile/energy | 18 | 14 | 70 | 84% |
| code/modules/projectiles/projectile/reusable | 5 | 3 | 26 | 23% |
| code/modules/projectiles/projectile/special | 38 | 26 | 246 | 68% |
| code/modules/reagents | 32 | 22 | 219 | 74% |
| code/modules/reagents/chemistry | 71 | 9 | 788 | 26% |
| code/modules/reagents/chemistry/machinery | 119 | 61 | 1347 | 67% |
| code/modules/reagents/chemistry/reagents | 508 | 1 | 3194 | 0% |
| code/modules/reagents/chemistry/recipes | 100 | 2 | 557 | 1% |
| code/modules/reagents/reagent_containers | 96 | 66 | 859 | 74% |
| code/modules/recycling | 45 | 37 | 358 | 84% |
| code/modules/recycling/disposal | 103 | 82 | 757 | 84% |
| code/modules/research | 133 | 43 | 1860 | 28% |
| code/modules/research/machinery | 27 | 2 | 300 | 3% |
| code/modules/research/nanites | 119 | 64 | 1213 | 73% |
| code/modules/research/nanites/nanite_programs | 147 | 0 | 947 | 0% |
| code/modules/research/techweb | 68 | 7 | 336 | 11% |
| code/modules/research/xenobiology | 73 | 25 | 910 | 39% |
| code/modules/research/xenobiology/crossbreeding | 302 | 137 | 1852 | 55% |
| code/modules/ruins | 6 | 5 | 54 | 98% |
| code/modules/ruins/lavalandruin_code | 27 | 15 | 209 | 61% |
| code/modules/ruins/objects_and_mobs | 38 | 29 | 292 | 89% |
| code/modules/ruins/spaceruin_code | 38 | 28 | 290 | 89% |
| code/modules/security_levels | 21 | 10 | 186 | 75% |
| code/modules/shuttle | 244 | 64 | 2223 | 22% |
| code/modules/spells | 37 | 32 | 348 | 93% |
| code/modules/spells/spell_types | 178 | 109 | 1759 | 62% |
| code/modules/station_goals | 69 | 41 | 478 | 74% |
| code/modules/surgery | 126 | 32 | 1147 | 27% |
| code/modules/surgery/advanced | 25 | 0 | 177 | 0% |
| code/modules/surgery/advanced/bioware | 29 | 2 | 99 | 12% |
| code/modules/surgery/bodyparts | 109 | 67 | 1152 | 68% |
| code/modules/surgery/organs | 196 | 160 | 1785 | 90% |
| code/modules/tgs/core | 37 | 2 | 123 | 9% |
| code/modules/tgs/v3210 | 20 | 0 | 150 | 0% |
| code/modules/tgs/v4 | 18 | 0 | 226 | 0% |
| code/modules/tgui | 46 | 1 | 299 | 6% |
| code/modules/tgui/states | 52 | 1 | 105 | 1% |
| code/modules/tooltip | 6 | 1 | 45 | 13% |
| code/modules/unit_tests | 16 | 2 | 80 | 6% |
| code/modules/uplink | 27 | 11 | 198 | 19% |
| code/modules/vehicles | 140 | 77 | 766 | 65% |
| code/modules/vehicles/cars | 31 | 17 | 205 | 73% |
| code/modules/vending | 43 | 12 | 482 | 30% |
| code/modules/zombie | 13 | 12 | 99 | 92% |

# PORT LEDGER

what got ported from the DM codebase (`vmstation-original`, ~518k lines of DM) and what didn't (yet).
every ported change gets committed + pushed to the `port` branch and ticked off here.

legend: ✅ ported · 🟡 partly ported (playable, missing bits listed) · ❌ not yet

## how the port works

* **data is scripted, behaviour is hand written.**
  * `tools/scripts/port-scripts/dm2types.py` pulls every type path + var default out of the DM code into
    `server/data/types/*.json` (the "typetree", 18k types). so `/obj/item/toy/waterballoon` already knows
    its name, desc, icon and icon_state without anyone writing a class.
  * `dmm2json.py` converts all 182 maps to pretty json (`server/data/maps`). (it also repairs a busted string
    in ministation.dmm that had a missing quote on the genetics door.)
  * `dmi2sheet.py` turns all 751 `.dmi` icon files into png spritesheets + json state indexes.
  * `copy-assets.sh` copies sounds/strings/configs.
* **behaviour** (procs) is rewritten by hand into TypeScript classes in `server/src/game/**`, registered against
  type paths (`registerType("/obj/machinery/door/airlock", Airlock)`). subtypes without their own class use the
  nearest registered parent + their typetree vars. no DM-compatibility shims.

## engine

| thing | status | notes |
|---|---|---|
| datum/atom/movable/obj/item/mob/turf/area base classes | ✅ | `server/src/engine`. visual vars auto-sync to clients |
| type registry + typetree var defaults | ✅ | |
| map loader (TGM + old dmm format) | ✅ | centcom on z1, station on z2 |
| Master controller + subsystems | ✅ | 20 ticks/sec like the og world.fps |
| movement, bumping, border objects, diagonal moves | ✅ | server authoritative, no prediction, client glides |
| pulling | ✅ | |
| throwing | ✅ | |
| line of sight (view) | ✅ | recursive shadowcasting, 15x15 view |
| per-client vision sync | ✅ | only stuff in your view gets sent |
| do_after progress bars | ✅ | |
| icon smoothing (walls, windows, tables, carpet) | ✅ | |
| lighting | ✅ | client side radial lights with wall/door occlusion (line of sight per light) |
| sound (positional) | ✅ | |
| atmospherics (LINDA) | 🟡 | gas mixtures (all 13 gases), active-turf sharing, space venting, spacewind, plasma fires + hotspots, visible gas overlays. pipe networks (see atmospherics machines). no excited groups / superconduction yet |
| power (powernets, apcs, smes) | ✅ | smart cables -> powernets, apc cells/channels/auto shutoff, terminals, smes in/out, electrocution |
| shuttles | 🟡 | template loading + rotation, docking ports, transit (hyperspace) level, emergency shuttle timeline (call/recall/dock/escape/round end, auto call), arrivals latejoin, crush at landing. cargo shuttle flights not wired yet |
| z-levels beyond centcom + station (lavaland, space ruins) | ✅ | lavaland (+ random lava ruins), Deep Space 255x255 (DJ station + 8 random space ruins), away missions |
| explosions | ✅ | dev/heavy/light/flash, bomb cap from settings (raised), sounds + screen shake |

## web / infra

| thing | status | notes |
|---|---|---|
| discord oauth sign in | ✅ | `/auth/discord`. dev login only in testing config |
| sign in page with ban display + wiki/source links | ✅ | |
| map editor (tools/map-editor, python/tkinter, real sprites, place/erase/inspect/vars/undo, lossless save) | ✅ | build/mapedit.sh |
| wiki (/wiki, wiki/ folder) | ✅ | 229 pages of the 2019 /tg/station wiki imported from the Internet Archive (tools/scripts/wiki/import_tgwiki.py) + our additions in wiki/pages, Vector skin, search, generated data tables, in-game manuals open it. wiki/build.sh -> wiki/dist |
| appsettings.json / .testing / .local | ✅ | |
| admin ranks from settings | ✅ | mentor, moderator, admin, developer, superadmin, gamemaster, each mapped to the og R_* rights flags (admin/rights.ts, admins.ranks in appsettings); every admin action checks its flag like check_rights() |
| server player limit (admins bypass) | ✅ | default 80 |
| server console (minecraft style) | ✅ | `help` |
| reboot between rounds | ✅ | exit code 77, run.sh restarts |
| reconnect screen | ✅ | |
| MariaDB schema + db layer | ✅ | falls back to memory+json when off |
| playtime tracking | ✅ | actually saved to the db this time |
| bans (server, role w/ expiry, cluwne) | ✅ | cluwne bans transform you on the spot and on every spawn (arrivals) |
| polls (5h playtime minimum, votable from OOC tab) | ✅ | |
| browser tab notifications (ahelp, pm) | ✅ | |

## client

| thing | status | notes |
|---|---|---|
| map rendering (icons, overlays, dirs, animations, tint) | ✅ | |
| hud (inventory, hands, intents, zone sel, actions) | ✅ | midnight style |
| chat panel (tabs, settings gear, font size, dark/light) | ✅ | |
| stat panel with verb tabs | ✅ | |
| resizable layout (drag splitters) | ✅ | |
| in-game windows (drag, resize) instead of browser popups | ✅ | |
| right click context menu | ✅ | |
| keybinds (rebindable, alt+arrows to face) | ✅ | |
| runechat | ✅ | shorter linger than the og |
| lobby (title screen, ready, latejoin, observe) | ✅ | |
| character setup | ✅ | incl. preview doll (4 dirs, dressed for your top job) |

## game systems (code/modules)

| module | status | notes |
|---|---|---|
| mob/living, carbon, human | 🟡 | zero-g movement (push off + drift, jetpacks; game/mobs/spacemove.ts), damage, crit, death, stuns, intents, punching, disarm, grabs, cpr, equipment slots, examine, breathing (internals, o2/co2/plasma/n2o/miasma), pressure + temperature damage, explosions (fixed: mobs used to ignore them), organs, limbs and surgery (see medical) |
| species | 🟡 | human, lizard, plasmaman, pod, fly, skeleton, zombie, ashwalker, lava dwarf (data + basic hooks) |
| mob/dead/observer (ghosts) | ✅ | orbit, teleport, reenter, deadchat |
| speech, radio prefixes | ✅ | say/whisper, radio routed through the real telecomms chain (machinery/telecomms.ts: autolinks, freq filters, processors/compression, server logs, relays, monitor + log consoles, multitool menus) |
| languages | ✅ | code/modules/language: every /datum/language from the typetree (properties, scramble with its 50-line cache, icon flags), language holders per mob type (initial_language_holder: monkey, alien, synthetic shadow languages, drone, slime, swarmer, construct, clockmob, universal), tongue rules (tongue/could_speak_in_language, TONGUELESS_SPEECH), default language by priority, Language Menu (select default, admin grant/remove/omnitongue), chat icons. Sources: ashwalkers (Draconic default), cultists (Nar'Sian), traitor AIs (Codespeak), pirate hat (Piratespeak), space drugs (Beachtongue). /vm/station additions: Sol Common (humans), Draconic for lizards, Squipple (squidpeople). Not yet: aphasia trauma, Foreigner quirk, slime gland, voice change symptom (those systems are not ported) |
| emotes | ✅ | from the og emote datums |
| jobs + outfits + access | ✅ | job slots, prefs, outfits from typetree, id access |
| ticker / round lifecycle | ✅ | |
| game modes | 🟡 | extended, traitor, traitor+ling, changeling, revolution, cult, nuclear, wizard, blob, gang war, meteor. no secret-extended variants/dynamic |
| communications console + security levels + announcements | ✅ | call/recall, captain announcements, alert level, centcom/syndicate messages |
| computers (base) | ✅ | screen/keyboard overlays, disassembly |
| doors (airlock, firedoor, windoor, poddoor) | 🟡 | access, bolts, wires hacking, emag, crowbar, welding, door assemblies (wrench/wire/electronics with access config/screwdriver, glass, naming) |
| structures (tables, chairs, beds, windows, grilles, girders, lattice, racks, closets, signs, false walls) | 🟡 | + extinguisher/fireaxe cabinets, tank dispensers, filing cabinets, noticeboards, gun/display cases, janitor carts, wooden/mineral doors, plastic flaps, transit tubes, mirrors, dressers. ladders (plain + sturdy id/height ones; objects/ladders.ts). no fireplaces/exercise equipment yet |
| closets/lockers | ✅ | incl. emag lockers (issue list) |
| turfs (floors, plating, walls, r-walls, space, lava, chasm, mineral) | 🟡 | |
| items: clothing, id cards, pda, stacks, welder, flashlight, shards, storage | 🟡 | + medical stacks, extinguishers, paper bins, implanters, energy swords, two-handed weapons, lighters/cigarettes, bike horns, pinpointers, GPS, stethoscopes, crayons, monkey cubes, mesons/thermals vision. no cameras/t-ray/RCD/signalers yet |
| lights + light switches | ✅ | |
| everyday station machines | ✅ | door/flasher buttons (shutters, blast doors), brig cell timers, mounted flashers, turrets, rechargers + cell chargers, chem heater, all-in-one grinder, teleporter (console + hub + beacons), smartfridges, morgue trays, crematorium, sinks, showers, space heaters. conveyor belts + switches, recycler (emag = gibs), photocopier. no newscaster/holopad yet |
| admin: panel, player panel, VV, logs, bans, notes, tickets/ahelp, spawn, smite | 🟡 | revamped single panel |
| reagents / chemistry | 🟡 | all 502 reagents + 372 reactions from the typetree, holders, transfers, temperature, metabolism, overdoses, touch effects. ~60 reagents with hand ported effects + generic food/booze/toxin rules. chem dispenser, chemmaster, tanks, special reactions (explosives incl. potassium/nitroglycerin/black powder/meth, teslium, smoke, foam, metal foam, flash/sonic powder, EMP, sorium/LDM vortexes, item-making reactions like dough/cheese/gold/soap/candles/synthmeat, life/corgium/beesplosion) |
| crafting (hud craft button) | ✅ | every /datum/crafting_recipe from the typetree (food + weapons + misc), items/reagents/tools in reach |
| kitchen | 🟡 | microwave (cooked_type, burnt messes, metal = bad idea), food processor, gibber, deep fryer (fry anything) |
| food & drinks | 🟡 | eating (bites, trash, disgust), drinking (gulps), drinking glasses take the drink's look, soda/booze dispensers, kitchen machines (see kitchen). prison tofu un-grossed (issue list), nuka cola nerfed (issue list) |
| hydroponics | 🟡 | trays (water/nutrients/weeds/toxicity, growth stages, harvest scaled by potency, repeat harvest, mutagen mutations), seed extractor, plant analyzer, biogenerator (all og biogen recipes), bees (apiaries, pollination, honeycomb, stings), plant genes + DNA manipulator (trait/stat disks; glow, densified/separated chemicals, perennial) |
| atmospherics machines | 🟡 | tanks (internals), canisters (valve/release/tank), vents + scrubbers (act as if distro/waste are always fed), air alarms, fire alarms, firelocks auto-close, gas analyzer, tank bombs (igniter assembly + welded valve) and tank transfer valves (atmos/bombs.ts), tanks react + rupture while cooking. real pipe networks: pipes (macro types synthesized, layers, hidden under floors) form pipelines; vents/scrubbers/pumps/volume pumps/passive gates/valves/filters/mixers/injectors/connectors/thermomachines/heat exchange pipes move gas. vents not on any pipe keep the always-fed fallback |
| footsteps, ambience, title music | ✅ | og footstep component + footsteps.dm tables (game/footsteps.ts), area/Entered ship hum + ambientsounds with the 60s cooldown, SSticker login_music in the lobby, welcome.ogg at round start (game/ambience.ts). client ambience/ship ambience toggles |
| admin server + debug tabs | ✅ | in-game Server tab (R_SERVER: status + every console command, op/deop need R_PERMISSIONS), Debug tab (R_DEBUG: controller pause, make powernets/pipenets, air status, atom counts, del-all, jump to coord), Toggle Admin verb |
| r&d servers | ✅ | server heat (space-heater style), og temperature penalty on mining, EMP downtime, disable toggle, server controller UI + research log (research/servers.ts) |
| pipe dispensers | ✅ | atmos + disposal dispensers using the RPD lists, cooldowns, recycling, wrench anchor (atmos/construction.ts) |
| atmos monitoring + tank consoles | ✅ | air sensors (pressure/temp/gas %), atmos_control monitor (sensor list by og id tags), tank consoles driving input injector (mapId) + output siphon vent (idTag, internalPressureBound) (atmos/atmos_control.ts) |
| blocking, shieldgens, reflectors | ✅ | og check_shields on melee/unarmed/thrown/projectile (held item block_chance, energy weapons only lit, shields only vs projectiles); anti-breach shieldgen (space tiles in range 4, lock, repair); reflectors single/double/box w/ og incidence math + projectile reflect continuation, construction, weld/wrench, alt-click angle (objects/shields.ts) |
| teleporter | ✅ | console (Teleporter/Gate regimes, beacons + tracking implants, calibration timer by accuracy), power station (engage, multitool linking by capacitor efficiency), hub (ready state, matter bin accuracy, fly + rads when uncalibrated) (machinery/teleporter.ts) |
| gravity generator | ✅ | 3x3 main + parts, breaker UI, charge/discharge with overlays + rad, per-z generator list, og has_gravity (area hasGravity / generators / no-generator z = gravity) feeding spacemove noGravity + push-off rules, break + 4-step repair (power/gravity.ts) |
| machine + computer construction | ✅ | circuit boards (req/def components from typetree), machine frame states 1-3, computer frame states 0-4, lazy default component parts, crowbar deconstruction via toolAct fallback hook, computer screwdriver deconstruct to glassed frame, RPED exchange + frame fill (machinery/construction.ts) |
| PopulateContents | ✅ | 360 og PopulateContents procs extracted to data/vm/populate.json (tools/scripts/port-scripts/extract_populate.py: new/loops/prob/rand+pickweight switches/pick vars/items_inside/fill/..()/qdel), interpreted by objects/populate.ts for storage + closets |
| nanites | ✅ | component (volume/regen/safety/cloud/stealth, 20 programs), all 67 og programs incl. sensors, comm, relays, rogue/software errors, emp/shock/death hooks, subdermal access, health-scan line; designs from /datum/design/nanites via researchedDesignIds; disks, program hub, programmer, cloud controller (backups), chamber + console, public chamber, remote + comm remote, scanner (research/nanites.ts, research/nanite_machines.ts) |
| martial arts + granters | ✅ | framework (streaks, temp arts w/ base restore, stance buttons, block in throw mode, projectile deflect hook), krav maga, sleeping carp, CQC + Close Quarters Cooking, boxing, wrestling, plasma fist, psychotic brawling, mushroom punch; gloves/belt teach while worn; krav + spell implants; martial + spell granters; wizard spells refactored into a per-mob caster (combat/martial.ts, antag/wizard.ts) |
| holocalls | ✅ | pad UI (request AI / call by area / answer / reject / disconnect), ringing icon, 20s dial timeout, caller must stay on pad, appearance-copied hologram, eye follows hologram, preMove steering within pad range, two-way speech relay, End Holocall verb (silicon/holopad.ts) |
| photography extras | ✅ | photo albums (photo-only storage, persistence_id albums saved at round end to data/runtime), picture wallframes + frames (mount via wallframes afterAttach, screwdriver/wrench decon, wirecutter removal), silicon cameras (camera mode via preClick, AI eye LOS, borg sync to AI, view/delete/print verbs), newscaster story + wanted photos (items/photography.ts) |
| singularity + tesla engines | ✅ | field generators (secure/weld, emitter charge, warmup, shared power draw, setup_field up to 8 tiles), containment fields (shock + throw, CanPass), singularity stages 1-6 w/ grav pull, consume (gib/scrape/eat), field-aware movement, cardinals growth check, events, collectors; singularity + tesla generators; PA parts + control box (construction, part scan, strength, emag 3, particles); energy ball (miniballs, dusting, rod protection) + tesla_zap priority chain, tesla coils, grounding rods (power/singularity.ts) |
| voice / health / infrared / mousetrap assemblies | ✅ | voice 4 modes + multitool + hear hook, health sensor crit/death alt-click, infrared beams (i_beam effects, visible toggle, rotate, refresh on move), mousetrap run-trigger/clumsy snap/mouse splat (items/assembly2.ts) |
| PDA cartridges | ✅ | all og carts (access + bot flags from typetree), default carts per PDA type, eject/insert, programs: manifest, status display, power monitor, med/sec records, supply, bots interlink (MULE + patrol/summon), custodial locator, signaler, newscaster, remote door, scan modes 1/3/4/5, atmos scan, flashlight; virus carts clown/mime/detomatix (difficulty roll + explode)/frame (uplink w/ loaded TC) (items/cartridges.ts) |
| MULEbot + ED-209 | ✅ | MULE load/unload crates (anything when emagged), delivery beacon nav, home + auto return/pickup/report, riders, run over + blood tracks, cell, panel UI (mobs/bots/mulebot.ts); ED-209 ranged fire (net/laser/lasertag), lasertag team threat + tag disable, full 10-step assembly from robot frame + metal (mobs/bots/ed209.ts) |
| easel + canvas | ✅ | easel holds + drags canvas, canvases of all 4 og sizes w/ pixel paint (crayon) / scrub (soap, rag) / wipe; og self-deleting canvas bug fixed (objects/artstuff.ts) |
| wall frames | ✅ | wallframe mounting on adjacent walls w/ dir + pixel shift, wallbuild steps (electronics, cable, screwdriver / weld) for apc, air + fire alarm, camera, lights, intercom; wrench detach (objects/wallframes.ts) |
| pipe construction, RPD, hand tele | ✅ | fittings + wrench install/remove w/ pipenet rebuild keeping gas, disposal constructs, RPD atmos/disposal modes + layers (atmos/construction.ts), portals (items/hand_tele.ts) |
| cargo bounties, operating computer, mech bay | ✅ | item bounties from the typetree, shipped via the supply shuttle (cargo/bounties.ts), operating + mech bay consoles (machinery/medtech.ts) |
| implants, prisoner console, holochips, slot machines | 🟡 | 16 implant types w/ actions, cases, outfit implants, surgical removal (items/implants.ts), prisoner console (machinery/prisoner.ts), holochips + slots (machinery/slots.ts). no krav maga / spell implant effects |
| cameras + photos (modules/photography) | 🟡 | capture keeps appearances, client paints them, zoom, film, captions, mob descriptions (items/camera.ts). no AI camera / albums / photo frames / newscaster photos yet |
| holopads, intellicards, AI core construction | 🟡 | AI hologram follows the eye + pad hopping, speech both ways, request AI; carding + deactivated cores + wipe; core build states w/ MMI/posibrain (silicon/holopad.ts, silicon/aicore.ts). no pad-to-pad holocalls |
| bots (simple_animal/bot) | 🟡 | A* pathing through doors w/ access (engine/path.ts), nav beacon patrols, summon, control panel/lock/emag/AI hack, secbot (og threat assessment, stun + zipties), medbot, cleanbot, floorbot, firebot, honkbot, construction recipes (mobs/bots/*.ts). no MULE/ED-209/PDA bot remote yet |
| genetics (dna_console.dm, datums/dna.dm, mutations, injectors, chromosomes) | ✅ | 2019 sequence genetics: 8 gene blocks per carbon, per-round true sequences + aliases + discovery, console (genes, storage, combine recipes, activators/mutators, chromosomes, UI pulsing w/ og accuracy, buffers, disks, scramble, joker), instability + DNA melt, 46 mutations incl. powers, race gene monkeyize/humanize, mutadone/mutagen, mob radiation (genetics/*.ts) |
| folders, clipboards, bedsheets/bins, toilets, urinals, curtains, barricades, meat spike, beartraps/legcuffs, electropacks, razors, lipstick, coins, card decks | ✅ | items/office.ts. lipstick renders on the face |
| mass drivers, igniters, sparkers, massdriver/ignition/crematorium buttons | ✅ | og control assembly sequences (machinery/station.ts) |
| hand labeler, tape recorder, washing machine, arcades | ✅ | items/gadgets.ts, machinery/washing.ts, machinery/arcade.ts (Space Villain) + machinery/orion.ts (Orion Trail incl. realism mode + orion ship). random arcades roll one |
| suit storage units | ✅ | stocked from typetree types, open/close/lock, UV cycle cooks occupants, emag super-UV, breakout, dispense/load (machinery/suit_storage.ts) |
| station alert, atmos alert, power monitor consoles | ✅ | area alarm flags + apc power alarms, air alarm danger levels, powernet via cable or local apc (machinery/monitors.ts) |
| turret control panels | ✅ | control_area linking, lock/unlock by access, emag, AI use, multitool linking (machinery/station.ts) |
| portable pumps + scrubbers | ✅ | og pump wiring (room/tank), scrubber filter list, huge scrubbers (all adjacent tiles), connector ports (atmos/portable.ts) |
| keycard auth device | ✅ | red alert, emergency maint access, BSA unlock w/ 2-device confirm (machinery/keycard_auth.ts) |
| status displays, meters, IV drips, blood packs + blood types | ✅ | evac/supply/ai displays via maptext (client renders it), AI Status verb, og meter states, IV inject/draw, transfusion compatibility (machinery/status_display.ts, atmos/pipes.ts, medical/ivdrip.ts) |
| disposals + mail (modules/recycling) | ✅ | pipes w/ og dpdir rules, junctions, mail + wrap sorters, trunks, bins w/ pressure, outlets, delivery chutes, holders (merge, clang), package wrap, parcels, destination tagger (objects/disposals.ts). no pipe dispenser construction yet |
| ID console + department consoles (computer/card.dm) | ✅ | login tiers, assign/custom/unassigned, access by region, demote subordinates, rename, job slot open/close w/ cooldown + 30% cap, manifest print (machinery/idconsole.ts) |
| requests consoles | ✅ | messaging w/ priorities, ID verify + stamps, radio heads-up, emergencies, announcements (machinery/requests.ts) |
| newscasters + newspapers | ✅ | channels, stories, comments, wanted issues, censorship on security units, printing (machinery/newscaster.ts). no photos until cameras |
| RCD (items/RCD.dm + rcd_vals/rcd_act) | ✅ | all modes, airlock types, window type, frames upgrade, matter from sheets/cartridges (items/rcd.ts). no access config / RLD yet |
| scanners (t-ray, mining) | ✅ | t-ray reveals level-1 underfloor stuff per viewer (net/player.ts), manual + automatic mining scanners (items/scanners.ts) |
| assemblies (modules/assembly) | 🟡 | signaler (freq/code, sync, airlock wire attach), igniter, timer, prox sensor, assembly holders, grenade receiver (items/assembly.ts). no voice/infrared/health sensor/mousetrap/shock kit yet |
| announcement system | ✅ | latejoin arrival + new head announcements (machinery/announcer.ts) |
| power machines (apc, smes, generators, engine) | 🟡 | apc (ui, id lock, cover, cell swap, emag), smes (ui), solars, pacman, cable coils/cutting. supermatter (simplified power/heat/damage/delamination + engineering radio warnings), emitters (anchor, id lock, beams), radiation collectors with plasma tanks |
| medical (health analyzers, sleepers, cloning, defibs, surgery) | 🟡 | health analyzer, defibrillator (real cell, no infinite charge exploit from the issue list, emag harm-zap, ghost alert), sleepers, dna scanner + cloning console + cloning pod. surgery (drapes + steps, tend wounds, brain surgery, implant removal, lipoplasty, plastic surgery; surface/awake modifiers). cryo cells (freeze + beaker drip, autoeject), medical hud glasses (health bars, sickness). organs (9 per human, missing heart/lungs/liver/brain consequences, organ manipulation surgery, brain -> MMI -> cyborg, defib needs a heart), limbs + dismemberment (sharp weapons on hurt limbs, explosions, decapitation, missing arm/leg effects, robotic limbs, limb attachment surgery) |
| station consoles | ✅ | crew monitor (suit sensors), camera consoles (view jumps to cameras), security + medical records (criminal status, crimes, notes, quirks in med records from the issue list) |
| security (cuffs, batons, flashes, guns, projectiles) | 🟡 | projectiles (armor, stuns, stamina), energy guns (cells, fire modes, charge overlays), ballistic guns (mags, chambering, speedloaders), stun batons, handcuffs (+resisting out), flashes (burnout, protection), flashbangs, grenades (emp, smoke, minibomb, delivery, clusterbangs, chem grenades with prebuilt payloads or loaded beakers), EMPs (cells, borgs, carried items). security hud glasses (job icons, mindshields, wanted status from records), firing pins (standard, mindshield, test range, clown, dna, abductor, installable) |
| research (R&D, protolathe, techwebs) | 🟡 | 111 techweb nodes + 771 designs from the typetree, research points from servers, R&D console, protolathe/circuit imprinter/autolathe (materials, recycling), destructive analyzer. no departmental lathes restrictions/boosts/experiments yet |
| cargo (supply shuttle, consoles, crates) | ✅ | 212 supply packs from the typetree, ordering/requests/approval, cargo budget, supply shuttle flights, exports, secure crates, shipping manifests |
| silicons (AI, borgs, pAI) | 🟡 | AI (core + eye, remote doors/bolts/shock, machine windows, laws, binary chat, built in radio, LLM core displays + LLM lawset), cyborgs (modules, cells, recharge stations, emag = syndicate laws, flash weakness), pAI REFACTORED (feature list: ghost volunteers, master imprint, directive, RAM software, tablet + glasses trees). AI + borg upload consoles with every og law board (core lawsets, freeform, safeguard, onehuman, reset, purge, remove, hacked), borgs sync to the AI, cyborg assembly (robot suit + 6 limbs + cell + positronic brain a ghost volunteers into). MMIs with real brains. no pAI holoform yet |
| antagonists (traitor, changeling, cult, revs, nukeops, wizard, blob, ...) | 🟡 | traitor (+uplink, codewords), traitor+changeling, changeling (absorb/transform/stasis/armblade/stings/hivemind/evolution), revolution (flash conversion, mindshields), nuke ops (+nuke, infiltrator shuttle), wizard (+spellbook), cult (runes, sacrifice, summon), GANG WAR (re-added), blob, meteor mode. malfunctioning AI (apc hacking, overload machine, blackout, hostile lockdown, doomsday device; can roll in traitor rounds). blood brothers (traitorbro), internal affairs, xenomorphs (alien infestation event: larva/drone/sentinel/hunter/queen, weeds, resin, eggs, facehuggers, embryos + chestbursters, hivemind :a, pounce/neurotoxin, embryo removal surgery), abductors (abduction mode, ship consoles/pads/experiment machine on centcom, baton/gizmo, glands, mind link) |
| events | 🟡 | weighted random events from og weights: dust, meteors, carp, comms blackout, electrical storm, grid check, ion storm, brand intelligence, false alarm, heart attack, immovable rod, mass hallucination, shuttle loan (log shipment), market boom/crash. admin trigger |
| mining / lavaland | 🟡 | lavaland z-level (planetary atmos), random ore veins, ores, ORM (sheets + points), mining vendor, PKA, mining shuttle, tendrils + megafauna scattered at boot (like the og cave gen), tendril mob spawning, necropolis chests with the og loot tables, megafauna drops, random lava ruins |
| vending machines | ✅ | all vendors from typetree product lists, prices paid from id accounts, contraband/premium, emag, slogans, restock |
| economy | ✅ | id bank accounts, paychecks every 5 min, vending charges, department budgets (cargo), market events |
| paperwork / library | ✅ | REFACTORED (feature list): paper is markdown with fonts/sizes/bold/italic/headers/signatures, stamps placed where you click. books, binding, bookcases, library computer with the db archive (search/print/upload) |
| telecomms / radio | 🟡 | headsets, intercoms, channels, radio goes down when telecomms loses power. no telecomms machine chain/scripting |
| simple animals | 🟡 | shared brain: wander, chatter, hostile targeting/melee/smashing, pets, butchering. carp/mice/ian etc all from typetree |
| diseases / virology | 🟡 | stages, symptoms, airborne/contact/blood spread, cure reagents, health analyzer readout, culture bottles (cold, flu, random), ancient coronavirus (feature list), advanced diseases (all 45 og symptoms, stats -> speed/spread/cure/stealth, og cure table), mutation via the mix_virus reactions (virus food, mutagen, plasma, uranium...), PanD.E.M.I.C (cultures, vaccines, naming), vaccines |
| chaplain / religion | 🟡 | REFACTORED to newer tg sects (feature list): Puritanism, Technophile, Ever-Burning Candle, Greedy God, favor, offerings, altar rites. bibles heal/bonk |
| powersuits (vm/station original, issue #67) | ✅ | control unit + 4 modules, research node + protolathe designs, deploy/seal/retract, arm cannon on suit cell, power drain |
| space levels / ruins | 🟡 | edge crosslinking between the station z and a Deep Space z, ruin templates stamped into space levels (DJ station + Lost Radio from the feature list) + random space ruins, random lava ruins stamped onto lavaland |
| jukeboxes | ✅ | url playlists in machinery/jukebox.ts (SONGS, LOST_RADIO), range based listening with distance fade, Lost Radio |
| vehicles, mechs | 🟡 | mechs: piloting, cell power, hull integrity/armor, wreckage, equipment (weapons fire their og projectiles, drills mine, clamps haul crates), building from chassis + limbs + cell, exosuit fabricator. ridden vehicles (janicart, secway, atv, scooters, wheelchairs, speedbike) with keys. no mech sleepers yet |
| holodeck, VR, away missions | 🟡 | holodeck (all og programs from the centcom templates, restricted ones via emag, holograms cleared on switch), gateway + all 11 og away missions (one random per boot). no VR |

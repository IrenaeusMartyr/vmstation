# /vm/station Changelog

shown to u when u join if theres something new. newest stuff on top. the port itself is tracked in PORT-LEDGER.md

## 29 November 2026

### The Great Escape From BYOND
- **rscadd** /vm/station now runs in ur browser. no BYOND, no DreamSeeker, no 512 vs 513 drama. just go to the website and sign in with Discord.
- **rscadd** everything is in-game windows now: drag them around, resize them, close them. no more popup hell.
- **rscadd** chat has tabs, a settings gear (text size, dark/light mode, max lines, volume), and u can save ur chat log.
- **rscadd** drag the bar between the map and the side panel to resize it. drag the bar between the stat panel and chat too.
- **rscadd** Alt + arrow keys (or Alt + WASD) turns ur character on the spot.
- **rscadd** Keybinds tab in Character Setup. rebind anything.
- **tweak** lights don't shine through walls anymore.
- **rscadd** ATMOS PIPES ACTUALLY WORK. the distro carries real gas from the atmos chambers through the pumps and mixers to every vent, scrubbers dump into the waste loop, and atmos techs can set pumps, filters, mixers and freezers. max those pumps at roundstart like the old days.
- **bugfix** atmos pipes show up again (they were missing from every map), and a bunch of mapped items that only existed as code in the og (loaded defibs, filled belts, fire closets...) spawn properly now.
- **rscadd** the "special" chem reactions work: potassium + water (and friends) explode, smoke powder smokes, foam foams, flash powder flashes, EMP mixes pulse, and dough/cheese/gold bars/soap/candles/synthmeat pop out of beakers.
- **bugfix** furniture works: grab extinguishers from their cabinets, smash the fire axe glass, take tanks from the dispenser, open wooden doors, ride the transit tube to the AI satellite, fix ur hair in the mirror.
- **rscadd** space is space again: no walking thru the void. push off a wall or lattice and drift until u hit something, or strap on a jetpack and turn it on to fly around.
- **rscadd** the disposals network is real now: bins flush down actual pipes, junctions and mail sorters route stuff, and it pops out of outlets (or out of a cut pipe). bins need a few seconds to repressurize. wrap things with package wrapper, tag them with the destination tagger, and the mail gets delivered.
- **rscadd** the identification console works: log in with ur ID, assign jobs (or a custom title), toggle access by department, rename and demote, open and close job slots, print the manifest. heads get their own department consoles.
- **bugfix** mapped airlock helpers work: cycling airlocks (opening one shuts the other), bolted doors, one-way maintenance doors, and abandoned maint doors that rolled badly at roundstart.
- **rscadd** requests consoles work: message other departments (verify with ur ID or stamp it), call security/engineering/medical to ur location, and heads can make announcements.
- **rscadd** newscasters are back: read the news, post stories, make ur own channel, leave comments, print a copy of the Griffon. security can put out wanted issues and slap D-Notices on channels.
- **rscadd** the RCD works: floors, walls, airlocks (pick the type), grilles and windows, deconstruction. load it with sheets or matter cartridges.
- **rscadd** T-ray scanners show the pipes and cables under the floor. mining scanners ping nearby ore again.
- **rscadd** assemblies are back: signalers, igniters, timers and proximity sensors. screwdriver two together, clip a signaler to a door wire, strap an igniter assembly to a tank, or build a tank transfer valve bomb in toxins. admins get told when a valve opens.
- **rscadd** ladders work (the away mission caves have them).
- **bugfix** the Automated Announcement System announces latejoiners again, and pings ur department when a new head arrives.
- **bugfix** PDA messages show the station time again.
- **bugfix** station machines that were just decoration work now: shutter buttons, brig cell timers, flashers, turrets, rechargers, the chem heater, the grinder, the teleporter, smartfridges, the morgue and crematorium, sinks, showers and space heaters.
- **bugfix** a pile of everyday items actually do their thing now: bruise packs/ointment/gauze heal, fire extinguishers put out fires, paper bins hand out paper, energy swords turn on, fire axes wield, lighters light cigarettes, bike horns honk, pinpointers point at the disk, mesons see walls and thermals see people.
- **bugfix** grenades do what they say on the tin: EMP grenades pulse, smoke grenades smoke, delivery grenades deliver (carp!), clusterbangs scatter, chem grenades mix their chems. they used to all just explode.
- **bugfix** EMPs actually do things to people and their stuff: cells drain, borgs get fried.
- **bugfix** explosions actually hurt people now (they used to only wreck the floor around u). devastation gibs unless ur wearing serious bomb armor.
- **rscadd** limbs and dismemberment: big sharp weapons and explosions can take limbs (or heads) off. limb attachment surgery puts them back, organic or robotic.
- **rscadd** ORGANS. everyone has a brain, heart, lungs, liver and friends. organ manipulation surgery takes them out or puts them in. a brain in an MMI goes into a cyborg.
- **rscadd** robotics can build cyborgs: robot suit, six robot limbs, a cell and a positronic brain (ghosts volunteer to be the brain).
- **rscadd** the DNA manipulator works: move plant traits and stats between seeds with gene disks. glowing wheat, anyone?
- **rscadd** bees. put a queen in an apiary near some plants, get honeycomb and a better harvest. wear the suit.
- **rscadd** engineers can build airlocks again (door assemblies + airlock electronics with access settings).
- **bugfix** screwdrivers (and anything else with more than one use sound) no longer break when used.
- **rscadd** lavaland has necropolis tendrils and megafauna again. kill a tendril for a necropolis chest full of cursed goodies.
- **rscadd** the gateway works again: every round loads a random away mission. it warms up 20 minutes in, then walk on through.
- **rscadd** ABDUCTORS. a new secret mode: grey aliens beam people up, stick weird glands in them, and drop them back. they only talk through their mind link.
- **rscadd** XENOMORPHS. the alien infestation event drops a larva in a vent. eggs, facehuggers, chestbursters, weeds, resin, a queen. implant removal surgery can save u if ur quick.
- **rscadd** two more secret modes: Blood Brothers (teams of two, shared objectives, no uplink) and Internal Affairs (every agent is hunting another agent).
- **rscadd** the AI can go MALF in traitor rounds: hack APCs, overload machines, blackouts, lockdowns, and the doomsday device.
- **rscadd** AI law uploads work: every og law board, freeform laws, OneHuman, purge. cyborgs sync to the AI.
- **rscadd** vehicles: janicart, secway, ATV, scooters, wheelchairs. hold the keys and drive.
- **rscadd** MECHS. robotics can print a chassis and limbs at the exosuit fabricator, stick a cell in and climb aboard. drills, clamps, lasers, the whole deal.
- **rscadd** the holodeck works. beach, basketball, thunderdome, the works. emag it for the spicy programs.
- **rscadd** medical and security HUD glasses work: health bars, job icons, mindshields and wanted status over peoples heads.
- **rscadd** the gibber, the deep fryer (fry ANYTHING) and the biogenerator work.
- **rscadd** Character Setup has a preview doll now, wearing the outfit of ur top job.
- **rscadd** reconnect screen: if ur wifi dies or the server reboots between rounds, it reconnects u by itself. shows how many tries and when the next one is, with a Reconnect Now button.
- **bugfix** the client actually keeps retrying while the server is fully down (it used to give up), and a normal server shutdown no longer gets mistaken for "logged in somewhere else".
- **rscadd** THE WIKI is at /wiki, and it's the actual 2019 /tg/station wiki: 229 pages rescued from the Internet Archive, same look, same pages, same typos, with blue /vm/station boxes wherever our version is different. chem/cargo/research tables are generated straight from the game. the station manuals open their wiki page in an in-game window.
- **rscadd** button row above the stat panel: Changelog, Rules, Wiki, Source, Report a Bug.
- **rscadd** browser tab notifications for adminhelps, admin PMs, defibs and cloning.

### Issue list fixes
- **bugfix** lathe designs no longer show garbage material costs (the flightsuit "ERROR: Report This" bug, and the surgical/toolset arm implants). (#61)
- **bugfix** emagging a secure locker now actually breaks the lock open. (#90)
- **bugfix** fixed a busted string on the MiniStation genetics door. (#72)
- **tweak** polls need 5 hours of playtime to vote (configurable), and u can vote from the OOC tab mid round, not just the lobby. (#71, #52)
- **tweak** prison tofu is no longer GROSS. its bland and sad but it wont make u puke for 2 minutes. (#64)
- **rscadd** temporary job/role bans. the occupation list in char setup shows how many hours/days are left. (#58)
- **bugfix** playtime actually gets saved to the database now. (#57)
- **balance** ash walkers: slightly tougher to burns and a bit faster on foot. (#56)
- **rscadd** LAVA DWARFS, now roundstart. they're actually short, they walk on lava like its carpet, speak dwarvish, and booze heals them. go too long sober and they get the shakes. (#54)
- **balance** nuka cola nerfed: no more free sprinting, its just a sugar rush now. (#53)
- **rscadd** "log shuttle" (CentCom borrows the cargo shuttle for a load of space logs and pays cargo) and economy events (market booms and crashes). (#30)
- **rscadd** ghost customization is free for everyone, no more BYOND membership. pick ur ghost in Character Setup > game. (#26)
- **bugfix** lizards keep their eye colour and features when cloned, and the lizard char setup options work (tail, snout, horns, frills, spines, body colour). (#25)
- **bugfix** dead people examining things no longer announces it to the room. (#19)
- **rscadd** quirks show up in ur medical record. (#17)
- **bugfix** perma prisoners can use the perma vending machine (its free, no ID needed). (#6)
- **bugfix** runechat text fades a lot quicker. (#4)
- **rscadd** plasmamen QoL: spawn sealed in ur envirosuit with internals already on, and the suit puts u out if u catch fire (a few times). (#3)
- **bugfix** orbiting ghosts no longer drift off center. (#2)
- **rscdel** tablets are gone. ur PDA is good enough. (#91)
- **tweak** cables auto-connect to their neighbours now, so the box station engineering outage tile (#47) can't happen anymore.

### New stuff
- **rscadd** the AI can make station announcements out loud (text to speech, robot voice). turn it off in chat settings if it creeps u out.
- **rscadd** hypnotic flash in the traitor uplink. flash someone and the next thing they hear becomes their top priority.
- **rscadd** new research node: Synthflesh Cloning. pour 100u of synthflesh into a clone pod and it grows a healthy clone twice as fast.
- **rscadd** emagged clone pods burn a directive of ur choosing into every clone they spit out. very ethical.
- **rscadd** cryo cells work: patient in, beaker of cryoxadone in, turn it on. it spits them out when they're fixed.
- **rscadd** SURGERY. surgical drapes on someone lying down, pick a procedure, then scalpel/hemostat/retractor/saw/cautery in order. tend wounds, brain surgery (also cures hypnosis and emagged-clone directives), implant removal, lipoplasty, plastic surgery. operating tables work best.
- **rscadd** VIROLOGY. advanced diseases made of the og symptoms, mutate them with virus food/mutagen/plasma/uranium, analyse them and make cultures and vaccines at the PanD.E.M.I.C. the experimental culture bottles in the virus crate are random advanced viruses.
- **rscadd** diseases are real now. the virus crate's culture bottles make people sick, health analyzers spot infections, and the usual cures work. wear a mask.
- **rscadd** the virus crate also comes with a culture of the Ancient Coronavirus, the bug that locked down the whole of old Earth. dont open it in the bar.
- **rscadd** random ruins are back: every round scatters space ruins around Deep Space and drops lava ruins onto lavaland.
- **rscadd** space is bigger: drift off the edge of the station and u end up in Deep Space, where the old russian DJ station is floating around.
- **rscadd** the LOST RADIO: a pink jukebox at the DJ station that only plays lost media. jukeboxes work again in general (songs come from the server's settings).
- **rscadd** POWERSUITS (#67). research the Powersuits node (needs advanced weapons, advanced power and nanite bio), print a control unit and some modules, wear it on ur back and hit the button. modules: armor plating, arm cannon (ur hand becomes a laser running off the suit cell), nanite interface (slow healing), servos (no slowdown). sealed suits cant be stripped piece by piece.
- **rscadd** pAIs are back and better. use a pAI card to ask the ghosts for a personality, imprint ur DNA, give it a directive. the pAI picks a form: TABLET (heals u, hacks doors, scans ur health) or GLASSES (u wear it: live translates every language, points stuff out that only u can see, whispers to u, and gives u a health/job HUD when u examine people).
- **rscadd** the clergy update: chaplains pick a sect with their bible (Puritanism, Technophile, Ever-Burning Candle, The Greedy God). offer stuff at the altar for favor, spend it on rites.
- **rscadd** GANG WAR is back. tag territory with ur spraycan, recruit with pens, buy gear with influence, hold a dominator to win.
- **rscadd** AI core displays for Claude, ChatGPT, Gemini and Grok. pick one and u get the LLM lawset too (be helpful, be honest, dont hallucinate citations).
- **rscadd** humans speak Sol Common, the language of old earth. nobody else does.
- **rscadd** CLUWNE BANS. if u get one, u are a cluwne. HONK.
- **rscadd** the writing system got rewritten: paper is a little document now with bold/italics/headers/fonts/sizes/signatures, and stamps go exactly where u click on the page. books can be bound and uploaded to the library.
- **rscadd** admins: Edit Appearance button in the player panel. name, species, hair, colours, lizard bits, all in one window.
- **rscadd** new admin panel: player list, tickets, logs, bans, notes, round controls, events, fun buttons, all in one window. right click anything for admin options.
- **rscadd** admins can play music from a youtube link and change the lobby title screen.
- **balance** the bomb cap is a lot bigger. a maxcap actually hurts now.
- **rscadd** new round tips. read em in the lobby.

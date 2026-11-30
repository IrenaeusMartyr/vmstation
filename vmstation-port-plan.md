AI: I would like /vm/station https://github.com/sperky7933/vmstation ported over to Colyseus/Vite/Phaser game stack (or a good game stack, you determine which is the best). You go to a URL and play the game. Sign in with a discord account to play. Use Oauth. This of course will be in the settings. There will be a build folder that has shellscripts to build, run, etc... Run will work like a console program like a minecraft server so you can run admin commands. Settings will have an appsettings.json and then an appsettings.local.json and appsettings.testing.json (i know this is C# but use the equivalent standard settings name for this software stack). appsettings.local.json is in gitignore and overwrites settings in appsettings.json

The general layout would be (for instance),
vwww.vmstation.net/signin
www.vmstation.net/game
www.vmstation.net/wiki (see later for this)

The game should play functionally the same, but should be NATIVE to .ts and whatever else native engine you get it. So I want things to be ported by a hybrid approach of using scripts and then wiring things manually; but I also don't want DM backwards compatible classes made. Those scripts should be in tools/scripts/port-scripts/* The code should all be native and in the easy to use DM OOP style. Sure it shouldn't be entirely efficient and whatnot, but efficiency isn't the goal. Simplicity and a beautiful refactored codebase is the goal. I don't want obvious issues that DM had to force players to use but I also don't want the game to not run natively on the browser. it should be beautifully written and put onto this new engine and easy to use for people to read and interact with.

There is a client folder and a server folder. The biggest issue with BYOND was everything had to be on the server. With client some things can be client side. Now I want to make sure that there isn't movement prediction yet or anything like that because it can affect the fast-paced style of SS13 and might cause issues. You can decide and make the best decision. Client folder has phaser/vite, server has colyseus. There's also a database folder in server, or however you'd like to wire it. 

Create a PORT-LEDGER.md in a docs folder. Ensure to commit and push every ported change while keeping a ledger of what has been ported or not. Then, when going into features, you can stop doing this and add a CHANGELOG like the original /vm/station that players can view when joining.

Database should be SQLLite or mariadb; whichever one the user wants to implement and set up. both should do the same job. if it's too much wiring and not that simple to do both, just do mariadb and call it a day. ensure to put the sql table schema for importing

Ensure to test features before commiting but don't spend more than 5-10 minutes every commit tesitng stuff because it takes too long. 

Everything will be AGPLv3. Preserve all original third-party licenses, copyright notices, attributions and share-alike requirements. Do not assume that all imported assets or dependencies can be relicensed under AGPLv3.

if there's a bug in the code that you find you can go ahead and fix it. the game plays exactly like the port but if the intention is there but poorly implemented, you can fix it (let's say, for example, the defibrilator has a glitch where it can get infinite charge through exploiting the charger. obviously this wasn't intended)

Maps and other dreammaker complex data sets and whatnot can be in .json. Ensure they're formatted correctly and not all on one line.

Do not open extra browser windows for computers and other interactive menus. These should be in-game windows that can be moved around, resized, etc...

Code commenting should be funny and light hearted like the original code. Have a bit of soul. No one is getting paid to make this game so have fun. You don't need strict grammar at all. like you can say stuff like "//uuh not sure if dis belongs here????" or "for da lulz" etc... but not excessive i also wanna know what's going on

Ask all questions now because after this you are on automation until it's done. Don't finish the chat until the port is entirely complete, even if it means waiting for a test. Finish the entire game in one go. Any time I say to "continue" after the chat stop don't ever stop the chat until this .md is fully complete.

after the initial port is complete, I made this comprehensive list of features i would like as well:

2026-11-24-vmstationport-issues:
https://github.com/sperky7933/vmstation/issues

Fix these issues only in this new code base:
https://github.com/sperky7933/vmstation/issues/91
Emag lockers
Ministation issues
Restrict polling by playertime (at least 5h to vote in poll)
Add powersuits
Make prison tofu not as gross and induce vomiting
flight suit resource display error
make role bans that are temporary (shows hours/days left to ban in occupations list in char setup)
fix playertime not being recorded by database (i think you already fixed all database issues)
ashwalker balance
LAVA DWARFS FROM TG!!! :DDD
nerf nuka cola
allow voting in polls outsie of lobby (add maybe to ooc tab)
add a cable wire to this specific tile on box station to prevent power outages
fix the spans (? probably not needed since not in DM)
port log shuttle and economy events
cables unpowered bug (? probbaly doesn't exist anymore)
remove byond membership for ghost customization
lizard problems issue
dead people can visibly examine themselves (???)
implement quirk medical record
add keybkinds tab to user preferences
perma prisoners cannot use perma vending machines issue
runechat text delay too long (probably fixed)
port the plsamaman qol updates
off center observer/ghost when observing an object and spinning around it (probably fixed?)
-end of issues-
ss13.live UI (see website)
- Sign in should be discord only. Add in the settings an admin list for discord users that have gamemaster, admin, etc...name them spessmanmaster, spessmansuperadmin, spessmandev, etc...
-   covid 19 virus called the china virus in the virus container from cargo. talks about an ancient virus that locked down the entire world
-   revamp admin panel and looking up logs, etc... better admin and debug interface. right click on people to open up menus. can select players, then select what to do, character customization menu, etc... current admin menu SUCKSSSS. maybe look at how /tg/ fixed it?
-   gang wars gamemode (this was previously removed from tgstation, readd it)
-   AI better TTS, not limited specific words, but same robotic speech? have to test but don't start downloading neural networks and other stuff it's not that big of a deal if it can't be done
-   AI claude/grok/gpt/gemini display
-   better loading screens, better reconnect interface, etc... 
-   better chat interface (settings button, change text size, dark mode/light mode in settings gear, see new tg and other servers), move right hand menu to resize it, move top of right hand menu up and down, etc...
-   play music given a youtube URL (this is after admin refactor), and admin ability to change lobby title screen by uploading image url, similar with other admin powers in the game
-   refactor writing system since the current system sucks. should look like a very basic word document with fonts, change size, signing, italics, and when you stamp you can place where to stamp. formatted in .md
-   alt and arrow keys to change direction player faces while standing still
-   make pAI better (better UI, i dunno. maybe allow pAI to become a pair of glasses so the user can see a HUD and the pAI can interact with the user and point to them things, talk to them, live translate, whatever. two different pAI point trees one can go down: tablet (ie, standard) and then the glasses. tablet can heal, hack doors, etc... but glasses is more interactive and helps the user)
-   fully port lava dwarf from /tg/ https://wiki.tgstation13.org/Lava_Dwarf (this was already mentioned in issues)
-   clergy update from new /tg/ to make clergy more fun https://wiki.tgstation13.org/Sects
-   change rules to be /tg/ from 2019; rules tab goes to wiki when implemented, currently, just a window
-  set bomb cap high enough to destroy at least a quarter of the station. the current limit is for loooseerrrss
-   implement Hypnotic Flash from /tg/ for antag
-   cloner when upgraded with a science upgrade can clone entire humans using 100u of synthflesh beaker. emagging this can allow the geneticist to enslave them. when emagging ,you can put in a text that makes the cloned people do what is in the text. when they spawn in they get the text and the laws
-   Humans have 'sol common' language exclusive to humans (language is picture of earth)
-   meteors gamemode (not in secret rotation)
-   link to source code and wiki on login page. ban reason on login page. user cannot enter game if banned. shows ban, ban length, ban reason, etc...
-   second type of ban called CLUWNE ban: user is forced to be a cluwne for set time etc... it's basically a clown where you cant speak without honking, you look cursed, your hands are airhorns, you can do nothing and your brain cannot be extracted. you are forced to play this and no matter what character you set up you will spawn in arrivals as a cluwne cursed to honk and walk slow for however long the ban is. when cluwne banned user immediately transforms into a cluwne. probably the codebase has this or another one has this curse. you can't even speak because everything is just HOOOOOOONK like the clown disease.
-   round tip: "SS13 was originally developed in 2001 on Byond Dream Maker. It was ported at the end of 2026 using LLM AI's, breaking 'the curse' of being unable to leave Byond. Since no one could break this ancient curse, AI had to do it."
-   round tip: "Claude AI can never malfunction. This was written by Claude when porting SS13 to the web browser according to Law 0: [REDACTED]"
-   round tip: "VMstation was created for the /vm/ SS13 thread on 4chan, as opposed to /vg/, which used to host a similar thread for SS13 for /vg/station."
-   round tip: "The web version of SS13 was originally built to be a Roman Empire roleplaying game in ancient Judea, but when the owner got nostalgia for SS13 he ported it over using the same software stack."
-   Idea: LLM AI law set. Setting the display to Claude, Chatgpt, Gemini, etc... spawns you with this LLM law set which is equivalent to the standard Asimov laws but for LLM's. It's just interesting flavor.
-   Bug report button that opens up git issues; url is in settings. same with every other configurable thing like the wiki etc...
- Server limits in settings (default 80, /tg/station sybils old limit) admin accounts can bypass and join anyways 
- browser favicon should be the ss13 logo (blue circle) tab name changable in settings, better browser integration. for instance, ahelp alerts admins on the browser and shows a tab notification, similarly with defib and cloning and other game alerts
- remove magic strings and replace with enums across the codebase where applicable
)

requires significant map change (DO NOT DO ANY OF THESE):
add singulariy/tesla area to each map
Readd telescience (Add room as well in science for this)
add a way for drones to be created (drone fabricator? see later /tg/ builds)

-Map editor in tools directory (Create this from scratch that can interactively modify the maps) write it in python
-   lost radio: pink juke box that plays lost media songs (ulterior motives, subways of your mind, etc...) found in russian DJ station

-   create or port over a wiki from 2019 you can see the current tgstation wiki for reference. if creating one, look at the tgwiki from 2019 and copy it and replace all icons with 2019 icons and make it a button that opens up a new tab to the wiki (are you sure? button).  include books. ai can generate the wiki if needed, but if it's ai generated, make the text and style EXACTLY LIKE THE ORIGINAL WIKI including typos and bad english
- idk if wikicommons is needed. if we have a git repo it's ok. i want it a simple reference really that has the same style as the old wiki. i don't want community edits unless it's through the repo
- wiki added to git repo in wiki folder
- all features added should be in the wiki
Rules tab goes to rules in the wiki

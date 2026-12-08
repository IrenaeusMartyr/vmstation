// The slab's Recollection, a guide to serving Ratvar (clockwork_slab.dm, recollection() and get_recollection_text()).
import { escapeHtml as e } from "../../engine/atom";
import { prob } from "../util";
import { clockState, displayPower, text2ratvar, POWER_FLOOR } from "./clockcult";

/** The sections listed in the Recollection */
export const RECOLLECTION_CATEGORIES = [
  { name: "Getting Started", desc: "First-time servant? Read this first." },
  { name: "Basics", desc: "A primer on how to play as a servant." },
  { name: "Terminology", desc: "Common acronyms, words, and terms." },
  { name: "Components", desc: "Information on components, your primary resource." },
  { name: "Scripture", desc: "Information on scripture, ancient tools used by the cult." },
  { name: "Power", desc: "The power system that certain objects use to function." },
  { name: "Conversion", desc: "Converting the crew, cyborgs, and very walls to your cause." },
];

/** recollection(): the archives' heading, or Ratvar's praise once he walks */
export function recollection() {
  if (clockState.ratvarAwakens) return `<font color=#BE8700 size=3><b>${"HONOR RATVAR ".repeat(100)}</b></font>`;
  return `<font color=#BE8700 size=3><b><center>${text2ratvar("Purge all untruths and honor Engine.")}</center></b></font><br>` +
    "<b><i>NOTICE:</b> This information is out of date. Read the Ark & You primer in your backpack or read the wiki page for current info.</i><br>" +
    "<hr><br>" +
    "These pages serve as the archives of Ratvar, the Clockwork Justiciar. This section of your slab has information on being as a Servant, advice for what to do next, and " +
    "pointers for serving the master well. You should recommended that you check this area for help if you get stuck or need guidance on what to do next.<br><br>" +
    "<i>Disclaimer: Many objects, terms, and phrases, such as Servant, Cache, and Slab, are capitalized like proper nouns. This is a quirk of the Ratvarian language; " +
    "do not let it confuse you! You are free to use the names in pronoun form when speaking in normal languages.<br>";
}

/** get_recollection_text(): one section of the guide */
export function recollectionText(section: string) {
  const dat: string[] = [];
  switch (section) {
    case "Default":
      dat.push("You can browse the above sections as you please. They're designed to be read in order, but feel free to pick and choose between them.");
      break;
    case "Getting Started":
      dat.push("<font color=#BE8700 size=3>Getting Started</font><br><br>");
      dat.push("Welcome, Servant! This section houses the utmost basics of being a Servant of Ratvar, and is much more informal than the other sections. Being a Servant of Ratvar is a very complex role, with many systems, objects, and resources to use effectively and creatively.<br><br>");
      dat.push("This section of your clockwork slab covers everything that Servants have to be aware of, but is a long read because of how in-depth the systems are. Knowing how to use the tools at your disposal makes all the difference between a clueless Servant and a great one.<br><br>");
      dat.push("If this is your first time being a Servant, relax. It's very much possible that you'll fail, but it's impossible to learn without making mistakes. For the time being, use the Hierophant Network button in the top left-hand corner of your screen to try and get in touch with your fellow Servants; ignore the others for now. This button will let you send messages across space and time to all other Servants. This makes it great for coordinating, and you should use it often! <i>Note:</i> Using this will cause you to whisper your message aloud, so doing so in a public place is very suspicious and you should try to restrict it to private use.<br><br>");
      dat.push("If you aren't willing or don't have the time to read through every section, you can still help your teammates! Ask if they've set up a base. If they have, head there and ask however you can help; chances are there's always something. If not, it's your job as a Servant to get one up and running! Try to find a secluded, low-traffic area, like the auxiliary base or somewhere deep in maintenance. You'll want to go into the Drivers section of the slab and look for <i>Tinkerer's Cache.</i> Find a nice spot and create one. This serves as a storage for <i>components,</i> the cult's primary resource. (Your slab's probably produced a few by now.) By attacking that cache with this slab, you'll offload all your components into it, and all Servants will be able to use those components from any distance - all Tinkerer's Caches are linked!<br><br>");
      dat.push("Once you have a base up and running, contact your fellows and let them know. You should come back here often to drop off the slab's components, and your fellows should do the same, either in this cache or in ones of their own.<br><br>");
      dat.push("If you think you're confident in taking further steps to help the cult, feel free to move onto the other sections. If not, let your allies know that you're new and would appreciate the help they might offer you. Most experienced Servants would be happy to help; if everyone is inexperienced, then you'll have to step out of your comfort zone and read onto the other sections. It's very likely that you might fail, but don't worry too much about it; you can't learn effectively without making mistakes.<br><br>");
      dat.push("For now, welcome! If you're looking to learn, you should start with the <b>Basics</b> section, then move onto <b>Components</b> and <b>Scripture</b>. At the very least, you should read the <b><i>Conversion</i></b> section, as it outlines the most important aspects of being a Servant. Good luck!<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Basics":
      dat.push("<font color=#BE8700 size=3>Servant Basics</font><br><br>");
      dat.push("The first thing any Servant should know is their slab, inside and out. The clockwork slab is by far your most important tool. It allows you to speak with your fellow Servants, create components that fuel many of your abilities, use those abilities, and should be kept safe and hidden on your person at all times. If you have not done so already, it's a good idea to check for any fellow Servants using the Hierophant Network button in the top-left corner of your screen; due to the cult's nature, teamwork is an instrumental component of your success.<br><br>");
      dat.push("As a Servant of Ratvar, the tools you are given focus around building and maintaining bases and outposts. A great deal of your power comes from stationary structures, and without constructing a base somewhere, it's essentially impossible to succeed. Finding a good spot to build a base can be difficult, and it's recommended that you choose an area in low-traffic part of the station (such as the auxiliary base). Make sure to disconnect any cameras in the area beforehand.<br><br>");
      dat.push("Because of how complex being a Servant is, it isn't possible to fit much information into this section. It's highly recommended that you read the <b>Components</b> and <b>Scripture</b> sections next. Not knowing how these two systems work will cripple both you and your fellows, and lead to a frustrating experience for everyone.<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Terminology":
      dat.push("<font color=#BE8700 size=3>Common Servant Terminology</font><br>");
      dat.push("<i>This isn't intended to be read all at once; you are advised to treat it moreso as a glossary.</i><br><br>");
      dat.push("<font color=#BE8700 size=3>General</font><br>");
      dat.push("<font color=#BE8700><b>Servant:</b></font> A person or robot who serves Ratvar. You are one of these.<br>");
      dat.push("<font color=#BE8700><b>Cache:</b></font> A <i>Tinkerer's Cache</i>, which is a structure that stores and creates components.<br>");
      dat.push("<font color=#BE8700><b>CV:</b></font> Construction Value. All clockwork structures, floors, and walls increase this number.<br>");
      dat.push("<font color=#BE8700><b>Vitality:</b></font> Used for healing effects, produced by Ratvarian spear attacks and Vitality Matrices.<br>");
      dat.push("<font color=#BE8700><b>Geis:</b></font> An important scripture used to make normal crew and robots into Servants of Ratvar.<br>");
      dat.push("<font color=#BE8700><b>Ark:</b></font> The cult's win condition, a huge structure that needs to be defended.<br><br>");
      dat.push("<font color=#BE8700 size=3>Items</font><br>");
      dat.push("<font color=#BE8700><b>Slab:</b></font> A clockwork slab, a Servant's most important tool. You're holding one! Keep it safe and hidden.<br>");
      dat.push("<font color=#BE8700><b>Visor:</b></font> A judicial visor, which is a pair of glasses that can smite an area for a brief stun and delayed explosion.<br>");
      dat.push("<font color=#BE8700><b>Wraith Specs:</b></font> Wraith spectacles, which provide true sight (X-ray, night vision) but damage the wearer's eyes.<br>");
      dat.push("<font color=#BE8700><b>Spear:</b></font> A Ratvarian spear, which is a very powerful melee weapon that produces Vitality.<br>");
      dat.push("<font color=#BE8700><b>Fabricator:</b></font> A replica fabricator, which converts objects into clockwork versions.<br><br>");
      dat.push("<font color=#BE8700 size=3>Constructs</font><br>");
      dat.push("<font color=#BE8700><b>Marauder:</b></font> A clockwork marauder, which is a powerful bodyguard that hides in its owner.<br><br>");
      dat.push("<font color=#BE8700 size=3>Structures (* = requires power)</font><br>");
      dat.push("<font color=#BE8700><b>Warden:</b></font> An ocular warden, which is a ranged turret that damages non-Servants that see it.<br>");
      dat.push("<font color=#BE8700><b>Prism*:</b></font> A prolonging prism, which delays the shuttle for two minutes at a huge power cost.<br><br>");
      dat.push("<font color=#BE8700><b>Motor*:</b></font> A mania motor, which serves as area-denial through negative effects and eventual conversion.<br>");
      dat.push("<font color=#BE8700><b>Daemon*:</b></font> A tinkerer's daemon, which quickly creates components.<br>");
      dat.push("<font color=#BE8700><b>Obelisk*:</b></font> A clockwork obelisk, which can broadcast large messages and allows limited teleportation.<br>");
      dat.push("<font color=#BE8700 size=3>Sigils</font><br>");
      dat.push("<i>Note: Sigils can be stacked on top of one another, making certain sigils very effective when paired!</i><br>");
      dat.push("<font color=#BE8700><b>Transgression:</b></font> Stuns the first non-Servant to cross it for ten seconds and blinds others nearby. Disappears on use.<br>");
      dat.push("<font color=#BE8700><b>Submission:</b></font> Converts the first non-Servant to stand on the sigil for seven seconds. Disappears on use.<br>");
      dat.push("<font color=#BE8700><b>Matrix:</b></font> Drains health from non-Servants, producing Vitality. Can heal and revive Servants.<br>");
      dat.push("<font color=#BE8700><b>Accession:</b></font> Identical to the Sigil of Submission, but doesn't disappear on use. It can also convert a single mindshielded target, but will disappear after doing this.<br>");
      dat.push("<font color=#BE8700><b>Transmission:</b></font> Drains and stores power for clockwork structures. Feeding it brass sheets will create additional power.<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Components":
      dat.push("<font color=#BE8700 size=3>Components & Their Uses</font><br><br>");
      dat.push("<b>Components</b> are your primary resource as a Servant. There are five types of component, with each one being used in different roles:<br><br>");
      dat.push("Although this is a good rule of thumb, their effects become much more nuanced when used together. For instance, a turret might have both belligerent eyes and vanguard cogwheels as construction requirements, because it defends its allies by harming its enemies.<br><br>");
      dat.push("Components' primary use is fueling <b>scripture</b> (covered in its own section), and they can be created through various ways. This clockwork slab, for instance, will make a random component of every type - or a specific one, if you choose a target component from the interface - every <b>remove me already</b>. This number will increase as the amount of Servants in the covenant increase; additionally, slabs can only produce components when held by a Servant, and holding more than one slab will cause both of them to halt progress until one of them is removed from their person.<br><br>");
      dat.push("Your slab has an internal storage of components, but it isn't meant to be the main one. Instead, there's a <b>global storage</b> of components that can be added to through various ways. Anything that needs components will first draw them from the global storage before attempting to draw them from the slab. Most methods of component production add to the global storage. You can also offload components from your slab into the global storage by using it on a Tinkerer's Cache, a structure whose primary purpose is to do just that (although it will also slowly produce components when placed near a brass wall.)<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Scripture":
      dat.push("<font color=#BE8700 size=3>The Ancient Scripture</font><br><br>");
      dat.push("If you have experience with the Nar'Sian cult (or the \"blood cult\") then you will know of runes. They are the manifestations of the Geometer's power, and where most of the cult's supernatural ability comes from. The Servant equivalent of runes is called <b>scripture</b>, and unlike runes, scripture is loaded into your clockwork slab.<br><br>");
      dat.push("Each piece of scripture has widely-varying effects. Your most important scripture, <i>Geis</i>, is obvious and suspicious, but charges your slab with energy and allows you to attack a non-Servant in melee range to restrain them and begin converting them into a Servant. This is just one example; each piece of scripture can be simple or complex, be obvious or have hidden mechanics that can only be found through trial and error.<br><br>");
      dat.push("Any given piece of scripture has a component cost listed in its \"Recite\" button. The acronyms for the components should be obvious if you've read about components already; reciting this piece of scripture will consume the listed components, first from the global storage and then from your slab. Note that failing to recite a piece of scripture will <i>not</i> consume the components required to recite it.<br><br>");
      dat.push("It should also be noted that some scripture cannot be recited alone. Especially with more powerful scripture, you may need multiple Servants to recite a piece of scripture; both of you will need to stand still until the recital completes. <i>Only human and silicon Servants are valid for scripture recital!</i> Constructs cannot help in reciting scripture.<br><br>");
      dat.push(`Finally, scripture is separated into three "tiers" based on power: Drivers, Scripts, and Applications.${prob(1) ? " (The Revenant tier was removed a long time ago. Get with the times.)" : ""} You can view the requirements to unlock each tier in its scripture list. Once a tier is unlocked, it's unlocked permanently; the cult only needs to fill the requirement for unlocking a tier once!<br><br>`);
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Power":
      dat.push("<font color=#BE8700 size=3>Power! Unlimited Power!</font><br><br>");
      dat.push("In the early stages of the cult, the only resource that must be actively worried about is components. However, as new scripture is unlocked, a new resource becomes necessary: <b>power</b>. Almost all clockwork structures require power to function in some way. There is nothing special about this power; it's mere electricity, and can be harnessed in several ways.<br><br>");
      dat.push("To begin with, if there is no other source of power nearby, structures will draw from the area's APC, assuming it has one. This is inefficient and ill-advised as anything but a last resort. Instead, it is recommended that a <b>Sigil of Transmission</b> is created. This sigil serves as both battery  and power generator for nearby clockwork structures, and those structures will happily draw power from the sigil before they resort to APCs.<br><br>");
      dat.push(`Generating power is less easy. The most reliable and efficient way is using brass sheets; attacking a sigil of transmission with brass sheets will convert them to power, at a rate of <b>${displayPower(POWER_FLOOR)}</b> per sheet. (Brass sheets are created from replica fabricators, which are explained more in detail in the <b>Conversion</b> section.) Activating a sigil of transmission will also cause it to drain power from the nearby area, which, while effective, serves as an obvious tell that there is something wrong.<br><br>`);
      dat.push("Without power, many structures will not function, making a base vulnerable to attack. For this reason, it is critical that you keep an eye on your power reserves and ensure that they remain comfortably high.<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    case "Conversion":
      dat.push("<font color=#BE8700 size=3>Growing the Ranks</font><br><br>");
      dat.push("Because the Servants of Ratvar are a cult, the main method to gain more power is to \"enlighten\" normal crew into new Servants. When a crewmember is converted, they become a full-fledged Servant, ready and willing to serve the cause of Ratvar. It should also be noted that <i>silicon crew, such as cyborgs and the AI, can be converted just like normal crew</i> and will gain special abilities; this is covered later. This section will also cover converting the station's structure itself; walls, floors, windows, tables, and other objects can all be converted into clockwork versions, and serve an important purpose.<br><br>");
      dat.push("<font color=#BE8700><b>A Note on Geis:</b></font> There are several ways to convert humans and silicons. However, the most important tool to making them work is <b>Geis</b>, a Driver-tier scripture. Using it whispers an invocation very quickly and charges your slab with power. In addition to <i>making the slab visible in your hand,</i> you can now use it on a target within melee range to bind and mute them. It is by far your most reliable tool for capturing potential converts and targets, though it is incredibly obvious. In addition, you are unable to take any actions other than moving while your target is bound. The binding will last for 25 seconds and mute for about 13 seconds, though allies can use Geis to refresh these effects.<br><br>");
      dat.push("<font color=#BE8700><b>Converting:</b></font> The two methods of conversion are the <b>sigil of submission</b>, whose purpose is to do so, and the <b>mania motor.</b> The sigil of submission is a sigil that, when stood on by a non-Servant for eight seconds, will convert that non-Servant. This is the only practical way to convert targets. Sigils of submission are cheap, early, and permanent! Make sure sigils of submission are placed only in bases or otherwise hidden spots, or with a sigil of transgression on them. The mania motor, however, is generally unreliable and unlocked later, only converting those who stand near it for an extended period.<br><br>");
      dat.push("<font color=#BE8700><b>Converting Humans:</b></font> For obvious reasons, humans are the most common conversion target. Because every crew member is different, and may be armed with different equipment, you should take precautions to ensure that they aren't able to resist. If able, removing a headset is essential, as is restraining them through handcuffs, cable ties, or other restraints. Some crew, like security, are also implanted with mindshield implants; these will prevent conversion and must be surgically removed before they are an eligible convert. <i>Note:</i> The captain is <i>never</i> an eligible convert and should instead be killed or imprisoned. If security begins administering mindshield implants, this will greatly inhibit conversion. Also note that mindshield implants can be broken by a sigil of accession automatically, but the sigil will disappear.<br><br>");
      dat.push("<font color=#BE8700><b>Converting Silicons:</b></font> Due to their robotic nature, silicons are generally more predictable than humans in terms of conversion. However, they are also much, much harder to subdue, especially cyborgs. The easiest way to convert a cyborg is by using Geis to restrain them, then dragging them to a sigil of submission. If you stack a sigil of transgression and a sigil of submission, a crossing cyborg will be stunned and helpless to escape before they are converted.<br><br>");
      dat.push("Converting AIs is very often the hardest task of the cult, and has been the downfall of countless successful Servants. Their omnipresence across the station, coupled with their secure location and ability to lock themselves securely, makes them a powerful target. However, once the AI itself is reached, it is usually completely helpless to resist its own conversion. A very common tactic is to take advantage of a converted cyborg to rush the AI before it is able to react.<br><br>");
      dat.push("Even once an AI is converted, care must be taken to ensure that it remains hidden. Not only does the AI's core become brassy and thus obvious to an outside observer, but <i>the AI loses the ability to speak in anything but Ratvarian.</i> For this reason, it has to remain completely silent over common radio channels if stealth is at all a priority. This is suspicious and will rapidly lead to the crew checking on it, which usually results in the cult's outing. It is, however, necessary to convert all AIs present on the station before the Ark becomes invokable, so this must be done at some point.<br><br>");
      dat.push("<font color=#BE8700><b>Converting the Station:</b></font> Converted objects all serve a purpose and are important to the cult's success. To convert objects, a Servant needs to use a <b>replica fabricator,</b> a handheld tool that uses power to replace objects with clockwork versions. Different clockwork objects have different effects and are often crucial. The most noteworthy are <b>clockwork walls,</b> which automatically \"link\" to any nearby Tinkerer's Caches, causing them to <b>slowly generate components.</b> This is incredibly useful for obvious reasons, and creating a clockwork wall near every Tinkerer's Cache should be prioritized. Clockwork floors will slowly heal any toxin damage suffered by Servants standing on them, and clockwork airlocks can only be opened by Servants.<br><br>");
      dat.push("The replica fabricator itself is also worth noting. In addition to replacing objects, it can also create brass sheets at the cost of power by using the fabricator in-hand. It can also be used to repair any damaged clockwork structures.<br><br>");
      dat.push("Replacing objects is almost as, if not as important as, converting new Servants. A base is impossible to manage without clockwork walls at the very least, and once the cult has been outed and the crew are actively searching, there is little reason not to use as many as possible.<br><br>");
      dat.push("<font color=#BE8700 size=3>-=-=-=-=-=-</font>");
      break;
    default:
      dat.push(`<font color=#BE8700 size=3>404: ${section ? e(section) : "Section"} Not Found!</font><br><br>One of the cogscarabs must've misplaced this section, because the game wasn't able to find any info regarding it. Report this to the coders!`);
  }
  return `<br><br>${dat.join("")}<br><br>`;
}

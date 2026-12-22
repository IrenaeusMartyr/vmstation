// SV Long Division, the Syndicate's deniable ship (departures, docs/2026-12-20-space.md and
// docs/2026-12-21-frontier.md), drawn in layers (drafting.ts). She is an arrowhead cut in two down its length, and the
// cut goes nearly to her stern: between her halves is a slot open to space, with three struts across it.
//
// The starboard half is on the register. It is LONG DIVISION AND CO, CHARTERED AUDITORS: cream carpets and white
// light, a reception with sofas, a partner's office with a press that prints official paper, the clerks' bunks and
// kitchenette in the prow, a first aid room, a store with the cargo pad, and, behind a door marked ARCHIVE, a cannon.
// The port half is on nobody's register, black and lit red: the bridge in its tip, the listening room, a corridor
// along the slot, an interview room and a cell behind a pane that is a mirror from inside, the compound lab with its
// sealed chamber, and the field audit bay with a boarding pod. Two ways join them: a bookcase in the partner's office
// that is a door, onto a gangway over the slot, and the plant at the stern, which both halves have to share.
// Behind the walls of the port half a crawlway runs from the listening room to the lab by two loose panels, past the
// back of the mirror and a strongroom that bolts from inside. The bookcase and the panels open to any hand, and there
// is a paper to say so on each side.
//
// In the station's game she is the explorers' ship she always was: three sleepers in the bunks, a generator where the
// reactor goes, a rover where the pod does, and no guns, pads or ship's consoles but the helm.
import { NORTH, SOUTH, EAST, WEST } from "@vmstation/shared";
import { world, type MapJson } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { MineralDoor } from "../objects/furniture";
import { Window } from "../objects/windows";
import { Sign } from "../objects/signs";
import { Living } from "../mobs/living";
import { containingShuttle } from "../shuttle/shuttle";
import { prompts } from "../input";
import { dirName, sectors, shipOf, ships, vectorDir } from "./overmap";
import { claims } from "./claims";
import { pick } from "../util";
import { defineType } from "../../engine/typetree";
import { Draft, at, many, mount, named, o, paper, type Mark, type Mount, type Obj } from "./drafting";
import { HELM } from "./helm";
import { FUEL_PORT } from "./engines";
import { PORT } from "./ships";
import { isFrontier } from "../frontier/mode";
import { shipAccess } from "../frontier/access";
import { stateOf } from "../frontier/systems";
import * as FR from "../frontier/parts";

// ================= her decks =================
const AREA = "/area/shuttle/syndicate_explorer";
defineType(AREA, "/area/shuttle", { name: "SSV Long Division", blobAllowed: false, ambientsounds: ["sound/ambience/ambidanger.ogg", "sound/ambience/ambitech.ogg"] });
/** The half with a doorbell, and the plant: each has a breaker of its own */
const FRONT = `${AREA}/front`;
const PLANT = `${AREA}/plant`;
defineType(FRONT, AREA, { name: "Long Division and Co, Chartered Auditors", ambientsounds: ["sound/ambience/ambigen10.ogg"] });
defineType(PLANT, AREA, { name: "Long Division: Boiler Room" });
const SURVEYORS = "syndicate_explorers";

// ================= what only she carries: tools/scripts/art/make_space_surveyor_icons.py =================
const ICONS = "icons/vm/space/surveyor";
const INTERCEPT = "/obj/structure/intercept_set";
defineType(INTERCEPT, "/obj/structure", { name: "intercept set", desc: "A cabinet of receivers wired to the aerials outside, with two reels that never stop. It is tuned to every frequency other people use and one that nobody will admit to.", icon: ICONS, iconState: "intercept_set", anchored: true, density: true, lightRange: 2, lightPower: 0.6, lightColor: "#5DFC8A" });
/** What the set has on its reels, a line at a time */
const HEARD = [
  "Station cargo, asking its bridge where the mining shuttle has got to.",
  "A carrier in Draconic, close, counting something off.",
  "Two of Nanotrasen's survey channels, both open, neither saying a word. They are listening too.",
  "A farm report from the green world, read out slowly by somebody who has all day.",
  "Nothing from the white world. There is never anything from the white world.",
  "A station doctor, paging somebody who is not going to answer.",
  "Under the static, on no band the set has a name for, something that keeps time.",
];
const HEARD_REACH = [
  "Candlewick's harbourmaster, reading a list of moorings to nobody in particular.",
  "Somebody in the Colonies asking somebody else in the Colonies whether they have eaten.",
  "A Nanotrasen surveyor reporting a rock. A second Nanotrasen surveyor asking which rock.",
  "Three beats of a drum, and a rest.",
  "Two Snuffers arguing over how to divide something by three. It is not going well.",
  "Under the static, on no band the set has a name for, something that keeps time.",
];
/** /obj/structure/intercept_set: a hand on the headset, and you hear what it is hearing. In the Reach it finds
 *  direction too: which way another faction's ship lies that is under way and talking, but not how far */
class InterceptSet extends Structure {
  override type = INTERCEPT;
  private quiet = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.quiet) return true;
    this.quiet = world.time + (isFrontier() ? 100 : 30);
    this.playSound("sound/machines/terminal_prompt.ogg", 20, true);
    user.toChat(`<span class='notice'>You hold one side of the headset to your ear.</span> <i>${pick(isFrontier() ? HEARD_REACH : HEARD)}</i>`);
    if (isFrontier()) {
      user.toChat(this.fix());
      return true;
    }
    const charted = [...sectors.values()].filter((S) => S.known).length;
    if (charted) user.toChat(`<span class='notice'>The tally taped to the cabinet says ${charted} sector${charted === 1 ? " has" : "s have"} been named on the air so far.</span>`);
    return true;
  }
  /** A line on one ship picked from those that can be heard: none that runs silent, and none of her own side's */
  private fix(): string {
    const us = shipOf(containingShuttle(this));
    if (!us) return "<span class='notice'>The needle swings, and settles on nothing.</span>";
    const side = stateOf(us)?.faction;
    const talking = [...ships.values()].filter((S) => {
      const st = stateOf(S);
      return S !== us && !!st && !S.stealth && !st.silent && st.faction !== side && Math.hypot(S.x - us.x, S.y - us.y) >= 0.5;
    });
    if (!talking.length) return "<span class='notice'>The needle swings, and settles on nothing. Whoever is out there has stopped talking.</span>";
    const S = pick(talking);
    const far = Math.hypot(S.x - us.x, S.y - us.y);
    const strength = far < 4 ? "strong, and close" : far < 9 ? "clear" : "faint";
    return `<span class='notice'>The needle swings, and holds: <b>${e(S.shuttle.name)}</b> is talking to somebody, to the <b>${dirName(vectorDir(S.x - us.x, S.y - us.y))}</b> of you. The signal is ${strength}.</span>`;
  }
}
registerType(INTERCEPT, InterceptSet);
const CAGE = "/obj/structure/sample_cage";
defineType(CAGE, "/obj/structure", { name: "sample 3", desc: "A lab cage, welded shut and tagged LD-7/3. The tag says forty grams. The bottle holds a finger's width of something orange, which is brighter than the lamp over it.", icon: ICONS, iconState: "sample_cage", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#FF8A1F" });
/** /obj/structure/sample_cage: welded shut, and warm */
class SampleCage extends Structure {
  override type = CAGE;
  private still = 0;
  override attackHand(user: Mob): boolean {
    if (world.time < this.still) return true;
    this.still = world.time + 20;
    user.toChat("<span class='notice'>The glass is warm under your hand. In the bottle, the orange leans toward it.</span>");
    return true;
  }
}
registerType(CAGE, SampleCage);
const CHART = "/obj/structure/sign/claims_chart";
defineType(CHART, "/obj/structure/sign", { name: "claims chart", desc: "Four worlds and a station on a board, with red string run from pin to pin and a ring drawn round the station. The note pinned under it says: they file on Thursdays.", icon: ICONS, iconState: "claims_chart", buildableSign: 0 });
/** /obj/structure/sign/claims_chart: its pins say which worlds are charted, and whose markers stand on them */
class ClaimsChart extends Sign {
  override type = CHART;
  override examine(user: Mob) {
    const l = super.examine(user);
    for (const [id, pin] of [["verdance", "green"], ["isenmark", "white"], ["vesper", "violet"], ["saffra", "orange"]]) {
      const S = sectors.get(id);
      if (!S) continue;
      const flags = claims(S);
      const ours = flags.get("syndicate") ?? 0;
      const theirs = Math.max(0, ...[...flags].filter(([side]) => side !== "syndicate").map(([, n]) => n));
      if (!S.known) l.push(`The ${pin} pin has no name under it. Nobody aboard has charted that world yet.`);
      else if (ours > theirs) l.push(`The ${pin} pin is <b>${e(S.name)}</b>, and a red flag stands in it: filed, and the Syndicate's until a court says otherwise.`);
      else if (ours) l.push(`The ${pin} pin is <b>${e(S.name)}</b>. The marker is down, and <span class='warning'>so is somebody else's</span>: that is a year in court.`);
      else if (theirs) l.push(`The ${pin} pin is <b>${e(S.name)}</b>, and <span class='warning'>somebody has filed there first</span>.`);
      else l.push(`The ${pin} pin is <b>${e(S.name)}</b>: charted, and nobody's yet.`);
    }
    return l;
  }
}
registerType(CHART, ClaimsChart);
const BURN = "/obj/structure/burn_bin";
defineType(BURN, "/obj/structure", { name: "burn bin", desc: "A steel drum with holes punched in it, kept alight. Drafts of filings go in, and anything with a real name on it.", icon: ICONS, iconState: "burn_bin", anchored: true, density: true, lightRange: 2, lightPower: 0.7, lightColor: "#FAA019" });
/** /obj/structure/burn_bin: paper, folders and photographs put in it are gone */
class BurnBin extends Structure {
  override type = BURN;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/paper") || item.isType("/obj/item/folder") || item.isType("/obj/item/photo")) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} drops ${e(item.name)} into ${e(this.name)}. It curls, and is gone.</span>`, `<span class='notice'>You drop ${e(item.name)} into ${e(this.name)}. Whatever it said, it never said it.</span>`);
      this.playSound("sound/items/welder.ogg", 25, true);
      item.qdel();
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
registerType(BURN, BurnBin);

// ---- the ways through ----
/** A door that doesn't look like one: walking into it does nothing, a hand on it does, and it shuts itself */
class HiddenDoor extends MineralDoor {
  protected find = "";
  protected use = "";
  override bumpedBy(_AM: Movable) {}
  override attackHand(user: Mob): boolean {
    if (this.isSwitchingStates || !(user instanceof Living) || (user as Living & { handcuffed?: Item | null }).handcuffed) return true;
    user.toChat(`<span class='notice'>${this.use}</span>`);
    void this.switchState();
    return true;
  }
  /** Somebody was standing in it: it tries again */
  override async close() {
    await super.close();
    if (this.doorOpened && !this.destroyed) this.addTimer(() => void this.close(), this.closeDelay);
  }
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    l.push(`<span class='notice'>${this.find}</span>`);
    return l;
  }
}
const SLIDES = { closeDelay: 60, openSound: "sound/items/deconstruct.ogg", closeSound: "sound/items/deconstruct.ogg" };
const CASEDOOR = "/obj/structure/mineral_door/ledgers";
const LEDGERS = "/obj/structure/ledgers";
const LEDGER_DESC = "Black ledgers with red labels, every one the same. The labels say DIVISION, and a number.";
defineType(CASEDOOR, "/obj/structure/mineral_door", { name: "ledgers", desc: LEDGER_DESC, icon: ICONS, iconState: "casedoor", ...SLIDES, sheetType: "/obj/item/stack/sheet/mineral/wood" });
defineType(LEDGERS, "/obj/structure", { name: "ledgers", desc: LEDGER_DESC, icon: ICONS, iconState: "ledgers", anchored: true, density: true, maxIntegrity: 200 });
class CaseDoor extends HiddenDoor {
  override type = CASEDOOR;
  protected override find = "Volume seven is brass, and worn bright at the top, as if it were pulled out several times a day.";
  protected override use = "You pull volume seven. Something behind the shelf lets go, and the bookcase runs along the wall on a rail.";
}
registerType(CASEDOOR, CaseDoor);
class Ledgers extends Structure {
  override type = LEDGERS;
  override attackHand(user: Mob): boolean {
    user.toChat(`<span class='notice'>You take down a volume and open it. ${pick(["The pages are blank, and numbered.", "It is a real ledger. It balances, which is the suspicious part.", "It is a block of wood, painted.", "Every entry reads 'sundries'."])}</span>`);
    return true;
  }
}
registerType(LEDGERS, Ledgers);
const PANEL = "/obj/structure/mineral_door/service_panel";
defineType(PANEL, "/obj/structure/mineral_door", { name: "service panel", desc: "A louvred panel, bolted to the bulkhead. The yellow plate says NO USER SERVICEABLE PARTS.", icon: ICONS, iconState: "panel", ...SLIDES });
class ServicePanel extends HiddenDoor {
  override type = PANEL;
  protected override find = "Three of its bolts have been painted over. The fourth is bright, and there are finger marks round it.";
  protected override use = "You turn the bright bolt a quarter. The panel slides into the wall.";
}
registerType(PANEL, ServicePanel);

// ---- the pane between the interview room and whoever is behind it ----
const MIRROR = "/obj/structure/window/reinforced/two_way";
defineType(MIRROR, "/obj/structure/window/reinforced", { name: "mirror", desc: "A large mirror, set into the bulkhead. It is very clean.", icon: ICONS, iconState: "mirror", fulltile: true, opacity: true, smooth: 0, canSmoothWith: null, maxIntegrity: 150 });
/** The crawlway is to port of it, and that is the side that sees through */
class TwoWayMirror extends Window {
  override type = MIRROR;
  private still = 0;
  private behind(user: Atom) {
    return user.x < this.x;
  }
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.behind(user)) l.push("<span class='notice'>From this side it is a window. <b>Put a hand to it</b> to see who is there.</span>");
    return l;
  }
  override attackHand(user: Mob): boolean {
    if (user.intent === "harm") return super.attackHand(user) as boolean;
    if (world.time < this.still) return true;
    this.still = world.time + 10;
    if (!this.behind(user)) {
      user.toChat(`<span class='notice'>${pick(["You look tired.", "You look like somebody who is being asked a question.", "You look at yourself. You have the feeling of being agreed with."])}</span>`);
      return true;
    }
    const room = [...world.instancesOf(Living)].filter((L) => !L.destroyed && L.z === this.z && L.x > this.x && L.x <= this.x + 3 && Math.abs(L.y - this.y) <= 4);
    if (!room.length) user.toChat("<span class='notice'>You cup your hands to the glass. An empty chair, and a lamp.</span>");
    for (const L of room) {
      const state = L.stat >= 3 ? "not moving, and not going to" : L.stat ? "out cold" : (L as Living & { handcuffed?: Item | null }).handcuffed ? "sitting very still, in cuffs" : L.health < L.maxHealth * 0.5 ? "badly hurt, and trying not to show it" : "looking straight at you, and seeing only themselves";
      user.toChat(`<span class='notice'>Through the glass: <b>${e(L.name)}</b>, ${state}.</span>`);
    }
    return true;
  }
}
registerType(MIRROR, TwoWayMirror);

// ---- the front office's work ----
const PRESS = "/obj/structure/forms_press";
defineType(PRESS, "/obj/structure", { name: "forms press", desc: "It prints the official paper of nine governments, four of which exist.", icon: ICONS, iconState: "forms_press", anchored: true, density: true, maxIntegrity: 150 });
const SEAL = "<br><br><i>P. Remainder, Partner</i><br><small>Long Division and Co is regulated by a body it has not named.</small>";
const FORMS: Record<string, [string, string]> = {
  "Notice of audit": ["notice of audit", `<center><b>NOTICE OF AUDIT</b></center><br>Your vessel, settlement or world (delete as applicable) has been selected at random. You were always going to be.<br><br>Our officers will need:<br>[_] your manifest<br>[_] your shield frequencies<br>[_] somewhere quiet<br><br>Please carry on as normal. It will be noted if you don't.${SEAL}`],
  "Landing permit": ["landing permit", `<center><b>PERMIT TO LAND</b></center><br>The bearer, and any persons with the bearer, and anything those persons are carrying, may land here.<br><br><b>Purpose of visit:</b> stocktaking<br><b>Length of stay:</b> until complete${SEAL}`],
  "Notice of transfer": ["notice of transfer", `<center><b>NOTICE OF TRANSFER OF A SURVEY MARKER</b></center><br>The marker known as ______________ was held in error. It has been corrected.<br><br>The previous flag is available for collection for thirty days, folded.${SEAL}`],
  "Visitor's pass": ["visitor's pass", "<center><b>VISITOR</b><br><br>______________<br><br>is with me.</center><br><small>If found unaccompanied, please return the visitor to reception. If found behind the bookcase, please don't.</small>"],
  "Final demand": ["final demand", `<center><b>FINAL DEMAND</b></center><br>We wrote to you on ______________, and again just now.<br><br>The sum of ______________ credits is overdue. Interest is charged by the minute, and by the metre.<br><br>If you have already paid, thank you. Please pay again.${SEAL}`],
};
/** /obj/structure/forms_press: official paper, to order */
class FormsPress extends Structure {
  override type = PRESS;
  private busy = false;
  override attackHand(user: Mob): boolean {
    if (this.busy) user.toChat("<span class='warning'>It is still on the last one.</span>");
    else void this.print(user);
    return true;
  }
  private async print(user: Mob) {
    const c = await prompts.choose(user, "Forms press", [...Object.keys(FORMS), "Nothing"], { title: "Forms press", message: "What does it need to say?" });
    const F = c ? FORMS[c] : null;
    if (!F || this.busy || this.destroyed || user.destroyed || user.stat || !user.adjacent(this)) return;
    this.busy = true;
    this.iconState = "forms_press_work";
    this.updateIcon();
    this.playSound("sound/items/poster_being_created.ogg", 40, true);
    this.addTimer(() => {
      this.busy = false;
      this.iconState = "forms_press";
      this.updateIcon();
      world.spawn("/obj/item/paper", user.adjacent(this) && !user.destroyed ? user.getTurf() : this.getTurf(), { name: F[0], info: F[1] });
      this.visibleMessage(`<span class='notice'>${e(this.name)} thumps, and lets go of a ${F[0]}. The ink is already dry.</span>`);
    }, 30);
  }
}
registerType(PRESS, FormsPress);

const RAIL = "/obj/structure/costume_rail";
defineType(RAIL, "/obj/structure", { name: "costume rail", desc: "Other people's uniforms, pressed, each with a paper tag to say whose it was.", icon: ICONS, iconState: "costume_rail", anchored: true, density: true, maxIntegrity: 100 });
/** What each hanger holds: in the Reach, what the other three crews wear; near the station, what will pass there */
const costumes = (): Record<string, string[]> =>
  isFrontier()
    ? { Nanotrasen: ["/obj/item/clothing/under/survey", "/obj/item/clothing/head/soft/blue"], "The Lizard Empire": ["/obj/item/clothing/under/lizard_crew", "/obj/item/clothing/gloves/bracer"], "The Free Colonies": ["/obj/item/clothing/under/colony", "/obj/item/clothing/head/soft/grey"], "An auditor": ["/obj/item/clothing/under/suit/charcoal", "/obj/item/clothing/head/bowler"] }
    : { Nanotrasen: ["/obj/item/clothing/under/rank/cargo/tech", "/obj/item/clothing/head/soft"], "The Lizard Empire": ["/obj/item/clothing/under/imperial_scout", "/obj/item/clothing/gloves/bracer"], "The colony": ["/obj/item/clothing/under/homespun", "/obj/item/clothing/suit/apron/overalls"], "An auditor": ["/obj/item/clothing/under/suit/charcoal", "/obj/item/clothing/head/bowler"] };
/** /obj/structure/costume_rail: two of each, and they can be hung back up */
class CostumeRail extends Structure {
  override type = RAIL;
  private gone = new Map<string, number>();
  private left(who: string) {
    return 2 - (this.gone.get(who) ?? 0);
  }
  override examine(user: Mob): string[] {
    const l = super.examine(user);
    l.push(`<span class='notice'>On it: ${Object.keys(costumes()).map((who) => `${e(who)}, ${this.left(who)}`).join("; ")}.</span>`);
    return l;
  }
  override attackHand(user: Mob): boolean {
    void this.dress(user);
    return true;
  }
  private async dress(user: Mob) {
    const has = Object.keys(costumes()).filter((who) => this.left(who) > 0);
    if (!has.length) return void user.toChat("<span class='warning'>There is nothing on it but hangers.</span>");
    const who = await prompts.choose(user, "Costume rail", [...has, "Nobody"], { title: "Costume rail", message: "Who are you today?" });
    const T = user.getTurf();
    if (!who || !has.includes(who) || this.left(who) <= 0 || !T || this.destroyed || user.destroyed || user.stat || !user.adjacent(this)) return;
    this.gone.set(who, 2 - this.left(who) + 1);
    this.playSound("sound/effects/rustle1.ogg", 40, true);
    for (const type of costumes()[who]) user.putInHands(world.spawn<Item>(type, T));
    user.visibleMessage(`<span class='notice'>${e(user.name)} takes something off ${e(this.name)}.</span>`, "<span class='notice'>You take down a set. The tag says who it belonged to, and that it won't be missed.</span>");
  }
  /** The suit is what counts: a hat hung up again is only a hat */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    const who = Object.entries(costumes()).find(([, set]) => item.type === set[0])?.[0];
    if (!who || !this.gone.get(who)) return super.attackBy(item, user, params);
    this.gone.set(who, this.gone.get(who)! - 1);
    item.qdel();
    user.toChat(`<span class='notice'>You hang it back up.</span>`);
    return true;
  }
}
registerType(RAIL, CostumeRail);

// ---- outside, and on the walls ----
const MAST = "/obj/structure/aerial_mast";
defineType(MAST, "/obj/structure", { name: "aerial mast", desc: "On the register it is down as weather equipment. There is no weather.", icon: ICONS, iconState: "mast_whips", anchored: true, density: true, maxIntegrity: 120, lightRange: 1, lightPower: 0.5, lightColor: "#ee5a55" });
for (const k of ["dish", "ladder"]) defineType(`${MAST}/${k}`, MAST, { iconState: `mast_${k}` });
const FIRM = "/obj/structure/sign/long_division";
defineType(FIRM, "/obj/structure/sign", { name: "the firm", desc: "LONG DIVISION AND CO, CHARTERED AUDITORS. Brass on black. There has never been a Co.", icon: ICONS, iconState: "firm_0", buildableSign: 0 });
for (let i = 1; i < 4; i++) defineType(`${FIRM}/${i}`, FIRM, { iconState: `firm_${i}` });
const notice = (id: string, name: string, desc: string) => {
  defineType(`${FIRM}/${id}`, FIRM, { name, desc, iconState: id });
  return `${FIRM}/${id}`;
};
const TELLS = notice("poster_tells", "notice", "A lens over a column of figures. FIGURES TELL. PEOPLE CAN BE ASKED TO.");
const RECEIPT = notice("poster_receipt", "notice", "KEEP YOUR RECEIPTS. We have ours.");
const ROUND = notice("poster_round", "notice", "A pie, with a slice taken. A FAIR SHARE. It doesn't say whose, or of what was left.");
const FITNESS = notice("certificate", "certificate of fitness", "It certifies that the partners are fit. It doesn't say for what. The seal is a coat button.");
const LONG = notice("partner_0", "portrait of Mr. Long", "The founding partner. The painter ran out of canvas.");
const DIVISION = notice("partner_1", "portrait of Ms. Division", "The other founding partner. It has been cut in two and hung again, by somebody who didn't own a spirit level.");
const CO = notice("partner_2", "portrait of the Co", "An empty chair. The plate gives a date of birth, and a date of appointment, eight years earlier.");
const INLAY = "/obj/effect/turf_decal/long_division";
defineType(INLAY, "/obj/effect/turf_decal", { icon: ICONS, iconState: "inlay_0" });
for (let i = 1; i < 4; i++) defineType(`${INLAY}/${i}`, INLAY, { iconState: `inlay_${i}` });

// ================= the plan =================
const PLAN = [
  "........#GGGG#....................",
  ".......##bbbb#..#GG#+.............",
  "......##bbbbbG..#ff#++............",
  "......Gbbbbbb#..#N%##+++..........",
  ".....##bbbbbb#++Gwww##+...........",
  "....##%%%%1%%#..#wwwwG++..........",
  "...##dddsssssG..Gwwww##...........",
  "...Gsssssssss#..#wwwww##..........",
  "..##sssssssss#..#%A%%%%##.........",
  ".###P%%%%%%2%#..Gaaaaaa#..........",
  ".##%gg%iii%cc#..#aTTTTaG..........",
  "##v%ggMiii3cc#G%SaTTTTa#..........",
  "Gvv%ggMiii%cc4xxBaTTTTa#..........",
  "#vvVggMjjj%cc#%GSaaaaaa##.........",
  "#vv%gg%jjj%ccG..#%%%%C%%##........",
  "#%%%%P%%%%%cc#..Gyyyyy%##.........",
  "#ttRmmmmmm%ccG..#yyyyyIxO.........",
  "GttRmmmmmm5cc#..Gyyyyy%####.......",
  "GttDmmmmmm%ccG++#yyyyyenn####.....",
  "#ttRmmmmmm%cc#..%%%F%%%nnnn###....",
  "#%%%%%%%%%%ccG..Ghhhhh%nnnnn#####.",
  "#kkkkkkkkk%cc#..#hhhhh%%%%%%%zzz##",
  "#kkkkkkkkk6ccG++Ghhhhhhhhhhh%zzz#.",
  "#kkkkkkkkk%cc#..#hhhhhhhhhhhJzzz##",
  "##%%%%%%%%%8%%%%%%9%%%K%%%L%%%%%##",
  ".#pppppppp%rrrrrrrrr%uuu%qqqqqqq#.",
  ".Gpppppppp7rrrrrrrrr%uuu%qqqqqqqG.",
  ".#pppppppp%rrrrrrrrr%uuu%qqqqqqq#.",
  ".####HHH###%%%%%%%%%%%%%%##HHH###.",
  "....#EEE#...o...##........#EEE#...",
];
const COLS = PLAN[0].length;
const ROWS = PLAN.length;

/** A layer built a run at a time: pipes, cables, marks */
class Lines {
  private g = Array.from({ length: ROWS }, () => new Array<string>(COLS).fill(" "));
  h(c0: number, c1: number, r: number, ch = "-"): this {
    for (let c = Math.min(c0, c1); c <= Math.max(c0, c1); c++) this.g[r][c] = ch;
    return this;
  }
  v(c: number, r0: number, r1: number, ch = "-"): this {
    for (let r = Math.min(r0, r1); r <= Math.max(r0, r1); r++) this.g[r][c] = ch;
    return this;
  }
  dot(ch: string, ...at: [number, number][]): this {
    for (const [c, r] of at) this.g[r][c] = ch;
    return this;
  }
  box(c0: number, r0: number, c1: number, r1: number, ch: string): this {
    for (let r = r0; r <= r1; r++) this.h(c0, c1, r, ch);
    return this;
  }
  rows(): string[] {
    return this.g.map((r) => r.join(""));
  }
}
/** A room's own rows, placed with their top left corner at a column and row of the ship */
const room = (c: number, r: number, rows: string[]) => {
  const L = new Lines();
  rows.forEach((row, i) => [...row].forEach((ch, j) => L.dot(ch, [c + j, r + i])));
  return L.rows();
};
/** Fittings by row: "L12 F14" hangs an L at column 12 and an F at column 14 */
const along = (rows: Record<number, string>) => {
  const L = new Lines();
  for (const [r, list] of Object.entries(rows)) for (const it of list.trim().split(/\s+/)) L.dot(it[0], [Number(it.slice(1)), Number(r)]);
  return L.rows();
};

// ================= what is written aboard her =================
/** The papers that say how the ship is laid out are the same in both games; what the job is isn't */
const papers = (F: boolean) => ({
  brief: F
    ? paper("terms of engagement", "<center><b>LONG DIVISION AND CO</b><br><i>Terms of Engagement</i></center><br>We are an independent firm of auditors. We have no connection with <i>Compound Interest</i>, whom we have never met, and whose stationery this is.<br><br><b>1. Observe.</b> Survey what they haven't. Listen to what they think is private.<br><b>2. Attend.</b> Set down quietly. Flag first, paperwork second. A lone cutter is seen at half the distance of a cruiser, and at a fifth of it running silent.<br><b>3. Sample.</b> Rocks, reagents, staff.<br><b>4. Regret.</b> If found, produce a form. If the form fails, produce an apology. The apologies are in the crate marked sidearms.<br><br><i>There is one gun. It is in the Archive. We would rather not discuss the Archive.</i>")
    : paper("survey brief LD-7", "<b>SSV LONG DIVISION &mdash; SURVEY BRIEF</b><br><br>Nanotrasen is surveying this sector. So are we, and we were not invited.<br><br><b>1.</b> Chart all four worlds. Plant a claim marker on each: every marker is a filing with the Sol trade courts that NT will spend a year contesting.<br><b>2.</b> The desert world shows an organic compound we have no name for. Bring back samples. Do <i>not</i> sample it personally, whatever the last crew's logs say.<br><b>3.</b> The purple world is plasma all the way up. Fill the spare canisters from the air: the fuel port filters it.<br><b>4.</b> You are a survey crew. The station is not your objective and nobody is coming for you if you make it one.<br><br>Bring the ship back. It is worth more than you are."),
  layout: paper("fire evacuation plan", "<center><b>IN THE EVENT OF FIRE</b></center><br><b>Visitors:</b> leave by the front door.<br><b>Clerks:</b> leave by the front door, after the visitors.<br><b>Partners:</b> leave by the bookcase. Volume seven. Put a hand to it: leaning on it does nothing, as the last fire showed.<br><br>The boiler room joins the two halves at the stern and is not locked either. It says FUMIGATION so that nobody asks.<br><br><i>Do not pin this up in reception. &mdash; P.R.</i>"),
  listening: F
    ? paper("notes for the listener", "<b>The set</b> finds direction. Hold the headset, and it gives you one ship that is talking, and which way she lies. It won't say how far. Fly a little to one side, ask again, and draw both lines on the chart. Where they cross is somebody.<br>It doesn't hear a ship that is running silent. Neither will theirs.<br><br><b>The rack</b> is our own voice. If it stops, so do we.<br><br><b>The panel</b> in the corner is loose. Turn the bright bolt. It goes behind the walls to the back of the mirror, and on to the lab. Take a torch, and don't cough.")
    : paper("intercept log", "<b>0412</b> Station cargo, to somebody called 'the mayor': the wheat is late. So they have people on the green world, and those people answer a radio.<br><b>0530</b> Station science asking its bridge for a long-range scan. Granted. They chart one world for every three minutes of waiting. <i>We chart one for every flight.</i><br><b>0655</b> A carrier in a language the translator calls Draconic, close. A scout, by the size. They plant standards. We file markers. Whoever counts last wins.<br><b>0940</b> Something under the desert, on no band at all. The set shook on the table.<br><br><i>The panel in the corner is loose. Turn the bright bolt. It goes behind the walls to the back of the mirror, and on to the lab.</i>"),
  transcript: paper("transcript, client 14", "<b>Q.</b> Are you comfortable?<br><b>A.</b> Is that a mirror?<br><b>Q.</b> Do you like it?<br><b>A.</b> There is somebody breathing behind it.<br><b>Q.</b> There is nobody behind it.<br><b>A.</b> They have just stopped.<br><br><i>(Whoever has the crawlway on Thursdays: through your nose, please.)</i>"),
  strongroom: paper("strongroom rules", "1. The button by the door drops the bolts. The same button lifts them. Learn this <b>before</b> you need it.<br>2. The canister is air. The rack is food. The cot is one cot.<br>3. The safe is not for food.<br>4. Whoever is in here is the firm. Whoever is outside is a former partner."),
  page: paper("page, torn from a lab book", "They put me in here on the second day. I told them they would, on the first.<br><br>It is not sight. It is closer to <i>remembering</i>, except forwards. I remember somebody reading this: you are standing by the bed, and there is a hand on the other side of the mirror.<br><br>Take the compound home if you like. They will pay. But do not dig for it twice in the same place, and <b>do not dig at all when the sand hums</b>.<br><br>I was taken off at the last port. I do not remember anything after that, which I am trying not to think about.<br><br>&mdash; W. Achterberg"),
  sample: paper("sample log", "<b>Sample 1</b> (basalt, burning world): nothing we don't already sell.<br><b>Sample 2</b> (ice core): water. Somebody write that down.<br><b>Sample 3</b> (orange particulate, desert world): a compound the database has never seen. Dr. Achterberg tasted it 'for calibration' and has been answering questions before I ask them.<br><br><i>Addendum: his eyes are blue now. They were brown.</i>"),
  chamber: paper("chamber procedure", "1. Volunteer goes in. Add water to one from the box if no volunteer comes forward.<br>2. Door shut. Shutters down if there is a client in the building.<br>3. Whatever you mixed goes in through the door, quickly.<br>4. Write down what happened, not what you hoped.<br>5. Shower. Then the volunteer.<br><br><i>The volunteers are monkeys. This has been queried twice by the monkeys.</i>"),
  field: F
    ? paper("field audit, step by step", "<b>The pod</b> takes four, and doesn't come back. Climb in, strap down; the bridge fires it. It goes into a ship whose shields are down, or down to a marker.<br><b>The cutter</b> opens what the pod didn't.<br><b>On a world:</b> dress first. The costume rail is aft, by the store. Marker, flag, photograph. Look bored.<br><b>On a ship:</b> the strongbox is in the requisitions console. It takes twenty seconds and is loud. Bring somebody to be louder.<br><br>Bring back the ziptied ones. Interview Room, second left.")
    : paper("field audit, step by step", "<b>On a world:</b> dress first. The costume rail is aft, by the store. Marker, flag, photograph. Look bored.<br><b>On a wreck:</b> suit, tank, cutter. Knock first. Somebody once answered.<br><br>There is a rover in the berth where a pod should be. It is not a toy."),
  desk: paper("reception, first day", "<b>Welcome to the firm.</b> You are unpaid, but you are <i>front of house</i>.<br><br><b>1.</b> Stand at the desk. Ask whoever comes in who they are here to see. There is no right answer.<br><b>2.</b> The press in the office prints whatever they need to have been sent.<br><b>3.</b> Coffee is forward, up the stairs that aren't there.<br><b>4.</b> When the pad in the store hums, something has come. Carry it.<br><b>5.</b> The Archive takes one shell at a time, nose first.<br><br><i>If anybody asks why an auditor needs a listening room, ask how they know.</i>"),
  brochure: paper("brochure: what to expect", "<center><b>YOUR AUDIT, AND YOU</b></center><br>Being audited can be a worrying time. Try not to think of it as something that is happening <i>to</i> you. Think of it as something that has already happened.<br><br><b>Will it hurt?</b> It is an audit.<br><b>How long will it take?</b> Until it agrees with us.<br><b>Can I appeal?</b> We find most people can, once.<br><br><small>Tea is free. The cup is not.</small>"),
  audit: paper("working papers", "<b>Client:</b> everybody.<br><b>Period:</b> to date.<br><br>Nanotrasen: books are perfect. Nobody's books are perfect.<br>The Empire: keeps no books. Keeps a man who remembers. Suggest we meet him.<br>The Colonies: one exercise book, in four hands. Page nine is a recipe. <i>It is a good recipe.</i><br>Compound Interest: no such company. Paid us on Tuesday."),
  manifest: F
    ? paper("store ledger", "<b>THE PAD.</b> Orders come down on it. What we sell goes up from it. It isn't on the register, so it can't be faulty.<br><br><b>IN HAND</b><br>Flags, ours: 5. Flags, theirs: 1. It followed us home.<br>Outpost, flat: 1.<br>Shells: ask the Archive.<br>Sample 3, orange: 40 handfuls logged. 31 delivered.<br><i>Nobody has explained the nine.</i>")
    : paper("hold manifest", "<b>IN</b><br>Claim markers, 5. One a world and a spare.<br>Sample crates, empty: 2.<br>Canister, plasma, full: 1. Pump: 1.<br><br><b>OUT, last voyage</b><br>Sample 3, orange: 40 handfuls logged. 31 delivered.<br><i>Nobody has explained the nine.</i>"),
  archive: paper("archive, terms of access", "Material may be <b>deposited</b> (one shell, nose first, shut the breech) or <b>withdrawn</b> (empty hand, mind your back).<br><br>Stand clear of the red marks when the bridge is reading aloud.<br><br><i>Slug: a letter. Breacher: a strongly worded letter. Ion: a letter that makes their lights go out.</i>"),
  cover: paper("cover story", "If hailed, we are auditors. If boarded, we are <i>offended</i> auditors.<br><br>If that doesn't do, the rail has two of everybody. Match the hat to the coat. Hang it up after: the suit is what we count.<br><br><b>Tails.</b> The Empire will look for one. Say you lost it. They will be too embarrassed for you to ask."),
  boiler: F
    ? paper("boiler room", "<b>The boiler</b> is a sealed unit. There is no coolant to watch and nothing to feed it. If it stops, it was hit.<br><b>Six units</b> of power, four systems. She was built to be quiet, so: sensors, then engines, then whatever the bridge is shouting for.<br><b>Six thrusters</b>, three a side, one fuel port a side. Wrench the canister down or it feeds nothing.<br><b>Breakers:</b> corridor for the port half, store for the front, here for here.<br><br>Both halves come through this room and neither says hello.")
    : paper("fuel discipline", "Three thrusters a side. Each side has its own heaters and its own port.<br><br><b>Costs, the whole ship:</b> lift-off from a dock 24 mol, from a planet 72. A second at full burn 12. Landing 12. Coasting costs nothing, so burn once and wait.<br><br>The spare can is full. The portable pump fills it again from the air on the plasma world.<br><br>If the helm says <i>fuel low</i>, it means it."),
  aid: paper("first aid at work", "<b>Accident book</b><br>Mon: paper cut (clerk)<br>Tue: paper cut (clerk)<br>Wed: fell on a pen, four times (client)<br>Thu: paper cut, sustained while filling in the accident book<br>Fri: forwards vision (chemist). <i>Knew he'd be in.</i>"),
  pool: paper("the pool", "<b>WHAT IS UNDER THE DESERT</b><br>Okafor: a machine. 20 cr.<br>Lindqvist: nothing, the seismograph is broken. 20 cr.<br>Brandt: an animal. 5 cr, because nobody takes that bet.<br><br><i>Winner collects when somebody sees it. Seeing it and not coming back does not count.</i>"),
  letter: paper("letter, unsent", "Mara,<br><br>The contract says six weeks and a bonus for every world. It doesn't say which worlds, and I have stopped asking.<br><br>You would laugh: we have a <i>receptionist</i>.<br><br>If the pay comes through under another name, it is still me. Don't write back to this address. There isn't one."),
});

export function syndicateSurveyor(): MapJson {
  const F = isFrontier();
  /** What a frontier round has, or what the station's has */
  const fr = <A, B>(frontier: A, station: B) => (F ? frontier : station);
  const access = shipAccess("syndicate");
  const P = papers(F);
  const D = Draft.ship("SSV Long Division", PLAN);

  // ---- what she is made of ----
  const HULL = "/turf/closed/wall/mineral/plastitanium";
  const BULKHEAD = `${HULL}/nodiagonal`;
  const BLACK = "/turf/open/floor/mineral/plastitanium";
  const RED = `${BLACK}/red`;
  const DARK = "/turf/open/floor/plasteel/dark";
  const WHITE = "/turf/open/floor/plasteel/white";
  const PLATING = "/turf/open/floor/plating";
  const AIRLESS = `${PLATING}/airless`;
  const GRIMY = "/turf/open/floor/plasteel/grimy";
  const WOOD = "/turf/open/floor/wood";
  const PORTHOLE = "/obj/effect/spawner/structure/window/plastitanium";
  /** One button on the bridge drops the shutters over every port she has, and another shuts the lab's chamber off */
  const SHUTTERS = "long_division_ports";
  const CHAMBER = "long_division_chamber";
  const STRONG = "long_division_strongroom";

  const floor = (turf: string, area: string, ...objs: Mark[]): Mark => ({ turf, area, objs: objs.flat() as never });
  const door = (turf: string, area: string, kind: string, name: string, opens = access.crew, more: Record<string, unknown> = {}) =>
    floor(turf, area, o(`/obj/machinery/door/airlock/${kind}`, fr({ name, reqAccess: [opens], ...more }, { name, ...more })), "/obj/machinery/door/firedoor");
  /** One that anybody may open: a visitor, or somebody in a hurry */
  const open = (turf: string, area: string, kind: string, name: string, more: Record<string, unknown> = {}) => floor(turf, area, o(`/obj/machinery/door/airlock${kind}`, { name, ...more }), "/obj/machinery/door/firedoor");
  const lock = (name: string, dir: number) => floor(PLATING, FRONT, o("/obj/machinery/door/airlock/external", fr({ name, reqAccess: [access.crew] }, { name })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir }));
  const shutter = (id: string, name: string) => o("/obj/machinery/door/poddoor/shutters/preopen", { id, name });
  D.lay({
    "#": { turf: HULL, area: AREA },
    "%": { turf: BULKHEAD, area: AREA },
    G: floor(PLATING, AREA, PORTHOLE, shutter(SHUTTERS, "port shutter")),
    R: floor(PLATING, AREA, "/obj/effect/spawner/structure/window/reinforced", shutter(CHAMBER, "chamber shutter")),
    M: floor(PLATING, AREA, MIRROR),
    S: floor(WOOD, FRONT, LEDGERS),
    B: floor(PLATING, FRONT, CASEDOOR),
    P: floor(PLATING, AREA, PANEL),
    // The port half
    b: floor(BLACK, AREA),
    s: floor(DARK, AREA),
    d: floor("/turf/open/floor/circuit/red", AREA),
    c: floor(RED, AREA),
    g: floor(PLATING, AREA),
    v: floor("/turf/open/floor/carpet/black", AREA),
    i: floor(GRIMY, AREA),
    j: floor(DARK, AREA),
    m: floor(WHITE, AREA),
    t: floor("/turf/open/floor/engine", AREA),
    k: floor(BLACK, AREA),
    p: floor(PLATING, PLANT),
    // Between them
    x: floor(PLATING, FRONT),
    r: floor(DARK, PLANT),
    "+": floor(AIRLESS, AREA, "/obj/structure/lattice/catwalk"),
    o: floor(AIRLESS, PLANT),
    // The starboard half
    f: floor("/turf/open/floor/plasteel/freezer", FRONT),
    w: floor(WOOD, FRONT),
    a: floor(WOOD, FRONT),
    T: floor("/turf/open/floor/carpet", FRONT),
    y: floor("/turf/open/floor/plasteel/showroomfloor", FRONT),
    n: floor(WHITE, FRONT),
    h: floor(DARK, FRONT),
    z: floor(BLACK, FRONT),
    u: floor(GRIMY, FRONT),
    q: floor(PLATING, PLANT),
    1: door(BLACK, AREA, "command/glass", "Bridge", access.command),
    2: door(RED, AREA, "hatch", "Listening Room"),
    3: door(GRIMY, AREA, "security", "Interview Room"),
    4: open(PLATING, AREA, "/hatch", "Gangway"),
    5: door(WHITE, AREA, "research/glass", "Compound Lab"),
    6: door(BLACK, AREA, "security/glass", "Field Audit"),
    7: door(PLATING, PLANT, "engineering", "Port Engine"),
    8: door(DARK, PLANT, "engineering/glass", "Boiler Room"),
    9: door(DARK, PLANT, "maintenance", "Fumigation", access.crew, { desc: "A yellow card on it says FUMIGATION IN PROGRESS. The card is laminated." }),
    V: open("/turf/open/floor/carpet/black", AREA, "/vault", "Strongroom", { idTag: STRONG }),
    D: open("/turf/open/floor/engine", AREA, "/highsecurity", "Test Chamber"),
    N: open("/turf/open/floor/plasteel/freezer", FRONT, "", "Head"),
    A: door(WOOD, FRONT, "public", "Staff"),
    C: door(WOOD, FRONT, "public/glass", "Partner's Office"),
    F: door(DARK, FRONT, "mining/glass", "Store"),
    e: open(WHITE, FRONT, "/medical/glass", "First Aid"),
    J: door(BLACK, FRONT, "maintenance", "Archive", access.security, { desc: "ARCHIVE, on a brass plate. It is closed for stocktaking. It has been closed for stocktaking for six years." }),
    K: door(GRIMY, FRONT, "public", "Lost Property"),
    L: door(PLATING, PLANT, "engineering", "Starboard Engine"),
    // The front door: an inner lock, the chamber, and the outer lock, which is where she docks
    I: lock("front door, inner", EAST),
    O: floor(PLATING, FRONT, o("/obj/machinery/door/airlock/external", fr({ name: "front door, outer", reqAccess: [access.crew] }, { name: "front door, outer" })), o("/obj/effect/mapping_helpers/airlock/cyclelink_helper", { dir: WEST }), o("/obj/docking_port/mobile", { ...PORT, id: "syndicate_explorer", name: fr("SV Long Division", "SSV Long Division") })),
    H: floor(PLATING, PLANT, "/obj/structure/shuttle/engine/heater", o("/obj/structure/window/reinforced", { dir: NORTH })),
    E: floor(AIRLESS, PLANT, "/obj/structure/shuttle/engine/propulsion/burst"),
  });

  // ================= paint =================
  D.trim("b", "red").trim("sd", "neutral").trim("k", "red").trim("m", "purple").trim("n", "blue").trim("h", "brown").trim("z", "red").trim("r", "yellow");
  const marks = (kind: string, ...boxes: [number, number, number, number][]) => {
    for (const [c0, r0, c1, r1] of boxes) D.stripes("s", new Lines().box(c0, r0, c1, r1, "s").rows(), kind);
  };
  marks("red", [9, 2, 11, 2], [2, 22, 3, 22], [30, 22, 30, 22], [8, 11, 8, 11]);
  marks("", [14, 25, 16, 27], [17, 25, 19, 27], [5, 27, 7, 27], [27, 27, 29, 27]);
  D.put(19, 16, INLAY).put(20, 16, `${INLAY}/1`).put(19, 17, `${INLAY}/2`).put(20, 17, `${INLAY}/3`);
  D.decal("a", new Lines().v(11, 10, 23, "a").rows(), "/obj/effect/turf_decal/tile/red", { dir: WEST });

  // ================= what stands in her =================
  const table = "/obj/structure/table/reinforced";
  const glass = "/obj/structure/table/glass";
  const wood = "/obj/structure/table/wood";
  const desk = "/obj/structure/table/wood/fancy/black";
  const rack = "/obj/structure/rack";
  const plant = "/obj/item/twohanded/required/kirbyplants/random";
  const mug = "/obj/item/reagent_containers/food/drinks/mug";
  const chair = (type: string, dir: number, name?: string) => o(`/obj/structure/chair/${type}`, name ? { dir, name } : { dir });
  const crate = (name: string, kind: string, ...objs: Obj[]): Obj[] => [named(`/obj/structure/closet/crate${kind}`, name), ...objs];
  const set = (type: string, dir: number, name?: string) => o(type, name ? { dir, name } : { dir });
  /** Where a post starts, in a frontier round */
  const start = (post: string): Obj[] => fr([o(FR.CREW_START, { post })], []);
  const arrival: Obj[] = fr([FR.CREW_ARRIVAL], []);

  // ---- the bridge, in the tip of the port half ----
  D.lay(
    {
      s: fr<Mark, Mark>(set(FR.SENSORS, SOUTH), [table, at("/obj/item/twohanded/binoculars", -5, 5), at("/obj/item/gps/science", 5, -4)]),
      h: o(HELM, { dir: SOUTH }),
      t: fr<Mark, Mark>(set(FR.TACTICAL, SOUTH), [table, at("/obj/item/camera", -4, 4), "/obj/item/camera_film", at("/obj/item/folder/syndicate/mining", 5, -3)]),
      m: o("/obj/machinery/computer/crew/syndie", { dir: SOUTH, name: "staff monitor" }),
      1: [table, at("/obj/item/flashlight/lamp", -5, 7), P.brief],
      p: [chair("comfy/shuttle", NORTH, "pilot's seat"), ...start("helm")],
      a: chair("comfy/shuttle", NORTH, "listener's seat"),
      g: [chair("comfy/shuttle", NORTH, "archivist's seat"), ...start("gunner")],
      e: fr<Mark, Mark>(set(FR.ENGINEERING, EAST), [table, at("/obj/item/clipboard", 0, 3), at("/obj/item/pen", 8, 0)]),
      "<": chair("office/light", WEST),
      W: fr<Mark, Mark>(FR.WAR_TABLE, [table, at("/obj/item/folder/syndicate", 0, 3), at(mug, 8, 6)]),
      c: [chair("comfy/black", NORTH, "senior partner's chair"), ...start("captain")],
      j: o("/obj/machinery/computer/secure_data/syndie", { dir: WEST, name: "client records" }),
      B: BURN,
      f: ["/obj/structure/filingcabinet/chestdrawer", "/obj/item/folder/syndicate/red", "/obj/item/folder/syndicate/blue", "/obj/item/lighter/greyscale"],
      x: "/obj/structure/closet/emcloset",
    },
    room(7, 1, ["  shtm", " 1apg ", "e<.W.j", "fBxc  "]),
    "the bridge",
  );

  // ---- the listening room ----
  D.lay(
    {
      I: INTERCEPT,
      R: fr<Mark, Mark>(FR.SIGNAL_RACK, named("/obj/machinery/rnd/server", "recordings")),
      A: fr<Mark, Mark>(FR.SENSOR_ARRAY, named("/obj/machinery/rnd/server", "older recordings")),
      l: [table, P.listening, at("/obj/item/taperecorder", -7, 6), at("/obj/item/radio", 8, 5, { name: "intercept handset", desc: "A handheld radio wired into the intercept set. Somebody has taped a list of other people's frequencies to the back." })],
      S: fr<Mark, Mark>(set(FR.SENSORS, EAST, "listener's station"), [table, at("/obj/item/radio/off", 0, 4)]),
      ">": chair("office/light", WEST),
      c: [chair("office/light", NORTH, "listener's chair"), ...start("mate")],
      n: chair("office/light", NORTH),
      k: [rack, at("/obj/item/stack/cable_coil", -5, 4), at("/obj/item/multitool", 5, 0), "/obj/item/t_scanner", at("/obj/item/flashlight/seclite", 0, -6), "/obj/item/flashlight/seclite"],
      T: [table, at("/obj/item/clothing/ears/headphones", -5, 3), at("/obj/item/folder/syndicate/blue", 5, -1), at(mug, 8, 8)],
      f: ["/obj/structure/filingcabinet", "/obj/item/folder/syndicate", "/obj/item/folder/syndicate/red"],
      r: named("/obj/machinery/rnd/server", "tape store"),
      p: plant,
    },
    room(4, 6, [" IRAl  rf", "S>cn    p", "  kTr    "]),
    "the listening room",
  );

  // ---- behind the walls: the crawlway, and the strongroom off it ----
  D.lay(
    {
      T: [table, P.transcript, at("/obj/item/radio", -7, 6, { name: "interview room feed", desc: "It is tuned to the bug under the table next door, and nothing else.", frequency: 1447, broadcasting: false, listening: true, canhearRange: 1 }), at("/obj/item/taperecorder", 7, 5)],
      s: chair("stool", EAST),
      r: [rack, "/obj/item/crowbar/red", "/obj/item/flashlight/seclite", at("/obj/item/storage/box/zipties", 4, 3), at(mug, -6, 4)],
      S: ["/obj/structure/safe", "/obj/item/stack/spacecash/c500", "/obj/item/stack/spacecash/c500", "/obj/item/card/id/syndicate", "/obj/item/folder/syndicate/red"],
      a: "/obj/machinery/portable_atmospherics/canister/air",
      b: ["/obj/structure/bed", "/obj/item/bedsheet/black"],
      R: [rack, ...many("/obj/item/reagent_containers/food/snacks/syndicake", 3), ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 2), at("/obj/item/storage/firstaid/regular", 0, 4), "/obj/item/clothing/mask/gas/syndicate", "/obj/item/tank/internals/oxygen"],
      n: [table, P.strongroom, at("/obj/item/radio/off", -6, 5), at("/obj/item/flashlight/lamp", 7, 8)],
      d: "/obj/effect/decal/cleanable/dirt",
      w: "/obj/effect/decal/cleanable/cobweb",
    },
    room(1, 10, ["   wT", " S .s", "a. ds", "b. .d", "Rn r."]),
    "behind the walls",
  );

  // ---- the interview room, and the cell ----
  D.lay(
    {
      F: ["/obj/structure/filingcabinet/security", "/obj/item/folder/syndicate/red"],
      w: "/obj/structure/reagent_dispensers/water_cooler",
      p: "/obj/structure/compound/polygraph",
      c: named("/obj/structure/chair/e_chair", "client's chair", "It is bolted to the floor facing the door, with the mirror at its back. It isn't plugged in. Nobody mentions that."),
      T: [table, at("/obj/item/flashlight/lamp", -4, 9), at("/obj/item/reagent_containers/food/snacks/cookie", 5, 5), at("/obj/item/clipboard", 4, -4), at("/obj/item/radio", 0, -8, { name: "table bug", desc: "A flat little radio, taped under the edge of the table.", frequency: 1447, broadcasting: true, listening: false, canhearRange: 0 })],
      i: [chair("comfy/black", WEST, "interviewer's chair")],
      z: at("/obj/item/restraints/handcuffs/cable/zipties/used", 3, -4, { name: "cut zipties", desc: "Cut from the inside, by the look of the ends." }),
      W: o("/obj/structure/window/reinforced", { dir: NORTH }),
      D: o("/obj/machinery/door/window/northleft", { name: "waiting room" }),
      b: ["/obj/structure/bed", "/obj/item/bedsheet/orange", P.page],
      t: o("/obj/structure/toilet", { dir: WEST }),
    },
    room(7, 10, ["wFp", "cTi", "   ", "WDW", "bzt"]),
    "the interview room",
  );

  // ---- the compound lab, and the chamber at its back ----
  D.lay(
    {
      C: "/obj/machinery/chem_master",
      D: "/obj/machinery/chem_dispenser",
      H: "/obj/machinery/chem_heater",
      g: "/obj/machinery/reagentgrinder",
      F: named("/obj/machinery/smartfridge/chemistry", "sample fridge"),
      A: fr<Mark, Mark>(FR.ASSAY_BENCH, [glass, at("/obj/item/analyzer", -5, 3), at("/obj/item/t_scanner/adv_mining_scanner", 6, -2)]),
      k: [named("/obj/structure/closet/crate/secure/science", "samples in"), "/obj/item/stack/ore/iron", "/obj/item/stack/ore/glass", "/obj/item/storage/bag/chemistry", "/obj/item/storage/bag/ore"],
      1: [glass, ...fr<Obj[], Obj[]>([at(FR.FIELD_SCANNER, -5, 4), at(FR.FIELD_SCANNER, 6, -3)], [at("/obj/item/analyzer", -5, 4)]), P.sample],
      2: [glass, P.chamber, at("/obj/item/storage/box/beakers", -6, 6), at("/obj/item/storage/box/syringes", 5, 6), at("/obj/item/reagent_containers/dropper", 8, -4)],
      a: "/obj/machinery/autolathe",
      z: named("/obj/structure/closet/l3closet", "containment suits"),
      n: [chair("office/light", NORTH), ...start("surveyor")],
      s: [chair("office/light", SOUTH), ...start("surveyor")],
      // The chamber
      G: CAGE,
      e: named("/obj/structure/chair/e_chair", "volunteer's chair", "Four small straps, set for somebody about knee high."),
      S: o("/obj/machinery/shower", { dir: EAST }),
      m: [table, at("/obj/item/storage/box/monkeycubes", -3, 4), at("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 7, 2)],
      o: "/obj/effect/decal/cleanable/oil",
    },
    room(1, 16, ["G  C DHgF", "   n n   ", "S  o  s  ", "me z2kA1a"]),
    "the lab",
  );

  // ---- field audit: the pod, and what goes with it ----
  if (F) D.put(1, 22, o(FR.POD_TUBE, { dir: WEST, name: "boarding pod 'Spot Check'" }));
  else D.put(1, 22, "/obj/vehicle/ridden/atv");
  D.lay(
    {
      c: [rack, at("/obj/item/gun/energy/plasmacutter", 0, 5), at("/obj/item/weldingtool/largetank", -5, -3), at("/obj/item/crowbar/red", 5, -4), "/obj/item/clothing/head/welding"],
      S: "/obj/machinery/suit_storage_unit/syndicate",
      e: [named("/obj/structure/closet/syndicate/personal", "suit locker"), "/obj/item/clothing/suit/space/syndicate/black", "/obj/item/clothing/head/helmet/space/syndicate/black", "/obj/item/tank/internals/oxygen", "/obj/item/clothing/mask/gas/syndicate", "/obj/item/clothing/shoes/magboots"],
      o: "/obj/structure/tank_dispenser/oxygen",
      j: [rack, at("/obj/item/tank/jetpack/oxygen", -3, 3), at("/obj/item/clothing/shoes/magboots", 4, -3), "/obj/item/clothing/glasses/meson", "/obj/item/clothing/glasses/meson"],
      w: crate("sidearms", "/secure/weapon", ...many("/obj/item/gun/ballistic/automatic/pistol", 3), ...many("/obj/item/ammo_box/magazine/m10mm", 4), "/obj/item/kitchen/knife/combat/survival"),
      m: [table, at("/obj/machinery/recharger", -4, 4), P.field, at("/obj/item/restraints/handcuffs/cable/zipties", 8, -4)],
      t: named("/obj/item/target/syndicate", "practice target", "Three tight holes in the head, and a great many nowhere near it."),
      s: chair("comfy/shuttle", NORTH, "waiting seat"),
      f: crate("claim markers", "/secure/gear", ...many("/obj/item/claim_flag/syndicate", 5)),
      k: [named("/obj/structure/closet/syndicate", "field kit"), ...many("/obj/item/clothing/suit/hooded/explorer", 3), ...many("/obj/item/clothing/mask/gas/syndicate", 3), "/obj/item/storage/belt/military/assault", "/obj/item/gps/mining", "/obj/item/gps/mining"],
      d: [rack, at("/obj/item/pickaxe/drill", -4, 3), at("/obj/item/shovel", 4, -3), "/obj/item/storage/bag/ore", "/obj/item/pickaxe"],
      x: start("marine"),
      g: "/obj/structure/punching_bag",
    },
    room(1, 21, ["cSSeojw t", "   x x   ", "ssfkdm g."]),
    "field audit",
  );

  // ---- the engines, one the mirror of the other but for the dirt ----
  const engine: Record<string, Mark> = {
    C: "/obj/machinery/portable_atmospherics/canister/toxins",
    F: [o(FUEL_PORT, { dir: SOUTH }), "/obj/machinery/portable_atmospherics/canister/toxins"],
    r: [rack, ...many("/obj/item/tank/internals/plasma/full", 2), at("/obj/item/wrench", -6, -4), at("/obj/item/storage/toolbox/syndicate", 2, 4)],
    s: [rack, o("/obj/item/stack/sheet/mineral/plasma", { amount: 20 }), at("/obj/item/weldingtool/largetank", -5, 3), at("/obj/item/clothing/head/welding", 5, -3), "/obj/item/extinguisher"],
    x: "/obj/structure/closet/firecloset",
    g: "/obj/structure/closet/radiation",
    p: "/obj/machinery/portable_atmospherics/pump",
    b: "/obj/machinery/portable_atmospherics/scrubber",
    e: named("/obj/machinery/portable_atmospherics/canister", "empty canister", "An empty canister, waiting for a purple world."),
    o: "/obj/effect/decal/cleanable/oil",
    c: at("/obj/item/cigbutt", 7, 4),
    h: "/obj/machinery/space_heater",
  };
  D.lay(engine, room(2, 25, ["rsC eg x", "o  c    ", "p   F o "]), "the port engine");
  D.lay(engine, room(25, 25, ["x  g Cr", "    o  ", "h  F  b"]), "the starboard engine");

  // ---- the boiler room, which both halves share ----
  D.lay(
    {
      m: o("/obj/machinery/computer/monitor", { dir: SOUTH, name: "wiring monitor" }),
      E: fr<Mark, Mark>(set(FR.ENGINEERING, SOUTH), o("/obj/machinery/computer/station_alert", { dir: SOUTH, name: "ship's alarms" })),
      c: [chair("office/light", NORTH, "boilerman's chair"), ...start("engineer")],
      R: fr<Mark, Mark>(o(FR.REACTOR, { name: "the boiler" }), o("/obj/machinery/power/port_gen/pacman", { anchored: true })),
      S: fr<Mark, Mark>(FR.SHIELD_GENERATOR, o("/obj/machinery/power/smes/engineering", { charge: 2e6 })),
      t: [table, P.boiler, at("/obj/item/multitool", -8, 6), at("/obj/item/storage/toolbox/electrical", 6, 7)],
      q: [rack, "/obj/item/stack/sheet/metal/fifty", at("/obj/item/stack/sheet/glass/fifty", 3, 3), "/obj/item/stack/sheet/plasteel/twenty", "/obj/item/stack/cable_coil", "/obj/item/stack/cable_coil", "/obj/item/clothing/gloves/color/yellow", o("/obj/item/stack/sheet/mineral/plasma", { amount: 30 })],
      x: start("chief"),
    },
    room(11, 25, [" Em      ", " cx R  S ", "q    t   "]),
    "the boiler room",
  );

  // ---- the clerks' quarters, in the tip of the starboard half ----
  const bed = (sheet: string, post: string): Mark => fr<Mark, Mark>(["/obj/structure/bed", sheet, ...start(post)], o("/obj/effect/mob_spawn/human/syndicate_explorer", { budgetGroup: SURVEYORS }));
  D.lay(
    {
      T: o("/obj/structure/toilet", { dir: WEST }),
      b: bed("/obj/item/bedsheet/syndie", "hand"),
      B: bed("/obj/item/bedsheet/black", "hand"),
      d: bed("/obj/item/bedsheet/brown", "hand"),
      l: [named("/obj/structure/closet/cabinet", "coats"), "/obj/item/clothing/suit/det_suit/noir", "/obj/item/clothing/head/fedora", ...many("/obj/item/clothing/under/syndicate/tacticool", 2), "/obj/item/instrument/harmonica", P.letter],
      c: [named(wood, "card table"), at("/obj/item/toy/cards/deck/syndicate", -5, 3), at("/obj/item/storage/fancy/cigarettes/cigpack_syndicate", 6, -4), P.pool],
      s: chair("stool", NORTH),
      f: ["/obj/structure/closet/secure_closet/freezer/fridge", ...many("/obj/item/storage/box/donkpockets", 2), ...many("/obj/item/reagent_containers/food/snacks/syndicake", 3), ...many("/obj/item/reagent_containers/glass/beaker/waterbottle/large", 2)],
      m: [wood, "/obj/machinery/microwave"],
      v: "/obj/machinery/vending/coffee",
    },
    room(17, 2, [" T", "", " lb", "   B", "cs d", "f  mv"]),
    "the clerks' quarters",
  );

  // ---- the partner's office ----
  D.lay(
    {
      h: "/obj/structure/bookcase/random/reference",
      H: "/obj/structure/bookcase/random/nonfiction",
      X: "/obj/machinery/photocopier",
      P: PRESS,
      f: ["/obj/structure/filingcabinet/chestdrawer", "/obj/item/folder/syndicate/blue", P.audit],
      B: BURN,
      c: [chair("comfy/black", EAST, "partner's chair"), ...start("quartermaster")],
      v: chair("office/light", WEST, "client's chair"),
      1: [desk, at("/obj/item/flashlight/lamp/green", -4, 8), P.layout, at("/obj/item/pen", 8, -4)],
      2: [desk, at("/obj/item/paper_bin", -5, 4), at("/obj/item/folder/syndicate/mining", 5, -2)],
      3: [desk, at("/obj/item/stamp/denied", -6, 4), at("/obj/item/stamp", 2, 6), at("/obj/item/hand_labeler", 5, -4)],
      k: fr<Mark, Mark>(set(FR.CONTRACTS, WEST, "engagements board"), o("/obj/machinery/computer/secure_data/syndie", { dir: WEST, name: "court filings terminal" })),
      e: "/obj/structure/displaycase",
      p: plant,
    },
    room(17, 9, ["h.XPfB", "      ", "..1v.k", ".c2v. ", "H.3  p"]),
    "the partner's office",
  );

  // ---- reception ----
  D.lay(
    {
      r: [chair("office/light", EAST, "receptionist's chair"), ...start("hand")],
      1: [desk, P.desk, at("/obj/item/flashlight/lamp/green", -6, 9), at("/obj/item/pen", 8, -2)],
      2: [desk, at("/obj/item/paper_bin", -4, 5), at("/obj/item/reagent_containers/food/drinks/coffee", 7, 5), at("/obj/item/toy/figure/syndie", 6, -5)],
      l: o("/obj/structure/chair/sofa/left", { dir: SOUTH, name: "sofa", desc: "It is comfortable. It has been designed to be hard to get up from." }),
      R: o("/obj/structure/chair/sofa/right", { dir: SOUTH, name: "sofa", desc: "It is comfortable. It has been designed to be hard to get up from." }),
      b: [glass, P.brochure, at("/obj/item/newspaper", 6, 6)],
      w: "/obj/structure/reagent_dispensers/water_cooler",
      p: plant,
      a: arrival,
    },
    room(17, 15, ["r1lR ", " 2   ", "   aa", "pb.w "]),
    "reception",
  );

  // ---- first aid ----
  D.lay(
    {
      S: o("/obj/machinery/sleeper/syndie", { dir: EAST }),
      s: [chair("office/light", SOUTH), ...start("surgeon")],
      O: ["/obj/structure/table/optable", "/obj/item/storage/backpack/duffelbag/syndie/surgery"],
      K: o("/obj/machinery/computer/operating", { dir: NORTH }),
      a: [glass, at("/obj/item/storage/firstaid/regular", -5, 6), at("/obj/item/storage/firstaid/fire", 5, 2), at("/obj/item/healthanalyzer", -4, -5), P.aid],
      M: [named("/obj/structure/closet/secure_closet/medical1", "medicine locker"), "/obj/item/storage/firstaid/toxin", "/obj/item/storage/firstaid/o2"],
      r: ["/obj/structure/bed/roller", "/obj/machinery/iv_drip"],
    },
    room(23, 18, [" S", "  s ", "MarKO"]),
    "first aid",
  );

  // ---- the store ----
  const pad = new Lines().box(23, 22, 25, 23, "P").rows();
  if (F) D.lay({ P: FR.CARGO_PAD }, pad, "the cargo pad");
  D.stripes("P", pad);
  D.lay(
    {
      R: fr<Mark, Mark>(set(FR.REQUISITIONS, SOUTH, "petty cash"), [table, at("/obj/item/clipboard", -4, 2), at("/obj/item/hand_labeler", 7, 4)]),
      c: chair("office/light", NORTH),
      t: [table, P.manifest, at("/obj/item/hand_labeler", -7, 7)],
      F: "/obj/structure/reagent_dispensers/fueltank",
      W: "/obj/structure/reagent_dispensers/watertank",
      o: crate("outpost, flat", "/engineering", ...many("/obj/item/stack/sheet/metal/fifty", 2), "/obj/item/stack/sheet/glass/fifty", "/obj/item/stack/rods/fifty", "/obj/item/stack/cable_coil", "/obj/item/stock_parts/cell/high", "/obj/item/electronics/apc", ...many("/obj/item/electronics/airlock", 2)),
      e: crate("exhibits", "/large", ...many("/obj/item/folder/syndicate", 2), "/obj/item/camera", "/obj/item/camera_film", "/obj/item/storage/photo_album", "/obj/item/claim_flag/nanotrasen"),
      f: crate("biscuits", "/freezer", ...many("/obj/item/storage/box/donkpockets", 2), ...many("/obj/item/reagent_containers/food/snacks/syndicake", 3)),
      T: "/obj/structure/closet/toolcloset",
      x: "/obj/structure/closet/firecloset",
    },
    room(17, 20, ["Rt  T", "c   x", "W         e", "o fF       "]),
    "the store",
  );
  D.decal("s", new Lines().dot("s", [17, 22], [17, 23], [19, 23], [20, 23], [27, 22]).rows(), "/obj/effect/turf_decal/bot");

  // ---- the archive ----
  if (F) D.put(31, 22, o(`${FR.GUN}/cannon`, { dir: EAST, name: "breech cannon 'Appendix'" }));
  else D.put(31, 22, "/obj/structure/filingcabinet/security");
  D.lay(
    {
      s: fr<Mark, Mark>(`${FR.SHELL_RACK}/slug`, "/obj/structure/filingcabinet"),
      b: fr<Mark, Mark>(`${FR.SHELL_RACK}/breacher`, "/obj/structure/filingcabinet"),
      i: fr<Mark, Mark>(`${FR.SHELL_RACK}/ion`, "/obj/structure/filingcabinet/chestdrawer"),
      t: [table, P.archive, at("/obj/item/clothing/ears/earmuffs", -5, 6), at("/obj/item/clothing/ears/earmuffs", 6, 6)],
    },
    room(29, 21, ["sbi", "   ", "  t"]),
    "the archive",
  );

  // ---- lost property: who else they are ----
  D.lay(
    {
      r: RAIL,
      d: "/obj/structure/dresser",
      t: [wood, P.cover, at("/obj/item/lipstick/random", -7, 5), at("/obj/item/razor", 7, 5), at("/obj/item/clothing/mask/fakemoustache", 0, -7)],
      c: [named("/obj/structure/closet/cabinet", "hats and hair"), ...many("/obj/item/clothing/head/wig/random", 2), "/obj/item/clothing/head/fedora", "/obj/item/clothing/suit/det_suit/noir", "/obj/item/storage/briefcase", "/obj/item/clothing/glasses/regular"],
      s: chair("stool", WEST),
    },
    room(21, 25, ["r  ", "  c", "dst"]),
    "lost property",
  );

  // ---- the corridor along the slot, the gangway, and the aerials ----
  D.lay(
    {
      e: "/obj/structure/closet/emcloset",
      f: "/obj/structure/closet/firecloset",
      p: named("/obj/item/twohanded/required/kirbyplants/dead", "the firm's plant", "It was alive when the last crew signed for it. It is on the register, so it stays."),
      b: at("/obj/item/cigbutt", -8, -6),
    },
    room(11, 10, [" e", "", "", "", "", "b ", "", "", "", "", "", " p", "", " f"]),
    "the corridor",
  );
  D.put(20, 1, MAST).put(21, 2, `${MAST}/dish`).put(23, 3, `${MAST}/ladder`).put(22, 5, `${MAST}/dish`).put(23, 5, MAST);

  // ================= what hangs on her walls =================
  const sign = (type: string, side: number, vars?: Record<string, unknown>) => mount(type, "sign", vars, side);
  /** The port half is lit red, except where somebody has to read a label */
  const DIM = "#ff7a66";
  const fittings = (side: number): Record<string, Mount | Mount[]> => ({
    K: mount("/obj/machinery/light", "light", { bulbColour: DIM, brightness: 6 }, side),
    k: mount("/obj/machinery/light/small", "light", { bulbColour: DIM }, side),
    L: mount("/obj/machinery/light", "light", undefined, side),
    l: mount("/obj/machinery/light/small", "light", undefined, side),
    A: mount(fr("/obj/machinery/airalarm/all_access", "/obj/machinery/airalarm/syndicate"), "alarm", undefined, side),
    F: mount("/obj/machinery/firealarm", "fire", undefined, side),
    X: mount("/obj/structure/extinguisher_cabinet", "cabinet", undefined, side),
    I: mount("/obj/item/radio/intercom", "intercom", { name: "ship's intercom" }, side),
    Y: mount("/obj/machinery/power/apc/syndicate", "apc", { name: "Long Division APC" }, side),
    B: mount("/obj/machinery/button/door", "button", { id: SHUTTERS, name: "port shutters", desc: "Drops the shutters over every port on the ship. From outside she is then two black shapes with no lights." }, side),
    b: mount("/obj/machinery/button/door", "button", { id: CHAMBER, name: "chamber shutters", desc: "For when there is a client in the building." }, side),
    Z: mount("/obj/machinery/button/door", "button", { id: STRONG, name: "strongroom bolts", normaldoorcontrol: 1, specialfunctions: 4 }, side),
    w: mount("/obj/machinery/vending/wallmed", "mirror", undefined, side),
    m: [mount("/obj/structure/sink", "sink", undefined, side), mount("/obj/structure/mirror", "mirror", undefined, side)],
    M: mount("/obj/structure/mirror", "mirror", undefined, side),
    n: mount("/obj/structure/sink/kitchen", "sink", { name: "kitchenette sink" }, side),
    C: sign(CHART, side),
    0: sign(FIRM, side),
    1: sign(`${FIRM}/1`, side),
    2: sign(`${FIRM}/2`, side),
    3: sign(`${FIRM}/3`, side),
    i: sign(LONG, side),
    j: sign(DIVISION, side),
    J: sign(CO, side),
    4: sign(TELLS, side),
    5: sign(RECEIPT, side),
    6: sign(ROUND, side),
    7: sign(FITNESS, side),
    N: sign("/obj/structure/noticeboard", side, { name: "staff notices" }),
    V: sign("/obj/structure/sign/warning/vacuum/external", side),
    h: sign("/obj/structure/sign/warning/biohazard", side),
    s: sign("/obj/structure/sign/warning/securearea", side),
    e: sign("/obj/structure/sign/warning/electricshock", side),
    f: sign("/obj/structure/sign/warning/fire", side),
    r: sign("/obj/structure/sign/warning/radiation", side),
    P: sign("/obj/structure/sign/plaques", side, { name: "builder's plate", desc: "LONG DIVISION, in letters stamped deep. Under that, ground off and stamped over, an older name; and under that one, another. She was one hull once. Whoever cut her didn't measure." }),
  });
  D.hang(fittings(NORTH), along({
    1: "K9 K12",
    4: "F18",
    6: "F5 C6 K8 K12",
    9: "L17 A20 L21 F22",
    10: "k5 K8 F12",
    11: "k2",
    15: "017 118 219 320",
    16: "l1 b4 L6 F7 A8 L9 V23",
    18: "623 A24",
    19: "F25",
    20: "L18",
    21: "K2 F4 K6 A7 l30",
    22: "L25 A26 F27",
    25: "l3 F6 A8 L12 Y13 r14 F15 L16 A17 l23 L28 F30 X31",
  }), "the fittings on north walls");
  D.hang(fittings(SOUTH), along({
    4: "A8 I9 B11 K12",
    7: "I17 n19 L20 X21",
    8: "K6 A7 I8 X10",
    13: "L22",
    14: "K7 A9",
    18: "L17 I20",
    19: "L4 h6 X8 L9",
    20: "X23 L24",
    23: "K3 I5 X7 K8 Y19 L20 I24 L27",
    27: "l8 L12 I14 L17 e19 M23 l31",
  }), "the fittings on south walls");
  D.hang(fittings(WEST), along({ 2: "m17", 5: "A17", 7: "N17", 13: "k1 A11", 12: "i11", 14: "K11", 15: "j11", 16: "A17", 18: "J11", 19: "X11", 20: "K11", 21: "517", 22: "A29", 23: "Y11" }), "the fittings on west walls");
  D.hang(fittings(EAST), along({ 2: "l18", 9: "722", 11: "I22", 12: "Z2 X22", 13: "K12", 14: "A5", 15: "P12 L21", 17: "421", 19: "K12 w26", 21: "w9 F21" }), "the fittings on east walls");

  // ================= her power: from the boiler to a breaker in each half, and its own =================
  D.cables(new Lines().v(11, 23, 25).h(11, 18, 25).v(15, 25, 26).h(15, 18, 26).v(18, 23, 25).h(18, 19, 23).rows());

  // ================= her air: two tanks in the boiler room, a main up each half, and a way out astern =================
  const VENT = "/obj/machinery/atmospherics/components/unary/vent_pump/on";
  D.pipes(
    new Lines()
      .v(11, 4, 26).dot("v", [11, 3], [12, 15])
      .h(7, 10, 7).dot("v", [6, 7])
      .h(9, 10, 11).dot("v", [9, 12])
      .h(3, 10, 14).dot("v", [2, 14], [5, 13], [8, 13])
      .h(3, 10, 17).dot("v", [2, 17], [7, 18])
      .h(5, 10, 22).dot("v", [4, 22])
      .h(9, 25, 26).dot("v", [8, 26], [17, 25], [22, 25], [26, 26]).dot("T", [12, 27], [13, 27])
      // Over the gangway, and up and down the other half
      .h(12, 18, 12).v(18, 4, 22).h(17, 18, 4).dot("-", [17, 3]).dot("v", [17, 2], [19, 6], [19, 10], [17, 17])
      .h(19, 23, 19).dot("v", [24, 19])
      .h(18, 28, 22).dot("v", [20, 21], [24, 23], [29, 22])
      .rows(),
    { v: VENT, T: "/obj/machinery/atmospherics/components/unary/tank/air" },
  );
  // What is breathed out goes by a layer of its own, and is let go under the stern
  const before = new Set<unknown>();
  for (const list of D.g.objs.values()) for (const a of list) before.add(a);
  D.pipes(
    new Lines()
      .v(12, 5, 28).dot("s", [12, 4], [11, 18]).dot("O", [12, 29])
      .h(10, 11, 8).dot("s", [9, 8])
      .h(9, 11, 12).dot("s", [8, 12])
      .h(3, 11, 13).dot("s", [2, 13], [4, 12], [9, 14])
      .h(3, 11, 18).dot("s", [2, 18], [5, 17])
      .h(8, 11, 23).dot("s", [7, 23])
      .h(9, 24, 27).dot("s", [8, 27], [25, 27], [16, 26], [22, 26])
      .h(13, 20, 12).v(20, 6, 22).dot("s", [20, 5], [21, 11], [21, 17])
      .h(21, 24, 19).dot("s", [25, 19])
      .h(21, 29, 22).dot("s", [26, 23], [30, 22])
      .rows(),
    { s: "/obj/machinery/atmospherics/components/unary/vent_scrubber/on/layer1", O: "/obj/machinery/atmospherics/components/unary/outlet_injector/on/layer1" },
    { colour: "scrubbers" },
  );
  for (const list of D.g.objs.values()) for (const a of list) if (!before.has(a) && a.type.startsWith("/obj/machinery/atmospherics/pipe/")) a.type += "/layer1";
  return D.toMap();
}

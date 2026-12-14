// The away mission odds and ends from modules/awaymissions: away_props.dm (the one-way, wind and path blocker
// effects), super_secret_room.dm (the speaking tile and the rupees), pamphlet.dm, bluespaceartillery.dm, the corpse
// spawners of corpse.dm that make something other than a mob, Academy.dm (the defensive system and the teleport
// runes) and stationCollision.dm (the safe code hints, the safe, the emptied guns and the contained Nar'Sie).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DATA } from "../config";
import { ColourPriority, escapeHtml as e, type Atom } from "../engine/atom";
import { Item } from "../engine/item";
import { inRange, Stat, type Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { registerType } from "../engine/registry";
import { teleportLocs } from "../engine/area";
import type { Turf } from "../engine/turf";
import { world } from "../engine/world";
import { SSobj } from "../controllers/subsystems";
import { dirTo } from "@vmstation/shared";
import { adminLookupFlw } from "./admin_links";
import { messageAdmins, messageAdminsHtml, priorityAnnounce } from "./announce";
import { considerPressureDifference } from "./atmos/air";
import { Effect, Landmark } from "./effects/effects";
import { SmokeSpread } from "./effects/smoke";
import { explosion } from "./explosion";
import { prompts } from "./input";
import { quickEquip } from "./keybindings";
import { Paper } from "./items/paperwork";
import { SecureSafe } from "./items/secure_storage";
import { Ladder } from "./objects/ladders";
import { Signpost } from "./objects/small_structures";
import { Structure } from "./objects/structures";
import { Machinery } from "./machinery/machinery";
import { MobSpawn } from "./mob_spawn";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Silicon } from "./mobs/silicon";
import { fullyReplaceCharacterName } from "./mobs/naming";
import { Slime } from "./mobs/slime";
import { mindInitialize } from "./mind";
import { AcademyTeacher, wizards } from "./antag/wizard";
import { Narsie } from "./antag/narsie";
import type { BallisticGun } from "./combat/weapons";
import { C20r, Shotgun } from "./combat/guns_ballistic";
import { pollGhostCandidates } from "./ghost_poll";
import { registerPostEquip } from "./jobs";
import { getDNA, hasDNA } from "./genetics/dna";
import { STONER } from "./genetics/mutation";
import { pick, pickWeight, prob, rand } from "./util";
import { SpecialRole } from "./antag/roles";

// ---- away_props.dm ----

/** /obj/effect/oneway: only lets things in from its dir */
export class OneWay extends Effect {
  override type = "/obj/effect/oneway";

  override canPass(mover: Movable, target: Turf, from: Turf | null): boolean {
    const T = this.getTurf();
    const MT = mover.getTurf();
    return super.canPass(mover, target, from) && (T === MT || (!!T && !!MT && dirTo(MT.x, MT.y, T.x, T.y) === this.dir));
  }
}

/** /obj/effect/wind: a pressure push in its direction. Use sparingly */
export class Wind extends Effect {
  override type = "/obj/effect/wind";
  strength = 30;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  process() {
    const T = this.getTurf();
    if (!T?.isType("/turf/open")) return;
    const next = T.getStep(this.dir);
    if (next) considerPressureDifference(T as Parameters<typeof considerPressureDifference>[0], next, this.strength);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** /obj/effect/path_blocker: blocks anyone carrying one of its types (or anyone not, reversed). Keep these rare */
export class PathBlocker extends Effect {
  override type = "/obj/effect/path_blocker";
  blockedTypes: string[] = [];
  /** Block if path not present */
  reverse = false;

  override initialize() {
    super.initialize();
    const raw = this.blockedTypes as unknown;
    this.blockedTypes = Array.isArray(raw) ? raw.map((t) => (typeof t === "string" ? t : String((t as { $type?: string }).$type ?? ""))).filter(Boolean) : [];
  }

  override canPass(mover: Movable): boolean {
    if (this.blockedTypes.length) {
      // typecacheof(): the types and all their subtypes
      for (const thing of mover.getAllContents()) {
        if (this.blockedTypes.some((t) => thing.isType(t))) return this.reverse;
      }
    }
    return !this.reverse;
  }
}

// ---- super_secret_room.dm ----

/** data/npc_saves, where Poly keeps his phrases; tests get their own folder */
const POLY_SAVES = process.env.VMSTATION_ENV === "testing" ? path.join(os.tmpdir(), `vmstation-npc-saves-${process.pid}`) : path.join(DATA, "runtime/npc_saves");

/** /obj/structure/speaking_tile: the error handling room's guide, who gets more and more bored of you */
export class SpeakingTile extends Structure {
  override type = "/obj/structure/speaking_tile";
  speaking = false;
  timesSpokenTo = 0;
  shenanigans: string[] = [];

  override initialize() {
    super.initialize();
    // Poly's saved phrases
    try {
      const file = path.join(POLY_SAVES, "Poly.json");
      if (!fs.existsSync(file)) return;
      const json = JSON.parse(fs.readFileSync(file, "utf8")) as { phrases?: string[] };
      this.shenanigans = json.phrases ?? [];
    } catch {
      // json_decode() of a broken file runtimes and leaves no phrases
    }
  }

  async interact(user: Mob) {
    if (!(user instanceof Living) || this.speaking) return true;
    this.speaking = true;
    const n = this.timesSpokenTo;
    const inRanges = (...r: [number, number][]) => r.some(([lo, hi]) => n >= lo && n <= hi);
    if (n === 0) {
      await this.speakPeace(["Welcome to the error handling room.", "Something's goofed up bad to send you here.", "You should probably tell an admin what you were doing, or make a bug report."]);
      // orange(7) around usr
      for (const S of world.inRange(user, 7)) {
        if (!(S instanceof Signpost) || !S.isType("/obj/structure/signpost/salvation") || S.loc === user.loc) continue;
        S.invisibility = 0;
        S.updateIcon();
        new SmokeSpread().setUp(1, S.loc).start();
        break;
      }
    } else if (n === 1) await this.speakPeace(["Take that ladder up.", "It'll send you back to the station.", "Hopefully you'll never need to see this place again."]);
    else if (n === 2) await this.speakPeace(["Curious about what happened?", "Somehow your corporeal form was sent to nullspace with you still in it.", "Lucky for you this room exists to save you from that horrible fate."]);
    else if (n === 3) await this.speakPeace(["So yeah, you're welcome.", "Anyway don't you have things to do?", "There's no real point to sticking around here forever."]);
    else if (n === 4) await this.speakPeace(["I'm flattered you care this much about this room.", "However it's not proper to just stand in here all shift and see what I'll say.", "I'm going to work hard to be more boring so you'll leave."]);
    else if (n >= 5 && n <= 8) await this.speakPeace(["..."]);
    else if (n === 9) await this.speakPeace(["Alright maybe that's <b>too</b> boring.", "I can't keep manually typing these lines out though.", "It's hard to explain but the code structure I'm using is kind of terrible."]);
    else if (n === 10) {
      await this.speakPeace(["Oh I have an idea!", "Lets outsource this endless banter to Poly!", "Then you'll be able to keep listening to this without getting bored!"]);
      if (!this.shenanigans?.length) this.shenanigans = ["Except the poly file is missing..."];
    } else if (inRanges([11, 14], [16, 50], [52, 99], [103, 107], [109, 203], [205, 249], [252, 665], [667, 999], [1001, 5642])) {
      await this.speakPeace([pick(this.shenanigans), pick(this.shenanigans), pick(this.shenanigans)]);
      if (n % 10 === 0) await this.speakPeace([`That's ${n} times you've spoken to me by the way.`]);
    } else if (n === 15) await this.speakPeace(["See? Isn't this fun?", "Now you can mash this for hours without getting bored.", "Anyway I'll leave you it."]);
    else if (n === 51) await this.speakPeace(["The fun never ends around here.", "The Poly text files stores up to 500 statements.", "But you've probably heard a few repeats by now."]);
    else if (n === 100) await this.speakPeace(["And that's a solid hundred.", "Good hustle I guess.", "You've probably heard a lot of repeats by now."]);
    else if (n === 101) await this.speakPeace(["I hope you're getting the reference this room is presenting.", "As well as the more obscure meta reference this conversation is presenting.", "This stuff has layers."]);
    else if (n === 102) await this.speakPeace(["I am very tempted to just stretch this out forever.", "It's technically easier than doing this.", "Just an option."]);
    else if (n === 108) await this.speakPeace(["But you have my respect for being this dedicated to the joke.", "So tell you what we're going to do, we're going to set a goal.", "250 is your final mission."]);
    else if (n === 204) await this.speakPeace(["Notice how there was no special message at 200?", "The slow automation of what used to be meaningful milestones?", "It's all part of the joke."]);
    else if (n === 250) await this.speakPeace(["Congratulations.", "By my very loose calculations you've now wasted a decent chunk of the round doing this.", "But you've seen this meme to its conclusion, and that's an experience in itself, right?"]);
    else if (n === 251) {
      await this.speakPeace(["Anyway, here.", "I can't give you anything that would impact the progression of the round.", "But you've earned this at least."]);
      const theRide = world.spawn("/obj/item/reagent_containers/food/drinks/trophy/silver_cup", user.getTurf());
      theRide.name = "Overextending The Joke: Second Place";
      theRide.desc = "There's a point where this needed to stop, and we've clearly passed it.";
    } else if (n === 252) await this.speakPeace(["You know what this means right?", "Of course it's not over!", "The question becomes now is it more impressive to solider on to an unknown finish, or to have to common sense to stop here?"]);
    else if (n === 666) await this.speakPeace(["The darkness in your heart won't be filled by simple platitudes.", "You won't stop now, you're in this to the end.", "Will you reach the finish line before the round ends?"]);
    else if (n === 1000) await this.speakPeace(["The ends exists somewhere beyond meaningful milestones.", "There will be no more messages until then.", "You disgust me."]);
    else if (n === 5643) {
      // SSmedals.UnlockMedal(MEDAL_TIMEWASTE): there is no medal hub
      const neverEnds = world.spawn("/obj/item/reagent_containers/food/drinks/trophy/gold_cup", user.getTurf());
      neverEnds.name = "Overextending The Joke: First Place";
      neverEnds.desc = "And so we are left alone with our regrets.";
    } else {
      // y += 2: the tile walks off north
      const T = world.turfAt(this.x, this.y + 2, this.z);
      if (T) this.forceMove(T);
    }
    this.speaking = false;
    this.timesSpokenTo++;
    return true;
  }

  /** SpeakPeace(): each line said three seconds apart */
  async speakPeace(statements: string[]) {
    for (let i = 0; i < statements.length; i++) {
      this.audibleMessage(`<span class='game say'><span class='name'>${e(this.name)}</span> ${this.verbSay}, "<span class='deadsay'>${statements[i]}</span>"</span>`);
      if (i !== statements.length - 1) await new Promise<void>((r) => this.addTimer(r, 30));
    }
  }

  override attackHand(user: Mob) {
    void this.interact(user);
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    void this.interact(user);
    return true;
  }
  override attackPaw(user: Mob) {
    void this.interact(user);
    return true;
  }
  override attackAI(user: Mob) {
    void this.interact(user);
    return true;
  }
  override attackSlime(user: Mob) {
    void this.interact(user);
    return true;
  }
  override attackAnimal(user: Mob) {
    void this.interact(user);
    return true;
  }
}

/** color2hex() of the rupee colours */
const RUPEE_HEX: Record<string, string> = { green: "#008000", blue: "#0000FF", red: "#FF0000", purple: "#800080" };

/** /obj/item/rupee: just coloured glass, which you pick up and put away whether you like it or not */
export class Rupee extends Item {
  override type = "/obj/item/rupee";

  override initialize() {
    super.initialize();
    const newcolor = RUPEE_HEX[pickWeight({ green: 10, blue: 5, red: 3, purple: 1 })!];
    this.addAtomColour(newcolor, ColourPriority.Fixed);
  }

  override crossed(M: Movable, oldLoc: Atom | null) {
    if (!(M instanceof Living)) return;
    const mob = M as unknown as Mob;
    if (mob.putInHands(this)) {
      if (this !== mob.getActiveHeld()) mob.swapHand();
      quickEquip(mob);
    }
    super.crossed(M, oldLoc);
  }

  override equipped(user: Mob, slot: string) {
    (this.loc?.getTurf() ?? null)?.playSound("sound/misc/server-ready.ogg", 50, true, -1);
    super.equipped(user, slot);
  }
}

// ---- pamphlet.dm ----

/** /obj/item/paper/pamphlet: we don't want the silly text overlay! */
export class Pamphlet extends Paper {
  override type = "/obj/item/paper/pamphlet";
  override updateIconState() {}
}

// ---- bluespaceartillery.dm ----

/** /obj/machinery/artillerycontrol: bombard any station area once it's charged */
export class ArtilleryControl extends Machinery {
  override type = "/obj/machinery/artillerycontrol";
  reload = 60;
  reloadCooldown = 60;
  explosiondev = 3;
  explosionmed = 6;
  explosionlight = 12;
  uiKind = "browse";
  uiSize: [number, number] = [400, 300];

  override process() {
    if (this.reload < this.reloadCooldown) this.reload++;
  }

  uiTitle() {
    return "scroll";
  }

  uiData() {
    let dat = "<B>Bluespace Artillery Control:</B><BR>";
    dat += "Locked on<BR>";
    dat += `<B>Charge progress: ${this.reload}/${this.reloadCooldown}:</B><BR>`;
    dat += `<a href='#' data-act='topic' data-p='${e(JSON.stringify({ fire: 1 }))}'>Open Fire</a><BR>`;
    dat += "Deployment of weapon authorized by <br>Nanotrasen Naval Command<br><br>Remember, friendly fire is grounds for termination of your contract and life.<HR>";
    return { html: dat };
  }

  uiAct(user: Mob, action: string) {
    if (action !== "topic") return false;
    void this.openFire(user);
    return true;
  }

  async openFire(user: Mob) {
    const locs = teleportLocs();
    const A = await prompts.choose(user, "Area to bombard", [...locs.keys()]);
    const thearea = A ? locs.get(A) : undefined;
    if (user.stat !== Stat.Conscious || user.restrained()) return;
    if (this.reload < this.reloadCooldown) return;
    if (user.contents.includes(this) || (inRange(user, this, 1) && this.loc?.isTurf()) || user instanceof Silicon) {
      priorityAnnounce("Bluespace artillery fire detected. Brace for impact.");
      messageAdminsHtml(`${adminLookupFlw(user)} has launched an artillery strike.`);
      // get_area_turfs(null) of a cancelled input finds nothing, and pick() of nothing explodes nowhere
      const L: Turf[] = thearea ? [...world.areas.values()].filter((a) => a.type === thearea.type).flatMap((a) => a.turfs) : [];
      const loc = L.length ? pick(L) : null;
      if (loc) explosion(loc, this.explosiondev, this.explosionmed, this.explosionlight);
      this.reload = 0;
    }
  }
}

// ---- corpse.dm ----

/** /obj/effect/mob_spawn/AICorpse: a corrupted AI, dead from the start */
export class AICorpse extends MobSpawn {
  override type = "/obj/effect/mob_spawn/AICorpse";
  override create() {
    if (this.loc?.contents.some((A) => A.isType("/mob/living/silicon/ai"))) return;
    const M = world.spawn<Silicon>("/mob/living/silicon/ai/spawned", this.loc);
    M.name = this.name;
    M.realName = this.name;
    // its PDA messenger off, so it doesn't show up on player PDAs
    if (M.aiPDA) M.aiPDA.toff = true;
    M.death();
    this.qdel();
  }
}

/** /obj/effect/mob_spawn/slime: a slime of the mapper's colour */
export class SlimeSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/slime";
  mobcolour = "grey";
  override equip(S: Living) {
    if (S instanceof Slime) S.colour = this.mobcolour;
  }
}

/** /obj/effect/mob_spawn/facehugger: a squashed facehugger */
export class FacehuggerSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/facehugger";
  override create() {
    const O = world.spawn<Item & { die(): void }>("/obj/item/clothing/mask/facehugger", this.loc);
    O.name = this.name;
    O.die();
    this.qdel();
  }
}

registerPostEquip("/datum/outfit/beachbum", (H, visualsOnly) => {
  if (visualsOnly) return;
  if (hasDNA(H)) getDNA(H).addMutation(STONER);
});

// ---- Academy.dm ----

/** /obj/structure/academy_wizard_spawner: summons an Academy Teacher whenever there's an intruder and no teacher */
export class AcademyWizardSpawner extends Structure {
  override type = "/obj/structure/academy_wizard_spawner";
  currentWizard: Living | null = null;
  nextCheck = 0;
  cooldown = 600;
  faction = "wizard";
  braindeadCheck = 0;
  broken = false;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    if (!this.broken) SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    if (this.nextCheck >= world.time) return;
    if (!this.currentWizard) {
      for (const p of world.players) {
        const L = p.mob;
        if (L instanceof Living && L.z === this.z && L.stat !== Stat.Dead && !L.faction.includes(this.faction)) {
          this.summonWizard();
          break;
        }
      }
    } else {
      if (this.currentWizard.stat === Stat.Dead) {
        this.currentWizard = null;
        this.summonWizard();
      }
      if (!this.currentWizard!.client) {
        if (!this.braindeadCheck) this.braindeadCheck = 1;
        else {
          this.braindeadCheck = 0;
          void this.giveControl();
        }
      }
    }
    this.nextCheck = world.time + this.cooldown;
  }

  async giveControl() {
    if (!this.currentWizard) return;
    const wizard = this.currentWizard;
    const candidates = await pollGhostCandidates("Do you want to play as Wizard Academy Defender?", SpecialRole.Wizard, SpecialRole.Wizard, 5);
    // pollCandidatesForMob(): nobody if the mob is gone
    if (wizard.destroyed || !candidates.length) return;
    const C = pick(candidates);
    messageAdminsHtml(`${adminLookupFlw(C.mob!)} was spawned as Wizard Academy Defender`);
    // on the off chance a braindead defender gets back in
    wizard.ghostize();
    C.setMob(wizard);
  }

  summonWizard() {
    const wizbody = world.spawn<Human>("/mob/living/carbon/human", this.loc);
    fullyReplaceCharacterName(wizbody, wizbody.realName, "Academy Teacher");
    const wizmind = mindInitialize(wizbody);
    wizmind.specialRole = "Academy Defender";
    wizmind.addAntagDatum(new AcademyTeacher());
    this.currentWizard = wizbody;
    void this.giveControl();
  }

  override deconstruct() {
    if (this.broken) return;
    this.broken = true;
    this.visibleMessage(`<span class='warning'>${e(this.name)} breaks down!</span>`);
    this.iconState = "forge_off";
    SSobj.processing.delete(this);
  }
}

/** /obj/structure/ladder/unbreakable/rune: wizards can't use them, which ghosts can */
export class RuneLadder extends Ladder {
  override type = "/obj/structure/ladder/unbreakable/rune";
  override updateIconState() {}
  override showFluffMessage(_up: boolean, user: Mob) {
    user.visibleMessage(`${e(user.name)} activates ${e(this.name)}.`, `<span class='notice'>You activate ${e(this.name)}.</span>`);
  }
  override use(user: Mob, isGhost = false) {
    if (isGhost || !(user.mind && wizards.has(user.mind))) return super.use(user, isGhost);
    return true;
  }
}

// ---- stationCollision.dm ----

/** The captain's safe code, made at round start */
const scSafecode = Array.from({ length: 5 }, () => String(rand(0, 9)));

/** /obj/effect/landmark/sc_bible_spawner: the Geometer's holy book, with a hint and a pen inside */
export class ScBibleSpawner extends Landmark {
  override type = "/obj/effect/landmark/sc_bible_spawner";
  override initialize() {
    super.initialize();
    const B = world.spawn<Item & { deityName?: string }>("/obj/item/storage/book/bible/booze", this.loc);
    B.name = "The Holy book of the Geometer";
    B.deityName = "Narsie";
    B.iconState = "melted";
    B.itemState = "melted";
    B.lefthandFile = "icons/mob/inhands/misc/books_lefthand";
    B.righthandFile = "icons/mob/inhands/misc/books_righthand";
    world.spawn("/obj/item/paper/fluff/awaymissions/stationcollision/safehint_paper_bible", B);
    world.spawn("/obj/item/pen", B);
    this.qdel();
  }
}

/** Each round has a 95% chance of being gone, so there's no pile of loaded weapons on the map */
function emptyOut(gun: BallisticGun) {
  const mag = gun.magazine;
  if (mag) for (const ammo of [...mag.storedAmmo]) if (prob(95)) mag.storedAmmo.splice(mag.storedAmmo.indexOf(ammo), 1);
}
/** /obj/item/gun/ballistic/automatic/c20r/sc_c20r: the Syndicate sub-machine guns */
export class ScC20r extends C20r {
  override initialize() {
    super.initialize();
    emptyOut(this);
  }
}
/** /obj/item/gun/ballistic/shotgun/sc_pump: the barman's shotgun */
export class ScPump extends Shotgun {
  override initialize() {
    super.initialize();
    emptyOut(this);
  }
}

const SC_PAPERS = "/obj/item/paper/fluff/awaymissions/stationcollision";
const SAFEHINTS: Record<string, () => string> = {
  [`${SC_PAPERS}/safehint_paper_prison`]: () => `<i>The ink is smudged, you can only make out a couple numbers:</i> '${scSafecode[0]}**${scSafecode[3]}*'`,
  [`${SC_PAPERS}/safehint_paper_hydro`]: () => `<i>Although the paper is shredded, you can clearly see the number:</i> '${scSafecode[1]}'`,
  [`${SC_PAPERS}/safehint_paper_bible`]: () => `<i>It would appear that the pen hidden with the paper had leaked ink over the paper.
			However you can make out the last three digits:</i>'${scSafecode[2]}${scSafecode[3]}${scSafecode[4]}'
			`,
};

/** The safe code hints, written as they're made */
export class SafehintPaper extends Paper {
  override initialize() {
    super.initialize();
    this.info = SAFEHINTS[this.type]?.() ?? this.info;
    this.updateIcon();
  }
}

/** /obj/item/storage/secure/safe/sc_ssafe: the captain's safe, with the prototype weaponry */
export class ScSafe extends SecureSafe {
  override type = "/obj/item/storage/secure/safe/sc_ssafe";
  override initialize() {
    super.initialize();
    this.lCode = scSafecode.join("");
    this.lSet = true;
    world.spawn("/obj/item/gun/energy/mindflayer", this);
    world.spawn("/obj/item/soulstone", this);
    world.spawn("/obj/item/clothing/suit/space/hardsuit/cult", this);
    world.spawn("/obj/item/stack/ore/diamond", this);
  }
}

/** /obj/singularity/narsie/mini: contained, she neither moves nor pulls */
export class MiniNarsie extends Narsie {
  override type = "/obj/singularity/narsie/mini";
  override moveSelf = 0;
  override gravPull = 0;
  /** no admin log or warnings about a singularity without containment */
  override adminSetup() {}
  override process(): unknown {
    this.eat();
    if (prob(25)) this.mezzer();
    return undefined;
  }
  override exAct() {}
}

registerType("/obj/effect/oneway", OneWay);
registerType("/obj/effect/wind", Wind);
registerType("/obj/effect/path_blocker", PathBlocker);
registerType("/obj/structure/speaking_tile", SpeakingTile);
registerType("/obj/item/rupee", Rupee);
registerType("/obj/item/paper/pamphlet", Pamphlet);
registerType("/obj/machinery/artillerycontrol", ArtilleryControl);
registerType("/obj/effect/mob_spawn/AICorpse", AICorpse);
registerType("/obj/effect/mob_spawn/slime", SlimeSpawn);
registerType("/obj/effect/mob_spawn/facehugger", FacehuggerSpawn);
registerType("/obj/structure/academy_wizard_spawner", AcademyWizardSpawner);
registerType("/obj/structure/ladder/unbreakable/rune", RuneLadder);
registerType("/obj/effect/landmark/sc_bible_spawner", ScBibleSpawner);
registerType("/obj/item/gun/ballistic/automatic/c20r/sc_c20r", ScC20r);
registerType("/obj/item/gun/ballistic/shotgun/sc_pump", ScPump);
for (const t of Object.keys(SAFEHINTS)) registerType(t, SafehintPaper);
registerType("/obj/item/storage/secure/safe/sc_ssafe", ScSafe);
registerType("/obj/singularity/narsie/mini", MiniNarsie);

// The wizard's spellbook (modules/antagonists/wizard/equipment/spellbook.dm). Ten points buy spells (learning one
// again improves it: Efficient, Quickened, Free, then Instant, each cutting the cooldown towards its minimum),
// artefacts and rituals. Spells can be refunded at the wizard's lair. The book binds to its first reader; feeding
// it an unused apprenticeship contract or demon bottle gives the points back.
import { world } from "../../engine/world";
import { escapeHtml as e, TESLA_IGNORE_1 } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { registerUI } from "../ui";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { type Spell, createSpell, spellsOf, mindAddSpell } from "../spells/spell";
import { rightAndWrong, curseOfMadness, summonEvents } from "./wizard";
import { Apprentice } from "./wizard";
import { gameOptions } from "../gamemodes/game_options";
import { SSblackbox, FeedbackType } from "../blackbox";

const SPELL = "/obj/effect/proc_holder/spell";

/** /datum/spellbook_entry */
export class SpellbookEntry {
  name = "Entry Name";
  spellType: string | null = null;
  desc = "";
  category = "Offensive";
  cost = 2;
  refundable = true;
  /** -1 for infinite */
  surplus = -1;
  /** The spell itself, as a book is only ever used by one person */
  S: Spell | null = null;
  buyWord = "Learn";
  /** How many more times it can be bought from this book; null for no limit */
  limit: number | null = null;
  /** Spells it can't be had together with */
  noCoexistance: string[] = [];

  /** IsAvailible(): config and game mode restrictions */
  isAvailable() {
    return true;
  }
  private spell(): Spell {
    if (!this.S || this.S.destroyed) this.S = createSpell(this.spellType!);
    return this.S;
  }
  /** CanBuy() */
  canBuy(user: Human, book: Spellbook) {
    if (book.uses < this.cost || this.limit === 0) return false;
    for (const S of spellsOf(user).mind) if (this.noCoexistance.some((t) => S.isType(t))) return false;
    return true;
  }
  /** Buy(): learn it, or improve it if it's already known */
  buy(user: Human, _book: Spellbook): boolean | Promise<boolean> {
    const S = this.spell();
    const initialName = S.name;
    for (const aspell of spellsOf(user).mind) {
      const fresh = createSpell(aspell.type);
      const aspellInitialName = fresh.name;
      fresh.qdel();
      if (initialName !== aspellInitialName) continue;
      if (aspell.spellLevel >= aspell.levelMax) {
        user.toChat("<span class='warning'>This spell cannot be improved further!</span>");
        return false;
      }
      const initialChargeMax = createSpell(aspell.type);
      const baseMax = initialChargeMax.chargeMax;
      initialChargeMax.qdel();
      aspell.name = aspellInitialName;
      aspell.spellLevel++;
      aspell.chargeMax = Math.floor(baseMax - (aspell.spellLevel * (baseMax - aspell.cooldownMin)) / aspell.levelMax);
      if (aspell.chargeMax < aspell.chargeCounter) aspell.chargeCounter = aspell.chargeMax;
      switch (aspell.spellLevel) {
        case 1:
          user.toChat(`<span class='notice'>You have improved ${e(aspell.name)} into Efficient ${e(aspell.name)}.</span>`);
          aspell.name = `Efficient ${aspell.name}`;
          break;
        case 2:
          user.toChat(`<span class='notice'>You have further improved ${e(aspell.name)} into Quickened ${e(aspell.name)}.</span>`);
          aspell.name = `Quickened ${aspell.name}`;
          break;
        case 3:
          user.toChat(`<span class='notice'>You have further improved ${e(aspell.name)} into Free ${e(aspell.name)}.</span>`);
          aspell.name = `Free ${aspell.name}`;
          break;
        case 4:
          user.toChat(`<span class='notice'>You have further improved ${e(aspell.name)} into Instant ${e(aspell.name)}.</span>`);
          aspell.name = `Instant ${aspell.name}`;
          break;
      }
      aspell.updateButtonIcon();
      if (aspell.spellLevel >= aspell.levelMax) user.toChat("<span class='warning'>This spell cannot be strengthened any further!</span>");
      SSblackbox.recordFeedback(FeedbackType.NestedTally, "wizard_spell_improved", 1, [this.name, String(aspell.spellLevel)]);
      return true;
    }
    // Not known yet: learn it
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    mindAddSpell(user, S);
    this.S = null;
    user.toChat(`<span class='notice'>You have learned ${e(S.name)}.</span>`);
    return true;
  }
  /** CanRefund() */
  canRefund(user: Human, _book: Spellbook) {
    if (!this.refundable || !this.spellType) return false;
    const name = this.spell().name;
    return spellsOf(user).mind.some((aspell) => {
      const fresh = createSpell(aspell.type);
      const same = fresh.name === name;
      fresh.qdel();
      return same;
    });
  }
  /** Refund(): the points back, at the lair only. -1 for failure */
  refund(user: Human, _book: Spellbook): number {
    const A = user.getTurf()?.area;
    if (!A?.isType("/area/wizard_station")) {
      user.toChat("<span class='warning'>You can only refund spells at the wizard lair!</span>");
      return -1;
    }
    const name = this.spell().name;
    const L = spellsOf(user).mind;
    for (const aspell of [...L]) {
      const fresh = createSpell(aspell.type);
      const same = fresh.name === name;
      fresh.qdel();
      if (!same) continue;
      const spellLevels = aspell.spellLevel;
      L.splice(L.indexOf(aspell), 1);
      aspell.qdel();
      return this.cost * (spellLevels + 1);
    }
    return -1;
  }
  /** GetInfo() */
  getInfo(): string {
    const S = this.spell();
    let dat = `<b>${e(S.name)}</b>`;
    if (S.chargeType === "recharge") dat += ` Cooldown:${S.chargeMax / 1000}`;
    dat += ` Cost:${this.cost}<br>`;
    dat += `<i>${e(S.desc)}${e(this.desc)}</i><br>`;
    dat += `${S.clothesReq ? "Requires wizard garb." : "Can be cast without wizard garb."}<br>`;
    return dat;
  }
}

const spell = (name: string, path: string, opts: Partial<SpellbookEntry> = {}) => Object.assign(new SpellbookEntry(), { name, spellType: `${SPELL}/${path}` }, opts);

/** /datum/spellbook_entry/item: an artefact, summoned at your feet */
export class ItemEntry extends SpellbookEntry {
  override refundable = false;
  override buyWord = "Summon";
  itemPath = "";
  onBuy: ((user: Human) => void) | null = null;
  override buy(user: Human) {
    world.spawn(this.itemPath, user.getTurf());
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    this.onBuy?.(user);
    return true;
  }
  override canRefund() {
    return false;
  }
  override getInfo() {
    let dat = `<b>${e(this.name)}</b> Cost:${this.cost}<br><i>${e(this.desc)}</i><br>`;
    if (this.surplus >= 0) dat += `${this.surplus} left.<br>`;
    return dat;
  }
}
const item = (name: string, desc: string, itemPath: string, opts: Partial<ItemEntry> = {}) => Object.assign(new ItemEntry(), { name, desc, itemPath, category: "Offensive" }, opts);

/** /datum/spellbook_entry/summon: a ritual, cast once */
export class SummonEntry extends SpellbookEntry {
  override category = "Rituals";
  override refundable = false;
  override buyWord = "Cast";
  active = false;
  override canBuy(user: Human, book: Spellbook) {
    return super.canBuy(user, book) && !this.active;
  }
  override canRefund() {
    return false;
  }
  override getInfo() {
    let dat = `<b>${e(this.name)}</b>`;
    dat += this.cost > 0 ? ` Cost:${this.cost}<br>` : " No Cost<br>";
    dat += `<i>${e(this.desc)}</i><br>`;
    if (this.active) dat += "<b>Already cast!</b><br>";
    return dat;
  }
}
class SummonGhosts extends SummonEntry {
  override name = "Summon Ghosts";
  override desc = "Spook the crew out by making them see dead people. Be warned, ghosts are capricious and occasionally vindicative, and some will use their incredibly minor abilities to frustrate you.";
  override cost = 0;
  override buy(user: Human) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    world.events.emit("summonGhosts");
    this.active = true;
    user.toChat("<span class='notice'>You have cast summon ghosts!</span>");
    world.playSound(user.getTurf()!, "sound/effects/ghost2.ogg", 50, true);
    return true;
  }
}
class SummonGuns extends SummonEntry {
  override name = "Summon Guns";
  override desc = "Nothing could possibly go wrong with arming a crew of lunatics just itching for an excuse to kill you. There is a good chance that they will shoot each other first.";
  override buy(user: Human) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    rightAndWrong("guns", user, 10);
    this.active = true;
    world.playSound(user.getTurf()!, "sound/magic/castsummon.ogg", 50, true);
    user.toChat("<span class='notice'>You have cast summon guns!</span>");
    return true;
  }
}
class SummonMagic extends SummonEntry {
  override name = "Summon Magic";
  override desc = "Share the wonders of magic with the crew and show them why they aren't to be trusted with it at the same time.";
  override buy(user: Human) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    rightAndWrong("magic", user, 10);
    this.active = true;
    world.playSound(user.getTurf()!, "sound/magic/castsummon.ogg", 50, true);
    user.toChat("<span class='notice'>You have cast summon magic!</span>");
    return true;
  }
}
class SummonEvents extends SummonEntry {
  override name = "Summon Events";
  override desc = "Give Murphy's law a little push and replace all events with special wizard ones that will confound and confuse everyone. Multiple castings increase the rate of these events.";
  times = 0;
  override isAvailable() {
    return !gameOptions.noSummonEvents;
  }
  override buy(user: Human) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    summonEvents();
    this.times++;
    world.playSound(user.getTurf()!, "sound/magic/castsummon.ogg", 50, true);
    user.toChat("<span class='notice'>You have cast summon events.</span>");
    return true;
  }
  override getInfo() {
    let dat = super.getInfo();
    if (this.times > 0) dat += `You cast it ${this.times} times.<br>`;
    return dat;
  }
}
class CurseOfMadnessEntry extends SummonEntry {
  override name = "Curse of Madness";
  override desc = "Curses the station, warping the minds of everyone inside, causing lasting traumas. Warning: this spell can affect you if not cast from a safe distance.";
  override cost = 4;
  override async buy(user: Human) {
    SSblackbox.recordFeedback(FeedbackType.Tally, "wizard_spell_learned", 1, this.name);
    this.active = true;
    const message = (await prompts.text(user, "Whispers of Madness", "Whisper a secret truth to drive your victims to madness.", 1024))?.replace(/[<>]/g, "").trim();
    if (!message) return false;
    curseOfMadness(user, message);
    user.toChat("<span class='notice'>You have cast the curse of insanity!</span>");
    user.playSound("sound/magic/mandswap.ogg", 50, true);
    return true;
  }
}

/** subtypesof(/datum/spellbook_entry) - item - summon, in the original's order */
function allEntries(): SpellbookEntry[] {
  return [
    spell("Fireball", "aimed/fireball"),
    spell("Spell Cards", "aimed/spell_cards"),
    spell("Rod Form", "targeted/rod_form"),
    spell("Magic Missile", "targeted/projectile/magic_missile", { category: "Defensive" }),
    spell("Disintegrate", "targeted/touch/disintegrate"),
    spell("Disable Tech", "targeted/emplosion/disable_tech", { category: "Defensive", cost: 1 }),
    spell("Repulse", "aoe_turf/repulse", { category: "Defensive" }),
    spell("Lightning bolt!  Lightning bolt!", "targeted/conjure_item/spellpacket", { category: "Defensive" }),
    spell("Time Stop", "aoe_turf/conjure/timestop", { category: "Defensive" }),
    spell("Smoke", "targeted/smoke", { category: "Defensive", cost: 1 }),
    spell("Blind", "targeted/trigger/blind", { cost: 1 }),
    spell("Mindswap", "targeted/mind_transfer", { category: "Mobility" }),
    spell("Force Wall", "targeted/forcewall", { category: "Defensive", cost: 1 }),
    spell("Blink", "targeted/turf_teleport/blink", { category: "Mobility" }),
    spell("Teleport", "targeted/area_teleport/teleport", { category: "Mobility" }),
    spell("Mutate", "targeted/genetic/mutate"),
    spell("Ethereal Jaunt", "targeted/ethereal_jaunt", { category: "Mobility" }),
    spell("Knock", "aoe_turf/knock", { category: "Mobility", cost: 1 }),
    spell("Flesh to Stone", "targeted/touch/flesh_to_stone"),
    spell("Summon Item", "targeted/summonitem", { category: "Assistance", cost: 1 }),
    spell("Bind Soul", "targeted/lichdom", { category: "Defensive" }),
    spell("Tesla Blast", "targeted/tesla"),
    Object.assign(spell("Lightning Bolt", "aimed/lightningbolt", { cost: 3 }), {
      // The caster is immune to their own lightning (TESLA_IGNORE_1)
      buy(this: SpellbookEntry, user: Human, book: Spellbook) {
        const r = SpellbookEntry.prototype.buy.call(this, user, book);
        user.flags1 |= TESLA_IGNORE_1;
        return r;
      },
    }),
    spell("Lesser Summon Guns", "targeted/infinite_guns/gun", { cost: 3, noCoexistance: [`${SPELL}/targeted/infinite_guns/arcane_barrage`] }),
    spell("Arcane Barrage", "targeted/infinite_guns/arcane_barrage", { cost: 3, noCoexistance: [`${SPELL}/targeted/infinite_guns/gun`] }),
    spell("Barnyard Curse", "targeted/barnyardcurse"),
    spell("Charge", "targeted/charge", { category: "Assistance", cost: 1 }),
    spell("Wild Shapeshift", "targeted/shapeshift", { category: "Assistance", cost: 1 }),
    spell("Soul Tap", "self/tap", { category: "Assistance", cost: 3 }),
    spell("Spacetime Distortion", "spacetime_dist", { category: "Defensive", cost: 1 }),
    spell("The Traps!", "aoe_turf/conjure/the_traps", { category: "Defensive", cost: 1 }),
    item("Staff of Change", "An artefact that spits bolts of coruscating energy which cause the target's very form to reshape itself.", "/obj/item/gun/magic/staff/change"),
    item("Staff of Animation", "An arcane staff capable of shooting bolts of eldritch energy which cause inanimate objects to come to life. This magic doesn't affect machines.", "/obj/item/gun/magic/staff/animate", { category: "Assistance" }),
    item("Staff of Chaos", "A caprious tool that can fire all sorts of magic without any rhyme or reason. Using it on people you care about is not recommended.", "/obj/item/gun/magic/staff/chaos"),
    item("Spellblade", "A sword capable of firing blasts of energy which rip targets limb from limb.", "/obj/item/gun/magic/staff/spellblade"),
    item("Staff of Door Creation", "A particular staff that can mold solid walls into ornate doors. Useful for getting around in the absence of other transportation. Does not work on glass.", "/obj/item/gun/magic/staff/door", { cost: 1, category: "Mobility" }),
    item("Staff of Healing", "An altruistic staff that can heal the lame and raise the dead.", "/obj/item/gun/magic/staff/healing", { cost: 1, category: "Defensive" }),
    item("Staff of the Locker", "A staff that shoots lockers. It eats anyone it hits on its way, leaving a welded locker with your victims behind.", "/obj/item/gun/magic/staff/locker", { category: "Defensive" }),
    item("Scrying Orb", "An incandescent orb of crackling energy. Using it will allow you to release your ghost while alive, allowing you to spy upon the station and talk to the deceased. In addition, buying it will permanently grant you X-ray vision.", "/obj/item/scrying", { category: "Defensive" }),
    item("Six Soul Stone Shards and the spell Artificer", "Soul Stone Shards are ancient tools capable of capturing and harnessing the spirits of the dead and dying. The spell Artificer allows you to create arcane machines for the captured souls to pilot.", "/obj/item/storage/belt/soulstone/full", { category: "Assistance", onBuy: (u) => mindAddSpell(u, createSpell(`${SPELL}/aoe_turf/conjure/construct`)) }),
    item("A Necromantic Stone", "A Necromantic stone is able to resurrect three dead individuals as skeletal thralls for you to command.", "/obj/item/necromantic_stone", { category: "Assistance" }),
    item("Wand Assortment", "A collection of wands that allow for a wide variety of utility. Wands have a limited number of charges, so be conservative with their use. Comes in a handy belt.", "/obj/item/storage/belt/wands/full", { category: "Defensive" }),
    item("Mastercrafted Armor Set", "An artefact suit of armor that allows you to cast spells while providing more protection against attacks and the void of space.", "/obj/item/clothing/suit/space/hardsuit/wizard", {
      category: "Defensive",
      // In case they've lost their sandals, and to complete the outfit
      onBuy: (u) => {
        world.spawn("/obj/item/clothing/shoes/sandal/magic", u.getTurf());
        world.spawn("/obj/item/clothing/gloves/color/purple", u.getTurf());
      },
    }),
    item("Contract of Apprenticeship", "A magical contract binding an apprentice wizard to your service, using it will summon them to your side.", "/obj/item/antag_spawner/contract", { category: "Assistance" }),
    item("Guardian Deck", "A deck of guardian tarot cards, capable of binding a personal guardian to your body. There are multiple types of guardian available, but all of them will transfer some amount of damage to you. It would be wise to avoid buying these with anything capable of causing you to swap bodies with others.", "/obj/item/guardiancreator/choose/wizard", { category: "Assistance", onBuy: (u) => void world.spawn("/obj/item/paper/guides/antag/guardian/wizard", u.getTurf()) }),
    item("Bottle of Blood", "A bottle of magically infused blood, the smell of which will attract extradimensional beings when broken. Be careful though, the kinds of creatures summoned by blood magic are indiscriminate in their killing, and you yourself may become a victim.", "/obj/item/antag_spawner/slaughter_demon", { limit: 3, category: "Assistance" }),
    item("Bottle of Tickles", "A bottle of magically infused fun, the smell of which will attract adorable extradimensional beings when broken. These beings are similar to slaughter demons, but they do not permamently kill their victims, instead putting them in an extradimensional hugspace, to be released on the demon's death. Chaotic, but not ultimately damaging. The crew's reaction to the other hand could be very destructive.", "/obj/item/antag_spawner/slaughter_demon/laughter", { cost: 1, limit: 3, category: "Assistance" }),
    item("Mjolnir", "A mighty hammer on loan from Thor, God of Thunder. It crackles with barely contained power.", "/obj/item/twohanded/mjollnir"),
    item("Singularity Hammer", "A hammer that creates an intensely powerful field of gravity where it strikes, pulling everything nearby to the point of impact.", "/obj/item/twohanded/singularityhammer"),
    item("Battlemage Armour", "An ensorceled suit of armour, protected by a powerful shield. The shield can completely negate sixteen attacks before being permanently depleted.", "/obj/item/clothing/suit/space/hardsuit/shielded/wizard", { limit: 1, category: "Defensive" }),
    item("Battlemage Armour Charges", "A powerful defensive rune, it will grant eight additional charges to a suit of battlemage armour.", "/obj/item/wizard_armour_charge", { category: "Defensive", cost: 1 }),
    item("Warp Whistle", "A strange whistle that will transport you to a distant safe place on the station. There is a window of vulnerability at the beginning of every use.", "/obj/item/warpwhistle", { category: "Mobility", cost: 1 }),
    new SummonGhosts(),
    new SummonGuns(),
    new SummonMagic(),
    new SummonEvents(),
    new CurseOfMadnessEntry(),
  ];
}

/** /obj/item/spellbook */
export class Spellbook extends Item {
  override type = "/obj/item/spellbook";
  uses = 10;
  temp: string | null = null;
  tab: string | null = null;
  owner: Mob | null = null;
  entries: SpellbookEntry[] = [];
  categories: string[] = [];

  override initialize() {
    super.initialize();
    this.prepareSpells();
  }
  override examine(user: Mob): string[] {
    const out = super.examine(user);
    out.push(this.owner ? `There is a small signature on the front cover: "${e(this.owner.name)}".` : "It appears to have no author.");
    return out;
  }
  /** prepare_spells() */
  prepareSpells() {
    for (const E of allEntries()) {
      if (E.spellType && !createSpellSafe(E.spellType)) continue;
      if (E instanceof ItemEntry && !typeExists(E.itemPath)) continue;
      if (!E.isAvailable()) continue;
      this.entries.push(E);
      if (!this.categories.includes(E.category)) this.categories.push(E.category);
    }
    this.tab = this.categories[0] ?? null;
  }
  override attackBy(O: Item, user: Mob) {
    if (O.isType("/obj/item/antag_spawner/contract")) {
      if ((O as Item & { used?: boolean }).used) user.toChat("<span class='warning'>The contract has been used, you can't get your points back now!</span>");
      else {
        user.toChat("<span class='notice'>You feed the contract back into the spellbook, refunding your points.</span>");
        this.uses += 2;
        for (const CT of this.entries) if (CT instanceof ItemEntry && CT.itemPath === "/obj/item/antag_spawner/contract" && CT.limit !== null) CT.limit++;
        O.qdel();
      }
      return true;
    }
    if (O.isType("/obj/item/antag_spawner/slaughter_demon")) {
      user.toChat("<span class='notice'>On second thought, maybe summoning a demon is a bad idea. You refund your points.</span>");
      const laughter = O.isType("/obj/item/antag_spawner/slaughter_demon/laughter");
      this.uses += laughter ? 1 : 2;
      const path = laughter ? "/obj/item/antag_spawner/slaughter_demon/laughter" : "/obj/item/antag_spawner/slaughter_demon";
      for (const E of this.entries) if (E instanceof ItemEntry && E.itemPath === path && E.limit !== null) E.limit++;
      O.qdel();
      return true;
    }
    return super.attackBy(O, user);
  }
  /** GetCategoryHeader() */
  categoryHeader(category: string) {
    const items = "Items are not bound to you and can be stolen. Additionally they cannot typically be returned once purchased.<BR>For spells: the number after the spell name is the cooldown time.<BR>You can reduce this number by spending more points on the spell.<BR>";
    switch (category) {
      case "Offensive":
        return `Spells and items geared towards debilitating and destroying.<BR><BR>${items}`;
      case "Defensive":
        return `Spells and items geared towards improving your survivability or reducing foes' ability to attack.<BR><BR>${items}`;
      case "Mobility":
        return `Spells and items geared towards improving your ability to move. It is a good idea to take at least one.<BR><BR>${items}`;
      case "Assistance":
        return `Spells and items geared towards bringing in outside forces to aid you or improving upon your other items and abilities.<BR><BR>${items}`;
      case "Challenges":
        return "The Wizard Federation typically has hard limits on the potency and number of spells brought to the station based on risk.<BR>Arming the station against you will increases the risk, but will grant you one more charge for your spellbook.<BR>";
      case "Rituals":
        return "These powerful spells change the very fabric of reality. Not always in your favour.<BR>";
    }
    return "";
  }
  private link(params: Record<string, unknown>, label: string, cls = "") {
    return `<a href='#'${cls ? ` class='${cls}'` : ""} data-act='spellbook' data-p='${e(JSON.stringify({ book: this.id, ...params }))}'>${label}</a>`;
  }
  /** attack_self(): bind it, then open it */
  override attackSelf(user: Mob) {
    if (!this.owner) {
      user.toChat("<span class='notice'>You bind the spellbook to yourself.</span>");
      this.owner = user;
      return;
    }
    if (user !== this.owner) return void user.toChat(`<span class='warning'>The ${e(this.name)} does not recognize you as its owner and refuses to open!</span>`);
    if (!(user instanceof Human)) return;
    let dat = "<ul id=\"tabs\">";
    const catDat = new Map<string, string>();
    for (const category of this.categories) {
      catDat.set(category, "<hr>");
      dat += `<li>${this.link({ page: category }, e(category), this.tab === category ? "selected" : "")}</li>`;
    }
    dat += `<li><a><b>Points remaining : ${this.uses}</b></a></li></ul>`;
    this.entries.forEach((E, i) => {
      let info = E.getInfo();
      info += E.canBuy(user, this) ? `${this.link({ buy: i + 1 }, E.buyWord)}<br>` : `<span>Can't ${E.buyWord}</span><br>`;
      if (E.canRefund(user, this)) info += `${this.link({ refund: i + 1 }, "Refund")}<br>`;
      info += "<hr>";
      if (catDat.has(E.category)) catDat.set(E.category, catDat.get(E.category)! + info);
    });
    for (const category of this.categories) {
      dat += `<div class="${this.tab === category ? "tabContent" : "tabContent hide"}" style="${this.tab === category ? "" : "display:none"}" id="${e(category)}">`;
      dat += this.categoryHeader(category);
      dat += catDat.get(category) ?? "";
      dat += "</div>";
    }
    if (this.temp) dat = `${e(this.temp)}<hr>${dat}`;
    user.client?.openWindow({ id: "spellbook", kind: "browse", title: "Spellbook", width: 700, height: 500, data: { html: dat } });
  }
  /** Topic() */
  async topic(H: Mob, params: Record<string, unknown>) {
    if (!(H instanceof Human) || H.stat || H.incapacitated()) return;
    if (H.mind?.hasAntagDatum(Apprentice)) {
      this.temp = "If you got caught sneaking a peek from your teacher's spellbook, you'd likely be expelled from the Wizard Academy. Better not.";
      return;
    }
    if (this.loc === H || (H.adjacent(this) && this.loc?.isTurf())) {
      if (params.buy) {
        const E = this.entries[Number(params.buy) - 1];
        if (E && E.canBuy(H, this)) {
          if (await E.buy(H, this)) {
            if (E.limit) E.limit--;
            this.uses -= E.cost;
            log(LogCategory.Game, `${H.userkey} bought ${E.name} from their spellbook`);
          }
        }
      } else if (params.refund) {
        const E = this.entries[Number(params.refund) - 1];
        if (E?.refundable) {
          const result = E.refund(H, this);
          if (result > 0) {
            if (E.limit !== null) E.limit += result;
            this.uses += result;
          }
        }
      } else if (params.page) this.tab = String(params.page);
    }
    this.attackSelf(H);
  }
}
function createSpellSafe(path: string) {
  try {
    const S = createSpell(path);
    S.qdel();
    return true;
  } catch {
    return false;
  }
}

registerUI("spellbook", (p, _action, params) => {
  const B = world.get(Number(params.book));
  if (!(B instanceof Spellbook) || !p.mob) return;
  void B.topic(p.mob, params);
});
registerType("/obj/item/spellbook", Spellbook);

void Stat;

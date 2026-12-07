// Wizard events. Ported from modules/events/wizard: once a wizard casts Summon Events, these replace the station's
// ordinary random events. Ghosts become visible or learn to possess, everyone's species gets swapped, pets multiply,
// people swap places, names or minds, everyone becomes briefly invincible, cursed clothing appears on everyone, robes
// stop being needed and spells improve, the greentext appears, magicarp arrive, the crew gets guns or magic, a curse
// of madness strikes, the dead burst into spores, an imposter wizard appears and every item gets RPG stats
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import type { Mob } from "../../engine/mob";
import { NODROP } from "../../engine/mob";
import { DROPDEL, Item } from "../../engine/item";
import { ColourPriority } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Human, speciesPath } from "../mobs/human";
import { allSpecies } from "../mobs/species";
import { HostileAnimal, SimpleAnimal } from "../mobs/simple";
import { Observer } from "../mobs/observer";
import { Carp } from "../mobs/animals/hostiles";
import { registerEvent, SSevents } from "./events";
import { RoundEvent } from "./round_event";
import { rightAndWrong, curseOfMadness, Imposter, isWizard, Wizard } from "../antag/wizard";
import { AntagDatum, registerAntag } from "../antag/antag";
import { CustomObjective } from "../antag/objective";
import { spellsOf, createSpell } from "../spells/spell";
import { dnaOf, applyDna } from "../antag/changeling";
import { getDNA } from "../genetics/dna";
import { applyFantasy } from "../items/fantasy";
import { Storage } from "../items/storage";
import { SmokeSpread } from "../effects/smoke";
import { pollGhostCandidates } from "../ghost_poll";
import { registerUI } from "../ui";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { doTeleport, TELEPORT_CHANNEL_MAGIC } from "../effects/teleport";
import { isCentcomLevel, isStationLevel } from "../levels";
import { priorityAnnounce } from "../announce";
import { stationName } from "../station_name";
import { SSobj } from "../../controllers/subsystems";
import { jsonStrings } from "../strings";
import { SpecialRole } from "../antag/roles";
import { pick, prob, rand, shuffle } from "../util";
import { mindOf } from "../mind";
import { MindTransfer } from "../spells/wizard_spells";

/** RACE_SWAP: species the race swap event can pick */
const RACE_SWAP = 1 << 3;
/** Living humans (GLOB.alive_mob_list) */
const living = () => [...world.mobs].filter((m): m is Human => m instanceof Human && m.stat !== Stat.Dead);
/** A puff of smoke where every living human stands, to hide the trick */
function smokeEveryone() {
  for (const H of living()) new SmokeSpread().setUp(0, H.loc).start();
}

/** set_observer_default_invisibility(0): the dead walk among the living */
let ghostsVisible = false;
function revealGhosts(msg: string) {
  ghostsVisible = true;
  for (const m of world.mobs) {
    if (!(m instanceof Observer)) continue;
    m.invisibility = 0;
    m.toChat(msg);
  }
}
world.events.on("ghostCreated", (g: Observer) => {
  if (ghostsVisible) g.invisibility = 0;
});
world.events.on("roundStart", () => (ghostsVisible = false));
world.events.on("summonGhosts", () => revealGhosts("<span class='warning'>You suddenly feel extremely obvious...</span>"));
world.events.on("summonEvents", () => SSevents.summonEvents());

// ---- ghosts ----
/** The spook is real */
class WizGhost extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/ghost";
  override start() {
    revealGhosts("<span class='warning'>You suddenly feel extremely obvious...</span>");
  }
}
registerEvent({ id: "wiz_ghost", name: "G-G-G-Ghosts!", path: "/datum/round_event_control/wizard/ghost", fallbackWeight: 3, wizard: true, event: WizGhost });

class WizPossession extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/possession";
  override start() {
    for (const p of world.players) {
      const G = p.mob;
      if (!(G instanceof Observer)) continue;
      grantGhostPowers(G);
      G.toChat("You suddenly feel a welling of new spooky powers...");
    }
  }
}
registerEvent({ id: "wiz_possession", name: "Possessing G-G-G-Ghosts!", path: "/datum/round_event_control/wizard/possession", fallbackWeight: 2, wizard: true, event: WizPossession });

// ---- race swap ----
/** Lizard Wizard? Lizard Wizard. */
class WizRace extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/race";
  override start() {
    const allSpeciesIds = allSpecies().filter((S) => {
      const p = speciesPath(S.id);
      return !!p && Number(resolvedVars(p).changesourceFlags ?? 0) & RACE_SWAP;
    }).map((S) => S.id);
    if (!allSpeciesIds.length) return;
    let newSpecies = pick(allSpeciesIds);
    const allTheSame = prob(50);
    // Yes, even the dead
    for (const H of world.mobs) {
      if (!(H instanceof Human)) continue;
      H.setSpecies(newSpecies);
      const dna = getDNA(H);
      dna.uniqueEnzymes = dna.generateUniqueEnzymes();
      H.toChat("<span class='notice'>You feel somehow... different?</span>");
      if (!allTheSame) newSpecies = pick(allSpeciesIds);
    }
  }
}
registerEvent({ id: "wiz_race", name: "Race Swap", path: "/datum/round_event_control/wizard/race", fallbackWeight: 2, wizard: true, event: WizRace });

// ---- petsplosion ----
/** The animals the petsplosion copies: living, not hostile, on the station */
const petsplosionTargets = () => [...world.mobs].filter((F): F is SimpleAnimal => F instanceof SimpleAnimal && !(F instanceof HostileAnimal) && F.stat !== Stat.Dead && isStationLevel(F.z));
/** The horror */
class WizPetsplosion extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/petsplosion";
  countdown = 0;
  mobsDuped = 0;
  override tick() {
    // 0 seconds: 2 animals, 30 seconds: 4 animals, 1 minute: 8 animals
    if (this.activeFor < 30 * this.countdown) return;
    this.countdown += 1;
    // If you cull the herd before the next replication, things will be easier for you
    for (const F of petsplosionTargets()) {
      world.spawn(F.type, F.loc);
      this.mobsDuped++;
      if (this.mobsDuped > 400) this.kill();
    }
  }
}
registerEvent({
  id: "wiz_petsplosion", name: "Petsplosion", path: "/datum/round_event_control/wizard/petsplosion", fallbackWeight: 2, wizard: true, event: WizPetsplosion,
  // Exponential growth is nothing to sneeze at
  preRun: () => {
    const mobsToDupe = petsplosionTargets().length;
    return mobsToDupe > 0 && mobsToDupe <= 100;
  },
});

// ---- shuffles ----
/** Somewhere an AI is crying */
class WizShuffleLoc extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/shuffleloc";
  override start() {
    const moblocs: Atom[] = [];
    const mobs: Human[] = [];
    for (const H of living()) {
      // Let's not try to strand people in space or stuck in the wizard's den
      if (!isStationLevel(H.z) || !H.loc) continue;
      moblocs.push(H.loc);
      mobs.push(H);
    }
    if (!mobs.length) return;
    shuffle(moblocs);
    shuffle(mobs);
    for (const H of mobs) {
      // Locs aren't always unique, so this may come into play
      const dest = moblocs.pop();
      if (!dest) break;
      doTeleport(H, dest, { channel: TELEPORT_CHANNEL_MAGIC });
    }
    smokeEveryone();
  }
}
registerEvent({ id: "wiz_shuffleloc", name: "Change Places!", path: "/datum/round_event_control/wizard/shuffleloc", fallbackWeight: 2, wizard: true, event: WizShuffleLoc });

/** Face/off joke */
class WizShuffleNames extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/shufflenames";
  override start() {
    const mobs = living();
    if (!mobs.length) return;
    const mobnames = shuffle(mobs.map((H) => H.realName));
    shuffle(mobs);
    for (const H of mobs) {
      const name = mobnames.pop();
      if (!name) break;
      H.realName = name;
      H.name = name;
    }
    smokeEveryone();
  }
}
registerEvent({ id: "wiz_shufflenames", name: "Change Faces!", path: "/datum/round_event_control/wizard/shufflenames", fallbackWeight: 4, wizard: true, event: WizShuffleNames });

/** Basically mass ranged mindswap */
class WizShuffleMinds extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/shuffleminds";
  override start() {
    // The wizards are spared on this one
    const mobs = living().filter((H) => !H.stat && H.mind && !isWizard(H));
    if (!mobs.length) return;
    shuffle(mobs);
    const swapper = new MindTransfer();
    while (mobs.length > 1) {
      const H = pick(mobs);
      mobs.splice(mobs.indexOf(H), 1);
      swapper.swap([H], mobs[mobs.length - 1], true);
      mobs.pop();
    }
    smokeEveryone();
  }
}
registerEvent({ id: "wiz_shuffleminds", name: "Change Minds!", path: "/datum/round_event_control/wizard/shuffleminds", fallbackWeight: 1, wizard: true, event: WizShuffleMinds });

// ---- invincibility ----
/** Boolet proof */
class WizInvincible extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/invincible";
  override start() {
    for (const H of living()) {
      // 100 ticks of absolute invincibility (barring gibs)
      H.reagents?.add("/datum/reagent/medicine/adminordrazine", 40);
      H.toChat("<span class='notice'>You feel invincible, nothing can hurt you!</span>");
    }
  }
}
registerEvent({ id: "wiz_invincible", name: "Invincibility", path: "/datum/round_event_control/wizard/invincible", fallbackWeight: 3, wizard: true, event: WizInvincible });

// ---- cursed items ----
/** dropItemToGround(I, force = TRUE): even things stuck to them */
function forceDrop(H: Human, I: Item) {
  H.unequip(I);
  if (!I.destroyed) I.forceMove(H.getTurf());
}
type CursedSlot = Parameters<Human["equipToSlot"]>[1];
/** Fashion disasters: the same cursed outfit on everyone, stuck on */
class WizCursedItems extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/cursed_items";
  override start() {
    const itemSet = pick(["wizardmimic", "swords", "bigfatdoobie", "boxing", "voicemodulators", "catgirls2015"]);
    const loadout: [CursedSlot, string][] = [];
    let ruinsSpaceworthiness = false;
    let ruinsWizardLoadout = false;
    switch (itemSet) {
      case "wizardmimic":
        loadout.push(["wear_suit", "/obj/item/clothing/suit/wizrobe"], ["shoes", "/obj/item/clothing/shoes/sandal/magic"], ["head", "/obj/item/clothing/head/wizard"]);
        ruinsSpaceworthiness = true;
        break;
      case "swords":
        loadout.push(["hands" as CursedSlot, "/obj/item/katana/cursed"]);
        break;
      case "bigfatdoobie":
        loadout.push(["wear_mask", "/obj/item/clothing/mask/cigarette/rollie/trippy"]);
        ruinsSpaceworthiness = true;
        break;
      case "boxing":
        loadout.push(["wear_mask", "/obj/item/clothing/mask/luchador"], ["gloves", "/obj/item/clothing/gloves/boxing"]);
        ruinsSpaceworthiness = true;
        break;
      case "voicemodulators":
        loadout.push(["wear_mask", "/obj/item/clothing/mask/chameleon"]);
        break;
      case "catgirls2015":
        loadout.push(["head", "/obj/item/clothing/head/kitty"]);
        ruinsSpaceworthiness = true;
        ruinsWizardLoadout = true;
        break;
    }
    for (const H of living()) {
      // #savetheminers
      if ((ruinsSpaceworthiness && !isStationLevel(H.z)) || H.loc?.isType("/turf/open/space") || H.species.id === "plasmaman") continue;
      if (ruinsWizardLoadout && isWizard(H)) continue;
      // Wizard code means never having to say you're sorry
      if (itemSet === "catgirls2015") H.gender = "female";
      for (const [slot, path] of loadout) {
        const I = world.spawn<Item>(path, H);
        if (slot === ("hands" as CursedSlot)) {
          for (const held of [...H.held]) if (held) forceDrop(H, held);
          if (!H.putInHands(I)) {
            I.qdel();
            continue;
          }
        } else {
          const old = H.slots[slot as keyof typeof H.slots] as Item | null;
          if (old) forceDrop(H, old);
          if (!H.equipToSlot(I, slot, true)) {
            I.qdel();
            continue;
          }
        }
        I.itemFlags |= NODROP | DROPDEL;
        I.name = `cursed ${I.name}`;
      }
    }
    smokeEveryone();
  }
}
registerEvent({ id: "wiz_cursed_items", name: "Cursed Items", path: "/datum/round_event_control/wizard/cursed_items", fallbackWeight: 3, wizard: true, event: WizCursedItems });

// ---- casting aids ----
/** EI NUDTH! */
class WizRobelessCasting extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/robelesscasting";
  override start() {
    // Hey, if a corgi has magic missile it should get the same benefit as anyone
    for (const L of world.mobs) {
      if (!(L instanceof Living)) continue;
      const spells = spellsOf(L).mind;
      if (!spells.length) continue;
      let spellImproved = false;
      for (const S of spells) {
        if (!S.clothesReq) continue;
        S.clothesReq = false;
        spellImproved = true;
      }
      if (spellImproved) L.toChat("<span class='notice'>You suddenly feel like you never needed those garish robes in the first place...</span>");
    }
  }
}
registerEvent({ id: "wiz_robeless", name: "Robeless Casting", path: "/datum/round_event_control/wizard/robelesscasting", fallbackWeight: 2, wizard: true, event: WizRobelessCasting });

/** Blink x5, disintegrate x5, here I come! */
class WizImprovedCasting extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/improvedcasting";
  override start() {
    for (const L of world.mobs) {
      if (!(L instanceof Living)) continue;
      const spells = spellsOf(L).mind;
      if (!spells.length) continue;
      for (const S of spells) {
        const initial = createSpell(S.type);
        S.name = initial.name;
        S.spellLevel++;
        // Badmin checks; these should never be a problem in normal play
        if (S.spellLevel >= 6 || S.chargeMax <= 0 || S.levelMax <= 0) {
          initial.destroy();
          continue;
        }
        S.chargeMax = Math.round(initial.chargeMax - (S.spellLevel * (initial.chargeMax - S.cooldownMin)) / S.levelMax);
        initial.destroy();
        if (S.chargeMax < S.chargeCounter) S.chargeCounter = S.chargeMax;
        const prefix = ["", "Efficient", "Quickened", "Free", "Instant", "Ludicrous"][S.spellLevel];
        if (prefix) S.name = `${prefix} ${S.name}`;
        S.updateButtonIcon();
      }
      L.toChat("<span class='notice'>You suddenly feel more competent with your casting!</span>");
    }
  }
}
registerEvent({ id: "wiz_improvedcasting", name: "Improved Casting", path: "/datum/round_event_control/wizard/improvedcasting", fallbackWeight: 3, wizard: true, event: WizImprovedCasting });

// ---- greentext ----
/** Gotta have it! */
class WizGreentext extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/greentext";
  override start() {
    const holderCandidates = [...world.players].map((p) => p.mob).filter((M): M is Human => M instanceof Human);
    // Very unlikely, but just in case
    if (!holderCandidates.length) return;
    const H = pick(holderCandidates);
    world.spawn("/obj/item/greentext", H.loc);
    H.toChat("<font color='green'>The mythical greentext appear at your feet! Pick it up if you dare...</font>");
  }
}
registerEvent({ id: "wiz_greentext", name: "Greentext", path: "/datum/round_event_control/wizard/greentext", fallbackWeight: 4, wizard: true, event: WizGreentext });

/** /datum/antagonist/greentext: the winner */
export class GreentextWinner extends AntagDatum {
  override type = "/datum/antagonist/greentext";
  override name = "winner";
  // Not that it will be there for long
  override showNameInCheckAntagonists = true;
  override onGain() {
    const O = new CustomObjective(this.owner, "Succeed");
    // YES!
    O.completed = true;
    this.objectives.push(O);
    super.onGain();
  }
}

/** The greentext: hold it at the end on CentCom and you win. Drop it and everyone can tell */
export class Greentext extends Item {
  override type = "/obj/item/greentext";
  lastHolder: Living | null = null;
  newHolder: Living | null = null;
  colorAlteredMobs = new Set<Mob>();
  quiet = false;
  /** Set once someone has won with it: only then can it be destroyed */
  private victorious = false;
  private readonly roundendCallback = () => this.checkWinner();

  override initialize() {
    super.initialize();
    this.quiet = this.isType("/obj/item/greentext/quiet");
    world.events.on("roundEnd", this.roundendCallback);
  }
  override equipped(user: Mob, slot: string) {
    user.toChat("<font color='green'>So long as you leave this place with greentext in hand you know will be happy...</font>");
    if (user.mind && user.mind.getAllObjectives().length > 0) user.toChat("<span class='warning'>... so long as you still perform your other objectives that is!</span>");
    if (user instanceof Living) {
      this.newHolder = user;
      if (!this.lastHolder) this.lastHolder = user;
    }
    this.colorAlteredMobs.add(user);
    user.addAtomColour("#00FF00", ColourPriority.Admin);
    SSobj.processing.add(this);
    super.equipped(user, slot);
  }
  override dropped(user: Mob) {
    if (this.colorAlteredMobs.has(user)) {
      user.toChat("<span class='warning'>A sudden wave of failure washes over you...</span>");
      // Ya blew it
      user.addAtomColour("#FF0000", ColourPriority.Admin);
    }
    this.lastHolder = null;
    this.newHolder = null;
    SSobj.processing.delete(this);
    super.dropped(user);
  }
  /** check_winner() */
  private checkWinner() {
    const winner = this.newHolder;
    if (!winner || !isCentcomLevel(winner.z)) return;
    // You're winner!
    winner.toChat("<font color='green'>At last it feels like victory is assured!</font>");
    mindOf(winner).addAntagDatum(new GreentextWinner());
    log(LogCategory.Attack, `${winner.ckey} won with greentext!!!`);
    this.colorAlteredMobs.delete(winner);
    this.victorious = true;
    this.qdel();
  }
  process() {
    // Somehow it was swiped without ever getting dropped
    if (this.lastHolder && this.lastHolder !== this.newHolder) {
      this.lastHolder.toChat("<span class='warning'>A sudden wave of failure washes over you...</span>");
      this.lastHolder.addAtomColour("#FF0000", ColourPriority.Admin);
      // Long live the king
      this.lastHolder = this.newHolder;
    }
  }
  /** It refuses to be destroyed until someone wins with it */
  override qdel() {
    if (!this.victorious) return;
    super.qdel();
  }
  override destroy() {
    world.events.off("roundEnd", this.roundendCallback);
    SSobj.processing.delete(this);
    for (const p of world.players) {
      const M = p.mob;
      if (!M) continue;
      let message = "<span class='warning'>A dark temptation has passed from this world";
      if (this.colorAlteredMobs.has(M)) {
        message += " and you're finally able to forgive yourself";
        if (M.color === "#FF0000" || M.color === "#00FF00") M.removeAtomColour(ColourPriority.Admin);
      }
      message += "...</span>";
      if (!this.quiet) M.toChat(message);
    }
    super.destroy();
  }
}

// ---- magicarp ----
/** These fish is loaded */
class WizMagicarp extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/magicarp";
  override setup() {
    this.startWhen = rand(40, 60);
  }
  override announce() {
    priorityAnnounce(`Unknown magical entities have been detected near ${stationName()}, please stand-by.`, "Lifesign Alert", "sound/ai/attention");
  }
  override start() {
    for (const C of world.atoms.values()) {
      if (!C.isType("/obj/effect/landmark/carpspawn")) continue;
      world.spawn(prob(5) ? "/mob/living/simple_animal/hostile/carp/ranged/chaos" : "/mob/living/simple_animal/hostile/carp/ranged", C.loc);
    }
  }
}
registerEvent({ id: "wiz_magicarp", name: "Magicarp", path: "/datum/round_event_control/wizard/magicarp", fallbackWeight: 1, wizard: true, event: WizMagicarp });
const MAGICARP_BOLTS = ["/obj/item/projectile/magic/change", "/obj/item/projectile/magic/animate", "/obj/item/projectile/magic/resurrection", "/obj/item/projectile/magic/death", "/obj/item/projectile/magic/teleport", "/obj/item/projectile/magic/door", "/obj/item/projectile/magic/aoe/fireball", "/obj/item/projectile/magic/spellblade", "/obj/item/projectile/magic/arcane_barrage"];
/** Magicarp: 50% magic, 50% carp, 100% horrible. Chaos magicarp pick a new bolt every shot */
export class Magicarp extends Carp {
  override type = "/mob/living/simple_animal/hostile/carp/ranged";
  override initialize() {
    this.projectiletype = pick(MAGICARP_BOLTS);
    super.initialize();
  }
  override shoot(t: Atom) {
    if (this.isType("/mob/living/simple_animal/hostile/carp/ranged/chaos")) this.projectiletype = pick(MAGICARP_BOLTS);
    super.shoot(t);
  }
}

// ---- summons ----
/** The classic */
class WizSummonGuns extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/summonguns";
  override start() {
    rightAndWrong("guns", null, 10);
  }
}
/** The somewhat less classic */
class WizSummonMagic extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/summonmagic";
  override start() {
    rightAndWrong("magic", null, 10);
  }
}
registerEvent({ id: "wiz_summonguns", name: "Summon Guns", path: "/datum/round_event_control/wizard/summonguns", fallbackWeight: 1, wizard: true, event: WizSummonGuns });
registerEvent({ id: "wiz_summonmagic", name: "Summon Magic", path: "/datum/round_event_control/wizard/summonmagic", fallbackWeight: 1, wizard: true, event: WizSummonMagic });

// ---- madness ----
/** The madness control's forced_secret: the truth an admin picked */
export const madnessState: { forcedSecret: string | null } = { forcedSecret: null };
class WizMadness extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/madness";
  override start() {
    let horrifyingTruth: string;
    if (madnessState.forcedSecret) {
      horrifyingTruth = madnessState.forcedSecret;
      madnessState.forcedSecret = null;
    } else horrifyingTruth = pick(jsonStrings<{ redpill_questions: string[] }>("redpill.json").redpill_questions);
    curseOfMadness(null, horrifyingTruth);
  }
}
registerEvent({ id: "wiz_madness", name: "Curse of Madness", path: "/datum/round_event_control/wizard/madness", fallbackWeight: 1, wizard: true, event: WizMadness });

// ---- zombie outbreak ----
/** Avast! */
class WizBlobies extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/blobies";
  override start() {
    for (const H of [...world.mobs]) if (H instanceof Human && H.stat === Stat.Dead) world.spawn("/mob/living/simple_animal/hostile/blob/blobspore", H.loc);
  }
}
registerEvent({ id: "wiz_blobies", name: "Zombie Outbreak", path: "/datum/round_event_control/wizard/blobies", fallbackWeight: 3, wizard: true, event: WizBlobies });

// ---- imposter ----
/** Mirror mania */
class WizImposter extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/imposter";
  override start() {
    void this.makeImposters();
  }
  private async makeImposters() {
    for (const W of [...world.mobs]) {
      if (!(W instanceof Human) || !isWizard(W)) continue;
      const candidates = await pollGhostCandidates("Would you like to be an imposter wizard?", SpecialRole.Wizard, null);
      // Sad trombone
      if (!candidates.length) return;
      const C = pick(candidates);
      if (W.destroyed) continue;
      world.spawn("/obj/effect/particle_effect/smoke", W.loc);
      const I = world.spawn<Human>("/mob/living/carbon/human", W.loc);
      applyDna(I, dnaOf(W), true);
      C.setMob(I);
      const mind = mindOf(I);
      const master = W.mind!.hasAntagDatum(Wizard)!;
      if (!master.wizTeam) master.createWizTeam();
      const imposter = new Imposter(W);
      imposter.wizTeam = master.wizTeam;
      // The original's add_member(imposter) puts the datum among the members, where the minds' loops never see it
      mind.addAntagDatum(imposter);
      mind.specialRole = "imposter";
      log(LogCategory.Attack, `${I.ckey} is an imposter!`);
      I.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 100 });
    }
  }
}
registerEvent({ id: "wiz_imposter", name: "Imposter Wizard", path: "/datum/round_event_control/wizard/imposter", fallbackWeight: 1, wizard: true, event: WizImposter });

// ---- RPG loot ----
/** GLOB.rpg_loot_items: everything made from now on gets rolled too */
let rpgLootActive = false;
function lootSpawned(a: unknown) {
  if (a instanceof Item && !a.destroyed) applyFantasy(a);
}
world.events.on("roundStart", () => {
  if (rpgLootActive) world.events.removeListener("atomSpawned", lootSpawned);
  rpgLootActive = false;
});
/** It's time to minmax your gear */
class WizRpgLoot extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/wizard/rpgloot";
  override start() {
    let upgradeScrollChance = 0;
    for (const I of [...world.instancesOf(Item)]) {
      if (I.destroyed) continue;
      applyFantasy(I);
      if (!(I instanceof Storage)) continue;
      if (prob(upgradeScrollChance) && I.contents.length < I.storageSlots && !I.invisibility) {
        const scroll = world.spawn<Item>("/obj/item/upgradescroll", I.getTurf());
        I.storageInsert(scroll, null, true);
        upgradeScrollChance = Math.max(0, upgradeScrollChance - 100);
        if (scroll.loc?.isTurf()) scroll.qdel();
      }
      upgradeScrollChance += 25;
    }
    if (!rpgLootActive) world.events.on("atomSpawned", lootSpawned);
    rpgLootActive = true;
  }
}
registerEvent({ id: "wiz_rpgloot", name: "RPG Loot", path: "/datum/round_event_control/wizard/rpgloot", fallbackWeight: 3, wizard: true, event: WizRpgLoot });

// ---- possession powers ----
const booReady = new WeakMap<Observer, number>();
function grantGhostPowers(g: Observer) {
  g.addAction({ id: "ghost_boo", name: "Boo!", icon: "icons/mob/actions/actions_spells", state: "boo", use: () => {
    if ((booReady.get(g) ?? 0) > Date.now()) return;
    const t = g.getTurf();
    const light = t ? [...world.turfsInRange(t, 1)].flatMap((n) => n.contents).find((c) => c.isType("/obj/machinery/light")) as (Item & { flicker?(): void }) | undefined : undefined;
    if (!light) return;
    light.flicker?.();
    booReady.set(g, Date.now() + 60_000);
  } });
  g.addAction({ id: "ghost_possess", name: "Possess!", icon: "icons/mob/actions/actions_spells", state: "mindswap", use: () => {
    const options = [...world.mobs].filter((m): m is Living => m instanceof Living && m.stat !== Stat.Dead && !!m.getTurf() && ![...world.players].some((p) => p.mob === m) && !m.isType("/mob/living/carbon/human/dummy"));
    g.client?.openWindow({ id: "picker:possess", kind: "picker", title: "Your new life begins today!", width: 320, height: 380, data: { ui: "ghostpossess", action: "possess", arg: "target", options: options.slice(0, 200).map((m) => ({ id: String(m.id), name: `${m.name} (${m.getTurf()?.area.name ?? "?"})` })) } });
  } });
}
registerUI("ghostpossess", (p, _action, params) => {
  const g = p.mob;
  const target = world.get(Number(params.target));
  if (!(g instanceof Observer) || !(target instanceof Living) || target.stat === Stat.Dead) return;
  if (target.isType("/mob/living/simple_animal/hostile/megafauna")) return g.toChat("<span class='warning'>This creature is too powerful for you to possess!</span>");
  if ([...world.players].some((x) => x.mob === target)) return g.toChat("<span class='warning'>Someone has taken this body while you were choosing!</span>");
  p.setMob(target);
  if (target instanceof SimpleAnimal) target.faction = ["neutral"];
  g.qdel();
  log(LogCategory.Game, `${p.ckey} possessed ${target.name} as a ghost`);
});


registerType("/obj/item/greentext", Greentext);
registerType("/mob/living/simple_animal/hostile/carp/ranged", Magicarp);
registerAntag(GreentextWinner);

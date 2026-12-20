// Ghost role spawners, ported from game/objects/structures/ghost_role_spawners.dm, the alive spawners in
// awaymissions/corpse.dm, ruins/lavaland_ruin_code.dm (the syndicate base), ruins/objects_and_mobs/ash_walker_den.dm
// and antagonists/ashwalker and antagonists/pirate. Each one is a sleeper, egg or pod a ghost clicks to become someone,
// with its own name, backstory and what it leaves behind
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Stat } from "../engine/mob";
import { registerType } from "../engine/registry";
import { typeExists, patchType } from "../engine/typetree";
import type { Player } from "../net/player";
import { MobSpawn } from "./mob_spawn";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { getSpecies } from "./mobs/species";
import { notifyGhosts, ghostOf, grabGhost } from "./mobs/observer";
import { fingerprintsLast } from "./forensics";
import { AntagDatum, AntagTeam, allAntags, printPlayerList, registerAntag } from "./antag/antag";
import { Objective, ProtectObjectObjective, consideredAlive } from "./antag/objective";
import { SpecialRole } from "./antag/roles";
import { PiratePadControl } from "./antag/pirates";
import type { Atom } from "../engine/atom";
import { Structure } from "./objects/structures";
import { addMoodEvent } from "./mood";
import { HeadPike } from "./objects/small_structures";
import { jsonStrings } from "./strings";
import { pick, rand, prob } from "./util";
import { log, LogCategory } from "../log";
import { registerUI } from "./ui";
import { mindOf, type Mind } from "./mind";
import { ALL_DIRS } from "@vmstation/shared";
import { equipOutfit } from "./jobs";
import { fullyReplaceCharacterName } from "./mobs/naming";
import { randomUniqueLizardName } from "./mobs/names";
import { Trait, ROUNDSTART_TRAIT } from "../engine/traits";

const e = escapeHtml;
const areaOf = (a: { getTurf(): { area: { name: string } } | null }) => a.getTurf()?.area.name ?? null;

// ---- lifebringers: the seed vault's terrarium ----
export class SeedVaultSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/seed_vault";
  override special(m: Living) {
    const name = pick(["Tomato", "Potato", "Broccoli", "Carrot", "Ambrosia", "Pumpkin", "Ivy", "Kudzu", "Banana", "Moss", "Flower", "Bloom", "Root", "Bark", "Glowshroom", "Petal", "Leaf", "Venus", "Sprout", "Cocoa", "Strawberry", "Citrus", "Oak", "Cactus", "Pepper", "Juniper"]);
    m.realName = m.name = name;
    // You're a plant, partner
    if (m instanceof Human) {
      m.underwear = "Nude";
      m.updateIcon();
    }
  }
  override leaves() {
    return "/obj/structure/fluff/empty_terrarium";
  }
}

// ---- ash walkers: eggs from the nest ----
/** /datum/team/ashwalkers: everyone from one nest */
export class AshWalkerTeam extends AntagTeam {
  override name = "Ashwalkers";
  override showRoundendReport = false;
  /** players_spawned: the keys that have already hatched from this nest's eggs */
  readonly playersSpawned = new Set<string>();
}
/** /datum/antagonist/ashwalker: no greeting, no round end report, just the nest to protect */
export class AshWalkerAntag extends AntagDatum {
  override type = "/datum/antagonist/ashwalker";
  override name = "Ash Walker";
  override jobRank = "lavaland";
  override preventRoundtypeConversion = false;
  private ashieTeam: AshWalkerTeam | null = null;
  override createTeam(team: AntagTeam | null) {
    if (team instanceof AshWalkerTeam) {
      this.ashieTeam = team;
      for (const o of team.objectives) if (!this.objectives.includes(o)) this.objectives.push(o);
    } else this.ashieTeam = new AshWalkerTeam();
  }
  override getTeam(): AshWalkerTeam | null {
    return this.ashieTeam;
  }
}

/** /obj/structure/ash_walker_eggshell: the breakable shell around an ash walker egg */
export class AshWalkerEggshell extends Structure {
  override type = "/obj/structure/ash_walker_eggshell";
  egg: AshWalkerEgg | null = null;
  /** Pass on ghost clicks to the mob spawner */
  override attackGhost(user: Mob) {
    if (this.egg) this.egg.attackGhost(user);
    return super.attackGhost(user);
  }
  override destroy() {
    const egg = this.egg;
    const t = this.getTurf();
    if (egg && t) {
      // this is an authentic mess we're making
      const yolk = world.spawn<Human>("/mob/living/carbon/human", t);
      fullyReplaceCharacterName(yolk, null, randomUniqueLizardName(EGGSHELL_GENDER));
      yolk.setSpecies(ASHWALKER_SPECIES);
      yolk.underwear = "Nude";
      equipOutfit(yolk, ASHWALKER_OUTFIT);
      yolk.updateIcon();
      yolk.gib();
      egg.qdel();
    }
    super.destroy();
  }
}
/** The shell's own gender, which the yolk's name is drawn from */
const EGGSHELL_GENDER = "neuter";
const ASHWALKER_SPECIES = "/datum/species/lizard/ashwalker";
const ASHWALKER_OUTFIT = "/datum/outfit/ashwalker";

export class AshWalkerEgg extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/ash_walker";
  team: AshWalkerTeam | null = null;
  private eggshell: AshWalkerEggshell | null = null;
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    if (t) {
      this.eggshell = world.spawn<AshWalkerEggshell>("/obj/structure/ash_walker_eggshell", t);
      this.eggshell.egg = this;
      this.forceMove(this.eggshell);
    }
    const a = areaOf(this);
    if (a && !world.loading) notifyGhosts(`An ash walker egg is ready to hatch in the ${e(a)}.`, { source: this, action: "attack", ignoreKey: "ashwalker" });
  }
  /** One per person unless you get a bonus spawn */
  protected override allowSpawn(user: Mob) {
    if (!user.userkey || !this.team?.playersSpawned.has(user.userkey)) return true;
    user.toChat("<span class='warning'><b>You have exhausted your usefulness to the Necropolis</b>.</span>");
    return false;
  }
  override special(m: Living, player: Player | null) {
    m.realName = m.name = getSpecies("lizard").randomName?.((m as Human).gender ?? "male") ?? m.name;
    m.toChat("<b>Drag the corpses of men and beasts to your nest. It will absorb them to create more of your kind. Invade the strange structure of the outsiders if you must. Do not cause unnecessary destruction, as littering the wastes with ugly wreckage is certain to not gain you favor. Glory to the Necropolis!</b>");
    m.grantLanguage("draconic");
    m.getLanguageHolder().selectedDefaultLanguage = "draconic";
    if (m instanceof Human) {
      mindOf(m).addAntagDatum(new AshWalkerAntag(), this.team);
      m.underwear = "Nude";
      m.updateIcon();
      m.traits.add(Trait.Primitive, ROUNDSTART_TRAIT);
    }
    const userkey = m.userkey ?? player?.userkey;
    if (userkey) this.team?.playersSpawned.add(userkey);
    const shell = this.eggshell;
    this.eggshell = null;
    if (shell) {
      shell.egg = null;
      shell.qdel();
    }
  }
}

/** The nest: it pulls in anything dead or unconscious beside it, and every two bodies is another egg */
const ASH_WALKER_SPAWN_THRESHOLD = 2;
/** A fallen ash walker is remade after 20 seconds */
const REMAKE_DELAY_MS = 20000;
export class AshWalkerNest extends Structure {
  override type = "/obj/structure/lavaland/ash_walker";
  meatCounter = 6;
  team!: AshWalkerTeam;
  override initialize() {
    super.initialize();
    this.team = new AshWalkerTeam();
    const objective = new ProtectObjectObjective();
    objective.setTarget(this);
    this.team.objectives.push(objective);
    const tick = () => {
      if (this.destroyed) return;
      this.consume();
      this.spawnMob();
      this.addTimer(tick, 1000);
    };
    this.addTimer(tick, 1000);
  }
  consume() {
    const t = this.getTurf();
    if (!t) return;
    // Only for corpses right next to or on the same tile
    for (const n of world.turfsInRange(t, 1)) {
      for (const h of [...n.contents]) {
        if (!(h instanceof Living) || h.stat === Stat.Conscious || h.destroyed) continue;
        // Everything they had drops to the floor
        if (h instanceof Human) for (const i of h.allItems()) {
          h.unequip(i, true);
          i.forceMove(n);
        }
        // no advantage to sacrificing borgs...
        if (h.isType("/mob/living/silicon")) {
          h.gib();
          this.visibleMessage(`<span class='notice'>Serrated tendrils eagerly pull ${e(h.name)} apart, but find nothing of interest.</span>`);
          return;
        }
        // special interactions for dead lava lizards with ghosts attached
        const ghost = ghostOf(h, true);
        if (h.mind?.hasAntagDatum(AshWalkerAntag) && (h.client || ghost)) {
          this.visibleMessage(`<span class='warning'>Serrated tendrils carefully pull ${e(h.name)} to ${e(this.name)}, absorbing the body and creating it anew.</span>`);
          const deadmind: Mob | null = h.client ? h : ghost;
          deadmind?.toChat("Your body has been returned to the nest. You are being remade anew, and will awaken shortly. </br><b>Your memories will remain intact in your new body, as your soul is being salvaged</b>");
          deadmind?.client?.sendSound({ file: "sound/magic/enter_blood", volume: 100 });
          const mind = h.mind;
          const oldname = h.realName;
          this.addTimer(() => this.remakeWalker(mind, oldname), REMAKE_DELAY_MS);
          world.spawn("/obj/effect/gibspawner/generic", n);
          h.qdel();
          return;
        }
        this.meatCounter += h.isType("/mob/living/simple_animal/hostile/megafauna") ? 20 : 1;
        this.visibleMessage(`<span class='warning'>Serrated tendrils eagerly pull ${e(h.name)} to ${e(this.name)}, tearing the body apart as its blood seeps over the eggs.</span>`);
        this.playSound("sound/magic/demon_consume.ogg", 100, true);
        // the key of whoever brought the body, and their mob
        const deliveryUserkey = fingerprintsLast(h);
        const deliverymob = deliveryUserkey ? [...world.players].find((p) => p.userkey === deliveryUserkey)?.mob ?? null : null;
        // there is a 40% chance that the Lava Lizard unlocks their respawn with each sacrifice
        if (deliveryUserkey && deliverymob?.mind?.hasAntagDatum(AshWalkerAntag) && this.team.playersSpawned.has(deliveryUserkey) && prob(40)) {
          deliverymob.toChat("<span class='warning'><b>The Necropolis is pleased with your sacrifice. You feel confident your existence after death is secure.</b></span>");
          this.team.playersSpawned.delete(deliveryUserkey);
        }
        h.gib();
        // restores 5% hp of the tendril
        this.objIntegrity = Math.min(this.objIntegrity + this.maxIntegrity * 0.05, this.maxIntegrity);
        for (const m of world.mobsInView(this, 5)) {
          if (!(m instanceof Living)) continue;
          addMoodEvent(m, "oogabooga", m.mind?.hasAntagDatum(AshWalkerAntag) ? "sacrifice_good" : "sacrifice_bad");
        }
      }
    }
  }
  /** remake_walker(): a fallen ash walker's new body beside the nest */
  private remakeWalker(oldmind: Mind, oldname: string) {
    const t = this.getTurf();
    if (!t) return;
    const M = world.spawn<Human>("/mob/living/carbon/human", t.getStep(pick([...ALL_DIRS])) ?? t);
    M.setSpecies(ASHWALKER_SPECIES);
    M.realName = M.name = oldname;
    M.underwear = "Nude";
    M.updateIcon();
    oldmind.transferTo(M);
    grabGhost(M);
    M.toChat("<b>You have been pulled back from beyond the grave, with a new body and renewed purpose. Glory to the Necropolis!</b>");
    M.playSound("sound/magic/exit_blood.ogg", 100, true);
  }
  spawnMob() {
    if (this.meatCounter < ASH_WALKER_SPAWN_THRESHOLD) return;
    const t = this.getTurf();
    if (!t) return;
    const spots = world.neighbours(t, true).filter((n) => !n.density);
    const egg = world.spawn<AshWalkerEgg>("/obj/effect/mob_spawn/human/ash_walker", spots.length ? pick(spots) : t);
    egg.team = this.team;
    this.visibleMessage("<span class='danger'>One of the eggs swells to an unnatural size and tumbles free. It's ready to hatch!</span>");
    this.meatCounter -= ASH_WALKER_SPAWN_THRESHOLD;
  }
  override deconstruct(disassembled = true) {
    const t = this.getTurf();
    if (t) {
      const spots = world.neighbours(t, true);
      if (typeExists("/obj/item/assembly/signaler/anomaly")) world.spawn("/obj/item/assembly/signaler/anomaly", spots.length ? pick(spots) : t);
      if (typeExists("/obj/effect/collapse")) world.spawn("/obj/effect/collapse", t);
    }
    super.deconstruct(disassembled);
  }
}

// ---- the Wish Granter's victims ----
export class ExileSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/exile";
  override special(m: Living) {
    m.realName = m.name = `Wish Granter's Victim (${rand(1, 999)})`;
    const gender = (m as Human).gender;
    m.toChat(pick([
      "<b>You wished to kill, and kill you did. You've lost track of how many, but the spark of excitement that murder once held has winked out. You feel only regret.</b>",
      "<b>You wished for unending wealth, but no amount of money was worth this existence. Maybe charity might redeem your soul?</b>",
      `<b>You wished for power. Little good it did you, cast out of the light. You are the ${gender === "male" ? "king" : "queen"} of a hell that holds no subjects. You feel only remorse.</b>`,
      "<b>You wished for immortality, even as your friends lay dying behind you. No matter how many times you cast yourself into the lava, you awaken in this room again within a few days. There is no escape.</b>",
    ]));
  }
  override leaves() {
    return "/obj/structure/fluff/empty_sleeper";
  }
}

// ---- the stranded hermit ----
export class HermitSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/hermit";
  /** The backstory's own clothes, on top of the hermit outfit */
  extraOutfit: Record<string, string> = {};
  override initialize() {
    super.initialize();
    switch (rand(1, 4)) {
      case 1:
        this.flavourText += `you were a ${pick(["arms dealer", "shipwright", "docking manager"])}'s assistant on a small trading station several sectors from here. Raiders attacked, and there was only one pod left when you got to the escape bay. You took it and launched it alone, and the crowd of terrified faces crowding at the airlock door as your pod's engines burst to life and sent you to this hell are forever branded into your memory.</b>`;
        this.extraOutfit = { w_uniform: "/obj/item/clothing/under/misc/assistantformal" };
        break;
      case 2:
        this.flavourText += "you're an exile from the Tiger Cooperative. Their technological fanaticism drove you to question the power and beliefs of the Exolitics, and they saw you as a heretic and subjected you to hours of horrible torture. You were hours away from execution when a high-ranking friend of yours in the Cooperative managed to secure you a pod, scrambled its destination's coordinates, and launched it. You awoke from stasis when you landed and have been surviving - barely - ever since.</b>";
        this.extraOutfit = { w_uniform: "/obj/item/clothing/under/rank/prisoner", shoes: "/obj/item/clothing/shoes/sneakers/orange" };
        break;
      case 3:
        this.flavourText += "you were a doctor on one of Nanotrasen's space stations, but you left behind that damn corporation's tyranny and everything it stood for. From a metaphorical hell to a literal one, you find yourself nonetheless missing the recycled air and warm floors of what you left behind... but you'd still rather be here than there.</b>";
        this.extraOutfit = { w_uniform: "/obj/item/clothing/under/rank/medical/doctor", wear_suit: "/obj/item/clothing/suit/toggle/labcoat", back: "/obj/item/storage/backpack/medic" };
        break;
      default:
        this.flavourText += "you were always joked about by your friends for \"not playing with a full deck\", as they so <i>kindly</i> put it. It seems that they were right when you, on a tour at one of Nanotrasen's state-of-the-art research facilities, were in one of the escape pods alone and saw the red button. It was big and shiny, and it caught your eye. You pressed it, and after a terrifying and fast ride for days, you landed here. You've had time to wisen up since then, and you think that your old friends wouldn't be laughing now.</b>";
    }
  }
  override equip(m: Living) {
    super.equip(m);
    if (!(m instanceof Human)) return;
    for (const [slot, path] of Object.entries(this.extraOutfit)) {
      if (!typeExists(path)) continue;
      const old = m.slots[slot as keyof Human["slots"]];
      if (old) {
        m.unequip(old, true);
        old.qdel();
      }
      m.equipToSlot(world.spawn(path, m), slot as never, true);
    }
  }
  override leaves() {
    return "/obj/structure/fluff/empty_cryostasis_sleeper";
  }
}

// ---- the escaped prisoner ----
export class PrisonerSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/prisoner_transport";
  override initialize() {
    super.initialize();
    const crime = pick(["murder", "larceny", "embezzlement", "unionization", "dereliction of duty", "kidnapping", "gross incompetence", "grand theft", "collaboration with the Syndicate", "worship of a forbidden deity", "interspecies relations", "mutiny"]);
    this.flavourText += `${crime}. but regardless of that, it seems like your crime doesn't matter now. You don't know where you are, but you know that it's out to kill you, and you're not going to lose this opportunity. Find a way to get out of this mess and back to where you rightfully belong - your ${pick(["house", "apartment", "spaceship", "station"])}</b>.`;
  }
  override special(m: Living) {
    // Nanotrasen Prisoner #Lavaland-(numbers)
    m.realName = m.name = `NTP #LL-0${rand(111, 999)}`;
  }
  override leaves() {
    return "/obj/structure/fluff/empty_sleeper/syndicate";
  }
}

// ---- hotel staff ----
export class HotelStaffSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/hotel_staff";
  override leaves() {
    return "/obj/structure/fluff/empty_sleeper/syndicate";
  }
}

// vmstation issue #48: hotel staff get the IDs for their own hotel's doors. The original outfits have no id slot,
// and the outfit data comes from the generated typetree, so the cards are added here; equip() puts them in the
// staff's ID slot like any other outfit item.
patchType("/datum/outfit/hotelstaff", { id: { $type: "/obj/item/card/id/away/hotel" } });
patchType("/datum/outfit/hotelstaff/security", { id: { $type: "/obj/item/card/id/away/hotel/securty" } });

// ---- the ancient station's crew ----
export class OldCrewSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/oldsec";
  override leaves() {
    return "/obj/structure/showcase/machinery/oldpod/used";
  }
}

// ---- the lavaland syndicate base ----
export class LavalandSyndicateSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/lavaland_syndicate";
  override initialize() {
    super.initialize();
    // comms/space: only a 10% chance of a real agent, otherwise an NPC syndie
    if (this.isType("/obj/effect/mob_spawn/human/lavaland_syndicate/comms/space") && prob(90)) {
      const t = this.getTurf();
      if (t) world.spawn("/mob/living/simple_animal/hostile/syndicate/ranged", t);
      this.addTimer(() => this.qdel(), 100);
    }
  }
  override special(m: Living) {
    m.grantLanguage("codespeak");
  }
  override equip(m: Living) {
    super.equip(m);
    // post_equip: H.faction |= ROLE_SYNDICATE
    const f = (m as Living & { faction?: string[] }).faction;
    if (f && !f.includes("Syndicate")) f.push("Syndicate");
  }
}

/** Syndicate operatives (the battlecruiser): faction syndicate from their outfit */
export class SyndicateSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/syndicate";
  override equip(m: Living) {
    super.equip(m);
    const f = (m as Living & { faction?: string[] }).faction;
    if (f && !f.includes("Syndicate")) f.push("Syndicate");
  }
}

// ---- space pirates (antagonists/pirate/pirate.dm) ----
/** /datum/objective/loot: sell enough through the pirate ship's cargo hold */
export class LootObjective extends Objective {
  override explanationText = "Acquire valuable loot and store it in designated area.";
  cargoHold: PiratePadControl | null = null;
  readonly targetValue = 50000;

  override updateExplanationText(): void {
    const storageArea = this.cargoHold?.getTurf()?.area;
    if (storageArea) this.explanationText = `Acquire loot and store ${this.targetValue} of credits worth in ${storageArea.name} cargo hold.`;
  }

  /** loot_listing(): the five most valuable exports sold */
  lootListing(): string {
    const report = this.cargoHold?.totalReport;
    if (!report) return "Nothing";
    const sorted = [...report.totalValue.entries()].sort((a, b) => b[1] - a[1]).map(([E]) => E);
    return sorted.slice(0, 5).map((E) => E.printout(report, false)).join(", ");
  }

  getLootValue(): number {
    return this.cargoHold?.points ?? 0;
  }

  override checkCompletion(): boolean {
    return super.checkCompletion() || this.getLootValue() >= this.targetValue;
  }
}

/** /datum/team/pirate */
export class PirateTeam extends AntagTeam {
  override type = "/datum/team/pirate";
  override name = "Pirate crew";

  /** forge_objectives(): the loot objective, tied to the cargo hold aboard the pirate shuttle */
  forgeObjectives(): void {
    const getbooty = new LootObjective();
    getbooty.team = this;
    for (const P of world.instancesOf(PiratePadControl)) {
      if (P.getTurf()?.area.isType("/area/shuttle/pirate")) {
        getbooty.cargoHold = P;
        break;
      }
    }
    getbooty.updateExplanationText();
    this.objectives.push(getbooty);
    for (const M of this.members) {
      const P = M.hasAntagDatum(PirateAntag);
      if (P) for (const o of this.objectives) if (!P.objectives.includes(o)) P.objectives.push(o);
    }
  }

  override roundendReport(): string {
    const parts = ["<span class='header'>Space Pirates were:</span>"];
    const allDead = !this.members.some((M) => consideredAlive(M));
    parts.push(printPlayerList(this.members));
    parts.push("Loot stolen: ");
    const L = this.objectives.find((o): o is LootObjective => o instanceof LootObjective)!;
    parts.push(L.lootListing());
    parts.push(`Total loot value : ${L.getLootValue()}/${L.targetValue} credits`);
    if (L.checkCompletion() && !allDead) parts.push("<span class='greentext big'>The pirate crew was successful!</span>");
    else parts.push("<span class='redtext big'>The pirate crew has failed.</span>");
    return `<div class='panel redborder'>${parts.join("<br>")}</div>`;
  }
}

/** /datum/antagonist/pirate */
export class PirateAntag extends AntagDatum {
  override type = "/datum/antagonist/pirate";
  override name = "Space Pirate";
  override jobRank = SpecialRole.Traitor;
  override roundendCategory = "space pirates";
  crew: PirateTeam | null = null;

  override greet() {
    this.owner?.current?.toChat("<span class='boldannounce'>You are a Space Pirate!</span>");
    this.owner?.current?.toChat("<B>The station refused to pay for your protection, protect the ship, siphon the credits from the station and raid it for even more loot.</B>");
    this.owner?.announceObjectives();
  }

  override getTeam(): PirateTeam | null {
    return this.crew;
  }

  /** create_team(): join the crew any other pirate already has, or found one */
  override createTeam(newTeam: AntagTeam | null) {
    if (!newTeam) {
      for (const P of allAntags) {
        if (!(P instanceof PirateAntag) || !P.owner) continue;
        if (P.crew) {
          this.crew = P.crew;
          return;
        }
      }
      this.crew = new PirateTeam();
      this.crew.forgeObjectives();
      return;
    }
    if (newTeam instanceof PirateTeam) this.crew = newTeam;
  }

  override onGain() {
    if (this.crew) for (const o of this.crew.objectives) if (!this.objectives.includes(o)) this.objectives.push(o);
    super.onGain();
  }
}
export class PirateSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/pirate";
  rank = "Mate";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/effect/mob_spawn/human/pirate/captain")) this.rank = "Captain";
    else if (this.isType("/obj/effect/mob_spawn/human/pirate/gunner")) this.rank = "Gunner";
  }
  override special(m: Living) {
    const names = jsonStrings<{ beginnings: string[]; endings: string[] }>("pirates.json");
    m.realName = m.name = `${this.rank} ${pick(names.beginnings)}${pick(names.endings)}`;
    mindOf(m).addAntagDatum(new PirateAntag());
  }
  override leaves() {
    return "/obj/structure/showcase/machinery/oldpod/used";
  }
}

// ---- alive spawners from corpse.dm ----
/** The space doctor loses the radio and PDA, so they don't bother the station */
export class AliveDoctorSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/doctor/alive";
  override equip(m: Living) {
    super.equip(m);
    if (!(m instanceof Human)) return;
    for (const i of m.allItems()) if (i.isType("/obj/item/pda") || i.isType("/obj/item/radio/headset")) {
      m.unequip(i, true);
      i.qdel();
    }
  }
}
/** The ghost bar: a patron can climb back into cryosleep, which deletes them */
export class BarPatronSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/alive/space_bar_patron";
  override attackHand(user: Mob) {
    user.client?.openWindow({ id: `alert:barpatron${this.id}`, kind: "alert", title: "", width: 360, height: 150, data: { message: "Return to cryosleep? (Warning, Your mob will be deleted!)", buttons: ["Yes", "No"], ui: "barpatron", action: "despawn", arg: "answer", extra: { spawner: this.id } } });
    return true;
  }
}
registerUI("barpatron", (p: Player, action, params) => {
  const s = world.get(Number(params.spawner));
  const user = p.mob;
  if (action !== "despawn" || params.answer !== "Yes" || !(s instanceof BarPatronSpawn) || !user || !user.adjacent(s)) return;
  user.visibleMessage(`<span class='notice'>${e(user.name)} climbs back into cryosleep...</span>`);
  log(LogCategory.Game, `${p.userkey} went back into cryosleep at the space bar`);
  user.qdel();
});

registerType("/obj/effect/mob_spawn/human/seed_vault", SeedVaultSpawn);
registerType("/obj/effect/mob_spawn/human/ash_walker", AshWalkerEgg);
registerType("/obj/structure/lavaland/ash_walker", AshWalkerNest);
registerType("/obj/structure/ash_walker_eggshell", AshWalkerEggshell);
registerType("/obj/effect/mob_spawn/human/exile", ExileSpawn);
registerType("/obj/effect/mob_spawn/human/hermit", HermitSpawn);
registerType("/obj/effect/mob_spawn/human/prisoner_transport", PrisonerSpawn);
registerType("/obj/effect/mob_spawn/human/hotel_staff", HotelStaffSpawn);
registerType("/obj/effect/mob_spawn/human/oldsec", OldCrewSpawn);
registerType("/obj/effect/mob_spawn/human/oldeng", OldCrewSpawn);
registerType("/obj/effect/mob_spawn/human/oldsci", OldCrewSpawn);
registerType("/obj/effect/mob_spawn/human/lavaland_syndicate", LavalandSyndicateSpawn);
registerType("/obj/effect/mob_spawn/human/syndicate", SyndicateSpawn);
registerType("/obj/effect/mob_spawn/human/pirate", PirateSpawn);
registerType("/obj/effect/mob_spawn/human/doctor/alive", AliveDoctorSpawn);
registerType("/obj/effect/mob_spawn/human/alive/space_bar_patron", BarPatronSpawn);
registerAntag(AshWalkerAntag, PirateAntag);

/** The ash walker's on_examinate(): a look at a head on a pike pleases the gods */
world.events.on("examinate", (user: Mob, target: Atom) => {
  if (!(target instanceof HeadPike) || !(user instanceof Living)) return;
  if (user.mind?.current === user && user.mind.hasAntagDatum(AshWalkerAntag)) addMoodEvent(user, "oogabooga", "sacrifice_good");
});

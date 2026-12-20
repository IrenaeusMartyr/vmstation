// Lavaland dwarfs, ported from tgstation PR #27761 ("Adds Lavaland dwarfs", AGPLv3; its sprites are CC-BY-SA 3.0,
// see client/public/assets/icons/vm/dwarf). A strange portal in a ruined fortress lets ghosts migrate in as dwarfs,
// who speak Nol, see in the dark, smell ore through their beards and run on booze stored in an alcohol vessel
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { BodyCover, type Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Organ } from "../medical/organs";
import { Human } from "../mobs/human";
import { notifyGhosts } from "../mobs/observer";
import { MobSpawn } from "../mob_spawn";
import type { Living } from "../mobs/living";
import { EthanolReagent } from "../reagents/alcohol_reagents";
import { mineralScanPulse } from "../items/scanners";
import { applyPrefsToHuman } from "../preferences";
import { equipOutfit } from "../jobs";
import { Species, registerSpecies } from "../mobs/species";
import { SpeciesTrait } from "../mobs/species_defines";
import { Trait } from "../../engine/traits";
import { namesFile } from "../strings";
import { SSticker } from "../ticker";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const DWARF_ICONS = "icons/vm/dwarf";
const ETHANOL = "/datum/reagent/consumable/ethanol";

// ---- Nol, the secret language of the dwarfs (language/dwarvish.dm) ----
defineType("/datum/language/dwarvish", "/datum/language", {
  name: "Nol",
  desc: "The secret language of the Dwarves.",
  speechVerb: "says",
  askVerb: "inquiries",
  exclaimVerb: "tantrums",
  key: "5",
  flags: 2, // TONGUELESS_SPEECH
  spaceChance: 30,
  syllables: [
    "kulet", "alak", "bidok", "urist", "anam", "gatal", "bemong", "gost",
    "izeg", "ontak", "berim", "ibruk", "kogan", "usan", "tosid", "feb", "gostang", "ermith", "toth", "biban",
    "ugog", "ish", "robek", "olmul", "nokzam", "emuth", "fer", "uvel", "agek", "ucat", "enir", "ugath", "etang", "uroth",
    "erong", "osed", "nazush", "atrid", "erith", "kalur", "tholtod", "thol", "todir", "melbil", "dishmab", "atul", "etul", "stul",
  ],
  icon: `${DWARF_ICONS}/misc/language.dmi`,
  iconState: "dwarf",
  defaultPriority: 90,
});

// ---- Lava dwarfs (species_types/dwarf.dm, tgstation PR #27761) ----
// Short, sturdy, slow, they see in the dark and run on booze: the alcohol vessel heals them while it's full and
// makes them miserable when it's empty. Not playable from character setup, only through the strange portal in
// their fortress.
defineType("/datum/species/dwarf", "/datum/species", {
  name: "Dwarf",
  id: "dwarf",
  defaultColor: "FFFFFF",
  // EYECOLOR, HAIR, FACEHAIR, LIPS and NO_UNDERWEAR
  speciesTraits: [SpeciesTrait.Eyecolor, SpeciesTrait.Hair, SpeciesTrait.Facehair, SpeciesTrait.Lips, SpeciesTrait.NoUnderwear],
  inherentTraits: [Trait.NoBreath],
  mutantBodyparts: ["tail_human", "ears", "wings"],
  defaultFeatures: { mcolor: "FFF", tail_human: "None", ears: "None", wings: "None" },
  useSkintones: 1,
  // face_y_offset -3 (eyes and lips) and hair_y_offset -4; the beard isn't moved
  offsetFeatures: { face: [0, -3], hair: [0, -4] },
  // fits surprisingly well, so why add more icons?
  damageOverlayType: "monkey",
  skinnedType: { $type: "/obj/item/stack/sheet/animalhide/human" },
  speedmod: 1,
  brutemod: 0.9,
  coldmod: 0.85,
  punchdamagehigh: 11,
  mutantOrgans: [{ $type: "/obj/item/organ/alcoholvessel" }],
  mutanteyes: { $type: "/obj/item/organ/eyes/night_vision" },
  changesourceFlags: 0,
});
/** /datum/species/dwarf */
class DwarfSpecies extends Species {
  override languages = ["dwarvish"];
  override limbsIcon = `${DWARF_ICONS}/mob/human_parts_greyscale`;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.facialHairStyle = pick(["Beard (Dwarf)", "Beard (Very Long)", "Beard (Full)"]);
    C.updateIcon();
  }
  override randomName(): string {
    return `${pick(namesFile("dwarf_first"))} ${pick(namesFile("dwarf_last"))}`;
  }
}
registerSpecies("/datum/species/dwarf", DwarfSpecies);

/** Every dwarf that came through a portal (GLOB.dwarves_list), for the mandate scepter */
const dwarfList = new Set<Human>();
export function dwarves(): Human[] {
  for (const d of dwarfList) if (d.destroyed) dwarfList.delete(d);
  return [...dwarfList];
}

export const isDwarf = (m: unknown): m is Human => m instanceof Human && m.speciesId === "dwarf";

// ---- The alcohol vessel (surgery/organs/dwarf_organ.dm) ----
defineType("/obj/item/organ/alcoholvessel", "/obj/item/organ", {
  name: "adamantine infused lungs",
  iconState: "plasma",
  wClass: 3,
  zone: "chest",
  slot: "dwarf_organ",
});

/** essentially the opposite of the xeno's plasma vessel, but with alcohol */
export class AlcoholVessel extends Organ {
  override type = "/obj/item/organ/alcoholvessel";
  storedAlcohol = 250;
  maxAlcohol = 500;
  healRate = 0.5;
  alcoholRate = 10;
  /** Beard sense, every 3.5 seconds */
  cooldown = 3500;
  private nextPulse = 0;

  /** prepare_eat(): it's still full of booze */
  override prepareEat(eater?: Human) {
    const S = super.prepareEat(eater) as (Item & { reagents?: { add(p: string, n: number): number } | null }) | null;
    S?.reagents?.add(ETHANOL, this.storedAlcohol / 10);
    return S;
  }

  override onLife() {
    super.onLife();
    const owner = this.owner as Human | null;
    if (!owner) return;
    const t = owner.getTurf();
    if (!t) return;
    // BEARD SENSE
    if (world.time >= this.nextPulse) {
      this.nextPulse = world.time + this.cooldown;
      mineralScanPulse(t);
    }
    this.miasma(owner, t);
    this.booze(owner);
  }

  /** Dead bodies and blood in sight turn a dwarf's stomach */
  miasma(owner: Human, t: Turf) {
    let counter = 0;
    const r = 7;
    const mask = world.visibleMask(t.x, t.y, t.z, r, r);
    const w = r * 2 + 1;
    for (let my = 0; my < w; my++) {
      for (let mx = 0; mx < w; mx++) {
        if (!mask[my * w + mx]) continue;
        const v = world.turfAt(t.x - r + mx, t.y + r - my, t.z);
        if (!v) continue;
        for (const c of v.contents) {
          if (c instanceof Human && c.stat === Stat.Dead) counter += 10;
          else if (c.isType("/obj/effect/decal/cleanable/blood/gibs")) counter += 1;
          else if (c.isType("/obj/effect/decal/cleanable/blood")) counter += 0.1;
        }
      }
    }
    const say = (cls: string, msg: string) => owner.toChat(`<span class='${cls}'>${msg}</span>`);
    // switch(miasma_counter) with DM's inclusive ranges: a count between them (25.5) matches none
    if (counter >= 11 && counter <= 25) {
      if (prob(5)) say("danger", "Someone should really clean up in here!");
    } else if (counter >= 26 && counter <= 50) {
      if (prob(5)) {
        say("danger", "The stench makes you queasy.");
        if (prob(5)) owner.vomit(20);
      }
    } else if (counter >= 51 && counter <= 75) {
      if (prob(10)) {
        say("danger", "By Armok! You won't be able to keep ale down at all!");
        if (prob(10)) owner.vomit(20);
      }
    } else if (counter >= 76 && counter <= 100) {
      if (prob(15)) {
        say("userdanger", "You can't live in such filth!");
        if (prob(15)) {
          owner.adjustToxLoss(6);
          owner.vomit(20);
        }
      }
    }
  }

  /** Booze tops the vessel up, a full one heals, an empty one hurts */
  booze(owner: Human) {
    for (const r of owner.reagents?.list ?? []) {
      if (!(r instanceof EthanolReagent)) continue;
      this.storedAlcohol = Math.min(this.maxAlcohol, this.storedAlcohol + r.boozepwr / 50);
    }
    this.storedAlcohol -= this.alcoholRate * 0.025;
    if (this.storedAlcohol > 400) {
      owner.adjustBruteLoss(-this.healRate);
      owner.adjustFireLoss(-this.healRate);
      owner.adjustOxyLoss(-this.healRate);
      owner.adjustCloneLoss(-this.healRate);
    }
    if (!prob(5)) return;
    // switch(stored_alcohol) with DM's inclusive ranges. Nothing stops the vessel draining below 0, and below 0 (or
    // between two ranges, at 24.5) none of them matches
    const s = this.storedAlcohol;
    const within = (lo: number, hi: number) => s >= lo && s <= hi;
    if (within(0, 24)) {
      owner.toChat("<span class='userdanger'>DAMNATION INCARNATE, WHY AM I CURSED WITH THIS DRY-SPELL? I MUST DRINK.</span>");
      owner.adjustToxLoss(35);
    } else if (within(25, 50)) owner.toChat("<span class='danger'>Oh Armok, I need some brew!</span>");
    else if (within(51, 75)) owner.toChat("<span class='warning'>Your body aches, you need to get ahold of some booze...</span>");
    else if (within(76, 100)) owner.toChat("<span class='notice'>A pint of ale would really hit the spot right now.</span>");
    else if (within(101, 150)) owner.toChat("<span class='notice'>You feel like you could use a good brew.</span>");
  }
}
registerType("/obj/item/organ/alcoholvessel", AlcoholVessel);

// ---- Dwarven clothes (clothing/dwarf_clothes.dm), only dwarfs fit in them ----
const dwarfOnly = { speciesClothingWhitelist: ["dwarf"] };
defineType("/obj/item/clothing/under/dwarf", "/obj/item/clothing/under", {
  name: "dwarf tunic",
  icon: `${DWARF_ICONS}/obj/clothing/uniforms.dmi`,
  alternateWornIcon: `${DWARF_ICONS}/mob/uniform.dmi`,
  iconState: "dwarf",
  itemState: "dwarf",
  itemColor: "dwarf",
  ...dwarfOnly,
});
defineType("/obj/item/clothing/shoes/dwarf", "/obj/item/clothing/shoes", {
  name: "dwarf shoes",
  desc: "A pair of dwarven boots.",
  icon: `${DWARF_ICONS}/obj/clothing/shoes.dmi`,
  alternateWornIcon: `${DWARF_ICONS}/mob/feet.dmi`,
  iconState: "dwarf",
  itemState: "dwarf",
  itemColor: "dwarf",
  ...dwarfOnly,
});
defineType("/obj/item/clothing/gloves/dwarf", "/obj/item/clothing/gloves", {
  name: "dwarven gloves",
  desc: "Great for holding pickaxes.",
  icon: `${DWARF_ICONS}/obj/clothing/gloves.dmi`,
  alternateWornIcon: `${DWARF_ICONS}/mob/hands.dmi`,
  iconState: "dwarf",
  itemState: "dwarf",
  itemColor: "dwarf",
  ...dwarfOnly,
});
defineType("/obj/item/clothing/head/helmet/dwarf", "/obj/item/clothing/head/helmet", {
  name: "dwarven helm",
  desc: "Protects the head from tantrums.",
  icon: `${DWARF_ICONS}/obj/clothing/hats.dmi`,
  alternateWornIcon: `${DWARF_ICONS}/mob/head.dmi`,
  iconState: "dwarf",
  itemState: "dwarf",
  ...dwarfOnly,
});
defineType("/obj/item/clothing/suit/armor/vest/dwarf", "/obj/item/clothing/suit/armor/vest", {
  name: "dwarven armor",
  desc: "Great for stopping sponges.",
  icon: `${DWARF_ICONS}/obj/clothing/suits.dmi`,
  alternateWornIcon: `${DWARF_ICONS}/mob/suit.dmi`,
  iconState: "dwarf",
  itemState: "dwarf",
  bodyPartsCovered: BodyCover.Chest | BodyCover.Groin | BodyCover.Arms,
  coldProtection: BodyCover.Chest | BodyCover.Groin | BodyCover.Arms,
  heatProtection: BodyCover.Chest | BodyCover.Groin | BodyCover.Arms,
  armor: { melee: 50, bullet: 10, laser: 10, energy: 10, bomb: 0, bio: 0, rad: 0, fire: 80, acid: 80 },
  stripDelay: 8000,
  putOnDelay: 6000,
  ...dwarfOnly,
});

defineType("/datum/outfit/dorf", "/datum/outfit", {
  name: "Dwarf Standard",
  uniform: "/obj/item/clothing/under/dwarf",
  shoes: "/obj/item/clothing/shoes/dwarf",
  back: "/obj/item/storage/backpack/satchel/leather",
});

// ---- Misc items ----
defineType("/obj/item/reagent_containers/food/drinks/wooden_mug", "/obj/item/reagent_containers/food/drinks", {
  name: "wooden mug",
  desc: "A mug for serving hearty brews.",
  icon: "icons/obj/drinks",
  iconState: "manlydorfglass",
  itemState: "manlydorfglass",
  spillable: true,
});
defineType("/obj/item/sword_hilt", "/obj/item", {
  name: "leather hilt",
  desc: "A handle made of leather, meant as base for a sword.",
});

// ---- The strange portal (ruins/lavalandruin_code/dwarfruin.dm) ----
// A ghost role spawner like the others (mob_spawn.ts): it's in the Spawners Menu, asks "Become a dwarf?", and every
// use takes one of its spawns. It stays when it runs out, waiting for a new dormitory to make room
const ARRIVAL = "<span class='notice'>You have arrived. After a journey from The Mountainhomes into the forbidding beyond. Your harsh trek has finally ended. A new chapter of Dwarven history begins at this place 'Koganusan' -Boatmurdered- Strike the Earth.<br><br>There's been rumors of a station occupied by Humans nearby. It's dangerous to fight them, so you probably shouldn't invade unless they really provoke you.<br>The rest of lavaland is rightfully the Dwarven peoples', and you should forge your own path for the empire, be it friendly or hostile.</span>";
export const DWARF_OBJECTIVE = "Make claim to these hellish lands, constructing a great fortress and mining the rock for its precious metals, in the name of the Dwarven people!";
defineType("/obj/machinery/migrant_spawner", "/obj/effect/mob_spawn/human", {
  name: "strange portal",
  desc: "A strange portal that acts as a gateway between this world and another. Strange pixelated images fade in and out inside the frame.",
  icon: `${DWARF_ICONS}/obj/device.dmi`,
  iconState: "dorfportal",
  anchored: true,
  density: false,
  mobName: "a dwarf",
  mobType: "/mob/living/carbon/human",
  roundstart: false,
  death: false,
  random: true,
  permanent: true,
  uses: 6,
  flavourText: ARRIVAL,
  assignedrole: "Dwarf",
  objectives: [DWARF_OBJECTIVE],
});

export class MigrantSpawner extends MobSpawn {
  override type = "/obj/machinery/migrant_spawner";
  dorfGear = "/datum/outfit/dorf";
  /** spawns_left */
  get spawnsLeft() {
    return this.uses;
  }
  set spawnsLeft(n: number) {
    this.uses = n;
  }

  override initialize() {
    super.initialize();
    // Roundstart portals are mentioned when the round starts, portals made later right away
    if (SSticker.phase === "playing") this.ghostMessage();
  }

  /** notify_ghosts: the fortress has room */
  ghostMessage() {
    notifyGhosts("A dwarven fortress is ready for a new wave of migrants.", { source: this, action: "attack", header: "Migrants wanted" });
  }

  override attackGhost(user: Mob): boolean {
    if (SSticker.phase !== "playing") return false;
    if (!this.uses) {
      user.toChat("There's no more room at the fortress for new migrants! Wait for them to build a new dormitory.");
      return true;
    }
    return super.attackGhost(user);
  }

  // The body is set up once the player's in it: their own character (prefs.copy_to), made a dwarf
  override equip() {}
  override special(m: Living, player: import("../../net/player").Player | null) {
    if (!(m instanceof Human) || !player) return;
    applyPrefsToHuman(m, player);
    m.setSpecies("dwarf");
    equipOutfit(m, this.dorfGear);
    m.realName = m.name = m.species.randomName(m.gender);
    m.toChat(`<b>Objective #1</b>: ${e(DWARF_OBJECTIVE)}`);
    dwarfList.add(m);
    log(LogCategory.Game, `${player.userkey} migrated through ${this.name} as ${m.realName}`);
  }

  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (isDwarf(user)) {
      user.toChat("You wouldn't dare.");
      return true;
    }
    return super.attackBy(item, user, params);
  }
}
registerType("/obj/machinery/migrant_spawner", MigrantSpawner);

world.events.on("roundStart", () => {
  for (const p of world.instancesOf(MigrantSpawner)) p.ghostMessage();
});

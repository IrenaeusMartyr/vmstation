// Lavaland dwarfs, ported from tgstation PR #27761 ("Adds Lavaland dwarfs", AGPLv3; its sprites are CC-BY-SA 3.0,
// see client/public/assets/icons/vm/dwarf). A strange portal in a ruined fortress lets ghosts migrate in as dwarfs,
// who speak Nol, see in the dark, smell ore through their beards and run on booze stored in an alcohol vessel
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { Organ } from "../medical/organs";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { REAGENTS } from "../reagents/holder";
import { mineralScanPulse } from "../items/scanners";
import { applyPrefsToHuman } from "../preferences";
import { equipOutfit } from "../jobs";
import { getSpecies } from "../mobs/species";
import { SSticker } from "../ticker";
import { prob } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const DWARF_ICONS = "icons/vm/dwarf";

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
  cooldown = 35;
  private nextPulse = 0;

  override onLife(owner: Human) {
    super.onLife(owner);
    const t = owner.getTurf();
    if (!t) return;
    // BEARD SENSE
    if (Date.now() >= this.nextPulse) {
      this.nextPulse = Date.now() + this.cooldown * 100;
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
    if (counter >= 11 && counter <= 25) {
      if (prob(5)) say("danger", "Someone should really clean up in here!");
    } else if (counter > 25 && counter <= 50) {
      if (prob(5)) {
        say("danger", "The stench makes you queasy.");
        if (prob(5)) owner.vomit(20);
      }
    } else if (counter > 50 && counter <= 75) {
      if (prob(10)) {
        say("danger", "By Armok! You won't be able to keep ale down at all!");
        if (prob(10)) owner.vomit(20);
      }
    } else if (counter > 75 && counter <= 100) {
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
      if (!r.path.startsWith("/datum/reagent/consumable/ethanol")) continue;
      const pwr = REAGENTS.get(r.path)?.boozepwr ?? 0;
      this.storedAlcohol = Math.min(this.maxAlcohol, this.storedAlcohol + pwr / 50);
    }
    this.storedAlcohol -= this.alcoholRate * 0.025;
    if (this.storedAlcohol > 400) {
      owner.adjustBruteLoss(-this.healRate);
      owner.adjustFireLoss(-this.healRate);
      owner.adjustOxyLoss(-this.healRate);
      owner.adjustCloneLoss(-this.healRate);
    }
    if (!prob(5)) return;
    const s = this.storedAlcohol;
    if (s < 25) {
      owner.toChat("<span class='userdanger'>DAMNATION INCARNATE, WHY AM I CURSED WITH THIS DRY-SPELL? I MUST DRINK.</span>");
      owner.adjustToxLoss(35);
    } else if (s <= 50) owner.toChat("<span class='danger'>Oh Armok, I need some brew!</span>");
    else if (s <= 75) owner.toChat("<span class='warning'>Your body aches, you need to get ahold of some booze...</span>");
    else if (s <= 100) owner.toChat("<span class='notice'>A pint of ale would really hit the spot right now.</span>");
    else if (s <= 150) owner.toChat("<span class='notice'>You feel like you could use a good brew.</span>");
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
  bodyPartsCovered: 1 | 2 | 8 | 16, // CHEST|GROIN|ARMS
  coldProtection: 1 | 2 | 8 | 16,
  heatProtection: 1 | 2 | 8 | 16,
  armor: { melee: 50, bullet: 10, laser: 10, energy: 10, bomb: 0, bio: 0, rad: 0, fire: 80, acid: 80 },
  stripDelay: 80,
  putOnDelay: 60,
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
  icon: "icons/obj/drinks.dmi",
  iconState: "manlydorfglass",
  itemState: "manlydorfglass",
  spillable: true,
});
defineType("/obj/item/sword_hilt", "/obj/item", {
  name: "leather hilt",
  desc: "A handle made of leather, meant as base for a sword.",
});

// ---- The strange portal (ruins/lavalandruin_code/dwarfruin.dm) ----
defineType("/obj/machinery/migrant_spawner", "/obj/machinery", {
  name: "strange portal",
  desc: "A strange portal that acts as a gateway between this world and another. Strange pixelated images fade in and out inside the frame.",
  icon: `${DWARF_ICONS}/obj/device.dmi`,
  iconState: "dorfportal",
  anchored: true,
  density: false,
  usePower: 0,
});

const ARRIVAL = "<span class='notice'>You have arrived. After a journey from The Mountainhomes into the forbidding beyond. Your harsh trek has finally ended. A new chapter of Dwarven history begins at this place 'Koganusan' -Boatmurdered- Strike the Earth.<br><br>There's been rumors of a station occupied by Humans nearby. It's dangerous to fight them, so you probably shouldn't invade unless they really provoke you.<br>The rest of lavaland is rightfully the Dwarven peoples', and you should forge your own path for the empire, be it friendly or hostile.</span>";
export const DWARF_OBJECTIVE = "Make claim to these hellish lands, constructing a great fortress and mining the rock for its precious metals, in the name of the Dwarven people!";

export class MigrantSpawner extends Machinery {
  override type = "/obj/machinery/migrant_spawner";
  spawnsLeft = 6;
  dorfGear = "/datum/outfit/dorf";

  override initialize() {
    super.initialize();
    // Roundstart portals are mentioned when the round starts, portals made later right away
    if (SSticker.phase === "playing") this.ghostMessage();
  }

  /** notify_ghosts: the fortress has room */
  ghostMessage() {
    for (const p of world.players) {
      if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>A dwarven fortress is ready for a new wave of migrants. Click the ${e(this.name)} at ${e(this.getTurf()?.area.name ?? "lavaland")} to migrate.</span>`);
    }
  }

  override attackGhost(user: Mob): boolean {
    if (SSticker.phase !== "playing") return false;
    if (!this.spawnsLeft) {
      user.toChat("There's no more room at the fortress for new migrants! Wait for them to build a new dormitory.");
      return true;
    }
    const player = [...world.players].find((p) => p.mob === user);
    if (!player) return false;
    this.spawnsLeft--;
    this.spawnDorf(player);
    return true;
  }

  spawnDorf(player: import("../../net/player").Player): Human | null {
    const t = this.getTurf();
    if (!t) return null;
    const m = world.spawn<Human>("/mob/living/carbon/human", t);
    // prefs.copy_to(): their own character, then made a dwarf
    applyPrefsToHuman(m, player);
    m.setSpecies("dwarf");
    player.setMob(m);
    equipOutfit(m, this.dorfGear);
    m.realName = m.name = getSpecies("dwarf").randomName!(m.gender);
    m.toChat(ARRIVAL);
    m.job = "Dwarf";
    (m as Human & { memory?: string }).memory = `Objective: ${DWARF_OBJECTIVE}`;
    m.toChat(`<b>Objective #1</b>: ${e(DWARF_OBJECTIVE)}`);
    dwarfList.add(m);
    log(LogCategory.Game, `${player.ckey} migrated through ${this.name} as ${m.realName}`);
    return m;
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

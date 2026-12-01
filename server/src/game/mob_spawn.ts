// Mob spawners. Ported from modules/awaymissions/corpse.dm and game/objects/structures/ghost_role_spawners.dm:
// corpses placed by mappers come into being dead (in their outfit, with their damage), and ghost role spawners
// (ash walker eggs, golem shells, hermits, the free golem ship, lifebringers...) wait for a ghost to click them
// and become that person, with the role's flavour text
import { world } from "../engine/world";
import { escapeHtml } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Obj } from "../engine/obj";
import { registerType } from "../engine/registry";
import { resolvedVars, typeExists, defineType } from "../engine/typetree";
import { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { Observer } from "./mobs/observer";
import { equipOutfit } from "./jobs";
import { SSticker } from "./ticker";
import { pick } from "./util";
import { log, LogCategory } from "../log";

const e = escapeHtml;
/** Species ids that the port names differently from the original */
const SPECIES_ALIASES: Record<string, string> = { ashlizard: "ashwalker" };
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// Anything can ask for a species change by event (lichdom, golem shells...)
world.events.on("setSpecies", (m: Mob, id: string) => {
  if (m instanceof Human) m.setSpecies(id);
});

const OUTFIT_SLOTS = ["uniform", "rHand", "lHand", "suit", "shoes", "gloves", "ears", "glasses", "mask", "head", "belt", "rPocket", "lPocket", "back", "id", "neck", "suitStore"];

export class MobSpawn extends Obj {
  override type = "/obj/effect/mob_spawn";
  override anchored = true;
  mobType: unknown = null;
  mobName = "";
  mobGender: unknown = null;
  death = true;
  roundstart = true;
  instant = false;
  flavourText = "The mapper forgot to set this!";
  faction: unknown = null;
  permanent = false;
  random = false;
  uses = 1;
  bruteDamage = 0;
  oxyDamage = 0;
  burnDamage = 0;
  mobColor: string | null = null;
  assignedrole: string | null = null;
  showFlavour = true;
  ghostUsable = true;
  created = false;
  override initialize() {
    super.initialize();
    // Spawned mid-round (a legion dying, a crate opened): corpses appear right away
    if (this.instant || (this.roundstart && SSticker.phase === "playing")) this.addTimer(() => this.create(null), 1);
    else if (this.ghostUsable && !this.roundstart) this.announce();
  }
  /** Map-loaded spawners: roundstart ones (corpses) fire straight away */
  lateInitialize() {
    if (this.roundstart && !this.created) this.create(null);
  }
  announce() {
    for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>A ${e(this.name)} is ready at ${e(this.getTurf()?.area.name ?? "somewhere")}. Click it to play as ${e(this.mobName || "them")}.</span>`);
  }
  override attackGhost(user: Mob) {
    if (SSticker.phase !== "playing" || !this.loc || !this.ghostUsable || this.roundstart) return false;
    if (!this.uses) return user.toChat("<span class='warning'>This spawner is out of charges!</span>"), true;
    const player = [...world.players].find((p) => p.mob === user);
    if (!player) return false;
    log(LogCategory.Game, `${player.ckey} became ${this.mobName || this.name}`);
    this.create(player);
    return true;
  }
  mobPath() {
    return pathOf(this.mobType) ?? (this.isType("/obj/effect/mob_spawn/human") ? "/mob/living/carbon/human" : null);
  }
  create(player: import("../net/player").Player | null) {
    const path = this.mobPath();
    const t = this.getTurf();
    if (!path || !t || !typeExists(path)) return;
    this.created = true;
    const m = world.spawn<Living>(path, t);
    if (!this.random) {
      if (this.mobName) m.name = m.realName = this.mobName;
      const g = pathOf(this.mobGender) ?? (this.mobGender as { $raw?: string } | null)?.$raw ?? null;
      if (m instanceof Human) m.gender = g ? (String(g).toLowerCase() as Human["gender"]) : pick(["male", "female"]);
    }
    const f = this.faction;
    if (f && m instanceof Living && "faction" in m) (m as Living & { faction: string[] }).faction = Array.isArray(f) ? f.map(String) : [String(f)];
    if (this.mobColor) m.color = this.mobColor;
    this.equip(m);
    if (this.death) m.death();
    m.adjustOxyLoss(this.oxyDamage);
    m.adjustBruteLoss(this.bruteDamage);
    m.adjustFireLoss(this.burnDamage);
    if (player) {
      player.setMob(m);
      if (this.showFlavour) m.toChat(this.flavourText);
      if (this.assignedrole && m instanceof Human) m.job = this.assignedrole;
    }
    if (this.uses > 0) this.uses--;
    if (!this.permanent && !this.uses) this.qdel();
  }
  equip(m: Living) {
    if (!(m instanceof Human)) return;
    const v = resolvedVars(this.type) as Record<string, unknown>;
    const species = pathOf(v.mobSpecies);
    if (species) {
      const id = (resolvedVars(species) as { id?: string }).id;
      if (id) m.setSpecies(SPECIES_ALIASES[id] ?? id);
    }
    m.underwear = m.undershirt = m.socks = "Nude";
    const outfit = pathOf(v.outfit);
    if (outfit && typeExists(outfit) && outfit !== "/datum/outfit") equipOutfit(m, outfit);
    // Per-spawner slot overrides (uniform = /obj/item/clothing/under/... and so on)
    const slotMap: Record<string, string> = { uniform: "w_uniform", suit: "wear_suit", shoes: "shoes", gloves: "gloves", ears: "ears", glasses: "glasses", mask: "wear_mask", head: "head", belt: "belt", back: "back", id: "wear_id", neck: "neck", rPocket: "r_store", lPocket: "l_store", suitStore: "s_store" };
    for (const k of OUTFIT_SLOTS) {
      const p = pathOf(v[k]);
      if (!p || !typeExists(p) || !slotMap[k]) continue;
      const slot = slotMap[k] as Parameters<Human["equipToSlot"]>[1];
      const old = m.slots[slot];
      if (old) {
        m.unequip(old, true);
        old.qdel();
      }
      m.equipToSlot(world.spawn(p, m), slot, true);
    }
    if (v.husk) m.husked = true;
    m.updateIcon();
  }
}

// ---- lava dwarfs ----
// A /vm/station species (issue #54) that isn't in character setup: dead players join as one from these pods
defineType("/obj/effect/mob_spawn/human/lava_dwarf", "/obj/effect/mob_spawn/human", {
  name: "dwarven stasis pod",
  desc: "An ancient pod carved from basalt. Something short and bearded sleeps inside.",
  icon: "icons/obj/machines/sleeper.dmi",
  iconState: "oldpod",
  density: true,
  roundstart: false,
  death: false,
  mobName: "",
  random: true,
  uses: 3,
  assignedrole: "Lava Dwarf",
  flavourText: "<span class='big bold'>You are a lava dwarf,</span><b> one of the stout folk who make their home on the lava planet. You walk through lava like carpet and heal while you're drunk, but you grow ill if you stay sober for long. Mine, brew, and build your hold. You are not part of the station's crew, and you don't remember anything from your past lives.</b>",
  uniform: "/obj/item/clothing/under/rank/miner/lavaland",
  shoes: "/obj/item/clothing/shoes/workboots/mining",
  back: "/obj/item/storage/backpack/explorer",
  belt: "/obj/item/storage/belt/mining",
});

export class LavaDwarfSpawn extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/lava_dwarf";
  override equip(m: Living) {
    if (m instanceof Human) {
      m.setSpecies("dwarf");
      m.realName = m.name = SPECIES_DWARF_NAME();
    }
    super.equip(m);
    if (m instanceof Human) {
      const pick = world.spawn("/obj/item/pickaxe", m.getTurf());
      m.putInHands(pick as never);
    }
  }
}
/** A dwarvish name: given name, then a clan */
function SPECIES_DWARF_NAME() {
  return `${pick(["Urist", "Kadol", "Bomrek", "Datan", "Ingish", "Olin", "Zuglar", "Asob", "Sodel", "Mafol", "Ast", "Tobul"])} ${pick(["Ironbeard", "Stoneshield", "Ashfist", "Magmaborn", "Deepdelver", "Cinderhand", "Basaltbrow", "Lavawalker"])}`;
}

registerType("/obj/effect/mob_spawn", MobSpawn);
registerType("/obj/effect/mob_spawn/human/lava_dwarf", LavaDwarfSpawn);

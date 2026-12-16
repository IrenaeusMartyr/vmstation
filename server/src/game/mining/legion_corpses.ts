// What a dead legion leaves behind (corpse/damaged/legioninfested in hivelord.dm): whoever it had taken, most often a
// miner, sometimes an ash walker, a golem, a clown or somebody stranger, in what they died wearing
import { registerType } from "../../engine/registry";
import { getDNA } from "../genetics/dna";
import { DWARFISM } from "../genetics/mutation";
import { MobSpawn } from "../mob_spawn";
import { Human } from "../mobs/human";
import type { Living } from "../mobs/living";
import { namesFile } from "../strings";
import { pick, pickWeight, prob } from "../util";

const CLOTHING = "/obj/item/clothing";
const CASH = "/obj/item/stack/spacecash/c1000";
const SURVIVAL_PEN = "/obj/item/reagent_containers/hypospray/medipen/survival";
const GOLEMS = ["adamantine", "plasma", "diamond", "gold", "silver", "plasteel", "titanium", "plastitanium"];

type Remains = { species?: string; gender?: string; outfit?: string; idJob?: string; name?: string; wearing?: Record<string, unknown> };

function miner(): Remains {
  const species = pickWeight({ "/datum/species/human": 70, "/datum/species/lizard": 26, "/datum/species/fly": 2, "/datum/species/plasmaman": 2 })!;
  const wearing: Record<string, unknown> = {};
  if (species === "/datum/species/plasmaman") {
    wearing.uniform = `${CLOTHING}/under/plasmaman`;
    wearing.head = `${CLOTHING}/head/helmet/space/plasmaman`;
    wearing.belt = "/obj/item/tank/internals/plasmaman/belt";
  } else {
    wearing.uniform = `${CLOTHING}/under/rank/cargo/miner/lavaland`;
    if (prob(4)) wearing.belt = pickWeight({ "/obj/item/storage/belt/mining": 2, "/obj/item/storage/belt/mining/alt": 2 });
    else if (prob(10)) wearing.belt = pickWeight({ "/obj/item/pickaxe": 8, "/obj/item/pickaxe/mini": 4, "/obj/item/pickaxe/silver": 2, "/obj/item/pickaxe/diamond": 1 });
    else wearing.belt = "/obj/item/tank/internals/emergency_oxygen/engi";
  }
  if (species !== "/datum/species/lizard") wearing.shoes = `${CLOTHING}/shoes/workboots/mining`;
  wearing.gloves = `${CLOTHING}/gloves/color/black`;
  wearing.mask = `${CLOTHING}/mask/gas/explorer`;
  if (prob(20)) wearing.suit = pickWeight({ [`${CLOTHING}/suit/hooded/explorer`]: 18, [`${CLOTHING}/suit/hooded/cloak/goliath`]: 2 });
  if (prob(30)) wearing.rPocket = pickWeight({ "/obj/item/stack/marker_beacon": 20, [CASH]: 7, [SURVIVAL_PEN]: 2, "/obj/item/borg/upgrade/modkit/damage": 1 });
  if (prob(10)) wearing.lPocket = pickWeight({ [CASH]: 7, [SURVIVAL_PEN]: 2, "/obj/item/borg/upgrade/modkit/cooldown": 1 });
  return { species, wearing };
}

function ashwalker(): Remains {
  const wearing: Record<string, unknown> = { uniform: `${CLOTHING}/under/costume/gladiator/ash_walker` };
  if (prob(95)) wearing.head = `${CLOTHING}/head/helmet/gladiator`;
  else {
    wearing.head = `${CLOTHING}/head/helmet/skull`;
    wearing.suit = `${CLOTHING}/suit/armor/bone`;
    wearing.gloves = `${CLOTHING}/gloves/bracer`;
  }
  if (prob(5)) wearing.back = pickWeight({ "/obj/item/twohanded/bonespear": 3, "/obj/item/twohanded/fireaxe/boneaxe": 2 });
  if (prob(10)) wearing.belt = "/obj/item/storage/belt/mining/primitive";
  if (prob(30)) wearing.rPocket = "/obj/item/kitchen/knife/combat/bone";
  if (prob(30)) wearing.lPocket = "/obj/item/kitchen/knife/combat/bone";
  return { species: "/datum/species/lizard/ashwalker", wearing };
}

function clown(): Remains {
  const backpack: Record<string, number> = {};
  if (prob(70)) {
    backpack[pick(["/obj/item/stamp/clown", "/obj/item/reagent_containers/spray/waterflower", "/obj/item/reagent_containers/food/snacks/grown/banana", "/obj/item/megaphone/clown",
      "/obj/item/reagent_containers/food/drinks/soda_cans/canned_laughter", "/obj/item/pneumatic_cannon/pie"])] = 1;
  }
  if (prob(30)) backpack["/obj/item/stack/sheet/mineral/bananium"] = Number(pickWeight({ "1": 3, "2": 2, "3": 1 }));
  const wearing: Record<string, unknown> = { belt: null, backpackContents: backpack };
  if (prob(10)) wearing.lPocket = pickWeight({ "/obj/item/bikehorn/golden": 3, "/obj/item/bikehorn/airhorn": 1 });
  if (prob(10)) wearing.rPocket = "/obj/item/implanter/sad_trombone";
  return { name: pick(namesFile("clown")), outfit: "/datum/outfit/job/clown", wearing };
}

function golem(): Remains {
  const glasses = `${CLOTHING}/glasses`;
  const wearing: Record<string, unknown> = {};
  if (prob(30)) wearing.glasses = pickWeight({ [`${glasses}/meson`]: 2, [`${glasses}/hud/health`]: 2, [`${glasses}/hud/diagnostic`]: 2, [`${glasses}/science`]: 2, [`${glasses}/welding`]: 2, [`${glasses}/night`]: 1 });
  if (prob(10)) wearing.belt = pick(["/obj/item/storage/belt/mining/vendor", "/obj/item/storage/belt/utility/full"]);
  if (prob(50)) wearing.neck = "/obj/item/bedsheet/rd/royal_cape";
  if (prob(10)) wearing.lPocket = pick(["/obj/item/crowbar/power", "/obj/item/wrench/power", "/obj/item/weldingtool/experimental"]);
  return { species: `/datum/species/golem/${pick(GOLEMS)}`, wearing };
}

/** The rarest four, of which any one legion could only have been one */
const STRANGERS: (() => Remains)[] = [
  () => ({
    species: "/datum/species/shadow",
    wearing: {
      rPocket: "/obj/item/reagent_containers/pill/shadowtoxin", neck: `${CLOTHING}/accessory/medal/plasma/nobel_science`, uniform: `${CLOTHING}/under/color/black`, shoes: `${CLOTHING}/shoes/sneakers/black`,
      suit: `${CLOTHING}/suit/toggle/labcoat`, glasses: `${CLOTHING}/glasses/blindfold`, back: "/obj/item/tank/internals/oxygen", mask: `${CLOTHING}/mask/breath`,
    },
  }),
  () => ({
    gender: "female",
    wearing: {
      uniform: `${CLOTHING}/under/costume/maid`, gloves: `${CLOTHING}/gloves/color/white`, shoes: `${CLOTHING}/shoes/laceup`, head: `${CLOTHING}/head/helmet/knight`, suit: `${CLOTHING}/suit/armor/riot/knight`,
      back: "/obj/item/shield/riot/buckler", belt: "/obj/item/nullrod/claymore", rPocket: "/obj/item/tank/internals/emergency_oxygen", mask: `${CLOTHING}/mask/breath`,
    },
  }),
  () => ({ idJob: "Operative", outfit: "/datum/outfit/syndicatecommandocorpse" }),
  () => ({
    wearing: {
      uniform: `${CLOTHING}/under/costume/roman`, suit: `${CLOTHING}/suit/hooded/cultrobes`, suitStore: "/obj/item/tome", rPocket: "/obj/item/restraints/legcuffs/bola/cult", lPocket: "/obj/item/melee/cultblade/dagger",
      glasses: `${CLOTHING}/glasses/hud/health/night/cultblind`,
      backpackContents: { "/obj/item/reagent_containers/glass/beaker/unholywater": 1, "/obj/item/cult_shift": 1, "/obj/item/flashlight/flare/culttorch": 1, "/obj/item/stack/sheet/runed_metal": 15 },
    },
  }),
];

const REMAINS: Record<string, () => Remains> = { miner, ashwalker, golem, clown, stranger: () => pick(STRANGERS)() };

export class LegionCorpse extends MobSpawn {
  override type = "/obj/effect/mob_spawn/human/corpse/damaged/legioninfested";
  override initialize() {
    const R = REMAINS[pickWeight({ miner: 66, ashwalker: 10, golem: 10, clown: 10, stranger: 4 })!]();
    this.mobSpecies = R.species ?? this.mobSpecies;
    this.mobGender = R.gender ?? this.mobGender;
    this.outfit = R.outfit ?? this.outfit;
    this.idJob = R.idJob ?? this.idJob;
    this.name = R.name ?? this.name;
    this.outfitVars = R.wearing ?? null;
    super.initialize();
  }
}

/** A dwarf legion's host was a dwarf */
export class DwarfLegionCorpse extends LegionCorpse {
  override type = "/obj/effect/mob_spawn/human/corpse/damaged/legioninfested/dwarf";
  override equip(m: Living) {
    super.equip(m);
    if (m instanceof Human) getDNA(m).addMutation(DWARFISM);
  }
}

registerType("/obj/effect/mob_spawn/human/corpse/damaged/legioninfested", LegionCorpse);
registerType("/obj/effect/mob_spawn/human/corpse/damaged/legioninfested/dwarf", DwarfLegionCorpse);

// Cargo bounties, against modules/cargo/bounty.dm, bounties/*.dm and bounty_console.dm. CentCom wants things: item
// bounties (their wanted types and rewards from the typetree), reagents, viruses of an exact stat, and more bounties
// for completing enough. Whatever matches on the supply shuttle is shipped (and deleted) when it reaches CentCom, and
// the reward is claimed from a bounty console into the cargo budget.
import { world } from "../../engine/world";
import { escapeHtml as e, HOLOGRAM_1, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, isSubtype } from "../../engine/typetree";
import { Computer } from "../machinery/computer";
import { openUI, type UIHost } from "../ui";
import { Paper } from "../items/paperwork";
import { departmentBudgets } from "../economy";
import { GAS_PATHS } from "../atmos/gas";
import type { AdvanceDisease } from "../disease/advance";
import type { Reagents } from "../reagents/holder";
import { pick, rand } from "../util";

/** The cargo console's printer cooldown, in milliseconds */
const PRINTER_TIMEOUT = 1000;

/** REF(): what the console's claim links point at */
let nextRef = 1;

type Shipped = Atom & { amount?: number; reagents?: Reagents | null };

/** /datum/bounty */
export abstract class Bounty {
  readonly ref = nextRef++;
  name = "";
  description = "";
  /** In credits */
  reward = 1000;
  claimed = false;
  highPriority = false;
  constructor(readonly type: string) {}
  /** completion_string(): shown on the console */
  completionString() {
    return "";
  }
  /** reward_string(): shown on the console */
  rewardString() {
    return `${this.reward} Credits`;
  }
  canClaim() {
    return !this.claimed;
  }
  /** claim(): when the claim button is clicked. Overridden for fancy rewards */
  claim() {
    if (!this.canClaim()) return;
    departmentBudgets.CAR += this.reward;
    this.claimed = true;
  }
  /** applies_to(): whether something on the cargo shuttle satisfies it */
  appliesTo(_O: Shipped) {
    return false;
  }
  /** ship(): called when something is shipped on the cargo shuttle */
  ship(_O: Shipped) {}
  /** compatible_with(): duplicates and incompatible bounties aren't both put on the list */
  compatibleWith(_other: Bounty) {
    return true;
  }
  /** mark_high_priority() */
  markHighPriority(scaleReward = 2) {
    if (this.highPriority) return;
    this.highPriority = true;
    this.reward = Math.floor(this.reward * scaleReward);
  }
}

/** The type paths of a typetree list var */
function typeList(x: unknown): string[] {
  return (Array.isArray(x) ? x : []).map((t) => (typeof t === "string" ? t : (t as { $type?: string })?.$type)).filter((t): t is string => !!t);
}
const pathOf = (x: unknown) => (typeof x === "string" ? x : (x as { $type?: string } | null)?.$type ?? null);

/** /datum/bounty/item: things of the wanted types, counted by the stack */
export class ItemBounty extends Bounty {
  requiredCount: number;
  shippedCount = 0;
  /** Types accepted for the bounty */
  readonly wantedTypes: string[];
  /** False makes it apply only to the strict types */
  readonly includeSubtypes: boolean;
  readonly excludeTypes: string[];
  constructor(type: string) {
    super(type);
    const v = resolvedVars(type);
    this.name = String(v.name ?? "");
    this.description = String(v.description ?? "");
    this.reward = Number(v.reward ?? 1000);
    this.requiredCount = Number(v.requiredCount ?? 1);
    this.wantedTypes = typeList(v.wantedTypes);
    this.includeSubtypes = v.includeSubtypes !== false;
    this.excludeTypes = typeList(v.excludeTypes);
  }
  override completionString() {
    return `${this.shippedCount}/${this.requiredCount}`;
  }
  override canClaim() {
    return super.canClaim() && this.shippedCount >= this.requiredCount;
  }
  override appliesTo(O: Shipped) {
    if (!this.includeSubtypes && !this.wantedTypes.includes(O.type)) return false;
    if (this.includeSubtypes && (!this.wantedTypes.some((t) => O.isType(t)) || this.excludeTypes.some((t) => O.isType(t)))) return false;
    if (O.flags1 & HOLOGRAM_1) return false;
    return this.shippedCount < this.requiredCount;
  }
  override ship(O: Shipped) {
    if (!this.appliesTo(O)) return;
    if (O.isType("/obj/item/stack")) this.shippedCount += O.amount ?? 0;
    else this.shippedCount += 1;
  }
  override compatibleWith(other: Bounty) {
    return this.type !== other.type;
  }
}

/** /datum/bounty/item/botany: five to ten of a plant, worth more the harder it is to grow */
class BotanyBounty extends ItemBounty {
  constructor(type: string) {
    super(type);
    const v = resolvedVars(type);
    this.description = `Central Command's head chef is looking to prepare a fine ${v.foodtype ?? "meal"} with ${this.name}. ${v.bonusDesc ?? ""}`;
    this.reward += (Number(v.multiplier) || 0) * 1000;
    this.requiredCount = rand(5, 10);
  }
}

/** /datum/bounty/item/slime */
class SlimeBounty extends ItemBounty {
  constructor(type: string) {
    super(type);
    this.description = `Nanotrasen's science lead is hunting for the rare and exotic ${this.name}. A bounty has been offered for finding it.`;
    this.reward += rand(0, 4) * 500;
  }
}

/** /datum/bounty/item/engineering/gas: a tank with enough of one gas. A full tank is 28 moles, but CentCom ignores that */
class GasTankBounty extends ItemBounty {
  readonly molesRequired: number;
  readonly gasType: string;
  constructor(type: string) {
    super(type);
    const v = resolvedVars(type);
    this.molesRequired = Number(v.molesRequired ?? 20);
    this.gasType = GAS_PATHS[pathOf(v.gasType) ?? "/datum/gas/pluoxium"];
  }
  override appliesTo(O: Shipped) {
    if (!super.appliesTo(O)) return false;
    const gases = (O as Shipped & { air: { gases: Record<string, number> } }).air.gases;
    if (!gases[this.gasType]) return false;
    return gases[this.gasType] >= this.molesRequired;
  }
}
/** /datum/bounty/item/engineering/energy_ball: not a miniball */
class EnergyBallBounty extends ItemBounty {
  override appliesTo(O: Shipped) {
    if (!super.appliesTo(O)) return false;
    return !(O as Shipped & { miniball: boolean }).miniball;
  }
}
/** /datum/bounty/item/assistant/bonfire: a lit one */
class BonfireBounty extends ItemBounty {
  override appliesTo(O: Shipped) {
    if (!super.appliesTo(O)) return false;
    return !!(O as Shipped & { burning: boolean }).burning;
  }
}
/** /datum/bounty/item/mech: the mech's wreckage is taken away so it doesn't explode */
class MechBounty extends ItemBounty {
  constructor(type: string) {
    super(type);
    this.description = `Upper management has requested one ${this.name} mech be sent as soon as possible. Ship it to receive a large payment.`;
  }
  override ship(O: Shipped) {
    if (!this.appliesTo(O)) return;
    if (O.isType("/obj/mecha")) (O as Shipped & { wreckage: string | null }).wreckage = null;
    super.ship(O);
  }
  override markHighPriority(scaleReward = 2) {
    super.markHighPriority(Math.max(scaleReward * 0.7, 1.2));
  }
}
/** /datum/bounty/item/syndicate_documents: a photocopy only of syndicate documents */
class SyndicateDocumentsBounty extends ItemBounty {
  override appliesTo(O: Shipped) {
    if (!super.appliesTo(O)) return false;
    if (O.isType("/obj/item/documents/photocopy")) {
      const copyType = (O as Shipped & { copyType?: string | null }).copyType;
      return !!copyType && (copyType === "/obj/item/documents/syndicate" || isSubtype(copyType, "/obj/item/documents/syndicate"));
    }
    return true;
  }
}

const SIMPLE_DRINK = ["/datum/reagent/consumable/ethanol/antifreeze", "/datum/reagent/consumable/ethanol/andalusia", "/datum/reagent/consumable/tea/arnold_palmer", "/datum/reagent/consumable/ethanol/b52", "/datum/reagent/consumable/ethanol/bananahonk", "/datum/reagent/consumable/ethanol/beepsky_smash", "/datum/reagent/consumable/ethanol/between_the_sheets", "/datum/reagent/consumable/ethanol/bilk", "/datum/reagent/consumable/ethanol/black_russian", "/datum/reagent/consumable/ethanol/bloody_mary", "/datum/reagent/consumable/ethanol/brave_bull", "/datum/reagent/consumable/ethanol/martini", "/datum/reagent/consumable/ethanol/cuba_libre", "/datum/reagent/consumable/ethanol/eggnog", "/datum/reagent/consumable/ethanol/erikasurprise", "/datum/reagent/consumable/ethanol/ginfizz", "/datum/reagent/consumable/ethanol/gintonic", "/datum/reagent/consumable/ethanol/grappa", "/datum/reagent/consumable/ethanol/grog", "/datum/reagent/consumable/ethanol/hooch", "/datum/reagent/consumable/ethanol/iced_beer", "/datum/reagent/consumable/ethanol/irishcarbomb", "/datum/reagent/consumable/ethanol/manhattan", "/datum/reagent/consumable/ethanol/margarita", "/datum/reagent/consumable/ethanol/gargle_blaster", "/datum/reagent/consumable/ethanol/rum_coke", "/datum/reagent/consumable/ethanol/screwdrivercocktail", "/datum/reagent/consumable/ethanol/snowwhite", "/datum/reagent/consumable/soy_latte", "/datum/reagent/consumable/cafe_latte", "/datum/reagent/consumable/ethanol/syndicatebomb", "/datum/reagent/consumable/ethanol/tequila_sunrise", "/datum/reagent/consumable/ethanol/manly_dorf", "/datum/reagent/consumable/ethanol/thirteenloko", "/datum/reagent/consumable/triple_citrus", "/datum/reagent/consumable/ethanol/vodkamartini", "/datum/reagent/consumable/ethanol/whiskeysoda", "/datum/reagent/consumable/ethanol/beer/green", "/datum/reagent/consumable/ethanol/demonsblood", "/datum/reagent/consumable/ethanol/crevice_spike", "/datum/reagent/consumable/ethanol/singulo", "/datum/reagent/consumable/ethanol/whiskey_sour"];
const COMPLEX_DRINK = ["/datum/reagent/consumable/ethanol/atomicbomb", "/datum/reagent/consumable/ethanol/bacchus_blessing", "/datum/reagent/consumable/ethanol/bastion_bourbon", "/datum/reagent/consumable/ethanol/booger", "/datum/reagent/consumable/ethanol/hippies_delight", "/datum/reagent/consumable/ethanol/drunkenblumpkin", "/datum/reagent/consumable/ethanol/fetching_fizz", "/datum/reagent/consumable/ethanol/goldschlager", "/datum/reagent/consumable/ethanol/manhattan_proj", "/datum/reagent/consumable/ethanol/narsour", "/datum/reagent/consumable/ethanol/neurotoxin", "/datum/reagent/consumable/ethanol/patron", "/datum/reagent/consumable/ethanol/quadruple_sec", "/datum/reagent/consumable/bluecherryshake", "/datum/reagent/consumable/doctor_delight", "/datum/reagent/consumable/ethanol/silencer", "/datum/reagent/consumable/ethanol/peppermint_patty", "/datum/reagent/consumable/ethanol/aloe", "/datum/reagent/consumable/pumpkin_latte"];
const CHEMICAL_SIMPLE = ["/datum/reagent/medicine/leporazine", "/datum/reagent/medicine/clonexadone", "/datum/reagent/medicine/mine_salve", "/datum/reagent/medicine/perfluorodecalin", "/datum/reagent/medicine/ephedrine", "/datum/reagent/medicine/diphenhydramine", "/datum/reagent/drug/space_drugs", "/datum/reagent/drug/crank", "/datum/reagent/blackpowder", "/datum/reagent/napalm", "/datum/reagent/firefighting_foam", "/datum/reagent/consumable/mayonnaise", "/datum/reagent/toxin/itching_powder", "/datum/reagent/toxin/cyanide", "/datum/reagent/toxin/heparin", "/datum/reagent/medicine/pen_acid", "/datum/reagent/medicine/atropine", "/datum/reagent/drug/aranesp", "/datum/reagent/drug/krokodil", "/datum/reagent/drug/methamphetamine", "/datum/reagent/teslium", "/datum/reagent/toxin/anacea", "/datum/reagent/pax"];
const CHEMICAL_COMPLEX = ["/datum/reagent/medicine/pyroxadone", "/datum/reagent/medicine/rezadone", "/datum/reagent/medicine/regen_jelly", "/datum/reagent/drug/bath_salts", "/datum/reagent/hair_dye", "/datum/reagent/consumable/honey", "/datum/reagent/consumable/frostoil", "/datum/reagent/toxin/slimejelly", "/datum/reagent/teslium/energized_jelly", "/datum/reagent/toxin/skewium", "/datum/reagent/toxin/mimesbane", "/datum/reagent/medicine/strange_reagent", "/datum/reagent/nitroglycerin", "/datum/reagent/medicine/rezadone", "/datum/reagent/toxin/zombiepowder", "/datum/reagent/toxin/ghoulpowder", "/datum/reagent/mulligan"];

/** /datum/bounty/reagent: a container with enough of one reagent */
class ReagentBounty extends Bounty {
  requiredVolume = 10;
  shippedVolume = 0;
  wantedReagent = "";
  /** New(): one of the possible reagents, named after it */
  protected choose(possible: string[], description: (name: string) => string, bonusSteps: number, step: number) {
    this.wantedReagent = pick(possible);
    this.name = String(resolvedVars(this.wantedReagent).name ?? "");
    this.description = description(this.name);
    this.reward += rand(0, bonusSteps) * step;
  }
  override completionString() {
    return `${Math.floor(this.shippedVolume)}/${this.requiredVolume} Units`;
  }
  override canClaim() {
    return super.canClaim() && this.shippedVolume >= this.requiredVolume;
  }
  override appliesTo(O: Shipped) {
    if (!O.isType("/obj/item/reagent_containers")) return false;
    if (!O.reagents || !O.reagents.has(this.wantedReagent)) return false;
    if (O.flags1 & HOLOGRAM_1) return false;
    return this.shippedVolume < this.requiredVolume;
  }
  override ship(O: Shipped) {
    if (!this.appliesTo(O)) return;
    this.shippedVolume += O.reagents!.get(this.wantedReagent)?.volume ?? 0;
    if (this.shippedVolume > this.requiredVolume) this.shippedVolume = this.requiredVolume;
  }
  override compatibleWith(other: Bounty) {
    if (!(other instanceof ReagentBounty)) return true;
    return this.wantedReagent !== other.wantedReagent;
  }
}
/** /datum/bounty/reagent/simple_drink. Don't worry about making this comprehensive */
class SimpleDrinkBounty extends ReagentBounty {
  constructor() {
    super("/datum/bounty/reagent/simple_drink");
    this.name = "Simple Drink";
    this.reward = 1500;
    this.choose(SIMPLE_DRINK, (n) => `CentCom is thirsty! Send a shipment of ${n} to CentCom to quench the company's thirst.`, 2, 500);
  }
}
/** /datum/bounty/reagent/complex_drink */
class ComplexDrinkBounty extends ReagentBounty {
  constructor() {
    super("/datum/bounty/reagent/complex_drink");
    this.name = "Complex Drink";
    this.reward = 4000;
    this.choose(COMPLEX_DRINK, (n) => `CentCom is offering a reward for talented mixologists. Ship a container of ${n} to claim the prize.`, 4, 500);
  }
}
/** /datum/bounty/reagent/chemical_simple: chemicals a single skilled chemist can mix. 4000 to 6000 credits */
class ChemicalSimpleBounty extends ReagentBounty {
  constructor() {
    super("/datum/bounty/reagent/chemical_simple");
    this.name = "Simple Chemical";
    this.reward = 4000;
    this.requiredVolume = 30;
    this.choose(CHEMICAL_SIMPLE, (n) => `CentCom is in desperate need of the chemical ${n}. Ship a container of it to be rewarded.`, 4, 500);
  }
}
/** /datum/bounty/reagent/chemical_complex: several departments or a pain to mix, so less of it. 6000 to 9750 credits */
class ChemicalComplexBounty extends ReagentBounty {
  constructor() {
    super("/datum/bounty/reagent/chemical_complex");
    this.name = "Rare Chemical";
    this.reward = 6000;
    this.requiredVolume = 20;
    this.choose(CHEMICAL_COMPLEX, (n) => `CentCom is paying premium for the chemical ${n}. Ship a container of it to be rewarded.`, 5, 750);
  }
}

/** /datum/bounty/virus: an advanced virus in a blood sample with one stat exactly at a value */
abstract class VirusBounty extends Bounty {
  shipped = false;
  statValue: number;
  abstract readonly statName: string;
  constructor(type: string) {
    super(type);
    this.reward = 5000;
    this.statValue = rand(4, 11);
    // rand(3) == 1
    if (rand(0, 3) === 1) this.statValue *= -1;
  }
  /** The rest of New(), once the subtype's stat name is set */
  named() {
    this.name = `Virus (${this.statName} of ${this.statValue})`;
    this.description = `Nanotrasen is interested in a virus with a ${this.statName} stat of exactly ${this.statValue}. Central Command will pay handsomely for such a virus.`;
    this.reward += rand(0, 4) * 500;
    return this;
  }
  override completionString() {
    return this.shipped ? "Shipped" : "Not Shipped";
  }
  override canClaim() {
    return super.canClaim() && this.shipped;
  }
  override appliesTo(O: Shipped) {
    if (this.shipped) return false;
    if (O.flags1 & HOLOGRAM_1) return false;
    // the || sits inside the istype(), so only the type is checked
    if (!O.isType("/obj/item/reagent_containers")) return false;
    const B = O.reagents!.list.find((R) => R.isType("/datum/reagent/blood"));
    if (!B) return false;
    for (const V of (B.data?.viruses as unknown[] | undefined) ?? []) {
      const D = V as AdvanceDisease;
      if (!(D.path === "/datum/disease/advance" || isSubtype(D.path, "/datum/disease/advance"))) continue;
      if (this.acceptsVirus(D)) return true;
    }
    return false;
  }
  override ship(O: Shipped) {
    if (!this.appliesTo(O)) return;
    this.shipped = true;
  }
  override compatibleWith(other: Bounty) {
    if (!(other instanceof VirusBounty)) return true;
    return this.type !== other.type || this.statValue !== other.statValue;
  }
  abstract acceptsVirus(A: AdvanceDisease): boolean;
}
class ResistanceVirusBounty extends VirusBounty {
  readonly statName = "resistance";
  acceptsVirus(A: AdvanceDisease) {
    return A.totalResistance() === this.statValue;
  }
}
class StageSpeedVirusBounty extends VirusBounty {
  readonly statName = "stage speed";
  acceptsVirus(A: AdvanceDisease) {
    return A.totalStageSpeed() === this.statValue;
  }
}
class StealthVirusBounty extends VirusBounty {
  readonly statName = "stealth";
  acceptsVirus(A: AdvanceDisease) {
    return A.totalStealth() === this.statValue;
  }
}
class TransmitVirusBounty extends VirusBounty {
  readonly statName = "transmissible";
  acceptsVirus(A: AdvanceDisease) {
    return A.totalTransmittable() === this.statValue;
  }
}
const VIRUS_BOUNTIES: Record<string, new (type: string) => VirusBounty> = {
  "/datum/bounty/virus/resistance": ResistanceVirusBounty,
  "/datum/bounty/virus/stage_speed": StageSpeedVirusBounty,
  "/datum/bounty/virus/stealth": StealthVirusBounty,
  "/datum/bounty/virus/transmit": TransmitVirusBounty,
};

/** /datum/bounty/more_bounties: complete enough bounties and CentCom issues new ones */
class MoreBounties extends Bounty {
  requiredBounties = 5;
  constructor() {
    super("/datum/bounty/more_bounties");
    this.name = "More Bounties";
    this.description = "Complete enough bounties and CentCom will issue new ones!";
    // number of bounties
    this.reward = 5;
  }
  override canClaim() {
    return super.canClaim() && completedBountyCount() >= this.requiredBounties;
  }
  override completionString() {
    return `${Math.min(this.requiredBounties, completedBountyCount())}/${this.requiredBounties} Bounties`;
  }
  override rewardString() {
    return `Up to ${this.reward} new bounties`;
  }
  override claim() {
    if (!this.canClaim()) return;
    this.claimed = true;
    for (let i = 0; i < this.reward; ++i) tryAddBounty(randomBounty());
  }
}

/** Item bounties that override a proc, by type */
const ITEM_BOUNTIES: [string, new (type: string) => ItemBounty][] = [
  ["/datum/bounty/item/engineering/gas", GasTankBounty],
  ["/datum/bounty/item/engineering/energy_ball", EnergyBallBounty],
  ["/datum/bounty/item/assistant/bonfire", BonfireBounty],
  ["/datum/bounty/item/mech", MechBounty],
  ["/datum/bounty/item/botany", BotanyBounty],
  ["/datum/bounty/item/slime", SlimeBounty],
  ["/datum/bounty/item/syndicate_documents", SyndicateDocumentsBounty],
];
/** new path */
export function newBounty(path: string): Bounty {
  if (path === "/datum/bounty/reagent/simple_drink") return new SimpleDrinkBounty();
  if (path === "/datum/bounty/reagent/complex_drink") return new ComplexDrinkBounty();
  if (path === "/datum/bounty/reagent/chemical_simple") return new ChemicalSimpleBounty();
  if (path === "/datum/bounty/reagent/chemical_complex") return new ChemicalComplexBounty();
  if (path === "/datum/bounty/more_bounties") return new MoreBounties();
  const virus = VIRUS_BOUNTIES[path];
  if (virus) return new virus(path).named();
  const item = ITEM_BOUNTIES.find(([base]) => path === base || isSubtype(path, base));
  return new (item?.[1] ?? ItemBounty)(path);
}
const newSubtype = (base: string) => newBounty(pick(subtypesOf(base)));

/** GLOB.bounties_list */
export const bounties: Bounty[] = [];

/** try_add_bounty(): false if it's incompatible with the current bounties */
export function tryAddBounty(newB: Bounty | null): boolean {
  if (!newB || !newB.name || !newB.description) return false;
  for (const B of bounties) if (!B.compatibleWith(newB) || !newB.compatibleWith(B)) return false;
  bounties.push(newB);
  return true;
}

/** random_bounty(): a new bounty of a random type, not added to the list */
export function randomBounty(): Bounty {
  switch (rand(1, 13)) {
    case 1:
      return newSubtype("/datum/bounty/item/assistant");
    case 2:
      return newSubtype("/datum/bounty/item/mech");
    case 3:
      return newSubtype("/datum/bounty/item/chef");
    case 4:
      return newSubtype("/datum/bounty/item/security");
    case 5:
      // rand(2) == 1
      return rand(0, 2) === 1 ? new SimpleDrinkBounty() : new ComplexDrinkBounty();
    case 6:
      return rand(0, 2) === 1 ? new ChemicalSimpleBounty() : new ChemicalComplexBounty();
    case 7:
      return newSubtype("/datum/bounty/virus");
    case 8:
      return newSubtype("/datum/bounty/item/science");
    case 9:
      return newSubtype("/datum/bounty/item/slime");
    case 10:
      return newSubtype("/datum/bounty/item/engineering");
    case 11:
      return newSubtype("/datum/bounty/item/mining");
    case 12:
      return newSubtype("/datum/bounty/item/medical");
    default:
      return newSubtype("/datum/bounty/item/botany");
  }
}

/** setup_bounties(): called lazily to fill the list with random bounties */
export function setupBounties() {
  // Subtype gens
  const easyAddListSubtypes: [string, number][] = [
    ["/datum/bounty/item/assistant", 2],
    ["/datum/bounty/item/mech", 1],
    ["/datum/bounty/item/chef", 2],
    ["/datum/bounty/item/security", 1],
    ["/datum/bounty/virus", 1],
    ["/datum/bounty/item/engineering", 1],
    ["/datum/bounty/item/mining", 2],
    ["/datum/bounty/item/medical", 2],
    ["/datum/bounty/item/botany", 2],
  ];
  for (const [theType, n] of easyAddListSubtypes) for (let i = 1; i <= n; i++) tryAddBounty(newSubtype(theType));
  // Strict type gens
  for (const strict of ["/datum/bounty/reagent/simple_drink", "/datum/bounty/reagent/complex_drink", "/datum/bounty/reagent/chemical_simple", "/datum/bounty/reagent/chemical_complex"]) tryAddBounty(newBounty(strict));
  // Dynamic gens
  for (let i = 0; i <= 1; i++) tryAddBounty(newSubtype(rand(1, 100) <= 50 ? "/datum/bounty/item/slime" : "/datum/bounty/item/science"));
  // Cutoff for non-low priority bounties
  pick(bounties).markHighPriority();
  // Low priority gens
  for (const low of ["/datum/bounty/item/alien_organs", "/datum/bounty/item/syndicate_documents", "/datum/bounty/item/adamantine", "/datum/bounty/item/trash", "/datum/bounty/more_bounties"]) tryAddBounty(newBounty(low));
}

/** completed_bounty_count() */
export function completedBountyCount() {
  return bounties.filter((B) => B.claimed).length;
}

/** bounty_ship_item_and_contents(): at CentCom, things for bounties are shipped and deleted. True if any matched */
export function bountyShipItemAndContents(AM: Atom, dryRun = false): boolean {
  if (!bounties.length) setupBounties();
  let matchedOne = false;
  for (const thing of AM.getAllContents().reverse()) {
    let matchedThis = false;
    for (const B of bounties) {
      if (!B.appliesTo(thing)) continue;
      matchedOne = true;
      matchedThis = true;
      if (!dryRun) B.ship(thing);
    }
    if (!dryRun && matchedThis) thing.qdel();
  }
  return matchedOne;
}

/** /obj/item/paper/bounty_printout: the unclaimed bounties */
export class BountyPrintout extends Paper {
  override type = "/obj/item/paper/bounty_printout";
  override initialize() {
    super.initialize();
    this.info = "## Nanotrasen Cargo Bounties\n";
    this.updateIcon();
    for (const B of bounties) {
      if (B.claimed) continue;
      this.info += `### ${B.name}\n- Reward: ${B.rewardString()}\n- Completed: ${B.completionString()}\n`;
    }
  }
}
registerType("/obj/item/paper/bounty_printout", BountyPrintout);

export class BountyConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/bounty";
  /** cooldown */
  printerReady = 0;
  uiKind = "browse";
  uiSize: [number, number] = [700, 600];
  override initialize() {
    super.initialize();
    this.printerReady = world.time + PRINTER_TIMEOUT;
  }
  /** print_paper() */
  printPaper() {
    world.spawn("/obj/item/paper/bounty_printout", this.loc);
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!bounties.length) setupBounties();
    openUI(user, this);
    return true;
  }
  private link(label: string, params: Record<string, unknown>) {
    return `<a href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
  }
  uiData() {
    let dat = `${this.link("Refresh", { refresh: 1 })}
	${this.link("Print Paper", { refresh: 1, choice: "Print" })}
	<p>Credits: <b>${departmentBudgets.CAR}</b></p>
	<table style="text-align:center;" border="1" cellspacing="0" width="100%">
	<tr><th>Name</th><th>Description</th><th>Reward</th><th>Completion</th><th>Status</th></tr>`;
    for (const B of bounties) {
      if (B.claimed) dat += "<tr style='background-color:#294675;'>";
      else if (B.canClaim()) dat += "<tr style='background-color:#4F7529;'>";
      else dat += "<tr style='background-color:#990000;'>";
      if (B.highPriority) dat += `<td><b>${e(B.name)}</b></td><td><b>High Priority:</b> ${e(B.description)}</td><td><b>${e(B.rewardString())}</b></td>`;
      else dat += `<td>${e(B.name)}</td><td>${e(B.description)}</td><td>${e(B.rewardString())}</td>`;
      dat += `<td>${e(B.completionString())}</td>`;
      if (B.claimed) dat += "<td>Claimed</td>";
      else if (B.canClaim()) dat += `<td>${this.link("Claim", { refresh: 1, choice: "Claim", d_rec: B.ref })}</td>`;
      else dat += "<td>Unclaimed</td>";
      dat += "</tr>";
    }
    dat += "</table>";
    return { html: dat };
  }
  uiAct(_user: Mob, action: string, ls: Record<string, unknown>) {
    if (action !== "topic") return false;
    switch (ls.choice) {
      case "Print":
        if (this.printerReady < world.time) {
          this.printerReady = world.time + PRINTER_TIMEOUT;
          this.printPaper();
        }
        break;
      case "Claim": {
        const B = bounties.find((b) => String(b.ref) === String(ls.d_rec));
        B?.claim();
        break;
      }
    }
    if (ls.refresh) this.playSound("terminal_type", 25, false);
    this.updateUsrDialog();
    return true;
  }
}
registerType("/obj/machinery/computer/bounty", BountyConsole);

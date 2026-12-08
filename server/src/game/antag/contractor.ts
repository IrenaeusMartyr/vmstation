// Syndicate contractors, ported from modules/antagonists/traitor/syndicate_contract.dm, traitor/equipment/contractor.dm,
// the contract half of datum_traitor.dm, the contract kit in storage/uplink_kits.dm and the contract uplink program
// (modular_computers/file_system/programs/antagonist/contract_uplink.dm). A traitor who buys the contract kit logs
// into its tablet to get kidnapping contracts: bring the target to the dropoff, call the extraction pod, put them
// inside, and get paid in telecrystals and a cut of the ransom. Contract rep buys extras from the contractor hub.
import { globalProc } from "../../engine/datum";
import { registerAntag } from "./antag";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { dirTo } from "@vmstation/shared";
import { Living } from "../mobs/living";
import { Carbon, Human, isBlockedTurf } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { ExtractionPod, SupplyPod, STYLE_SYNDICATE, launchPod } from "../cargo/supplypod";
import { HardDrive } from "../computers/hardware";
import { Program, link, registerProgram } from "../computers/programs";
import { Box } from "../items/fancy";
import type { Cigarette } from "../items/smoking";
import { Paper } from "../items/paperwork";
import { canHeartattack, setHeartattack } from "../medical/internal_organs/heart";
import { powerFail } from "../power/power_failure";
import { priorityAnnounce } from "../announce";
import { bankCardTalk, departmentBudgets, getAccount } from "../economy";
import { doSparks } from "../effects/effects";
import { pollGhosts } from "../ghost_poll";
import { equipOutfit, giveImportantForLife } from "../jobs";
import { stationName } from "../station_name";
import { mindOf, type Mind } from "../mind";
import type { Player } from "../../net/player";
import { ContractObjective, CustomObjective } from "./objective";
import { Traitor } from "./traitor";
import { pick, rand, shuffle } from "../util";

const e = escapeHtml;

/** CONTRACT_STATUS_* */
export enum ContractStatus {
  Inactive = 1,
  Active = 2,
  BountyConsoleActive = 3,
  Extracting = 4,
  Complete = 5,
  Aborted = 6,
}

/** CONTRACT_PAYOUT_*: how big a contract's bonus is */
enum ContractPayout {
  Large = 1,
  Medium = 2,
  Small = 3,
}

/** CONTRACT_UPLINK_PAGE_*: the contract uplink's two screens */
enum ContractUplinkPage {
  Contracts = "CONTRACTS",
  Hub = "HUB",
}

/** The contract uplink's actions */
enum ContractUplinkAction {
  Accept = "PRG_contract-accept",
  Login = "PRG_login",
  CallExtraction = "PRG_call_extraction",
  Abort = "PRG_contract_abort",
  RedeemTc = "PRG_redeem_TC",
  ClearError = "PRG_clear_error",
  Hub = "PRG_contractor_hub",
  HubBack = "PRG_hub_back",
  BuyHub = "buy_hub",
}

/** The sum of a traitor's contract payouts never starts below this */
const LOWEST_TC_THRESHOLD = 30;
/** How long a kidnapped victim is kept before being ransomed back: four minutes */
const VICTIM_RETURN_DELAY = 60 * 10 * 4;
const sleep = (deciseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, deciseconds * 100));

/** find_obstruction_free_location(): a random clear, non-space turf in range, optionally inside an area */
function findObstructionFreeLocation(range: number, center: Atom, specificArea: string | null = null): Turf | null {
  const T = center.getTurf();
  if (!T) return null;
  const possible: Turf[] = [];
  for (let dx = -range; dx <= range; dx++) {
    for (let dy = -range; dy <= range; dy++) {
      const found = world.turfAt(T.x + dx, T.y + dy, T.z);
      if (!found) continue;
      // Both a floor, and actually in the area
      if (specificArea && !found.area?.isType(specificArea)) continue;
      if (!found.isType("/turf/open/space") && !isBlockedTurf(found)) possible.push(found);
    }
  }
  return possible.length ? pick(possible) : null;
}

/** Everything a carbon carries, except the jumpsuit and shoes a human keeps on */
function strippableItems(M: Living): Item[] {
  const items = M.contents.filter((W): W is Item => W instanceof Item && !W.isType("/obj/item/organ") && !W.isType("/obj/item/implant") && !W.isType("/obj/item/bodypart"));
  if (!(M instanceof Human)) return items;
  return items.filter((W) => W !== M.slots.w_uniform && W !== M.slots.shoes);
}

// ---- contracts ----

/** /datum/syndicate_contract */
export class SyndicateContract {
  id = 0;
  status = ContractStatus.Inactive;
  readonly contract: ContractObjective;
  readonly ransom: number;
  private readonly victimBelongings: Item[] = [];

  /** New() and generate() */
  constructor(owner: Mind, type: ContractPayout, blacklist: readonly Mind[]) {
    this.contract = new ContractObjective(owner);
    this.contract.findTarget(null, blacklist);
    if (type === ContractPayout.Large) this.contract.payoutBonus = rand(9, 13);
    else if (type === ContractPayout.Medium) this.contract.payoutBonus = rand(6, 8);
    else this.contract.payoutBonus = rand(2, 4);
    this.contract.payout = rand(0, 2);
    this.contract.generateDropoff();
    this.ransom = 100 * rand(18, 45);
  }

  /** handle_extraction(): both at the dropoff with somewhere for the pod to land */
  handleExtraction(user: Living): boolean {
    if (!this.contract.target || !this.contract.dropoffCheck(user, this.contract.target.current)) return false;
    const freeLocation = findObstructionFreeLocation(3, user, this.contract.dropoff?.type ?? null);
    if (!freeLocation) return false;
    // We've got a valid location, launch
    this.launchExtractionPod(freeLocation);
    return true;
  }

  /** launch_extraction_pod(): the pod comes down to collect the victim */
  private launchExtractionPod(emptyPodTurf: Turf): void {
    const emptyPod = world.spawn<ExtractionPod>("/obj/structure/closet/supplypod/extractionpod", null);
    emptyPod.onEntered((pod, sent) => this.enterCheck(pod, sent));
    emptyPod.stayAfterDrop = true;
    emptyPod.reversing = true;
    emptyPod.explosionSize = [0, 0, 0, 1];
    emptyPod.leavingSound = "sound/effects/podwoosh.ogg";
    launchPod(emptyPodTurf, emptyPod);
  }

  /** enter_check(): the pod takes whoever was put inside */
  private enterCheck(pod: ExtractionPod, sentMob: Movable): void {
    if (!(sentMob instanceof Living)) return;
    const M = sentMob;
    const traitorData = this.contract.owner?.hasAntagDatum(Traitor);
    const contractor = traitorData?.contractor;
    if (!traitorData || !contractor) return;
    if (M === this.contract.target?.current) {
      contractor.contractTcToRedeem += this.contract.payout;
      if (M.stat !== Stat.Dead) contractor.contractTcToRedeem += this.contract.payoutBonus;
      this.status = ContractStatus.Complete;
      if (contractor.currentContract === this) contractor.currentContract = null;
      if (contractor.hub) contractor.hub.contractRep += 2;
    } else {
      // Sending a target that wasn't even yours is as good as just aborting it
      this.status = ContractStatus.Aborted;
      if (contractor.currentContract === this) contractor.currentContract = null;
    }
    if (M instanceof Carbon) {
      for (const W of strippableItems(M)) {
        M.unequip(W, true);
        W.forceMove(null);
        this.victimBelongings.push(W);
      }
    }
    // The pod returns
    pod.sendUp();
    // After the items are gone, at least give them what they need to live
    if (M instanceof Human) giveImportantForLife(M);
    void this.handleVictimExperience(M);
  }

  /** The ransom comes out of the cargo budget, and the contractor gets a cut on their ID's account */
  private async collectRansom(): Promise<void> {
    const pointsToCheck = departmentBudgets.CAR ?? 0;
    departmentBudgets.CAR = pointsToCheck - Math.min(pointsToCheck, this.ransom);
    priorityAnnounce("One of your crew was captured by a rival organisation - we've needed to pay their ransom to bring them back. As is policy we've taken a portion of the station's funds to offset the overall cost.", "", "sound/ai/attention", null, "Nanotrasen Asset Protection");
    await sleep(30);
    if (this.status !== ContractStatus.Complete) return;
    const H = this.contract.owner?.current;
    const C = H instanceof Human ? H.getIdCard() : null;
    const account = getAccount(C?.account);
    if (!account) return;
    account.balance += this.ransom * 0.35;
    bankCardTalk(account, `We've processed the ransom, agent. Here's your cut - your balance is now $${account.balance}.`);
  }

  /** handleVictimExperience(): off to holding, with a return trip in four minutes */
  private async handleVictimExperience(M: Living): Promise<void> {
    // Dead or alive, even if they weren't the target, they come back the same way
    globalProc.addTimer(() => this.returnVictim(M), VICTIM_RETURN_DELAY);
    if (M.stat !== Stat.Dead) {
      // Out of crit
      if (M instanceof Carbon) M.reagents.add("/datum/reagent/medicine/omnizine", 20);
      M.flashAct();
      M.confused += 10;
      M.blurEyes(5);
      M.toChat("<span class='warning'>You feel strange...</span>");
      await sleep(60);
      M.toChat("<span class='warning'>That pod did something to you...</span>");
      M.dizziness = Math.max(M.dizziness, 35);
      await sleep(65);
      M.toChat("<span class='warning'>Your head pounds... It feels like it's going to burst out your skull!</span>");
      M.flashAct();
      M.confused += 20;
      M.blurEyes(3);
      await sleep(30);
      M.toChat("<span class='warning'>Your head pounds...</span>");
      await sleep(100);
      M.flashAct();
      M.unconscious(200);
      M.toChat("<span class='reallybig hypnophrase'>A million voices echo in your head... <i>\"Your mind held many valuable secrets - we thank you for providing them. Your value is expended, and you will be ransomed back to your station. We always get paid, so it's only a matter of time before we ship you back...\"</i></span>");
      M.blurEyes(10);
      M.dizziness = Math.max(M.dizziness, 15);
      M.confused += 20;
    }
    // The station hears about it once the narrative has played out
    await this.collectRansom();
  }

  /** returnVictim(): a pod back to the dropoff, with their belongings */
  private returnVictim(M: Living): void {
    if (M.destroyed) return;
    const possibleDropLoc = (this.contract.dropoff?.turfs ?? []).filter((T) => !T.isType("/turf/open/space") && !T.isType("/turf/closed") && !isBlockedTurf(T));
    if (!possibleDropLoc.length) {
      M.toChat("<span class='reallybig hypnophrase'>A million voices echo in your head... <i>\"Seems where you got sent here from won't be able to handle our pod... You will die here instead.\"</i></span>");
      if (M instanceof Carbon && canHeartattack(M)) setHeartattack(M, true);
      return;
    }
    const returnPod = world.spawn<SupplyPod>("/obj/structure/closet/supplypod", null);
    returnPod.bluespace = true;
    returnPod.explosionSize = [0, 0, 0, 0];
    returnPod.setStyle(STYLE_SYNDICATE);
    doSparks(8, M);
    M.visibleMessage(`<span class='notice'>${e(M.name)} vanishes...</span>`);
    const T = M.getTurf();
    for (const W of strippableItems(M)) {
      M.unequip(W, true);
      W.forceMove(T);
    }
    for (const W of this.victimBelongings) W.forceMove(returnPod);
    M.forceMove(returnPod);
    M.flashAct();
    M.blurEyes(30);
    M.dizziness = Math.max(M.dizziness, 35);
    M.confused += 20;
    launchPod(pick(possibleDropLoc), returnPod);
  }
}

// ---- the contractor hub ----

/** /datum/contractor_item */
abstract class ContractorItem {
  abstract readonly name: string;
  abstract readonly desc: string;
  /** No item path means the purchase does something of its own */
  readonly item: string | null = null;
  /** The fontawesome icon the hub shows */
  readonly itemIcon: string = "fa-broadcast-tower";
  /** How many more a traitor can buy; -1 is unlimited */
  limited = -1;
  /** Cost in contract rep */
  abstract readonly cost: number;

  /** handle_purchase(): the rep comes off, and items arrive in hand */
  async handlePurchase(hub: ContractorHub, user: Living): Promise<boolean> {
    if (hub.contractRep < this.cost) return false;
    hub.contractRep -= this.cost;
    if (this.limited >= 1) this.limited -= 1;
    else if (this.limited === 0) return false;
    hub.purchasedItems.push(this);
    if (this.item) {
      const itemToCreate = world.spawn<Item>(this.item, user.getTurf());
      if (user.putInHands(itemToCreate)) user.toChat("<span class='notice'>Your purchase materializes into your hands!</span>");
      else user.toChat("<span class='notice'>Your purchase materializes onto the floor.</span>");
    }
    return true;
  }
}

/** /datum/contractor_item/contractor_pinpointer */
class ContractorPinpointerItem extends ContractorItem {
  readonly name = "Contractor Pinpointer";
  readonly desc = "A pinpointer that finds targets even without active suit sensors. Due to taking advantage of an exploit within the system, it can't pinpoint to the same accuracy as the traditional models. Becomes permanently locked to the user that first activates it.";
  override readonly item = "/obj/item/pinpointer/crew/contractor";
  override readonly itemIcon = "fa-search-location";
  override limited = 2;
  readonly cost = 1;
}

/** /datum/contractor_item/fulton_extraction_kit */
class FultonExtractionKitItem extends ContractorItem {
  readonly name = "Fulton Extraction Kit";
  readonly desc = "For getting your target across the station to those difficult dropoffs. Place the beacon somewhere secure, and link the pack. Activating the pack on your target in space will send them over to the beacon - make sure they're not just going to run away though!";
  override readonly item = "/obj/item/storage/box/contractor/fulton_extraction";
  override readonly itemIcon = "fa-parachute-box";
  override limited = 1;
  readonly cost = 1;
}

/** /datum/contractor_item/contractor_partner */
class ContractorPartnerItem extends ContractorItem {
  readonly name = "Reinforcements";
  readonly desc = "Upon purchase we'll contact available units in the area. Should there be an agent free, we'll send them down to assist you immediately. If no units are free, we give a full refund.";
  override readonly itemIcon = "fa-user-friends";
  override limited = 1;
  readonly cost = 2;
  partnerMind: Mind | null = null;

  override async handlePurchase(hub: ContractorHub, user: Living): Promise<boolean> {
    if (!(await super.handlePurchase(hub, user))) return false;
    user.toChat("<span class='notice'>The uplink vibrates quietly, connecting to nearby agents...</span>");
    const candidates = await pollGhosts(`Do you want to play as the Contractor Support Unit for ${user.realName}?`, 10);
    if (candidates.length) {
      this.spawnContractorPartner(user, pick(candidates));
      return true;
    }
    user.toChat("<span class='notice'>No available agents at this time, please try again later.</span>");
    // Refund, and the limit goes back
    this.limited += 1;
    hub.contractRep += this.cost;
    hub.purchasedItems.splice(hub.purchasedItems.indexOf(this), 1);
    return true;
  }

  /** spawn_contractor_partner(): a support agent in a syndicate pod next to the contractor */
  private spawnContractorPartner(user: Living, player: Player): void {
    const partner = world.spawn<Human>("/mob/living/carbon/human", null);
    equipOutfit(partner, "/datum/outfit/contractor_partner");
    // Their cigarette comes pre-lit
    const cig = partner.slots.wear_mask;
    // Checked by type path: this module loads before the smoking code can
    if (cig?.isType("/obj/item/clothing/mask/cigarette")) (cig as Cigarette).light();
    const arrivalPod = world.spawn<SupplyPod>("/obj/structure/closet/supplypod", null);
    arrivalPod.setStyle(STYLE_SYNDICATE);
    arrivalPod.explosionSize = [0, 0, 0, 1];
    arrivalPod.bluespace = true;
    // We really want to send them: without a nice spot, land right on top of the contractor
    const freeLocation = findObstructionFreeLocation(2, user) ?? user.getTurf();
    partner.forceMove(arrivalPod);
    const ghost = player.mob;
    player.setMob(partner);
    if (ghost instanceof Observer) ghost.qdel();
    this.partnerMind = mindOf(partner);
    makeContractorSupport(this.partnerMind);
    partner.toChat(`\n<span class='alertwarning'>${e(user.realName)} is your superior. Follow any, and all orders given by them. You're here to support their mission only.</span>`);
    partner.toChat("<span class='alertwarning'>Should they perish, or be otherwise unavailable, you're to assist other active agents in this mission area to the best of your ability.</span>\n\n");
    if (freeLocation) launchPod(freeLocation, arrivalPod);
  }
}

/** /datum/contractor_item/blackout */
class BlackoutItem extends ContractorItem {
  readonly name = "Blackout";
  readonly desc = "Request Syndicate Command to distrupt the station's powernet. Disables power across the station for a short duration.";
  override readonly itemIcon = "fa-bolt";
  override limited = 2;
  readonly cost = 3;

  override async handlePurchase(hub: ContractorHub, user: Living): Promise<boolean> {
    if (!(await super.handlePurchase(hub, user))) return false;
    powerFail(35, 50);
    priorityAnnounce(`Abnormal activity detected in ${stationName()}'s powernet. As a precautionary measure, the station's power will be shut off for an indeterminate duration.`, "Critical Power Failure", "sound/ai/poweroff");
    return true;
  }
}

/** /datum/contractor_hub */
export class ContractorHub {
  contractRep = 0;
  readonly hubItems: ContractorItem[] = [];
  readonly purchasedItems: ContractorItem[] = [];

  /** create_hub_items(): one of each contractor item */
  createHubItems(): void {
    this.hubItems.push(new ContractorPinpointerItem(), new FultonExtractionKitItem(), new ContractorPartnerItem(), new BlackoutItem());
  }
}

/** The contract half of /datum/antagonist/traitor: the contracts, the payments and the hub */
export class ContractorData {
  currentContract: SyndicateContract | null = null;
  readonly assignedContracts: SyndicateContract[] = [];
  private readonly assignedTargets: Mind[] = [];
  contractTcPayedOut = 0;
  contractTcToRedeem = 0;
  hub: ContractorHub | null = null;

  constructor(private readonly owner: Mind) {}

  /** create_contracts(): six more contracts, worth at least 30 TC between them */
  createContracts(): void {
    const toGenerate = shuffle([ContractPayout.Large, ContractPayout.Medium, ContractPayout.Small, ContractPayout.Small, ContractPayout.Small, ContractPayout.Small]);
    let total = 0;
    let lowestPayingSum = 0;
    let lowestPayingContract: SyndicateContract | null = null;
    // Support contract generation happening multiple times
    let startIndex = this.assignedContracts.length + 1;
    for (const type of toGenerate) {
      const contractToAdd = new SyndicateContract(this.owner, type, this.assignedTargets);
      const contractPayoutTotal = contractToAdd.contract.payout + contractToAdd.contract.payoutBonus;
      if (contractToAdd.contract.target) this.assignedTargets.push(contractToAdd.contract.target);
      if (!lowestPayingContract || contractPayoutTotal < lowestPayingSum) {
        lowestPayingSum = contractPayoutTotal;
        lowestPayingContract = contractToAdd;
      }
      total += contractPayoutTotal;
      contractToAdd.id = startIndex++;
      this.assignedContracts.push(contractToAdd);
    }
    // The lowest paying contract makes up the difference
    if (lowestPayingContract && total < LOWEST_TC_THRESHOLD) lowestPayingContract.contract.payoutBonus += LOWEST_TC_THRESHOLD - total;
  }

  contractById(id: number): SyndicateContract | null {
    return this.assignedContracts.find((C) => C.id === id) ?? null;
  }

  /** contractor_round_end(): what the hub sold them, and the contracts they completed */
  roundEnd(): string {
    let result = "";
    let totalSpentRep = 0;
    const completedContracts = this.assignedContracts.filter((C) => C.status === ContractStatus.Complete).length;
    const tcTotal = this.contractTcPayedOut + this.contractTcToRedeem;
    let itemIcons = "";
    let supportUnit = "";
    for (const purchase of this.hub?.purchasedItems ?? []) {
      itemIcons += `<span class='tooltip_container' title='${e(`${purchase.name} - ${purchase.cost} Rep: ${purchase.desc}`)}'>[ <i class="fas ${purchase.itemIcon}"></i> ]</span>`;
      totalSpentRep += purchase.cost;
      // Reinforcements show who played them
      if (purchase instanceof ContractorPartnerItem && purchase.partnerMind) supportUnit += `<br><b>${e(purchase.partnerMind.key ?? "")}</b> played <b>${e(purchase.partnerMind.current?.name ?? "")}</b>, their contractor support unit.`;
    }
    if (this.hub?.purchasedItems.length) result += `<br>(used ${totalSpentRep} Rep) ${itemIcons}`;
    result += "<br>";
    if (completedContracts > 0) result += `Completed <span class='greentext'>${completedContracts}</span> ${completedContracts > 1 ? "contracts" : "contract"} for a total of <span class='greentext'>${tcTotal} TC</span>!${supportUnit}<br>`;
    return result;
  }
}

// ---- the support unit ----

/** /datum/antagonist/traitor/contractor_support: a reinforcement with its own basic datum for admin logging */
export class ContractorSupport extends Traitor {
  override type = "/datum/antagonist/traitor/contractor_support";
  override name = "Contractor Support Unit";
  // Already in the contractor's round end report
  override showInRoundend = false;
  override shouldEquip = false;

  protected override forgeTraitorObjectives(): void {
    const genericObjective = new CustomObjective(this.owner, "Follow your orders. Assist agents in this mission area.");
    genericObjective.name = "Follow Contractor's Orders";
    genericObjective.completed = true;
    this.objectives.push(genericObjective);
  }
}

/** make_Contractor_Support() */
function makeContractorSupport(mind: Mind): void {
  if (!mind.hasAntagDatum(ContractorSupport)) mind.addAntagDatum(new ContractorSupport());
}

// ---- the tablet ----

/** /obj/item/computer_hardware/hard_drive/small/syndicate: the user's contract data is baked into it */
export class SyndicateHardDrive extends HardDrive {
  override type = "/obj/item/computer_hardware/hard_drive/small/syndicate";
  traitorData: Traitor | null = null;
}

/** /datum/computer_file/program/contract_uplink */
export class ContractUplinkProgram extends Program {
  static override path = "/datum/computer_file/program/contract_uplink";
  override filename = "contract uplink";
  override filedesc = "Syndicate Contract Uplink";
  override programIconState = "hostile";
  override extendedDesc = "A standard, Syndicate issued system for handling important contracts while on the field.";
  override size = 10;
  override requiresNtnet = false;
  override availableOnNtnet = false;
  override unsendable = true;
  override undeletable = true;
  error = "";
  page = ContractUplinkPage.Contracts;

  private hardDrive(): SyndicateHardDrive | null {
    const drive = this.computer?.hardDrive();
    return drive instanceof SyndicateHardDrive ? drive : null;
  }

  override act(user: Mob, action: string, params: Record<string, unknown>): boolean {
    const drive = this.hardDrive();
    if (!drive || !(user instanceof Living)) return false;
    const traitorData = drive.traitorData;
    const contractor = traitorData?.contractor ?? null;
    switch (action) {
      case ContractUplinkAction.Accept: {
        const contract = contractor?.contractById(Number(params.contract_id));
        if (!contractor || !contract) return true;
        // Set as the active contract
        contract.status = ContractStatus.Active;
        contractor.currentContract = contract;
        return true;
      }
      case ContractUplinkAction.Login: {
        // The contract system only opens for traitors, whose data goes into the drive
        const traitor = user.mind?.hasAntagDatum(Traitor);
        if (!traitor) return true;
        traitor.contractor ??= new ContractorData(traitor.owner!);
        // The greeting and the hub only come the first time
        if (!traitor.contractor.assignedContracts.length) {
          user.client?.sendSound({ file: "sound/effects/contractstartup", volume: 100 });
          traitor.contractor.hub = new ContractorHub();
          traitor.contractor.hub.createHubItems();
        }
        traitor.contractor.createContracts();
        drive.traitorData = traitor;
        return true;
      }
      case ContractUplinkAction.CallExtraction: {
        const current = contractor?.currentContract;
        if (!current) return true;
        if (current.status !== ContractStatus.Extracting) {
          if (current.handleExtraction(user)) {
            user.client?.sendSound({ file: "sound/effects/confirmdropoff", volume: 100, vary: true });
            current.status = ContractStatus.Extracting;
          } else {
            user.client?.sendSound({ file: "sound/machines/uplinkerror", volume: 50 });
            this.error = "Either both you or your target aren't at the dropoff location, or the pod hasn't got a valid place to land. Clear space, or make sure you're both inside.";
          }
        } else {
          user.client?.sendSound({ file: "sound/machines/uplinkerror", volume: 50 });
          this.error = "Already extracting... Place the target into the pod. If the pod was destroyed, you will need to cancel this contract.";
        }
        return true;
      }
      case ContractUplinkAction.Abort: {
        const current = contractor?.currentContract;
        if (!contractor || !current) return true;
        contractor.currentContract = null;
        current.status = ContractStatus.Aborted;
        return true;
      }
      case ContractUplinkAction.RedeemTc: {
        if (!contractor?.contractTcToRedeem) {
          user.client?.sendSound({ file: "sound/machines/uplinkerror", volume: 50 });
          return true;
        }
        const crystals = world.spawn<Item & { amount: number }>("/obj/item/stack/telecrystal", user.getTurf());
        crystals.amount = contractor.contractTcToRedeem;
        if (user instanceof Human) {
          if (user.putInHands(crystals)) user.toChat("<span class='notice'>Your payment materializes into your hands!</span>");
          else user.toChat("<span class='notice'>Your payment materializes onto the floor.</span>");
        }
        contractor.contractTcPayedOut += contractor.contractTcToRedeem;
        contractor.contractTcToRedeem = 0;
        return true;
      }
      case ContractUplinkAction.ClearError:
        this.error = "";
        return true;
      case ContractUplinkAction.Hub:
        this.page = ContractUplinkPage.Hub;
        return true;
      case ContractUplinkAction.HubBack:
        this.page = ContractUplinkPage.Contracts;
        return true;
      case ContractUplinkAction.BuyHub: {
        if (traitorData?.owner?.current !== user) {
          this.error = "Invalid user... You weren't recognised as the user of this system.";
          return true;
        }
        const hub = contractor?.hub;
        const hubItem = hub?.hubItems.find((I) => I.name === String(params.item));
        if (hub && hubItem) void hubItem.handlePurchase(hub, user);
        return true;
      }
      default:
        return false;
    }
  }

  /** ui_data(), drawn as the program's screen */
  override ui(user: Mob): string {
    const contractor = this.hardDrive()?.traitorData?.contractor;
    if (!contractor) return `<h3>Syndicate Contract Uplink</h3><div class='statusDisplay'>${link(ContractUplinkAction.Login, "Log in")}</div>`;
    let html = `<h3>${e(stationName())} - Syndicate Contract Uplink</h3>`;
    if (this.error) html += `<div class='statusDisplay bad'>${e(this.error)} ${link(ContractUplinkAction.ClearError, "Dismiss")}</div>`;
    html += `<div class='statusDisplay'><b>Redeemable TC:</b> ${contractor.contractTcToRedeem} ${link(ContractUplinkAction.RedeemTc, "Claim")} <b>Contract Rep:</b> ${contractor.hub?.contractRep ?? 0} `;
    html += this.page === ContractUplinkPage.Hub ? link(ContractUplinkAction.HubBack, "Back to contracts") : link(ContractUplinkAction.Hub, "Contractor Hub");
    html += "</div>";
    if (this.page === ContractUplinkPage.Hub) {
      for (const I of contractor.hub?.hubItems ?? []) {
        html += `<div class='statusDisplay'><b><i class="fas ${I.itemIcon}"></i> ${e(I.name)}</b> - ${I.cost} Rep${I.limited >= 0 ? ` (${I.limited} left)` : ""} ${link(ContractUplinkAction.BuyHub, "Purchase", { item: I.name })}<br><small>${e(I.desc)}</small></div>`;
      }
      return html;
    }
    const current = contractor.currentContract;
    if (current) {
      const curr = user.getTurf();
      const dropoffTurf = current.contract.dropoff?.turfs[0] ?? null;
      let direction = "???";
      if (curr && dropoffTurf && curr.z === dropoffTurf.z) {
        direction = DIR_NAMES[dirTo(curr.x, curr.y, dropoffTurf.x, dropoffTurf.y)] ?? "???";
        if (curr.area === current.contract.dropoff) direction = "LOCATION CONFIRMED";
      }
      html += `<div class='statusDisplay'><b>Current location:</b> ${e(curr?.area?.name ?? "Unknown")}<br><b>Dropoff direction:</b> ${direction}<br>`;
      html += current.status === ContractStatus.Extracting ? "Extraction en route" : link(ContractUplinkAction.CallExtraction, "Call Extraction");
      html += "</div>";
    }
    for (const C of contractor.assignedContracts) {
      const target = C.contract.target;
      html += `<div class='statusDisplay'><b>${e(target?.name ?? "Invalid target")}</b> (${e(target?.assignedRole ?? "Unknown")}) - ${C.contract.payout} (+${C.contract.payoutBonus}) TC<br>Dropoff: ${e(C.contract.dropoff?.name ?? "Unknown")} - ${CONTRACT_STATUS_NAMES[C.status]} `;
      if (C.status === ContractStatus.Inactive && !current) html += link(ContractUplinkAction.Accept, "Accept", { contract_id: C.id });
      if (C === current) html += link(ContractUplinkAction.Abort, "Abort");
      html += "</div>";
    }
    return html;
  }
}
registerProgram(ContractUplinkProgram);

/** uppertext(dir2text()) */
const DIR_NAMES: Record<number, string> = { 1: "NORTH", 2: "SOUTH", 4: "EAST", 8: "WEST", 5: "NORTHEAST", 9: "NORTHWEST", 6: "SOUTHEAST", 10: "SOUTHWEST" };

/** How each status reads on the uplink */
const CONTRACT_STATUS_NAMES: Record<ContractStatus, string> = {
  [ContractStatus.Inactive]: "Available",
  [ContractStatus.Active]: "Active",
  [ContractStatus.BountyConsoleActive]: "Active",
  [ContractStatus.Extracting]: "Extracting",
  [ContractStatus.Complete]: "Complete",
  [ContractStatus.Aborted]: "Aborted",
};

// ---- the contract kit ----

/** The kit's extras: all about 4 TC or less, some nuclear-only, but fitting the theme */
const CONTRACT_KIT_ITEMS = [
  "/obj/item/storage/backpack/duffelbag/syndie/x4",
  "/obj/item/storage/box/syndie_kit/throwing_weapons",
  "/obj/item/gun/syringe/syndicate",
  "/obj/item/pen/edagger",
  "/obj/item/pen/sleepy",
  "/obj/item/flashlight/emp",
  "/obj/item/reagent_containers/syringe/mulligan",
  "/obj/item/clothing/shoes/chameleon/noslip",
  "/obj/item/storage/firstaid/tactical",
  "/obj/item/encryptionkey/syndicate",
  "/obj/item/clothing/glasses/thermal/syndi",
  "/obj/item/slimepotion/slime/sentience/nuclear",
  "/obj/item/storage/box/syndie_kit/imp_radio",
  "/obj/item/storage/box/syndie_kit/imp_uplink",
  "/obj/item/clothing/gloves/krav_maga/combatglovesplus",
  "/obj/item/gun/ballistic/automatic/c20r/toy/unrestricted/riot",
  "/obj/item/reagent_containers/syringe/stimulants",
  "/obj/item/storage/box/syndie_kit/imp_freedom",
  "/obj/item/toy/eightball/haunted",
];

/** /obj/item/storage/box/syndicate/contract_kit: the tablet, loadout and baton come from its PopulateContents data */
export class ContractKit extends Box {
  override type = "/obj/item/storage/box/syndicate/contract_kit";

  /** The three random extras, none repeated */
  populateContents(): void {
    const itemList = [...CONTRACT_KIT_ITEMS];
    for (let i = 0; i < 3; i++) world.spawn(itemList.splice(rand(0, itemList.length - 1), 1)[0], this);
  }
}

/** /obj/item/paper/contractor_guide */
export class ContractorGuide extends Paper {
  override type = "/obj/item/paper/contractor_guide";

  override initialize(): void {
    this.info = `<p>Welcome agent, congratulations on your new position as contractor. On top of your already assigned objectives, this kit will provide you contracts to take on for TC payments.</p>
<p>Provided within, we give your specialist contractor space suit. It's even more compact, being able to fit into a pocket, and faster than the Syndicate space suit available to you on the uplink. We also provide your chameleon jumpsuit and mask, both of which can be changed to any form you need for the moment. The cigarettes are a special blend - it'll heal your injuries slowly overtime.</p>
<p>Your standard issue contractor baton hits harder than the ones you might be used to, and likely be your go to weapon for kidnapping your targets. The three additional items have been randomly selected from what we had available. We hope they're useful to you for your mission.</p>
<p>The contractor hub, available at the top right of the uplink, will provide you unique items and abilities. These are bought using Contractor Rep, with two Rep being provided each time you complete a contract.</p>
<h3>Using the tablet</h3>
<ol>
<li>Open the Syndicate Contract Uplink program.</li>
<li>Here, you can accept a contract, and redeem your TC payments from completed contracts.</li>
<li>The payment number shown in brackets is the bonus you'll recieve when bringing your target <b>alive</b>. You recieve the other number regardless of if they were alive or dead.</li>
<li>Contracts are completed by bringing the target to designated dropoff, calling for extraction, and putting them inside the pod.</li>
</ol>
<p>Be careful when accepting a contract. While you'll be able to see the location of the dropoff point, cancelling will make it unavailable to take on again.</p>
<p>The tablet can also be recharged at any cell charger.</p>
<h3>Extracting</h3>
<ol>
<li>Make sure both yourself and your target are at the dropoff.</li>
<li>Call the extraction, and stand back from the drop point.</li>
<li>If it fails, make sure your target is inside, and there's a free space for the pod to land.</li>
<li>Grab your target, and drag them into the pod.</li>
</ol>
<h3>Ransoms</h3>
<p>We need your target for our own reasons, but we ransom them back to your mission area once their use is served. They will return back from where you sent them off from in several minutes time. Don't worry, we give you a cut of what we get paid. We pay this into whatever ID card you have equipped, on top of the TC payment we give.</p>
<p>Good luck agent.</p>`;
    super.initialize();
  }
}

registerType("/obj/item/computer_hardware/hard_drive/small/syndicate", SyndicateHardDrive);
registerType("/obj/item/storage/box/syndicate/contract_kit", ContractKit);
registerType("/obj/item/paper/contractor_guide", ContractorGuide);
registerAntag(ContractorSupport);

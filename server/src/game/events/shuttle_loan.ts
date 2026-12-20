// The shuttle loan event (modules/events/shuttle_loan.dm): CentCom asks to borrow the supply shuttle, and whatever
// they had to get rid of comes back on it.
import { world } from "../../engine/world";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { priorityAnnounce } from "../announce";
import { stationName } from "../station_name";
import { departmentBudgets } from "../economy";
import { cargo, supplyShuttle } from "../cargo/cargo";
import { supplyPackMap } from "../cargo/packs";
import { ShuttleMode } from "../shuttle/shuttle";
import { SyndicateBomb } from "../machinery/syndicatebomb";
import { isBlockedTurf } from "../mobs/human";
import { pick, pickNTake, prob, rand } from "../util";
import { RoundEvent } from "./round_event";

enum LoanDispatch {
  HijackSyndie,
  RuskyParty,
  SpiderGift,
  DepartmentResupply,
  AntidoteNeeded,
  PizzaDelivery,
  ItsHipTo,
  MyGodJc,
}

/** The supply shuttle comes home five minutes after it's loaned */
const LOAN_RETURN_TIME = 300000;

const RESUPPLY_PACKS = ["/datum/supply_pack/emergency/equipment", "/datum/supply_pack/security/supplies", "/datum/supply_pack/organic/food", "/datum/supply_pack/emergency/weedcontrol", "/datum/supply_pack/engineering/tools", "/datum/supply_pack/engineering/engiequipment", "/datum/supply_pack/science/robotics", "/datum/supply_pack/science/plasma", "/datum/supply_pack/medical/supplies"];

/** SSshuttle.supply_packs[path].generate(T) */
function generatePackAt(path: string, T: Turf | undefined) {
  if (T) supplyPackMap().get(path)?.generate(T);
}

export class ShuttleLoan extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/shuttle_loan";
  dispatched = false;
  dispatchType = LoanDispatch.HijackSyndie;
  bonusPoints = 10000;
  thanksMsg = "The cargo shuttle should return in five minutes. Have some supply points for your trouble.";

  override setup() {
    this.dispatchType = pick(Object.values(LoanDispatch).filter((v): v is LoanDispatch => typeof v === "number"));
  }

  override announce() {
    cargo.shuttleLoan = this;
    switch (this.dispatchType) {
      case LoanDispatch.HijackSyndie:
        priorityAnnounce("Cargo: The syndicate are trying to infiltrate your station. If you let them hijack your cargo shuttle, you'll save us a headache.", "CentCom Counter Intelligence", "sound/ai/attention");
        break;
      case LoanDispatch.RuskyParty:
        priorityAnnounce("Cargo: A group of angry Russians want to have a party. Can you send them your cargo shuttle then make them disappear?", "CentCom Russian Outreach Program", "sound/ai/attention");
        break;
      case LoanDispatch.SpiderGift:
        priorityAnnounce("Cargo: The Spider Clan has sent us a mysterious gift. Can we ship it to you to see what's inside?", "CentCom Diplomatic Corps", "sound/ai/attention");
        break;
      case LoanDispatch.DepartmentResupply:
        priorityAnnounce("Cargo: Seems we've ordered doubles of our department resupply packages this month. Can we send them to you?", "CentCom Supply Department", "sound/ai/attention");
        this.thanksMsg = "The cargo shuttle should return in 5 minutes.";
        this.bonusPoints = 0;
        break;
      case LoanDispatch.AntidoteNeeded:
        priorityAnnounce("Cargo: Your station has been chosen for an epidemiological research project. Send us your cargo shuttle to receive your research samples.", "CentCom Research Initiatives", "sound/ai/attention");
        break;
      case LoanDispatch.PizzaDelivery:
        priorityAnnounce("Cargo: It looks like a neighbouring station accidentally delivered their pizza to you instead.", "CentCom Spacepizza Division", "sound/ai/attention");
        this.thanksMsg = "The cargo shuttle should return in 5 minutes.";
        this.bonusPoints = 0;
        break;
      case LoanDispatch.ItsHipTo:
        priorityAnnounce("Cargo: One of our freighters carrying a bee shipment has been attacked by eco-terrorists. Can you clean up the mess for us?", "CentCom Janitorial Division", "sound/ai/attention");
        // Toxin bees can be unbeelievably lethal
        this.bonusPoints = 20000;
        break;
      case LoanDispatch.MyGodJc:
        priorityAnnounce("Cargo: We have discovered an active Syndicate bomb near our VIP shuttle's fuel lines. If you feel up to the task, we will pay you for defusing it.", "CentCom Security Division", "sound/ai/attention");
        this.thanksMsg = "Live explosive ordnance incoming via supply shuttle. Evacuating cargo bay is recommended.";
        // If you mess up, people die and the shuttle gets turned into swiss cheese
        this.bonusPoints = 45000;
        break;
    }
  }

  /** loan_shuttle(): the cargo console agreed */
  loanShuttle() {
    priorityAnnounce(this.thanksMsg, "Cargo shuttle commandeered by CentCom.", "sound/ai/attention");
    this.dispatched = true;
    departmentBudgets.CAR += this.bonusPoints;
    this.endWhen = this.activeFor + 1;
    const supply = supplyShuttle();
    if (supply) {
      supply.mode = ShuttleMode.Call;
      supply.destination = "supply_home";
      supply.setTimer(LOAN_RETURN_TIME);
    }
    const messages: Record<LoanDispatch, string> = {
      [LoanDispatch.HijackSyndie]: "Syndicate hijack team incoming.",
      [LoanDispatch.RuskyParty]: "Partying Russians incoming.",
      [LoanDispatch.SpiderGift]: "Spider Clan gift incoming.",
      [LoanDispatch.DepartmentResupply]: "Department resupply incoming.",
      [LoanDispatch.AntidoteNeeded]: "Virus samples incoming.",
      [LoanDispatch.PizzaDelivery]: `Pizza delivery for ${stationName()}`,
      [LoanDispatch.ItsHipTo]: "Biohazard cleanup incoming.",
      [LoanDispatch.MyGodJc]: "Live explosive ordnance incoming. Exercise extreme caution.",
    };
    cargo.centcomMessage += messages[this.dispatchType];
  }

  override tick() {
    // Wait for the shuttle to get home
    if (this.dispatched) this.endWhen = supplyShuttle()?.mode !== ShuttleMode.Idle ? this.activeFor : this.activeFor + 1;
  }

  override end() {
    // Make sure the shuttle was dispatched in time
    if (!cargo.shuttleLoan?.dispatched) return;
    cargo.shuttleLoan = null;
    const supply = supplyShuttle();
    const emptyShuttleTurfs = (supply?.turfs() ?? []).filter((T) => T.isType("/turf/open/floor") && !isBlockedTurf(T));
    if (!emptyShuttleTurfs.length) return;
    const take = () => pickNTake(emptyShuttleTurfs);
    const shuttleSpawns: string[] = [];
    const add = (...paths: string[]) => shuttleSpawns.push(...paths);
    switch (this.dispatchType) {
      case LoanDispatch.HijackSyndie:
        generatePackAt("/datum/supply_pack/emergency/specialops", take());
        add("/mob/living/simple_animal/hostile/syndicate/ranged/infiltrator", "/mob/living/simple_animal/hostile/syndicate/ranged/infiltrator");
        if (prob(75)) add("/mob/living/simple_animal/hostile/syndicate/ranged/infiltrator");
        if (prob(50)) add("/mob/living/simple_animal/hostile/syndicate/ranged/infiltrator");
        break;
      case LoanDispatch.RuskyParty:
        generatePackAt("/datum/supply_pack/service/party", take());
        // The ranged one drops a mateba
        add("/mob/living/simple_animal/hostile/russian", "/mob/living/simple_animal/hostile/russian/ranged", "/mob/living/simple_animal/hostile/bear/russian");
        if (prob(75)) add("/mob/living/simple_animal/hostile/russian");
        if (prob(50)) add("/mob/living/simple_animal/hostile/bear/russian");
        break;
      case LoanDispatch.SpiderGift: {
        generatePackAt("/datum/supply_pack/emergency/specialops", take());
        add("/mob/living/simple_animal/hostile/poison/giant_spider", "/mob/living/simple_animal/hostile/poison/giant_spider", "/mob/living/simple_animal/hostile/poison/giant_spider/nurse");
        if (prob(50)) add("/mob/living/simple_animal/hostile/poison/giant_spider/hunter");
        const T = take();
        if (T) for (const p of ["/obj/effect/decal/remains/human", "/obj/item/clothing/shoes/space_ninja", "/obj/item/clothing/mask/balaclava"]) world.spawn(p, T);
        for (let i = 0; i < 5; i++) {
          const W = take();
          if (W) world.spawn("/obj/structure/spider/stickyweb", W);
        }
        break;
      }
      case LoanDispatch.AntidoteNeeded: {
        const infectedAssistant = pick(["/obj/effect/mob_spawn/human/corpse/assistant/beesease_infection", "/obj/effect/mob_spawn/human/corpse/assistant/brainrot_infection", "/obj/effect/mob_spawn/human/corpse/assistant/spanishflu_infection"]);
        for (let i = 0; i < 10; i++) {
          if (prob(15)) add("/obj/item/reagent_containers/glass/bottle");
          else if (prob(15)) add("/obj/item/reagent_containers/syringe");
          else if (prob(25)) add("/obj/item/shard");
          const T = take();
          if (T) world.spawn(infectedAssistant, T);
        }
        add("/obj/structure/closet/crate", "/obj/item/reagent_containers/glass/bottle/pierrot_throat", "/obj/item/reagent_containers/glass/bottle/magnitis");
        break;
      }
      case LoanDispatch.DepartmentResupply:
        for (const crate of RESUPPLY_PACKS) generatePackAt(crate, take());
        for (let i = 0; i < 5; i++) {
          const T = take();
          if (T) world.spawn(pick(["/obj/effect/decal/cleanable/food/flour", "/obj/effect/decal/cleanable/robot_debris", "/obj/effect/decal/cleanable/oil"]), T);
        }
        break;
      case LoanDispatch.PizzaDelivery: {
        const naughtypizza = ["/obj/item/pizzabox/bomb", "/obj/item/pizzabox/margherita/robo"];
        const nicepizza = ["/obj/item/pizzabox/margherita", "/obj/item/pizzabox/meat", "/obj/item/pizzabox/vegetable", "/obj/item/pizzabox/mushroom"];
        for (let i = 0; i < 6; i++) add(pick(prob(5) ? naughtypizza : nicepizza));
        break;
      }
      case LoanDispatch.ItsHipTo:
        generatePackAt("/datum/supply_pack/organic/hydroponics/beekeeping_fullkit", take());
        add("/obj/effect/mob_spawn/human/corpse/bee_terrorist", "/obj/effect/mob_spawn/human/corpse/cargo_tech", "/obj/effect/mob_spawn/human/corpse/cargo_tech", "/obj/effect/mob_spawn/human/corpse/nanotrasensoldier");
        add("/obj/item/gun/ballistic/automatic/pistol/no_mag", "/obj/item/gun/ballistic/automatic/pistol/m1911/no_mag");
        add("/obj/item/honey_frame", "/obj/item/honey_frame", "/obj/item/honey_frame", "/obj/structure/beebox/unwrenched", "/obj/item/queen_bee/bought", "/obj/structure/closet/crate/hydroponics");
        for (let i = 0; i < 8; i++) add("/mob/living/simple_animal/hostile/poison/bees/toxin");
        for (let i = 0; i < 5; i++) {
          const T = take();
          if (T) world.spawn(pick(["/obj/effect/decal/cleanable/blood", "/obj/effect/decal/cleanable/insectguts"]), T);
        }
        for (let i = 0; i < 10; i++) {
          const T = take();
          if (T) world.spawn("/obj/item/ammo_casing/spent", T);
        }
        break;
      case LoanDispatch.MyGodJc:
        add("/obj/machinery/syndicatebomb/shuttle_loan");
        add(prob(95) ? "/obj/item/paper/fluff/cargo/bomb" : "/obj/item/paper/fluff/cargo/bomb/allyourbase");
        break;
    }
    let falsePositive = 0;
    while (shuttleSpawns.length && emptyShuttleTurfs.length) {
      const T = pickNTake(emptyShuttleTurfs)!;
      if (T.contents.length && falsePositive < 5) {
        falsePositive++;
        continue;
      }
      world.spawn(pickNTake(shuttleSpawns)!, T);
    }
  }
}

/** /obj/machinery/syndicatebomb/shuttle_loan: already counting down when it arrives */
class ShuttleLoanBomb extends SyndicateBomb {
  override type = "/obj/machinery/syndicatebomb/shuttle_loan";
  override initialize() {
    super.initialize();
    this.anchored = true;
    // Once the supply shuttle docks (after 5 minutes travel time), players have between 3-5 minutes to defuse the bomb
    this.timerSet = rand(480, 600);
    this.activate();
    this.updateIcon();
  }
}
registerType("/obj/machinery/syndicatebomb/shuttle_loan", ShuttleLoanBomb);

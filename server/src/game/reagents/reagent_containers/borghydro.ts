// The cyborg hypospray and shaker, from modules/reagents/reagent_containers/borghydro.dm: a holder of thirty units
// per reagent it synthesizes, refilled five at a time from the cyborg's cell every few seconds, injecting whichever
// is chosen (through armour with the piercing upgrade); the shaker pours into glasses instead, and refills them all.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { SSobj } from "../../../controllers/subsystems";
import { Carbon } from "../../mobs/human";
import { Reagents, reagentName } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentContainer } from "./reagent_container";
import { prompts } from "../../input";
import { logCombat } from "../../../log";
import { englishList } from "../../util";

const units = (n: number) => `${n} unit${n === 1 ? "" : "s"}`;
type CyborgWithCell = Atom & { cell?: { use(amount: number): unknown } | null };

export class BorgHypo extends ReagentContainer {
  override type = "/obj/item/reagent_containers/borghypo";
  override amountPerTransferFromThis = 5;
  override volume = 30;
  override possibleTransferAmounts: number[] = [];
  /** which of the reagent holders is dispensed, counted from 1 */
  mode = 1;
  chargeCost = 50;
  chargeTick = 0;
  /** Time it takes for shots to recharge (in seconds) */
  rechargeTime = 500;
  /** If the hypospray can go through armor or thick material */
  bypassProtection = 0;
  reagentList: Reagents[] = [];
  reagentIds: string[] = ["/datum/reagent/medicine/dexalin", "/datum/reagent/medicine/kelotane", "/datum/reagent/medicine/bicaridine", "/datum/reagent/medicine/antitoxin", "/datum/reagent/medicine/epinephrine", "/datum/reagent/medicine/spaceacillin", "/datum/reagent/medicine/salglu_solution"];
  /** If upgrades can increase number of reagents dispensed. */
  acceptsReagentUpgrades = true;
  /** Basically the inverse of reagent_ids: each reagent's number */
  modes: Record<string, number> = {};
  reagentNames: Record<string, string> = {};

  override initialize() {
    super.initialize();
    for (const R of [...this.reagentIds]) this.addReagent(R);
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** Every [recharge_time] seconds, recharge some reagents for the cyborg */
  process() {
    this.chargeTick++;
    if (this.chargeTick >= this.rechargeTime) {
      this.regenerateReagents();
      this.chargeTick = 0;
    }
    return 1;
  }

  /** add_reagent(): use this to add more chemicals for the borghypo to produce. */
  addReagent(reagent: string) {
    if (!this.reagentIds.includes(reagent)) this.reagentIds.push(reagent);
    const RG = new Reagents(30, this);
    this.reagentList.push(RG);
    RG.add(reagent, 30);
    this.modes[reagent] = Object.keys(this.modes).length + 1;
    this.reagentNames[reagentName(reagent)] = reagent;
  }

  /** del_reagent(): its holder goes, though its number stays (one less than there are) */
  delReagent(reagent: string) {
    this.reagentIds = this.reagentIds.filter((r) => r !== reagent);
    delete this.reagentNames[reagentName(reagent)];
    let RG: Reagents | null = null;
    for (let i = 0; i < this.reagentIds.length; i++) {
      const TRG = this.reagentList[i];
      if (TRG?.has(reagent)) {
        RG = TRG;
        break;
      }
    }
    if (RG) {
      this.reagentList.splice(this.reagentList.indexOf(RG), 1);
      RG.delReagent(reagent);
      this.modes[reagent] = Object.keys(this.modes).length - 1;
    }
  }

  regenerateReagents() {
    if (!this.loc?.isType("/mob/living/silicon/robot")) return;
    const R = this.loc as CyborgWithCell;
    if (!R.cell) return;
    for (let i = 0; i < this.reagentIds.length; i++) {
      const RG = this.reagentList[i];
      // Don't recharge reagents and drain power if the storage is full.
      if (RG && RG.total < RG.maxVolume) {
        // Take power from borg...
        R.cell.use(this.chargeCost);
        // And fill hypo with reagent.
        RG.add(this.reagentIds[i], 5);
      }
    }
  }

  override attack(M: Mob, user: Mob) {
    const R = this.reagentList[this.mode - 1];
    if (!R?.total) {
      user.toChat("<span class='warning'>The injector is empty!</span>");
      return;
    }
    if (!(M instanceof Carbon)) return;
    if (R.total && M.canInject(user, true, user.zoneSelected, !!this.bypassProtection)) {
      M.toChat("<span class='warning'>You feel a tiny prick!</span>");
      user.toChat(`<span class='notice'>You inject ${e(M.name)} with the injector.</span>`);
      if (M.reagents) {
        const trans = R.transferTo(M.reagents, this.amountPerTransferFromThis, 1, true, false, ReagentMethod.Inject, true, false, user);
        user.toChat(`<span class='notice'>${units(trans)} injected.  ${units(R.total)} remaining.</span>`);
      }
    }
    const injected = R.list.map((RG) => RG.name);
    logCombat(user, M, "injected", this, `(CHEMICALS: ${englishList(injected)})`);
  }

  override async attackSelf(user: Mob) {
    const picked = await prompts.choose(user, "What reagent do you want to dispense?", Object.keys(this.reagentNames));
    const chosenReagent = picked ? this.modes[this.reagentNames[picked]] : undefined;
    if (!chosenReagent) return;
    this.mode = chosenReagent;
    this.loc?.playSound("sound/effects/pop.ogg", 50, false);
    user.toChat(`<span class='notice'>${e(this.name)} is now dispensing '${e(reagentName(this.reagentIds[this.mode - 1]))}'.</span>`);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    // Because using the standardized reagents datum was just too cool for whatever fuckwit wrote this
    l.push(...this.describeContents());
    return l;
  }

  describeContents(): string[] {
    const out: string[] = [];
    let empty = true;
    for (const RS of this.reagentList) {
      const R = RS.list[0];
      if (R) {
        out.push(`<span class='notice'>It currently has ${units(R.volume)} of ${e(R.name)} stored.</span>`);
        empty = false;
      }
    }
    if (empty) out.push("<span class='warning'>It is currently empty! Allow some time for the internal synthesizer to produce more.</span>");
    return out;
  }
}

/** The cyborg shaker: pours drinks rather than injecting them */
export class BorgShaker extends BorgHypo {
  override type = "/obj/item/reagent_containers/borghypo/borgshaker";
  override possibleTransferAmounts = [5, 10, 20];
  /** Lots of reagents all regenerating at once, so the charge cost is lower. They also regenerate faster. */
  override chargeCost = 20;
  override rechargeTime = 300;
  override acceptsReagentUpgrades = false;

  /** Can't inject stuff with a shaker, can we? //not with that attitude */
  override attack(_M: Mob, _user: Mob) {}

  /** Lots of reagents in this one, so it's best to regenrate them all at once to keep it from being tedious. */
  override regenerateReagents() {
    if (!this.loc?.isType("/mob/living/silicon/robot")) return;
    const R = this.loc as CyborgWithCell;
    if (!R.cell) return;
    for (const i of Object.keys(this.modes)) {
      const valueofi = this.modes[i];
      const RG = this.reagentList[valueofi - 1];
      if (RG && RG.total < RG.maxVolume) {
        R.cell.use(this.chargeCost);
        RG.add(this.reagentIds[valueofi - 1], 5);
      }
    }
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!target.isRefillable()) return;
    const other = (target as Atom & { reagents?: Reagents | null }).reagents;
    const R = this.reagentList[this.mode - 1];
    if (!R?.total) {
      user.toChat(`<span class='warning'>${e(this.name)} is currently out of this ingredient! Please allow some time for the synthesizer to produce more.</span>`);
      return;
    }
    if (!other) return;
    if (other.total >= other.maxVolume) {
      user.toChat(`<span class='notice'>${e(target.name)} is full.</span>`);
      return;
    }
    const trans = R.transferTo(other, this.amountPerTransferFromThis, 1, true, false, null, true, false, user);
    user.toChat(`<span class='notice'>You transfer ${units(trans)} of the solution to ${e(target.name)}.</span>`);
  }

  override describeContents(): string[] {
    const R = this.reagentList[this.mode - 1]?.list[0];
    if (R) return [`<span class='notice'>It currently has ${units(R.volume)} of ${e(R.name)} stored.</span>`];
    return ["<span class='warning'>It is currently empty! Please allow some time for the synthesizer to produce more.</span>"];
  }
}

registerType("/obj/item/reagent_containers/borghypo", BorgHypo);
registerType("/obj/item/reagent_containers/borghypo/borgshaker", BorgShaker);

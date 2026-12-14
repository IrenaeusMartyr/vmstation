// The kinds of card in game/objects/items/cards_ids.dm: the data card, the fake emag, the agent card that copies
// access and can be forged, the captain's spare, the CentCom and ERT cards, the prisoner's card counting points to
// freedom, the golems' mining ID on its remote account, and the departmental budget cards
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { define } from "../../engine/typetree";
import { Card, IdCard } from "./items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { JOBS } from "../jobs";
import { ACCESS, allCentcomAccess, allStationAccess, centcomAccess } from "../access";
import { accounts as bankAccounts } from "../bank_accounts";
import { getDepAccount, RemoteAccount, type Department } from "../economy";
import { prompts } from "../input";
import { sanitize } from "../util";

/** MAX_MESSAGE_LEN */
const MAX_MESSAGE_LEN = 1024;

/** /obj/item/card/data: a coloured stripe over the card */
class DataCard extends Card {
  override type = "/obj/item/card/data";
  detailColor = "#E39751";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.detailColor === define<string>("COLOR_FLOORTILE_GRAY")) return o;
    o.push({ icon: "icons/obj/card", state: `${this.iconState}-color`, color: this.detailColor });
    return o;
  }
}

/** /obj/item/card/emagfake: a DonkCo replica that honks */
class FakeEmag extends Card {
  override type = "/obj/item/card/emagfake";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack(target, user, proximity);
    this.playSound("sound/items/bikehorn.ogg", 50, true);
  }
}

/** /obj/item/card/id/syndicate: the agent card */
export class AgentCard extends IdCard {
  override type = "/obj/item/card/id/syndicate";
  /** Can anyone forge the ID or just syndicate? */
  anyone = false;

  /** afterattack(): passed over another card, it copies its access */
  override afterAttack(O: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!(O instanceof IdCard)) return;
    for (const a of O.access) if (!this.access.includes(a)) this.access.push(a);
    if (user instanceof Living && user.mind && (user.mind.specialRole || this.anyone)) user.toChat("<span class='notice'>The card's microscanners activate as you pass it over the ID, copying its access.</span>");
  }

  override attackSelf(user: Mob) {
    if (!(user instanceof Living) || !user.mind) return super.attackSelf(user);
    const firstUse = !this.registeredName;
    // Unless anyone is allowed, only syndies can use the card, to stop metagaming
    if (!(user.mind.specialRole || this.anyone)) {
      // If a non-syndie is the first to forge an unassigned agent ID, then anyone can forge it
      if (firstUse) this.anyone = true;
      else return super.attackSelf(user);
    }
    void this.agentMenu(user, firstUse);
  }

  private async agentMenu(user: Living, firstUse: boolean) {
    const popupInput = await prompts.alert(user, "Action", "Agent ID", ["Show", "Forge", "Change Account ID"]);
    if (user.incapacitated()) return;
    if (popupInput === "Forge") {
      const t = sanitize((await prompts.text(user, "Agent card name", "What name would you like to put on this card?", 25, this.registeredName ? this.registeredName : user instanceof Human ? user.realName : user.name)) ?? "").slice(0, 25);
      // Same as mob/dead/new_player/prefrences.dm
      if (!t || t === "Unknown" || t === "floor" || t === "wall" || t === "r-wall") {
        if (t) await prompts.alert(user, "Invalid name.", "", ["Ok"]);
        return;
      }
      this.registeredName = t;
      const u = sanitize((await prompts.text(user, "Agent card job assignment", "What occupation would you like to put on this card?\nNote: This will not grant any access levels other than Maintenance.", MAX_MESSAGE_LEN, "Assistant")) ?? "").slice(0, MAX_MESSAGE_LEN);
      if (!u) {
        this.registeredName = "";
        return;
      }
      this.assignment = u;
      this.updateLabel();
      user.toChat("<span class='notice'>You successfully forge the ID card.</span>");
      // First time use automatically sets the account id to the user
      if (firstUse && !this.account && user instanceof Human && user.accountId !== null && bankAccounts.has(user.accountId)) {
        this.account = user.accountId;
        user.toChat("<span class='notice'>Your account number has been automatically assigned.</span>");
      }
      return;
    }
    if (popupInput === "Change Account ID") {
      await this.setNewAccount(user);
      return;
    }
    super.attackSelf(user);
  }
}

/** /obj/item/card/id/captains_spare: the captain's access, named so it doesn't become Captain's ID card (Captain) */
class CaptainsSpare extends IdCard {
  override type = "/obj/item/card/id/captains_spare";
  override initialize() {
    this.access = JOBS.get("Captain")?.getAccess() ?? [];
    super.initialize();
    this.updateLabel();
  }
  override updateLabel() {
    if (this.registeredName === "Captain") {
      this.name = `${this.idTypeName}${!this.assignment || this.assignment === "Captain" ? "" : ` (${this.assignment})`}`;
      this.updateCardIcon(true);
    } else super.updateLabel();
  }
}

/** /obj/item/card/id/centcom */
class CentcomCard extends IdCard {
  override type = "/obj/item/card/id/centcom";
  override initialize() {
    this.access = allCentcomAccess();
    super.initialize();
  }
}

/** /obj/item/card/id/ert and its kinds: the station's access and their team's, without changing IDs */
const ERT_CARDS: ReadonlyArray<readonly [string, string | null]> = [
  ["/obj/item/card/id/ert", "Emergency Response Team Commander"],
  ["/obj/item/card/id/ert/Security", "Security Response Officer"],
  ["/obj/item/card/id/ert/Engineer", "Engineer Response Officer"],
  ["/obj/item/card/id/ert/Medical", "Medical Response Officer"],
  ["/obj/item/card/id/ert/chaplain", "Security Response Officer"],
  ["/obj/item/card/id/ert/Janitor", null],
];
class ErtCard extends IdCard {
  override type = "/obj/item/card/id/ert";
  override initialize() {
    const team = [...ERT_CARDS].reverse().find(([path]) => this.isType(path))?.[1];
    // the janitor's has the station's access and nothing taken away
    if (team === null) this.access = allStationAccess();
    else this.access = [...allStationAccess(), ...(centcomAccess(team ?? "") ?? [])].filter((a) => a !== ACCESS.change_ids);
    super.initialize();
  }
}

/** /obj/item/card/id/prisoner */
export class PrisonerCard extends IdCard {
  override type = "/obj/item/card/id/prisoner";
  /** How far from freedom? */
  goal = 0;
  points = 0;
  override attackSelf(user: Mob) {
    user.toChat(`<span class='notice'>You have accumulated ${this.points} out of the ${this.goal} points you need for freedom.</span>`);
  }
}

/** The Liberator account every mining ID shares */
let golemAccount: RemoteAccount | null = null;
/** /obj/item/card/id/mining: on the free golems' remote account */
class MiningCard extends IdCard {
  override type = "/obj/item/card/id/mining";
  override initialize() {
    super.initialize();
    golemAccount ??= new RemoteAccount("Liberator");
    this.account = golemAccount.id;
  }
}

/** /obj/item/card/id/departmental_budget: a department's budget */
class DepartmentalBudgetCard extends IdCard {
  override type = "/obj/item/card/id/departmental_budget";
  departmentID: Department = "CIV" as Department;
  departmentName = "Civil Budget";
  override initialize() {
    super.initialize();
    const B = getDepAccount(this.departmentID);
    if (B) {
      this.account = B.id;
      this.name = `departmental card (${this.departmentName})`;
      this.desc = `Provides access to the ${this.departmentName}.`;
    }
  }
  override updateLabel() {}
}

registerType("/obj/item/card/data", DataCard);
registerType("/obj/item/card/emagfake", FakeEmag);
registerType("/obj/item/card/id/syndicate", AgentCard);
registerType("/obj/item/card/id/captains_spare", CaptainsSpare);
registerType("/obj/item/card/id/centcom", CentcomCard);
registerType("/obj/item/card/id/ert", ErtCard);
registerType("/obj/item/card/id/prisoner", PrisonerCard);
registerType("/obj/item/card/id/mining", MiningCard);
registerType("/obj/item/card/id/departmental_budget", DepartmentalBudgetCard);


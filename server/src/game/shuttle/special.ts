// Special objects for shuttle templates (modules/shuttle/special.dm): the Wabbajack shuttle's statue and its altars,
// the bar shuttle's indestructible staff and its bar that boots off anyone who climbs it, and the luxury shuttle's
// ticket booth that only lets paying passengers through.
import { turnDir } from "@vmstation/shared";
import { AlienMaid } from "../mobs/animals/aliens";
import { world } from "../../engine/world";
import { escapeHtml as e, ColourPriority, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { NODROP, Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { EnergyCannon } from "../power/supermatter";
import { Forcefield } from "../objects/forcefields";
import { Table, WoodTable } from "../objects/tables";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { SnowflakeDrone } from "../mobs/drone";
import { grabGhost } from "../mobs/observer";
import { edgeTarget } from "../effects/edge";
import { Decal } from "../effects/effects";
import { Holochip } from "../machinery/slots";
import { getAccount, type Account } from "../economy";
import { ACCESS, allStationAccess } from "../access";
import { pS, pThey, prob } from "../util";

// ---- the Wabbajack statue and its altars ----

/** /obj/machinery/power/emitter/energycannon/magical: a sleeping frog statue that shoots bolts of change while
 * living carbons lie on enough of its altars */
export class WabbajackStatue extends EnergyCannon {
  override type = "/obj/machinery/power/emitter/energycannon/magical";
  activeTables = new Set<WabbajackAltar>();
  tablesRequired = 2;

  override initialize() {
    super.initialize();
    if (prob(50)) this.desc = "Oh no, not again.";
    this.updateIcon();
  }

  override updateIconState() {
    this.iconState = this.active ? this.iconStateOn : String(initial(this.type, "iconState"));
  }

  /** process(): it fires while awake, and opens its eyes once enough altars have sleepers */
  override process() {
    super.process();
    if (this.activeTables.size >= this.tablesRequired) {
      if (!this.active) this.visibleMessage(`<span class='revenboldnotice'>${e(this.name)} opens its eyes.</span>`);
      this.active = true;
    } else {
      if (this.active) this.visibleMessage(`<span class='revenboldnotice'>${e(this.name)} closes its eyes.</span>`);
      this.active = false;
    }
    this.updateIcon();
    return undefined;
  }

  override async attackBy(_item: Item, _user: Mob) {
    return true;
  }

  override exAct(_severity: number) {}

  override emagAct(_user: Mob | null) {
    return false;
  }
}

/** /obj/structure/table/abductor/wabbajack: puts the living carbons on it to sleep, waking the statue nearby */
export class WabbajackAltar extends Table {
  override type = "/obj/structure/table/abductor/wabbajack";
  ourStatue: WabbajackStatue | null = null;
  sleepers: Carbon[] = [];
  neverSpoken = true;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    if (!this.ourStatue) {
      const T = this.getTurf();
      for (const M of world.instancesOf(WabbajackStatue)) {
        if (!T || M.z !== T.z || Math.max(Math.abs(M.x - T.x), Math.abs(M.y - T.y)) > 4) continue;
        this.ourStatue = M;
        break;
      }
    }
    const initialName = String(initial(this.type, "name"));
    if (!this.ourStatue) {
      this.name = `inert ${initialName}`;
      return;
    }
    this.name = initialName;
    const found = (this.getTurf()?.contents ?? []).filter((C): C is Carbon => C instanceof Carbon && C.stat !== Stat.Dead);
    // New sleepers
    for (const L of found) {
      if (this.sleepers.includes(L)) continue;
      L.addAtomColour("#800080", ColourPriority.Temporary);
      L.visibleMessage(`<span class='revennotice'>A strange purple glow wraps itself around ${e(L.name)} as ${pThey(L)} suddenly fall${pS(L)} unconscious.</span>`, `<span class='revendanger'>${e(this.desc ?? "")}</span>`);
      // Don't let them sit suround unconscious forever
      this.addTimer(() => this.sleeperDreams(L), 100);
    }
    // Existing sleepers
    for (const L of found) L.setSleeping(200);
    // Missing sleepers
    for (const L of this.sleepers) {
      if (found.includes(L)) continue;
      L.removeAtomColour(ColourPriority.Temporary, "#800080");
      L.visibleMessage(`<span class='revennotice'>The glow from ${e(L.name)} fades away.</span>`);
      grabGhost(L);
    }
    this.sleepers = found;
    if (this.sleepers.length) {
      this.ourStatue.activeTables.add(this);
      if (this.neverSpoken || prob(5)) {
        this.say(this.desc ?? "");
        this.neverSpoken = false;
      }
    } else this.ourStatue.activeTables.delete(this);
  }

  sleeperDreams(sleeper: Carbon) {
    if (!this.sleepers.includes(sleeper)) return;
    sleeper.toChat("<span class='revennotice'>While you slumber, you have the strangest dream, like you can see yourself from the outside.</span>");
    sleeper.ghostize(true);
  }
}

// ---- the bar staff and the bar ----

/** /mob/living/simple_animal/drone/snowflake/bardrone: a godmode drone that tends the bar */
export class BarDrone extends SnowflakeDrone {
  override type = "/mob/living/simple_animal/drone/snowflake/bardrone";
  override initialize() {
    super.initialize();
    const card = this.accessCard;
    if (card && !card.access.includes(ACCESS.cent_bar)) card.access.push(ACCESS.cent_bar);
  }
}

/** /mob/living/simple_animal/hostile/alien/maid/barmaid: a godmode maid with the captain's access and the bar's */
export class Barmaid extends AlienMaid {
  override type = "/mob/living/simple_animal/hostile/alien/maid/barmaid";
  override initialize() {
    super.initialize();
    const card = world.spawn<Item & { access: number[] }>("/obj/item/card/id", this);
    card.access = [...allStationAccess(), ACCESS.cent_bar];
    card.itemFlags |= NODROP;
    this.accessCard = card;
  }
  override destroy() {
    this.accessCard?.qdel();
    this.accessCard = null;
    super.destroy();
  }
}

/** /obj/structure/table/wood/bar: kicks off anyone climbing it who isn't bar staff (a roundstart bartender, or
 * anyone with the CentCom bar's access) */
export class BarTable extends WoodTable {
  override type = "/obj/structure/table/wood/bar";
  bootDir = 1;
  override shuttleRotate(rotation: number) {
    super.shuttleRotate(rotation);
    this.bootDir = turnDir(this.bootDir, rotation);
  }

  override crossed(AM: Movable, oldLoc: Atom | null) {
    if (AM instanceof Living && !this.isBarstaff(AM)) {
      // No climbing on the bar please
      AM.paralyze(40);
      AM.throwAt(edgeTarget(this, this.bootDir), 5, 1, this);
      AM.toChat("<span class='notice'>No climbing on the bar please.</span>");
    } else super.crossed(AM, oldLoc);
  }

  isBarstaff(user: Living) {
    if (user instanceof Human && user.mind?.assignedRole === "Bartender") return true;
    const ID = (user as Living & { getIdCard?(): { access?: number[] } | null }).getIdCard?.();
    return !!ID?.access?.includes(ACCESS.cent_bar);
  }
}

// ---- the luxury shuttle's ticket booth ----

/** LUXURY_MESSAGE_COOLDOWN */
const LUXURY_MESSAGE_COOLDOWN = 100;

const isCoin = (I: Atom) => I.isType("/obj/item/coin");
const isSpaceCash = (I: Atom) => I.isType("/obj/item/stack/spacecash");
const isHolochip = (I: Atom): I is Holochip => I instanceof Holochip;
const coinValue = (I: Atom) => Number(initial(I.type, "value") ?? 0);
const cashValue = (I: Atom) => Number(initial(I.type, "value") ?? 0) * Number((I as Atom & { amount?: number }).amount ?? 1);

/** /obj/effect/forcefield/luxury_shuttle: let through only those who've paid the fare */
export class LuxuryShuttleBooth extends Forcefield {
  override type = "/obj/effect/forcefield/luxury_shuttle";
  override timeleft = 0;
  threshold = 500;
  /** Shared by every booth */
  static approvedPassengers = new Set<Movable>();
  static checkTimes = new Map<Movable, number>();
  payees = new Map<Movable, number>();

  /** CanPass(): passengers who've paid; no stowaways */
  override canPass(mover: Movable) {
    return LuxuryShuttleBooth.approvedPassengers.has(mover);
  }

  /** Whether a message to them is off cooldown, starting the cooldown if so */
  private mayTell(AM: Movable) {
    const at = LuxuryShuttleBooth.checkTimes.get(AM);
    if (at !== undefined && at >= world.time) return false;
    LuxuryShuttleBooth.checkTimes.set(AM, world.time + LUXURY_MESSAGE_COOLDOWN);
    return true;
  }

  /** Bumped(): take what they owe from the ID they're pulling (or their own), then their cash, then what they pull */
  override bumpedBy(AM: Movable) {
    if (!(AM instanceof Living)) return super.bumpedBy(AM);
    const paid = () => this.payees.get(AM) ?? 0;
    const pay = (n: number) => this.payees.set(AM, paid() + n);
    let account: Account | null = null;
    const pulling = AM.pulling as (Atom & { account?: number | null }) | null;
    if (pulling?.isType("/obj/item/card/id")) {
      if (pulling.account) account = getAccount(pulling.account);
      else if (this.mayTell(AM)) AM.toChat("<span class='notice'>This ID card doesn't have an owner associated with it!</span>");
    } else if (AM instanceof Human) account = AM.getBankAccount() || null;
    if (account) {
      if (account.balance < this.threshold - paid()) {
        // The balance is read after it's emptied, so nothing is credited
        account.balance -= account.balance;
        pay(account.balance);
      } else {
        const moneyOwed = this.threshold - paid();
        account.balance -= moneyOwed;
        pay(moneyOwed);
      }
    }
    const countedMoney: Atom[] = [];
    const everything = AM.getAllContents();
    for (const C of everything.filter(isCoin)) {
      if (paid() >= this.threshold) break;
      pay(coinValue(C));
      countedMoney.push(C);
    }
    for (const S of everything.filter(isSpaceCash)) {
      if (paid() >= this.threshold) break;
      pay(cashValue(S));
      countedMoney.push(S);
    }
    for (const H of everything.filter(isHolochip)) {
      if (paid() >= this.threshold) break;
      pay(H.credits);
      countedMoney.push(H);
    }
    const pulled = AM.pulling;
    if (paid() < this.threshold && pulled && isCoin(pulled)) {
      pay(coinValue(pulled));
      countedMoney.push(pulled);
    } else if (paid() < this.threshold && pulled && isSpaceCash(pulled)) {
      pay(cashValue(pulled));
      countedMoney.push(pulled);
    } else if (paid() < this.threshold && pulled && isHolochip(pulled)) {
      pay(pulled.credits);
      countedMoney.push(pulled);
    }
    if (paid() < this.threshold) {
      let armless = false;
      if (!(AM instanceof Human) && !AM.isType("/mob/living/simple_animal/slime")) armless = true;
      else if (AM instanceof Human && !AM.getBodypart("l_arm") && !AM.getBodypart("r_arm")) armless = true;
      if (armless) {
        const cash = pulled && (isCoin(pulled) || isSpaceCash(pulled) || isHolochip(pulled));
        if ((!pulled || (!cash && !pulled.isType("/obj/item/card/id"))) && this.mayTell(AM)) AM.toChat(`<span class='notice'>Try pulling a valid ID, space cash, holochip or coin into ${e(this.name)}!</span>`);
      }
    }
    if (paid() >= this.threshold) {
      for (const I of countedMoney) if (I instanceof Obj) I.qdel();
      this.payees.set(AM, paid() - this.threshold);
      // A departure: giving change dereferences a holochip that was never made, so the original stops right here, the
      // money taken and the passenger not let through, until they pay the exact fare. Here the change is given
      const change = paid() > 0;
      if (change) {
        const HC = world.spawn<Holochip>("/obj/item/holochip", AM.getTurf()!, { credits: paid() });
        HC.updateIcon();
        if (!(AM instanceof Human) || !AM.putInHands(HC)) (AM as Living).startPulling(HC, true);
        this.payees.set(AM, 0);
      }
      this.say(`<span class='robot'>Welcome aboard, ${e(AM.name)}!${change ? " Here is your change." : ""}</span>`);
      LuxuryShuttleBooth.approvedPassengers.add(AM);
      LuxuryShuttleBooth.checkTimes.delete(AM);
      return;
    }
    if (paid() > 0) {
      for (const I of countedMoney) if (I instanceof Obj) I.qdel();
      if (this.mayTell(AM)) AM.toChat(`<span class='notice'>$${paid()} received. You need $${this.threshold - paid()} more.</span>`);
    }
    super.bumpedBy(AM);
  }
}

/** /obj/effect/decal/hammerandsickle: three tiles across, so its pixel offsets stay as they are when it turns */
export class HammerAndSickle extends Decal {
  override type = "/obj/effect/decal/hammerandsickle";
  protected override shuttleRotateOffset() {}
}

registerType("/obj/effect/decal/hammerandsickle", HammerAndSickle);
registerType("/obj/machinery/power/emitter/energycannon/magical", WabbajackStatue);
registerType("/obj/structure/table/abductor/wabbajack", WabbajackAltar);
registerType("/mob/living/simple_animal/drone/snowflake/bardrone", BarDrone);
registerType("/mob/living/simple_animal/hostile/alien/maid/barmaid", Barmaid);
registerType("/obj/structure/table/wood/bar", BarTable);
registerType("/obj/effect/forcefield/luxury_shuttle", LuxuryShuttleBooth);

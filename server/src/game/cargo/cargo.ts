// The supply shuttle and the supply consoles (shuttle/supply.dm, cargo/console.dm, SSshuttle's supply vars). Orders
// go on the shopping list (requests wait for approval); the shuttle buys them as it leaves CentCom and sells whatever
// is loose aboard when it gets back there. The export scanner (cargo/export_scanner.dm) is here too
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Item as ItemBase, type Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Computer } from "../machinery/computer";
import { Circuitboard, boardStateOf, type BoardState } from "../machinery/construction";
import type { UIHost } from "../ui";
import { SSshuttle } from "../shuttle/emergency";
import { Shuttle, ShuttleMode, shuttleClasses } from "../shuttle/shuttle";
import { departmentBudgets, adjustDepartment, bankCardTalk, getAccount, type Account } from "../economy";
import { Human, isBlockedTurf } from "../mobs/human";
import { IdCard } from "../items/items";
import { Living } from "../mobs/living";
import { Silicon } from "../mobs/silicon";
import { messageAdmins } from "../announce";
import { bountyShipItemAndContents } from "./bounties";
import { exportItemAndContents, ExportReport, EXPORT_CARGO, EXPORT_EMAG, EXPORT_CONTRABAND } from "./exports";
import { supplyPackMap } from "./packs";
import { SupplyOrder, generateCombo } from "./order";
import type { Crate, OwnedCrate } from "../objects/crates";
import { isStationLevel } from "../levels";
import { prompts } from "../input";
import { Obj } from "../../engine/obj";
import { rand, strippedInput } from "../util";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { SSblackbox, FeedbackType } from "../blackbox";

/** The cargo department account's account_holder */
const CARGO_BUDGET_HOLDER = "Cargo Budget";
/** A private purchase costs this much more, the difference going to cargo */
const SELF_PAID_MARKUP = 1.1;

/** SSshuttle's supply vars */
export const cargo = {
  /** Order number given to the next order */
  ordernum: rand(1, 9000),
  shoppinglist: [] as SupplyOrder[],
  requestlist: [] as SupplyOrder[],
  orderhistory: [] as SupplyOrder[],
  /** Remarks from CentCom on how well you checked the last order */
  centcomMessage: "",
  /** shuttle_loan: CentCom wants to borrow the shuttle (events/shuttle_loan.ts) */
  shuttleLoan: null as { dispatched: boolean; loanShuttle(): void } | null,
  /** supplyBlocked: how many things are blockading trade */
  supplyBlocked: 0,
};

/** SSshuttle.tradeBlockade: the pirates' data siphons, which strand the supply shuttle */
const tradeBlockade = new Set<{ destroyed: boolean }>();
export function registerTradeBlockade(bad: { destroyed: boolean }): void {
  tradeBlockade.add(bad);
  checkTradeBlockade();
}
export function clearTradeBlockade(bad: { destroyed: boolean }): void {
  tradeBlockade.delete(bad);
  checkTradeBlockade();
}
/** checkTradeBlockade(): a shuttle starting its engines is stranded; when the blockade lifts it's "docked" (and stays so, its timer gone) */
function checkTradeBlockade(): void {
  for (const d of [...tradeBlockade]) if (d.destroyed) tradeBlockade.delete(d);
  cargo.supplyBlocked = tradeBlockade.size;
  const supply = supplyShuttle();
  if (!supply) return;
  if (cargo.supplyBlocked && supply.mode === ShuttleMode.Igniting) {
    supply.mode = ShuttleMode.Stranded;
    supply.timer = 0;
  }
  if (!cargo.supplyBlocked && supply.mode === ShuttleMode.Stranded) supply.mode = ShuttleMode.Docked;
}

/** SSshuttle.supply */
export function supplyShuttle(): SupplyShuttle | null {
  const sh = SSshuttle.getShuttle("supply");
  return sh instanceof SupplyShuttle ? sh : null;
}

/** GLOB.blacklisted_cargo_types: things the shuttle refuses to carry */
const BLACKLIST = [
  "/mob/living", "/obj/structure/blob", "/obj/effect/rune", "/obj/structure/spider/spiderling", "/obj/item/disk/nuclear",
  "/obj/machinery/nuclearbomb", "/obj/item/beacon", "/obj/singularity/narsie", "/obj/singularity/wizard",
  "/obj/machinery/teleport/station", "/obj/machinery/teleport/hub", "/obj/machinery/quantumpad", "/obj/machinery/clonepod",
  "/obj/effect/mob_spawn", "/obj/effect/hierophant", "/obj/structure/receiving_pad", "/obj/effect/clockwork/spatial_gateway",
  "/obj/structure/destructible/clockwork/powered/clockwork_obelisk", "/obj/item/warp_cube", "/obj/machinery/rnd/production",
  "/obj/machinery/autolathe", "/obj/item/projectile/beam/wormhole", "/obj/effect/portal", "/obj/item/shared_storage",
  "/obj/structure/extraction_point", "/obj/machinery/syndicatebomb", "/obj/item/hilbertshotel", "/obj/item/swapper",
];
/** is_type_in_typecache(A, GLOB.blacklisted_cargo_types): the thing itself, not what's inside it */
export function isBlacklistedCargoType(a: Atom) {
  return BLACKLIST.some((b) => a.isType(b));
}
/** Is this, or anything inside it, on the cargo blacklist? */
export function cargoBlacklisted(a: Atom) {
  return a.getAllContents().some(isBlacklistedCargoType);
}

/** /obj/docking_port/mobile/supply */
export class SupplyShuttle extends Shuttle {
  /** Export categories for this run, set by the console sending the shuttle */
  exportCategories: number | null = EXPORT_CARGO;

  /** canMove(): nothing on the blacklist leaves the station */
  override canMove(): boolean {
    if (isStationLevel(this.z)) return this.checkBlacklist();
    return super.canMove();
  }

  /** check_blacklist() */
  checkBlacklist(): boolean {
    for (const T of this.turfs()) for (const a of T.getAllContents()) if (isBlacklistedCargoType(a)) return false;
    return true;
  }

  /** request(): only an idle shuttle can be sent */
  override request(dockId: string, user: Mob | null = null): boolean {
    if (this.mode !== ShuttleMode.Idle) return true;
    return super.request(dockId, user);
  }

  /** initiate_docking() into transit: buy when we leave home */
  override enterTransit(): void {
    if (this.currentDock === "supply_away" && !(SSshuttle.lockdown && isStationLevel(this.z)) && this.canMove()) this.buy();
    super.enterTransit();
  }

  /** initiate_docking(): buy when we leave home, sell when we get there */
  override initiateDocking(dockId: string | null, movementDirection = 0, force = false): boolean {
    if (this.currentDock === "supply_away") this.buy();
    if (!super.initiateDocking(dockId, movementDirection, force)) return false;
    if (this.currentDock === "supply_away") this.sell();
    return true;
  }

  /** buy(): the shopping list is paid for and packed onto the shuttle, the small items grouped by who paid */
  buy(): void {
    // Combo boxes holding the small item orders, by who paid
    const miscboxes = new Map<string, Crate>();
    // The order numbers in each box, for its manifest
    const miscOrderNum = new Map<string, string>();
    const miscContents = new Map<string, string[]>();
    if (!cargo.shoppinglist.length) return;
    const emptyTurfs = this.turfs().filter((T) => T.isType("/turf/open/floor") && !isBlockedTurf(T));
    const takeTurf = () => emptyTurfs.splice(Math.floor(Math.random() * emptyTurfs.length), 1)[0];

    let value = 0;
    let purchases = 0;
    for (const SO of [...cargo.shoppinglist]) {
      if (!emptyTurfs.length) break;
      let price = SO.pack.cost;
      const D = SO.payingAccount;
      // Someone paid out of pocket
      if (D) price *= SELF_PAID_MARKUP;
      const holder = D ? D.holder : CARGO_BUDGET_HOLDER;
      const paid = D ? D.adjustMoney(-price) : adjustDepartment("CAR", -price);
      if (!paid) {
        if (D) bankCardTalk(D, `Cargo order #${SO.id} rejected due to lack of funds. Credits required: ${price}`);
        continue;
      }
      if (D) {
        bankCardTalk(D, `Cargo order #${SO.id} has shipped. ${price} credits have been charged to your bank account.`);
        // Cargo gets the handling fee
        adjustDepartment("CAR", price - SO.pack.cost);
      }
      value += SO.pack.cost;
      cargo.shoppinglist.splice(cargo.shoppinglist.indexOf(SO), 1);
      cargo.orderhistory.push(SO);

      // Small items get piled in the misc box
      if (SO.pack.smallItem) {
        if (D) {
          if (!miscboxes.has(D.holder)) {
            const box = world.spawn<OwnedCrate>("/obj/structure/closet/crate/secure/owned", takeTurf());
            box.buyerAccount = D;
            box.name = `small items crate - purchased by ${D.holder}`;
            miscboxes.set(D.holder, box);
            miscContents.set(D.holder, []);
          }
          miscContents.get(D.holder)!.push(...SO.pack.contains);
          miscOrderNum.set(D.holder, `${miscOrderNum.get(D.holder) ?? ""}#${SO.id}  `);
        } else {
          // No private payment, so it all goes in a generic crate
          if (!miscboxes.has("Cargo")) {
            const box = world.spawn<Crate>("/obj/structure/closet/crate/secure", takeTurf());
            box.name = "small items crate";
            box.reqAccess = [];
            miscboxes.set("Cargo", box);
            miscContents.set("Cargo", []);
          }
          miscContents.get("Cargo")!.push(...SO.pack.contains);
          if (SO.pack.access) miscboxes.get("Cargo")!.reqAccess!.push(SO.pack.access);
          miscOrderNum.set("Cargo", `${miscOrderNum.get("Cargo") ?? ""}#${SO.id}  `);
        }
      } else SO.generate(takeTurf());

      SSblackbox.recordFeedback(FeedbackType.NestedTally, "cargo_imports", 1, [String(SO.pack.cost), SO.pack.name]);
      investigateLog(this, `Order #${SO.id} (${escapeHtml(SO.pack.name)}, placed by ${keyName(SO.ordererUserkey)}), paid by ${holder} has shipped.`, InvestigateSubject.Cargo);
      if (SO.pack.dangerous) messageAdmins(`A ${SO.pack.name} ordered by ${keyName(SO.ordererUserkey)}, paid by ${holder} has shipped.`);
      purchases++;
    }

    for (const [I, box] of miscboxes) generateCombo(box, I, miscContents.get(I)!, miscOrderNum.get(I)!);
    investigateLog(this, `${purchases} orders in this shipment, worth ${value} credits. ${departmentBudgets.CAR ?? 0} credits left.`, InvestigateSubject.Cargo);
  }

  /** sell(): everything loose aboard (and mechs) is exported, and CentCom says what it paid for */
  sell(): void {
    const presalePoints = departmentBudgets.CAR ?? 0;
    let msg = "";
    let matchedBounty = false;
    const ex = new ExportReport();
    for (const T of this.turfs()) {
      for (const AM of [...T.contents]) {
        if (AM.isType("/mob/camera")) continue;
        if (bountyShipItemAndContents(AM, false)) matchedBounty = true;
        if (!AM.anchored || AM.isType("/obj/mecha")) exportItemAndContents(AM, this.exportCategories ?? 0, { report: ex });
      }
    }
    // ugh
    ex.exportedAtoms.push(".");
    if (matchedBounty) msg += "Bounty items received. An update has been sent to all bounty consoles. ";
    for (const E of ex.totalAmount.keys()) {
      const exportText = E.printout(ex);
      if (!exportText) continue;
      msg += `${exportText}\n`;
      adjustDepartment("CAR", ex.totalValue.get(E) ?? 0);
    }
    cargo.centcomMessage = msg;
    investigateLog(this, `Shuttle contents sold for ${(departmentBudgets.CAR ?? 0) - presalePoints} credits. Contents: ${ex.exportedAtoms.join(",")}. Message: ${cargo.centcomMessage || "none."}`, InvestigateSubject.Cargo);
  }
}
shuttleClasses.set("/obj/docking_port/mobile/supply", SupplyShuttle);

const SAFETY_WARNING = "For safety reasons, the automated supply shuttle cannot transport live organisms, human remains, classified nuclear weaponry, homing beacons or machinery housing any form of artificial intelligence.";
const BLOCKADE_WARNING = "Bluespace instability detected. Shuttle movement impossible.";

export class CargoConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/cargo";
  requestonly = false;
  contraband = false;
  uiKind = "cargo";
  uiSize: [number, number] = [1000, 800];

  override initialize() {
    super.initialize();
    this.requestonly = this.isType("/obj/machinery/computer/cargo/request");
    const board = boardStateOf(this);
    this.contraband = !!board?.contraband;
    this.emagged = !!board?.emagged;
  }

  /**
   * get_export_categories(): it works out the categories but never returns them, so a shuttle sent from a console
   * exports with none, and everything aboard is deleted unsold
   */
  getExportCategories(): number | null {
    let cat = EXPORT_CARGO;
    if (this.contraband) cat |= EXPORT_CONTRABAND;
    if (this.emagged) cat |= EXPORT_EMAG;
    void cat;
    return null;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    user?.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} swipes a suspicious card through ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You adjust ${escapeHtml(this.name)}'s routing and receiver spectrum, unlocking special supplies and contraband.</span>`);
    this.emagged = true;
    this.contraband = true;
    // This also permanently sets this on the circuit board
    const board = boardStateOf(this);
    if (board) board.contraband = board.emagged = true;
    return true;
  }

  /** Clicked with an ID card in hand, a department's budget card included, it opens as it would to an empty hand: what
   *  is bought directly is then charged to that card */
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (W instanceof IdCard && user.intent !== Intent.Harm) return this.attackHand(user), true;
    return super.attackBy(W, user, params);
  }

  uiData(_user: Mob): Record<string, unknown> {
    const supply = supplyShuttle();
    let message = "Remember to stamp and send back the supply manifests.";
    if (cargo.centcomMessage) message = cargo.centcomMessage;
    if (cargo.supplyBlocked) message = BLOCKADE_WARNING;
    const supplies: Record<string, { name: string; packs: { name: string; cost: number; id: string; desc: string; small_item: boolean; access: number }[] }> = {};
    for (const [id, P] of supplyPackMap()) {
      supplies[P.group] ??= { name: P.group, packs: [] };
      if ((P.hidden && !this.emagged) || (P.contraband && !this.contraband) || (P.special && !P.specialEnabled) || P.DropPodOnly) continue;
      // If there is a description, use it. Otherwise use the pack's name
      supplies[P.group].packs.push({ name: P.name, cost: P.cost, id, desc: P.desc || P.name, small_item: P.smallItem, access: P.access });
    }
    return {
      requestonly: this.requestonly,
      location: supply?.getStatusText() ?? "",
      points: "CAR" in departmentBudgets ? departmentBudgets.CAR : null,
      away: supply?.currentDock === "supply_away",
      docked: supply?.mode === ShuttleMode.Idle,
      loan: !!cargo.shuttleLoan,
      loan_dispatched: !!cargo.shuttleLoan?.dispatched,
      message,
      supplies,
      cart: cargo.shoppinglist.map((SO) => ({ object: SO.pack.name, cost: SO.pack.cost, id: SO.id, orderer: SO.orderer, paid: !!SO.payingAccount })),
      requests: cargo.requestlist.map((SO) => ({ object: SO.pack.name, cost: SO.pack.cost, orderer: SO.orderer, reason: SO.reason, id: SO.id })),
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>): boolean | Promise<boolean> {
    return this.order(user, action, params);
  }
  private async order(user: Mob, action: string, params: Record<string, unknown>): Promise<boolean> {
    if (action !== "add" && this.requestonly) return false;
    const supply = supplyShuttle();
    let changed = false;
    switch (action) {
      case "send":
        if (!supply) return false;
        if (!supply.canMove()) {
          this.say(SAFETY_WARNING);
          return false;
        }
        if (cargo.supplyBlocked) {
          this.say(BLOCKADE_WARNING);
          return false;
        }
        if (supply.currentDock === "supply_home") {
          supply.exportCategories = this.getExportCategories();
          SSshuttle.moveShuttle("supply", "supply_away", true);
          this.say("The supply shuttle is departing.");
          investigateLog(this, `${keyName(user)} sent the supply shuttle away.`, InvestigateSubject.Cargo);
        } else {
          investigateLog(this, `${keyName(user)} called the supply shuttle.`, InvestigateSubject.Cargo);
          this.say(`The supply shuttle has been called and will arrive in ${supply.timeLeft(60_000)} minutes.`);
          SSshuttle.moveShuttle("supply", "supply_home", true);
        }
        changed = true;
        break;
      case "loan":
        if (!cargo.shuttleLoan) return false;
        if (cargo.supplyBlocked) {
          this.say(BLOCKADE_WARNING);
          return false;
        }
        if (supply?.mode !== ShuttleMode.Idle || supply.currentDock !== "supply_away") return false;
        cargo.shuttleLoan.loanShuttle();
        this.say("The supply shuttle has been loaned to CentCom.");
        changed = true;
        break;
      case "add":
        changed = await this.add(user, String(params.id), Number(params.self_paid) || 0);
        break;
      case "remove": {
        const i = cargo.shoppinglist.findIndex((SO) => SO.id === Number(params.id));
        if (i >= 0) {
          cargo.shoppinglist.splice(i, 1);
          changed = true;
        }
        break;
      }
      case "clear":
        cargo.shoppinglist.length = 0;
        changed = true;
        break;
      case "approve": {
        const SO = cargo.requestlist.find((x) => x.id === Number(params.id));
        if (SO) {
          cargo.requestlist.splice(cargo.requestlist.indexOf(SO), 1);
          cargo.shoppinglist.push(SO);
          changed = true;
        }
        break;
      }
      case "deny": {
        const i = cargo.requestlist.findIndex((SO) => SO.id === Number(params.id));
        if (i >= 0) {
          cargo.requestlist.splice(i, 1);
          changed = true;
        }
        break;
      }
      case "denyall":
        cargo.requestlist.length = 0;
        changed = true;
        break;
    }
    // post_signal("supply"): no status display answers the "supply" command
    return changed;
  }

  /** "add": an order (paid privately, or a request for approval from a request console), with its requisition form */
  private async add(user: Mob, id: string, selfPaid: number): Promise<boolean> {
    const pack = supplyPackMap().get(id);
    if (!pack) return false;
    if ((pack.hidden && !this.emagged) || (pack.contraband && !this.contraband) || pack.DropPodOnly) return false;
    let name: string | null = "*None Provided*";
    let rank = "*None Provided*";
    const userkey = user.userkey;
    if (user instanceof Human) {
      name = user.getAuthentificationName();
      rank = user.getAssignment("No id", "No job", true);
    } else if (user instanceof Silicon) {
      name = user.realName;
      rank = "Silicon";
    }
    let account: Account | null = null;
    if (selfPaid && user instanceof Human) {
      const idCard = user.getIdcard(true);
      if (!idCard) {
        this.say("No ID card detected.");
        return false;
      }
      account = getAccount(idCard.account);
      if (!account) {
        this.say("Invalid bank account.");
        return false;
      }
    }
    let reason: string | null = "";
    if (this.requestonly && !selfPaid) {
      reason = strippedInput(await prompts.text(user, name ?? "", "Reason:", 1024, ""));
      if (reason === null || !this.uiCanUse(user)) return false;
    }
    const SO = new SupplyOrder(pack, name, rank, userkey, reason, account);
    SO.generateRequisition(this.getTurf());
    if (this.requestonly && !selfPaid) cargo.requestlist.push(SO);
    else {
      cargo.shoppinglist.push(SO);
      if (selfPaid) this.say(`Order processed. The price will be charged to ${account!.holder}'s bank account on delivery.`);
    }
    return true;
  }

  /** ui_act()'s ..(): still able to use the console */
  uiCanUse(user: Mob): boolean {
    return !this.destroyed && !(user instanceof Living && user.incapacitated()) && (user.adjacent(this) || user.hasUnlimitedAccess());
  }
}

/** The export scanner (cargo/export_scanner.dm): link it to a cargo console, then point it at things to see what
 *  CentCom would pay for them, contents and all */
export class ExportScanner extends ItemBase {
  override type = "/obj/item/export_scanner";
  console: CargoConsole | null = null;
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.console) l.push(`<span class='notice'>${escapeHtml(this.name)} is not currently linked to a cargo console.</span>`);
    return l;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!(target instanceof Obj) || !proximity) return;
    if (target instanceof CargoConsole) {
      if (!target.requestonly) {
        this.console = target;
        user.toChat(`<span class='notice'>Scanner linked to ${escapeHtml(target.name)}.</span>`);
      }
    } else if (!this.console) user.toChat(`<span class='warning'>You must link ${escapeHtml(this.name)} to a cargo console first!</span>`);
    else {
      // The console's export categories come back empty, so nothing scans with a value
      const ex = exportItemAndContents(target, this.console.getExportCategories() ?? 0, { dryRun: true });
      let price = 0;
      for (const x of ex.totalAmount.keys()) price += ex.totalValue.get(x) ?? 0;
      if (price) user.toChat(`<span class='notice'>Scanned ${escapeHtml(target.name)}, value: <b>${price}</b> credits${target.contents.length ? " (contents included)" : ""}.</span>`);
      else user.toChat(`<span class='warning'>Scanned ${escapeHtml(target.name)}, no export value.</span>`);
      if (bountyShipItemAndContents(target, true)) user.toChat("<span class='notice'>Scanned item is eligible for one or more bounties.</span>");
    }
  }
}

/** /obj/item/circuitboard/computer/cargo: a multitool widens what its console can order, an emag unlocks everything */
export class CargoBoard extends Circuitboard {
  override type = "/obj/item/circuitboard/computer/cargo";
  contraband = false;

  override saveState(): BoardState {
    return { ...super.saveState(), contraband: this.contraband, emagged: this.emagged };
  }
  override loadState(s: BoardState | undefined) {
    super.loadState(s);
    this.contraband = !!s?.contraband;
    this.emagged = !!s?.emagged;
  }
  override multitoolAct(user: Mob, _I: ItemBase) {
    if (this.emagged) user.toChat("<span class='notice'>The spectrum chip is unresponsive.</span>");
    else {
      this.contraband = !this.contraband;
      user.toChat(`<span class='notice'>Receiver spectrum set to ${this.contraband ? "Broad" : "Standard"}.</span>`);
    }
    return true;
  }
  override emagAct(user: Mob | null): boolean {
    if (this.emagged) return false;
    this.contraband = true;
    this.emagged = true;
    user?.toChat(`<span class='notice'>You adjust ${escapeHtml(this.name)}'s routing and receiver spectrum, unlocking special supplies and contraband.</span>`);
    return true;
  }
}

/** The express console's: emagged, its pods land anywhere, and a multitool puts that right */
export class ExpressCargoBoard extends CargoBoard {
  override type = "/obj/item/circuitboard/computer/cargo/express";
  override multitoolAct(user: Mob, _I: ItemBase) {
    user.toChat(`<span class='notice'>${this.emagged ? "You reset the routing protocols to" : "Routing protocols are already set to"}: "factory defaults".</span>`);
    this.emagged = false;
    return true;
  }
  override emagAct(user: Mob | null): boolean {
    user?.toChat("<span class='notice'>You change the routing protocols, allowing the Drop Pod to land anywhere on the station.</span>");
    this.emagged = true;
    return true;
  }
}

registerType("/obj/item/circuitboard/computer/cargo", CargoBoard);
registerType("/obj/item/circuitboard/computer/cargo/express", ExpressCargoBoard);
registerType("/obj/machinery/computer/cargo", CargoConsole);
registerType("/obj/item/export_scanner", ExportScanner);

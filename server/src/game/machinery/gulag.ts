// Sending prisoners to the labor camp. Ported from game/machinery/gulag_teleporter.dm (the teleporter that strips
// and dresses the prisoner, and the beacon at the camp), machinery/computer/prisoner/gulag_teleporter.dm (its
// console) and game/machinery/gulag_item_reclaimer.dm (where prisoners get their things back).
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, CLICK_CD_BREAKOUT, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Machinery, NOPOWER, BROKEN, MAINT } from "./machinery";
import { Computer } from "./computer";
import { openUI, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { IdCard } from "../items/items";
import { getAccount, adjustDepartment, Department } from "../economy";
import { securityRecordOf, CriminalStatus, type DataRecord } from "../datacore";
import { doSparks } from "../effects/effects";
import { ACCESS } from "../access";
import { log, LogCategory } from "../../log";
import { displayTimeText } from "../util";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}, extra = "") => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'${extra}>${label}</a>`;
type PrisonerId = Item & { points?: number; goal?: number; registeredName?: string | null };
const isPrisonerId = (i: unknown): i is PrisonerId => i instanceof Item && i.isType("/obj/item/card/id/prisoner");
/** What the teleporter leaves on the prisoner: implants and whatever keeps them breathing */
const KEPT = ["/obj/item/implant", "/obj/item/clothing/suit/space/eva/plasmaman", "/obj/item/clothing/under/plasmaman", "/obj/item/clothing/head/helmet/space/plasmaman", "/obj/item/tank/internals", "/obj/item/clothing/mask/breath", "/obj/item/clothing/mask/gas"];

export class GulagBeacon extends Obj {
  override type = "/obj/structure/gulag_beacon";
}

export class GulagTeleporter extends Machinery {
  override type = "/obj/machinery/gulag_teleporter";
  override stateOpen = false;
  locked = false;
  messageCooldown = 0;
  /** Deciseconds to kick the door open from inside */
  breakoutTime = 600;
  jumpsuitType = "/obj/item/clothing/under/rank/prisoner";
  shoesType = "/obj/item/clothing/shoes/sneakers/orange";
  reclaimer(): GulagReclaimer | null {
    return ([...world.instancesOf(GulagReclaimer)].find((a) => !a.destroyed) as GulagReclaimer | undefined) ?? null;
  }
  override updateIcon() {
    let s = "implantchair" + (this.stateOpen ? "_open" : "");
    if (this.stat & (NOPOWER | BROKEN)) {
      s += "_unpowered";
      if (this.stat & MAINT || this.panelOpen) s += "_maintenance";
    } else if (this.stat & MAINT || this.panelOpen) s += "_maintenance";
    else if (this.occupant) s += "_occupied";
    this.iconState = s;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  /** interact() */
  override attackHand(user: Mob) {
    if (this.locked) return user.toChat(`<span class='warning'>${e(this.name)} is locked!</span>`), true;
    this.toggleOpen(user);
    return true;
  }
  /** updateUsrDialog(): it has no window */
  override updateUsrDialog() {}
  /** attackby(): the panel with nobody inside, then taking it apart, then prying it open */
  override screwdriverAct(user: Mob, I: Item): boolean | Promise<boolean> {
    if (this.occupant || !this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, I)) return false;
    this.updateIcon();
    return true;
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultDeconstructionCrowbar(user, I) || this.defaultPryOpen(user, I);
  }
  /** toggle_open() */
  toggleOpen(user?: Mob) {
    if (this.panelOpen) return void user?.toChat("<span class='notice'>Close the maintenance panel first.</span>");
    if (this.stateOpen) return void this.closeMachine();
    if (!this.locked) this.openMachine();
  }
  relaymove(user: Mob) {
    if (user.stat !== Stat.Conscious) return;
    if (this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 50;
        user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
  }
  containerResist(user: Living) {
    if (!this.locked) return void this.openMachine();
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
    user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the door of ${e(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${e(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${e(this.name)}.</span>`);
    void (async () => {
      if (!(await user.doAfter(this.breakoutTime, this))) return;
      if (user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen || !this.locked) return;
      this.locked = false;
      user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
      this.openMachine();
    })();
  }
  /** Take everything that isn't keeping them alive; the reclaimer holds it for them */
  stripOccupant() {
    const h = this.occupant;
    if (!(h instanceof Human)) return;
    const rec = this.reclaimer();
    const stored: Item[] = [];
    const worn = [...Object.values(h.slots), ...h.held].filter((i): i is Item => i instanceof Item);
    for (const w of worn) {
      if (KEPT.some((t) => w.isType(t))) continue;
      h.unequip(w, true);
      if (w.isType("/obj/item/restraints/handcuffs")) w.forceMove(this.getTurf());
      else if (rec) (w.forceMove(rec), stored.push(w));
      else w.forceMove(this);
    }
    if (rec) rec.stored.set(h, [...(rec.stored.get(h) ?? []), ...stored]);
  }
  handlePrisoner(id: Item | null, criminalRecord: DataRecord | null) {
    const h = this.occupant;
    if (!(h instanceof Human)) return;
    this.stripOccupant();
    if (h.speciesId !== "plasmaman") h.equipToAppropriateSlot(world.spawn<Item>(this.jumpsuitType, this));
    h.equipToAppropriateSlot(world.spawn<Item>(this.shoesType, this));
    if (id) h.equipToAppropriateSlot(id);
    if (criminalRecord) criminalRecord.fields.criminal = CriminalStatus.Incarcerated;
  }
}

export class GulagConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/prisoner/gulag_teleporter_computer";
  defaultGoal = 200;
  containedId: PrisonerId | null = null;
  teleporter: GulagTeleporter | null = null;
  beacon: GulagBeacon | null = null;
  uiKind = "tgui_page";
  uiSize: [number, number] = [455, 440];
  override initialize() {
    super.initialize();
    this.addTimer(() => this.scanMachinery(), 1);
  }
  scanMachinery() {
    this.teleporter = this.findTeleporter();
    this.beacon = this.findBeacon();
  }
  findTeleporter() {
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const t = world.turfAt(this.x + dx, this.y + dy, this.z);
      const tp = t?.contents.find((c) => c instanceof GulagTeleporter) as GulagTeleporter | undefined;
      if (tp?.isOperational()) return tp;
    }
    return null;
  }
  findBeacon() {
    return ([...world.instancesOf(GulagBeacon)][0] as GulagBeacon | undefined) ?? null;
  }
  allowedUser(user: Mob) {
    return user.isType("/mob/living/silicon") || user.getAccess().includes(ACCESS.armory);
  }
  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    openUI(user, this);
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (isPrisonerId(item)) {
      this.idInsert(user, item);
      return true;
    }
    return super.attackBy(item, user);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    this.idEject(user);
    return true;
  }
  idInsert(user: Mob, id: PrisonerId) {
    if (this.containedId) return user.toChat("<span class='warning'>There's already an ID card in the console!</span>");
    if (!user.transferItemTo(id, this)) return;
    this.containedId = id;
    user.visibleMessage(`<span class='notice'>${e(user.name)} inserts an ID card into the console.</span>`, "<span class='notice'>You insert the ID card into the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }
  idEject(user: Mob) {
    if (!this.containedId) return user.toChat("<span class='warning'>There's no ID card in the console!</span>");
    const id = this.containedId;
    this.containedId = null;
    id.forceMove(this.getTurf());
    if (!user.isType("/mob/living/silicon") && user.adjacent(this)) user.putInHands(id);
    user.visibleMessage(`<span class='notice'>${e(user.name)} gets an ID card from the console.</span>`, "<span class='notice'>You get the ID card from the console.</span>");
    this.playSound("sound/machines/terminal_insert_disc.ogg", 50, false);
  }
  prisoner(): Human | null {
    const o = this.teleporter?.occupant;
    return o instanceof Human ? o : null;
  }
  record(p: Human | null) {
    return p ? securityRecordOf(p.realName) : null;
  }
  uiData() {
    const p = this.prisoner();
    const rec = this.record(p);
    let html = "<h3>Prisoner</h3><div class='statusDisplay'>";
    html += p ? `<b>Name:</b> ${e(p.realName)}<br><b>Criminal status:</b> ${e(rec?.fields.criminal ?? "No record")}` : "No prisoner detected.";
    html += "</div><h3>Labor camp teleporter</h3><div class='statusDisplay'>";
    if (this.teleporter) {
      const tp = this.teleporter;
      html += `Location: (${tp.x}, ${tp.y}, ${tp.z})<br>`;
      html += `Door: ${link("toggle_open", tp.stateOpen ? "Open" : "Closed")} | Lock: ${link("teleporter_lock", tp.locked ? "Locked" : "Unlocked")}`;
    } else html += `Not found. ${link("scan_teleporter", "Scan")}`;
    html += "</div><h3>Labor camp beacon</h3><div class='statusDisplay'>";
    html += this.beacon ? `Location: (${this.beacon.x}, ${this.beacon.y}, ${this.beacon.z})` : `Not found. ${link("scan_beacon", "Scan")}`;
    html += "</div><h3>Prisoner ID</h3><div class='statusDisplay'>";
    if (this.containedId) {
      html += `${link("handle_id", e(this.containedId.registeredName ?? this.containedId.name))}<br>`;
      html += `<b>Point goal:</b> ${link("set_goal", String(this.containedId.goal ?? 0), {}, " data-prompt='Set the amount of points:'")}`;
    } else html += link("handle_id", "Insert a prisoner ID");
    html += "</div><br>";
    const canTeleport = !!(p && this.containedId && this.beacon);
    html += canTeleport ? link("teleport", "Process Prisoner", {}, " data-confirm='Send this prisoner to the labor camp?'") : "<span class='linkOff'>Process Prisoner</span>";
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    this.playSound("sound/machines/terminal_prompt_confirm.ogg", 50, false);
    if (!this.allowedUser(user)) return user.toChat("<span class='warning'>Access denied.</span>"), true;
    const tp = this.teleporter;
    switch (action) {
      case "scan_teleporter":
        this.teleporter = this.findTeleporter();
        return true;
      case "scan_beacon":
        this.beacon = this.findBeacon();
        return true;
      case "handle_id": {
        if (this.containedId) this.idEject(user);
        else {
          const held = (user as Mob & { activeItem?(): Item | null }).activeItem?.() ?? null;
          if (isPrisonerId(held)) this.idInsert(user, held);
        }
        return true;
      }
      case "set_goal": {
        if (!this.containedId) return false;
        const n = Math.round(Number(params.value));
        if (!Number.isFinite(n)) return false;
        if (n > 1000) user.toChat("The entered amount of points is too large. Points have instead been set to the maximum allowed amount.");
        this.containedId.goal = Math.max(0, Math.min(1000, n || this.defaultGoal));
        return true;
      }
      case "toggle_open":
        if (!tp) return false;
        if (tp.locked) return user.toChat("The teleporter is locked"), true;
        tp.toggleOpen(user);
        return true;
      case "teleporter_lock":
        if (!tp) return false;
        if (tp.stateOpen) return user.toChat("Close the teleporter before locking!"), true;
        tp.locked = !tp.locked;
        return true;
      case "teleport":
        if (!tp || !this.beacon) return false;
        this.addTimer(() => this.teleport(user), 5);
        return true;
    }
    return false;
  }
  teleport(user: Mob) {
    const tp = this.teleporter;
    const prisoner = this.prisoner();
    const beacon = this.beacon;
    if (!tp || !prisoner || !beacon || beacon.destroyed) return;
    if (!this.containedId) return this.say("Warning: Unable to transfer prisoner without a valid Prisoner ID inserted!");
    const id = this.containedId;
    let defaulted = false;
    if (!id.goal) {
      defaulted = true;
      id.goal = this.defaultGoal;
      this.say(`${id.name}'s ID card goal defaulting to ${id.goal} points.`);
    }
    log(LogCategory.Game, `${user.userkey} teleported ${prisoner.userkey ?? prisoner.realName} to the Labor Camp (${beacon.x},${beacon.y},${beacon.z}) for ${defaulted ? "default goal of " : ""}${id.goal} points.`);
    this.containedId = null;
    tp.handlePrisoner(id, this.record(prisoner));
    this.playSound("sound/weapons/emitter.ogg", 50, true);
    prisoner.forceMove(beacon.getTurf());
    prisoner.paralyze(40);
    prisoner.toChat("<span class='warning'>The teleportation makes you a little dizzy.</span>");
    doSparks(3, true, prisoner);
    tp.locked = false;
    tp.toggleOpen();
  }
  override destroy() {
    this.containedId?.forceMove(this.getTurf());
    this.containedId = null;
    super.destroy();
  }
}

export class GulagReclaimer extends Machinery implements UIHost {
  override type = "/obj/machinery/gulag_item_reclaimer";
  /** Each processed prisoner's things */
  stored = new Map<Mob, Item[]>();
  uiKind = "tgui_page";
  uiSize: [number, number] = [455, 440];
  override emagAct() {
    if (this.emagged) return false;
    this.emagged = true;
    return true;
  }
  allowedUser(user: Mob) {
    return this.emagged || user.isType("/mob/living/silicon") || user.getAccess().includes(ACCESS.security);
  }
  /** Security can reclaim anything, and so can a prisoner who has met their quota */
  canReclaim(user: Mob) {
    if (this.allowedUser(user)) return true;
    const id = (user as Mob & { getIdCard?(): unknown }).getIdCard?.();
    return isPrisonerId(id) && (id.points ?? 0) >= (id.goal ?? 0);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData(user: Mob) {
    let html = "<h3>Stored items</h3>";
    for (const m of [...this.stored.keys()]) {
      if (m.destroyed) {
        this.say("Alert! Unable to locate vital signals of a previously processed prisoner. Ejecting equipment!");
        this.dropItems(m);
        continue;
      }
      html += `${e(m.realName ?? m.name)}: ${this.canReclaim(user) && (m === user || this.allowedUser(user)) ? link("release_items", "Release Items", { id: m.id }) : "<span class='linkOff'>Release Items</span>"}<br>`;
    }
    if (!this.stored.size) html += "No stored items.";
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "release_items") return false;
    const m = [...this.stored.keys()].find((k) => k.id === Number(params.id));
    if (!m) return false;
    if (!(this.canReclaim(user) && (m === user || this.allowedUser(user)))) return user.toChat("Access denied."), true;
    // An ID among their things registered to their own account
    const account = m instanceof Human ? m.getBankAccount() : false;
    let targetId: IdCard | null = null;
    for (const I of this.stored.get(m) ?? []) {
      if (I instanceof IdCard && I.account && getAccount(I.account) === account) {
        targetId = I;
        break;
      }
      const inner = I.getAllContents().find((c): c is IdCard => c instanceof IdCard && !!c.account && getAccount(c.account) === account);
      if (inner) {
        targetId = inner;
        break;
      }
    }
    const P = (user as Mob & { getIdcard?(handFirst?: boolean): unknown }).getIdcard?.(true);
    if (isPrisonerId(P)) {
      if (targetId) {
        getAccount(targetId.account)!.adjustMoney((P.points ?? 0) * 0.5);
        adjustDepartment(Department.Security, (P.points ?? 0) * 0.5);
      } else {
        world.spawn("/obj/item/holochip", this.getTurf()!, { credits: P.points });
        user.toChat(`An ID with your bank account registration was not located amongst your items, a sum of ${P.points} has been dispensed as holochips.`);
      }
    }
    this.dropItems(m);
    return true;
  }
  dropItems(m: Mob) {
    const items = this.stored.get(m);
    if (!items) return;
    for (const i of items) if (!i.destroyed) i.forceMove(this.getTurf());
    this.stored.delete(m);
  }
  override destroy() {
    for (const m of [...this.stored.keys()]) this.dropItems(m);
    super.destroy();
  }
}

registerType("/obj/structure/gulag_beacon", GulagBeacon);
registerType("/obj/machinery/gulag_teleporter", GulagTeleporter);
registerType("/obj/machinery/computer/prisoner/gulag_teleporter_computer", GulagConsole);
registerType("/obj/machinery/gulag_item_reclaimer", GulagReclaimer);

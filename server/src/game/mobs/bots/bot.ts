// bots: beepsky, medibots, cleanbots, floorbots, firebots, honkbots. ported from mob/living/simple_animal/bot/*.dm
// the base: on/off, an access card's worth of access, a radio, patrolling between nav beacons, getting summoned
// to a waypoint (by the AI or a PDA), the control panel (unlock with ID), emag/hack, and pathing with A*
import { world } from "../../../engine/world";
import { escapeHtml } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import type { Turf } from "../../../engine/turf";
import type { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { findPath } from "../../../engine/path";
import { SimpleAnimal } from "../simple";
import { Machinery } from "../../machinery/machinery";
import { Door } from "../../machinery/doors";
import { Radio, FREQS, broadcast } from "../../radio";
import { JOBS } from "../../jobs";
import { ACCESS } from "../../access";
import { hideUnderfloor } from "../../atmos/machines";
import { openUI, updateUIs, type UIHost } from "../../ui";
import { doSparks } from "../../effects/effects";
import { log, LogCategory } from "../../../log";
import { Stat } from "../../../engine/mob";

export enum BotMode {
  Idle = 0,
  Hunt,
  PrepArrest,
  Arrest,
  StartPatrol,
  Patrol,
  Summon,
  Cleaning,
  Repairing,
  MoveToWork,
  Healing,
  Responding,
}
export const MODE_NAMES: Record<BotMode, string> = {
  [BotMode.Idle]: "Idle", [BotMode.Hunt]: "In Pursuit", [BotMode.PrepArrest]: "Preparing to Arrest", [BotMode.Arrest]: "Arresting", [BotMode.StartPatrol]: "Beginning Patrol",
  [BotMode.Patrol]: "Patrolling", [BotMode.Summon]: "Summoned by PDA", [BotMode.Cleaning]: "Cleaning", [BotMode.Repairing]: "Repairing", [BotMode.MoveToWork]: "Proceeding to work site",
  [BotMode.Healing]: "Healing", [BotMode.Responding]: "Proceeding to AI waypoint",
};

// ---- nav beacons ----
export class NavBeacon extends Machinery {
  override type = "/obj/machinery/navbeacon";
  location = "";
  codesTxt = "";
  codes: Record<string, string> = {};
  level = 1;
  override initialize() {
    super.initialize();
    for (const e of String(this.codesTxt || "").split(";")) {
      if (!e) continue;
      const i = e.indexOf("=");
      if (i >= 0) this.codes[e.slice(0, i)] = e.slice(i + 1);
      else this.codes[e] = "1";
    }
    hideUnderfloor(this);
  }
  override process() {
    return undefined;
  }
}
export const patrolBeacons = (z: number) => [...world.atoms.values()].filter((a): a is NavBeacon => a instanceof NavBeacon && a.z === z && !!a.codes.patrol);

/** shared turn-by-turn stepping for everything that walks on purpose */
export abstract class Bot extends SimpleAnimal implements UIHost {
  override type = "/mob/living/simple_animal/bot";
  on = true;
  open = false;
  locked = true;
  hacked = false;
  botEmagged = false;
  mode: BotMode = BotMode.Idle;
  autoPatrol = false;
  baseSpeed = 2;
  radioChannel = "Common";
  /** job whose access we borrow (the original access_card got the job's access) */
  accessJob: string | null = null;
  extraAccess: number[] = [];
  path: Turf[] = [];
  tries = 0;
  frustration = 0;
  patrolTarget: Turf | null = null;
  nextDestination: string | null = null;
  summonTarget: Turf | null = null;
  radio: Radio | null = null;
  ignore = new Set<number>();
  uiKind = "botcontrol";
  uiSize: [number, number] = [360, 380];
  override wander = 0;
  override atmosRequirements = null;
  override minbodytemp = 0;
  override maxbodytemp = Infinity;

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.listening = false;
    this.radio.canhearRange = 0;
    this.lightRange = this.on ? 3 : 0;
    this.updateIcon();
  }
  override getAccess(): number[] {
    const job = this.accessJob ? JOBS.get(this.accessJob) : null;
    return [...(job?.access ?? []), ACCESS.robotics, ...this.extraAccess];
  }
  abstract baseState(): string;
  override updateIconState() {
    this.iconState = `${this.baseState()}${this.on ? 1 : 0}`;
  }
  turnOn() {
    if (this.stat === Stat.Dead) return;
    this.on = true;
    this.lightRange = 3;
    this.updateIcon();
    this.botReset();
  }
  turnOff() {
    this.on = false;
    this.lightRange = 0;
    this.botReset();
    this.updateIcon();
  }
  botReset() {
    this.path = [];
    this.patrolTarget = null;
    this.summonTarget = null;
    this.mode = BotMode.Idle;
    this.tries = 0;
    this.frustration = 0;
    this.ignore.clear();
  }
  /** say it out loud, or on our department channel */
  announce(text: string, channel: string | null = null) {
    if (!this.on) return;
    if (channel && this.radio) {
      const f = FREQS[channel] ?? FREQS.Common;
      broadcast(this.radio, this, text, "galactic_common", f);
    } else this.say(text);
  }
  /** doors we can open count as open for pathing */
  passThrough = (blocker: Atom) => blocker instanceof Door && !blocker.locked && !blocker.welded && (!blocker.reqAccess?.length && !blocker.reqOneAccess?.length ? true : blocker.checkAccessList(this.getAccess()));
  setPath(to: Turf | null, minDist = 0, max = 2000) {
    const here = this.getTurf();
    this.path = to && here ? findPath(this, here, to, { passThrough: this.passThrough, minDist, maxNodes: max }) ?? [] : [];
    return this.path.length > 0 || (!!to && !!here && Math.abs(here.x - to.x) + Math.abs(here.y - to.y) <= minDist);
  }
  /** take a step along the path. false if blocked */
  stepPath(): boolean {
    const next = this.path[0];
    const here = this.getTurf();
    if (!next || !here) return false;
    if (next === here) {
      this.path.shift();
      return true;
    }
    const dx = next.x - here.x, dy = next.y - here.y;
    const dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (this.step(dir)) {
      this.path.shift();
      this.tries = 0;
      return true;
    }
    // probably a door opening in our face. try again next tick, then give up
    if (++this.tries >= 6) {
      this.path = [];
      this.tries = 0;
    }
    return false;
  }
  /** walk toward a turf/atom along a fresh path (original bot_move) */
  moveTo(dest: Atom, minDist = 0) {
    const t = dest.getTurf();
    if (!t) return false;
    const last = this.path[this.path.length - 1];
    if (!this.path.length || !last || Math.abs(last.x - t.x) + Math.abs(last.y - t.y) > minDist) this.setPath(t, minDist);
    let moved = false;
    for (let i = 0; i < this.baseSpeed && this.path.length; i++) moved = this.stepPath() || moved;
    return moved;
  }

  // ---- patrol (original start_patrol/patrol_step/find_nearest_beacon) ----
  findPatrolTarget() {
    const here = this.getTurf();
    if (!here) return;
    let best: NavBeacon | null = null;
    let bd = Infinity;
    for (const b of patrolBeacons(this.z)) {
      const d = Math.max(Math.abs(b.x - here.x), Math.abs(b.y - here.y));
      if (d > 1 && d < bd) {
        best = b;
        bd = d;
      }
    }
    if (!best) {
      this.autoPatrol = false;
      this.mode = BotMode.Idle;
      this.announce("Disengaging patrol mode.");
      return;
    }
    this.patrolTarget = best.getTurf();
    this.nextDestination = best.codes.next_patrol ?? null;
  }
  nextPatrolTarget() {
    const b = patrolBeacons(this.z).find((x) => x.location === this.nextDestination);
    if (!b) return false;
    this.patrolTarget = b.getTurf();
    this.nextDestination = b.codes.next_patrol ?? null;
    return true;
  }
  patrolStep() {
    if (!this.autoPatrol) return void (this.mode = BotMode.Idle);
    if (!this.patrolTarget) {
      this.announce("Engaging patrol mode.");
      this.findPatrolTarget();
      if (!this.patrolTarget) return;
    }
    if (this.getTurf() === this.patrolTarget) {
      if (!this.nextPatrolTarget()) this.findPatrolTarget();
      this.path = [];
      return;
    }
    this.mode = BotMode.Patrol;
    if (!this.moveTo(this.patrolTarget) && !this.path.length) {
      if (!this.setPath(this.patrolTarget)) this.findPatrolTarget();
    }
  }
  summonStep() {
    if (!this.summonTarget) return void (this.mode = BotMode.Idle);
    if (this.getTurf() === this.summonTarget || (!this.moveTo(this.summonTarget) && !this.path.length)) {
      if (this.getTurf() !== this.summonTarget) this.announce("Unable to reach destination.");
      this.botReset();
    }
  }
  /** the AI (or a PDA) calling us somewhere */
  callBot(caller: Mob, waypoint: Turf) {
    this.botReset();
    this.summonTarget = waypoint;
    this.mode = this.isType("/mob/living/simple_animal/bot") && caller.isType("/mob/living/silicon/ai") ? BotMode.Responding : BotMode.Summon;
    this.announce(caller.isType("/mob/living/silicon/ai") ? "Priority waypoint set by AI. Proceeding." : "Responding.");
  }

  override aiTick() {
    if (!this.on || this.stat !== Stat.Conscious || this.client) return;
    if (this.mode === BotMode.Summon || this.mode === BotMode.Responding) return this.summonStep();
    this.botAction();
  }
  /** what the bot does when its not being summoned. subclasses fill it in */
  abstract botAction(): void;

  // ---- interaction ----
  override attackBy(item: Item, user: Mob) {
    const id = (item as Item & { getId?: () => { access: number[] } | null }).getId?.();
    if (id) {
      if (this.botEmagged) return user.toChat("<span class='danger'>ERROR</span>"), true;
      if (this.open) return user.toChat("<span class='warning'>Please close the access panel before locking it.</span>"), true;
      // Original bot_core req_one_access: robotics + the bot's own department
      if (id.access.includes(ACCESS.robotics) || this.unlockAccess().some((a) => id.access.includes(a))) {
        this.locked = !this.locked;
        user.toChat(`Controls are now ${this.locked ? "locked" : "unlocked"}.`);
        updateUIs(this);
      } else user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (this.locked) return user.toChat("<span class='warning'>The maintenance panel is locked.</span>"), true;
      this.open = !this.open;
      user.toChat(`<span class='notice'>The maintenance panel is now ${this.open ? "opened" : "closed"}.</span>`);
      return true;
    }
    if (item.isTool("welder") && user.intent !== "harm") {
      if (this.health >= this.maxHealth) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} does not need a repair!</span>`), true;
      if (!this.open) return user.toChat("<span class='warning'>Unable to repair with the maintenance panel closed!</span>"), true;
      this.adjustBruteLoss(-10);
      this.adjustFireLoss(-10);
      user.visibleMessage(`${escapeHtml(user.name)} repairs ${escapeHtml(this.name)}!`, `<span class='notice'>You repair ${escapeHtml(this.name)}.</span>`, undefined, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (user.intent === "harm") return super.attackHand(user);
    openUI(user, this);
    return true;
  }
  override attackAI(user: Mob) {
    openUI(user, this);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.locked) {
      this.locked = false;
      user?.toChat(`<span class='notice'>You bypass ${escapeHtml(this.name)}'s controls.</span>`);
      return true;
    }
    if (!this.open || this.botEmagged) return false;
    this.botEmagged = true;
    this.locked = true;
    this.botReset();
    user?.toChat(`<span class='warning'>You short out ${escapeHtml(this.name)}'s ${this.emagNoun()}.</span>`);
    log(LogCategory.Game, `${user?.ckey ?? "?"} emagged ${this.name}`);
    doSparks(3, this);
    return true;
  }
  emagNoun() {
    return "programming";
  }
  override death(gibbed = false) {
    this.visibleMessage(`<span class='boldannounce'>${escapeHtml(this.name)} blows apart!</span>`);
    doSparks(3, this);
    this.dropParts();
    super.death(gibbed);
    this.qdel();
  }
  /** who can unlock the control panel besides robotics (original bot_core req_one_access) */
  unlockAccess(): number[] {
    return [];
  }
  /** what falls out when we explode */
  dropParts() {}

  uiCanUse(user: Mob) {
    return user.isType("/mob/living/silicon") || (user.adjacent(this) && !user.incapacitated());
  }
  silicon(user: Mob) {
    return user.isType("/mob/living/silicon") || (user.isType("/mob/dead") && user.hasUnlimitedAccess());
  }
  uiData(user: Mob) {
    return {
      name: this.name,
      on: this.on,
      mode: MODE_NAMES[this.mode],
      locked: this.locked && !this.silicon(user),
      open: this.open,
      emagged: this.botEmagged,
      silicon: this.silicon(user),
      hacked: this.hacked,
      autoPatrol: this.autoPatrol,
      settings: this.settings(),
    };
  }
  /** bot specific toggles: [id, label, value] */
  settings(): [string, string, boolean | string][] {
    return [];
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "power") {
      if (this.on) this.turnOff();
      else this.turnOn();
      return true;
    }
    if (this.locked && !this.silicon(user)) return false;
    if (action === "patrol") {
      this.autoPatrol = !this.autoPatrol;
      this.botReset();
      return true;
    }
    if (action === "hack" && this.silicon(user)) {
      this.hacked = !this.hacked;
      this.botEmagged = this.hacked;
      user.toChat(this.hacked ? `<span class='warning'>You corrupt ${escapeHtml(this.name)}'s programming.</span>` : `<span class='notice'>You reset ${escapeHtml(this.name)}'s programming.</span>`);
      this.botReset();
      return true;
    }
    if (action === "setting") return this.toggle(String(params.id));
    return false;
  }
  toggle(_id: string): boolean {
    return false;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.health < this.maxHealth) l.push(this.health > this.maxHealth / 3 ? "<span class='warning'>It looks slightly damaged.</span>" : "<span class='warning'>It looks severely damaged!</span>");
    l.push(`Its maintenance panel is ${this.open ? "open" : "closed"}.`);
    return l;
  }
}

registerType("/obj/machinery/navbeacon", NavBeacon);

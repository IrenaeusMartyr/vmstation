// The bot base (mob/living/simple_animal/bot/bot.dm) and navigation beacons (game/machinery/navbeacon.dm). A bot has an
// access card (robotics, plus its job's), a radio, a bot core that decides who may unlock its controls, and a control
// panel. It patrols between nav beacons, answers PDA commands (stop and start patrol, summon) and AI calls (with
// all-access while it answers), opens the doors its card allows, scans its surroundings for work, and can carry a
// pAI. An emag unlocks it, then (with the panel open) makes it hostile for good; a silicon can hack it the same way,
// and undo that.
import { BulletAct } from "../../../engine/atom";
import type { Projectile } from "../../combat/weapons";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { resolvedVars } from "../../../engine/typetree";
import { findPath } from "../../../engine/path";
import { dirTo, NORTH, NORTHEAST, NORTHWEST, SOUTH, SOUTHEAST, SOUTHWEST } from "@vmstation/shared";
import type { Overlay } from "@vmstation/shared";
import { SimpleAnimal } from "../simple";
import { Living } from "../living";
import { Machinery } from "../../machinery/machinery";
import { Door, Windoor } from "../../machinery/doors";
import type { Radio, EncryptionKey } from "../../radio";
import { RADIO_CHANNELS } from "../../communications";
import { livingRadio, MODE_DEPARTMENT, MODE_HEADSET } from "../../speech";
import { REDUCE_RANGE } from "../../../engine/item";
import { JOBS } from "../../jobs";
import { ACCESS, allStationAccess } from "../../access";
import { hideUnderfloor } from "../../atmos/machines";
import { doSparks } from "../../effects/effects";
import { registerUI } from "../../ui";
import { messageAdminsHtml } from "../../announce";
import { log, LogCategory } from "../../../log";
import { pick, prob, shuffle } from "../../util";
import { Airlock } from "../../machinery/airlock";
import { Obj } from "../../../engine/obj";

/** BOT_STEP_DELAY and BOT_STEP_MAX_RETRIES */
export const BOT_STEP_DELAY = 400;
export const BOT_STEP_MAX_RETRIES = 5;
/** DEFAULT_SCAN_RANGE */
export const DEFAULT_SCAN_RANGE = 7;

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
  Deliver,
  GoHome,
  Blocked,
  Nav,
  WaitForNav,
  NoRoute,
}
/** mode_name: what each mode reads as on the remote bot control interface */
export const MODE_NAMES: Record<number, string> = {
  1: "In Pursuit", 2: "Preparing to Arrest", 3: "Arresting", 4: "Beginning Patrol", 5: "Patrolling", 6: "Summoned by PDA",
  7: "Cleaning", 8: "Repairing", 9: "Proceeding to work site", 10: "Healing", 11: "Proceeding to AI waypoint",
  12: "Navigating to Delivery Location", 13: "Navigating to Home", 14: "Waiting for clear path", 15: "Calculating navigation path",
  16: "Pinging beacon network", 17: "Unable to reach destination",
};

/** bot_type flags, for the PDA bot interlink */
export const SEC_BOT = 1 << 0, MULE_BOT = 1 << 1, FLOOR_BOT = 1 << 2, CLEAN_BOT = 1 << 3, MED_BOT = 1 << 4, HONK_BOT = 1 << 5, FIRE_BOT = 1 << 6;

// ---- navigation beacons ----

/** GLOB.navbeacons by z, and GLOB.deliverybeacons */
const navbeacons = new Map<number, Set<NavBeacon>>();
export const deliveryBeaconList = new Set<NavBeacon>();
export const patrolBeacons = (z: number): NavBeacon[] => [...(navbeacons.get(z) ?? [])].filter((b) => !b.destroyed);
export const deliveryBeacons = (): NavBeacon[] => [...deliveryBeaconList].filter((b) => !b.destroyed);

export class NavBeacon extends Machinery {
  override type = "/obj/machinery/navbeacon";
  open = false;
  locked = true;
  location = "";
  codes: Record<string, string> = {};
  codesTxt = "";
  override initialize() {
    super.initialize();
    this.setCodes();
    hideUnderfloor(this);
    this.register();
    this.updateIcon();
  }
  override destroy() {
    this.unregister(this.z);
    super.destroy();
  }
  /** On the patrol list of its level, and the list of places to deliver to */
  private register() {
    if (this.codes.patrol) {
      let set = navbeacons.get(this.z);
      if (!set) navbeacons.set(this.z, (set = new Set()));
      set.add(this);
    }
    if (this.codes.delivery) deliveryBeaconList.add(this);
  }
  private unregister(z: number) {
    navbeacons.get(z)?.delete(this);
    deliveryBeaconList.delete(this);
  }
  override onTransitZ(oldZ: number, newZ: number) {
    this.unregister(oldZ);
    this.register();
    super.onTransitZ(oldZ, newZ);
  }
  override afterShuttleMove(oldT: Turf, rotation: number) {
    super.afterShuttleMove(oldT, rotation);
    hideUnderfloor(this);
  }
  /** set_codes(): "tag1;tag2" or "tag1=value;tag2=value" */
  setCodes() {
    if (!this.codesTxt) return;
    this.codes = {};
    for (const entry of String(this.codesTxt).split(";")) {
      if (!entry) continue;
      const i = entry.indexOf("=");
      if (i >= 0) this.codes[entry.slice(0, i)] = entry.slice(i + 1);
      else this.codes[entry] = "1";
    }
  }
  override updateIconState() {
    const state = `navbeacon${this.open ? 1 : 0}`;
    this.iconState = this.invisibility ? `${state}-f` : state;
  }
  override process() {
    return undefined;
  }
  private intact() {
    return !!(this.getTurf() as Turf & { intact?: boolean } | null)?.intact;
  }
  override attackBy(I: Item, user: Mob) {
    // No interaction while a T-ray scanner only reveals it
    if (this.intact()) return true;
    if (I.isTool("screwdriver")) {
      this.open = !this.open;
      user.visibleMessage(`${e(user.name)} ${this.open ? "opens" : "closes"} the beacon's cover.`, `<span class='notice'>You ${this.open ? "open" : "close"} the beacon's cover.</span>`);
      this.updateIcon();
      return true;
    }
    if (I.isType("/obj/item/card/id") || I.isType("/obj/item/pda")) {
      if (this.open) {
        if (this.allowed(user)) {
          this.locked = !this.locked;
          user.toChat(`<span class='notice'>Controls are now ${this.locked ? "locked" : "unlocked"}.</span>`);
        } else user.toChat("<span class='danger'>Access denied.</span>");
      } else user.toChat("<span class='warning'>You must open the cover first!</span>");
      return true;
    }
    return super.attackBy(I, user);
  }
  override attackAI(user: Mob) {
    this.uiInteract(user, true);
    return true;
  }
  override attackHand(user: Mob) {
    this.uiInteract(user, false);
    return true;
  }
  uiInteract(user: Mob, ai: boolean) {
    if (this.intact()) return;
    // The controls can't be altered with the cover closed, unless you're an AI
    if (!this.open && !ai) return void user.toChat("<span class='warning'>The beacon's control cover is closed!</span>");
    const link = (p: Record<string, unknown>, label: string, prompt?: string) => `<a href='#' data-act='beacon' data-p='${e(JSON.stringify({ beacon: this.id, ...p }))}'${prompt ? ` data-prompt='${e(prompt)}'` : ""}>${label}</a>`;
    let t: string;
    if (this.locked && !ai) {
      t = `<TT><B>Navigation Beacon</B><HR><BR><i>(swipe card to unlock controls)</i><BR>Location: ${e(this.location || "(none)")}<BR>Transponder Codes:<UL>`;
      for (const [k, v] of Object.entries(this.codes)) t += `<LI>${e(k)} ... ${e(v)}`;
      t += "<UL></TT>";
    } else {
      t = `<TT><B>Navigation Beacon</B><HR><BR><i>(swipe card to lock controls)</i><BR><HR>Location: ${link({ locedit: 1 }, e(this.location || "None"), "Enter New Location")}<BR>Transponder Codes:<UL>`;
      for (const [k, v] of Object.entries(this.codes)) {
        t += `<LI>${e(k)} ... ${e(v)}`;
        t += `	${link({ edit: 1, code: k }, "Edit", "Enter Transponder Code Key")}`;
        t += `	${link({ delete: 1, code: k }, "Delete")}<BR>`;
      }
      t += `	${link({ add: 1 }, "Add New", "Enter New Transponder Code Key")}<BR><UL></TT>`;
    }
    user.client?.openWindow({ id: `navbeacon:${this.id}`, kind: "browse", title: "Navigation Beacon", width: 300, height: 400, data: { html: t } });
  }
  topic(user: Mob, params: Record<string, unknown>) {
    if (!this.open || this.locked) return;
    const clean = (s: unknown) => String(s ?? "").replace(/[<>]/g, "").trim().slice(0, 1024);
    if (params.locedit) {
      const newloc = clean(params.value);
      if (newloc) this.location = newloc;
    } else if (params.edit) {
      const codekey = String(params.code);
      const newkey = clean(params.value);
      if (!newkey) return;
      const val = this.codes[codekey];
      delete this.codes[codekey];
      this.codes[newkey] = val;
    } else if (params.delete) delete this.codes[String(params.code)];
    else if (params.add) {
      const newkey = clean(params.value);
      if (!newkey) return;
      this.codes[newkey] = "1";
    }
    this.uiInteract(user, user.isType("/mob/living/silicon/ai"));
  }
}
registerUI("navbeacon", (p, action, params) => {
  const B = world.get(Number(params.beacon));
  const user = p.mob;
  if (!(B instanceof NavBeacon) || !user || action !== "beacon") return;
  if (!user.adjacent(B) && !user.isType("/mob/living/silicon")) return;
  B.topic(user, params);
});

// ---- the bot ----

const DIAGONALS: readonly number[] = [NORTHEAST, NORTHWEST, SOUTHEAST, SOUTHWEST];
/** ABOVE_OPEN_TURF_LAYER */
const ABOVE_OPEN_TURF_LAYER = 2.04;

/** GLOB.bots_list */
export const botsList = new Set<Bot>();

export abstract class Bot extends SimpleAnimal {
  override type = "/mob/living/simple_animal/bot";
  botCoreType = "/obj/machinery/bot_core";
  users = new Set<Mob>();
  windowId = "bot_control";
  windowName = "Protobot 1.0";
  paicard: (Item & { pai?: Mob | null }) | null = null;
  allowPai = true;
  botName = "";
  playerAccess: number[] = [];
  override sentienceAct() {
    this.faction = this.faction.filter((f) => f !== "silicon");
  }
  /** 0: normal, 1: controls bypassed, 2: hostile for good */
  emagged = 0;
  prevAccess: number[] = [];
  on = true;
  /** The maintenance panel */
  open = false;
  locked = true;
  /** Hacked by a silicon rather than emagged by a human */
  hacked = false;
  textHack = "";
  textDehack = "";
  textDehackFail = "";
  declareMessage = "";
  frustration = 0;
  /** How many times it moves per process tick */
  baseSpeed = 2;
  aiWaypoint: Turf | null = null;
  path: Turf[] = [];
  pathset = false;
  /** Unreachable targets to ignore, by id, oldest first */
  ignoreList: number[] = [];
  mode: BotMode = BotMode.Idle;
  tries = 0;
  /** The AI cannot control it remotely (it still can through cameras) */
  remoteDisabled = false;
  callingAi: Mob | null = null;
  radio: Radio | null = null;
  radioKey: string | null = null;
  radioChannel = "Common";
  autoPatrol = false;
  patrolTarget: Turf | null = null;
  summonTarget: Turf | null = null;
  newDestination: string | null = null;
  destination: string | null = null;
  nextDestination: string | null = null;
  /** Shuffle the adjacency check (it shared a tile with another bot) */
  shuffleScan = false;
  blockcount = 0;
  awaitingBeacon = 0;
  nearestBeacon: string | null = null;
  nearestBeaconLoc: Turf | null = null;
  model = "";
  botType = 0;
  pathImageColor = "#FFFFFF";
  ignorelistcleanuptimer = 1;
  robotArm = "/obj/item/bodypart/r_arm/robot";
  /** The access card's access */
  access: number[] = [];
  resetAccessTimer = 0;
  override wander = 0;
  override atmosRequirements = null;
  override minbodytemp = 0;
  override maxbodytemp = Infinity;
  override faction = ["neutral", "silicon", "turret"];

  override initialize() {
    super.initialize();
    botsList.add(this);
    // So bots can be set to patrol and leave robotics straight away
    this.access = [ACCESS.robotics];
    this.setCustomTexts();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    if (this.radioKey) {
      const key = world.spawn<EncryptionKey>(this.radioKey, this.radio);
      this.radio.keyslot = key;
    }
    this.radio.subspaceTransmission = true;
    // Anything greater would have the bot broadcast the channel as if saying it out loud
    this.radio.canhearRange = 0;
    this.radio.recalculateChannels();
    this.prevAccess = [...this.access];
    this.lightRange = this.on ? 3 : 0;
    this.updateIcon();
  }
  override destroy() {
    botsList.delete(this);
    if (this.paicard) this.ejectpai();
    this.radio?.qdel();
    super.destroy();
  }

  /** set_custom_texts(): the hack messages, unless a bot has its own */
  setCustomTexts() {
    this.textHack = `You hack ${this.name}.`;
    this.textDehack = `You reset ${this.name}.`;
    this.textDehackFail = `You fail to reset ${this.name}.`;
  }

  override getAccess(): number[] {
    return [...this.access];
  }
  /** bot_core.allowed(): the bot core's req_access and req_one_access */
  coreAllowed(user: Mob): boolean {
    if (user.hasUnlimitedAccess()) return true;
    const v = resolvedVars(this.botCoreType);
    const req = this.coreReqAccess ?? ((v.reqAccess as unknown[] | undefined) ?? []).map(Number);
    const one = ((v.reqOneAccess as unknown[] | undefined) ?? []).map(Number);
    const access = user.getAccess();
    if (req.some((a) => !access.includes(a))) return false;
    if (one.length && !one.some((a) => access.includes(a))) return false;
    return true;
  }
  /** bot_core.req_access when changed at runtime (the lasertag ED-209s) */
  coreReqAccess: number[] | null = null;
  /** Give the bot a job's access on top of its own (the secbot's detective access and so on) */
  addJobAccess(job: string) {
    for (const a of JOBS.get(job)?.access ?? []) if (!this.access.includes(a)) this.access.push(a);
    this.prevAccess = [...this.access];
  }

  /** get_mode() */
  getMode(): string {
    if (this.client) return this.paicard ? "<b>pAI Controlled</b>" : "<b>Autonomous</b>";
    if (!this.on) return "<span class='bad'>Inactive</span>";
    if (!this.mode) return "<span class='good'>Idle</span>";
    return `<span class='average'>${MODE_NAMES[this.mode]}</span>`;
  }
  /** The mode as plain text, for the AI's robot control */
  modeText(): string {
    return this.getMode().replace(/<[^>]+>/g, "");
  }

  turnOn(): boolean {
    if (this.stat) return false;
    this.on = true;
    this.updateMobility();
    this.lightRange = 3;
    this.updateIcon();
    return true;
  }
  turnOff() {
    this.on = false;
    this.updateMobility();
    this.lightRange = 0;
    // Resets an AI's call, should there be one
    this.botReset();
    this.updateIcon();
  }
  override canMove() {
    return this.on && super.canMove();
  }

  override death(gibbed = false) {
    this.explode();
    super.death(gibbed);
  }
  /** explode(): each bot drops its parts first */
  explode() {
    this.qdel();
  }

  override emagAct(user: Mob | null) {
    // The first application unlocks the interface; with the panel screwed open, it goes rogue
    if (this.locked) {
      this.locked = false;
      this.emagged = 1;
      user?.toChat(`<span class='notice'>You bypass ${e(this.name)}'s controls.</span>`);
      return true;
    }
    if (!this.locked && this.open) {
      this.emagged = 2;
      // Manually emagging the bot locks out the AI's panel
      this.remoteDisabled = true;
      this.locked = true;
      this.botReset();
      // It turns on when emagged, unless recently hit with an EMP
      this.turnOn();
      this.toChat("<span class='userdanger'>(#$*#$^^( OVERRIDE DETECTED</span>");
      log(LogCategory.Attack, `${user?.userkey ?? "?"} emagged ${this.name}`);
      return true;
    }
    user?.toChat("<span class='warning'>You need to open maintenance panel first!</span>");
    return false;
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.health < this.maxHealth) out.push(this.health > this.maxHealth / 3 ? `${e(this.name)}'s parts look loose.` : `${e(this.name)}'s parts look very loose!`);
    else out.push(`${e(this.name)} is in pristine condition.`);
    return out;
  }

  /** adjustHealth(): leaking oil when hurt */
  override adjustHealth(amount: number) {
    if (amount > 0 && prob(10) && this.loc?.isTurf()) world.spawn("/obj/effect/decal/cleanable/oil", this.loc);
    return super.adjustHealth(amount);
  }

  /** handle_automated_action(): every npc pool tick; calls and summons come first */
  override handleAutomatedAction(): boolean {
    if (this.ignorelistcleanuptimer % 300 === 0) {
      this.ignoreList = this.ignoreList.filter((id) => {
        const A = world.get(id);
        return !!A && !A.destroyed;
      });
      this.ignorelistcleanuptimer = 1;
    } else this.ignorelistcleanuptimer++;
    if (!this.on || this.client) return false;
    if (this.mode === BotMode.Responding) {
      this.callMode();
      return false;
    }
    if (this.mode === BotMode.Summon) {
      this.botSummon();
      return false;
    }
    return true;
  }

  override attackHand(user: Mob) {
    if (user.intent === "help") {
      this.interact(user);
      return true;
    }
    return super.attackHand(user);
  }
  override attackAI(user: Mob) {
    if (!this.topicDenied(user)) this.interact(user);
    else user.toChat(`<span class='warning'>${e(this.name)}'s interface is not responding!</span>`);
    return true;
  }
  interact(user: Mob) {
    this.showControls(user);
  }

  override attackBy(W: Item, user: Mob) {
    if (W.isTool("screwdriver")) {
      if (!this.locked) {
        this.open = !this.open;
        user.toChat(`<span class='notice'>The maintenance panel is now ${this.open ? "opened" : "closed"}.</span>`);
      } else user.toChat("<span class='warning'>The maintenance panel is locked.</span>");
      return true;
    }
    if (W.isType("/obj/item/card/id") || W.isType("/obj/item/pda")) {
      if (this.coreAllowed(user) && !this.open && !this.emagged) {
        this.locked = !this.locked;
        user.toChat(`Controls are now ${this.locked ? "locked." : "unlocked."}`);
      } else {
        if (this.emagged) user.toChat("<span class='danger'>ERROR</span>");
        if (this.open) user.toChat("<span class='warning'>Please close the access panel before locking it.</span>");
        else user.toChat("<span class='warning'>Access denied.</span>");
      }
      return true;
    }
    if (W.isType("/obj/item/paicard")) {
      this.insertpai(user, W as Item & { pai?: Mob | null });
      return true;
    }
    if (W.isType("/obj/item/hemostat") && this.paicard) {
      if (this.open) user.toChat("<span class='warning'>Close the access panel before manipulating the personality slot!</span>");
      else {
        user.toChat(`<span class='notice'>You attempt to pull ${e(this.paicard.name)} free...</span>`);
        void user.doAfter(3000, this).then((ok) => {
          if (!ok || !this.paicard) return;
          user.visibleMessage(`<span class='notice'>${e(user.name)} uses ${e(W.name)} to pull ${e(this.paicard.name)} out of ${e(this.botName)}!</span>`, `<span class='notice'>You pull ${e(this.paicard.name)} out of ${e(this.botName)} with ${e(W.name)}.</span>`);
          this.ejectpai(user);
        });
      }
      return true;
    }
    user.changeNextMove(800);
    if (W.isTool("welder") && user.intent !== "harm") {
      if (this.health >= this.maxHealth) return void user.toChat(`<span class='warning'>${e(this.name)} does not need a repair!</span>`), true;
      if (!this.open) return void user.toChat("<span class='warning'>Unable to repair with the maintenance panel closed!</span>"), true;
      void W.useTool(this, user, 0, 40).then((ok) => {
        if (!ok) return;
        this.adjustHealth(-10);
        user.visibleMessage(`${e(user.name)} repairs ${e(this.name)}!`, `<span class='notice'>You repair ${e(this.name)}.</span>`);
      });
      return true;
    }
    if (W.force) doSparks(5, true, this);
    return super.attackBy(W, user);
  }

  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if ((P.damageType === "brute" || P.damageType === "fire") && prob(75) && P.damage > 0) doSparks(5, true, this);
    return super.bulletAct(P, defZone);
  }

  emped = false;
  override empAct(severity: number) {
    super.empAct(severity);
    const wasOn = this.on;
    this.emped = true;
    world.spawn("/obj/effect/temp_visual/emp", this.loc);
    if (this.paicard) {
      (this.paicard as Item & { empAct?(s: number): void }).empAct?.(severity);
      this.visibleMessage(`${e(this.paicard.name)} is flies out of ${e(this.botName)}!`, `<span class='warning'>You are forcefully ejected from ${e(this.botName)}!</span>`);
      this.ejectpai(null);
    }
    if (this.on) this.turnOff();
    this.addTimer(() => {
      this.emped = false;
      if (wasOn) this.turnOn();
    }, severity * 30000);
  }

  /** speak(): out loud, or on the radio channel if it has that channel (SimpleAnimal's `speak` is its phrase list) */
  botSpeak(message: string, channel: string | null = null) {
    if (!this.on || !message) return;
    // Use radio if we have channel key
    if (channel && this.radio?.channels[channel]) this.radio.talkInto(this, message, channel);
    else this.say(message);
  }

  /** bot/radio(): the headset modes go out over its radio. It hands back nothing when ..() did */
  radioSay(message: string, mode: string | null, spans: string[], language: string | null): number {
    if (livingRadio(this, message, mode, spans, language) !== 0) return 0;
    switch (mode) {
      case MODE_HEADSET:
        this.radio?.talkInto(this, message, null, spans, language);
        return REDUCE_RANGE;
      case MODE_DEPARTMENT:
        this.radio?.talkInto(this, message, mode, spans, language);
        return REDUCE_RANGE;
    }
    if (mode !== null && mode in RADIO_CHANNELS) {
      this.radio?.talkInto(this, message, mode, spans, language);
      return REDUCE_RANGE;
    }
    return 0;
  }

  /** drop_part(): a part, with any charge drained */
  dropPart(item: string | Item, dropzone: Atom | null) {
    const dropped = typeof item === "string" ? world.spawn<Item>(item, dropzone) : item;
    if (typeof item !== "string") dropped.forceMove(dropzone);
    if (dropped.isType("/obj/item/stock_parts/cell")) {
      (dropped as Item & { charge: number }).charge = 0;
      dropped.updateIcon();
    } else if (dropped.isType("/obj/item/storage")) {
      for (const c of [...dropped.contents]) c.qdel();
    } else if (dropped.isType("/obj/item/gun/energy")) {
      const cell = (dropped as Item & { cell?: { charge: number } | null }).cell;
      if (cell) cell.charge = 0;
      dropped.updateIcon();
    }
    return dropped;
  }

  /**
   * scan(): the nearest thing of a type, first on the adjacent air-connected tiles, then anywhere in view, skipping
   * the old target, ignored things and anything another bot of this kind is already on
   */
  scan<T extends Atom>(scanType: string | ((a: Atom) => a is T), oldTarget: Atom | null = null, scanRange = DEFAULT_SCAN_RANGE): T | null {
    const T = this.getTurf();
    if (!T) return null;
    let adjacent = [...(T.atmosAdjacentTurfs ?? [])];
    if (this.shuffleScan) {
      adjacent = shuffle(adjacent);
      this.shuffleScan = false;
    }
    const isTurfScan = typeof scanType === "string" && scanType.startsWith("/turf");
    for (const scan of adjacent) {
      if (this.checkBot(scan)) continue;
      if (isTurfScan) {
        const r = this.checkscan(scan, scanType, oldTarget);
        if (r) return r as T;
      } else for (const deep of scan.contents) {
        const r = this.checkscan(deep, scanType, oldTarget);
        if (r) return r as T;
      }
    }
    const inView: Atom[] = [];
    for (const t of world.turfsInRange(this, scanRange)) {
      if (adjacent.includes(t) || !world.inView(this, t, scanRange)) continue;
      inView.push(t, ...t.contents);
    }
    for (const scan of shuffle(inView)) {
      const r = this.checkscan(scan, scanType, oldTarget);
      if (r) return r as T;
    }
    return null;
  }
  checkscan(scan: Atom, scanType: string | ((a: Atom) => boolean), oldTarget: Atom | null): Atom | null {
    if (typeof scanType === "string" ? !scan.isType(scanType) : !scanType(scan)) return null;
    if (this.ignoreList.includes(scan.id) || scan === oldTarget) return null;
    return this.processScan(scan);
  }
  /** check_bot(): another bot of this kind is already there */
  checkBot(targ: Atom): boolean {
    const T = targ.getTurf();
    return !!T && T.contents.some((C) => C !== this && C.isType(this.type));
  }
  /** process_scan(): bot-specific checks on a found target */
  processScan(scanTarget: Atom): Atom | null {
    return scanTarget;
  }
  /** add_to_ignore(): up to fifty, dropping the oldest */
  addToIgnore(subject: Atom) {
    if (this.ignoreList.length >= 50) this.ignoreList.shift();
    this.ignoreList.push(subject.id);
  }

  /** get_path_to(): A* with the bot's access card */
  getPathTo(dest: Turf | null, maxNodes: number, access = this.access, avoid: Turf | null = null, minDist = 0): Turf[] {
    const here = this.getTurf();
    if (!dest || !here) return [];
    // CanAStarPass(): only objects stand in a path's way, and airlocks and windoors answer for themselves
    const passThrough = (blocker: Atom) =>
      blocker instanceof Airlock || blocker instanceof Windoor ? blocker.canAStarPass(access, blocker.dir) : !(blocker instanceof Obj);
    return findPath(this, here, dest, { passThrough, maxNodes: maxNodes * 10, avoid, minDist }) ?? [];
  }

  /** bot_move(): a step (or several, spaced out) along the path toward dest */
  botMove(dest: Atom | null, moveSpeed = 0): boolean {
    if (!dest || !this.path.length) {
      this.setPath(null);
      return false;
    }
    const D = dest.getTurf();
    const lastNode = this.path[this.path.length - 1];
    if (this.getTurf() === D) return true;
    if (D !== lastNode) {
      this.setPath(null);
      return false;
    }
    const stepCount = moveSpeed || this.baseSpeed;
    if (stepCount >= 1 && this.tries < BOT_STEP_MAX_RETRIES) {
      for (let n = 0; n < stepCount; n++) {
        if (n === 0) this.botStep(D);
        else this.addTimer(() => this.botStep(D), BOT_STEP_DELAY * n);
      }
    } else return false;
    return true;
  }
  /** bot_step(): a failed step counts as a try */
  botStep(dest: Turf | null): boolean {
    if (!this.path.length) return false;
    if (this.path.length > 1) {
      this.stepTowards(this.path[0]);
      if (this.getTurf() === this.path[0]) {
        this.incrementPath();
        this.tries = 0;
      } else {
        this.tries++;
        return false;
      }
    } else if (this.path.length === 1) {
      if (dest) this.stepTowards(dest);
      this.setPath(null);
    }
    return true;
  }
  /** Bots don't move while they can't */
  override stepTowards(T: Atom): boolean {
    if (!this.canMove()) return false;
    this.glideMs = 200;
    return super.stepTowards(T);
  }
  override stepTo(T: Atom, min = 0): boolean {
    if (!this.canMove()) return false;
    this.glideMs = 200;
    return super.stepTo(T, min);
  }

  /** check_bot_access(): back to its own access unless answering a summons or a call */
  checkBotAccess() {
    if (this.mode !== BotMode.Summon && this.mode !== BotMode.Responding) this.access = [...this.prevAccess];
  }

  /** call_bot(): the AI calls it to a waypoint, with all-access for the trip */
  callBot(caller: Mob, waypoint: Turf, message = true) {
    this.botReset();
    const allAccessList = allStationAccess();
    this.setPath(this.getPathTo(waypoint, 200, allAccessList));
    this.callingAi = caller;
    this.aiWaypoint = waypoint;
    if (this.path.length) {
      const endArea = waypoint.area.name;
      if (!this.on) this.turnOn();
      this.access = allAccessList;
      if (this.client) {
        // A player bot keeps the extra access for a minute
        const stamp = ++this.resetAccessTimer;
        this.addTimer(() => {
          if (this.resetAccessTimer === stamp) this.botReset();
        }, 60000);
        this.toChat(`<span class='notice'><span class='big'>Priority waypoint set by <b>${e(caller.name)}</b>. Proceed to <b>${e(endArea)}</b>.</span><br>${this.path.length - 1} meters to destination. You have been granted additional door access for 60 seconds.</span>`);
      }
      if (message) caller.toChat(`<span class='notice'>${e(this.name)} called to ${e(endArea)}. ${this.path.length - 1} meters to destination.</span>`);
      this.pathset = true;
      this.mode = BotMode.Responding;
      this.tries = 0;
    } else {
      if (message) caller.toChat("<span class='danger'>Failed to calculate a valid route. Ensure destination is clear of obstructions and within range.</span>");
      this.callingAi = null;
      this.setPath(null);
    }
  }
  /** call_mode(): on the way to the AI's waypoint */
  callMode() {
    const success = this.botMove(this.aiWaypoint, 3);
    if (!success) {
      if (this.callingAi) {
        this.callingAi.toChat(this.getTurf() === this.aiWaypoint ? `<span class='notice'>${e(this.name)} successfully arrived to waypoint.</span>` : `<span class='danger'>${e(this.name)} failed to reach waypoint.</span>`);
        this.callingAi = null;
      }
      this.botReset();
    }
  }

  botReset() {
    if (this.callingAi) {
      this.callingAi.toChat("<span class='danger'>Call command to a bot has been reset.</span>");
      this.callingAi = null;
    }
    this.resetAccessTimer++;
    this.setPath(null);
    this.summonTarget = null;
    this.pathset = false;
    this.access = [...this.prevAccess];
    this.tries = 0;
    this.mode = BotMode.Idle;
  }

  // ---- patrol and summon ----

  /** bot_patrol(): a step now, and another half a second later */
  botPatrol() {
    this.patrolStep();
    this.addTimer(() => {
      if (this.mode === BotMode.Patrol) this.patrolStep();
    }, 500);
  }
  startPatrol() {
    // Trapped: stop trying to patrol
    if (this.tries >= BOT_STEP_MAX_RETRIES) {
      this.autoPatrol = false;
      this.tries = 0;
      this.botSpeak("Unable to start patrol.");
      return;
    }
    if (!this.autoPatrol) {
      this.mode = BotMode.Idle;
      return;
    }
    if (this.patrolTarget) {
      this.calcPath();
      if (!this.path.length) {
        this.patrolTarget = null;
        return;
      }
      this.mode = BotMode.Patrol;
    } else {
      this.botSpeak("Engaging patrol mode.");
      this.findPatrolTarget();
      this.tries++;
    }
  }
  /** patrol_step(): one step of the patrol */
  patrolStep() {
    if (this.client) return;
    if (this.loc === this.patrolTarget) {
      // The next beacon matching the target, or the nearest one
      if (!this.getNextPatrolTarget()) this.findPatrolTarget();
      return;
    }
    if (this.path.length && this.patrolTarget) {
      if (this.path[0] === this.loc) {
        this.incrementPath();
        return;
      }
      const moved = this.botMove(this.patrolTarget);
      if (!moved) {
        this.addTimer(() => {
          this.calcPath();
          if (!this.path.length) this.findPatrolTarget();
          this.tries = 0;
        }, 200);
      }
    } else this.mode = BotMode.StartPatrol;
  }
  /** find_patrol_target(): the nearest beacon */
  findPatrolTarget() {
    this.nearestBeacon = null;
    this.newDestination = null;
    this.findNearestBeacon();
    if (this.nearestBeacon) {
      this.patrolTarget = this.nearestBeaconLoc;
      this.destination = this.nextDestination;
    } else {
      this.autoPatrol = false;
      this.mode = BotMode.Idle;
      this.botSpeak("Disengaging patrol mode.");
    }
  }
  /** get_next_patrol_target(): the beacon named as the next stop */
  getNextPatrolTarget(): boolean {
    for (const NB of patrolBeacons(this.z)) {
      if (NB.location !== this.nextDestination) continue;
      this.destination = this.newDestination;
      this.patrolTarget = NB.getTurf();
      this.nextDestination = NB.codes.next_patrol ?? null;
      return true;
    }
    return false;
  }
  /** find_nearest_beacon(): the original only takes the next stop from beacons that replace the first found */
  findNearestBeacon() {
    for (const NB of patrolBeacons(this.z)) {
      const dist = Math.max(Math.abs(this.x - NB.x), Math.abs(this.y - NB.y));
      if (this.nearestBeacon) {
        const near = this.nearestBeaconLoc!;
        if (dist > 1 && dist < Math.max(Math.abs(this.x - near.x), Math.abs(this.y - near.y))) {
          this.nearestBeacon = NB.location;
          this.nearestBeaconLoc = NB.getTurf();
          this.nextDestination = NB.codes.next_patrol ?? null;
        }
      } else if (dist > 1) {
        this.nearestBeacon = NB.location;
        this.nearestBeaconLoc = NB.getTurf();
      }
    }
    this.patrolTarget = this.nearestBeaconLoc;
    this.destination = this.nearestBeacon;
  }

  /** bot_control(): PDA commands. Emagged bots and bots with remote control off obey no one */
  botControl(command: string, user: Mob, userAccess: number[] = []): boolean | void {
    if (!this.on || this.emagged === 2 || this.remoteDisabled) return true;
    if (this.client) this.botControlMessage(command, user);
    switch (command) {
      case "patroloff":
        this.botReset();
        this.autoPatrol = false;
        break;
      case "patrolon":
        this.autoPatrol = true;
        break;
      case "summon":
        this.botReset();
        this.summonTarget = user.getTurf();
        if (userAccess.length) this.access = [...userAccess, ...this.prevAccess];
        this.mode = BotMode.Summon;
        this.botSpeak("Responding.", this.radioChannel);
        this.calcSummonPath();
        break;
      case "ejectpai":
        this.ejectpairemote(user);
        break;
    }
  }
  botControlMessage(command: string, user: Mob) {
    const msgs: Record<string, string> = {
      patroloff: "<span class='warning big'>STOP PATROL</span>",
      patrolon: "<span class='warning big'>START PATROL</span>",
      summon: `<span class='warning big'>PRIORITY ALERT:${e(user.name)} in ${e(user.getTurf()?.area.name ?? "")}!</span>`,
      stop: "<span class='warning big'>STOP!</span>",
      go: "<span class='warning big'>GO!</span>",
      home: "<span class='warning big'>RETURN HOME!</span>",
    };
    if (command === "ejectpai") return;
    this.toChat(msgs[command] ?? `<span class='warning'>Unidentified control sequence received:${e(command)}</span>`);
  }
  botSummon() {
    this.summonStep();
  }
  calcPath(avoid: Turf | null = null) {
    this.checkBotAccess();
    this.setPath(this.getPathTo(this.patrolTarget, 120, this.access, avoid));
  }
  calcSummonPath(avoid: Turf | null = null) {
    this.checkBotAccess();
    this.setPath(this.getPathTo(this.summonTarget, 150, this.access, avoid));
    if (!this.path.length) {
      this.botSpeak("Summon command failed, destination unreachable.", this.radioChannel);
      this.botReset();
    }
  }
  summonStep() {
    if (this.client) return;
    if (this.loc === this.summonTarget) {
      this.botReset();
      return;
    }
    if (this.path.length && this.summonTarget) {
      if (this.path[0] === this.loc) {
        this.incrementPath();
        return;
      }
      const moved = this.botMove(this.summonTarget, 3);
      if (!moved) {
        this.addTimer(() => {
          this.calcSummonPath();
          this.tries = 0;
        }, 200);
      }
    } else this.calcSummonPath();
  }

  /** Bump(): leave no door unopened */
  override bump(M: Atom): boolean {
    const thrown = super.bump(M);
    if ((M.isType("/obj/machinery/door/airlock") || M.isType("/obj/machinery/door/window")) && M instanceof Door) {
      if (M.checkAccessList(this.access)) {
        M.open();
        this.frustration = 0;
      }
    }
    return thrown;
  }

  // ---- the control panel ----

  showControls(M: Mob) {
    this.users.add(M);
    M.client?.openWindow({ id: `bot:${this.id}`, kind: "browse", title: this.windowName, width: 350, height: 600, data: { html: this.getControls(M) } });
  }
  updateControls() {
    for (const M of [...this.users]) {
      if (M.destroyed || !M.client) {
        this.users.delete(M);
        continue;
      }
      this.showControls(M);
    }
  }
  getControls(_M: Mob): string {
    return "PROTOBOT - NOT FOR USE";
  }
  /** A link in the control panel */
  link(params: Record<string, unknown>, label: string): string {
    return `<a href='#' data-act='bot' data-p='${e(JSON.stringify({ bot: this.id, ...params }))}'>${label}</a>`;
  }
  isSiliconOrAdmin(user: Mob) {
    return user.isType("/mob/living/silicon") || (user.isType("/mob/dead") && user.hasUnlimitedAccess());
  }
  /** Topic(): the panel's links */
  topic(user: Mob, params: Record<string, unknown>): boolean {
    if (params.close) {
      this.users.delete(user);
      return true;
    }
    if (this.topicDenied(user)) {
      user.toChat(`<span class='warning'>${e(this.name)}'s interface is not responding!</span>`);
      return true;
    }
    if (params.power && (this.coreAllowed(user) || !this.locked)) {
      if (this.on) this.turnOff();
      else this.turnOn();
    }
    switch (params.operation) {
      case "patrol":
        this.autoPatrol = !this.autoPatrol;
        this.botReset();
        break;
      case "remote":
        this.remoteDisabled = !this.remoteDisabled;
        break;
      case "hack":
        if (this.emagged !== 2) {
          this.emagged = 2;
          this.hacked = true;
          this.locked = true;
          user.toChat(`<span class='warning'>${e(this.textHack)}</span>`);
          messageAdminsHtml(`Safety lock of ${e(this.name)} was disabled by ${e(user.userkey ?? user.name)}`);
          log(LogCategory.Game, `Safety lock of ${this.name} was disabled by ${user.userkey}`);
          this.botReset();
        } else if (!this.hacked) user.toChat(`<span class='boldannounce'>${e(this.textDehackFail)}</span>`);
        else {
          this.emagged = 0;
          this.hacked = false;
          user.toChat(`<span class='notice'>${e(this.textDehack)}</span>`);
          log(LogCategory.Game, `Safety lock of ${this.name} was re-enabled by ${user.userkey}`);
          this.botReset();
        }
        break;
      case "ejectpai":
        if (this.paicard && (!this.locked || this.isSiliconOrAdmin(user))) {
          user.toChat(`<span class='notice'>You eject ${e(this.paicard.name)} from ${e(this.botName)}</span>`);
          this.ejectpai(user);
        }
        break;
    }
    return false;
  }
  /** topic_denied(): an emagged bot obeys no human; a hacked one only silicons and admins */
  topicDenied(user: Mob): boolean {
    const silicon = user.isType("/mob/living/silicon");
    if (!silicon && !(user.isType("/mob/dead") && user.hasUnlimitedAccess()) && (!user.adjacent(this) || user.incapacitated())) return true;
    if (this.emagged === 2) {
      if (!this.hacked) return true;
      if (!this.isSiliconOrAdmin(user)) return true;
    }
    return false;
  }
  /** hack(): the safety lock for silicons, the remote control switch for humans with access */
  hack(user: Mob): string {
    let hack = "";
    if (this.isSiliconOrAdmin(user)) {
      hack += `${this.emagged === 2 ? "Software compromised! Unit may exhibit dangerous or erratic behavior." : "Unit operating normally. Release safety lock?"}<BR>`;
      hack += `Harm Prevention Safety System: ${this.link({ operation: "hack" }, this.emagged ? "<span class='bad'>DANGER</span>" : "Engaged")}<BR>`;
    } else if (!this.locked) hack += `Remote network control radio: ${this.link({ operation: "remote" }, this.remoteDisabled ? "Disconnected" : "Connected")}<BR>`;
    return hack;
  }
  /** showpai(): the personality card slot */
  showpai(user: Mob): string {
    let eject = "";
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      if (this.paicard || this.allowPai) {
        eject += "Personality card status: ";
        if (this.paicard) eject += this.link({ operation: "ejectpai" }, this.client ? "Active" : "Inactive");
        else if (!this.allowPai || this.userkey) eject += "Unavailable";
        else eject += "Not inserted";
        eject += "<BR>";
      }
      eject += "<BR>";
    }
    return eject;
  }

  // ---- pAI cards ----

  insertpai(user: Mob, card: Item & { pai?: Mob | null }) {
    if (this.paicard) return void user.toChat(`<span class='warning'>A ${e(this.paicard.name)} is already inserted!</span>`);
    if (!this.allowPai || this.userkey) return void user.toChat(`<span class='warning'>${e(this.name)} is not compatible with ${e(card.name)}</span>`);
    if (this.locked || this.open) return void user.toChat("<span class='warning'>The personality slot is locked.</span>");
    const pai = card.pai;
    if (!pai || !pai.client) return void user.toChat(`<span class='warning'>${e(card.name)} is inactive.</span>`);
    if (!user.transferItemTo(card, this)) return;
    this.paicard = card;
    user.visibleMessage(`${e(user.name)} inserts ${e(card.name)} into ${e(this.name)}!`, `<span class='notice'>You insert ${e(card.name)} into ${e(this.name)}.</span>`);
    const p = pai.client;
    p.setMob(this);
    this.toChat("<span class='notice'>You sense your form change as you are uploaded into this bot.</span>");
    this.botName = this.name;
    this.name = pai.name;
    this.faction = [...((user as Mob & { faction?: string[] }).faction ?? ["neutral"])];
    this.languageHolder = pai.getLanguageHolder(false).copy(this);
    log(LogCategory.Attack, `${user.userkey} uploaded ${pai.name} to ${this.botName}`);
    return true;
  }
  ejectpai(user: Mob | null = null, announce = true) {
    const card = this.paicard;
    if (!card) return;
    const pai = card.pai;
    const p = this.client;
    if (p && pai) p.setMob(pai);
    else if (p) this.ghostize(false);
    this.userkey = null;
    card.forceMove(this.loc);
    log(LogCategory.Attack, `${user?.userkey ?? this.name} ejected ${pai?.name ?? "a pAI"} from ${this.botName}`);
    if (announce && pai) pai.toChat(`<span class='notice'>You feel your control fade as ${e(card.name)} ejects from ${e(this.botName)}.</span>`);
    this.paicard = null;
    this.name = this.botName;
    this.faction = ["neutral", "silicon", "turret"];
  }
  ejectpairemote(user: Mob) {
    if (this.coreAllowed(user) && this.paicard) {
      this.botSpeak("Ejecting personality chip.", this.radioChannel);
      this.ejectpai(user);
    }
  }

  /** Login()/Logout(): player access, and the call is dropped when they leave */
  onLogin() {
    for (const a of this.playerAccess) if (!this.access.includes(a)) this.access.push(a);
  }
  onLogout() {
    this.botReset();
  }

  // ---- the path HUD ----

  setPath(newpath: Turf[] | null) {
    this.path = newpath ? [...newpath] : [];
    this.pathImages.clear();
    let last = 0;
    this.path.forEach((T, i) => {
      // don't bother putting an image if it's where we already exist.
      if (T === this.loc) return;
      let dir = NORTH;
      if (i > 0) {
        const prev = this.path[i - 1];
        dir = dirTo(prev.x, prev.y, T.x, T.y);
        const corner = dir | last;
        const image = this.pathImages.get(prev);
        if (image && last && DIAGONALS.includes(corner)) {
          image.dir = corner;
          if (last & (NORTH | SOUTH)) {
            image.flip = true;
            image.turn = corner === NORTHWEST || corner === SOUTHEAST ? -90 : 90;
          }
        }
        last = dir;
      }
      this.pathImages.set(T, { icon: "icons/mob/aibots", state: "path_indicator", color: this.pathImageColor, dir, layer: ABOVE_OPEN_TURF_LAYER });
    });
  }
  incrementPath() {
    if (this.path.length) this.path.shift();
  }
  /** DIAG_PATH_HUD: an image for every turf of the path */
  private readonly pathImages = new Map<Turf, Overlay>();
  /** The images of what's left of the path */
  *pathHud(): Iterable<[Turf, Overlay]> {
    for (const T of this.path) {
      const image = T === this.loc ? undefined : this.pathImages.get(T);
      if (image) yield [T, image];
    }
  }

  /** update_icon(): its base icon state, with 1 or 0 for on */
  baseIconState(): string {
    return String(resolvedVars(this.type).iconState ?? "");
  }
  override updateIconState() {
    this.iconState = `${this.baseIconState()}${this.on ? 1 : 0}`;
  }

  override revive(fullHeal = false, adminRevive = false) {
    const r = super.revive(fullHeal, adminRevive);
    if (r) this.updateIcon();
    return r;
  }
}

registerUI("bot", (p, action, params) => {
  const B = world.get(Number(params.bot));
  const user = p.mob;
  if (!(B instanceof Bot) || !user || action !== "bot") return;
  if (!B.topic(user, params)) B.updateControls();
});

registerType("/obj/machinery/navbeacon", NavBeacon);

void Living;
void pick;

// bot/Login() and bot/Logout()
world.events.on("mobLogin", (m: Mob) => {
  if (m instanceof Bot) m.onLogin();
});
world.events.on("mobLogout", (m: Mob) => {
  if (m instanceof Bot) m.onLogout();
});

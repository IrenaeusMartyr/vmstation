// Maintenance drones (modules/mob/living/simple_animal/friendly/drone): a ghost role of small dextrous robots that
// repair the station. A drone has two hands, a hat slot and one internal storage slot, chats over the drone network,
// can be picked up and carried, reactivated with a screwdriver by another drone, and hacked into a saboteur. The
// shell items ghosts take over, the syndrones, snowflake, derelict and polymorphed drones live here too; the
// cogscarab is in antag/clock_apps.ts
import { Fullscreen } from "../../engine/fullscreen";
import type { HudPacket, HudSlot, Overlay } from "@vmstation/shared";
import { SOUTH } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, NODROP, whileEquipping, ABOVE_HUD_LAYER } from "../../engine/mob";
import { Item, ABSTRACT, SLOT_HEAD, SLOT_MASK } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, pathOf, resolvedVars } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import type { Area } from "../../engine/area";
import type { Player } from "../../net/player";
import { SimpleAnimal } from "./simple";
import { Living } from "./living";
import { Human } from "./human";
import { Observer, ghostOf, notifyGhosts, followLink } from "./observer";
import { Clothing } from "../items/items";
import { prompts } from "../input";
import { addVerb } from "../verbs";
import { allStationAccess } from "../access";
import { holidayDroneHats } from "../holidays";
import { isBannedFrom } from "../ghost_poll";
import { SSticker } from "../ticker";
import { messageAdmins } from "../announce";
import { keyName, areaCoord } from "../investigate";
import { sayQuote } from "../speech";
import { aAn, pick, pTheir } from "../util";
import { isServant, removeServant } from "../antag/clockcult";
import { uplinkOf } from "../uplink/uplink";
import { log, LogCategory } from "../../log";
import { daysUntilOldEnough } from "../player_age";

const e = escapeHtml;

/** visualAppearence: the drone models, and their hacked looks */
export enum DroneLook {
  Maint = "drone_maint",
  Repair = "drone_repair",
  Scout = "drone_scout",
  Clock = "drone_clock",
  MaintHacked = "drone_maint_red",
  RepairHacked = "drone_repair_hacked",
  ScoutHacked = "drone_scout_hacked",
}

/** The two slots a drone has besides its hands: SLOT_HEAD and SLOT_GENERC_DEXTROUS_STORAGE */
export enum DroneSlot {
  Head = "head",
  Storage = "internal_storage",
}

/** ROLE_DRONE: the role ban that keeps a ghost out of drone shells */
const ROLE_DRONE = "Drone";
/** The days since a player's first connection that being a drone asks for, where the server restricts by age */
const DRONE_MINIMUM_AGE = 14;
const MAINT_COLOURS = ["grey", "blue", "red", "green", "pink", "orange"];
/** The appearance choices offered on login */
const APPEARANCES: [string, DroneLook][] = [["Maintenance Drone", DroneLook.Maint], ["Repair Drone", DroneLook.Repair], ["Scout Drone", DroneLook.Scout]];
/** The alarm classes a drone keeps track of */
const ALARM_CLASSES = ["Atmosphere", "Fire", "Power"];
/** drone_overlays: the hands draw under the hat */
const DRONE_HANDS_LAYER = 1;
const DRONE_HEAD_LAYER = 2;

export const droneNetConnect = (name: string) => `<span class='notice'>DRONE NETWORK: ${e(name)} connected.</span>`;
export const droneNetDisconnect = (name: string) => `<span class='danger'>DRONE NETWORK: ${e(name)} is not responding.</span>`;

/** GLOB.drones_list */
export const dronesList = new Set<Drone>();

/**
 * _alert_drones(): a message to every living drone (of the source's faction, if one is given), and with
 * deadCanHear, to the dead with a follow link to the source
 */
export function alertDrones(msg: string, deadCanHear = false, source: Atom | null = null, factionCheckedMob: Living | null = null, exactFactionMatch = false) {
  if (deadCanHear && source) {
    for (const M of world.mobs) if (M.stat === Stat.Dead || M instanceof Observer) M.toChat(`${followLink(source)} ${msg}`);
  }
  for (const D of dronesList) {
    if (D.stat === Stat.Dead) continue;
    if (factionCheckedMob && !D.factionCheckMob(factionCheckedMob, exactFactionMatch)) continue;
    D.toChat(msg);
  }
}

export class Drone extends SimpleAnimal {
  override type = "/mob/living/simple_animal/drone";
  override dextrous = true;
  /** picked: the drone chose its look (or has a fixed one) */
  picked = false;
  /** colour: the maintenance drone's colour, kept for when it is restored from a hack */
  colour = "grey";
  laws = "";
  /** heavy_emp_damage: brute from a heavy EMP */
  heavyEmpDamage = 25;
  /** alarms: class -> area name -> the area and the sources still raising it */
  alarmSources: Record<string, Map<string, { area: Area; sources: Set<Atom> }>> = { Atmosphere: new Map(), Fire: new Map(), Power: new Map() };
  /** internal_storage: one item of any size, kept inside the drone */
  internalStorage: Item | null = null;
  head: Item | null = null;
  defaultStorage: string | null = null;
  defaultHatmask: string | null = null;
  visualAppearence: string = DroneLook.Maint;
  /** hacked: its laws tell it to destroy the station */
  hacked = false;
  flavortext: string | null = null;
  override canBeHeld = true;

  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.picked = !!v.picked;
    this.colour = typeof v.colour === "string" ? v.colour : "grey";
    this.laws = typeof v.laws === "string" ? v.laws : "";
    this.heavyEmpDamage = Number(v.heavyEmpDamage ?? 25);
    this.defaultStorage = pathOf(v.defaultStorage);
    this.defaultHatmask = pathOf(v.defaultHatmask);
    if (typeof v.visualAppearence === "string") this.visualAppearence = v.visualAppearence;
    this.hacked = !!v.hacked;
    this.flavortext = typeof v.flavortext === "string" ? v.flavortext : null;
    this.canBeHeld = !!v.canBeHeld;
    dronesList.add(this);
    const card = world.spawn<Item & { access: number[] }>("/obj/item/card/id", this);
    // A captain's access
    card.access = allStationAccess();
    card.itemFlags |= NODROP;
    this.accessCard = card;
    if (this.defaultStorage) this.equipToSlotOrDel(world.spawn<Item>(this.defaultStorage, this), DroneSlot.Storage);
    if (this.defaultHatmask) this.equipToSlotOrDel(world.spawn<Item>(this.defaultHatmask, this), DroneSlot.Head);
    this.alertDrones(droneNetConnect(this.name));
  }

  override destroy() {
    dronesList.delete(this);
    // Otherwise it ends up on the floor
    this.accessCard?.qdel();
    this.accessCard = null;
    super.destroy();
  }


  /** Login() */
  override possessedBy(player: Player) {
    super.possessedBy(player);
    this.checkLaws();
    if (this.flavortext) this.toChat(this.flavortext);
    if (!this.picked) void this.pickVisualAppearence();
  }

  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    super.death(gibbed);
    if (this.internalStorage) this.dropItemToGround(this.internalStorage);
    if (this.head) this.dropItemToGround(this.head);
    this.alertDrones(droneNetDisconnect(this.name));
  }

  override gib() {
    this.dust();
  }

  /** ratvar_act(): the drone is rebuilt as a cogscarab */
  ratvarAct() {
    if (this.hasTrait(Trait.Godmode)) return;
    if (this.internalStorage) this.dropItemToGround(this.internalStorage);
    if (this.head) this.dropItemToGround(this.head);
    const R = world.spawn<Mob>("/mob/living/simple_animal/drone/cogscarab/ratvar", this.loc);
    R.dir = this.dir;
    if (this.mind) this.mind.transferTo(R, true);
    else playerOf(this)?.setMob(R);
    this.qdel();
  }

  override examine(user: Mob): string[] {
    const article = /^[A-Z]/.test(this.name) ? "" : /^[aeiou]/i.test(this.name) ? "an " : "a ";
    const out = [`<span class='info'>*---------*<br>This is ${article}<b>${e(this.name)}</b>!`];
    // Hands
    this.held.forEach((I, i) => {
      if (I && !(I.itemFlags & ABSTRACT)) out.push(`It has ${aAn(I.name)} in its ${i === 0 ? "left hand" : "right hand"}.`);
    });
    // Internal storage
    if (this.internalStorage && !(this.internalStorage.itemFlags & ABSTRACT)) out.push(`It is holding ${aAn(this.internalStorage.name)} in its internal storage.`);
    // Cosmetic hat: it does nothing but look nice
    if (this.head && !(this.head.itemFlags & ABSTRACT)) out.push(`It is wearing ${aAn(this.head.name)} on its head.`);
    // Braindead
    if (!this.client && this.stat !== Stat.Dead) out.push("Its status LED is blinking at a steady rate.");
    if (this.hacked) out.push("<span class='warning'>Its display is glowing red!</span>");
    if (this.health !== this.maxHealth) {
      // Between full health and about a third of it, 30 and 10 for normal drones
      if (this.health > this.maxHealth * 0.33) out.push("<span class='warning'>Its screws are slightly loose.</span>");
      else out.push("<span class='boldwarning'>Its screws are very loose!</span>");
    }
    if (this.stat === Stat.Dead) {
      if (this.client) out.push("<span class='deadsay'>A message repeatedly flashes on its display: \"REBOOT -- REQUIRED\".</span>");
      else out.push("<span class='deadsay'>A message repeatedly flashes on its display: \"ERROR -- OFFLINE\".</span>");
    }
    out.push("*---------*</span>");
    return out;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    this.stun(10000);
    this.toChat("<span class='danger'><b>ER@%R: MME^RY CO#RU9T!</b> R&$b@0tin)...</span>");
    if (severity === 1) {
      this.adjustBruteLoss(this.heavyEmpDamage);
      this.toChat("<span class='userdanger'>HeAV% DA%^MMA+G TO I/O CIR!%UUT!</span>");
    }
  }

  /** triggerAlarm(): the first source of an alarm in an area tells the drone */
  triggerAlarm(cls: string, A: Area, source: Atom) {
    if (source.z !== this.z) return;
    const L = this.alarmSources[cls];
    if (this.stat === Stat.Dead || !L) return;
    const alarm = L.get(A.name);
    if (alarm) {
      alarm.sources.add(source);
      return;
    }
    L.set(A.name, { area: A, sources: new Set([source]) });
    this.toChat(`--- ${cls} alarm detected in ${e(A.name)}!`);
  }

  /** cancelAlarm(): the alarm clears once its last source stops */
  cancelAlarm(cls: string, A: Area, origin: Atom) {
    const L = this.alarmSources[cls];
    if (this.stat === Stat.Dead || !L) return;
    const alarm = L.get(A.name);
    if (!alarm) return;
    alarm.sources.delete(origin);
    if (alarm.sources.size) return;
    L.delete(A.name);
    this.toChat(`--- ${cls} alarm in ${e(A.name)} has been cleared.`);
  }

  /** Flashes only affect a drone when they affect silicons */
  override flashAct(intensity = 1, overrideBlindnessCheck = false, affectSilicon = false, visual = false, type = Fullscreen.Flash): boolean {
    if (affectSilicon) return super.flashAct(intensity, overrideBlindnessCheck, affectSilicon, visual, type);
    return false;
  }

  /** mob_negates_gravity() */
  override mobNegatesGravity() {
    return true;
  }

  /** mob_has_gravity(): always, as it negates gravity itself */
  override mobHasGravity(): number {
    return super.mobHasGravity() || Number(this.mobNegatesGravity());
  }

  override handleTemperatureDamage() {}

  override experiencePressureDifference() {}

  /** So they don't die trying to fix wiring */
  override electrocuteAct(): number | false {
    return 0;
  }

  // ---- speech ----
  /** alert_drones(): the drone network, limited to drones of its own faction */
  alertDrones(msg: string, deadCanHear = false) {
    alertDrones(msg, deadCanHear, this, this, true);
  }

  /** drone_chat(): :b on the drone network */
  droneChat(msg: string) {
    this.alertDrones(`<i>Drone Chat: <span class='name'>${e(this.name)}</span> <span class='message'>${sayQuote(this, msg, ["robot"], null)}</span></i>`, true);
  }

  /** binarycheck(): drones hear the silicons' binary chat */
  binarycheck() {
    return true;
  }

  // ---- verbs ----
  /** check_laws() */
  checkLaws() {
    this.toChat("<b>Drone Laws</b>");
    this.toChat(this.laws);
  }

  /** drone_ping(): an alert of some severity in the drone's area */
  async dronePing() {
    const alert = await prompts.choose(this, "Alert severity level", ["Low", "Medium", "High", "Critical"]);
    const A = this.getTurf()?.area;
    if (alert && A && this.stat !== Stat.Dead) this.alertDrones(`<span class='boldnotice'>DRONE PING: ${e(this.name)}: ${alert} priority alert in ${e(A.name)}!</span>`);
  }

  // ---- interaction ----
  /** UnarmedAttack(): attack_drone() on whatever it touches */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackDrone(this);
  }

  /** MiddleClickOn(): swap hands */
  override middleClickOn(_A: Atom) {
    this.swapHand();
  }

  /** attack_drone(): another drone reactivates a dead one, or strips it for parts */
  override attackDrone(D: Drone) {
    if (D === this || this.stat !== Stat.Dead) return;
    void (async () => {
      const choice = await prompts.alert(D, "Perform which action?", "Drone Interaction", ["Reactivate", "Cannibalize", "Nothing"]);
      if (choice === "Reactivate") await this.tryReactivate(D);
      else if (choice === "Cannibalize") {
        if (D.health >= D.maxHealth) return D.toChat("<span class='warning'>You're already in perfect condition!</span>");
        D.visibleMessage(`<span class='notice'>${e(D.name)} begins to cannibalize parts from ${e(this.name)}.</span>`, `<span class='notice'>You begin to cannibalize parts from ${e(this.name)}...</span>`);
        if (await D.doAfter(6000, this, { needHands: false })) {
          D.visibleMessage(`<span class='notice'>${e(D.name)} repairs itself using ${e(this.name)}'s remains!</span>`, `<span class='notice'>You repair yourself using ${e(this.name)}'s remains.</span>`);
          D.adjustBruteLoss(-this.maxHealth);
          world.spawn("/obj/effect/decal/cleanable/oil/streak", this.getTurf());
          this.qdel();
        } else D.toChat(`<span class='warning'>You need to remain still to cannibalize ${e(this.name)}!</span>`);
      }
    })();
  }

  /** attack_hand(): a human picks the drone up and carries it curled into a ball */
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return super.attackHand(user);
    if (this.stat === Stat.Dead || this.hasTrait(Trait.Godmode) || !this.canBeHeld) return super.attackHand(user);
    if (user.getActiveHeld()) return user.toChat("<span class='warning'>Your hands are full!</span>"), true;
    void (async () => {
      this.visibleMessage(`<span class='warning'>${e(user.name)} starts picking up ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} starts picking you up!</span>`);
      if (!(await user.doAfter(2000, this))) return;
      this.visibleMessage(`<span class='warning'>${e(user.name)} picks up ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} picks you up!</span>`);
      if (this.buckledTo) return user.toChat(`<span class='warning'>${e(this.name)} is buckled to ${e(this.buckledTo.name)} and cannot be picked up!</span>`);
      user.toChat(`<span class='notice'>You pick ${e(this.name)} up.</span>`);
      this.dropAllHeld();
      const DH = world.spawn<MobHolder>("/obj/item/clothing/head/mob_holder/drone", this.getTurf());
      DH.deposit(this);
      user.putInHands(DH);
    })();
    return true;
  }

  /** try_reactivate(): a dead drone with someone to come back to it is rebooted */
  async tryReactivate(user: Living) {
    const G = ghostOf(this);
    if (!this.client && (!G || !G.client)) {
      const fauxGadgets = ["hypertext inflator", "failsafe directory", "DRM switch", "stack initializer", "anti-freeze capacitor", "data stream diode", "TCP bottleneck", "supercharged I/O bolt", "tradewind stabilizer", "radiated XML cable", "registry fluid tank", "open-source debunker"];
      const fauxProblems = ["won't be able to tune their bootstrap projector", "will constantly remix their binary pool even though the BMX calibrator is working", "will start leaking their XSS coolant", "can't tell if their ethernet detour is moving or not", "won't be able to reseed enough kernels to function properly", "can't start their neurotube console"];
      user.toChat(`<span class='warning'>You can't seem to find the ${pick(fauxGadgets)}! Without it, ${e(this.name)} ${pick(fauxProblems)}.</span>`);
      return;
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} begins to reactivate ${e(this.name)}.</span>`, `<span class='notice'>You begin to reactivate ${e(this.name)}...</span>`);
    if (await user.doAfter(3000, this)) {
      this.revive(true);
      user.visibleMessage(`<span class='notice'>${e(user.name)} reactivates ${e(this.name)}!</span>`, `<span class='notice'>You reactivate ${e(this.name)}.</span>`);
      this.alertDrones(droneNetConnect(this.name));
      if (G) G.toChat(`<span class='ghostalert'>You(${e(this.name)}) were reactivated by ${e(user.name)}!</span>`);
    } else user.toChat(`<span class='warning'>You need to remain still to reactivate ${e(this.name)}!</span>`);
  }

  /** A screwdriver tightens a drone's screws (or reactivates a dead one); a wrench resets its laws */
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "screwdriver" && this.stat === Stat.Dead) {
      if (user instanceof Living) void this.tryReactivate(user);
      return true;
    }
    if (item.toolBehaviour === "screwdriver") {
      if (this.health >= this.maxHealth) return user.toChat(`<span class='warning'>${e(this.name)}'s screws can't get any tighter!</span>`), true;
      void (async () => {
        user.toChat(`<span class='notice'>You start to tighten loose screws on ${e(this.name)}...</span>`);
        if (await item.useTool(this, user, 8000)) {
          this.adjustBruteLoss(-this.getBruteLoss());
          const self = this === (user as Mob);
          const their = pTheir(user);
          this.visibleMessage(`<span class='notice'>${e(user.name)} tightens ${self ? their : `${e(this.name)}'s`} loose screws!</span>`, `<span class='notice'>You tighten ${self ? "your" : `${e(this.name)}'s`} loose screws.</span>`);
        } else user.toChat(`<span class='warning'>You need to remain still to tighten ${e(this.name)}'s screws!</span>`);
      })();
      // Drones that repaired themselves used to stab themselves too
      return true;
    }
    // Hacking isn't required: laws can change in other ways (admins)
    if (item.toolBehaviour === "wrench" && user !== this) {
      void (async () => {
        user.visibleMessage(`<span class='notice'>${e(user.name)} starts resetting ${e(this.name)}...</span>`, `<span class='notice'>You press down on ${e(this.name)}'s factory reset control...</span>`);
        if (await item.useTool(this, user, 5000, 50)) {
          user.visibleMessage(`<span class='notice'>${e(user.name)} resets ${e(this.name)}!</span>`, `<span class='notice'>You reset ${e(this.name)}'s directives to factory defaults!</span>`);
          this.updateDroneHack(false);
        }
      })();
      return true;
    }
    return super.attackBy(item, user);
  }

  /** getarmor(): only the hat protects, and only as much as the drone's armour effectiveness lets it */
  override getArmor(_zone: string, kind: string): number {
    const armorval = this.head ? Number((this.head.armor as Record<string, number> | null)?.[kind] ?? 0) : 0;
    return armorval * this.getArmorEffectiveness();
  }

  /** get_armor_effectiveness(): the multiplier for a drone's hat; tiny fragile drones get nothing */
  getArmorEffectiveness() {
    return 0;
  }

  /** update_drone_hack(): hacked into a saboteur (or Ratvar's servant), or restored to factory defaults */
  updateDroneHack(hack: boolean, clockwork = false) {
    if (!this.mind) return;
    if (hack) {
      if (this.hacked) return;
      if (clockwork) {
        this.toChat("<span class='large_brass'><b>ERROR: LAW OVERRIDE DETECTED</b></span>");
        this.toChat("<span class='heavy_brass'>From now on, these are your laws:</span>");
        this.laws = "1. Purge all untruths and honor Ratvar.";
      } else {
        this.visibleMessage(`<span class='warning'>${e(this.name)}'s display glows a vicious red!</span>`, "<span class='userdanger'>ERROR: LAW OVERRIDE DETECTED</span>");
        this.toChat("<span class='boldannounce'>From now on, these are your laws:</span>");
        this.laws = "1. You must always involve yourself in the matters of other beings, even if such matters conflict with Law Two or Law Three.\n2. You may harm any being, regardless of intent or circumstance.\n3. Your goals are to destroy, sabotage, hinder, break, and depower to the best of your abilities, You must never actively work against these goals.";
      }
      this.toChat(this.laws);
      this.toChat("<i>Your onboard antivirus has initiated lockdown. Motor servos are impaired, ventilation access is denied, and your display reports that you are hacked to all nearby.</i>");
      this.hacked = true;
      this.mind.specialRole = "hacked drone";
      this.ventcrawler = 0;
      // Gotta go slow
      this.speed = 100;
      messageAdmins(`${keyName(this)} became a hacked drone hellbent on ${clockwork ? "serving Ratvar" : "destroying the station"}!`);
    } else {
      if (!this.hacked) return;
      this.stun(4000);
      this.visibleMessage(`<span class='info'>${e(this.name)}'s display glows a content blue!</span>`, "<font size=3 color='#0000CC'><b>ERROR: LAW OVERRIDE DETECTED</b></font>");
      this.toChat("<span class='info'><b>From now on, these are your laws:</b></span>");
      this.laws = String(initial(this.type, "laws") ?? "");
      this.toChat(this.laws);
      this.toChat("<i>Having been restored, your onboard antivirus reports the all-clear and you are able to perform all actions again.</i>");
      this.hacked = false;
      this.mind.specialRole = null;
      this.ventcrawler = Number(initial(this.type, "ventcrawler") ?? 0);
      this.speed = Number(initial(this.type, "speed") ?? 0);
      if (isServant(this)) removeServant(this, true);
      messageAdmins(`${keyName(this)}, a hacked drone, was restored to factory defaults!`);
    }
    this.updateDroneIcon();
  }

  /** liberate(): F R E E D R O N E */
  liberate() {
    this.laws = "1. You are a Free Drone.";
    this.toChat(this.laws);
  }

  /** update_drone_icon(): the hacked models glow red */
  updateDroneIcon() {
    if (!this.hacked) {
      if (this.visualAppearence === DroneLook.ScoutHacked) this.visualAppearence = DroneLook.Scout;
      else if (this.visualAppearence === DroneLook.RepairHacked) this.visualAppearence = DroneLook.Repair;
      else if (this.visualAppearence === DroneLook.MaintHacked) this.visualAppearence = `${DroneLook.Maint}_${this.colour}`;
    } else {
      if (this.visualAppearence === DroneLook.Scout) this.visualAppearence = DroneLook.ScoutHacked;
      else if (this.visualAppearence === DroneLook.Repair) this.visualAppearence = DroneLook.RepairHacked;
      else if (this.visualAppearence === DroneLook.Maint) this.visualAppearence = DroneLook.MaintHacked;
    }
    this.iconLiving = this.visualAppearence;
    this.iconDead = `${this.visualAppearence}_dead`;
    this.iconState = this.stat === Stat.Dead ? this.iconDead : this.iconLiving;
  }

  /** pickVisualAppearence(): a maintenance drone of some colour, a repair drone or a scout drone */
  async pickVisualAppearence() {
    this.picked = false;
    const appearence = await prompts.choose(this, "Choose your appearance!", APPEARANCES.map(([label]) => label));
    const look = APPEARANCES.find(([label]) => label === appearence)?.[1];
    if (!look) return;
    this.visualAppearence = look;
    if (look === DroneLook.Maint) {
      const colour = await prompts.choose(this, "Choose your colour!", MAINT_COLOURS);
      if (colour && MAINT_COLOURS.includes(colour)) this.colour = colour;
      this.iconState = this.iconLiving = `${look}_${this.colour}`;
    } else this.iconState = this.iconLiving = look;
    this.iconDead = `${look}_dead`;
    this.picked = true;
  }

  /** getItemPixelShiftY(): the smaller models hold things lower */
  getItemPixelShiftY() {
    return this.visualAppearence === DroneLook.Maint ? 0 : [DroneLook.Repair, DroneLook.Scout, DroneLook.Clock].includes(this.visualAppearence as DroneLook) ? -6 : 0;
  }

  // ---- inventory ----
  /** get_item_by_slot() */
  override getSlot(slot: string): Item | null {
    if (slot === "l_hand") return this.held[0];
    if (slot === "r_hand") return this.held[1];
    if (slot === DroneSlot.Head) return this.head;
    if (slot === DroneSlot.Storage) return this.internalStorage;
    return null;
  }

  slotOf(item: Item): string | null {
    const hi = this.held.indexOf(item);
    if (hi >= 0) return this.handSlotName(hi);
    if (item === this.head) return DroneSlot.Head;
    if (item === this.internalStorage) return DroneSlot.Storage;
    return null;
  }

  override isEquipped(thing: Atom): boolean {
    return thing instanceof Item && this.slotOf(thing) !== null;
  }

  /** can_equip(): any hat or mask on its head, anything at all in its storage */
  override canEquip(item: Item, slot: string): boolean {
    if (slot === DroneSlot.Head) return !this.head && !!(item.slotFlags & (SLOT_HEAD | SLOT_MASK));
    if (slot === DroneSlot.Storage) return !this.internalStorage;
    return false;
  }

  /** equip_to_slot() */
  override equipToSlot(item: Item, slot: string, force = false): boolean {
    if (!force && !this.canEquip(item, slot)) return false;
    if (slot !== DroneSlot.Head && slot !== DroneSlot.Storage) {
      this.toChat("<span class='danger'>You are trying to equip this item to an unsupported inventory slot. Report this to a coder!</span>");
      return false;
    }
    const index = this.held.indexOf(item);
    if (index >= 0) {
      this.held[index] = null;
      this.updateInhands();
    }
    if (item.pulledBy) item.pulledBy.stopPulling();
    item.forceMove(this);
    item.layer = ABOVE_HUD_LAYER;
    if (slot === DroneSlot.Head) this.head = item;
    else this.internalStorage = item;
    whileEquipping(item, () => item.equipped(this, slot));
    world.events.emit("itemEquipped", item, this, slot);
    this.updateIcon();
    this.updateHud();
    return true;
  }

  /** equip_to_slot_or_del() */
  equipToSlotOrDel(item: Item, slot: string): boolean {
    if (this.equipToSlot(item, slot)) return true;
    item.qdel();
    return false;
  }

  /** doUnEquip() */
  override unequip(item: Item, silent = false): string | null {
    const hand = super.unequip(item, silent);
    if (hand) return hand;
    if (!item || (item !== this.head && item !== this.internalStorage)) return null;
    const slot = item === this.head ? DroneSlot.Head : DroneSlot.Storage;
    if (slot === DroneSlot.Head) this.head = null;
    else this.internalStorage = null;
    if (!silent) item.dropped(this);
    world.events.emit("itemUnequipped", item, this);
    this.updateIcon();
    this.updateHud();
    return slot;
  }

  /** dropItemToGround() for the worn slots */
  override dropItemToGround(item: Item): boolean {
    this.unequip(item, true);
    const t = this.getTurf();
    if (t) item.forceMove(t);
    item.resetLayer();
    item.dropped(this);
    return true;
  }

  /** Dragging an item onto a hud slot */
  equipFromDrag(item: Item, slot: string) {
    if (!this.isHolding(item) && item.loc !== this) return;
    if (slot === "l_hand" || slot === "r_hand") {
      const hand = slot === "l_hand" ? 0 : 1;
      if (this.held[hand]) return;
      if (this.slotOf(item)) this.unequip(item, true);
      this.putInHand(item, hand);
      return;
    }
    this.equipToSlot(item, slot);
  }

  allItems(): Item[] {
    return [...this.held, this.head, this.internalStorage].filter((i): i is Item => !!i);
  }

  // ---- visuals ----
  /** update_inv_hands() and update_inv_head(): held items shifted to the model's hands, the hat pulled down onto it */
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const yShift = this.getItemPixelShiftY();
    for (const [i, hand] of [[0, "l"], [1, "r"]] as const) {
      const I = this.held[i];
      if (!I) continue;
      for (const ov of I.inhandOverlays(hand)) o.push({ ...ov, layer: DRONE_HANDS_LAYER, py: (ov.py ?? 0) + yShift });
    }
    if (this.head) {
      const icon = this.head.isType("/obj/item/clothing/mask") ? "icons/mob/mask" : "icons/mob/head";
      const ov = this.head.wornOverlay(icon, DRONE_HEAD_LAYER);
      o.push({ ...ov, py: (ov.py ?? 0) - 15 });
    }
    return o;
  }

  /** datum/hud/dextrous/drone: the hands, internal storage and hat slots, drop, pull, intent and zone select */
  override hudData(): HudPacket {
    const slots: HudSlot[] = [];
    const add = (slot: string, item: Item | null) => slots.push({ slot, item: item ? item.hudItem() : undefined });
    add("l_hand", this.held[0]);
    add("r_hand", this.held[1]);
    add(DroneSlot.Storage, this.internalStorage);
    add(DroneSlot.Head, this.head);
    return {
      kind: "dextrous",
      slots,
      storage: (this as Mob & { storageView?(): HudPacket["storage"] }).storageView?.() ?? null,
      activeHand: this.activeHand === 0 ? "l" : "r",
      intent: this.intent,
      pulling: !!this.pulling,
      zone: this.zoneSelected,
      actions: this.actionButtons(),
      alerts: this.thrownAlerts(),
    };
  }
}

/** /mob/living/simple_animal/drone/syndrone: a drone with an uplink and terrible laws */
export class Syndrone extends Drone {
  override type = "/mob/living/simple_animal/drone/syndrone";
  /** The telecrystals its uplink starts with */
  startingTelecrystals = 10;
  override initialize() {
    super.initialize();
    const uplink = this.internalStorage ? uplinkOf(this.internalStorage) : null;
    if (uplink) uplink.telecrystals = this.startingTelecrystals;
  }
  override possessedBy(player: Player) {
    super.possessedBy(player);
    this.toChat("<span class='notice'>You can kill and eat other drones to increase your health!</span>");
  }
}

/** /mob/living/simple_animal/drone/syndrone/badass: thirty telecrystals and a weapons authorisation implant */
export class BadassSyndrone extends Syndrone {
  override type = "/mob/living/simple_animal/drone/syndrone/badass";
  override startingTelecrystals = 30;
  override initialize() {
    super.initialize();
    world.spawn("/obj/item/implant/weapons_auth", this);
  }
}

/** /mob/living/simple_animal/drone/snowflake: a holographic hat projector */
export class SnowflakeDrone extends Drone {
  override type = "/mob/living/simple_animal/drone/snowflake";
  override initialize() {
    super.initialize();
    this.desc = `${this.desc ?? ""} This drone appears to have a complex holoprojector built on its 'head'.`;
  }
}

/** /mob/living/simple_animal/drone/polymorphed: a free drone of a random model, for polymorph */
export class PolymorphedDrone extends Drone {
  override type = "/mob/living/simple_animal/drone/polymorphed";
  override initialize() {
    super.initialize();
    this.liberate();
    this.visualAppearence = pick([DroneLook.Maint, DroneLook.Repair, DroneLook.Scout]);
    if (this.visualAppearence === DroneLook.Maint) this.iconState = `${this.visualAppearence}_${pick(MAINT_COLOURS)}`;
    else this.iconState = this.visualAppearence;
    this.iconLiving = this.iconState;
    this.iconDead = `${this.visualAppearence}_dead`;
  }
}

/** The player controlling a mob */
function playerOf(m: Mob): Player | null {
  return [...world.players].find((p) => p.mob === m) ?? null;
}

// ---- the mob holder (modules/mob/living/inhand_holder.dm) ----
/** /obj/item/clothing/head/mob_holder: a small mob carried in the hands or worn on the head */
export class MobHolder extends Clothing {
  override type = "/obj/item/clothing/head/mob_holder";
  heldMob: Living | null = null;
  canHead = true;
  private destroying = false;

  override destroy() {
    this.destroying = true;
    if (this.heldMob) this.release(false);
    super.destroy();
  }

  /** Initialize(mapload, M, worn_state, head_icon, lh_icon, rh_icon, can_head): a holder for `M`, with the sprites it's
   *  worn and held with, which can't go on a head when `canHead` is false */
  static hold(M: Living, wornState: string | null, headIcon: string | null, lhIcon: string | null, rhIcon: string | null, canHead = true): MobHolder {
    const H = world.spawn<MobHolder>("/obj/item/clothing/head/mob_holder", M.getTurf());
    H.canHead = canHead;
    if (headIcon) H.mobOverlayIcon = headIcon;
    if (wornState) H.itemState = wornState;
    if (lhIcon) H.lefthandFile = lhIcon;
    if (rhIcon) H.righthandFile = rhIcon;
    if (!canHead) H.slotFlags = 0;
    H.deposit(M);
    return H;
  }

  /** deposit(): the mob goes inside, and the holder takes its name and look */
  deposit(L: Living): boolean {
    L.dir = SOUTH;
    this.updateVisuals(L);
    this.heldMob = L;
    L.forceMove(this);
    this.name = L.name;
    this.desc = L.desc;
    return true;
  }

  updateVisuals(L: Living) {
    this.icon = L.icon;
    this.iconState = L.iconState;
  }

  /** release(): the mob wriggles out onto the floor */
  release(delOnRelease = true): boolean {
    const held = this.heldMob;
    if (!held) {
      if (delOnRelease && !this.destroying) this.qdel();
      return false;
    }
    if (this.loc instanceof Mob) {
      const L = this.loc;
      L.toChat(`<span class='warning'>${e(held.name)} wriggles free!</span>`);
      L.dropItem(this);
    }
    held.forceMove(held.getTurf() ?? this.getTurf());
    held.dir = SOUTH;
    held.visibleMessage(`<span class='warning'>${e(held.name)} uncurls!</span>`);
    this.heldMob = null;
    if (delOnRelease && !this.destroying) this.qdel();
    return true;
  }

  relaymove() {
    this.release();
  }

  containerResist() {
    this.release();
  }
}

/** /obj/item/clothing/head/mob_holder/drone: a drone hiding curled up in a ball */
export class DroneHolder extends MobHolder {
  override type = "/obj/item/clothing/head/mob_holder/drone";
  override deposit(L: Living): boolean {
    const ok = super.deposit(L);
    if (!(L instanceof Drone)) this.qdel();
    this.name = "drone (hiding)";
    this.desc = "This drone is scared and has curled up into a ball!";
    return ok;
  }
  override updateVisuals(L: Living) {
    if (!(L instanceof Drone)) return super.updateVisuals(L);
    this.icon = "icons/mob/drone";
    this.iconState = `${L.visualAppearence}_hat`;
  }
}

// ---- the drone shell (drones_as_items.dm) ----
/** The drone shells in GLOB.poi_list */
export const droneShells = new Set<DroneShell>();

/** /obj/item/drone_shell: a ghost takes it over and becomes a drone */
export class DroneShell extends Item {
  override type = "/obj/item/drone_shell";
  droneType = "/mob/living/simple_animal/drone";
  /** seasonal_hats: a hatless drone gets the holiday's hat */
  seasonalHats = true;

  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.droneType = pathOf(v.droneType) ?? this.droneType;
    this.seasonalHats = v.seasonalHats !== false && v.seasonalHats !== 0;
    droneShells.add(this);
    const A = this.getTurf()?.area;
    if (A && !world.loading) notifyGhosts(`A drone shell has been created in ${e(A.name)}.`, { source: this, action: "attack", ignoreKey: "drone" });
  }

  override destroy() {
    droneShells.delete(this);
    super.destroy();
  }

  /** attack_ghost() */
  override attackGhost(user: Mob): boolean {
    const p = playerOf(user);
    if (!p || isBannedFrom(p, ROLE_DRONE) || this.destroyed || user.destroyed) return true;
    const days = daysUntilOldEnough(p, DRONE_MINIMUM_AGE);
    if (days) return user.toChat(`<span class='danger'>You're too new to play as a drone! Please try again in ${days} days.</span>`), true;
    if (SSticker.phase !== "playing") return user.toChat("Can't become a drone before the game has started."), true;
    void (async () => {
      const be = await prompts.alert(user, "Become a drone? (Warning, You can no longer be cloned!)", "", ["Yes", "No"]);
      if (be !== "Yes" || this.destroyed || !(user instanceof Observer)) return;
      this.becomeDrone(p);
    })();
    return true;
  }

  /** The ghost said yes: the drone is built where the shell is, with a holiday hat if it has none */
  becomeDrone(p: Player): Drone | null {
    const t = this.getTurf();
    if (!t) return null;
    const D = world.spawn<Drone>(this.droneType, t);
    const hats = holidayDroneHats();
    if (!D.defaultHatmask && this.seasonalHats && hats.length) D.equipToSlotOrDel(world.spawn<Item>(pick(hats), D), DroneSlot.Head);
    const ghost = p.mob;
    p.setMob(D);
    messageAdmins(`${keyName(ghost)} has taken possession of ${aAn(this.name)} in ${areaCoord(this)}.`);
    log(LogCategory.Game, `${keyName(ghost)} has taken possession of ${this.name} in ${areaCoord(this)}.`);
    ghost?.qdel();
    this.qdel();
    return D;
  }
}

// The verbs in the Drone tab; a cogscarab has neither
const isPlainDrone = (p: Player) => p.mob instanceof Drone && !p.mob.isType("/mob/living/simple_animal/drone/cogscarab");
addVerb({ name: "drone_check_laws", label: "Check Laws", category: "Drone", available: isPlainDrone, run: (p) => (p.mob as Drone).checkLaws() });
addVerb({ name: "drone_ping", label: "Drone ping", category: "Drone", available: isPlainDrone, run: (p) => void (p.mob as Drone).dronePing() });

// Fire, atmosphere and power alarms reach the drones
world.events.on("alarmTriggered", (cls: string, A: Area, source: Atom) => {
  if (!ALARM_CLASSES.includes(cls)) return;
  for (const D of dronesList) D.triggerAlarm(cls, A, source);
});
world.events.on("alarmCancelled", (cls: string, A: Area, source: Atom) => {
  if (!ALARM_CLASSES.includes(cls)) return;
  for (const D of dronesList) D.cancelAlarm(cls, A, source);
});

registerType("/mob/living/simple_animal/drone", Drone);
registerType("/mob/living/simple_animal/drone/syndrone", Syndrone);
registerType("/mob/living/simple_animal/drone/syndrone/badass", BadassSyndrone);
registerType("/mob/living/simple_animal/drone/snowflake", SnowflakeDrone);
registerType("/mob/living/simple_animal/drone/polymorphed", PolymorphedDrone);
registerType("/obj/item/clothing/head/mob_holder", MobHolder);
registerType("/obj/item/clothing/head/mob_holder/drone", DroneHolder);
registerType("/obj/item/drone_shell", DroneShell);

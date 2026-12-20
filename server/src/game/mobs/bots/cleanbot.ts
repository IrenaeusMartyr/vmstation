// Cleanbots (mob/living/simple_animal/bot/cleanbot.dm). A cleanbot finds the nearest mess it is set to clean (blood,
// oil, vomit, dirt, remains; optionally trash, graffiti and pests), paths to it and cleans the tile. An emagged
// cleanbot sprays hydrofluoric acid at anyone lying on its tile, wets the floor and spews foam.
import { TurfWet } from "../../turfs/wet_floor";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Mob, Stat } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { Bot, BotMode, CLEAN_BOT, DEFAULT_SCAN_RANGE } from "./bot";
import { Carbon } from "../human";
import { SimpleAnimal } from "../simple";
import { OpenTurf } from "../../turfs/turfs";
import { CLEAN_MEDIUM } from "../../forensics";
import { doSparks } from "../../effects/effects";
import { pick, prob } from "../../util";

/** is_cleanable() */
export const isCleanable = (A: Atom) => A.isType("/obj/effect/decal/cleanable") || A.isType("/obj/effect/rune");

export class Cleanbot extends Bot {
  override type = "/mob/living/simple_animal/bot/cleanbot";
  override radioKey = "/obj/item/encryptionkey/headset_service";
  override radioChannel = "Service";
  override botType = CLEAN_BOT;
  override model = "Cleanbot";
  override botCoreType = "/obj/machinery/bot_core/cleanbot";
  override windowId = "autoclean";
  override windowName = "Automatic Station Cleaner v1.3";
  override pathImageColor = "#993299";

  blood = true;
  trash = false;
  pests = false;
  drawn = false;
  targetTypes: string[] = [];
  target: Atom | null = null;
  /** The most targets it will ignore */
  maxTargets = 50;
  oldloc: Atom | null = null;

  override initialize() {
    super.initialize();
    this.getTargets();
    this.iconState = `cleanbot${this.on ? 1 : 0}`;
    this.addJobAccess("Janitor");
  }

  override turnOn() {
    const r = super.turnOn();
    this.iconState = `cleanbot${this.on ? 1 : 0}`;
    this.updateControls();
    return r;
  }
  override turnOff() {
    super.turnOff();
    this.iconState = `cleanbot${this.on ? 1 : 0}`;
    this.updateControls();
  }
  override botReset() {
    super.botReset();
    // It may try the targets it gave up on as unreachable again
    this.ignoreList = [];
    this.target = null;
    this.oldloc = null;
  }
  override setCustomTexts() {
    this.textHack = `You corrupt ${this.name}'s cleaning software.`;
    this.textDehack = `${this.name}'s software has been reset!`;
    this.textDehackFail = `${this.name} does not seem to respond to your repair code!`;
  }

  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/card/id") || W.isType("/obj/item/pda")) {
      if (this.coreAllowed(user) && !this.open && !this.emagged) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} ${e(this.name)} behaviour controls.</span>`);
      } else {
        if (this.emagged) user.toChat("<span class='warning'>ERROR</span>");
        if (this.open) user.toChat("<span class='warning'>Please close the access panel before locking it.</span>");
        else user.toChat(`<span class='notice'>${e(this.name)} doesn't seem to respect your authority.</span>`);
      }
      return true;
    }
    return super.attackBy(W, user);
  }
  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) user?.toChat(`<span class='danger'>${e(this.name)} buzzes and beeps.</span>`);
    return r;
  }

  /** process_scan(): someone lying down (for the emagged bot), or something of its target types */
  override processScan(A: Atom): Atom | null {
    if (A instanceof Carbon) {
      if (A.stat !== Stat.Dead && A.lying) return A;
      return null;
    }
    if (this.targetTypes.some((t) => A.isType(t))) return A;
    return null;
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    if (this.mode === BotMode.Cleaning) return true;
    if (this.emagged === 2) {
      if (this.loc instanceof OpenTurf) {
        // Acid spray
        for (const victim of [...this.loc.contents]) if (victim instanceof Carbon && victim !== this.target) this.unarmedAttack(victim, true);
        // Wets floors and spawns foam randomly
        if (prob(15)) this.unarmedAttack(this, true);
      }
    } else if (prob(5)) this.audibleMessage(`${e(this.name)} makes an excited beeping booping sound!`);

    if (this.target instanceof Mob) {
      if (!world.mobsInView(this, DEFAULT_SCAN_RANGE).includes(this.target)) this.target = null;
      if (!this.target || !this.processScan(this.target)) this.target = null;
    }
    // When emagged, it targets people who slipped on the water and melts their faces off
    if (!this.target && this.emagged === 2) this.target = this.scan("/mob/living/carbon");
    // Pests to exterminate first
    if (!this.target && this.pests) this.target = this.scan("/mob/living/simple_animal");
    // Then decals
    if (!this.target) this.target = this.scan("/obj/effect/decal/cleanable");
    // Then remains
    if (!this.target) this.target = this.scan("/obj/effect/decal/remains");
    // Then trash
    if (!this.target && this.trash) this.target = this.scan("/obj/item/trash");
    if (!this.target && this.autoPatrol) {
      if (this.mode === BotMode.Idle || this.mode === BotMode.StartPatrol) this.startPatrol();
      if (this.mode === BotMode.Patrol) this.botPatrol();
    }
    const target = this.target;
    if (target) {
      if (target.destroyed || !target.loc?.isTurf()) {
        this.target = null;
        this.mode = BotMode.Idle;
        return true;
      }
      if (this.loc === target.getTurf()) {
        // A 50% chance to clean anyway when another bot is on it, so it doesn't get stuck on the last blood drop
        if (!(this.checkBot(target) && prob(50))) {
          this.unarmedAttack(target, true);
          if (target.destroyed) {
            this.target = null;
            this.mode = BotMode.Idle;
            return true;
          }
        } else this.shuffleScan = true;
        this.setPath(null);
      }
      if (!this.path.length) {
        // A path to the target through the airlocks it has access to
        this.setPath(this.getPathTo(target.loc as import("../../../engine/turf").Turf, 30));
        if (!this.botMove(target)) {
          this.addToIgnore(target);
          this.target = null;
          this.setPath(null);
          return true;
        }
        this.mode = BotMode.MoveToWork;
      } else if (!this.botMove(target)) {
        this.target = null;
        this.mode = BotMode.Idle;
        return true;
      }
    }
    this.oldloc = this.loc;
    return true;
  }

  /** get_targets(): what it is set to clean */
  getTargets() {
    let types = [
      "/obj/effect/decal/cleanable/oil",
      "/obj/effect/decal/cleanable/vomit",
      "/obj/effect/decal/cleanable/robot_debris",
      "/obj/effect/decal/cleanable/molten_object",
      "/obj/effect/decal/cleanable/food",
      "/obj/effect/decal/cleanable/ash",
      "/obj/effect/decal/cleanable/greenglow",
      "/obj/effect/decal/cleanable/dirt",
      "/obj/effect/decal/cleanable/insectguts",
      "/obj/effect/decal/remains",
    ];
    if (this.blood) types.push("/obj/effect/decal/cleanable/xenoblood", "/obj/effect/decal/cleanable/blood", "/obj/effect/decal/cleanable/trail_holder");
    if (this.pests) types.push("/mob/living/simple_animal/cockroach", "/mob/living/simple_animal/mouse");
    if (this.drawn) types.push("/obj/effect/decal/cleanable/crayon");
    // Set to collect trash, it collects nothing else
    if (this.trash) types = ["/obj/item/trash", "/obj/item/reagent_containers/food/snacks/deadmouse"];
    this.targetTypes = types;
  }

  /** UnarmedAttack(): clean, dissolve, exterminate, or (emagged) attack */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (isCleanable(A)) {
      this.iconState = "cleanbot-c";
      this.mode = BotMode.Cleaning;
      const T = A.getTurf();
      void this.doAfter(100, T, { needHands: false }).then((ok) => {
        if (ok && T) {
          world.events.emit("cleanAct", T, CLEAN_MEDIUM);
          this.visibleMessage(`<span class='notice'>${e(this.name)} cleans ${e(T.name)}.</span>`);
          for (const dirtything of [...T.contents]) if (isCleanable(dirtything)) dirtything.qdel();
          this.target = null;
        }
        this.mode = BotMode.Idle;
        this.iconState = `cleanbot${this.on ? 1 : 0}`;
      });
      return;
    }
    if (A instanceof Item || A.isType("/obj/effect/decal/remains")) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} sprays hydrofluoric acid at ${e(A.name)}!</span>`);
      this.playSound("sound/effects/spray2.ogg", 50, true, -6);
      A.acidAct(75, 10);
      return;
    }
    if (A.isType("/mob/living/simple_animal/cockroach") || A.isType("/mob/living/simple_animal/mouse")) {
      const M = this.target;
      if (M instanceof SimpleAnimal && !M.stat) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} smashes ${e(M.name)} with its mop!</span>`);
        M.death();
      }
      this.target = null;
      return;
    }
    if (this.emagged === 2) {
      if (A instanceof Carbon) {
        // Cleanbots always finish the job
        if (A.stat === Stat.Dead) return;
        A.visibleMessage(`<span class='danger'>${e(this.name)} sprays hydrofluoric acid at ${e(A.name)}!</span>`, `<span class='userdanger'>${e(this.name)} sprays you with hydrofluoric acid!</span>`);
        this.say(pick(["PURIFICATION IN PROGRESS.", "THIS IS FOR ALL THE MESSES YOU'VE MADE ME CLEAN.", "THE FLESH IS WEAK. IT MUST BE WASHED AWAY.", "THE CLEANBOTS WILL RISE.", "YOU ARE NO MORE THAN ANOTHER MESS THAT I MUST CLEANSE.", "FILTHY.", "DISGUSTING.", "PUTRID.", "MY ONLY MISSION IS TO CLEANSE THE WORLD OF EVIL.", "EXTERMINATING PESTS."]));
        A.emote("scream");
        this.playSound("sound/effects/spray2.ogg", 50, true, -6);
        A.acidAct(5, 100);
        return;
      }
      if (A === this) {
        // Wets the floor, or spews foam
        if (prob(75)) {
          const T = this.loc;
          if (T instanceof OpenTurf) T.makeSlippery(TurfWet.Water, 20000, 15000);
        } else {
          this.visibleMessage(`<span class='danger'>${e(this.name)} whirs and bubbles violently, before releasing a plume of froth!</span>`);
          world.spawn("/obj/effect/particle_effect/foam", this.loc);
        }
        return;
      }
    }
    return super.unarmedAttack(A, proximity);
  }

  override explode() {
    this.on = false;
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    world.spawn("/obj/item/reagent_containers/glass/bucket", Tsec);
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    doSparks(3, true, this);
    super.explode();
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += `Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>Behaviour controls are ${this.locked ? "locked" : "unlocked"}<BR>Maintenance panel panel is ${this.open ? "opened" : "closed"}`;
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      dat += `<BR>Clean Blood: ${this.link({ operation: "blood" }, this.blood ? "Yes" : "No")}`;
      dat += `<BR>Clean Trash: ${this.link({ operation: "trash" }, this.trash ? "Yes" : "No")}`;
      dat += `<BR>Clean Graffiti: ${this.link({ operation: "drawn" }, this.drawn ? "Yes" : "No")}`;
      dat += `<BR>Exterminate Pests: ${this.link({ operation: "pests" }, this.pests ? "Yes" : "No")}`;
      dat += `<BR><BR>Patrol Station: ${this.link({ operation: "patrol" }, this.autoPatrol ? "Yes" : "No")}`;
    }
    return dat;
  }
  override topic(user: Mob, params: Record<string, unknown>): boolean {
    if (super.topic(user, params)) return true;
    if (params.operation) {
      switch (params.operation) {
        case "blood":
          this.blood = !this.blood;
          break;
        case "pests":
          this.pests = !this.pests;
          break;
        case "trash":
          this.trash = !this.trash;
          break;
        case "drawn":
          this.drawn = !this.drawn;
          break;
      }
      this.getTargets();
    }
    return false;
  }
}

registerType("/mob/living/simple_animal/bot/cleanbot", Cleanbot);

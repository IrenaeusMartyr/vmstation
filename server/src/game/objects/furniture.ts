// Mineral doors (game/objects/structures/mineral_doors.dm), plastic flaps (plasticflaps.dm) and mirrors
// (mirror.dm). The cabinets, dispensers, filing cabinets, notice boards, gun lockers, janitorial carts and
// dressers are in objects/cabinets.ts.
// A mineral door swings open for anyone who walks into it or clicks it (not while handcuffed), and only closes
// with nobody in the way; most are dug out with a pickaxe or, unsecured, welded apart, while wooden and paper ones
// burn and are pried apart, and plasma ones go up in flames when heated. Plastic flaps let crates, bots and
// crawling or small things through but not people standing up. A mirror lets you restyle your hair and beard.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { PASSGLASS, type Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { typeExists, initial } from "../../engine/typetree";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { accessories } from "../mobs/appearance_data";
import { atmosSpawnAir } from "../atmos/air";
import { messageAdmins } from "../announce";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

const e = escapeHtml;
/** A typetree type value ({$type} or a string) as a path, if the type exists */
function pathOf(v: unknown): string | null {
  const p = typeof v === "string" ? v : (v as { $type?: string } | null)?.$type;
  return p && typeExists(p) ? p : null;
}

/** obj/fire_act() on something flammable: it takes heat damage, catches fire and burns down */
export function ignite(o: Structure, heat: number) {
  o.takeDamage(Math.min(20, Math.max(0, 0.02 * heat)), "burn", "fire", false);
  const b = o as Structure & { burning?: boolean };
  if (o.destroyed || b.burning) return;
  b.burning = true;
  const burn = () => {
    if (o.destroyed) return;
    o.takeDamage(10, "burn", "fire", false);
    o.addTimer(burn, 10);
  };
  o.addTimer(burn, 10);
}

// ---- mineral_doors.dm ----

/** /obj/structure/mineral_door */
export class MineralDoor extends Structure {
  override type = "/obj/structure/mineral_door";
  override density = true;
  override anchored = true;
  override maxIntegrity = 200;
  /** door_opened */
  doorOpened = false;
  /** isSwitchingStates: don't change state while already opening or closing */
  isSwitchingStates = false;
  /** close_delay: -1 if it doesn't close by itself */
  closeDelay = -1;
  openSound = "sound/effects/stonedoor_openclose.ogg";
  closeSound = "sound/effects/stonedoor_openclose.ogg";
  /** sheetType: what it is made of, and drops when taken apart */
  sheetType: unknown = "/obj/item/stack/sheet/metal";
  sheetAmount = 7;
  baseIconState = "metal";

  override initialize() {
    this.baseIconState = String(this.iconState);
    super.initialize();
    world.events.emit("airUpdateTurf", this.getTurf());
  }
  isTransparent() {
    return this.isType("/obj/structure/mineral_door/transparent");
  }
  override bumpedBy(AM: Movable) {
    super.bumpedBy(AM);
    if (!this.doorOpened) void this.tryToSwitchState(AM);
  }
  /** attack_ai(): the AI can't open a slab of mineral, but a cyborg next to it can */
  override attackAI(user: Mob) {
    if (user.isType("/mob/living/silicon/ai")) return false;
    if (user.isType("/mob/living/silicon/robot") && Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) <= 1) void this.tryToSwitchState(user);
    return true;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override attackHand(user: Mob) {
    void this.tryToSwitchState(user);
    return true;
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover.isType("/obj/effect/beam")) return !this.opacity;
    void target;
    void from;
    return !this.density;
  }
  /** TryToSwitchState(): living things (not handcuffed) and exosuits open it; a bump within six seconds is ignored */
  async tryToSwitchState(user: Atom) {
    if (this.isSwitchingStates || !this.anchored) return;
    if (user instanceof Living) {
      const M = user as Living & { lastBumped?: number };
      if (M.lastBumped !== undefined && world.time - M.lastBumped <= 60 && M.lastBumped > 0) return;
      if (M.client) {
        if (M instanceof Carbon) {
          if (!(M as Carbon & { handcuffed?: Item | null }).handcuffed) await this.switchState();
        } else await this.switchState();
      }
    } else if (user.isType("/obj/mecha")) await this.switchState();
  }
  /** SwitchState() */
  async switchState() {
    if (this.doorOpened) await this.close();
    else await this.open();
  }
  /** Open() */
  async open() {
    this.isSwitchingStates = true;
    this.playSound(this.openSound, 100, true);
    this.opacity = false;
    this.flick(`${this.baseIconState}opening`);
    await new Promise<void>((r) => this.addTimer(() => r(), 10));
    this.density = false;
    this.doorOpened = true;
    this.layer = 2.7;
    world.events.emit("airUpdateTurf", this.getTurf());
    this.updateIcon();
    this.isSwitchingStates = false;
    if (this.closeDelay !== -1) this.addTimer(() => void this.close(), this.closeDelay);
  }
  /** Close(): not while anyone is standing in it */
  async close() {
    if (this.isSwitchingStates || !this.doorOpened) return;
    const T = this.getTurf();
    if (T?.contents.some((L) => L instanceof Living)) return;
    this.isSwitchingStates = true;
    this.playSound(this.closeSound, 100, true);
    this.flick(`${this.baseIconState}closing`);
    await new Promise<void>((r) => this.addTimer(() => r(), 10));
    this.density = true;
    this.opacity = !this.isTransparent();
    this.doorOpened = false;
    this.layer = 3.1;
    world.events.emit("airUpdateTurf", this.getTurf());
    this.updateIcon();
    this.isSwitchingStates = false;
  }
  override updateIconState() {
    this.iconState = `${this.baseIconState}${this.doorOpened ? "open" : ""}`;
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isTool("wrench")) {
      await this.defaultUnfastenWrench(user, I, 40);
      // setAnchored(): unsecured, it doesn't block sight
      this.opacity = this.anchored ? !this.doorOpened && !this.isTransparent() : false;
      return true;
    }
    if (I.isTool("welder")) return this.welderAct(user, I);
    if (I.isTool("crowbar") && this.crowbarDeconstructs()) return this.crowbarDoor(user, I);
    if (await this.pickaxeDoor(user, I)) return true;
    if (user.intent !== "harm") return this.attackHand(user);
    return super.attackBy(I, user);
  }
  /** Whether a crowbar pries it apart (wooden and paper doors) */
  crowbarDeconstructs() {
    return false;
  }
  /** pickaxe_door(): a mineral door can be dug out */
  async pickaxeDoor(user: Mob, I: Item): Promise<boolean> {
    if (!(user instanceof Living) || !I.isTool("mining")) return false;
    user.toChat(`<span class='notice'>You start digging ${e(this.name)}...</span>`);
    if (await I.useTool(this, user, 40, 50)) {
      user.toChat("<span class='notice'>You finish digging.</span>");
      this.deconstruct(true);
    }
    return true;
  }
  /** welder_act(): an unsecured door is welded apart */
  override async welderAct(user: Mob, I: Item): Promise<boolean> {
    if (this.anchored) {
      user.toChat(`<span class='warning'>${e(this.name)} is still firmly secured to the ground!</span>`);
      return true;
    }
    user.visibleMessage(`${e(user.name)} starts to weld apart ${e(this.name)}!`, `<span class='notice'>You start welding apart ${e(this.name)}.</span>`);
    if (!(await I.useTool(this, user, 60, 50, 5))) {
      user.toChat(`<span class='warning'>You failed to weld apart ${e(this.name)}!</span>`);
      return true;
    }
    user.visibleMessage(`${e(user.name)} welded ${e(this.name)} into pieces!`, `<span class='notice'>You welded apart ${e(this.name)}!</span>`);
    this.deconstruct(true);
    return true;
  }
  /** crowbar_door() */
  async crowbarDoor(user: Mob, I: Item): Promise<boolean> {
    if (this.anchored) {
      user.toChat(`<span class='warning'>${e(this.name)} is still firmly secured to the ground!</span>`);
      return true;
    }
    user.visibleMessage(`${e(user.name)} starts to pry apart ${e(this.name)}!`, `<span class='notice'>You start prying apart ${e(this.name)}.</span>`);
    if (!(await I.useTool(this, user, 60, 50))) {
      user.toChat(`<span class='warning'>You failed to pry apart ${e(this.name)}!</span>`);
      return true;
    }
    user.visibleMessage(`${e(user.name)} pried ${e(this.name)} into pieces!`, `<span class='notice'>You pried apart ${e(this.name)}!</span>`);
    this.deconstruct(true);
    return true;
  }
  override deconstruct(disassembled = true) {
    const T = this.getTurf();
    const sheet = pathOf(this.sheetType) ?? "/obj/item/stack/sheet/metal";
    world.spawn(sheet, T, { amount: disassembled ? this.sheetAmount : Math.max(this.sheetAmount - 2, 1) });
    this.qdel();
  }
  override destroy() {
    const T = this.getTurf();
    super.destroy();
    world.events.emit("airUpdateTurf", T);
  }
}

/** /obj/structure/mineral_door/transparent/plasma: heat it and it burns away in a cloud of hot plasma */
export class PlasmaDoor extends MineralDoor {
  override type = "/obj/structure/mineral_door/transparent/plasma";
  override async welderAct(_user: Mob, _I: Item) {
    return true;
  }
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.heat > 0) {
      const T = this.getTurf();
      messageAdmins(`Plasma mineral door ignited by ${user.ckey ?? user.name} at ${T?.x},${T?.y},${T?.z}`);
      log(LogCategory.Game, `Plasma mineral door ignited by ${user.ckey} at ${T?.area.name} (${T?.x},${T?.y},${T?.z})`);
      this.temperatureAct();
      return true;
    }
    return super.attackBy(W, user);
  }
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > 300) this.temperatureAct();
  }
  /** TemperatureAct() */
  temperatureAct() {
    if (this.destroyed) return;
    atmosSpawnAir(this, "plasma=500;TEMP=1000");
    this.deconstruct(false);
  }
}

/** /obj/structure/mineral_door/wood: it burns, and a crowbar takes it apart */
export class WoodDoor extends MineralDoor {
  override type = "/obj/structure/mineral_door/wood";
  override openSound = "sound/effects/doorcreaky.ogg";
  override closeSound = "sound/effects/doorcreaky.ogg";
  override async pickaxeDoor() {
    return false;
  }
  override async welderAct() {
    return true;
  }
  override crowbarDeconstructs() {
    return true;
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.heat > 0) {
      ignite(this, I.heat);
      return true;
    }
    return super.attackBy(I, user);
  }
}

// ---- plasticflaps.dm ----

/** /obj/structure/plasticflaps */
export class PlasticFlaps extends Structure {
  override type = "/obj/structure/plasticflaps";
  override density = false;
  override anchored = true;

  override initialize() {
    super.initialize();
    // Mobs show under it, but are hit as if above it
    this.layer = 4.5;
    world.events.emit("airUpdateTurf", this.getTurf());
  }
  override destroy() {
    const T = this.getTurf();
    super.destroy();
    world.events.emit("airUpdateTurf", T);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(this.anchored ? `<span class='notice'>${e(this.name)} are <b>screwed</b> to the floor.</span>` : `<span class='notice'>${e(this.name)} are no longer <i>screwed</i> to the floor, and the flaps can be <b>cut</b> apart.</span>`);
    return l;
  }
  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.isTool("screwdriver")) {
      const action = this.anchored ? `unscrews ${e(this.name)} from` : `screws ${e(this.name)} to`;
      const uraction = this.anchored ? `unscrew ${e(this.name)} from ` : `screw ${e(this.name)} to`;
      user.visibleMessage(`<span class='warning'>${e(user.name)} ${action} the floor.</span>`, `<span class='notice'>You start to ${uraction} the floor...</span>`, "You hear rustling noises.");
      const was = this.anchored;
      if (await W.useTool(this, user, 100, 100, 0, () => this.anchored === was)) {
        this.anchored = !this.anchored;
        user.toChat(`<span class='notice'> You ${this.anchored ? "unscrew" : "screw"} ${e(this.name)} from the floor.</span>`);
      }
      return true;
    }
    if (W.isTool("wirecutter") && !this.anchored) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} cuts apart ${e(this.name)}.</span>`, `<span class='notice'>You start to cut apart ${e(this.name)}.</span>`, "You hear cutting.");
      if (await W.useTool(this, user, 50, 100)) {
        if (this.anchored) return true;
        user.toChat(`<span class='notice'>You cut apart ${e(this.name)}.</span>`);
        world.spawn("/obj/item/stack/sheet/plastic/five", this.loc);
        this.qdel();
      }
      return true;
    }
    return super.attackBy(W, user);
  }
  /** CanPass(): no one standing up gets past, but bots, mulebot passengers and the small or crawling do */
  override canPass(A: Movable, target: Turf, from: Turf | null) {
    if (A.passFlags & PASSGLASS) return prob(60);
    if (A.isType("/obj/structure/bed") && (A.buckledMobs.length || A.density)) return false;
    if (A.isType("/obj/structure/closet/cardboard") && (A as unknown as { moveDelay?: unknown }).moveDelay) return false;
    if (A.isType("/obj/mecha")) return false;
    if (A instanceof Living) {
      if (A.isType("/mob/living/simple_animal/bot")) return true;
      if (A.buckledTo?.isType("/mob/living/simple_animal/bot/mulebot")) return true;
      if (!A.lying && !A.ventcrawler && A.mobSize !== 0) return false;
    }
    return super.canPass(A, target, from);
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/plastic/five", this.loc);
    this.qdel();
  }
}

// ---- mirror.dm ----

/** /obj/structure/mirror */
export class Mirror extends Structure {
  override type = "/obj/structure/mirror";
  override density = false;
  override anchored = true;
  override maxIntegrity = 200;
  override integrityFailure = 100;
  broken = false;

  override initialize() {
    super.initialize();
    if (this.iconState === "mirror_broke" && !this.broken) this.breakMirror(true);
  }
  /** attack_hand(): men pick a beard and everyone picks a hairstyle; women's beards are shaved */
  override attackHand(user: Mob) {
    if (this.broken || !user.adjacent(this)) return true;
    if (user instanceof Human) void this.groom(user);
    return true;
  }
  async groom(H: Human) {
    if (H.gender !== "female") {
      const newStyle = await prompts.choose(H, "Select a facial hair style", ["Shaved", ...accessories("facial_hair").map((a) => a.name)]);
      // No grooming from afar
      if (!H.adjacent(this) || H.incapacitated()) return;
      if (newStyle) H.facialHairStyle = newStyle;
    } else H.facialHairStyle = "Shaved";
    const newHair = await prompts.choose(H, "Select a hair style", ["Bald", ...accessories("hair").map((a) => a.name)]);
    if (!H.adjacent(this) || H.incapacitated()) return;
    if (newHair) H.hairStyle = newHair;
    H.updateIcon();
  }
  override examine(user: Mob) {
    // examine_status(): no damage message spam once it's broken
    return this.broken ? [this.desc ?? ""].filter(Boolean) : super.examine(user);
  }
  override objBreak() {
    this.breakMirror(false);
  }
  /** obj_break(): seven years of bad luck */
  breakMirror(mapload: boolean) {
    if (this.broken || this.flags1 & NODECONSTRUCT_1) return;
    this.iconState = "mirror_broke";
    if (!mapload) this.playSound("shatter", 70, true);
    if (this.desc === initial(this.type, "desc")) this.desc = "Oh no, seven years of bad luck!";
    this.broken = true;
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1) && !disassembled) world.spawn("/obj/item/shard", this.loc);
    this.qdel();
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isTool("welder") && user.intent !== "harm") {
      if (!this.broken) return true;
      if (!I.toolStartCheck(user, 0)) return true;
      user.toChat(`<span class='notice'>You begin repairing ${e(this.name)}...</span>`);
      if (await I.useTool(this, user, 10, 50)) {
        user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
        this.broken = false;
        this.iconState = String(initial(this.type, "iconState") ?? "mirror");
        this.desc = String(initial(this.type, "desc") ?? "");
      }
      return true;
    }
    return super.attackBy(I, user);
  }
  override playAttackSound() {
    this.playSound("sound/effects/hit_on_shattered_glass.ogg", 70, true);
  }
}

registerType("/obj/structure/mineral_door", MineralDoor);
registerType("/obj/structure/mineral_door/transparent/plasma", PlasmaDoor);
registerType("/obj/structure/mineral_door/wood", WoodDoor);
registerType("/obj/structure/plasticflaps", PlasticFlaps);
registerType("/obj/structure/mirror", Mirror);
import "./cabinets";

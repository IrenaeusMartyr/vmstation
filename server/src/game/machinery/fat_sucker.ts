// The lipid extractor, from game/machinery/fat_sucker.dm: close someone well fed inside and it draws their nutrition
// out (with fat facts), then turns what it took into meat, cutlets and maybe a cookie when it opens. The kitchen can
// lock the safety hatch; an emag lowers the thresholds so it will take anyone down to nothing.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import { Mob, Stat, CLICK_CD_BREAKOUT } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { TimerFlag } from "../../engine/datum";
import { initial, resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER } from "./machinery";
import { componentParts } from "./construction";
import { Living } from "../mobs/living";
import { Carbon, Human, speciesPath } from "../mobs/human";
import { pick, displayTimeText } from "../util";
import { LoopingSound } from "../looping_sound";

const FAT_FACTS = [
  "Fats are triglycerides made up of a combination of different building blocks; glycerol and fatty acids.",
  "Adults should get a recommended 20-35% of their energy intake from fat.",
  "Being overweight or obese puts you at an increased risk of chronic diseases, such as cardiovascular diseases, metabolic syndrome, type 2 diabetes and some types of cancers.",
  "Not all fats are bad. A certain amount of fat is an essential part of a healthy balanced diet. ",
  "Saturated fat should form no more than 11% of your daily calories.",
  "Unsaturated fat, that is monounsaturated fats, polyunsaturated fats and omega-3 fatty acids, is found in plant foods and fish.",
];

const typePath = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

/** type_of_meat: the species' meat for a human, otherwise the mob's own */
function meatOf(c: Carbon): string | null {
  if (c instanceof Human) {
    const sp = speciesPath(c.speciesId);
    const meat = sp ? typePath(resolvedVars(sp).meat) : null;
    if (meat && typeExists(meat)) return meat;
  }
  const own = typePath(initial(c.type, "typeOfMeat"));
  return own && typeExists(own) ? own : null;
}

export class FatSucker extends Machinery {
  override type = "/obj/machinery/fat_sucker";
  override stateOpen = false;
  processing = false;
  startAt = 450;
  stopAt = 150;
  /** set to false to prevent people from exiting before being completely stripped of fat */
  freeExit = true;
  /** nutrition taken per process */
  biteSize = 15;
  nutrients = 0;
  /** one slab of meat gives about 52 nutrition */
  nutrientToMeat = 90;
  breakoutTime = 600;
  /** in ticks, so about 20 seconds */
  nextFact = 10;
  private lightRed = false;

  /** soundloop: "100% stolen from microwaves" */
  private soundloop: LoopingSound | null = null;
  override initialize() {
    super.initialize();
    this.soundloop = new LoopingSound("/datum/looping_sound/microwave", [this], false);
    this.nutrients = Number(this.nutrients ?? 0) || 0;
    this.refreshParts();
    this.updateIcon();
  }
  override destroy() {
    this.soundloop?.qdel();
    this.soundloop = null;
    super.destroy();
  }
  /** RefreshParts(): better micro-lasers take bigger bites and need less per slab */
  refreshParts() {
    const rating = componentParts(this)
      .filter((p) => p.isType("/obj/item/stock_parts/micro_laser"))
      .reduce((n, p) => n + Number((p as Item & { rating?: number }).rating ?? 1), 0);
    this.biteSize = 15 + rating * 5;
    this.nutrientToMeat = 90 - rating * 5;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>Alt-Click to toggle the safety hatch.</span>", `<span class='notice'>Removing ${this.biteSize} nutritional units per operation.</span>`, `<span class='notice'>Requires ${this.nutrientToMeat} nutritional units per meat slab.</span>`);
    return l;
  }
  private poweredEquip() {
    return !(this.stat & NOPOWER) && this.powered("equip");
  }
  override buildOverlays(): Overlay[] {
    const s = this.iconState;
    const o = (state: string): Overlay => ({ icon: this.icon, state });
    const l: Overlay[] = [];
    if (!this.stateOpen) {
      if (this.processing) l.push(o(`${s}_door_on`), o(`${s}_stack`), o(`${s}_smoke`), o(`${s}_green`));
      else {
        l.push(o(`${s}_door_off`));
        if (this.occupant) {
          if (this.poweredEquip()) l.push(o(`${s}_stack`), o(`${s}_yellow`));
        } else l.push(o(`${s}_red`));
        // "subject not fat enough" throws a red light over it
        if (this.lightRed && this.occupant) l.push(o(`${s}_red`));
      }
    } else if (this.poweredEquip()) l.push(o(`${s}_red`));
    if (this.panelOpen) l.push(o(`${s}_panel`));
    return l;
  }
  override updateIconState() {}

  /** close_machine(): shut the door on whoever is standing in it; anything not carbon is put back out */
  override closeMachine(user: Movable | null = null) {
    if (this.panelOpen) {
      if (user instanceof Mob) user.toChat("<span class='warning'>You need to close the maintenance hatch first!</span>");
      return;
    }
    super.closeMachine(user);
    this.playSound("sound/machines/click.ogg", 50);
    if (!this.occupant) return;
    if (!(this.occupant instanceof Carbon)) {
      this.occupant.forceMove(this.getTurf());
      this.occupant = null;
      return;
    }
    this.occupant.toChat(`<span class='notice'>You enter ${e(this.name)}</span>`);
    this.addTimer(() => this.startExtracting(), 20, TimerFlag.Override | TimerFlag.Unique, "start_extracting");
    this.updateIcon();
  }
  /** open_machine(): out come the occupant and their fat */
  override openMachine() {
    this.makeMeat();
    this.playSound("sound/machines/click.ogg", 50);
    if (this.processing) this.stop();
    this.lightRed = false;
    super.openMachine();
  }
  containerResist(user: Living) {
    if (!this.freeExit || this.stateOpen) {
      user.toChat("<span class='notice'>The emergency release is not responding! You start pushing against the hull!</span>");
      user.changeNextMove(CLICK_CD_BREAKOUT);
      user.lastSpecial = Date.now() + CLICK_CD_BREAKOUT * 100;
      user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the door of ${e(this.name)}!</span>`, `<span class='notice'>You lean on the back of ${e(this.name)} and start pushing the door open... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a metallic creaking from ${e(this.name)}.</span>`);
      void user.doAfter(this.breakoutTime, this).then((ok) => {
        if (!ok || user.stat !== Stat.Conscious || user.loc !== this || this.stateOpen) return;
        this.freeExit = true;
        user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
        this.openMachine();
      });
      return;
    }
    this.openMachine();
  }
  /** interact() */
  override attackHand(user: Mob) {
    if (this.stateOpen) this.closeMachine();
    else if (!this.processing || this.freeExit) this.openMachine();
    else user.toChat("<span class='warning'>The safety hatch has been disabled!</span>");
    return true;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return false;
    if (user === this.occupant) return user.toChat("<span class='warning'>You can't reach the controls from inside!</span>"), true;
    if (!this.emagged && !this.allowed(user)) return user.toChat("<span class='warning'>You lack the required access.</span>"), true;
    this.freeExit = !this.freeExit;
    user.toChat(`<span class='notice'>Safety hatch ${this.freeExit ? "unlocked" : "locked"}.</span>`);
    return true;
  }
  override process(seconds: number) {
    const r = undefined;
    if (!this.processing) return r;
    if (!this.poweredEquip() || !this.occupant || !(this.occupant instanceof Carbon)) {
      this.openMachine();
      return r;
    }
    const c = this.occupant as Carbon & { nutrition: number };
    if (c.nutrition <= this.stopAt) {
      this.openMachine();
      this.playSound("sound/machines/microwave/microwave-end.ogg", 100, false);
      return r;
    }
    c.nutrition = Math.max(0, c.nutrition - this.biteSize);
    this.nutrients += this.biteSize;
    if (this.nextFact <= 0) {
      this.nextFact = 10;
      this.say(pick(FAT_FACTS));
      this.playSound("sound/machines/chime.ogg", 30, false);
    } else this.nextFact--;
    this.usePowerOnce(500);
    return r;
  }
  /** start_extracting() */
  startExtracting() {
    if (this.stateOpen || !this.occupant || this.processing || !this.poweredEquip()) return;
    if (!(this.occupant instanceof Carbon)) return;
    if ((this.occupant as Carbon & { nutrition: number }).nutrition > this.startAt) {
      this.processing = true;
      this.soundloop?.start();
      this.lightRange = 2;
      this.lightPower = 1;
      this.lightColor = "#ff0000";
      this.updateIcon();
    } else {
      this.say("Subject not fat enough.");
      this.playSound("sound/machines/buzz-sigh.ogg", 40, false);
      this.lightRed = true;
      this.updateIcon();
    }
  }
  stop() {
    this.processing = false;
    this.soundloop?.stop();
    this.lightRange = 0;
    this.updateIcon();
  }
  /** make_meat(): a cookie for a big haul, slabs of the occupant's meat, and cutlets from the rest */
  makeMeat() {
    if (!(this.occupant instanceof Carbon)) return;
    const meat = meatOf(this.occupant);
    if (!meat) return;
    const t = this.getTurf();
    if (this.nutrients >= this.nutrientToMeat * 2) {
      const cookie = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/cookie", t);
      this.occupant.putInHands(cookie);
    }
    while (this.nutrients >= this.nutrientToMeat) {
      this.nutrients -= this.nutrientToMeat;
      world.spawn(meat, t);
    }
    while (this.nutrients >= this.nutrientToMeat / 3) {
      this.nutrients -= this.nutrientToMeat / 3;
      world.spawn("/obj/item/reagent_containers/food/snacks/meat/rawcutlet/plain", t);
    }
    this.nutrients = 0;
  }
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.occupant) return user.toChat(`<span class='warning'>${e(this.name)} is currently occupied!</span>`), true;
    if (this.stateOpen) return user.toChat(`<span class='warning'>${e(this.name)} must be closed to ${this.panelOpen ? "close" : "open"} its maintenance hatch!</span>`), true;
    if (!this.defaultDeconstructionScrewdriver(user, this.iconState, this.iconState, tool)) return false;
    this.updateIcon();
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.startAt = 100;
    this.stopAt = 0;
    user?.toChat("<span class='notice'>You remove the access restrictions and lower the automatic ejection threshold!</span>");
    this.emagged = true;
    return true;
  }
}
registerType("/obj/machinery/fat_sucker", FatSucker);

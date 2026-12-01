// Matches and matchboxes (cigs_lighters.dm /obj/item/match, boxes.dm /obj/item/storage/box/matches). Strike one on
// the box, light a cigarette (yours or someone else's) with it, and it burns out after about ten seconds. Dropping
// it puts it out. Firebrands burn four times as long
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Storage } from "./storage";
import { Cigarette } from "./gear";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { log, LogCategory } from "../../log";

const e = escapeHtml;

export class Match extends Item {
  override type = "/obj/item/match";
  lit = false;
  burnt = false;
  smoketime = 5;
  override heat = 1000;
  override initialize() {
    super.initialize();
    this.smoketime = Number(resolvedVars(this.type).smoketime ?? 5);
  }
  baseName() {
    return String(resolvedVars(this.type).name ?? "match");
  }
  isHot() {
    return this.lit ? this.heat : 0;
  }
  /** matchignite() */
  ignite() {
    if (this.lit || this.burnt) return;
    this.playSound("sound/items/match_strike.ogg", 15, true);
    this.lit = true;
    this.iconState = "match_lit";
    this.damtype = "fire";
    this.force = 3;
    this.hitsound = "sound/items/welder.ogg";
    this.itemState = "cigon";
    this.name = `lit ${this.baseName()}`;
    this.desc = `A ${this.baseName()}. This one is lit.`;
    this.lightRange = 1;
    this.lightColor = "#ffaa55";
    SSobj.processing.add(this);
    this.changed();
  }
  /** matchburnout() */
  burnout() {
    if (!this.lit) return;
    this.lit = false;
    this.burnt = true;
    this.damtype = "brute";
    this.force = Number(resolvedVars(this.type).force ?? 0);
    this.iconState = "match_burnt";
    this.itemState = "cigoff";
    this.name = `burnt ${this.baseName()}`;
    this.desc = `A ${this.baseName()}. This one has seen better days.`;
    this.lightRange = 0;
    SSobj.processing.delete(this);
    this.changed();
    if (this.loc instanceof Human) this.loc.updateInhands();
  }
  process() {
    this.smoketime--;
    if (this.smoketime < 1) {
      this.burnout();
      return PROCESS_KILL;
    }
    const t = this.getTurf();
    if (t) world.events.emit("heatSource", t, this.heat);
    return undefined;
  }
  override fireAct() {
    this.ignite();
  }
  extinguish() {
    this.burnout();
  }
  override dropped(user: Mob) {
    this.burnout();
    super.dropped(user);
  }
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Living)) return;
    if (this.lit && target.fireStacks > 0 && !target.onFire) {
      target.igniteMob();
      log(LogCategory.Attack, `${user.ckey} set ${target.ckey ?? target.name} on fire with ${this.name}`);
    }
    // help_light_cig(): a cigarette in their mouth
    const cig = target instanceof Human ? target.slots.wear_mask : null;
    if (this.lit && cig instanceof Cigarette && user.intent === Intent.Help) {
      if (cig.lit) user.toChat(`<span class='warning'>${e(cig.name)} is already lit!</span>`);
      else if (target === user) cig.attackBy(this, user);
      else {
        cig.light(null);
        user.visibleMessage(`<span class='notice'>${e(user.name)} holds ${e(this.name)} out for ${e(target.name)}, and lights ${e(cig.name)}.</span>`);
      }
      return;
    }
    return super.attack(target, user);
  }
}

export class Matchbox extends Storage {
  override type = "/obj/item/storage/box/matches";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Match) {
      item.ignite();
      return true;
    }
    return super.attackBy(item, user);
  }
}

registerType("/obj/item/match", Match);
registerType("/obj/item/storage/box/matches", Matchbox);

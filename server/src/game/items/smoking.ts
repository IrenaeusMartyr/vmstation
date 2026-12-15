// Matches, cigarettes, cigars, pipes, lighters and rolling papers (game/objects/items/cigs_lighters.dm). Matches strike
// on their box and burn ten seconds; firebrands come lit and burn forty. Smokes carry their brand's reagents, light
// from anything with an ignition effect (plasma or fuel dipped into them goes off instead), dose whoever has one in
// their mouth every ten seconds and burn down to a butt. Pipes are packed with dried plants. Zippos flick open in
// style; cheap lighters can burn a careless thumb. Rolling paper wraps a dried plant into a rollie
import { Mask } from "./clothing_speech";
import { addKnockoff, getKnockoff } from "../components/knockoff";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Intent, Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import type { Overlay } from "@vmstation/shared";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { log, LogCategory } from "../../log";
import { hotspotExpose } from "../atmos/air";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { reagentsExplosion } from "../reagents/special";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { addMoodEvent } from "../mood";
import { Clothing } from "./items";
import { pick, pS, pTheir, pTheyre, pThey, prob, rand } from "../util";

const REAGENTS_METABOLISM = 0.4;
const LIGHT_COLOR_FIRE = "#FAA019";
const LIGHT_COLOR_CYAN = "#7DE1E1";

/** open_flame(): a flame in a turf, or in someone's mouth, heats the air there */
export function openFlame(I: Item, flameHeat = 700) {
  let location: Atom | null = I.loc;
  if (location instanceof Mob && location instanceof Human && location.slots.wear_mask === I) location = location.getTurf();
  if (location?.isTurf()) hotspotExpose(location as Turf, flameHeat, 5);
}

/** help_light_cig(): the cigarette in someone's mouth */
function helpLightCig(M: Mob): Cigarette | null {
  const mask = M instanceof Human ? M.slots.wear_mask : null;
  return mask instanceof Cigarette ? mask : null;
}

/** Their worn and held sprites, after a smoke or lighter changes its look */
function refreshHolder(I: Item) {
  if (!(I.loc instanceof Mob)) return;
  I.loc.updateIcon();
  I.loc.updateInhands();
}

/** /obj/item/match */
export class Match extends Item {
  override type = "/obj/item/match";
  lit = false;
  burnt = false;
  /** 10 seconds */
  smoketime = 5;

  override initialize() {
    super.initialize();
    // firebrands come lit
    if (this.isType("/obj/item/match/firebrand")) this.matchignite();
  }

  private baseName() {
    return String(initial(this.type, "name") ?? "match");
  }

  process() {
    this.smoketime--;
    if (this.smoketime < 1) {
      this.matchburnout();
      return PROCESS_KILL;
    }
    openFlame(this, this.heat);
    return undefined;
  }

  override fireAct(_temp: number, _volume: number) {
    this.matchignite();
  }

  matchignite() {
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
    this.attackVerb = ["burnt", "singed"];
    SSobj.processing.add(this);
    this.updateIcon();
  }

  matchburnout() {
    if (!this.lit) return;
    this.lit = false;
    this.burnt = true;
    this.damtype = "brute";
    this.force = Number(initial(this.type, "force") ?? 0);
    this.iconState = "match_burnt";
    this.itemState = "cigoff";
    this.name = `burnt ${this.baseName()}`;
    this.desc = `A ${this.baseName()}. This one has seen better days.`;
    this.attackVerb = ["flicked"];
    SSobj.processing.delete(this);
  }

  override extinguish() {
    this.matchburnout();
  }

  override dropped(user: Mob) {
    this.matchburnout();
    super.dropped(user);
  }

  override attack(M: Mob, user: Mob): unknown {
    if (!(M instanceof Living)) return undefined;
    if (this.lit && M.igniteMob()) log(LogCategory.Attack, `${user.userkey} set ${M.userkey ?? M.name} on fire with ${this.name}`);
    const cig = helpLightCig(M);
    if (this.lit && cig && user.intent === Intent.Help) {
      if (cig.lit) user.toChat(`<span class='warning'>${e(cig.name)} is already lit!</span>`);
      if (M === user) cig.attackBy(this, user);
      else cig.light(`<span class='notice'>${e(user.name)} holds ${e(this.name)} out for ${e(M.name)}, and lights ${e(cig.name)}.</span>`);
      return undefined;
    }
    return super.attack(M, user);
  }

  override isHot(): number {
    return this.lit ? this.heat : 0;
  }
}

/** /obj/item/clothing/mask/cigarette, with its brands, rollies, cigars and pipes as typetree subtypes */
export class Cigarette extends Mask {
  override type = "/obj/item/clothing/mask/cigarette";
  dragtime = 100;
  nextdragtime = 0;
  lit = false;
  startsLit = false;
  iconOn = "cigon";
  iconOff = "cigoff";
  typeButt = "/obj/item/cigbutt";
  /** 1 is 2 seconds, so a single cigarette will last 6 minutes */
  smoketime = 180;
  chemVolume = 30;
  listReagents: Record<string, number> | null = null;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.chemVolume, this, ReagentFlag.Injectable | ReagentFlag.NoReact);
    if (this.listReagents) this.reagents.addMany(this.listReagents);
    if (this.startsLit) this.light();
    // 90% to knock off when wearing a mask
    addKnockoff(this, 90, ["mouth"], ["wear_mask"]);
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    getKnockoff(this)?.onEquipped(user, slot);
  }

  override dropped(user: Mob) {
    getKnockoff(this)?.onDropped(user);
    super.dropped(user);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override attackBy(W: Item, user: Mob) {
    if (this.lit || this.smoketime <= 0) return super.attackBy(W, user);
    const lightingText = W.ignitionEffect(this, user);
    if (lightingText) this.light(lightingText);
    return true;
  }

  /** You can dip cigarettes into beakers, but not lit ones: that heats the beaker instead */
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || this.lit || !target.isType("/obj/item/reagent_containers/glass")) return;
    const glass = (target as Item & { reagents: Reagents }).reagents;
    if (glass.transferTo(this.reagents, this.chemVolume)) user.toChat(`<span class='notice'>You dip ${e(this.name)} into ${e(target.name)}.</span>`);
    else if (!glass.total) user.toChat(`<span class='warning'>${e(target.name)} is empty!</span>`);
    else user.toChat(`<span class='warning'>${e(this.name)} is full!</span>`);
  }

  light(flavorText: string | null = null) {
    if (this.lit) return;
    this.lit = true;
    this.name = `lit ${this.name}`;
    this.attackVerb = ["burnt", "singed"];
    this.hitsound = "sound/items/welder.ogg";
    this.damtype = "fire";
    this.force = 4;
    // the plasma explodes when exposed to fire
    const plasma = this.reagents.amount("/datum/reagent/toxin/plasma");
    if (plasma) {
      reagentsExplosion(Math.round(plasma / 2.5), this.getTurf() ?? this, 0, false);
      this.qdel();
      return;
    }
    // the fuel explodes, too, but much less violently
    const fuel = this.reagents.amount("/datum/reagent/fuel");
    if (fuel) {
      reagentsExplosion(Math.round(fuel / 5), this.getTurf() ?? this, 0, false);
      this.qdel();
      return;
    }
    // allowing reagents to react after being lit
    this.reagents.noReact = false;
    this.reagents.handleReactions();
    this.iconState = this.iconOn;
    this.itemState = this.iconOn;
    if (flavorText) this.getTurf()?.visibleMessage(flavorText);
    SSobj.processing.add(this);
    refreshHolder(this);
  }

  override extinguish() {
    if (!this.lit) return;
    this.name = this.name.slice(4);
    this.attackVerb = null;
    this.hitsound = null;
    this.damtype = "brute";
    this.force = 0;
    this.iconState = this.iconOff;
    this.itemState = this.iconOff;
    SSobj.processing.delete(this);
    this.reagents.noReact = true;
    this.lit = false;
    if (this.loc instanceof Mob) {
      this.loc.toChat(`<span class='notice'>Your ${e(this.name)} goes out.</span>`);
      refreshHolder(this);
    }
  }

  /** handle_reagents(): in a mouth, the smoker breathes a little in; anywhere else it burns off */
  handleReagents() {
    if (!this.reagents.total) return;
    const C = this.loc;
    if (C instanceof Carbon && C instanceof Human && C.slots.wear_mask === this) {
      const fraction = Math.min(REAGENTS_METABOLISM / this.reagents.total, 1);
      this.reagents.reaction(C, ReagentMethod.Ingest, fraction);
      const theirs = (C as Carbon & { reagents?: Reagents | null }).reagents;
      if (!theirs || !this.reagents.transferTo(theirs, REAGENTS_METABOLISM)) this.reagents.removeAny(REAGENTS_METABOLISM);
      return;
    }
    this.reagents.removeAny(REAGENTS_METABOLISM);
  }

  process() {
    const location = this.getTurf();
    const M = this.loc;
    if (M instanceof Living) M.igniteMob();
    this.smoketime--;
    if (this.smoketime < 1) {
      world.spawn(this.typeButt, location);
      if (M instanceof Mob) M.toChat(`<span class='notice'>Your ${e(this.name)} goes out.</span>`);
      this.qdel();
      return PROCESS_KILL;
    }
    openFlame(this);
    if (this.reagents.total && this.nextdragtime <= world.time) {
      this.nextdragtime = world.time + this.dragtime;
      this.handleReagents();
    }
    return undefined;
  }

  override attackSelf(user: Mob) {
    if (this.lit) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} calmly drops and treads on ${e(this.name)}, putting it out instantly.</span>`);
      world.spawn(this.typeButt, user.loc);
      world.spawn("/obj/effect/decal/cleanable/ash", user.loc);
      this.qdel();
    }
    super.attackSelf(user);
  }

  override attack(M: Mob, user: Mob): unknown {
    if (!(M instanceof Carbon)) return super.attack(M, user);
    if (M.onFire && !this.lit) {
      this.light(`<span class='notice'>${e(user.name)} lights ${e(this.name)} with ${e(M.name)}'s burning body. What a cold-blooded badass.</span>`);
      return undefined;
    }
    const cig = helpLightCig(M);
    if (this.lit && cig && user.intent === Intent.Help) {
      if (cig.lit) user.toChat(`<span class='warning'>The ${e(cig.name)} is already lit!</span>`);
      if (M === user) cig.attackBy(this, user);
      else cig.light(`<span class='notice'>${e(user.name)} holds the ${e(this.name)} out for ${e(M.name)}, and lights ${pTheir(M)} ${e(cig.name)}.</span>`);
      return undefined;
    }
    return super.attack(M, user);
  }

  override fireAct(_temp: number, _volume: number) {
    this.light();
  }

  override isHot(): number {
    return this.lit ? this.heat : 0;
  }
}

/** /obj/item/clothing/mask/cigarette/rollie: dropped askew */
export class Rollie extends Cigarette {
  override type = "/obj/item/clothing/mask/cigarette/rollie";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }
}

/** /obj/item/cigbutt/roach: a used rollup, dropped askew */
export class Roach extends Item {
  override type = "/obj/item/cigbutt/roach";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-5, 5);
    this.pixelY = rand(-5, 5);
  }
}

/** /obj/item/clothing/mask/cigarette/pipe: packed with dried plants, smoked down to ash */
export class SmokingPipe extends Cigarette {
  override type = "/obj/item/clothing/mask/cigarette/pipe";
  packeditem = false;

  private baseName() {
    return String(initial(this.type, "name") ?? "smoking pipe");
  }

  override initialize() {
    super.initialize();
    this.name = `empty ${this.baseName()}`;
  }

  override process() {
    const location = this.getTurf();
    this.smoketime--;
    if (this.smoketime < 1) {
      world.spawn("/obj/effect/decal/cleanable/ash", location);
      if (this.loc instanceof Mob) {
        const M = this.loc;
        M.toChat(`<span class='notice'>Your ${e(this.name)} goes out.</span>`);
        this.lit = false;
        this.iconState = this.iconOff;
        this.itemState = this.iconOff;
        refreshHolder(this);
        this.packeditem = false;
        this.name = `empty ${this.baseName()}`;
      }
      return PROCESS_KILL;
    }
    openFlame(this);
    if (this.reagents.total) this.handleReagents();
    return undefined;
  }

  override attackBy(O: Item, user: Mob) {
    if (O.isType("/obj/item/reagent_containers/food/snacks/grown")) {
      const G = O as Item & { dry?: boolean; reagents?: Reagents | null };
      if (this.packeditem) {
        user.toChat("<span class='warning'>It is already packed!</span>");
        return true;
      }
      if (!G.dry) {
        user.toChat("<span class='warning'>It has to be dried first!</span>");
        return true;
      }
      user.toChat(`<span class='notice'>You stuff ${e(O.name)} into ${e(this.name)}.</span>`);
      this.smoketime = 400;
      this.packeditem = true;
      this.name = `${O.name}-packed ${this.baseName()}`;
      if (G.reagents) G.reagents.transferTo(this.reagents, G.reagents.total);
      O.qdel();
      return true;
    }
    const lightingText = O.ignitionEffect(this, user);
    if (!lightingText) return super.attackBy(O, user);
    if (this.smoketime > 0) this.light(lightingText);
    else user.toChat("<span class='warning'>There is nothing to smoke!</span>");
    return true;
  }

  override attackSelf(user: Mob) {
    const location = user.getTurf();
    if (this.lit) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} puts out ${e(this.name)}.</span>`, `<span class='notice'>You put out ${e(this.name)}.</span>`);
      this.lit = false;
      this.iconState = this.iconOff;
      this.itemState = this.iconOff;
      SSobj.processing.delete(this);
      return;
    }
    if (this.smoketime > 0) {
      user.toChat(`<span class='notice'>You empty ${e(this.name)} onto ${e(location?.name ?? "the floor")}.</span>`);
      world.spawn("/obj/effect/decal/cleanable/ash", location);
      this.packeditem = false;
      this.smoketime = 0;
      this.reagents.clear();
      this.name = `empty ${this.baseName()}`;
    }
  }
}

/** The sixteen cheap lighter colours, as electronic assemblies have them */
const LIGHTER_COLOURS = ["#545454", "#8D8B8B", "#9497AB", "#E2E2E2", "#CC4242", "#E39751", "#AF9366", "#97670E", "#AA9100", "#CECA2B", "#999875", "#789876", "#44843C", "#5D99BE", "#38559E", "#6F6192"];

/** /obj/item/lighter: the zippo, flicked open in one smooth movement; cheap lighters take a few goes */
export class Lighter extends Item {
  override type = "/obj/item/lighter";
  lit = false;
  fancy = true;
  overlayState: string | null = null;
  overlayList: string[] = ["plain", "dame", "thirteen", "snake"];
  /** greyscale lighters' body colour */
  lighterColor: string | null = null;

  override initialize() {
    super.initialize();
    if (!this.overlayState) this.overlayState = pick(this.overlayList);
    if (this.isType("/obj/item/lighter/greyscale") && !this.lighterColor) this.lighterColor = pick(LIGHTER_COLOURS);
    this.lightColor = this.isType("/obj/item/lighter/slime") ? LIGHT_COLOR_CYAN : LIGHT_COLOR_FIRE;
    this.updateIcon();
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  override cyborgUnequip(_user: Mob) {
    if (!this.lit) return;
    this.setLit(false);
  }

  override updateIconState() {
    this.iconState = `${String(initial(this.type, "iconState") ?? "zippo")}${this.lit ? "-on" : ""}`;
  }

  override buildOverlays(): Overlay[] {
    const overlay: Overlay = { icon: this.icon, state: `lighter_overlay_${this.overlayState}${this.lit ? "-on" : ""}` };
    if (this.lighterColor) overlay.color = this.lighterColor;
    return [overlay];
  }

  override ignitionEffect(A: Atom, user: Mob): string {
    if (!this.isHot()) return "";
    if (this.isType("/obj/item/lighter/greyscale")) return `<span class='notice'>After some fiddling, ${e(user.name)} manages to light ${e(A.name)} with ${e(this.name)}.</span>`;
    return `<span class='rose'>With a single flick of ${pTheir(user)} wrist, ${e(user.name)} smoothly lights ${e(A.name)} with ${e(this.name)}. Damn ${pTheyre(user)} cool.</span>`;
  }

  setLit(newLit: boolean) {
    this.lit = newLit;
    if (this.lit) {
      this.force = 5;
      this.damtype = "fire";
      this.hitsound = "sound/items/welder.ogg";
      this.attackVerb = ["burnt", "singed"];
      this.lightRange = 1;
      SSobj.processing.add(this);
    } else {
      this.hitsound = "swing_hit";
      this.force = 0;
      // human_defense.dm takes care of it
      this.attackVerb = null;
      this.lightRange = 0;
      SSobj.processing.delete(this);
    }
    this.updateIcon();
  }

  override extinguish() {
    this.setLit(false);
  }

  override attackSelf(user: Mob) {
    if (!user.isHolding(this)) return super.attackSelf(user);
    if (!this.lit) {
      this.setLit(true);
      if (this.fancy) {
        user.visibleMessage(`Without even breaking stride, ${e(user.name)} flips open and lights ${e(this.name)} in one smooth movement.`, `<span class='notice'>Without even breaking stride, you flip open and light ${e(this.name)} in one smooth movement.</span>`);
        return undefined;
      }
      let prot = false;
      if (user instanceof Human && user.slots.gloves) {
        const G = user.slots.gloves as Item & { maxHeatProtectionTemperature?: number };
        if (G.maxHeatProtectionTemperature) prot = G.maxHeatProtectionTemperature > 360;
      } else prot = true;
      if (prot || prob(75)) user.visibleMessage(`After a few attempts, ${e(user.name)} manages to light ${e(this.name)}.`, `<span class='notice'>After a few attempts, you manage to light ${e(this.name)}.</span>`);
      else {
        const hitzone = user.activeHand === 1 ? "r_hand" : "l_hand";
        if (user instanceof Living) user.applyDamage(5, "burn", hitzone);
        user.visibleMessage(`<span class='warning'>After a few attempts, ${e(user.name)} manages to light ${e(this.name)} - however, ${pThey(user)} burn${pS(user)} ${pTheir(user)} finger in the process.</span>`, "<span class='warning'>You burn yourself while lighting the lighter!</span>");
        addMoodEvent(user, "burnt_thumb", "burnt_thumb");
      }
      return undefined;
    }
    this.setLit(false);
    if (this.fancy) user.visibleMessage(`You hear a quiet click, as ${e(user.name)} shuts off ${e(this.name)} without even looking at what ${pTheyre(user)} doing. Wow.`, `<span class='notice'>You quietly shut off ${e(this.name)} without even looking at what you're doing. Wow.</span>`);
    else user.visibleMessage(`${e(user.name)} quietly shuts off ${e(this.name)}.`, `<span class='notice'>You quietly shut off ${e(this.name)}.</span>`);
    return undefined;
  }

  override attack(M: Mob, user: Mob): unknown {
    if (this.lit && M instanceof Living && M.igniteMob()) log(LogCategory.Attack, `${user.userkey} set ${M.userkey ?? M.name} on fire with ${this.name}`);
    const cig = helpLightCig(M);
    if (this.lit && cig && user.intent === Intent.Help) {
      if (cig.lit) user.toChat(`<span class='warning'>The ${e(cig.name)} is already lit!</span>`);
      if (M === user) cig.attackBy(this, user);
      else if (this.fancy) cig.light(`<span class='rose'>${e(user.name)} whips the ${e(this.name)} out and holds it for ${e(M.name)}. ${pTheir(user, true)} arm is as steady as the unflickering flame ${pThey(user)} light${pS(user)} ${e(cig.name)} with.</span>`);
      else cig.light(`<span class='notice'>${e(user.name)} holds the ${e(this.name)} out for ${e(M.name)}, and lights ${pTheir(M)} ${e(cig.name)}.</span>`);
      return undefined;
    }
    return super.attack(M, user);
  }

  process() {
    openFlame(this);
  }

  override isHot(): number {
    return this.lit ? this.heat : 0;
  }
}

/** /obj/item/rollingpaper: rolls a dried plant into a rollie with its reagents */
export class RollingPaper extends Item {
  override type = "/obj/item/rollingpaper";
  override afterAttack(target: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(target, user, proximity, params);
    if (!proximity || !target.isType("/obj/item/reagent_containers/food/snacks/grown")) return;
    const O = target as Item & { dry?: boolean; reagents: Reagents };
    if (!O.dry) {
      user.toChat("<span class='warning'>You need to dry this first!</span>");
      return;
    }
    const R = world.spawn<Cigarette>("/obj/item/clothing/mask/cigarette/rollie", user.loc);
    R.chemVolume = O.reagents.total;
    O.reagents.transferTo(R.reagents, R.chemVolume);
    O.qdel();
    this.qdel();
    user.putInActiveHand(R);
    user.toChat(`<span class='notice'>You roll the ${e(target.name)} into a rolling paper.</span>`);
    R.desc = `Dried ${target.name} rolled up in a thin piece of paper.`;
  }
}

registerType("/obj/item/match", Match);
registerType("/obj/item/clothing/mask/cigarette", Cigarette);
registerType("/obj/item/clothing/mask/cigarette/rollie", Rollie);
registerType("/obj/item/cigbutt/roach", Roach);
registerType("/obj/item/clothing/mask/cigarette/pipe", SmokingPipe);
registerType("/obj/item/lighter", Lighter);
registerType("/obj/item/rollingpaper", RollingPaper);

// The cult's buildings. Ported from modules/antagonists/cult/cult_structures.dm, the cult airlocks in
// airlock_types.dm, the runed girder in girders.dm, runed metal from sheet_types.dm and the engraved floor
// from reinf_floor.dm. Altars, forges and archives hand out gear; pylons heal the faithful and spread the
// engraved floor. Cult airlocks only let cultists, shades and constructs through.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Airlock } from "../machinery/doors";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer, INVISIBILITY_OBSERVER } from "../mobs/observer";
import { Structure, Girder } from "../objects/structures";
import { Stack } from "../items/items";
import { Floor } from "../turfs/turfs";
import { beam } from "../effects/beam";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, timeText } from "../util";
import { isCultist } from "./cult";
import { Construct, Shade } from "./constructs";

const e = escapeHtml;

export class CultAirlock extends Airlock {
  override type = "/obj/machinery/door/airlock/cult";
  friendly = false;
  /** Concealed by Conceal Presence: it looks like a maintenance door and makes no fuss */
  stealthy = false;
  openingOverlayType = "/obj/effect/temp_visual/cult/door";
  private shownIcon = "";
  private shownOverlays = "";
  private shownName = "";
  private shownDesc: string | null = null;
  override initialize() {
    super.initialize();
    this.aiControlDisabled = 1;
    const t = this.getTurf();
    if (t) world.spawn(this.openingOverlayType, t);
  }
  override hasPower() {
    return true;
  }
  override isElectrified() {
    return false;
  }
  override empAct() {}
  override allowed(user: Mob | null) {
    if (!this.density) return true;
    if (user && (this.friendly || isCultist(user) || user instanceof Shade || user instanceof Construct)) {
      if (!this.stealthy) world.spawn(this.openingOverlayType, this.getTurf()!);
      return true;
    }
    if (!this.stealthy && user instanceof Living) {
      world.spawn("/obj/effect/temp_visual/cult/sac", this.getTurf()!);
      user.client?.sendSound({ file: pick(["sound/hallucinations/turn_around1.ogg", "sound/hallucinations/turn_around2.ogg"]), volume: 50 });
      user.paralyze(40);
      // Thrown five tiles straight away from the door
      const dx = Math.sign(user.x - this.x);
      const dy = Math.sign(user.y - this.y);
      const dest = world.turfAt(user.x + dx * 5, user.y + dy * 5, user.z) ?? user.getTurf();
      if (dest) user.throwAt(dest, 5, 1, this);
    }
    return false;
  }
  conceal() {
    if (this.stealthy) return;
    this.shownIcon = this.icon;
    this.shownOverlays = this.overlaysFile;
    this.shownName = this.name;
    this.shownDesc = this.desc;
    this.icon = "icons/obj/doors/airlocks/station/maintenance.dmi";
    this.overlaysFile = "icons/obj/doors/airlocks/station/overlays";
    this.name = "airlock";
    this.desc = "It opens and closes.";
    this.stealthy = true;
    this.updateIcon();
  }
  reveal() {
    if (!this.stealthy) return;
    this.icon = this.shownIcon;
    this.overlaysFile = this.shownOverlays;
    this.name = this.shownName;
    this.desc = this.shownDesc;
    this.stealthy = false;
    this.updateIcon();
  }
}
registerType("/obj/machinery/door/airlock/cult", CultAirlock);

// ---- the structures ----
interface Offering { id: string; name: string; paths: string[] }
export class CultStructure extends Structure {
  override type = "/obj/structure/destructible/cult";
  override density = true;
  override anchored = true;
  cooldownUntil = 0;
  breakSound = "sound/hallucinations/veryfar_noise.ogg";
  breakMessage = "";
  /** Builders repair us (attack_animal) */
  cultRepairable = true;
  /** The altar, forge and archives each offer three things */
  offerings: Offering[] = [];
  offerPrompt = "";
  offerMessage = (_choice: string) => "";
  refusal = "";
  private shownLight = 0;
  private hidden = false;
  conceal() {
    if (this.hidden) return;
    this.hidden = true;
    this.density = false;
    this.visibleMessage(`<span class='danger'>${e(this.name)} fades away.</span>`);
    this.invisibility = INVISIBILITY_OBSERVER;
    this.alpha = 100;
    this.shownLight = this.lightRange;
    this.lightRange = 0;
  }
  reveal() {
    if (!this.hidden) return;
    this.hidden = false;
    this.density = true;
    this.invisibility = 0;
    this.visibleMessage(`<span class='danger'>${e(this.name)} suddenly appears!</span>`);
    this.alpha = 255;
    this.lightRange = this.shownLight;
  }
  get concealed() {
    return this.hidden;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>${e(this.name)} is ${this.anchored ? "" : "not "}secured to the floor.</span>`);
    if (isCultist(user) || user instanceof Observer) {
      out.push(`<span class='cult'>It is at <b>${Math.round((this.objIntegrity * 100) / this.maxIntegrity)}%</b> stability.</span>`);
      if (this.cooldownUntil > Date.now()) out.push(`<span class='cult italic'>The magic in ${e(this.name)} is too weak, it will be ready to use again in ${timeText(this.cooldownUntil - Date.now())}.</span>`);
    }
    return out;
  }
  /** An Artificer's touch */
  cultRepair(by: Living) {
    if (this.objIntegrity >= this.maxIntegrity) return by.toChat(`<span class='cult'>You cannot repair ${e(this.name)}, as it's undamaged!</span>`);
    by.changeNextMove(8);
    this.repairDamage(5);
    beam(this, by, "sendbeam", "icons/effects/beam.dmi", 4);
    by.visibleMessage(`<span class='danger'>${e(by.name)} repairs <b>${e(this.name)}</b>.</span>`, `<span class='cult'>You repair <b>${e(this.name)}</b>, leaving it at <b>${Math.round((this.objIntegrity * 100) / this.maxIntegrity)}%</b> stability.</span>`);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.isType("/obj/item/melee/cultblade/dagger") && isCultist(user)) {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "" : "un"}secure ${e(this.name)} ${this.anchored ? "to" : "from"} the floor.</span>`);
      const base = this.iconState.replace(/_off$/, "");
      this.iconState = this.anchored ? base : `${base}_off`;
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override objDestruction(damageType: string) {
    if (this.breakMessage) this.visibleMessage(this.breakMessage);
    this.playSound(this.breakSound, 50, true);
    const t = this.getTurf();
    if (t) world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: 1 });
    super.objDestruction(damageType);
  }
  override attackHand(user: Mob) {
    if (!this.offerings.length) return super.attackHand(user);
    if (!isCultist(user)) {
      user.toChat(`<span class='warning'>${this.refusal}</span>`);
      return true;
    }
    if (!this.anchored) {
      user.toChat(`<span class='cult italic'>You need to anchor ${e(this.name)} to the floor with your dagger first.</span>`);
      return true;
    }
    if (this.cooldownUntil > Date.now()) {
      user.toChat(`<span class='cult italic'>The magic in ${e(this.name)} is weak, it will be ready to use again in ${timeText(this.cooldownUntil - Date.now())}.</span>`);
      return true;
    }
    user.client?.openWindow({ id: `picker:cultstruct${this.id}`, kind: "picker", title: this.offerPrompt, width: 300, height: 220, data: { ui: "cultstructure", action: "make", arg: "choice", extra: { s: this.id }, options: this.offerings.map((o) => ({ id: o.id, name: o.name })) } });
    return true;
  }
  make(user: Mob, choice: string) {
    const o = this.offerings.find((x) => x.id === choice);
    const t = this.getTurf();
    if (!o || !t || this.destroyed || !this.anchored || !user.adjacent(this) || (user instanceof Living && user.incapacitated()) || !isCultist(user) || this.cooldownUntil > Date.now()) return;
    this.cooldownUntil = Date.now() + 240_000;
    for (const p of o.paths) world.spawn(p, t);
    user.toChat(`<span class='cult italic'>${this.offerMessage(o.name)}</span>`);
    log(LogCategory.Game, `${user.ckey} took a ${o.name} from the ${this.name}`);
  }
}

export class CultAltar extends CultStructure {
  override type = "/obj/structure/destructible/cult/talisman";
  override breakMessage = "<span class='warning'>The altar shatters, leaving only the wailing of the damned!</span>";
  override offerings = [
    { id: "whetstone", name: "Eldritch Whetstone", paths: ["/obj/item/sharpener/cult"] },
    { id: "shell", name: "Construct Shell", paths: ["/obj/structure/constructshell"] },
    { id: "unholy", name: "Flask of Unholy Water", paths: ["/obj/item/reagent_containers/glass/beaker/unholywater"] },
  ];
  override offerPrompt = "You study the schematics etched into the altar...";
  override offerMessage = (c: string) => `You kneel before the altar and your faith is rewarded with the ${c}!`;
  override refusal = "You're pretty sure you know exactly what this is used for and you can't seem to touch it.";
}
export class CultForge extends CultStructure {
  override type = "/obj/structure/destructible/cult/forge";
  override breakMessage = "<span class='warning'>The force breaks apart into shards with a howling scream!</span>";
  override offerings = [
    { id: "shielded", name: "Shielded Robe", paths: ["/obj/item/clothing/suit/hooded/cultrobes/cult_shield"] },
    { id: "berserker", name: "Flagellant's Robe", paths: ["/obj/item/clothing/suit/hooded/cultrobes/berserker"] },
    { id: "mirror", name: "Mirror Shield", paths: ["/obj/item/shield/mirror"] },
  ];
  override offerPrompt = "You study the schematics etched into the forge...";
  override offerMessage = (c: string) => `You work the forge as dark knowledge guides your hands, creating the ${c}!`;
  override refusal = "The heat radiating from the forge pushes you back.";
}
export class CultArchives extends CultStructure {
  override type = "/obj/structure/destructible/cult/tome";
  override breakMessage = "<span class='warning'>The books and tomes of the archives burn into ash as the desk shatters!</span>";
  override offerings = [
    { id: "blindfold", name: "Zealot's Blindfold", paths: ["/obj/item/clothing/glasses/hud/health/night/cultblind"] },
    { id: "curse", name: "Shuttle Curse", paths: ["/obj/item/shuttle_curse"] },
    { id: "veilwalker", name: "Veil Walker Set", paths: ["/obj/item/cult_shift", "/obj/item/flashlight/flare/culttorch"] },
  ];
  override offerPrompt = "You flip through the black pages of the archives...";
  override offerMessage = (c: string) => `You summon the ${c} from the archives!`;
  override refusal = "These books won't open and it hurts to even try and read the covers.";
}

/** Pylons heal the faithful within five tiles and slowly engrave the floor around them */
export class Pylon extends CultStructure {
  override type = "/obj/structure/destructible/cult/pylon";
  override breakSound = "sound/effects/glassbr2.ogg";
  override breakMessage = "<span class='warning'>The blood-red crystal falls to the floor and shatters!</span>";
  healDelay = 25;
  corruptDelay = 50;
  nextCorrupt = 0;
  override initialize() {
    super.initialize();
    this.pulse();
  }
  pulse() {
    if (this.destroyed) return;
    this.addTimer(() => this.pulse(), this.healDelay);
    if (!this.anchored || this.concealed) return;
    this.heal();
    if (Date.now() >= this.nextCorrupt) this.corrupt();
  }
  heal() {
    const t = this.getTurf();
    if (!t) return;
    for (const n of world.turfsInRange(t, 5)) {
      for (const l of n.contents) {
        if (!(l instanceof Living) || !(isCultist(l) || l instanceof Shade || l instanceof Construct)) continue;
        if (l.health !== l.maxHealth) {
          world.spawn("/obj/effect/temp_visual/heal", t, { color: "#960000" });
          if (l instanceof Human) {
            l.adjustBruteLoss(-1, false);
            l.adjustFireLoss(-1, false);
            l.updateHealth();
          }
          if ((l instanceof Shade || l instanceof Construct) && l.health < l.maxHealth) l.adjustBruteLoss(-3);
        }
        if (l instanceof Human && l.bloodVolume < 560) l.bloodVolume += 1;
      }
    }
  }
  corrupt() {
    const t = this.getTurf();
    if (!t) return;
    const valid: Turf[] = [];
    const cult: Turf[] = [];
    for (const n of world.turfsInRange(t, 5)) {
      if ((n.x - t.x) ** 2 + (n.y - t.y) ** 2 > 5.5 * 5.5 || !world.inView(t, n, 5)) continue;
      if (n.isType("/turf/open/floor/engine/cult")) {
        cult.push(n);
        continue;
      }
      if (n.isType("/turf/closed") || n.isType("/turf/open/space") || n.isType("/turf/open/lava") || n.isType("/turf/open/chasm") || !n.isType("/turf/open")) continue;
      valid.push(n);
    }
    this.nextCorrupt = Date.now() + this.corruptDelay * 100;
    if (valid.length) pick(valid).changeTurf("/turf/open/floor/engine/cult");
    else if (cult.length) world.spawn("/obj/effect/temp_visual/cult/turf/floor", pick(cult));
    // In space or something: nothing to engrave, so try again later
    else this.nextCorrupt += this.corruptDelay * 100;
  }
}

registerUI("cultstructure", (p, action, params) => {
  const s = world.get(Number(params.s));
  if (action === "make" && s instanceof CultStructure && p.mob) s.make(p.mob, String(params.choice));
});

// ---- runed metal ----
export class RunedMetal extends Stack {
  override type = "/obj/item/stack/sheet/runed_metal";
  override recipes = [
    { title: "runed door", result: "/obj/machinery/door/airlock/cult", cost: 1, time: 50, oneInTurf: true, onFloor: true },
    { title: "runed girder", result: "/obj/structure/girder/cult", cost: 1, time: 50, oneInTurf: true, onFloor: true },
    { title: "pylon", result: "/obj/structure/destructible/cult/pylon", cost: 4, time: 40, oneInTurf: true, onFloor: true },
    { title: "forge", result: "/obj/structure/destructible/cult/forge", cost: 3, time: 40, oneInTurf: true, onFloor: true },
    { title: "archives", result: "/obj/structure/destructible/cult/tome", cost: 3, time: 40, oneInTurf: true, onFloor: true },
    { title: "altar", result: "/obj/structure/destructible/cult/talisman", cost: 3, time: 40, oneInTurf: true, onFloor: true },
  ];
  /** The veil has to be thin: station or mining levels, outside of places blobs can't go either */
  veilWeak(user: Mob) {
    const t = user.getTurf();
    if (!t) return false;
    const lvl = world.level(t.z);
    const levelOk = t.z === world.stationZ || lvl?.trait === "mining" || lvl?.trait === "lavaland";
    return levelOk && (t.area as { blobAllowed?: boolean }).blobAllowed !== false;
  }
  override attackSelf(user: Mob) {
    if (!isCultist(user)) return user.toChat("<span class='warning'>Only one with forbidden knowledge could hope to work this metal...</span>");
    if (!this.veilWeak(user)) return user.toChat("<span class='warning'>The veil is not weak enough here.</span>");
    super.attackSelf(user);
  }
  override async build(user: Mob, index: number) {
    if (!isCultist(user) || !this.veilWeak(user)) return;
    return super.build(user, index);
  }
}

// ---- the runed girder ----
export class CultGirder extends Girder {
  override type = "/obj/structure/girder/cult";
  override async wrenchAct() {
    return false;
  }
  override async attackBy(item: Item, user: Mob) {
    const t = this.getTurf();
    if (!t) return true;
    if (item.isType("/obj/item/melee/cultblade/dagger") && isCultist(user)) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} strikes ${e(this.name)} with ${e(item.name)}!</span>`, `<span class='notice'>You demolish ${e(this.name)}.</span>`);
      world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: 1 });
      this.qdel();
      return true;
    }
    if (item.toolBehaviour === "welder") {
      user.toChat("<span class='notice'>You start slicing apart the girder...</span>");
      if (await item.useTool(this, user, 40, 50)) {
        user.toChat("<span class='notice'>You slice apart the girder.</span>");
        world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: 1 });
        this.qdel();
      }
      return true;
    }
    if (item.isType("/obj/item/pickaxe/drill/jackhammer")) {
      user.toChat("<span class='notice'>Your jackhammer smashes through the girder!</span>");
      world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: 2 });
      this.qdel();
      return true;
    }
    if (item instanceof RunedMetal) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} begins laying runed metal on ${e(this.name)}...</span>`, "<span class='notice'>You begin constructing a runed wall...</span>");
      if (!(await user.doAfter(50, this)) || item.amount < 1 || this.destroyed) return true;
      user.visibleMessage(`<span class='notice'>${e(user.name)} plates ${e(this.name)} with runed metal.</span>`, "<span class='notice'>You construct a runed wall.</span>");
      item.use(1);
      this.qdel();
      t.changeTurf("/turf/closed/wall/mineral/cult");
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- the engraved floor: plating underneath, the cult's markings drawn over it ----
export class CultFloor extends Floor {
  override type = "/turf/open/floor/engine/cult";
  override floorTile = null;
  /** Conceal Presence hides the markings */
  markingsHidden = false;
  override initialize() {
    super.initialize();
    world.spawn("/obj/effect/temp_visual/cult/turf/floor", this);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (!this.markingsHidden) o.push({ icon: "icons/turf/floors", state: "cult", layer: 0.2 });
    return o;
  }
  conceal() {
    this.markingsHidden = true;
    this.updateIcon();
  }
  reveal() {
    this.markingsHidden = false;
    this.updateIcon();
  }
}

registerType("/obj/structure/destructible/cult", CultStructure);
registerType("/obj/structure/destructible/cult/talisman", CultAltar);
registerType("/obj/structure/destructible/cult/forge", CultForge);
registerType("/obj/structure/destructible/cult/tome", CultArchives);
registerType("/obj/structure/destructible/cult/pylon", Pylon);
registerType("/obj/item/stack/sheet/runed_metal", RunedMetal);
registerType("/obj/structure/girder/cult", CultGirder);
registerType("/turf/open/floor/engine/cult", CultFloor);

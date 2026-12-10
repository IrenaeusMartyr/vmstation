// Floors with their own behaviour: light floors you can cycle through colours (and their wired glass and light
// tiles), grass and snow you can dig up with a shovel, foamed plating you tile over or smash, and the plasma
// "lava" on the snowdin away mission you can scoop. From turfs/simulated/floor/light_floor.dm, fancy_floor.dm,
// plating.dm, items/stacks/tiles/light.dm, stacks/sheets/light.dm and mission_code/snowdin.dm.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Floor, Plating, Lava } from "./turfs";
import { Stack } from "../items/items";
import { MovementType, type Movable } from "../../engine/movable";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { type Bodypart, BODYPART_ORGANIC, BODYPART_ROBOTIC } from "../mobs/bodyparts";
import { Obj, FREEZE_PROOF } from "../../engine/obj";
import { pick, prob, rand, pTheir } from "../util";
import type { Rcd } from "../items/rcd";
import { RcdMode, type RcdVals } from "../rcd_defines";

const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

export class LightFloor extends Floor {
  override type = "/turf/open/floor/light";
  on = true;
  /** 0 fine, 1 flickering, 2 breaking, 3 broken */
  state = 0;
  coloredlights = ["g", "r", "y", "b", "p", "w", "s", "o", "g"];
  currentcolor = 1;
  canModifyColour = true;
  override initialize() {
    super.initialize();
    const cycle = this.isType("/turf/open/floor/light/colour_cycle");
    if (cycle) {
      this.canModifyColour = false;
      this.coloredlights = [this.type.endsWith("dancefloor_a") ? "dancefloor_A" : this.type.endsWith("dancefloor_b") ? "dancefloor_B" : "cycle_all"];
    }
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push("<span class='notice'>There's a <b>small crack</b> on the edge of it.</span>");
    return l;
  }
  override updateIconState() {
    if (this.broken) {
      this.iconState = "light_broken";
      this.lightRange = 0;
      return;
    }
    if (!this.on || this.state === 3) {
      this.iconState = "light_off";
      this.lightRange = 0;
      return;
    }
    this.iconState = this.state === 0 ? `light_on-${this.coloredlights[this.currentcolor - 1] ?? "g"}` : this.state === 1 ? `light_on_flicker${pick(["1", "2", "3", "4"])}` : "light_on_broken";
    this.lightRange = 1;
  }
  /** cycle the colours, then off, then back on */
  override attackHand(user: Mob) {
    if (!this.canModifyColour) return false;
    if (!this.on) {
      this.on = true;
      this.currentcolor = 1;
      this.updateIcon();
      return true;
    }
    this.currentcolor++;
    if (this.currentcolor > this.coloredlights.length) this.on = false;
    this.updateIcon();
    void user;
    return true;
  }
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/light/bulb")) {
      // fixing it by bashing it with a light bulb, fun eh?
      if (this.state && user.unequip(item, true)) {
        item.qdel();
        this.state = 0;
        this.updateIcon();
        user.toChat("<span class='notice'>You replace the light bulb.</span>");
      } else user.toChat("<span class='notice'>The light bulb seems fine, no need to replace it.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** The light tile: comes in some condition, and a crowbar takes it back apart */
export class LightTile extends Stack {
  override type = "/obj/item/stack/tile/light";
  lightState = 0;
  override initialize() {
    super.initialize();
    this.lightState = prob(5) ? 3 : prob(5) ? 2 : prob(10) ? 1 : 0;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("crowbar")) {
      world.spawn("/obj/item/stack/sheet/metal", user.getTurf());
      world.spawn("/obj/item/stack/light_w", user.getTurf());
      this.use(1);
      return true;
    }
    return super.attackBy(item, user);
  }
}
/** Wired glass: add metal for a light tile, cut the wires back out */
export class WiredGlass extends Stack {
  override type = "/obj/item/stack/light_w";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Stack && item.isType("/obj/item/stack/sheet/metal")) {
      if (!item.use(1)) return user.toChat("<span class='warning'>You need one metal sheet to finish the light tile!</span>"), true;
      world.spawn("/obj/item/stack/tile/light", user.getTurf());
      user.toChat("<span class='notice'>You make a light tile.</span>");
      this.use(1);
      return true;
    }
    if (item.isTool("wirecutter")) {
      world.spawn("/obj/item/stack/cable_coil", user.getTurf(), { amount: 5 });
      world.spawn("/obj/item/stack/sheet/glass", user.getTurf());
      this.use(1);
      return true;
    }
    return super.attackBy(item, user);
  }
}
/** glass sheet + five cable: wired glass (sheets/glass.dm) */
world.events.on("itemUsedOn", (item: Item, user: Mob, target: unknown, out: { handled: boolean }) => {
  if (!(item instanceof Stack) || !item.isType("/obj/item/stack/cable_coil") || !(target instanceof Stack) || target.type !== "/obj/item/stack/sheet/glass") return;
  out.handled = true;
  if (item.amount < 5) return user.toChat("<span class='warning'>You need five lengths of coil for this!</span>");
  item.use(5);
  user.toChat("<span class='notice'>You attach wire to the glass.</span>");
  world.spawn("/obj/item/stack/light_w", user.getTurf());
  target.use(1);
});

/** Grass and snow: a shovel digs it up */
export class GrassFloor extends Floor {
  override type = "/turf/open/floor/grass";
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("shovel")) {
      const ore = pathOf(initial(this.type, "oreType")) ?? "/obj/item/stack/ore/glass";
      world.spawn(ore, this, { amount: 2 });
      const verb = String(initial(this.type, "turfverb") ?? "uproot");
      user.visibleMessage(`${e(user.name)} digs up ${e(this.name)}.`, `<span class='notice'>You ${verb} ${e(this.name)}.</span>`);
      this.playSound("sound/effects/shovel_dig.ogg", 50, true);
      this.changeTurf("/turf/open/floor/plating");
      return true;
    }
    // snow won't take a new tile
    if (this.isType("/turf/open/floor/grass/snow") && item.isType("/obj/item/stack/tile")) return true;
    return super.attackBy(item, user);
  }
}

/** Foamed plating: tile over it, or try to smash through it */
export class FoamPlating extends Plating {
  override type = "/turf/open/floor/plating/foam";
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (rcd.mode === RcdMode.FloorWall) return { mode: RcdMode.FloorWall, delay: 0, cost: 1 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RcdMode.FloorWall) return false;
    user.toChat("<span class='notice'>You build a floor.</span>");
    this.changeTurf("/turf/open/floor/plating");
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Stack && item.isType("/obj/item/stack/tile/plasteel")) {
      if (item.use(1)) {
        this.locate("/obj/structure/lattice")?.qdel();
        user.toChat("<span class='notice'>You reinforce the foamed plating with tiling.</span>");
        this.playSound("sound/weapons/genhit.ogg", 50, true);
        this.changeTurf("/turf/open/floor/plating");
      }
      return true;
    }
    // The foam muffles the blow
    this.playSound("sound/weapons/tap.ogg", 100, true);
    user.changeNextMove(8);
    user.doAttackAnimation(this);
    if (prob(item.force * 20 - 25)) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} smashes through ${e(this.name)}!</span>`, `<span class='danger'>You smash through ${e(this.name)} with ${e(item.name)}!</span>`);
      this.scrapeAway();
    } else user.toChat(`<span class='danger'>You hit ${e(this.name)}, to no effect!</span>`);
    return true;
  }
  /** Jet fuel can't melt (or break) steel foam */
  override breakTile() {}
  override burnTile() {}
  /** ex_act(): the floor's explosion, then whatever turf is left on the tile loses its top layer */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    const { x, y, z } = this;
    super.exAct(severity, target);
    world.turfAt(x, y, z)?.scrapeAway();
  }
}

/** snowdin.dm's liquid plasma: scoop some up, but don't get in. It freezes, soaks you in fuel and melts the flesh off
 * your limbs; a body with nothing organic or robotic left becomes a plasmaman */
export class PlasmaLava extends Lava {
  override type = "/turf/open/lava/plasma";
  override burnStuff(AM: Movable | null = null): boolean {
    let burning = false;
    if (this.isSafe()) return false;
    for (const thing of AM ? [AM] : [...this.contents]) {
      if (thing instanceof Obj) continue;
      if (!(thing instanceof Living)) continue;
      burning = true;
      const L = thing;
      // YOU'RE FLYING OVER IT
      if (L.movementType & MovementType.Flying) continue;
      if (L.weatherImmunities.includes("snow")) continue;
      const buckleCheck = L.buckledTo;
      if (buckleCheck instanceof Obj) {
        if (buckleCheck.resistanceFlags & FREEZE_PROOF) continue;
      } else if (buckleCheck instanceof Living && buckleCheck.weatherImmunities.includes("snow")) continue;
      L.adjustFireLoss(2);
      if (L.destroyed) continue;
      // dipping into a stream of plasma would probably make you more flammable than usual
      L.adjustFireStacks(20);
      // its cold, man
      L.adjustBodytemperature(-rand(50, 65));
      if (!(L instanceof Human)) continue;
      const PP = L;
      // ignore plasmamen/robotic species
      if (["plasmaman", "android", "synth"].includes(PP.speciesId)) continue;
      // the organic parts to be turned into plasma limbs, and the robotic ones that keep them from becoming a plasmaman
      const plasmaParts: Bodypart[] = [];
      const roboParts: Bodypart[] = [];
      for (const NN of PP.bodyparts) {
        if (NN.status === BODYPART_ORGANIC && NN.speciesId !== "plasmaman") plasmaParts.push(NN);
        if (NN.status === BODYPART_ROBOTIC) roboParts.push(NN);
      }
      if (!prob(35)) continue;
      PP.adjustToxLoss(15);
      PP.adjustFireLoss(25);
      if (plasmaParts.length) {
        const NB = pick(plasmaParts);
        PP.emote("scream");
        NB.speciesId = "plasmaman";
        NB.noUpdate = true;
        // change_bodypart_status() with no status: the limb is left neither organic nor robotic
        NB.changeBodypartStatus(0);
        PP.visibleMessage(`<span class='warning'>${e(L.name)} screams in pain as ${pTheir(L)} ${e(NB.name)} melts down to the bone!</span>`, `<span class='userdanger'>You scream out in pain as your ${e(NB.name)} melts down to the bone, leaving an eerie plasma-like glow where flesh used to be!</span>`);
      }
      // a person with no potential organic limbs left AND no robotic limbs, time to turn them into a plasmaman
      if (!plasmaParts.length && !roboParts.length) {
        PP.igniteMob();
        PP.setSpecies("plasmaman");
        PP.visibleMessage(`<span class='warning'>${e(L.name)} bursts into a brilliant purple flame as ${pTheir(L)} entire body is that of a skeleton!</span>`, "<span class='userdanger'>Your senses numb as all of your remaining flesh is turned into a purple slurry, sloshing off your body and leaving only your bones to show in a vibrant purple!</span>");
      }
    }
    return burning;
  }
  override attackBy(item: Item, user: Mob) {
    const c = item as Item & { reagents?: { total: number; maxVolume: number; add(p: string, n: number): number } };
    if (!item.isType("/obj/item/reagent_containers/glass") || !c.reagents) return false;
    if (c.reagents.total >= c.reagents.maxVolume) return user.toChat(`<span class='danger'>${e(item.name)} is full.</span>`), true;
    c.reagents.add("/datum/reagent/toxin/plasma", rand(5, 10));
    user.visibleMessage(`${e(user.name)} scoops some plasma from the ${e(this.name)} with ${e(item.name)}.`, `<span class='notice'>You scoop out some plasma from the ${e(this.name)} using ${e(item.name)}.</span>`);
    return true;
  }
}

registerType("/turf/open/floor/light", LightFloor);
registerType("/obj/item/stack/tile/light", LightTile);
registerType("/obj/item/stack/light_w", WiredGlass);
registerType("/turf/open/floor/grass", GrassFloor);
registerType("/turf/open/floor/plating/foam", FoamPlating);
registerType("/turf/open/lava/plasma", PlasmaLava);

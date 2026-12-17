// The hydroponics tray and soil plots, from modules/hydroponics/hydroponics.dm.
// Every 20 seconds (cycledelay) a planted tray ages its plant: nutrients and water drain, light matters (mushrooms
// need little), weeds and pests creep in, toxins hurt, old plants wither, and a plant past its production time
// becomes ready to harvest (with a chance to mutate, depending on the last nutrient used). What gets poured in
// is applied by applyChemicals(). Trays can be linked with irrigation hoses so a big pour reaches all of them.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { FIRE_PROOF } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { Machinery, NO_POWER_USE } from "../machinery/machinery";
import { partRating, componentParts } from "../machinery/construction";
import { ReagentContainer, Snack, Syringe, Spray } from "../reagents/containers";
import { Reagents } from "../reagents/holder";
import { Silicon } from "../mobs/silicon";
import { getLumcount } from "../lighting";
import { Seed } from "./seeds";
import { messageAdminsHtml } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const CARDINALS = [1, 2, 4, 8];
/** world.time in deciseconds */
const now = () => Date.now() / 100;

export class HydroTray extends Machinery {
  override type = "/obj/machinery/hydroponics";
  waterlevel = 100;
  maxwater = 100;
  nutrilevel = 10;
  maxnutri = 10;
  pestlevel = 0;
  weedlevel = 0;
  /** Nutriment's effect on yield */
  yieldmod = 1;
  /** Nutriment's effect on mutations */
  mutmod = 1;
  toxic = 0;
  age = 0;
  dead = 0;
  plantHealth = 0;
  lastproduce = 0;
  lastcycle = 0;
  cycledelay = 200;
  harvest = 0;
  myseed: Seed | null = null;
  rating = 1;
  unwrenchable = 1;
  recentBeeVisit = false;
  usingIrrigation = false;
  selfSufficiencyReq = 20;
  selfSufficiencyProgress = 0;
  selfSustaining = false;

  override initialize() {
    super.initialize();
    this.lastcycle = now();
    if (this.isType("/obj/machinery/hydroponics/constructable")) this.refreshParts();
  }
  /** constructable/RefreshParts(): matter bins give capacity, the manipulator gives efficiency */
  refreshParts() {
    if (!this.isType("/obj/machinery/hydroponics/constructable")) return;
    const cap = partRating(this, "/obj/item/stock_parts/matter_bin");
    for (const m of componentParts(this)) if (m.isType("/obj/item/stock_parts/manipulator")) this.rating = Number(initial(m.type, "rating")) || 1;
    this.maxwater = cap * 50;
    this.maxnutri = cap * 5;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.isType("/obj/machinery/hydroponics/constructable") && (user.adjacent(this) || user.isType("/mob/dead/observer"))) l.push(`<span class='notice'>The status display reads: Tray efficiency at <b>${this.rating * 100}%</b>.</span>`);
    const s = this.myseed;
    if (s) {
      l.push(`<span class='info'>It has <span class='name'>${e(s.plantname)}</span> planted.</span>`);
      if (this.dead) l.push("<span class='warning'>It's dead!</span>");
      else if (this.harvest) l.push("<span class='info'>It's ready to harvest.</span>");
      else if (this.plantHealth <= s.endurance / 2) l.push("<span class='warning'>It looks unhealthy.</span>");
    } else l.push("<span class='info'>It's empty.</span>");
    if (!this.selfSustaining) {
      l.push(`<span class='info'>Water: ${this.waterlevel}/${this.maxwater}.</span><br><span class='info'>Nutrient: ${this.nutrilevel}/${this.maxnutri}.</span>`);
      if (this.selfSufficiencyProgress > 0) l.push(`<span class='info'>Treatment for self-sustenance are ${Math.round((this.selfSufficiencyProgress * 100) / this.selfSufficiencyReq)}% complete.</span>`);
    } else l.push("<span class='info'>It doesn't require any water or nutrients.</span>");
    if (this.weedlevel >= 5) l.push("<span class='warning'>It's filled with weeds!</span>");
    if (this.pestlevel >= 5) l.push("<span class='warning'>It's filled with tiny worms!</span>");
    return l;
  }

  /** FindConnected(): every tray joined to this one by irrigation hoses */
  findConnected(): HydroTray[] {
    const connected: HydroTray[] = [];
    const processing: HydroTray[] = [this];
    while (processing.length) {
      const a = processing[0];
      for (const d of CARDINALS) {
        const h = a.getTurf()?.getStep(d)?.contents.find((c): c is HydroTray => c instanceof HydroTray);
        if (h && h.usingIrrigation && h.density && !connected.includes(h) && !processing.includes(h)) processing.push(h);
      }
      processing.shift();
      connected.push(a);
    }
    return connected;
  }

  /** bullet_act(): the somatoray mutates or boosts the plant */
  /** bullet_act(): works with the Somatoray to modify plant variables */
  override bulletAct(proj: Projectile, defZone: string | null = null): BulletAct | false {
    if (!this.myseed) return super.bulletAct(proj, defZone);
    if (proj.isType("/obj/item/projectile/energy/floramut")) {
      this.mutate();
      return false;
    }
    if (proj.isType("/obj/item/projectile/energy/florayield")) return this.myseed.bulletAct(proj, defZone);
    return super.bulletAct(proj, defZone);
  }

  override process(seconds: number) {
    super.process(seconds);
    let needsUpdate = false;
    const s0 = this.myseed;
    if (s0 && s0.loc !== this) s0.forceMove(this);
    if (this.selfSustaining) {
      this.adjustNutri(1);
      this.adjustWater(rand(3, 5));
      this.adjustWeeds(-2);
      this.adjustPests(-2);
      this.adjustToxic(-2);
    }
    if (now() > this.lastcycle + this.cycledelay) {
      this.lastcycle = now();
      const s = this.myseed;
      if (s && !this.dead) {
        this.age++;
        if (this.age < s.maturation) this.lastproduce = this.age;
        needsUpdate = true;
        // Nutrients
        if (prob(50)) this.adjustNutri(-1 / this.rating);
        if (this.nutrilevel <= 0 && !s.getGene("/datum/plant_gene/trait/plant_type/weed_hardy")) this.adjustHealth(-rand(1, 3));
        // Photosynthesis
        const T = this.loc;
        if (T?.isTurf()) {
          const light = getLumcount(T);
          if (s.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism")) {
            if (light < 0.2) this.adjustHealth(-1 / this.rating);
          } else if (light < 0.4) this.adjustHealth(-2 / this.rating);
        }
        // Water
        this.adjustWater(-rand(1, 6) / this.rating);
        if (this.waterlevel <= 10 && !s.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism")) {
          this.adjustHealth(-rand(0, 1) / this.rating);
          if (this.waterlevel <= 0) this.adjustHealth(-rand(0, 2) / this.rating);
        } else if (this.waterlevel > 10 && this.nutrilevel > 0) {
          this.adjustHealth(rand(1, 2) / this.rating);
          if (this.myseed && prob(this.myseed.weedChance)) this.adjustWeeds(this.myseed.weedRate);
          else if (prob(5)) this.adjustWeeds(1 / this.rating);
        }
        // Toxins
        if (this.toxic >= 40 && this.toxic < 80) {
          this.adjustHealth(-1 / this.rating);
          this.adjustToxic(-rand(1, 10) / this.rating);
        } else if (this.toxic >= 80) {
          this.adjustHealth(-3);
          this.adjustToxic(-rand(1, 10) / this.rating);
        } else if (this.pestlevel >= 5) this.adjustHealth(-1 / this.rating);
        // Weeds don't stunt weed growth
        if (this.weedlevel >= 5 && !s.getGene("/datum/plant_gene/trait/plant_type/weed_hardy")) this.adjustHealth(-1 / this.rating);
        // Health and age
        if (this.plantHealth <= 0) {
          this.plantdies();
          this.adjustWeeds(1 / this.rating);
        }
        if (this.age > s.lifespan) this.adjustHealth(-rand(1, 5) / this.rating);
        // Harvest
        if (this.age > s.production && this.age - this.lastproduce > s.production && !this.harvest && !this.dead) {
          this.nutrimentMutation();
          if (this.myseed && this.myseed.yield !== -1) this.harvest = 1;
          else this.lastproduce = this.age;
        }
        if (prob(5)) this.adjustPests(1 / this.rating);
      } else if (this.waterlevel > 10 && this.nutrilevel > 0 && prob(10)) this.adjustWeeds(1 / this.rating);
      // Weeds can take over the plot
      if (this.weedlevel >= 10 && prob(50)) {
        if (this.myseed) {
          if (!this.myseed.getGene("/datum/plant_gene/trait/plant_type/weed_hardy") && !this.myseed.getGene("/datum/plant_gene/trait/plant_type/fungal_metabolism")) this.weedinvasion();
        } else this.weedinvasion();
        needsUpdate = true;
      }
      if (needsUpdate) this.updateIcon();
    }
    return undefined;
  }

  nutrimentMutation() {
    if (this.mutmod === 0) return;
    if (this.mutmod === 1) {
      if (prob(80)) this.mutate();
      else if (prob(75)) this.hardmutate();
      return;
    }
    if (this.mutmod === 2) {
      if (prob(50)) this.mutate();
      else if (prob(50)) this.hardmutate();
      else if (prob(50)) this.mutatespecie();
    }
  }

  // ---- icon ----
  override updateIconState() {
    if (this.isType("/obj/machinery/hydroponics/soil")) {
      this.iconState = "soil";
      this.color = this.selfSustaining ? "#FFAF00" : null;
    } else {
      // update_icon_hoses()
      let n = 0;
      for (const d of CARDINALS) {
        const t = this.getTurf()?.getStep(d)?.contents.find((c): c is HydroTray => c instanceof HydroTray);
        if (t && t.usingIrrigation && this.usingIrrigation) n += d;
      }
      this.iconState = `hoses-${n}`;
    }
    // set_light(): the gaia blessing, or a glowing plant
    if (this.selfSustaining) {
      this.lightRange = 3;
      this.lightPower = 1;
    } else {
      const G = this.myseed?.getGene("/datum/plant_gene/trait/glow") as (import("./seeds").TraitGene | null);
      if (G && this.myseed) {
        this.lightRange = G.glowRange(this.myseed);
        this.lightPower = G.glowPower(this.myseed);
        if (G.glowColor()) this.lightColor = G.glowColor()!;
      } else this.lightRange = 0;
    }
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const icon = "icons/obj/hydroponics/equipment";
    if (this.selfSustaining && !this.isType("/obj/machinery/hydroponics/soil")) o.push({ icon, state: "gaia_blessing", layer: 0.1 });
    const s = this.myseed;
    if (!s) return o;
    let state: string;
    if (this.dead) state = s.iconDead ?? "";
    else if (this.harvest) state = s.iconHarvest ?? `${s.iconGrow}${s.growthstages}`;
    else state = `${s.iconGrow}${Math.min(Math.round((this.age / s.maturation) * s.growthstages), s.growthstages)}`;
    o.push({ icon: s.growingIcon.replace(/\.dmi$/, ""), state, layer: 0.2 });
    if (this.isType("/obj/machinery/hydroponics/soil")) return o;
    // update_icon_lights()
    if (this.waterlevel <= 10) o.push({ icon, state: "over_lowwater3", layer: 0.3 });
    if (this.nutrilevel <= 2) o.push({ icon, state: "over_lownutri3", layer: 0.3 });
    if (this.plantHealth <= s.endurance / 2) o.push({ icon, state: "over_lowhealth3", layer: 0.3 });
    if (this.weedlevel >= 5 || this.pestlevel >= 5 || this.toxic >= 40) o.push({ icon, state: "over_alert3", layer: 0.3 });
    if (this.harvest) o.push({ icon, state: "over_harvest3", layer: 0.3 });
    return o;
  }

  // ---- what happens to the plant ----
  /** weedinvasion(): a weed takes over the plot */
  weedinvasion() {
    this.dead = 0;
    let old = "empty tray";
    if (this.myseed) {
      old = this.myseed.plantname;
      this.myseed.qdel();
      this.myseed = null;
    }
    const r = rand(1, 18);
    const weed = r >= 16 ? "reishi" : r >= 14 ? "nettle" : r >= 12 ? "harebell" : r >= 10 ? "amanita" : r >= 8 ? "chanter" : r >= 6 ? "tower" : r >= 4 ? "plump" : "starthistle";
    this.myseed = world.spawn<Seed>(`/obj/item/seeds/${weed}`, this);
    this.age = 0;
    this.plantHealth = this.myseed.endurance;
    this.lastcycle = now();
    this.harvest = 0;
    this.weedlevel = 0;
    this.pestlevel = 0;
    this.updateIcon();
    this.visibleMessage(`<span class='warning'>The ${e(old)} is overtaken by some ${e(this.myseed.plantname)}!</span>`);
  }
  mutate(lifemut = 2, endmut = 5, productmut = 1, yieldmut = 2, potmut = 25, wrmut = 2, wcmut = 5, traitmut = 0) {
    this.myseed?.mutate(lifemut, endmut, productmut, yieldmut, potmut, wrmut, wcmut, traitmut);
  }
  hardmutate() {
    this.mutate(4, 10, 2, 4, 50, 4, 10, 3);
  }
  /** mutatespecie(): the plant becomes one of the species it can mutate into */
  mutatespecie() {
    if (!this.myseed || this.dead) return;
    const old = this.myseed.plantname;
    const list = this.myseed.mutatelist as string[];
    if (!list.length) return;
    const next = pick(list);
    this.myseed.qdel();
    this.myseed = world.spawn<Seed>(next, this);
    this.hardmutate();
    this.age = 0;
    this.plantHealth = this.myseed.endurance;
    this.lastcycle = now();
    this.harvest = 0;
    this.weedlevel = 0;
    this.addTimer(() => {
      this.updateIcon();
      this.visibleMessage(`<span class='warning'>${e(old)} suddenly mutates into ${e(this.myseed?.plantname ?? "something")}!</span>`);
    }, 5);
  }
  /** mutateweed(): mutagen on a weedy tray gives a strange weed */
  mutateweed(user: Mob | null) {
    if (this.weedlevel > 5) {
      this.myseed?.qdel();
      this.myseed = world.spawn<Seed>(pick(["/obj/item/seeds/liberty", "/obj/item/seeds/angel", "/obj/item/seeds/nettle/death", "/obj/item/seeds/kudzu"]), this);
      this.dead = 0;
      this.hardmutate();
      this.age = 0;
      this.plantHealth = this.myseed.endurance;
      this.lastcycle = now();
      this.harvest = 0;
      this.weedlevel = 0;
      this.addTimer(() => {
        this.updateIcon();
        this.visibleMessage(`<span class='warning'>The mutated weeds in ${e(this.name)} spawn some ${e(this.myseed?.plantname ?? "weeds")}!</span>`);
      }, 5);
    } else user?.toChat(`<span class='warning'>The few weeds in ${e(this.name)} seem to react, but only for a moment...</span>`);
  }
  plantdies() {
    this.plantHealth = 0;
    this.harvest = 0;
    this.pestlevel = 0;
    this.lastproduce = 0;
    if (!this.dead) {
      this.updateIcon();
      this.dead = 1;
    }
  }
  /** mutatepest(): mutagen on a pest-ridden tray hatches spiderlings */
  mutatepest(user: Mob | null) {
    if (this.pestlevel > 5) {
      messageAdminsHtml(`${e(user?.userkey ?? "?")} caused spiderling pests to spawn in a hydro tray`);
      log(LogCategory.Game, `${user?.userkey ?? "?"} caused spiderling pests to spawn in a hydro tray`);
      this.visibleMessage("<span class='warning'>The pests seem to behave oddly...</span>");
      for (let i = 0; i < 3; i++) world.spawn("/obj/structure/spider/spiderling/hunter", this.getTurf());
    } else user?.toChat("<span class='warning'>The pests seem to behave oddly, but quickly settle down...</span>");
  }

  /** applyChemicals(): what a dose of reagents does to the tray and its plant */
  applyChemicals(S: Reagents, user: Mob | null) {
    this.myseed?.onChemReaction(S);
    const has = (p: string, n = 0) => S.has(p, n);
    const amt = (p: string) => S.amount(p);
    if (has("/datum/reagent/toxin/mutagen", 5) || has("/datum/reagent/uranium/radium", 10) || has("/datum/reagent/uranium", 10)) {
      const r = rand(0, 100);
      if (r >= 91) {
        this.adjustHealth(-10);
        user?.toChat("<span class='warning'>The plant shrivels and burns.</span>");
      } else if (r >= 81) this.mutatespecie();
      else if (r >= 66) this.hardmutate();
      else if (r >= 41) this.mutate();
      else if (r >= 21) user?.toChat("<span class='notice'>The plants don't seem to react...</span>");
      else if (r >= 11) this.mutateweed(user);
      else if (r >= 1) this.mutatepest(user);
      else user?.toChat("<span class='notice'>Nothing happens...</span>");
    } else if (has("/datum/reagent/toxin/mutagen", 2) || has("/datum/reagent/uranium/radium", 5) || has("/datum/reagent/uranium", 5)) this.hardmutate();
    else if (has("/datum/reagent/toxin/mutagen", 1) || has("/datum/reagent/uranium/radium", 2) || has("/datum/reagent/uranium", 2)) this.mutate();

    // Crude radioactives hurt
    if (has("/datum/reagent/uranium", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/uranium")));
      this.adjustToxic(Math.round(amt("/datum/reagent/uranium") * 2));
    }
    if (has("/datum/reagent/uranium/radium", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/uranium/radium")));
      this.adjustToxic(Math.round(amt("/datum/reagent/uranium/radium") * 3));
    }
    // Nutrients
    if (has("/datum/reagent/plantnutriment/eznutriment", 1)) {
      this.yieldmod = 1;
      this.mutmod = 1;
      this.adjustNutri(Math.round(amt("/datum/reagent/plantnutriment/eznutriment")));
    }
    if (has("/datum/reagent/plantnutriment/left4zednutriment", 1)) {
      this.yieldmod = 0;
      this.mutmod = 2;
      this.adjustNutri(Math.round(amt("/datum/reagent/plantnutriment/left4zednutriment")));
    }
    if (has("/datum/reagent/plantnutriment/robustharvestnutriment", 1)) {
      this.yieldmod = 1.3;
      this.mutmod = 0;
      this.adjustNutri(Math.round(amt("/datum/reagent/plantnutriment/robustharvestnutriment")));
    }
    // Ambrosia gaia's earthsblood makes a tray self-sufficient
    if (has("/datum/reagent/medicine/earthsblood")) {
      this.selfSufficiencyProgress += amt("/datum/reagent/medicine/earthsblood");
      if (this.selfSufficiencyProgress >= this.selfSufficiencyReq) this.becomeSelfSufficient();
      else if (!this.selfSustaining) user?.toChat(`<span class='notice'>${e(this.name)} warms as it might on a spring day under a genuine Sun.</span>`);
    }
    if (has("/datum/reagent/medicine/charcoal", 1)) this.adjustToxic(-Math.round(amt("/datum/reagent/medicine/charcoal") * 2));
    if (has("/datum/reagent/toxin", 1)) this.adjustToxic(Math.round(amt("/datum/reagent/toxin") * 2));
    if (has("/datum/reagent/consumable/milk", 1)) {
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/milk") * 0.1));
      this.adjustWater(Math.round(amt("/datum/reagent/consumable/milk") * 0.9));
    }
    if (has("/datum/reagent/consumable/ethanol/beer", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/consumable/ethanol/beer") * 0.05));
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/ethanol/beer") * 0.25));
      this.adjustWater(Math.round(amt("/datum/reagent/consumable/ethanol/beer") * 0.7));
    }
    if (has("/datum/reagent/fluorine", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/fluorine") * 2));
      this.adjustToxic(Math.round(amt("/datum/reagent/fluorine") * 2.5));
      this.adjustWater(-Math.round(amt("/datum/reagent/fluorine") * 0.5));
      this.adjustWeeds(-rand(1, 4));
    }
    if (has("/datum/reagent/chlorine", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/chlorine")));
      this.adjustToxic(Math.round(amt("/datum/reagent/chlorine") * 1.5));
      this.adjustWater(-Math.round(amt("/datum/reagent/chlorine") * 0.5));
      this.adjustWeeds(-rand(1, 3));
    }
    if (has("/datum/reagent/phosphorus", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/phosphorus") * 0.75));
      this.adjustNutri(Math.round(amt("/datum/reagent/phosphorus") * 0.1));
      this.adjustWater(-Math.round(amt("/datum/reagent/phosphorus") * 0.5));
      this.adjustWeeds(-rand(1, 2));
    }
    if (has("/datum/reagent/consumable/sugar", 1)) {
      this.adjustWeeds(rand(1, 2));
      this.adjustPests(rand(1, 2));
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/sugar") * 0.1));
    }
    if (has("/datum/reagent/water", 1)) this.adjustWater(Math.round(amt("/datum/reagent/water")));
    if (has("/datum/reagent/water/holywater", 1)) {
      this.adjustWater(Math.round(amt("/datum/reagent/water/holywater")));
      this.adjustHealth(Math.round(amt("/datum/reagent/water/holywater") * 0.1));
    }
    if (has("/datum/reagent/consumable/sodawater", 1)) {
      this.adjustWater(Math.round(amt("/datum/reagent/consumable/sodawater")));
      this.adjustHealth(Math.round(amt("/datum/reagent/consumable/sodawater") * 0.1));
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/sodawater") * 0.1));
    }
    if (has("/datum/reagent/toxin/acid", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/toxin/acid")));
      this.adjustToxic(Math.round(amt("/datum/reagent/toxin/acid") * 1.5));
      this.adjustWeeds(-rand(1, 2));
    }
    if (has("/datum/reagent/toxin/acid/fluacid", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/toxin/acid/fluacid") * 2));
      this.adjustToxic(Math.round(amt("/datum/reagent/toxin/acid/fluacid") * 3));
      this.adjustWeeds(-rand(1, 4));
    }
    if (has("/datum/reagent/toxin/plantbgone", 1)) {
      this.adjustHealth(-Math.round(amt("/datum/reagent/toxin/plantbgone") * 5));
      this.adjustToxic(Math.round(amt("/datum/reagent/toxin/plantbgone") * 6));
      this.adjustWeeds(-rand(4, 8));
    }
    if (has("/datum/reagent/napalm", 1)) {
      if (this.myseed && !(this.myseed.resistanceFlags & FIRE_PROOF)) {
        this.adjustHealth(-Math.round(amt("/datum/reagent/napalm") * 6));
        this.adjustToxic(Math.round(amt("/datum/reagent/napalm") * 7));
      }
      this.adjustWeeds(-rand(5, 9));
    }
    if (has("/datum/reagent/toxin/plantbgone/weedkiller", 1)) {
      this.adjustToxic(Math.round(amt("/datum/reagent/toxin/plantbgone/weedkiller") * 0.5));
      this.adjustWeeds(-rand(1, 2));
    }
    if (has("/datum/reagent/toxin/pestkiller", 1)) {
      this.adjustToxic(Math.round(amt("/datum/reagent/toxin/pestkiller") * 0.5));
      this.adjustPests(-rand(1, 2));
    }
    if (has("/datum/reagent/drug/nicotine", 1)) {
      this.adjustToxic(Math.round(amt("/datum/reagent/drug/nicotine")));
      this.adjustPests(-rand(1, 2));
    }
    if (has("/datum/reagent/medicine/cryoxadone", 1)) {
      this.adjustHealth(Math.round(amt("/datum/reagent/medicine/cryoxadone") * 3));
      this.adjustToxic(-Math.round(amt("/datum/reagent/medicine/cryoxadone") * 3));
    }
    if (has("/datum/reagent/ammonia", 1)) {
      this.adjustHealth(Math.round(amt("/datum/reagent/ammonia") * 0.5));
      this.adjustNutri(Math.round(amt("/datum/reagent/ammonia")));
      this.myseed?.adjustYield(Math.round(amt("/datum/reagent/ammonia") * 0.04));
    }
    if (has("/datum/reagent/saltpetre", 1)) {
      const salt = amt("/datum/reagent/saltpetre");
      this.adjustHealth(Math.round(salt * 0.25));
      if (this.myseed) {
        this.myseed.adjustProduction(-Math.round(salt / 100) - (prob(salt % 100) ? 1 : 0));
        this.myseed.adjustPotency(Math.round(salt * 0.5));
      }
    }
    if (has("/datum/reagent/ash", 1)) {
      this.adjustHealth(Math.round(amt("/datum/reagent/ash") * 0.25));
      this.adjustNutri(Math.round(amt("/datum/reagent/ash") * 0.5));
      this.adjustWeeds(-1);
    }
    if (has("/datum/reagent/diethylamine", 1)) {
      this.adjustHealth(Math.round(amt("/datum/reagent/diethylamine")));
      this.adjustNutri(Math.round(amt("/datum/reagent/diethylamine") * 2));
      this.myseed?.adjustYield(Math.round(amt("/datum/reagent/diethylamine") * 0.02));
      this.adjustPests(-rand(1, 2));
    }
    if (has("/datum/reagent/consumable/nutriment", 1)) {
      this.adjustHealth(Math.round(amt("/datum/reagent/consumable/nutriment") * 0.5));
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/nutriment")));
    }
    if (has("/datum/reagent/consumable/virus_food", 1)) {
      this.adjustNutri(Math.round(amt("/datum/reagent/consumable/virus_food") * 0.5));
      this.adjustHealth(-Math.round(amt("/datum/reagent/consumable/virus_food") * 0.5));
    }
    if (has("/datum/reagent/blood", 1)) {
      this.adjustNutri(Math.round(amt("/datum/reagent/blood")));
      this.adjustPests(rand(2, 4));
    }
    if (has("/datum/reagent/medicine/strange_reagent", 1)) this.spawnplant();
    if (has("/datum/reagent/medicine/adminordrazine", 1)) {
      this.adjustWater(Math.round(amt("/datum/reagent/medicine/adminordrazine")));
      this.adjustHealth(Math.round(amt("/datum/reagent/medicine/adminordrazine")));
      this.adjustNutri(Math.round(amt("/datum/reagent/medicine/adminordrazine")));
      this.adjustPests(-rand(1, 5));
      this.adjustWeeds(-rand(1, 5));
    }
    if (has("/datum/reagent/medicine/adminordrazine", 5)) {
      const r = rand(0, 100);
      if (r >= 66) this.mutatespecie();
      else if (r >= 33) this.mutateweed(user);
      else if (r >= 1) this.mutatepest(user);
      else user?.toChat("<span class='warning'>Nothing happens...</span>");
    }
  }

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O instanceof ReagentContainer) return this.useReagentContainer(O, user);
    if (O instanceof Seed && !O.isType("/obj/item/seeds/sample")) {
      if (this.myseed) return user.toChat(`<span class='warning'>${e(this.name)} already has seeds in it!</span>`), true;
      if (O.isType("/obj/item/seeds/kudzu")) investigateLog(this, `had Kudzu planted in it by ${keyName(user)} at ${areaCoord(this)}`, InvestigateSubject.Kudzu);
      if (!user.transferItemTo(O, this)) return true;
      user.toChat(`<span class='notice'>You plant ${e(O.name)}.</span>`);
      this.dead = 0;
      this.myseed = O;
      this.age = 1;
      this.plantHealth = O.endurance;
      this.lastcycle = now();
      world.events.emit("seedPlanted", this, O);
      this.updateIcon();
      return true;
    }
    if (O.isType("/obj/item/plant_analyzer")) {
      const s = this.myseed;
      if (s) {
        user.toChat(`*** <B>${e(s.plantname)}</B> ***`);
        user.toChat(`- Plant Age: <span class='notice'>${this.age}</span>`);
        const text = s.analyzerText();
        if (text) user.toChat(text.replace(/\n/g, "<br>"));
      } else user.toChat("<B>No plant found.</B>");
      user.toChat(`- Weed level: <span class='notice'>${this.weedlevel} / 10</span>`);
      user.toChat(`- Pest level: <span class='notice'>${this.pestlevel} / 10</span>`);
      user.toChat(`- Toxicity level: <span class='notice'>${this.toxic} / 100</span>`);
      user.toChat(`- Water level: <span class='notice'>${this.waterlevel} / ${this.maxwater}</span>`);
      user.toChat(`- Nutrition level: <span class='notice'>${this.nutrilevel} / ${this.maxnutri}</span>`);
      return true;
    }
    if (O.isType("/obj/item/cultivator")) {
      if (this.weedlevel > 0) {
        user.visibleMessage(`${e(user.name)} uproots the weeds.`, `<span class='notice'>You remove the weeds from ${e(this.name)}.</span>`);
        this.weedlevel = 0;
        this.updateIcon();
      } else user.toChat("<span class='warning'>This plot is completely devoid of weeds! It doesn't need uprooting.</span>");
      return true;
    }
    if (O.isType("/obj/item/storage/bag/plants")) {
      this.attackHand(user);
      const bag = O as Item & { storageInsert?(i: Item, u: Mob | null, silent?: boolean): boolean };
      for (const G of [...(user.getTurf()?.contents ?? [])]) if (G.isType("/obj/item/reagent_containers/food/snacks/grown")) bag.storageInsert?.(G as Item, user, true);
      return true;
    }
    if (O.isType("/obj/item/shovel/spade")) {
      void this.dig(O, user);
      return true;
    }
    // constructable trays: the screwdriver and crowbar only off harm intent (the tool acts handle them)
    if (this.isType("/obj/machinery/hydroponics/constructable") && user.intent === Intent.Harm && (O.isTool("screwdriver") || O.isTool("crowbar"))) return super.attackBy(O, user, params);
    return super.attackBy(O, user, params);
  }
  async dig(O: Item, user: Mob) {
    if (!this.myseed && !this.weedlevel) return void user.toChat(`<span class='warning'>${e(this.name)} doesn't have any plants or weeds!</span>`);
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts digging out ${e(this.name)}'s plants...</span>`, `<span class='notice'>You start digging out ${e(this.name)}'s plants...</span>`);
    const ok = await O.useTool(this, user, 50, 50);
    if (!ok && (this.myseed || this.weedlevel)) return;
    user.visibleMessage(`<span class='notice'>${e(user.name)} digs out the plants in ${e(this.name)}!</span>`, `<span class='notice'>You dig out all of ${e(this.name)}'s plants!</span>`);
    if (this.myseed) {
      this.age = 0;
      this.plantHealth = 0;
      this.lastproduce = 0;
      this.harvest = 0;
      this.myseed.qdel();
      this.myseed = null;
    }
    this.weedlevel = 0;
    this.updateIcon();
  }
  /** Feeding, watering, injecting, spraying and composting */
  useReagentContainer(src: ReagentContainer, user: Mob): boolean {
    if (src instanceof Syringe && src.mode !== 1) {
      user.toChat("<span class='warning'>You can't get any extract out of this plant.</span>");
      return true;
    }
    if (!src.reagents.total) {
      user.toChat(`<span class='warning'>${e(src.name)} is empty!</span>`);
      return true;
    }
    let trays: HydroTray[] = [this];
    const target = this.myseed ? this.myseed.plantname : this.name;
    let msg = "";
    let irrigate = false;
    let transfer: number;
    const compost = src instanceof Snack || src.isType("/obj/item/reagent_containers/pill");
    if (compost) {
      if (src instanceof Snack && src.trash) {
        const trash = (src as Snack & { generateTrash?(at: Atom | null): unknown }).generateTrash;
        if (trash) trash.call(src, user.getTurf());
        else world.spawn(String(src.trash), user.getTurf());
      }
      msg = `${e(user.name)} composts ${e(src.name)}, spreading it through ${e(target)}`;
      transfer = src.reagents.total;
    } else {
      transfer = src.amountPerTransferFromThis;
      if (src instanceof Syringe) {
        msg = `${e(user.name)} injects ${e(target)} with ${e(src.name)}`;
        if (src.reagents.total <= src.amountPerTransferFromThis) src.mode = 0;
      } else if (src instanceof Spray) {
        msg = `${e(user.name)} sprays ${e(target)} with ${e(src.name)}`;
        this.playSound("sound/effects/spray3.ogg", 50, true, -6);
        irrigate = true;
      } else if (transfer) {
        msg = `${e(user.name)} uses ${e(src.name)} on ${e(target)}`;
        irrigate = true;
      }
      if (src.isDrainable()) this.playSound("sound/effects/slosh.ogg", 25, true);
    }
    if (irrigate && transfer > 30 && src.reagents.total >= 30 && this.usingIrrigation) {
      trays = this.findConnected();
      if (trays.length > 1) msg += ", setting off the irrigation system";
    }
    if (msg) this.visibleMessage(`<span class='notice'>${msg}.</span>`);
    const split = Math.round(transfer / trays.length);
    for (const H of trays) {
      const S = new Reagents(1000, H);
      src.reagents.transferTo(S, split);
      if (compost) src.qdel();
      H.applyChemicals(S, user);
      S.clear();
      H.updateIcon();
    }
    if (!src.destroyed) src.updateIcon();
    return true;
  }

  /** default_unfasten_wrench(), refused while hoses are connected */
  override async wrenchAct(user: Mob, tool: Item) {
    if (!this.unwrenchable) return false;
    if (this.usingIrrigation) {
      user.toChat("<span class='warning'>Disconnect the hoses first!</span>");
      return true;
    }
    user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}tightening ${e(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 20, 50))) return true;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "" : "un"}tighten ${e(this.name)}.</span>`);
    return true;
  }
  /** Wirecutters connect and disconnect the irrigation hoses */
  override wirecutterAct(user: Mob, tool: Item) {
    if (!this.unwrenchable) return false;
    if (!this.anchored) {
      user.toChat("<span class='warning'>Anchor the tray first!</span>");
      return true;
    }
    this.usingIrrigation = !this.usingIrrigation;
    tool.playSound("sound/items/wirecutter.ogg", 50, true);
    user.visibleMessage(`<span class='notice'>${e(user.name)} ${this.usingIrrigation ? "" : "dis"}connects ${e(this.name)}'s irrigation hoses.</span>`, `<span class='notice'>You ${this.usingIrrigation ? "" : "dis"}connect ${e(this.name)}'s irrigation hoses.</span>`);
    for (const t of world.turfsInRange(this, 1)) for (const h of t.contents) if (h instanceof HydroTray) h.updateIcon();
    return true;
  }
  /** Prying a constructable tray apart: not with the hoses on */
  override crowbarAct(user: Mob, _tool: Item) {
    if (this.usingIrrigation && this.isType("/obj/machinery/hydroponics/constructable")) {
      user.toChat("<span class='warning'>Disconnect the hoses first!</span>");
      return true;
    }
    return false;
  }

  override attackHand(user: Mob) {
    if (user instanceof Silicon) return false;
    if (this.harvest && this.myseed) {
      this.myseed.harvest(user);
      return true;
    }
    if (this.dead) {
      this.dead = 0;
      user.toChat(`<span class='notice'>You remove the dead plant from ${e(this.name)}.</span>`);
      this.myseed?.qdel();
      this.myseed = null;
      this.updateIcon();
      return true;
    }
    for (const line of this.examine(user)) user.toChat(line);
    return true;
  }
  /** update_tray(): after a harvest */
  updateTray(user: Mob | null) {
    const s = this.myseed;
    this.harvest = 0;
    this.lastproduce = this.age;
    if (s) {
      if (s.isType("/obj/item/seeds/replicapod")) user?.toChat(`<span class='notice'>You harvest from the ${e(s.plantname)}.</span>`);
      else if (s.getYield() <= 0) user?.toChat("<span class='warning'>You fail to harvest anything useful!</span>");
      else user?.toChat(`<span class='notice'>You harvest ${s.getYield()} items from the ${e(s.plantname)}.</span>`);
      if (!s.getGene("/datum/plant_gene/trait/repeated_harvest")) {
        s.qdel();
        this.myseed = null;
        this.dead = 0;
      }
    }
    this.updateIcon();
  }

  // ---- setters ----
  adjustNutri(n: number) {
    this.nutrilevel = clamp(this.nutrilevel + n, 0, this.maxnutri);
  }
  adjustWater(n: number) {
    this.waterlevel = clamp(this.waterlevel + n, 0, this.maxwater);
    // the more water, the weaker the toxins
    if (n > 0) this.adjustToxic(-Math.round(n / 4));
  }
  adjustHealth(n: number) {
    if (this.myseed && !this.dead) this.plantHealth = clamp(this.plantHealth + n, 0, this.myseed.endurance);
  }
  adjustToxic(n: number) {
    this.toxic = clamp(this.toxic + n, 0, 100);
  }
  adjustPests(n: number) {
    this.pestlevel = clamp(this.pestlevel + n, 0, 10);
  }
  adjustWeeds(n: number) {
    this.weedlevel = clamp(this.weedlevel + n, 0, 10);
  }
  /** spawnplant(): strange reagent wakes up a living plant (it appears nowhere, as in the original) */
  spawnplant() {
    const chosen = pick(["/mob/living/simple_animal/hostile/tree", "/mob/living/simple_animal/hostile/killertomato"]);
    if (!typeExists(chosen)) return;
    const C = world.spawn<Atom & { faction?: string[] }>(chosen, null);
    C.faction = ["plants"];
  }
  becomeSelfSufficient() {
    this.visibleMessage(`<span class='boldnotice'>${e(this.name)} begins to glow with a beautiful light!</span>`);
    this.selfSustaining = true;
    this.updateIcon();
  }
  override destroy() {
    this.myseed?.qdel();
    this.myseed = null;
    super.destroy();
  }
}

/** Soil: not hydroponics at all. No hoses, no lights, no power; a shovel clears it away */
export class Soil extends HydroTray {
  override type = "/obj/machinery/hydroponics/soil";
  override density = false;
  override unwrenchable = 0;
  override initialize() {
    super.initialize();
    this.usePower = NO_POWER_USE;
  }
  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O.isTool("shovel") && !O.isType("/obj/item/shovel/spade")) {
      user.toChat(`<span class='notice'>You clear up ${e(this.name)}!</span>`);
      this.qdel();
      return true;
    }
    return super.attackBy(O, user, params);
  }
}

registerType("/obj/machinery/hydroponics", HydroTray);
registerType("/obj/machinery/hydroponics/soil", Soil);

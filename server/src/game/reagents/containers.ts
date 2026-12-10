// Reagent containers: beakers, bottles, syringes, hypos, pills, patches, sprays, droppers, food and drinks.
// Ported from modules/reagents/reagent_containers + modules/food_and_drinks
import { Trait } from "../../engine/traits";
import { resolvedVars } from "../../engine/typetree";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Reagents, REAGENTS, reagentName } from "./holder";
import { ReagentMethod } from "./reagent";
import { log, LogCategory } from "../../log";
import { prob } from "../util";
import { Intent } from "../../engine/mob";
import { SSblackbox, FeedbackType } from "../blackbox";

export const GROSS = 1024; // foodtype flags from the original
const TOXIC = 2048;
const JUNKFOOD = 8; // code/__DEFINES/food.dm
const BREAKFAST = 8192;
/** STOP_SERVING_BREAKFAST: breakfast only counts in the first 15 minutes of the round */
const STOP_SERVING_BREAKFAST = 15 * 60_000;
let roundStartedAt = Date.now();
world.events.on("roundStart", () => (roundStartedAt = Date.now()));

function logChem(user: Mob, target: Atom, what: string, r: Reagents) {
  log(LogCategory.Attack, `${user.ckey}/${user.name} ${what} ${(target as Mob).ckey ?? ""}/${target.name}: ${r.list.map((e) => `${reagentName(e.type)} ${e.volume.toFixed(1)}u`).join(", ")}`);
}

export class ReagentContainer extends Item {
  override type = "/obj/item/reagent_containers";
  /** fire_act(): what's inside is heated */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    this.reagents.exposeTemperature(exposedTemperature);
    return super.fireAct(exposedTemperature, exposedVolume);
  }
  /** microwave_act(): what's inside is heated */
  override microwaveAct(M: Atom | null): Item | null {
    this.reagents.exposeTemperature(1000);
    return super.microwaveAct(M);
  }
  volume = 30;
  amountPerTransferFromThis = 5;
  possibleTransferAmounts: number[] = [5, 10, 15, 20, 25, 30];
  listReagents: Record<string, number> | null = null;
  spillable = false;
  /** OPENCONTAINER etc */
  reagentFlags = 0;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.volume, this);
    this.addInitialReagents();
    this.updateIcon();
  }

  /** add_initial_reagents() */
  protected addInitialReagents(): void {
    if (this.listReagents) this.reagents.addMany(this.listReagents);
  }

  onReagentChange() {
    this.updateIcon();
  }

  /** is_open_container(): refillable and drainable */
  isOpenContainer(): boolean {
    const REFILLABLE = 1 << 2, DRAINABLE = 1 << 3;
    return !!(this.reagentFlags & REFILLABLE) && !!(this.reagentFlags & DRAINABLE);
  }

  /** ctrl-click / context verb: change the transfer amount */
  contextVerbs() {
    return this.possibleTransferAmounts.length > 1 ? [{ name: "transfer", label: "Set Transfer Amount" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name !== "transfer" || !user.holds(this)) return;
    const list = this.possibleTransferAmounts;
    const i = list.indexOf(this.amountPerTransferFromThis);
    this.amountPerTransferFromThis = list[(i + 1) % list.length];
    user.toChat(`<span class='notice'>${escapeHtml(this.name)}'s transfer amount is now ${this.amountPerTransferFromThis} units.</span>`);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.reagents?.total) {
      // Science goggles show the exact contents in the original. We show them to everyone adjacent, the original was a pain
      l.push(user.adjacent(this) ? `It contains: ${this.reagents.describe()}` : `It contains ${this.reagents.total.toFixed(0)} units of various reagents.`);
    } else l.push("It's empty.");
    return l;
  }

  /** splash on someone (harm intent) */
  splash(target: Atom, user: Mob) {
    if (!this.reagents.total) return;
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} splashes the contents of ${escapeHtml(this.name)} onto ${escapeHtml(target.name)}!</span>`);
    logChem(user, target, "splashed", this.reagents);
    this.reagents.reaction(target, ReagentMethod.Touch);
    const t = target.getTurf();
    if (t) this.reagents.reaction(t, ReagentMethod.Touch);
    this.reagents.clear();
  }

  override exAct(severity: number) {
    if (severity <= 2) this.qdel();
  }
}

/** Beakers, bottles, buckets. Open containers you can pour */
export class GlassContainer extends ReagentContainer {
  override type = "/obj/item/reagent_containers/glass";
  override volume = 50;
  override spillable = true;

  override buildOverlays(): Overlay[] {
    if (!this.reagents?.total) return [];
    const pct = (this.reagents.total / this.volume) * 100;
    const level = pct < 10 ? 1 : pct < 25 ? 10 : pct < 50 ? 25 : pct < 75 ? 50 : pct < 80 ? 75 : pct < 90 ? 80 : 100;
    const base = this.iconState.replace(/\d+$/, "") || "beaker";
    return [{ icon: "icons/obj/reagentfillings", state: `${base}${level}`, color: this.reagents.mixColor(), layer: -0.1 }];
  }

  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (user.intent === Intent.Harm && this.spillable) {
      this.splash(target, user);
      return;
    }
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    // Feed it to them
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(target.name)} something from ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(target))) return;
    }
    target.visibleMessage(`<span class='notice'>${escapeHtml(target === user ? target.name : user.name)} ${target === user ? "swallows a gulp of" : "feeds something to " + escapeHtml(target.name) + " from"} ${escapeHtml(this.name)}.</span>`);
    logChem(user, target, "fed", this.reagents);
    this.reagents.transferTo(target.reagents, 5, 1, true, false, ReagentMethod.Ingest);
    this.playSound("sound/items/drink.ogg", 30, true);
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const other = (target as any).reagents as Reagents | undefined;
    // Filling from a dispenser/tank
    if (target.isType("/obj/structure/reagent_dispensers") && other) {
      if (!other.total) {
        user.toChat(`<span class='warning'>${escapeHtml(target.name)} is empty!</span>`);
        return;
      }
      const n = other.transferTo(this.reagents, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You fill ${escapeHtml(this.name)} with ${n.toFixed(0)} unit${n === 1 ? "" : "s"} of the contents of ${escapeHtml(target.name)}.</span>`);
      return;
    }
    // Pouring into another open container
    if (other && (target instanceof GlassContainer || target instanceof Drink || (target as any).acceptsReagents)) {
      if (!this.reagents.total) {
        user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
        return;
      }
      if (other.free <= 0) {
        user.toChat(`<span class='notice'>${escapeHtml(target.name)} is full.</span>`);
        return;
      }
      const n = this.reagents.transferTo(other, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You transfer ${n.toFixed(0)} unit${n === 1 ? "" : "s"} of the solution to ${escapeHtml(target.name)}.</span>`);
      return;
    }
    if (target.isTurf() && user.intent === Intent.Harm && this.reagents.total && this.spillable) {
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} splashes the contents of ${escapeHtml(this.name)} onto ${escapeHtml(target.name)}.</span>`);
      this.reagents.reaction(target, ReagentMethod.Touch);
      this.reagents.clear();
    }
  }

  override attackBy(item: Item, user: Mob) {
    // Heating with a lighter/welder like the original
    if (item.heat > 0 && this.reagents.total) {
      this.reagents.heat(item.heat / 50);
      user.toChat(`<span class='notice'>You heat ${escapeHtml(this.name)} with ${escapeHtml(item.name)}.</span>`);
      return true;
    }
    return false;
  }
}

export class Syringe extends ReagentContainer {
  override type = "/obj/item/reagent_containers/syringe";
  /** 0 = draw, 1 = inject */
  mode = 0;
  busy = false;
  override updateIconState() {
    const rounded = Math.min(15, Math.round((this.reagents?.total ?? 0) / 5) * 5);
    this.iconState = String(rounded);
    this.itemState = `syringe_${rounded}`;
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.reagents?.total) o.push({ icon: "icons/obj/reagentfillings", state: `syringe${Math.min(15, Math.round(this.reagents.total / 5) * 5) || 1}`, color: this.reagents.mixColor(), layer: -0.1 });
    o.push({ icon: this.icon, state: this.mode ? "inject" : "draw", layer: 0.1 });
    return o;
  }
  override attackSelf(user: Mob) {
    this.mode = this.mode ? 0 : 1;
    user.toChat(`<span class='notice'>You switch the syringe to ${this.mode ? "inject" : "draw"}.</span>`);
    this.updateIcon();
  }
  override attack() {
    // Syringes do everything through afterattack, the original skipped the whack too
  }
  override preAttack(target: Atom, user: Mob) {
    void this.useOn(target, user);
    return true;
  }
  async useOn(target: Atom, user: Mob) {
    if (this.busy || !user.adjacent(target)) return;
    const other = (target as any).reagents as Reagents | undefined;
    if (this.mode === 0) {
      if (this.reagents.free <= 0) {
        user.toChat("<span class='notice'>The syringe is full.</span>");
        return;
      }
      if (target instanceof Carbon) {
        // Drawing blood
        if (target !== user) {
          target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is trying to take a blood sample from ${escapeHtml(target.name)}!</span>`);
          this.busy = true;
          const ok = await user.doMob(target, 30, { extraChecks: () => target.canInject(user, true) });
          this.busy = false;
          if (!ok) return;
        }
        if (target instanceof Human && target.bloodVolume > 0) {
          const n = Math.min(this.reagents.free, this.amountPerTransferFromThis);
          target.bloodVolume -= n;
          // Who it came from, so a replica pod can grow them back (the original's mind, ckey and cloneable data)
          const data: Record<string, unknown> = { donor: target.realName, dna: target.dnaUE, bloodType: (target as Human).bloodType, ckey: target.ckey ?? (target as Human).lastMind?.key ?? null, gender: target.gender, cloneable: !(target as Human & { suiciding?: boolean }).suiciding, features: { ...((target as Human & { features?: object }).features ?? {}) }, factions: [...(target as Human).faction], quirks: [...((target as Human & { quirks?: string[] }).quirks ?? [])] };
          // get_blood_data(): copies of their diseases and their antibodies (disease/virology.ts)
          world.events.emit("bloodData", target, data);
          this.reagents.add("/datum/reagent/blood", n, data);
          user.toChat(`<span class='notice'>You take a blood sample from ${escapeHtml(target.name)}.</span>`);
        }
        return;
      }
      if (!other?.total) {
        user.toChat(`<span class='warning'>${escapeHtml(target.name)} is empty!</span>`);
        return;
      }
      const n = other.transferTo(this.reagents, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You fill the syringe with ${n.toFixed(0)} units of the solution.</span>`);
      if (this.reagents.free <= 0) this.mode = 1;
      this.updateIcon();
      return;
    }
    if (!this.reagents.total) {
      user.toChat("<span class='notice'>The syringe is empty.</span>");
      this.mode = 0;
      this.updateIcon();
      return;
    }
    if (target instanceof Carbon) {
      if (target !== user) {
        target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} is trying to inject ${escapeHtml(target.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} is trying to inject you!</span>`, undefined, target);
        this.busy = true;
        const ok = await user.doMob(target, 30, { extraChecks: () => target.canInject(user, true) });
        this.busy = false;
        if (!ok) return;
        target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} injects ${escapeHtml(target.name)} with the syringe!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} injects you with the syringe!</span>`, undefined, target);
      }
      logChem(user, target, "injected (syringe)", this.reagents);
      this.reagents.transferTo(target.reagents, this.amountPerTransferFromThis, 1, true, false, ReagentMethod.Inject);
    } else if (other) {
      const n = this.reagents.transferTo(other, this.amountPerTransferFromThis);
      user.toChat(`<span class='notice'>You inject ${n.toFixed(0)} units of the solution. The syringe now contains ${this.reagents.total.toFixed(0)} units.</span>`);
    }
    if (!this.reagents.total) this.mode = 0;
    this.updateIcon();
  }
}

/** Hyposprays and medipens: instant injection */
export class Hypospray extends ReagentContainer {
  override type = "/obj/item/reagent_containers/hypospray";
  ignoreFlags = 0;
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    target.toChat("<span class='warning'>You feel a tiny prick!</span>");
    user.toChat(`<span class='notice'>You inject ${escapeHtml(target.name)} with ${escapeHtml(this.name)}.</span>`);
    logChem(user, target, "injected (hypo)", this.reagents);
    this.reagents.reaction(target, ReagentMethod.Inject, Math.min(1, this.amountPerTransferFromThis / Math.max(1, this.reagents.total)));
    this.reagents.transferTo(target.reagents, this.amountPerTransferFromThis, 1);
    if (this.isType("/obj/item/reagent_containers/hypospray/medipen")) {
      this.iconState = `${this.iconState.replace(/0$/, "")}0`;
      this.updateIcon();
    }
  }
}

/** Pills (swallowed) and patches (stuck on, touch method) */
export class Pill extends ReagentContainer {
  override type = "/obj/item/reagent_containers/pill";
  apply = ReagentMethod.Ingest;
  override possibleTransferAmounts: number[] = [];
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    const patch = this.isType("/obj/item/reagent_containers/pill/patch");
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to ${patch ? "apply" : "force"} ${escapeHtml(this.name)} ${patch ? "on" : "down"} ${escapeHtml(target.name)}'s ${patch ? "body" : "throat"}.</span>`);
      if (!(await user.doMob(target))) return;
    }
    target.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${patch ? "applies" : target === user ? "swallows" : "forces"} ${escapeHtml(this.name)}${target === user ? "" : ` ${patch ? "on" : "down"} ${escapeHtml(target.name)}`}.</span>`);
    logChem(user, target, patch ? "patched" : "fed pill", this.reagents);
    this.reagents.transferTo(target.reagents, this.reagents.total, 1, true, false, patch ? ReagentMethod.Patch : ReagentMethod.Ingest);
    this.qdel();
  }
}

export class Spray extends ReagentContainer {
  override type = "/obj/item/reagent_containers/spray";
  sprayRange = 3;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if ((target as any).isType?.("/obj/structure/reagent_dispensers") && proximity) {
      const n = (target as any).reagents?.transferTo(this.reagents, 50) ?? 0;
      user.toChat(`<span class='notice'>You fill ${escapeHtml(this.name)} with ${n.toFixed(0)} units.</span>`);
      return;
    }
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    const t = target.getTurf();
    const from = user.getTurf();
    if (!t || !from) return;
    user.changeNextMove(8);
    this.playSound("sound/effects/spray2.ogg", 50, true, -6);
    log(LogCategory.Attack, `${user.ckey} sprayed ${this.name} (${this.reagents.describe()}) at ${t.x},${t.y}`);
    const part = this.reagents.copy();
    part.removeAll(Math.max(0, part.total - this.amountPerTransferFromThis));
    this.reagents.removeAll(this.amountPerTransferFromThis);
    // Walk toward the target touching everything on the way
    let cur = from;
    for (let i = 0; i < this.sprayRange; i++) {
      const dx = Math.sign(t.x - cur.x), dy = Math.sign(t.y - cur.y);
      const next = world.turfAt(cur.x + dx, cur.y + dy, cur.z);
      if (!next || next.density) break;
      cur = next;
      part.reaction(cur, ReagentMethod.Vapor);
      for (const c of [...cur.contents]) if (c instanceof Living || c.isType("/obj")) part.reaction(c, ReagentMethod.Vapor);
      if (cur === t) break;
    }
  }
}

// ---- food ----
export class Food extends ReagentContainer {
  override type = "/obj/item/reagent_containers/food";
  foodtype = 0;
  tastes: Record<string, number> | null = null;
  override possibleTransferAmounts: number[] = [];
}

export class Snack extends Food {
  override type = "/obj/item/reagent_containers/food/snacks";
  /** microwave_act(): it becomes its cooked form, or a burnt mess (dirtying the microwave); the birthday cake becomes a
   * cake hat */
  override microwaveAct(M: Atom | null): Item | null {
    if (this.isType("/obj/item/reagent_containers/food/snacks/store/cake/birthday")) {
      world.spawn("/obj/item/clothing/head/hardhat/cakehat", this.getTurf());
      this.qdel();
      return null;
    }
    const T = this.getTurf();
    let result: Item;
    const cooked = resolvedVars(this.type).cookedType;
    const cookedType = typeof cooked === "string" ? cooked : ((cooked as { $type?: string } | null)?.$type ?? null);
    if (cookedType) {
      result = world.spawn<Item>(cookedType, T);
      const mw = M as (Atom & { efficiency?: number }) | null;
      if (result instanceof Snack) this.initializeCookedFood(result, mw?.isType("/obj/machinery/microwave") ? (mw.efficiency ?? 0) : 1);
      SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, result.type);
    } else {
      result = world.spawn<Item>("/obj/item/reagent_containers/food/snacks/badrecipe", T);
      const mw = M as (Atom & { dirty?: number }) | null;
      if (mw?.isType("/obj/machinery/microwave") && (mw.dirty ?? 0) < 100) mw.dirty = (mw.dirty ?? 0) + 1;
    }
    this.qdel();
    return result;
  }

  /** initialize_cooked_food(): the cooked food starts empty, takes what the raw food had and gets its bonus reagents */
  initializeCookedFood(S: Snack, cookingEfficiency = 1) {
    S.reagents = new Reagents(S.volume, S);
    this.reagents.transferTo(S.reagents, this.reagents.total);
    for (const [rid, n] of Object.entries(S.bonusReagents ?? {})) {
      const amount = n * cookingEfficiency;
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") S.reagents.add(rid, amount, this.tastes ? { ...this.tastes } : null);
      else S.reagents.add(rid, amount);
    }
  }
  bitesize = 2;
  bitecount = 0;
  trash: string | null = null;
  junkiness = 0;
  bonusReagents: Record<string, number> | null = null;
  override volume = 50;

  /** CheckParts(): food made by crafting */
  override checkParts(parts: Atom[]): void {
    super.checkParts(parts);
    SSblackbox.recordFeedback(FeedbackType.Tally, "food_made", 1, this.type);
  }

  /** Nutriment and vitamins carry what the food tastes of */
  protected override addInitialReagents(): void {
    if (!this.tastes || !Object.keys(this.tastes).length) return super.addInitialReagents();
    for (const [rid, amount] of Object.entries(this.listReagents ?? {})) {
      if (rid === "/datum/reagent/consumable/nutriment" || rid === "/datum/reagent/consumable/nutriment/vitamin") this.reagents.add(rid, amount, { ...this.tastes });
      else this.reagents.add(rid, amount);
    }
  }

  override attackSelf(user: Mob) {
    void this.attack(user, user);
  }

  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (user.intent === Intent.Harm) return super.attack(target, user);
    if (!this.reagents.total) {
      user.toChat(`<span class='notice'>None of ${escapeHtml(this.name)} left, oh no!</span>`);
      this.qdel();
      return;
    }
    if (target instanceof Human && target.nutrition >= 550 && target === user && !(user as { traits?: Set<string> }).traits?.has("voracious")) {
      user.toChat(`<span class='warning'>You don't feel like eating any more junk food at the moment!</span>`);
      return;
    }
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(target.name)} ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(target))) return;
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} forces ${escapeHtml(target.name)} to eat ${escapeHtml(this.name)}!</span>`);
    } else {
      const fullness = target instanceof Human ? target.nutrition : 0;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} ${fullness < 50 ? "hungrily takes a bite out of" : fullness > 500 ? "unwillingly chews a bit of" : "takes a bite of"} ${escapeHtml(this.name)}.</span>`);
    }
    this.bite(target, user);
    // TRAIT_VORACIOUS: nom nom nom, half the click delay between bites
    if (target.hasTrait(Trait.Voracious)) user.changeNextMove(4);
  }

  /** food/checkLiked(): species (and quirk) food likes, with disgust and a mood */
  checkLiked(fraction: number, eater: Carbon) {
    if (!(eater instanceof Human) || this.lastCheck + 5000 > Date.now()) return;
    this.lastCheck = Date.now();
    const ft = this.foodtype;
    if (!eater.hasTrait(Trait.Ageusia)) {
      if (ft & eater.toxicFood) {
        eater.toChat("<span class='warning'>What the hell was that thing?!</span>");
        eater.disgust = Math.max(0, eater.disgust + 25 + 30 * fraction);
        world.events.emit("moodEvent", eater, "toxic_food", "disgusting_food");
      } else if (ft & eater.dislikedFood) {
        eater.toChat("<span class='notice'>That didn't taste very good...</span>");
        eater.disgust = Math.max(0, eater.disgust + 11 + 15 * fraction);
        world.events.emit("moodEvent", eater, "gross_food", "gross_food");
      } else if (ft & eater.likedFood) {
        eater.toChat("<span class='notice'>I love this taste!</span>");
        eater.disgust = Math.max(0, eater.disgust - 5 - 2.5 * fraction);
        world.events.emit("moodEvent", eater, "fav_food", "favorite_food");
      }
    } else if (ft & eater.toxicFood) {
      eater.toChat("<span class='warning'>You don't feel so good...</span>");
      eater.disgust = Math.max(0, eater.disgust + 25 + 30 * fraction);
    }
    if (ft & BREAKFAST && Date.now() - roundStartedAt < STOP_SERVING_BREAKFAST) world.events.emit("moodEvent", eater, "breakfast", "breakfast");
  }

  /** last_check_time: likes and dislikes are noticed at most every 5 seconds per food */
  lastCheck = 0;

  bite(eater: Carbon, user: Mob) {
    this.playSound("sound/items/eatfood.ogg", 30, true);
    this.checkLiked(Math.min(1, this.bitesize / Math.max(this.reagents.total, 0.01)), eater);
    if (this.foodtype & JUNKFOOD && eater instanceof Human && eater.nutrition > 450) eater.disgust += 5;
    logChem(user, eater, "fed food", this.reagents);
    this.reagents.transferTo(eater.reagents, this.bitesize, 1, true, false, ReagentMethod.Ingest);
    this.bitecount++;
    world.events.emit("foodEaten", this, eater, user);
    this.onConsume(eater);
    if (this.destroyed) return;
    if (!this.reagents.total) this.finishEating(eater, user);
  }

  /** On_Consume(): called after every bite (grown produce's genes react to being eaten) */
  onConsume(_eater: Carbon) {}

  finishEating(eater: Carbon, user: Mob) {
    if (this.trash) {
      const t = this.trash;
      const holder = this.holder;
      this.qdel();
      const trash = world.spawn<Item>(t, eater.getTurf());
      if (holder) holder.putInHands(trash);
      return;
    }
    this.qdel();
  }
}

export class Drink extends Food {
  override type = "/obj/item/reagent_containers/food/drinks";
  gulpSize = 5;
  isGlass = true;
  override volume = 50;
  override possibleTransferAmounts = [5, 10, 15, 20, 25, 30, 50];
  acceptsReagents = true;
  override async attack(target: Mob, user: Mob) {
    if (!(target instanceof Carbon)) return;
    if (!this.reagents.total) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is empty!</span>`);
      return;
    }
    // is_drainable(): a can with its tab still on
    if (!(this.reagentFlags & (1 << 3))) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s lid hasn't been opened!</span>`);
      return;
    }
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} attempts to feed ${escapeHtml(target.name)} the contents of ${escapeHtml(this.name)}.</span>`);
      if (!(await user.doMob(target))) return;
      target.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} fed ${escapeHtml(target.name)} the contents of ${escapeHtml(this.name)}.</span>`);
    } else user.toChat(`<span class='notice'>You swallow a gulp of ${escapeHtml(this.name)}.</span>`);
    const gulp = this.reagents.copy();
    gulp.removeAll(Math.max(0, gulp.total - this.gulpSize));
    gulp.reaction(target, ReagentMethod.Ingest);
    logChem(user, target, "fed drink", gulp);
    this.reagents.transferTo(target.reagents, this.gulpSize, 1);
    this.playSound("sound/items/drink.ogg", 30, true);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    GlassContainer.prototype.afterAttack.call(this, target, user, proximity);
  }
  override updateIconState() {
    // Drinking glasses take the look of whatever's in them, like the original glass_icon_state
    if (!this.isType("/obj/item/reagent_containers/food/drinks/drinkingglass")) return;
    const top = this.reagents?.majority();
    const def = top ? REAGENTS.get(top) : null;
    if (def?.glassIconState) {
      this.iconState = def.glassIconState;
      this.name = def.glassName ?? "glass of something";
      this.desc = def.glassDesc;
    } else {
      this.iconState = this.reagents?.total ? "glass_brown" : "glass_empty";
      this.name = this.reagents?.total ? "glass of ..what?" : "drinking glass";
    }
  }
}

registerType("/obj/item/reagent_containers", ReagentContainer);
registerType("/obj/item/reagent_containers/glass", GlassContainer);
registerType("/obj/item/reagent_containers/syringe", Syringe);
registerType("/obj/item/reagent_containers/hypospray", Hypospray);
registerType("/obj/item/reagent_containers/pill", Pill);
registerType("/obj/item/reagent_containers/spray", Spray);
registerType("/obj/item/reagent_containers/food", Food);
/** meat.dm's goliath slab: lava cooks it */
class GoliathSlab extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/meat/slab/goliath";
  override burn() {
    this.visibleMessage(`${escapeHtml(this.name)} finishes cooking!`);
    world.spawn("/obj/item/reagent_containers/food/snacks/meat/steak/goliath", this.loc);
    this.qdel();
  }
}

registerType("/obj/item/reagent_containers/food/snacks", Snack);
registerType("/obj/item/reagent_containers/food/snacks/meat/slab/goliath", GoliathSlab);
registerType("/obj/item/reagent_containers/food/drinks", Drink);
void prob;

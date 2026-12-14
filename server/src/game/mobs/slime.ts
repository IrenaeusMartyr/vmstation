// Slimes, ported from modules/mob/living/simple_animal/slime (slime.dm, life.dm, powers.dm, death.dm, emote.dm, say.dm
// and subtypes.dm) and _onclick/hud/slime.dm. Babies grow by feeding, evolve into adults, and adults split into four
// babies that may mutate into the next colour. Their AI hunts when hungry or angry, latches on and feeds, obeys friends
// who feed it plasma, sleeps in BZ and freezes in the cold. Xenobiology machines and extracts are in research/.
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { Fullscreen } from "../../engine/fullscreen";
import type { HudPacket } from "@vmstation/shared";
import { CARDINALS } from "@vmstation/shared";
import { SimpleAnimal } from "./simple";
import { Living } from "./living";
import { Carbon, Human } from "./human";
import { Mob, Stat, Intent } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Obj } from "../../engine/obj";
import { escapeHtml, type Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { returnAir } from "../atmos/air";
import { T0C } from "../atmos/gas";
import { htmlDecode, pick, prob, rand } from "../util";
import { Reagents } from "../reagents/holder";
import { SSblackbox, FeedbackType } from "../blackbox";
import { ActionCheck, InnateAction, actionsOf } from "../action";
import { EMOTE_HOOKS } from "../emotes";
import { addVerb } from "../verb_registry";
import { prompts } from "../input";
import { gameOptions } from "../gamemodes/game_options";

const e = escapeHtml;

export const SLIME_EVOLUTION_THRESHOLD = 10;
/** How many extracts of one modifier it takes to cross an adult's core */
export const SLIME_EXTRACT_CROSSING_REQUIRED = 10;

/** SLIME_FRIENDSHIP_*: the friendship each order takes */
enum Friendship {
  /** Min friendship to order it to follow */
  Follow = 3,
  /** Min friendship to order it to stop eating someone */
  StopEat = 5,
  /** Min friendship to order it to stop eating someone without it losing friendship */
  StopEatNoAngry = 7,
  /** Min friendship to order it to stop chasing someone (their target) */
  StopChase = 4,
  /** Min friendship to order it to stop chasing someone (their target) without it losing friendship */
  StopChaseNoAngry = 6,
  /** Min friendship to order it to stay */
  Stay = 3,
  /** Min friendship to order it to attack */
  Attack = 8,
}

/** The movespeed modifiers a slime gets from its reagents, its health and its temperature */
enum SlimeMovespeed {
  Reagent = "SLIME_REAGENT_MODIFIER",
  Health = "SLIME_HEALTH_MODIFIER",
  Temperature = "SLIME_TEMPERATURE_MODIFIER",
}

/** REAGENTS_METABOLISM */
const REAGENTS_METABOLISM = 0.4;

export const SLIME_COLOURS = ["rainbow", "grey", "purple", "metal", "orange", "blue", "dark blue", "dark purple", "yellow", "silver", "pink", "red",
  "gold", "green", "adamantine", "oil", "light pink", "bluespace", "cerulean", "sepia", "black", "pyrite"];

/** slime_name_regex: a name the slime still has from its colour, age and number */
const SLIME_NAME_REGEX = /\w+ (baby|adult) slime \(\d+\)/;

const INCOMPATIBLE = ["This subject is incompatible", "This subject does not have life energy", "This subject is empty",
  "I am not satisified", "I can not feed from this subject", "I do not feel nourished", "This subject is not food"];

const MUTATIONS: Record<string, string[]> = {
  // Tier 1
  grey: ["orange", "metal", "blue", "purple"],
  // Tier 2
  purple: ["dark purple", "dark blue", "green", "green"],
  metal: ["silver", "yellow", "gold", "gold"],
  orange: ["dark purple", "yellow", "red", "red"],
  blue: ["dark blue", "silver", "pink", "pink"],
  // Tier 3
  "dark blue": ["purple", "blue", "cerulean", "cerulean"],
  "dark purple": ["purple", "orange", "sepia", "sepia"],
  yellow: ["metal", "orange", "bluespace", "bluespace"],
  silver: ["metal", "blue", "pyrite", "pyrite"],
  // Tier 4
  pink: ["pink", "pink", "light pink", "light pink"],
  red: ["red", "red", "oil", "oil"],
  gold: ["gold", "gold", "adamantine", "adamantine"],
  green: ["green", "green", "black", "black"],
};
/** mutation_table(): the four colours a split can turn into; tier 5 only makes more of itself */
export function mutationTable(colour: string): string[] {
  return MUTATIONS[colour] ?? [colour, colour, colour, colour];
}

/** /datum/action/innate/slime */
abstract class SlimeAction extends InnateAction {
  override checkFlags = ActionCheck.Conscious;
  override iconIcon = "icons/mob/actions/actions_slime";
  override backgroundIconState = "bg_alien";
  /** needs_growth: only once it's grown enough to evolve or split */
  protected needsGrowth = false;
  override isAvailable(): boolean {
    if (!super.isAvailable()) return false;
    return !this.needsGrowth || (this.owner as Slime).amountGrown >= SLIME_EVOLUTION_THRESHOLD;
  }
}
/** /datum/action/innate/slime/feed */
class FeedAction extends SlimeAction {
  override name = "Feed";
  override buttonIconState = "slimeeat";
  override activate() {
    void (this.owner as Slime).feed();
  }
}
/** /datum/action/innate/slime/evolve: and once evolved, the button to split */
class EvolveAction extends SlimeAction {
  override name = "Evolve";
  override buttonIconState = "slimegrow";
  protected override needsGrowth = true;
  override activate() {
    const S = this.owner as Slime;
    S.evolve();
    if (S.isAdult) new ReproduceAction().grant(S);
  }
}
/** /datum/action/innate/slime/reproduce */
class ReproduceAction extends SlimeAction {
  override name = "Reproduce";
  override buttonIconState = "slimesplit";
  protected override needsGrowth = true;
  override activate() {
    (this.owner as Slime).reproduce();
  }
}

export class Slime extends SimpleAnimal {
  override type = "/mob/living/simple_animal/slime";
  isAdult = false;
  docile = false;
  /** the number of /obj/item/slime_extract's the slime has left inside */
  cores = 1;
  /** Chance of mutating, should be between 25 and 35 */
  mutationChance = 30;
  /** 1-10 controls how much electricity they are generating */
  powerlevel = 0;
  /** controls how long the slime has been overfed, if 10, grows or reproduces */
  amountGrown = 0;
  /** Used to understand when someone is talking to it */
  number = 0;
  /** AI variable - tells the slime to hunt this down */
  target: Living | null = null;
  /** AI variable - tells the slime to follow this person */
  leader: Mob | null = null;
  /** Determines if it's been attacked recently. Can be any number, is a cooloff-ish variable */
  attacked = 0;
  /** If set, the slime will attack and eat anything it comes in contact with */
  rabid = false;
  /** AI variable, cooloff-ish for how long it's going to stay in one place */
  holdingStill = 0;
  /** AI variable, cooloff-ish for how long it's going to follow its target */
  targetPatience = 0;
  /** Friends: not considered targets for feeding; passed down after splitting */
  friends = new Map<Mob, number>();
  /** Last phrase said near it and person who said it */
  speechBuffer: [Mob, string] | [] = [];
  /** To show its face */
  mood = "";
  /** So you can't shove a dozen mutators into a single slime */
  mutatorUsed = false;
  forceStasis = false;
  colour = "grey";
  coretype = "/obj/item/slime_extract/grey";
  slimeMutation: string[] = [];
  /** effectmod: what core modification is being used */
  effectmod = "";
  /** How many extracts of the modtype have been applied */
  applied = 0;
  nutrition = 700;
  /** create_reagents(100): slimes metabolise what they're injected with */
  reagents = new Reagents(100, this);
  // life.dm
  /** AIproc: the AI loop is running */
  private aiproc = false;
  /** Atkcool: attack cooldown */
  private atkcool = false;
  /** Tempstun: temporary temperature stuns */
  tempstun = false;
  /** if a slime has been hit with a freeze gun, or wrestled/attacked off a human, they become disciplined and don't attack anymore for a while */
  discipline = 0;
  /** SStun: stun variable */
  sstun = 0;
  /** discipline_slime() takes away MOBILITY_MOVE while it backs off */
  private backingOff = false;
  /** The face overlay regenerate_icons() last drew */
  private face = "";

  override initialize() {
    new FeedAction().grant(this);
    if (this.isAdult) {
      new ReproduceAction().grant(this);
      this.health = 200;
      this.maxHealth = 200;
    } else new EvolveAction().grant(this);
    super.initialize();
    this.setColour(this.colour);
    this.nutrition = 700;
  }

  override destroy() {
    for (const A of actionsOf(this)) A.remove(this);
    super.destroy();
  }

  // ---- looks ----
  setColour(newColour: string) {
    this.colour = newColour;
    this.updateName();
    this.slimeMutation = mutationTable(this.colour);
    this.coretype = `/obj/item/slime_extract/${this.colour.replace(/ /g, "")}`;
    this.regenerateIcons();
  }
  updateName() {
    if (SLIME_NAME_REGEX.test(this.name)) {
      this.number = rand(1, 1000);
      this.name = `${this.colour} ${this.isAdult ? "adult" : "baby"} slime (${this.number})`;
      this.realName = this.name;
    }
  }
  randomColour() {
    this.setColour(pick(SLIME_COLOURS));
  }
  regenerateIcons() {
    const iconText = `${this.colour} ${this.isAdult ? "adult" : "baby"} slime`;
    this.iconDead = `${iconText} dead`;
    this.face = "";
    if (this.stat !== Stat.Dead) {
      this.iconState = iconText;
      if (this.mood && !this.stat) this.face = this.mood;
    } else this.iconState = this.iconDead;
    this.updateIcon();
  }
  /** the face: aslime-<mood> */
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.face) o.push({ icon: "icons/mob/slimes", state: `aslime-${this.face}`, layer: 0.1 });
    return o;
  }

  /** on_reagent_change(): morphine slows slimes down, and frostoil makes them move VEEERRYYYYY slow */
  onReagentChange() {
    this.removeMovespeedModifier(SlimeMovespeed.Reagent);
    let amount = 0;
    if (this.reagents.has("/datum/reagent/medicine/morphine")) amount = 2;
    if (this.reagents.has("/datum/reagent/consumable/frostoil")) amount = 5;
    if (amount) this.addMovespeedModifier(SlimeMovespeed.Reagent, amount);
  }

  /** updatehealth(): slower the more it's hurt */
  override updateHealth() {
    super.updateHealth();
    let mod = 0;
    if (!this.hasTrait(Trait.IgnoreDamageSlowdown)) {
      const healthDeficiency = this.maxHealth - this.health;
      if (healthDeficiency >= 45) mod += healthDeficiency / 25;
      if (this.health <= 0) mod += 2;
    }
    this.addMovespeedModifier(SlimeMovespeed.Health, mod);
    // update_health_hud(): the brute overlay by how hurt it is
    const { severity } = this.healthHudState();
    if (severity > 0) this.overlayFullscreen("brute", Fullscreen.Brute, severity);
    else this.clearFullscreen("brute");
  }

  /** update_health_hud(): /obj/screen/healths/slime, and the brute overlay by how hurt it is */
  private healthHudState(): { state: string; severity: number } {
    const healthpercent = (this.health / this.maxHealth) * 100;
    if (healthpercent >= 100) return { state: "slime_health0", severity: 0 };
    if (healthpercent >= 80) return { state: "slime_health1", severity: 1 };
    if (healthpercent >= 60) return { state: "slime_health2", severity: 2 };
    if (healthpercent >= 40) return { state: "slime_health3", severity: 3 };
    if (healthpercent >= 20) return { state: "slime_health4", severity: 4 };
    if (healthpercent >= 1) return { state: "slime_health5", severity: 5 };
    return { state: "slime_health7", severity: 6 };
  }
  override hudData(): HudPacket {
    const { state, severity } = this.healthHudState();
    return {
      kind: "slime",
      intent: this.intent,
      health: { state, value: Math.round((this.health / this.maxHealth) * 100) },
      actions: this.actionButtons(),
      alerts: this.thrownAlerts(),
    };
  }

  /** adjust_bodytemperature(): supercharged when hot, slow in the cold */
  override adjustBodytemperature(amount: number, minTemp = 0, maxTemp = Infinity) {
    super.adjustBodytemperature(amount, minTemp, maxTemp);
    let mod = 0;
    // 135 F or 57.08 C: slimes become supercharged at high temperatures
    if (this.bodytemperature >= 330.23) mod = -1;
    else if (this.bodytemperature < 283.222) mod = ((283.222 - this.bodytemperature) / 10) * 1.75;
    if (mod) this.addMovespeedModifier(SlimeMovespeed.Temperature, mod);
  }

  /** ObjBump(): a hungry charged slime may attack the window or grille in its way */
  override objBump(O: Obj): boolean {
    if (!this.client && this.powerlevel > 0) {
      let probab = 10;
      if (this.powerlevel <= 2) probab = 20;
      else if (this.powerlevel <= 4) probab = 30;
      else if (this.powerlevel <= 6) probab = 40;
      else if (this.powerlevel <= 8) probab = 60;
      else if (this.powerlevel === 9) probab = 70;
      else if (this.powerlevel === 10) probab = 95;
      if (prob(probab) && (O.isType("/obj/structure/window") || O.isType("/obj/structure/grille"))) {
        if (this.nutrition <= this.hungerNutrition() && !this.atkcool && (this.isAdult || prob(5))) {
          O.attackSlime(this);
          this.coolAttack();
        }
      }
    }
    return super.objBump(O);
  }

  /** Process_Spacemove(): slimes never drift */
  processSpacemoveOverride(): boolean {
    return true;
  }

  override statTabs() {
    const tabs = super.statTabs();
    const lines: [string, string][] = [];
    if (!this.docile) lines.push(["", `Nutrition: ${this.nutrition}/${this.maxNutrition()}`]);
    if (this.amountGrown >= SLIME_EVOLUTION_THRESHOLD) lines.push(["", this.isAdult ? "You can reproduce!" : "You can evolve!"]);
    lines.push(["", this.stat === Stat.Unconscious ? "You are knocked out by high levels of BZ!" : `Power Level: ${this.powerlevel}`]);
    const s = tabs.find((t) => t.name === "Status");
    if (s) s.lines.push(...lines);
    else tabs.unshift({ name: "Status", lines });
    return tabs;
  }

  /** adjustFireLoss(): burns heal them */
  override adjustFireLoss(amount: number, update = true, forced = false) {
    if (!forced) amount = -Math.abs(amount);
    return super.adjustFireLoss(amount, update, forced);
  }

  /** bullet_act(): it's been attacked; a burning projectile's damage heals it through adjustFireLoss() */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    this.attacked += 10;
    let r: BulletAct | false = false;
    if (P.damageType === "fire") {
      // fire projectiles heals slimes
      this.adjustBruteLoss(-Math.abs(P.damage));
      P.onHit(this);
    } else r = super.bulletAct(P, defZone);
    return r || BulletAct.Block;
  }

  /** emp_act(): oh no, the power! */
  override empAct(severity: number) {
    super.empAct(severity);
    this.powerlevel = 0;
  }

  /** MouseDrop(): a player slime dragging itself onto something it can feed on */
  override mouseDragTo(over: Atom, user: Mob): boolean {
    if (over instanceof Living && over !== this && user === this && this.canFeedOn(over)) this.feedOn(over);
    return super.mouseDragTo(over, user);
  }

  /** start_pulling(): slimes can't pull */
  override startPulling(): boolean {
    return false;
  }

  // ---- being attacked (slime.dm) ----
  /** UnarmedAttack(): attack_slime() */
  override unarmedAttack(A: Atom, _proximity: boolean) {
    A.attackSlime(this);
  }

  /** attack_slime(): another slime pulls it off, steals its nutrition and heals itself */
  override attackSlime(M: Slime): boolean {
    // successful slime attack
    if (!super.attackSlime(M)) return false;
    if (M === this) return false;
    if (this.buckledTo) {
      this.feedstop(true);
      this.visibleMessage(`<span class='danger'>${e(M.name)} pulls ${e(this.name)} off!</span>`, `<span class='danger'>You pull ${e(this.name)} off!</span>`);
      return false;
    }
    this.attacked += 5;
    // steal some nutrition. negval handled in life()
    if (this.nutrition >= 100) {
      this.nutrition -= 50 + 40 * Number(M.isAdult);
      M.addNutrition(50 + 40 * Number(M.isAdult));
    }
    if (this.health > 0) M.adjustBruteLoss(-10 + -10 * Number(M.isAdult));
    return false;
  }

  override attackAnimal(M: SimpleAnimal): boolean {
    const r = super.attackAnimal(M);
    if (r) this.attacked += 10;
    return r;
  }

  /** attack_paw(): a successful monkey bite */
  override attackPaw(M: Mob): boolean {
    const r = super.attackPaw(M);
    if (r) this.attacked += 10;
    return r;
  }

  /** attack_hulk(): a punch that disciplines it */
  override attackHulk(user: Mob, doesAttackAnimation = false): boolean {
    if (user.intent !== Intent.Harm) return false;
    this.disciplineSlime(user);
    return super.attackHulk(user, doesAttackAnimation);
  }

  /** attack_hand(): wrestling it off whoever it's feeding on, or a hand that counts as an attack */
  override attackHand(M: Mob) {
    const victim = this.buckledTo;
    if (victim) {
      M.doAttackAnimation(this, null, "disarm");
      if (victim === M) {
        if (prob(60)) {
          M.visibleMessage(`<span class='warning'>${e(M.name)} attempts to wrestle ${e(this.name)} off!</span>`, `<span class='danger'>You attempt to wrestle ${e(this.name)} off!</span>`);
          this.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
        } else {
          M.visibleMessage(`<span class='warning'>${e(M.name)} manages to wrestle ${e(this.name)} off!</span>`, `<span class='notice'>You manage to wrestle ${e(this.name)} off!</span>`);
          this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
          this.disciplineSlime(M);
        }
      } else if (prob(30)) {
        victim.visibleMessage(`<span class='warning'>${e(M.name)} attempts to wrestle ${e(this.name)} off of ${e(victim.name)}!</span>`, `<span class='warning'>${e(M.name)} attempts to wrestle ${e(this.name)} off of you!</span>`);
        this.playSound("sound/weapons/punchmiss.ogg", 25, true, -1);
      } else {
        victim.visibleMessage(`<span class='warning'>${e(M.name)} manages to wrestle ${e(this.name)} off of ${e(victim.name)}!</span>`, `<span class='notice'>${e(M.name)} manage to wrestle ${e(this.name)} off of you!</span>`);
        this.playSound("sound/weapons/thudswoosh.ogg", 50, true, -1);
        this.disciplineSlime(M);
      }
      return true;
    }
    if (this.stat === Stat.Dead && Living.surgeryStep(M, this, () => {})) return true;
    // successful attack
    if (super.attackHand(M)) this.attacked += 10;
    return true;
  }

  /** attackby(): plasma makes friends, weapons may pass through or discipline it, and a bio bag feeds it extracts */
  override attackBy(W: Item, user: Mob) {
    if (this.stat === Stat.Dead && Living.surgeryStep(user, this, () => {})) return true;
    // Let's you feed slimes plasma
    if (W.isType("/obj/item/stack/sheet/mineral/plasma") && !this.stat) {
      this.friends.set(user, (this.friends.get(user) ?? 0) + 1);
      user.toChat("<span class='notice'>You feed the slime the plasma. It chirps happily.</span>");
      (W as Item & { use(n: number): boolean }).use(1);
      return true;
    }
    if (W.force > 0) {
      this.attacked += 10;
      if (prob(25)) {
        user.doAttackAnimation(this);
        user.changeNextMove(8);
        user.toChat(`<span class='danger'>${e(W.name)} passes right through ${e(this.name)}!</span>`);
        return true;
      }
      // wow, buddy, why am I getting attacked??
      if (this.discipline && prob(50)) this.discipline = 0;
    }
    if (W.force >= 3) {
      const forceEffect = this.isAdult ? Math.floor(W.force / 2) : 2 * W.force;
      if (prob(10 + forceEffect)) this.disciplineSlime(user);
    }
    if (W.isType("/obj/item/storage/bag/bio")) {
      this.feedBag(W, user);
      return true;
    }
    return super.attackBy(W, user);
  }

  /** A bio bag feeds it every extract of its core modification it holds, as many as it takes */
  private feedBag(P: Item, user: Mob) {
    if (!this.effectmod) return user.toChat("<span class='warning'>The slime is not currently being mutated.</span>");
    let hasOutput = false;
    let hasFound = false;
    for (const S of [...P.contents]) {
      if (S.isType("/obj/item/slime_extract") && (S as Item & { effectmod: string }).effectmod === this.effectmod) {
        S.qdel();
        this.applied++;
        hasFound = true;
      }
      if (this.applied >= SLIME_EXTRACT_CROSSING_REQUIRED) {
        user.toChat("<span class='notice'>You feed the slime as many of the extracts from the bag as you can, and it mutates!</span>");
        this.playSound("sound/effects/attackblob.ogg", 50, true);
        this.spawnCorecross();
        hasOutput = true;
        break;
      }
    }
    if (hasOutput) return;
    if (!hasFound) return user.toChat("<span class='warning'>There are no extracts in the bag that this slime will accept!</span>");
    user.toChat("<span class='notice'>You feed the slime some extracts from the bag.</span>");
    this.playSound("sound/effects/attackblob.ogg", 50, true);
  }

  /** spawn_corecross(): the crossbreed of its colour and modification, if there is one, and the slime is gone */
  spawnCorecross() {
    this.visibleMessage(`<span class='danger'>${e(this.name)} shudders, its mutated core consuming the rest of its body!</span>`);
    this.playSound("sound/magic/smoke.ogg", 50, true);
    const crosspath = subtypesOf("/obj/item/slimecross").find((X) => {
      const v = resolvedVars(X);
      return v.colour === this.colour && v.effect === this.effectmod;
    });
    if (crosspath) world.spawn(crosspath, this.loc);
    else this.visibleMessage("<span class='warning'>The mutated core shudders, and collapses into a puddle, unable to maintain its form.</span>");
    this.qdel();
  }

  /** apply_water(): water hurts, and like cats, it gives up the chase */
  applyWater() {
    this.adjustBruteLoss(rand(15, 20));
    if (!this.client && this.target) {
      this.target = null;
      this.discipline++;
    }
  }

  override examine(_user: Mob) {
    const l: string[] = [`<span class='info'>*---------*<br>This is ${/^[aeiou]/i.test(this.name) ? "an" : "a"} <em>${e(this.name)}</em>!`];
    if (this.stat === Stat.Dead) l.push("<span class='deadsay'>It is limp and unresponsive.</span>");
    else {
      // Slime stasis
      if (this.stat === Stat.Unconscious) l.push("<span class='deadsay'>It appears to be alive but unresponsive.</span>");
      if (this.getBruteLoss()) l.push(`<span class='warning'>${this.getBruteLoss() < 40 ? "It has some punctures in its flesh!" : "<B>It has severe punctures and tears in its flesh!</B>"}</span>`);
      const p = this.powerlevel;
      if (p >= 2 && p <= 3) l.push("It is flickering gently with a little electrical activity.");
      else if (p >= 4 && p <= 5) l.push("It is glowing gently with moderate levels of electrical activity.");
      else if (p >= 6 && p <= 9) l.push("<span class='warning'>It is glowing brightly with high levels of electrical activity.</span>");
      else if (p === 10) l.push("<span class='warning'><B>It is radiating with massive levels of electrical activity!</B></span>");
    }
    l.push("*---------*</span>");
    return l;
  }

  /** discipline_slime(): it calms down, lets go, and backs off twice */
  disciplineSlime(user: Mob | null) {
    if (this.stat) return;
    if (prob(80) && !this.client) {
      this.discipline++;
      if (!this.isAdult && this.discipline === 1) this.attacked = 0;
    }
    this.target = null;
    // we unbuckle the slime from the mob it latched onto
    if (this.buckledTo) this.feedstop(true);
    this.sstun = world.time + rand(20, 60);
    this.backingOff = true;
    if (user) this.stepAway(user, 15);
    this.addTimer(() => {
      if (user) this.stepAway(user, 15);
      this.backingOff = false;
      this.updateMobility();
    }, 3);
  }

  /** mobility_flags & MOBILITY_MOVE: not while backing off, or frozen in the cold unless it's eating */
  override canMove() {
    if (this.backingOff) return false;
    if (this.tempstun && !this.buckledTo) return false;
    return super.canMove();
  }

  // ---- life (life.dm) ----
  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead) return;
    // handle_status_effects()
    if (prob(30) && !this.stat) this.adjustBruteLoss(-1);
    if (this.buckledTo) this.handleFeeding();
    // Slimes in stasis don't lose nutrition, don't change mood and don't respond to speech
    if (!this.stat) {
      this.handleNutrition();
      // Stop if the slime split during handle_nutrition()
      if (this.destroyed) return;
      // Slimes are such snowflakes
      this.reagents.removeAll(0.5 * REAGENTS_METABOLISM * (this.reagents.list.length ?? 0));
      this.handleTargets();
      if (!this.userkey) {
        this.handleMood();
        this.handleSpeech();
      }
    }
  }

  // Unlike most of the simple animals, slimes support UNCONSCIOUS
  override updateStat() {
    if (this.stat === Stat.Unconscious && this.health > 0) return;
    super.updateStat();
  }

  /** handle_environment(): its temperature, the cold's stun and damage, and BZ stasis */
  override handleEnvironment(_seconds: number) {
    const T = this.getTurf();
    if (!T) return;
    const environment = (this.loc as (Atom & { returnAir?(): ReturnType<typeof returnAir> | null }) | null)?.returnAir?.() ?? returnAir(T);
    const locTemp = this.getTemperature(environment);
    this.adjustBodytemperature(this.adjustBodyTemperature(this.bodytemperature, locTemp, 1));
    // start calculating temperature damage etc
    if (this.bodytemperature < T0C + 5) {
      // stun temperature
      if (this.bodytemperature <= T0C - 40) this.tempstun = true;
      // hurt temperature
      if (this.bodytemperature <= T0C - 50) {
        // sqrting negative numbers is bad
        if (this.bodytemperature <= 50) this.adjustBruteLoss(200);
        else this.adjustBruteLoss(Math.round(Math.sqrt(this.bodytemperature)) * 2);
      }
    } else this.tempstun = false;
    if (this.stat !== Stat.Dead) {
      const total = environment.totalMoles();
      const bzPercentage = environment.get("bz") ? environment.get("bz") / total : 0;
      const stasis = (bzPercentage >= 0.05 && this.bodytemperature < T0C + 100) || this.forceStasis;
      if (this.stat === Stat.Conscious && stasis) {
        this.toChat("<span class='danger'>Nerve gas in the air has put you in stasis!</span>");
        this.stat = Stat.Unconscious;
        this.powerlevel = 0;
        this.rabid = false;
        this.updateMobility();
        this.regenerateIcons();
      } else if (this.stat === Stat.Unconscious && !stasis) {
        this.toChat("<span class='notice'>You wake up from the stasis.</span>");
        this.stat = Stat.Conscious;
        this.updateMobility();
        this.regenerateIcons();
      }
    }
    this.updateHealth();
  }

  /** adjust_body_temperature(): a tenth of the way to the room, or a fifth when it's more than 50 degrees off */
  private adjustBodyTemperature(current: number, locTemp: number, boost: number) {
    let temperature = current;
    const difference = Math.abs(current - locTemp);
    const increments = difference > 50 ? difference / 5 : difference / 10;
    const change = increments * boost;
    if (current < locTemp) temperature = Math.min(locTemp, temperature + change);
    else if (current > locTemp) temperature = Math.max(locTemp, temperature - change);
    return temperature - current;
  }

  /** handle_feeding(): draining whoever it's latched onto */
  handleFeeding() {
    const M = this.buckledTo;
    if (!(M instanceof Mob)) return;
    // it lets go, but it isn't done with the meal yet
    if (this.stat) this.feedstop(true);
    // our victim died
    if (M.stat === Stat.Dead) {
      if (!this.client) {
        if (!this.rabid && !this.attacked && M.lAssailant && M.lAssailant !== M && prob(50)) this.friends.set(M.lAssailant, (this.friends.get(M.lAssailant) ?? 0) + 1);
      } else this.toChat("<i>This subject does not have a strong enough life energy anymore...</i>");
      // we go rabid after finishing to feed on a human with a client
      if (M.client && M instanceof Human && prob(85)) this.rabid = true;
      this.feedstop();
      return;
    }
    if (M instanceof Carbon) {
      M.adjustCloneLoss(rand(2, 4));
      M.adjustToxLoss(rand(1, 2));
      if (prob(10) && M.client) {
        M.toChat(`<span class='userdanger'>${pick(["You can feel your body becoming weak!", "You feel like you're about to die!", "You feel every part of your body screaming in agony!",
          "A low, rolling pain passes through your body!", "Your body feels as if it's falling apart!", "You feel extremely weak!", "A sharp, deep pain bathes every inch of your body!"])}</span>`);
      }
    } else if (M instanceof SimpleAnimal) {
      // total damage done to this unfortunate animal
      let totaldamage = 0;
      totaldamage += M.adjustCloneLoss(rand(2, 4));
      totaldamage += M.adjustToxLoss(rand(1, 2));
      // if we did no (or negative!) damage to it, stop
      if (totaldamage <= 0) {
        this.feedstop(false, false);
        return;
      }
    } else {
      this.feedstop(false, false);
      return;
    }
    this.addNutrition(rand(7, 15) * gameOptions.damageMultiplier);
    // Heal yourself
    this.adjustBruteLoss(-3);
  }

  handleNutrition() {
    // God as my witness, I will never go hungry again
    if (this.docile) {
      this.nutrition = 700;
      return;
    }
    if (prob(15)) this.nutrition -= 1 + Number(this.isAdult);
    if (this.nutrition <= 0) {
      this.nutrition = 0;
      if (prob(75)) this.adjustBruteLoss(rand(0, 5));
    } else if (this.nutrition >= this.growNutrition() && this.amountGrown < SLIME_EVOLUTION_THRESHOLD) {
      this.nutrition -= 20;
      this.amountGrown++;
      this.updateHud();
    }
    if (this.amountGrown >= SLIME_EVOLUTION_THRESHOLD && !this.buckledTo && !this.target && !this.userkey) {
      if (this.isAdult) this.reproduce();
      else this.evolve();
    }
  }

  addNutrition(nutritionToAdd = 0) {
    this.nutrition = Math.min(this.nutrition + nutritionToAdd, this.maxNutrition());
    if (this.nutrition >= this.growNutrition()) {
      if (this.powerlevel < 10 && prob(30 - this.powerlevel * 2)) this.powerlevel++;
    } else if (this.nutrition >= this.hungerNutrition() + 100) {
      // can't get power levels unless you're a bit above hunger level
      if (this.powerlevel < 5 && prob(25 - this.powerlevel * 5)) this.powerlevel++;
    }
  }

  /** hungry: 2 starving, 1 hungry (or a quarter of the time below growing), 0 full */
  private hunger(): number {
    if (this.nutrition < this.starveNutrition()) return 2;
    if ((this.nutrition < this.growNutrition() && prob(25)) || this.nutrition < this.hungerNutrition()) return 1;
    return 0;
  }

  handleTargets() {
    this.updateMobility();
    if (this.attacked > 50) this.attacked = 50;
    if (this.attacked > 0) this.attacked--;
    if (this.discipline > 0) {
      if (this.discipline >= 5 && this.rabid && prob(60)) this.rabid = false;
      if (prob(10)) this.discipline--;
    }
    if (this.client) return;
    if (!this.canMove()) return;
    // if it's eating someone already, continue eating!
    if (this.buckledTo) return;
    if (this.target) {
      --this.targetPatience;
      // Tired of chasing or something draws out attention
      if (this.targetPatience <= 0 || this.sstun > world.time || this.discipline || this.attacked || this.docile) {
        this.targetPatience = 0;
        this.target = null;
      }
    }
    if (this.aiproc && this.sstun > world.time) return;
    const hungry = this.hunger();
    // if a slime is starving, it starts losing its friends
    if (hungry === 2 && !this.client && this.friends.size > 0 && prob(1)) {
      const nofriend = pick([...this.friends.keys()]);
      this.friends.set(nofriend, (this.friends.get(nofriend) ?? 0) - 1);
    }
    if (!this.target) {
      // Only add to the list if we need to
      if ((this.willHunt() && hungry) || this.attacked || this.rabid) {
        const targets: Living[] = [];
        for (const L of world.mobsInView(this, 7)) {
          if (!(L instanceof Living)) continue;
          // Ignore other slimes and dead mobs
          if (L instanceof Slime || L.stat === Stat.Dead) continue;
          // No eating friends!
          if (this.friends.has(L)) continue;
          // slimes are neutral so other mobs not target them, but they can target neutral mobs
          if (this.faction.some((F) => F !== "neutral" && L.faction.includes(F))) continue;
          // They can't eat silicons, but they can glomp them in defence
          if (L.isType("/mob/living/silicon") && (this.rabid || this.attacked)) targets.push(L);
          // Ignore slime(wo)men
          if (L instanceof Human && L.species.ignoredBy?.includes(this.type)) continue;
          // Only one slime can latch on at a time.
          if (L.buckledMobs.some((b) => b instanceof Slime)) continue;
          targets.push(L);
        }
        if (targets.length > 0) {
          // I am attacked and am fighting back or so hungry I don't even care
          if (this.attacked || this.rabid || hungry === 2) this.target = targets[0];
          else {
            for (const C of targets) {
              if (!(C instanceof Carbon)) continue;
              if (!this.discipline && prob(5) && (C instanceof Human || C.isType("/mob/living/carbon/alien/humanoid"))) {
                this.target = C;
                break;
              }
              if (C.isType("/mob/living/carbon/alien/larva") || C.isType("/mob/living/carbon/monkey")) {
                this.target = C;
                break;
              }
            }
          }
        }
      }
      if (this.target) {
        this.targetPatience = rand(5, 7);
        if (this.isAdult) this.targetPatience += 3;
      }
    }
    // If we have no target, we are wandering or following orders
    if (!this.target) {
      if (this.leader) {
        if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - 1, 0);
        else if (this.canMove() && this.loc?.isTurf()) this.stepTo(this.leader);
      } else if (hungry) {
        if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - hungry, 0);
        else if (this.canMove() && this.loc?.isTurf() && prob(50)) this.step(pick(CARDINALS));
      } else if (this.holdingStill) this.holdingStill = Math.max(this.holdingStill - 1, 0);
      else if (this.docile && this.pulledBy) this.holdingStill = 10;
      else if (this.canMove() && this.loc?.isTurf() && prob(33)) this.step(pick(CARDINALS));
    } else if (!this.aiproc) void this.aiProcess();
  }

  /** handle_automated_movement(): slime random movement is currently handled in handle_targets() */
  override handleAutomatedMovement() {
    return undefined;
  }
  /** handle_automated_speech(): slime random speech is currently handled in handle_speech() */
  override handleAutomatedSpeech() {}

  /** will_hunt(): check for being stopped from feeding and chasing */
  willHunt(hunger = -1) {
    if (this.docile) return false;
    if (hunger === 2 || this.rabid || this.attacked) return true;
    if (this.leader) return false;
    if (this.holdingStill) return false;
    return true;
  }

  /** AIprocess(): the master AI process, chasing the target and latching on about as fast as a player slime could */
  async aiProcess() {
    if (this.aiproc || this.stat || this.client) return;
    const hungry = this.hunger();
    this.aiproc = true;
    while (this.aiproc && (this.stat as Stat) !== Stat.Dead && (this.attacked || hungry || this.rabid || this.buckledTo)) {
      // also covers buckling
      if (!this.canMove()) break;
      const T = this.target;
      if (!T || this.client) break;
      if (T.health <= -70 || T.stat === Stat.Dead) {
        this.target = null;
        this.aiproc = false;
        break;
      }
      if (T.buckledMobs.some((b) => b instanceof Slime)) {
        this.target = null;
        this.aiproc = false;
        break;
      }
      if (world.mobsInView(this, 1).includes(T)) {
        // If they're not able to be fed upon, ignore them.
        if (!this.canFeedOn(T)) {
          if (!this.atkcool) {
            this.coolAttack();
            if (T.adjacent(this)) T.attackSlime(this);
          }
          break;
        }
        if (!T.lying && prob(80)) {
          if (T.client && T.health >= 20) {
            if (!this.atkcool) {
              this.coolAttack();
              if (T.adjacent(this)) T.attackSlime(this);
            }
          } else if (!this.atkcool && T.adjacent(this)) this.feedOn(T);
        } else if (!this.atkcool && T.adjacent(this)) this.feedOn(T);
      } else if (world.mobsInView(this, 7).includes(T)) {
        if (!T.adjacent(this)) this.stepTo(T);
      } else {
        this.target = null;
        this.aiproc = false;
        break;
      }
      let sleeptime = this.movementDelay();
      if (sleeptime <= 0) sleeptime = 1;
      // this is about as fast as a player slime can go
      await new Promise<void>((r) => this.addTimer(r, sleeptime + 2));
    }
    this.aiproc = false;
  }
  /** Atkcool for 4.5 seconds */
  private coolAttack() {
    this.atkcool = true;
    this.addTimer(() => (this.atkcool = false), 45);
  }

  handleMood() {
    let newmood = "";
    if (this.rabid || this.attacked) newmood = "angry";
    else if (this.docile) newmood = ":3";
    else if (this.target) newmood = "mischievous";
    if (!newmood) {
      if (this.discipline && prob(25)) newmood = "pout";
      else if (prob(1)) newmood = pick(["sad", ":3", "pout"]);
    }
    if ((this.mood === "sad" || this.mood === ":3" || this.mood === "pout") && !newmood && prob(75)) newmood = this.mood;
    // This is so we don't redraw them every time
    if (newmood !== this.mood) {
      this.mood = newmood;
      this.regenerateIcons();
    }
  }

  /** Hear(): a friend talking near it (not over the radio) is remembered, all of what it heard lowercased */
  heardMessage(message: string, speaker: Atom, radioFreq: number) {
    if (speaker !== this && !radioFreq && !this.stat && speaker instanceof Mob && this.friends.has(speaker)) this.speechBuffer = [speaker, htmlDecode(message).toLowerCase()];
  }

  handleSpeech() {
    // Speech understanding starts here
    let toSay = "";
    const f = (m: Mob | null) => (m ? this.friends.get(m) ?? 0 : 0);
    if (this.speechBuffer.length) {
      // Who said it, and what did they say?
      const [who, phrase] = this.speechBuffer as [Mob, string];
      // Talking to us
      if (phrase.includes(String(this.number)) || phrase.includes("slimes")) {
        if (phrase.includes("hello") || phrase.includes("hi")) toSay = pick(["Hello...", "Hi..."]);
        else if (phrase.includes("follow")) {
          if (this.leader) {
            // Already following him
            if (this.leader === who) toSay = pick(["Yes...", "Lead...", "Follow..."]);
            else if (f(who) > f(this.leader)) {
              // VIVA
              this.leader = who;
              toSay = `Yes... I follow ${who.name}...`;
            } else toSay = `No... I follow ${this.leader.name}...`;
          } else if (f(who) >= Friendship.Follow) {
            this.leader = who;
            toSay = "I follow...";
          } else toSay = pick(["No...", "I no follow..."]); // Not friendly enough
        } else if (phrase.includes("stop")) {
          if (this.buckledTo) {
            // We are asked to stop feeding
            if (f(who) >= Friendship.StopEat) {
              this.feedstop();
              this.target = null;
              if (f(who) < Friendship.StopEatNoAngry) {
                this.friends.set(who, f(who) - 1);
                toSay = "Grrr..."; // I'm angry but I do it
              } else toSay = "Fine...";
            }
          } else if (this.target) {
            // We are asked to stop chasing
            if (f(who) >= Friendship.StopChase) {
              this.target = null;
              if (f(who) < Friendship.StopChaseNoAngry) {
                this.friends.set(who, f(who) - 1);
                toSay = "Grrr..."; // I'm angry but I do it
              } else toSay = "Fine...";
            }
          } else if (this.leader) {
            // We are asked to stop following
            if (this.leader === who) {
              toSay = "Yes... I stay...";
              this.leader = null;
            } else if (f(who) > f(this.leader)) {
              this.leader = null;
              toSay = "Yes... I stop...";
            } else toSay = "No... keep follow...";
          }
        } else if (phrase.includes("stay")) {
          if (this.leader) {
            if (this.leader === who) {
              this.holdingStill = f(who) * 10;
              toSay = "Yes... stay...";
            } else if (f(who) > f(this.leader)) {
              this.holdingStill = (f(who) - f(this.leader)) * 10;
              toSay = "Yes... stay...";
            } else toSay = "No... keep follow...";
          } else if (f(who) >= Friendship.Stay) {
            this.holdingStill = f(who) * 10;
            toSay = "Yes... stay...";
          } else toSay = "No... won't stay...";
        } else if (phrase.includes("attack")) {
          if (this.rabid && prob(20) && who instanceof Living) {
            this.target = who;
            // Wake up the slime's Target AI, needed otherwise this doesn't work
            void this.aiProcess();
            toSay = "ATTACK!?!?";
          } else if (f(who) >= Friendship.Attack) {
            for (const L of world.mobsInView(this, 7)) {
              if (!(L instanceof Living) || L === this || L === who) continue;
              if (!phrase.includes(L.name.toLowerCase())) continue;
              if (L instanceof Slime) {
                toSay = `NO... ${L.name} slime friend`;
                // Don't ask a slime to attack its friend
                this.friends.set(who, f(who) - 1);
              } else if (f(L) < 1) {
                this.target = L;
                // Wake up the slime's Target AI, needed otherwise this doesn't work
                void this.aiProcess();
                toSay = `Ok... I attack ${L.name}`;
              } else {
                toSay = `No... like ${L.name} ...`;
                // Don't ask a slime to attack its friend
                this.friends.set(who, f(who) - 1);
              }
              break;
            }
          } else toSay = "No... no listen";
        }
      }
      this.speechBuffer = [];
    }
    // Speech starts here
    if (toSay) {
      this.say(toSay);
      return;
    }
    if (prob(1)) {
      this.emote(pick(["bounce", "sway", "light", "vibrate", "jiggle"]), false);
      return;
    }
    let t = 10;
    let slimesNear = 0;
    let deadSlimes = 0;
    const friendsNear: Mob[] = [];
    for (const L of world.mobsInView(this, 7)) {
      if (!(L instanceof Living)) continue;
      if (L instanceof Slime && L !== this) {
        ++slimesNear;
        if (L.stat === Stat.Dead) ++deadSlimes;
      }
      if (this.friends.has(L)) {
        t += 20;
        friendsNear.push(L);
      }
    }
    if (this.nutrition < this.hungerNutrition()) t += 10;
    if (this.nutrition < this.starveNutrition()) t += 10;
    if (!(prob(2) && prob(t))) return;
    const phrases: string[] = [];
    if (this.target) phrases.push(`${this.target.name}... look yummy...`);
    if (this.nutrition < this.starveNutrition()) phrases.push("So... hungry...", "Very... hungry...", "Need... food...", "Must... eat...");
    else if (this.nutrition < this.hungerNutrition()) phrases.push("Hungry...", "Where food?", "I want to eat...");
    phrases.push("Rawr...", "Blop...", "Blorble...");
    if (this.rabid || this.attacked) phrases.push("Hrr...", "Nhuu...", "Unn...");
    if (this.mood === ":3") phrases.push("Purr...");
    if (this.attacked) phrases.push("Grrr...");
    if (this.bodytemperature < T0C) phrases.push("Cold...");
    if (this.bodytemperature < T0C - 30) phrases.push("So... cold...", "Very... cold...");
    if (this.bodytemperature < T0C - 50) phrases.push("...", "C... c...");
    if (this.buckledTo) phrases.push("Nom...", "Yummy...");
    if (this.powerlevel > 3) phrases.push("Bzzz...");
    if (this.powerlevel > 5) phrases.push("Zap...");
    if (this.powerlevel > 8) phrases.push("Zap... Bzz...");
    if (this.mood === "sad") phrases.push("Bored...");
    if (slimesNear) phrases.push("Slime friend...");
    if (slimesNear > 1) phrases.push("Slime friends...");
    if (deadSlimes) phrases.push("What happened?");
    if (!slimesNear) phrases.push("Lonely...");
    for (const M of friendsNear) {
      phrases.push(`${M.name}... friend...`);
      if (this.nutrition < this.hungerNutrition()) phrases.push(`${M.name}... feed me...`);
    }
    if (!this.stat) this.say(pick(phrases));
  }

  /** get_max_nutrition(): can't go above it */
  maxNutrition() {
    return this.isAdult ? 1200 : 1000;
  }
  /** get_grow_nutrition(): above it we grow, below it we can eat */
  growNutrition() {
    return this.isAdult ? 1000 : 800;
  }
  /** get_hunger_nutrition(): below it we will always eat */
  hungerNutrition() {
    return this.isAdult ? 600 : 500;
  }
  /** get_starve_nutrition(): below it we will eat before everything else */
  starveNutrition() {
    return this.isAdult ? 300 : 200;
  }

  // ---- powers (powers.dm) ----
  /** Feed(): latch onto (or let go of) something next to it */
  async feed() {
    if (this.stat) return false;
    const choices = world.mobsInView(this, 1).filter((C): C is Living => C instanceof Living && C !== this && this.adjacent(C));
    const picked = await prompts.choose(this, "Who do you wish to feed on?", choices.map((C) => C.name));
    const M = choices.find((C) => C.name === picked);
    if (!M) return false;
    if (this.canFeedOn(M)) {
      this.feedOn(M);
      return true;
    }
    return false;
  }

  /** CanFeedon() */
  canFeedOn(M: Living, silent = false) {
    if (!this.adjacent(M)) return false;
    if (this.buckledTo) {
      this.feedstop();
      return false;
    }
    if (M.isType("/mob/living/silicon")) return false;
    if (M instanceof SimpleAnimal && (M.damageCoeff.tox ?? 1) <= 0 && (M.damageCoeff.clone ?? 1) <= 0) {
      // The creature wouldn't take any damage, it must be too weird even for us.
      if (!silent) this.toChat(`<span class='warning'>${pick(INCOMPATIBLE)}!</span>`);
      return false;
    }
    const refuse = (msg: string) => {
      if (!silent) this.toChat(msg);
      return false;
    };
    if (M instanceof Slime) return refuse("<span class='warning'><i>I can't latch onto another slime...</i></span>");
    if (this.docile) return refuse("<span class='notice'><i>I'm not hungry anymore...</i></span>");
    if (this.stat) return refuse("<span class='warning'><i>I must be conscious to do this...</i></span>");
    if (M.stat === Stat.Dead) return refuse("<span class='warning'><i>This subject does not have a strong enough life energy...</i></span>");
    if (M.buckledMobs.some((b) => b instanceof Slime)) return refuse("<span class='warning'><i>Another slime is already feeding on this subject...</i></span>");
    return true;
  }

  /** Feedon(): slimes rip other mobs (eg: shoulder parrots) off and buckle themselves on */
  feedOn(M: Living) {
    for (const b of [...M.buckledMobs]) {
      b.buckledTo = null;
      M.buckledMobs.splice(M.buckledMobs.indexOf(b), 1);
    }
    const T = M.getTurf();
    if (!T) {
      this.toChat("<span class='warning'><i>I have failed to latch onto the subject!</i></span>");
      return;
    }
    this.forceMove(T);
    this.buckledTo = M;
    M.buckledMobs.push(this);
    this.updateMobility();
    // appear above the target mob
    this.layer = M.layer + 0.01;
    M.visibleMessage(`<span class='danger'>${e(this.name)} has latched onto ${e(M.name)}!</span>`, `<span class='userdanger'>${e(this.name)} has latched onto ${e(M.name)}!</span>`);
  }

  /** Feedstop() */
  feedstop(silent = false, living = true) {
    const b = this.buckledTo;
    if (!b) return;
    if (!living) this.toChat(`<span class='warning'>${pick(INCOMPATIBLE)}!</span>`);
    if (!silent) this.visibleMessage(`<span class='warning'>${e(this.name)} has let go of ${e(b.name)}!</span>`, "<span class='notice'><i>I stopped feeding.</i></span>");
    this.layer = Number(resolvedVars(this.type).layer ?? 4);
    b.buckledMobs.splice(b.buckledMobs.indexOf(this), 1);
    this.buckledTo = null;
    this.updateMobility();
  }

  /** Evolve() */
  evolve() {
    if (this.stat) return this.toChat("<i>I must be conscious to do this...</i>");
    if (this.isAdult) return this.toChat("<i>I have already evolved...</i>");
    if (this.amountGrown < SLIME_EVOLUTION_THRESHOLD) return this.toChat("<i>I am not ready to evolve yet...</i>");
    this.isAdult = true;
    this.maxHealth = 200;
    this.amountGrown = 0;
    for (const E of actionsOf(this)) if (E instanceof EvolveAction) E.remove(this);
    this.regenerateIcons();
    this.updateName();
  }

  /** Reproduce(): split into four babies, each of which might mutate */
  reproduce() {
    if (this.stat) return this.toChat("<i>I must be conscious to do this...</i>");
    if (!this.isAdult) return this.toChat("<i>I am not old enough to reproduce yet...</i>");
    if (this.amountGrown < SLIME_EVOLUTION_THRESHOLD) return this.toChat("<i>I am not ready to reproduce yet...</i>");
    const babies: Slime[] = [];
    const newNutrition = Math.floor(this.nutrition * 0.9);
    const newPowerlevel = Math.floor(this.powerlevel / 4);
    for (let i = 1; i <= 4; i++) {
      let childColour: string;
      if (this.mutationChance >= 100) childColour = "rainbow";
      else if (prob(this.mutationChance)) childColour = this.slimeMutation[rand(0, 3)];
      else childColour = this.colour;
      const M = world.spawn<Slime>("/mob/living/simple_animal/slime", this.loc, { colour: childColour });
      // Player slimes are more robust at spliting. Once an oversight of poor copypasta, now a feature!
      if (this.userkey) M.nutrition = newNutrition;
      M.powerlevel = newPowerlevel;
      if (i !== 1) M.stepAway(this);
      M.friends = new Map(this.friends);
      babies.push(M);
      M.mutationChance = Math.min(Math.max(this.mutationChance + rand(-5, 5), 0), 100);
      SSblackbox.recordFeedback(FeedbackType.Tally, "slime_babies_born", 1, M.colour);
    }
    const newSlime = pick(babies);
    newSlime.intent = Intent.Harm;
    if (this.mind) this.mind.transferTo(newSlime);
    else this.client?.setMob(newSlime);
    this.qdel();
  }

  // ---- death (death.dm): an adult splits off a rabid baby and shrinks back ----
  override death(gibbed = false) {
    if (this.stat === Stat.Dead) return;
    if (!gibbed && this.isAdult) {
      const M = world.spawn<Slime>("/mob/living/simple_animal/slime", this.loc, { colour: this.colour });
      M.rabid = true;
      M.regenerateIcons();
      this.isAdult = false;
      this.maxHealth = 150;
      for (const R of actionsOf(this)) if (R instanceof ReproduceAction) R.remove(this);
      new EvolveAction().grant(this);
      this.revive(true);
      this.regenerateIcons();
      this.updateName();
      return;
    }
    // releases ourselves from the mob we fed on
    if (this.buckledTo) this.feedstop(true);
    this.face = "";
    Living.checkWin();
    super.death(gibbed);
    this.regenerateIcons();
  }

  /** slime/gib(): no gibs, it's simply gone */
  override gib() {
    this.death(true);
    this.qdel();
  }
}

/** /mob/living/simple_animal/slime/random: any colour, adult half the time */
class RandomSlime extends Slime {
  override type = "/mob/living/simple_animal/slime/random";
  override initialize() {
    this.colour = pick(SLIME_COLOURS);
    this.isAdult = prob(50);
    super.initialize();
  }
}

// emote.dm: the slime's moods, set by emote (/datum/emote/slime/mood and its mood vars)
const MOOD_EMOTES: Record<string, string> = { "": "", sneaky: "mischievous", smile: ":3", cat: ":33", pout: "pout", sad: "sad", angry: "angry" };
for (const [sub, mood] of Object.entries(MOOD_EMOTES)) {
  EMOTE_HOOKS.set(`/datum/emote/slime/mood${sub ? `/${sub}` : ""}`, {
    run(user) {
      const S = user as Slime;
      S.mood = mood;
      S.regenerateIcons();
    },
  });
}

// The Slime verbs
const slimeOf = (p: { mob: Mob | null }) => (p.mob instanceof Slime ? p.mob : null);
addVerb({ name: "slime_feed", label: "Feed", category: "Slime", available: (p) => !!slimeOf(p), run: (p) => void slimeOf(p)?.feed() });
addVerb({ name: "slime_evolve", label: "Evolve", category: "Slime", available: (p) => !!slimeOf(p), run: (p) => slimeOf(p)?.evolve() });
addVerb({ name: "slime_reproduce", label: "Reproduce", category: "Slime", available: (p) => !!slimeOf(p), run: (p) => slimeOf(p)?.reproduce() });

registerType("/mob/living/simple_animal/slime", Slime);
registerType("/mob/living/simple_animal/slime/random", RandomSlime);
